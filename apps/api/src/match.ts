import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  formMatchResponseSchema,
  type FormMatchItem,
  type FormMatchRequest,
  type FormMatchResponse,
  type FormMatchSource,
  type FormFieldDescriptor,
} from "@fitproof/contracts";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 150_000;

const matchDraftSchema = z.object({
  matches: z
    .array(
      z.object({
        field_id: z.string().max(160),
        value: z.string().min(1).max(6_000),
        source_id: z.string().max(160),
        source_ids: z.array(z.string().max(160)).max(50),
        optimized: z.boolean(),
        confidence: z.number().min(0).max(1),
        status: z.enum(["fill", "review", "manual"]),
        reason: z.string().max(1_000).nullable(),
      }),
    )
    .max(300),
});

type MatchDraft = z.infer<typeof matchDraftSchema>;

function buildPrompt(request: FormMatchRequest): string {
  const fields = request.fields.slice(0, 150).map((field) => ({
    id: field.field_id,
    label: field.label,
    tag: field.tag,
    type: field.type,
    control: field.control,
    required: field.required,
    placeholder: field.placeholder,
    candidates: field.label_candidates.slice(0, 6),
    nearby: field.nearby_text.slice(0, 5),
    section: field.section_hint,
    options: field.options.slice(0, 20),
  }));

  const sources = request.sources.slice(0, 100).map((source) => ({
    id: source.source_id,
    kind: source.kind,
    label: source.label,
    values: source.values,
    text: source.text ? source.text.slice(0, 1_500) : null,
  }));

  const job = request.job
    ? {
        title: request.job.title.slice(0, 300),
        description: request.job.description.slice(0, 4_000),
        requirements: request.job.requirements.slice(0, 4_000),
      }
    : null;

  const optimizeRules = request.optimize
    ? [
        "优化模式（只作用于主观字段）：",
        "A. 对「描述/职责/经历/项目/科研/成果/自我介绍/为什么申请/规划/开放题」这类主观字段，应主动改写为更贴合 JD 的表达（STAR/结果导向/突出相关能力），optimized=true；不要原样复制，除非来源已经无法改写。",
        "B. 不得新增来源中没有的公司、学校、工具、数字、成果；优化文本里的每个数字都必须能在来源里找到。",
        "C. 姓名/学校/公司/职位/日期/证件/地点等事实字段必须逐字使用来源，optimized=false。",
        "D. 优化结果 status=review，并给出 source_ids。",
        "E. 没有来源支持的内容不要写；宁可少写。",
      ].join("\n")
    : "当前为逐字匹配模式：value 必须逐字来自来源，optimized=false。";

  return [
    "你是网申表单资料匹配助手。请从候选 sources 中为字段选择值。只输出 JSON。",
    "硬性规则：",
    "1. 只能使用 sources 里明确写出的值；不得编造不存在的信息。",
    "2. 非优化字段的 value 必须逐字来自某个 source 的 values 或 text；日期范围可使用该 source 的 date_range 值。",
    "3. 下拉/单选字段的 value 必须与 fields[].options 中的某一项一致；没有匹配选项就不要返回该字段。",
    "4. 没有合适来源的字段直接省略，不要输出空值或猜测值。",
    "5. 每个字段最多一条 match；field_id 只能引用 fields 里已有的 id。",
    "6. 语义对应示例：学院→college，导师→mentor，实验室→lab，公司→organization/company，职位→title/position，科研论文描述→项目/事实的 description/text，起止时间→start/end/date_range。",
    "7. 联系方式（姓名/电话/邮箱/证件号）不会出现在 sources 中；不要尝试生成。",
    "8. 有明确来源且逐字一致时 status=fill；只能部分对应或不确定时 status=review；不要输出 manual。",
    optimizeRules,
    job
      ? `岗位 JD：\n标题：${job.title}\n描述：${job.description}\n要求：${job.requirements}`
      : "岗位 JD：无（优化时只能依据画像/经历，不要声称符合具体 JD）。",
    'JSON 形式：{"matches":[{"field_id":"f1","value":"厦门大学","source_id":"edu-1","source_ids":["edu-1"],"optimized":false,"confidence":0.96,"status":"fill","reason":"教育经历 1 的学校"}]}',
    "",
    `字段（JSON）：\n${JSON.stringify(fields)}`,
    `候选来源（JSON）：\n${JSON.stringify(sources)}`,
  ].join("\n");
}

function parseJson(text: string): MatchDraft {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return matchDraftSchema.parse(JSON.parse(cleaned));
}

