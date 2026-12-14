import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type {
  MaterialGenerateRequest,
  MaterialGenerateResponse,
  TailoredEntry,
  TailoredResume,
} from "@fitproof/contracts";
import {
  materialGenerateResponseSchema,
} from "@fitproof/contracts";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 150_000;

// 注意：contracts 使用 zod 3，API 使用 zod 4；structured outputs 需要 zod 4 schema。
const tailoredEntryDraftSchema = z.object({
  title: z.string().min(1).max(200),
  subtitle: z.string().max(200).nullable(),
  period: z.string().max(100).nullable(),
  bullets: z.array(z.string().min(1).max(500)).max(8),
  evidence_ids: z.array(z.string().max(120)).max(20),
});

const tailoredResumeDraftSchema = z.object({
  name: z.string().max(100).nullable(),
  headline: z.string().max(200).nullable(),
  summary: z.string().max(1_000).nullable(),
  contact: z.object({
    phone: z.string().max(50).nullable(),
    email: z.string().max(200).nullable(),
    location: z.string().max(200).nullable(),
  }),
  education: z.array(tailoredEntryDraftSchema).max(10),
  experiences: z.array(tailoredEntryDraftSchema).max(20),
  projects: z.array(tailoredEntryDraftSchema).max(20),
  skills: z.array(z.string().max(100)).max(30),
  preferences: z.array(z.string().max(200)).max(10),
});

const materialDraftSchema = z.object({
  diff: z
    .array(
      z.object({
        section: z.enum(["education", "experience", "project", "skill", "preference"]),
        before: z.string().min(1).max(1_000),
        after: z.string().min(1).max(1_000),
        evidence_ids: z.array(z.string().max(120)).max(20),
        reason: z.string().max(300).optional(),
      }),
    )
    .max(40),
  open_questions: z
    .array(
      z.object({
        question: z.string().min(1).max(300),
        answer: z.string().min(1).max(2_000),
        evidence_ids: z.array(z.string().max(120)).max(20),
      }),
    )
    .max(10),
  tailored_resume: tailoredResumeDraftSchema,
});

type MaterialDraft = z.infer<typeof materialDraftSchema>;

function buildPrompt(request: MaterialGenerateRequest): string {
  const facts = request.facts
    .filter((fact) => fact.category !== "basic")
    .map((fact) => ({
      id: fact.fact_id,
      category: fact.category,
      label: fact.label,
      value: fact.value.slice(0, 400),
      quote: fact.quote.slice(0, 300),
    }));

  return [
    "你是求职材料编辑。请基于候选人已确认的事实，生成岗位定制简历、逐条 diff 和开放题草稿。只输出 JSON。",
    "硬性规则：",
    "1. 只能使用 facts 中已确认的事实；不得新增公司、学校、时间、数字、工具或成果。",
    "2. before 必须是事实原文/原值；after 可以重组措辞，但不能改变事实，也不能补造数字。",
    "3. 每条 diff 的 evidence_ids 只能填 facts 的 id。",
    "4. tailored_resume 只结构化 facts；period 只能从事实里提取，没有就填 null；不要编造。",
    "5. skills 用候选人技能；preferences 用求职意向；name/contact 留 null（客户端会补）。",
    "6. 生成 3 个开放题：自我介绍、为什么选择这个岗位/公司、职业规划；答案只引用事实，没有证据就少写。",
    "7. 不要输出 gaps（服务端根据四态匹配计算）。",
    'JSON 形式：{"diff":[{"section":"education|experience|project|skill|preference","before":"原文","after":"定制表达","evidence_ids":["f1"],"reason":"为什么这样改"}],"open_questions":[{"question":"...","answer":"...","evidence_ids":["f1"]}],"tailored_resume":{"name":null,"headline":"...","summary":"...","contact":{"phone":null,"email":null,"location":null},"education":[],"experiences":[],"projects":[],"skills":[],"preferences":[]}}',
    "",
    `岗位：${request.job.title}`,
    `JD 描述：\n${request.job.description}`,
    `JD 要求：\n${request.job.requirements ?? ""}`,
    "",
    `四态匹配（JSON）：\n${JSON.stringify(request.analysis.matches)}`,
    `要求列表（JSON）：\n${JSON.stringify(request.analysis.requirements)}`,
    `候选人画像（JSON）：\n${JSON.stringify(request.profile)}`,
    `已确认事实（JSON）：\n${JSON.stringify(facts)}`,
  ].join("\n");
}

