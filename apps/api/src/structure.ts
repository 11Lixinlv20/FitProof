import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  structuredProfileSchema,
  type ProfileStructureFact,
  type ProfileStructureRequest,
  type StructuredEducation,
  type StructuredExperience,
  type StructuredProfile,
} from "@fitproof/contracts";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 150_000;

// contracts 使用 zod 3；structured outputs 需要 API 包内的 zod 4 schema。
const educationDraftSchema = z.object({
  school: z.string().max(200).nullable(),
  degree: z.string().max(50).nullable(),
  major: z.string().max(100).nullable(),
  college: z.string().max(200).nullable(),
  lab: z.string().max(200).nullable(),
  field: z.string().max(200).nullable(),
  mentor: z.string().max(100).nullable(),
  start: z.string().max(20).nullable(),
  end: z.string().max(20).nullable(),
  summary: z.string().max(1_000).nullable(),
  evidence_ids: z.array(z.string().max(120)).max(30),
});

const experienceDraftSchema = z.object({
  kind: z.enum(["internship", "work", "project", "works"]),
  organization: z.string().max(200).nullable(),
  title: z.string().max(200).nullable(),
  department: z.string().max(200).nullable(),
  location: z.string().max(200).nullable(),
  start: z.string().max(20).nullable(),
  end: z.string().max(20).nullable(),
  description: z.string().max(2_000).nullable(),
  link: z.string().max(500).nullable(),
  evidence_ids: z.array(z.string().max(120)).max(30),
});

const profileDraftSchema = z.object({
  education: z.array(educationDraftSchema).max(10),
  experiences: z.array(experienceDraftSchema).max(30),
});

type ProfileDraft = z.infer<typeof profileDraftSchema>;

function relevantFacts(facts: ProfileStructureFact[]): ProfileStructureFact[] {
  const categories = new Set(["education", "experience", "project", "other"]);
  return facts.filter((fact) => categories.has(fact.category)).slice(0, 200);
}

function buildPrompt(facts: ProfileStructureFact[]): string {
  const payload = relevantFacts(facts).map((fact) => ({
      id: fact.fact_id,
      category: fact.category,
      label: fact.label,
      value: fact.value.slice(0, 800),
      quote: fact.quote.slice(0, 500),
    }));

  return [
    "你是求职资料整理助手。请把候选人已确认的事实整理成结构化经历，供网申表单逐段填写。只输出 JSON。",
    "硬性规则：",
    "1. 只能使用 facts 中已确认的信息；不得新增学校、公司、职位、时间、数字、成果。",
    "2. education 每条对应一段学历；同一段学历的多个事实合并成一条。",
    "3. experiences.kind：internship=实习，work=工作，project=项目，works=作品。",
    "4. start/end 只从事实中的年份/月份提取，格式 YYYY-MM 或 YYYY；没有明确时间就填 null，不要猜。",
    "5. college（学院）、lab（实验室）、field（领域方向）、mentor（导师）只有事实明确写了才填，否则 null。",
    "6. 每条 entry 的 evidence_ids 必须引用 facts 里的 id，至少 1 个；不能编造 id。",
    "7. 不要输出姓名、电话、邮箱、证件号、住址。",
    "8. 没有足够证据的经历不要生成。",
    'JSON 形式：{"education":[{"school":"...","degree":"本科","major":"...","college":null,"lab":null,"field":null,"mentor":null,"start":"2022-09","end":"2026-06","summary":"...","evidence_ids":["f1"]}],"experiences":[{"kind":"internship","organization":"...","title":"...","department":null,"location":null,"start":"2025-06","end":"2025-09","description":"...","link":null,"evidence_ids":["f2"]}]}',
    "",
    `已确认事实（JSON）：\n${JSON.stringify(payload)}`,
  ].join("\n");
}

function parseJson(text: string): ProfileDraft {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return profileDraftSchema.parse(JSON.parse(cleaned));
}