async function generateWithAnthropic(
  request: FormMatchRequest,
  config: ProviderConfig,
): Promise<MatchDraft> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 16_000,
    system: "你是网申表单资料匹配助手，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(request) }],
    output_config: {
      format: zodOutputFormat(matchDraftSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`MATCH_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("MATCH_EMPTY_OUTPUT");
  return parseJson(text);
}

async function generateWithLlm(
  request: FormMatchRequest,
  config: ProviderConfig,
): Promise<MatchDraft> {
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
          { role: "system", content: "你是网申表单资料匹配助手，只输出合法 JSON。" },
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

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，,。.;；:：()（）[\]【】"'“”]/g, "");
}

function exactOption(value: string, options: string[]): string | null {
  const target = normalize(value);
  const exact = options.find((option) => normalize(option) === target);
  if (exact) return exact;
  return (
    options.find((option) => {
      const text = normalize(option);
      return text.length >= 2 && (text.includes(target) || target.includes(text));
    }) ?? null
  );
}

function sourceMatches(
  value: string,
  source: FormMatchSource,
): { exact: boolean; contained: boolean } {
  const target = normalize(value);
  const values = Object.values(source.values).filter(Boolean);
  const exact = values.some((item) => normalize(item) === target);
  if (exact) return { exact: true, contained: true };
  const contained =
    values.some((item) => {
      const text = normalize(item);
      return (
        text.length >= 4 &&
        (text.includes(target) || (target.length >= 4 && target.includes(text)))
      );
    }) ||
    Boolean(source.text && normalize(source.text).includes(target));
  return { exact: false, contained };
}

const FACTUAL_PATTERN =
  /姓名|手机|电话|邮箱|证件|身份证|学校|学历|学位|专业|学院|公司|单位|职位|岗位|职务|部门|日期|时间|起止|开始|结束|地点|城市|导师|实验室/;

const SUBJECTIVE_PATTERN =
  /描述|职责|内容|经历|项目|科研|论文|成果|自我介绍|为什么|规划|开放题|自荐|工作内容|研究/;

function isSubjective(field: FormFieldDescriptor): boolean {
  if (field.options.length > 0) return false;
  // 以主标签为准；附近候选里出现“学院/公司”等事实词，不代表字段本身是事实字段。
  const primary = (field.label ?? field.label_candidates[0] ?? "").trim();
  if (FACTUAL_PATTERN.test(primary)) return false;
  if (field.type === "textarea") return true;
  const text = [primary, ...field.label_candidates].join(" ");
  return SUBJECTIVE_PATTERN.test(text);
}

function numbersIn(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?%?/g) ?? [];
}

function sanitize(
  draft: MatchDraft,
  request: FormMatchRequest,
): FormMatchResponse {
  const fieldById = new Map(request.fields.map((field) => [field.field_id, field]));
  const sourceById = new Map(request.sources.map((source) => [source.source_id, source]));
  const seen = new Set<string>();
  const matches: FormMatchItem[] = [];

  for (const item of draft.matches) {
    const field = fieldById.get(item.field_id);
    const source = sourceById.get(item.source_id);
    if (!field || seen.has(item.field_id)) continue;
    if (field.type === "file" || field.type === "checkbox" || field.type === "radio") {
      continue;
    }

    const rawValue = item.value.trim().slice(0, 4_000);
    if (!rawValue) continue;

    const labels = () =>
      Array.from(new Set([item.source_id, ...item.source_ids]))
        .map((id) => sourceById.get(id)?.label)
        .filter(Boolean)
        .join("、");

    if (item.optimized) {
      // 只有开启优化模式、且字段确实属于主观描述时才接受改写。
      if (!request.optimize || !isSubjective(field)) continue;
      const validIds = Array.from(
        new Set(
          [...item.source_ids, item.source_id].filter((id) => sourceById.has(id)),
        ),
      );
      if (validIds.length === 0) continue;

      const combined = validIds
        .map((id) => {
          const matched = sourceById.get(id)!;
          return `${JSON.stringify(matched.values)} ${matched.text ?? ""}`;
        })
        .join(" ");
      // 优化文本不能新增来源里没有的数字。
      if (numbersIn(rawValue).some((number) => !combined.includes(number))) {
        continue;
      }

      matches.push({
        field_id: item.field_id,
        value: rawValue,
        source_id: validIds[0]!,
        source_ids: validIds.slice(0, 30),
        optimized: true,
        confidence: Math.min(1, Math.max(0, item.confidence)),
        status: "review",
        reason: [item.reason, "AI 优化", `来源：${labels()}`]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 300),
      });
      seen.add(item.field_id);
      continue;
    }

    if (!source) continue;

    let value = rawValue;
    let optionExact = true;
    if (field.options.length > 0) {
      const option = exactOption(rawValue, field.options);
      if (!option) continue;
      value = option;
      optionExact = normalize(option) === normalize(rawValue);
    }

    const check = sourceMatches(value, source);
    if (!check.contained) continue;

    const status =
      item.status === "fill" && (check.exact || optionExact)
        ? "fill"
        : "review";

    matches.push({
      field_id: item.field_id,
      value,
      source_id: item.source_id,
      source_ids: [item.source_id],
      optimized: false,
      confidence: Math.min(1, Math.max(0, item.confidence)),
      status,
      reason: [item.reason, `来源：${source.label}`].filter(Boolean).join(" · ").slice(0, 300),
    });
    seen.add(item.field_id);
  }

  return formMatchResponseSchema.parse({
    matches: matches.slice(0, 150),
    degraded: false,
    mode: "ai",
    warnings: [],
    generated_at: new Date().toISOString(),
  });
}

function empty(warning: string): FormMatchResponse {
  return formMatchResponseSchema.parse({
    matches: [],
    degraded: true,
    mode: "heuristic",
    warnings: [warning],
    generated_at: new Date().toISOString(),
  });
}

export async function matchFormFields(
  request: FormMatchRequest,
): Promise<FormMatchResponse> {
  if (request.fields.length === 0 || request.sources.length === 0) {
    return empty("没有可匹配的字段或资料。");
  }

  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    return empty("未配置模型 key，未做额外资料匹配。");
  }

  const bounded = {
    ...request,
    fields: request.fields.slice(0, 150),
    sources: request.sources.slice(0, 100),
  };

  try {
    const draft =
      config.mode === "anthropic"
        ? await generateWithAnthropic(bounded, config)
        : await generateWithLlm(bounded, config);
    return sanitize(draft, bounded);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "未知错误";
    return empty(`模型匹配失败（${reason}），未做额外匹配。`);
  }
}