async function generateWithAnthropic(
  request: MaterialGenerateRequest,
  config: ProviderConfig,
): Promise<MaterialDraft> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 16_000,
    system: "你是求职材料编辑，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(request) }],
    output_config: {
      format: zodOutputFormat(materialDraftSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`MATERIAL_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("MATERIAL_EMPTY_OUTPUT");
  return materialDraftSchema.parse(JSON.parse(text));
}

async function generateWithLlm(
  request: MaterialGenerateRequest,
  config: ProviderConfig,
): Promise<MaterialDraft> {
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
          { role: "system", content: "你是求职材料编辑，只输出合法 JSON。" },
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
    return materialDraftSchema.parse(JSON.parse(content));
  } finally {
    clearTimeout(timeout);
  }
}

function sanitizeEntries(entries: TailoredEntry[], factIds: Set<string>): TailoredEntry[] {
  return entries.map((entry) => ({
    ...entry,
    evidence_ids: entry.evidence_ids.filter((id) => factIds.has(id)),
  }));
}

function sanitizeResume(resume: TailoredResume, factIds: Set<string>): TailoredResume {
  return {
    ...resume,
    // name/contact 由客户端从本地画像补齐，避免模型编造。
    name: null,
    contact: { phone: null, email: null, location: null },
    education: sanitizeEntries(resume.education, factIds),
    experiences: sanitizeEntries(resume.experiences, factIds),
    projects: sanitizeEntries(resume.projects, factIds),
  };
}

function computeGaps(
  request: MaterialGenerateRequest,
): MaterialGenerateResponse["gaps"] {
  return request.analysis.matches
    .filter((match) => match.state !== "matched")
    .map((match) => {
      const requirement = request.analysis.requirements.find(
        (item) => item.id === match.requirementId,
      );
      if (!requirement) return null;
      // 核心职责类要求没有对应经历是正常的，不作为“缺口”刷屏；
      // 硬性/优先条件，以及有部分证据的核心要求，才值得提示。
      if (requirement.type === "core" && match.state === "not_matched") return null;
      return {
        requirement_id: requirement.id,
        text: requirement.text,
        reason: match.reason || "未检索到已确认证据",
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .slice(0, 6);
}

function normalizeDraft(
  draft: MaterialDraft,
  request: MaterialGenerateRequest,
  generatedAt: string,
): MaterialGenerateResponse {
  const factIds = new Set(request.facts.map((fact) => fact.fact_id));
  const diff = draft.diff
    .map((item) => ({
      ...item,
      evidence_ids: item.evidence_ids.filter((id) => factIds.has(id)),
    }))
    .filter((item) => item.evidence_ids.length > 0 || item.before === item.after)
    .slice(0, 40);

  const openQuestions = draft.open_questions
    .map((item) => ({
      ...item,
      evidence_ids: item.evidence_ids.filter((id) => factIds.has(id)),
    }))
    .slice(0, 10);

  return materialGenerateResponseSchema.parse({
    job_id: request.job.job_id,
    diff,
    open_questions: openQuestions,
    tailored_resume: sanitizeResume(draft.tailored_resume, factIds),
    gaps: computeGaps(request),
    degraded: false,
    mode: "ai",
    warnings: [],
    generated_at: generatedAt,
  });
}

function heuristicMaterial(
  request: MaterialGenerateRequest,
  generatedAt: string,
): MaterialGenerateResponse {
  const facts = request.facts.filter((fact) => fact.category !== "basic");
  const byCategory = (category: string) => facts.filter((fact) => fact.category === category);

  const diff = facts
    .filter((fact) => ["education", "experience", "project", "skill"].includes(fact.category))
    .slice(0, 20)
    .map((fact) => ({
      section: fact.category as "education" | "experience" | "project" | "skill",
      before: fact.value,
      after: fact.value,
      evidence_ids: [fact.fact_id],
      reason: "已确认事实，按岗位重排",
    }));

  const entries = (category: string): TailoredEntry[] =>
    byCategory(category)
      .slice(0, 6)
      .map((fact) => ({
        title: fact.label,
        subtitle: null,
        period: null,
        bullets: [fact.value],
        evidence_ids: [fact.fact_id],
      }));

  const firstRequirement = request.analysis.requirements.find(
    (requirement) => requirement.type === "hard" || requirement.type === "core",
  );
  const firstFact = facts[0];

  const tailoredResume: TailoredResume = {
    name: null,
    headline: request.job.title,
    summary: firstFact
      ? `目标${request.profile.preferences.join("、") || "岗位"}；已确认经历：${firstFact.value}。`
      : null,
    contact: { phone: null, email: null, location: null },
    education: entries("education"),
    experiences: entries("experience"),
    projects: entries("project"),
    skills: request.profile.skills.slice(0, 30),
    preferences: request.profile.preferences.slice(0, 10),
  };

  const openQuestions = [
    {
      question: "请做一次自我介绍。",
      answer: [
        request.profile.education[0] ? `教育背景：${request.profile.education[0]}。` : "",
        request.profile.experiences[0] ? `经历：${request.profile.experiences[0]}。` : "",
        request.profile.skills.length ? `技能：${request.profile.skills.join("、")}。` : "",
      ]
        .filter(Boolean)
        .join(""),
      evidence_ids: facts.slice(0, 3).map((fact) => fact.fact_id),
    },
    {
      question: `为什么想申请「${request.job.title}」？`,
      answer: firstRequirement
        ? `岗位要求「${firstRequirement.text}」；我的已确认经历「${firstFact?.value ?? ""}」与之相关。`
        : `我希望在${request.profile.preferences.join("、") || "目标方向"}继续发展。`,
      evidence_ids: firstFact ? [firstFact.fact_id] : [],
    },
    {
      question: "你的职业规划是什么？",
      answer: `希望围绕${request.profile.preferences.join("、") || "目标方向"}积累经验，逐步承担更完整的业务职责。`,
      evidence_ids: [],
    },
  ].filter((question) => question.answer.length > 0);

  return materialGenerateResponseSchema.parse({
    job_id: request.job.job_id,
    diff,
    open_questions: openQuestions,
    tailored_resume: tailoredResume,
    gaps: computeGaps(request),
    degraded: true,
    mode: "heuristic",
    warnings: ["HEURISTIC_FALLBACK"],
    generated_at: generatedAt,
  });
}

export async function generateMaterial(
  request: MaterialGenerateRequest,
): Promise<MaterialGenerateResponse> {
  const generatedAt = new Date().toISOString();
  const config = resolveProviderConfig();
  if (config.mode === "mock") return heuristicMaterial(request, generatedAt);

  try {
    const draft =
      config.mode === "anthropic"
        ? await generateWithAnthropic(request, config)
        : await generateWithLlm(request, config);

    if (draft.diff.length === 0 && draft.tailored_resume.experiences.length === 0) {
      return {
        ...heuristicMaterial(request, generatedAt),
        warnings: ["AI_EMPTY_MATERIAL", "HEURISTIC_FALLBACK"],
      };
    }

    return normalizeDraft(draft, request, generatedAt);
  } catch (error) {
    console.warn(
      "[fitproof] material fallback",
      JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      }),
    );
    return {
      ...heuristicMaterial(request, generatedAt),
      warnings: ["AI_FAILED", "HEURISTIC_FALLBACK"],
    };
  }
}
