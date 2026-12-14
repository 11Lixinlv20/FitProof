import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  formUnderstandResponseSchema,
  type FormUnderstandRequest,
  type FormUnderstandResponse,
  type FormFieldDescriptor,
  type FormFieldKind,
} from "@fitproof/contracts";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 120_000;

const kindSchema = z.enum([
  "name",
  "phone",
  "email",
  "id_number",
  "school",
  "degree",
  "major",
  "college",
  "lab",
  "field_of_study",
  "mentor",
  "company",
  "title",
  "department",
  "location",
  "date_range",
  "start_date",
  "end_date",
  "description",
  "link",
  "skills",
  "preference",
  "open_question",
  "file",
  "checkbox",
  "other",
]);

const understandFieldDraftSchema = z.object({
  field_id: z.string().max(160),
  label: z.string().min(1).max(200),
  kind: kindSchema,
  fillable: z.boolean(),
  confidence: z.number().min(0).max(1),
});

const understandSectionDraftSchema = z.object({
  title: z.string().min(1).max(120),
  kind: z.enum([
    "basic",
    "education",
    "internship",
    "work",
    "project",
    "works",
    "other",
  ]),
  field_ids: z.array(z.string().max(160)).max(150),
});

const understandDraftSchema = z.object({
  sections: z.array(understandSectionDraftSchema).max(20),
  fields: z.array(understandFieldDraftSchema).max(150),
});

type UnderstandDraft = z.infer<typeof understandDraftSchema>;

function buildPrompt(request: FormUnderstandRequest): string {
  const payload = request.fields.slice(0, 150).map((field) => ({
    id: field.field_id,
    tag: field.tag,
    type: field.type,
    control: field.control,
    required: field.required,
    label: field.label,
    candidates: field.label_candidates.slice(0, 6),
    nearby: field.nearby_text.slice(0, 5),
    section: field.section_hint,
    placeholder: field.placeholder,
    options: field.options.slice(0, 20),
    needs_semantic: field.needs_semantic,
  }));

  return [
    "你是网页表单字段识别助手。请根据本地提取的字段描述，给每个字段一个简洁中文标签，并按页面语义分区。只输出 JSON。",
    "硬性规则：",
    "1. 只能使用输入里的 id；不得新增字段，不得编造页面上没有的字段。",
    "2. 字段标签优先采用 label_candidates / nearby / placeholder 里的真实文案；不要用「请输入」「请选择」当标签。",
    "3. 分区用 basic / education / internship / work / project / works / other；不要把同一类字段拆到多个分区。",
    "4. kind 按字段含义选择；file / checkbox / 验证码 / 其他不可自动填写的控件 fillable=false。",
    "5. needs_semantic=true 的字段请重点判断；无法确定时用更接近的中文标签并降低 confidence。",
    "6. 不要输出任何个人信息或填写值；只看字段结构。",
    "7. sections[].field_ids 与 fields[] 只能引用输入中存在的 id。",
    'JSON 形式：{"sections":[{"title":"基本信息","kind":"basic","field_ids":["f1"]}],"fields":[{"field_id":"f1","label":"姓名","kind":"name","fillable":true,"confidence":0.95}]}',
    "",
    `页面标题：${request.title}`,
    `页面 URL：${request.url.slice(0, 500)}`,
    `字段描述（JSON）：\n${JSON.stringify(payload)}`,
  ].join("\n");
}

function parseJson(text: string): UnderstandDraft {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return understandDraftSchema.parse(JSON.parse(cleaned));
}