async function generateWithAnthropic(
  facts: ProfileStructureFact[],
  config: ProviderConfig,
): Promise<ProfileDraft> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 16_000,
    system: "你是求职资料整理助手，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(facts) }],
    output_config: {
      format: zodOutputFormat(profileDraftSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`STRUCTURE_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("STRUCTURE_EMPTY_OUTPUT");
  return parseJson(text);
}

async function generateWithLlm(
  facts: ProfileStructureFact[],
  config: ProviderConfig,
): Promise<ProfileDraft> {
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
          { role: "system", content: "你是求职资料整理助手，只输出合法 JSON。" },
          { role: "user", content: buildPrompt(facts) },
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

function clip(value: string | null, max: number): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function sanitize(
  draft: ProfileDraft,
  factIds: Set<string>,
  mode: "ai" | "heuristic",
  warnings: string[],
): StructuredProfile {
  const education: StructuredEducation[] = draft.education
    .map((entry, index) => ({
      entry_id: `edu-${index + 1}`,
      school: clip(entry.school, 200),
      degree: clip(entry.degree, 50),
      major: clip(entry.major, 100),
      college: clip(entry.college, 200),
      lab: clip(entry.lab, 200),
      field: clip(entry.field, 200),
      mentor: clip(entry.mentor, 100),
      start: clip(entry.start, 20),
      end: clip(entry.end, 20),
      summary: clip(entry.summary, 1_000),
      evidence_ids: entry.evidence_ids.filter((id) => factIds.has(id)),
    }))
    .filter((entry) => entry.evidence_ids.length > 0);

  const experiences: StructuredExperience[] = draft.experiences
    .map((entry, index) => ({
      entry_id: `exp-${index + 1}`,
      kind: entry.kind,
      organization: clip(entry.organization, 200),
      title: clip(entry.title, 200),
      department: clip(entry.department, 200),
      location: clip(entry.location, 200),
      start: clip(entry.start, 20),
      end: clip(entry.end, 20),
      description: clip(entry.description, 2_000),
      link: clip(entry.link, 500),
      evidence_ids: entry.evidence_ids.filter((id) => factIds.has(id)),
    }))
    .filter((entry) => entry.evidence_ids.length > 0);

  return structuredProfileSchema.parse({
    education: education.slice(0, 10),
    experiences: experiences.slice(0, 30),
    degraded: mode === "heuristic",
    mode,
    warnings,
    generated_at: new Date().toISOString(),
  });
}

const DEGREE_PATTERN = /(本科|硕士|博士|大专|高中|MBA)/;
const DATE_RANGE_PATTERN =
  /(20\d{2})[./年-]?(0?[1-9]|1[0-2])?\s*(?:[–\-~至到]|—)\s*((?:20\d{2})|至今|现在)[./年-]?(0?[1-9]|1[0-2])?/;

function normalizeDate(year: string, month?: string): string {
  return month ? `${year}-${month.padStart(2, "0")}` : year;
}

function extractDates(text: string): { start: string | null; end: string | null } {
  const match = DATE_RANGE_PATTERN.exec(text);
  if (match) {
    const startYear = match[1];
    const endRaw = match[3];
    if (startYear && endRaw) {
      return {
        start: normalizeDate(startYear, match[2]),
        end: /^(?:至今|现在)$/.test(endRaw)
          ? null
          : normalizeDate(endRaw, match[4]),
      };
    }
  }
  const single = /(20\d{2})[./年-]?(0?[1-9]|1[0-2])?/.exec(text);
  if (single?.[1]) return { start: normalizeDate(single[1], single[2]), end: null };
  return { start: null, end: null };
}

function extractSchool(text: string): string | null {
  return /([一-龥]{2,}(?:大学|学院|学校))/.exec(text)?.[1] ?? null;
}

function extractExperienceKind(fact: ProfileStructureFact): StructuredExperience["kind"] {
  if (fact.category === "project") return "project";
  if (/作品|portfolio|github|链接/i.test(`${fact.label} ${fact.value}`)) return "works";
  return /实习/.test(`${fact.label} ${fact.value}`) ? "internship" : "work";
}

function heuristic(facts: ProfileStructureFact[], warning?: string): StructuredProfile {
  const education: StructuredEducation[] = facts
    .filter((fact) => fact.category === "education")
    .slice(0, 10)
    .map((fact, index) => {
      const text = `${fact.label} ${fact.value}`;
      const dates = extractDates(text);
      return {
        entry_id: `edu-${index + 1}`,
        school: extractSchool(text),
        degree: DEGREE_PATTERN.exec(text)?.[1] ?? null,
        major: null,
        college: null,
        lab: null,
        field: null,
        mentor: null,
        start: dates.start,
        end: dates.end,
        summary: fact.value.slice(0, 1_000),
        evidence_ids: [fact.fact_id],
      };
    });

  const experiences: StructuredExperience[] = facts
    .filter((fact) => ["experience", "project", "other"].includes(fact.category))
    .slice(0, 30)
    .map((fact, index) => {
      const text = `${fact.label} ${fact.value}`;
      const dates = extractDates(text);
      return {
        entry_id: `exp-${index + 1}`,
        kind: extractExperienceKind(fact),
        organization:
          /([一-龥A-Za-z0-9（）()·&]{2,40}(?:公司|集团|研究院|实验室|银行|科技|工作室))/.exec(
            text,
          )?.[1] ?? null,
        title: fact.label.slice(0, 200),
        department: null,
        location: null,
        start: dates.start,
        end: dates.end,
        description: fact.value.slice(0, 2_000),
        link: null,
        evidence_ids: [fact.fact_id],
      };
    });

  return structuredProfileSchema.parse({
    education,
    experiences,
    degraded: true,
    mode: "heuristic",
    warnings: [warning ?? "未配置模型或模型调用失败，已用规则整理。"],
    generated_at: new Date().toISOString(),
  });
}

export async function structureProfile(
  request: ProfileStructureRequest,
): Promise<StructuredProfile> {
  const facts = relevantFacts(request.facts);
  if (facts.length === 0) {
    return structuredProfileSchema.parse({
      education: [],
      experiences: [],
      degraded: true,
      mode: "heuristic",
      warnings: ["没有可用于整理的非联系方式事实。"],
      generated_at: new Date().toISOString(),
    });
  }

  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    return heuristic(facts, "未配置模型 key，已用规则整理。");
  }

  const factIds = new Set(facts.map((fact) => fact.fact_id));
  try {
    const draft =
      config.mode === "anthropic"
        ? await generateWithAnthropic(facts, config)
        : await generateWithLlm(facts, config);
    return sanitize(draft, factIds, "ai", []);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "未知错误";
    return heuristic(facts, `模型整理失败（${reason}），已用规则整理。`);
  }
}