async function generateWithAnthropic(
  request: FormUnderstandRequest,
  config: ProviderConfig,
): Promise<UnderstandDraft> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 16_000,
    system: "你是网页表单字段识别助手，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(request) }],
    output_config: {
      format: zodOutputFormat(understandDraftSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`UNDERSTAND_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("UNDERSTAND_EMPTY_OUTPUT");
  return parseJson(text);
}

async function generateWithLlm(
  request: FormUnderstandRequest,
  config: ProviderConfig,
): Promise<UnderstandDraft> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("timeout")), LLM_TIMEOUT_MS);
  timeout.unref?.();

  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "你是网页表单字段识别助手，只输出合法 JSON。" },
          { role: "user", content: buildPrompt(request) },
        ],
      }),
    });

    if (!response.ok) throw new Error(`LLM_HTTP_${response.status}`);
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("LLM_EMPTY_RESPONSE");
    return parseJson(content);
  } finally {
    clearTimeout(timeout);
  }
}

const KIND_PATTERNS: Array<[RegExp, FormFieldKind]> = [
  [/姓名|真实姓名|name/i, "name"],
  [/手机|电话|mobile|phone/i, "phone"],
  [/邮箱|email/i, "email"],
  [/身份证|证件号|idnumber/i, "id_number"],
  [/学校|院校|school/i, "school"],
  [/学历|degree/, "degree"],
  [/专业|major|field_of_study/i, "major"],
  [/学院|院系|college/i, "college"],
  [/实验室|lab/i, "lab"],
  [/领域方向|研究方向/, "field_of_study"],
  [/导师|mentor/i, "mentor"],
  [/公司|单位|organization|company/i, "company"],
  [/职位|岗位|职务|title/i, "title"],
  [/部门|department/i, "department"],
  [/工作地点|办公地点|location/i, "location"],
  [/起止时间|时间范围/, "date_range"],
  [/开始时间/, "start_date"],
  [/结束时间/, "end_date"],
  [/描述|职责|内容|description/i, "description"],
  [/链接|url|link/i, "link"],
  [/技能|skills/i, "skills"],
  [/意向|期望|preference/i, "preference"],
  [/自我介绍|为什么|职业规划|开放题/, "open_question"],
];

function inferKind(field: FormFieldDescriptor): FormFieldKind {
  if (field.tag === "textarea") return "description";
  if (field.type === "file") return "file";
  if (field.type === "checkbox" || field.type === "radio") return "checkbox";
  const text = [
    field.label,
    ...field.label_candidates,
    ...field.nearby_text,
    field.placeholder,
    field.name,
  ]
    .filter(Boolean)
    .join(" ");
  return KIND_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? "other";
}

function heuristic(request: FormUnderstandRequest, warning?: string): FormUnderstandResponse {
  const sections = new Map<string, FormFieldDescriptor[]>();
  for (const field of request.fields) {
    const key = field.section_hint?.trim() || "页面字段";
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(field);
  }

  const sectionKind = (title: string): FormUnderstandResponse["sections"][number]["kind"] => {
    if (/教育|学历/.test(title)) return "education";
    if (/实习/.test(title)) return "internship";
    if (/工作/.test(title)) return "work";
    if (/项目/.test(title)) return "project";
    if (/作品|附件/.test(title)) return "works";
    if (/基本|个人|信息/.test(title)) return "basic";
    return "other";
  };

  return formUnderstandResponseSchema.parse({
    sections: Array.from(sections.entries()).map(([title, fields]) => ({
      title: title.slice(0, 120),
      kind: sectionKind(title),
      field_ids: fields.map((field) => field.field_id),
    })),
    fields: request.fields.map((field) => ({
      field_id: field.field_id,
      label:
        (field.label && !field.label.startsWith("未命名字段")
          ? field.label
          : field.label_candidates[0] ?? field.placeholder ?? field.name ?? "字段"
        ).slice(0, 200),
      kind: inferKind(field),
      fillable: field.type !== "file" && field.type !== "checkbox" && field.type !== "radio",
      confidence: 0.5,
    })),
    degraded: true,
    mode: "heuristic",
    warnings: [warning ?? "未使用模型，已用本地规则识别字段。"],
    generated_at: new Date().toISOString(),
  });
}

function sanitize(
  draft: UnderstandDraft,
  request: FormUnderstandRequest,
): FormUnderstandResponse {
  const valid = new Set(request.fields.map((field) => field.field_id));
  const fields: FormUnderstandResponse["fields"] = [];
  const seen = new Set<string>();

  for (const field of draft.fields) {
    if (!valid.has(field.field_id) || seen.has(field.field_id)) continue;
    seen.add(field.field_id);
    fields.push({
      field_id: field.field_id,
      label: field.label.trim().slice(0, 200),
      kind: field.kind,
      fillable: field.fillable,
      confidence: Math.min(1, Math.max(0, field.confidence)),
    });
  }

  const sections: FormUnderstandResponse["sections"] = [];
  for (const section of draft.sections) {
    const ids = section.field_ids.filter((id) => valid.has(id));
    if (ids.length === 0) continue;
    sections.push({
      title: section.title.trim().slice(0, 120),
      kind: section.kind,
      field_ids: Array.from(new Set(ids)),
    });
  }

  return formUnderstandResponseSchema.parse({
    sections: sections.slice(0, 20),
    fields: fields.slice(0, 150),
    degraded: false,
    mode: "ai",
    warnings: [],
    generated_at: new Date().toISOString(),
  });
}

export async function understandForm(
  request: FormUnderstandRequest,
): Promise<FormUnderstandResponse> {
  const fields = request.fields.slice(0, 150);
  if (fields.length === 0) return heuristic(request, "没有可识别的字段。");
  const bounded = { ...request, fields };

  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    return heuristic(bounded, "未配置模型 key，已用本地规则识别字段。");
  }

  try {
    const draft =
      config.mode === "anthropic"
        ? await generateWithAnthropic(bounded, config)
        : await generateWithLlm(bounded, config);
    return sanitize(draft, bounded);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "未知错误";
    return heuristic(bounded, `模型识别失败（${reason}），已用本地规则。`);
  }
}
