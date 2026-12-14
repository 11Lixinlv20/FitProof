import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type {
  FollowUpQuestion,
  JdAnalyzeRequest,
  JdAnalyzeResponse,
  MatchResult,
  Requirement,
} from "@fitproof/contracts";
import { jdAnalyzeResponseSchema } from "@fitproof/contracts";
import { calculateCoverage } from "@fitproof/domain";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 150_000;

const analysisSchema = z.object({
  requirements: z
    .array(
      z.object({
        type: z.enum(["hard", "core", "preferred", "inferred"]),
        category: z.string().max(40),
        text: z.string().min(1).max(300),
        source_quote: z.string().min(1).max(300),
      }),
    )
    .max(30),
  matches: z
    .array(
      z.object({
        requirement_index: z.number().int().min(0).max(29),
        state: z.enum(["matched", "insufficient", "pending", "not_matched"]),
        evidence_ids: z.array(z.string().max(120)).max(20),
        reason: z.string().max(300),
      }),
    )
    .max(30),
  follow_ups: z
    .array(
      z.object({
        requirement_index: z.number().int().min(0).max(29),
        question: z.string().min(1).max(300),
        why: z.string().max(200).optional(),
      }),
    )
    .max(10),
});

type AnalysisDraft = z.infer<typeof analysisSchema>;

const NEGATIVE_PREFIX = /^(没有|没|无|不会|不涉及|暂无|未|零基础)/;
const NEGATIVE_PHRASE =
  /没有(?:相关)?(?:经历|经验|使用|接触|做过|参与|学过)|没(?:有)?(?:做过|参与|使用|接触)/;

/** 明确的否定回答（如「没有」「没做过」「不会」）不能被当作正向证据。 */
function isNegativeAnswer(answer: string): boolean {
  const text = answer.trim();
  if (!text) return false;
  if (/^没错/.test(text)) return false;
  if (/但|不过|然而|虽然/.test(text)) return false;
  return NEGATIVE_PREFIX.test(text) || NEGATIVE_PHRASE.test(text);
}

function negativeRequirementIds(request: JdAnalyzeRequest): Set<string> {
  return new Set(
    request.follow_up_answers
      .filter((answer) => isNegativeAnswer(answer.answer))
      .map((answer) => answer.requirement_id),
  );
}

function buildPrompt(request: JdAnalyzeRequest): string {
  const facts = request.facts
    .filter((fact) => fact.category !== "basic")
    .map((fact) => ({
      id: fact.fact_id,
      category: fact.category,
      label: fact.label,
      value: fact.value.slice(0, 300),
      quote: fact.quote.slice(0, 300),
    }));
  const answers = request.follow_up_answers.map((answer, index) => ({
    id: `answer-${index + 1}`,
    requirement_id: answer.requirement_id,
    value: answer.answer.slice(0, 600),
  }));

  return [
    "你是招聘诊断专家。请把 JD 反向解析成岗位筛选要求，并用候选人已确认的事实做四态证据匹配。只输出 JSON。",
    "四态定义：",
    "- matched：有已确认事实直接支撑要求；",
    "- insufficient：有相关经历，但缺职责/方法/工具/结果等细节；",
    "- pending：只能推断可能匹配，但没有已确认事实；",
    "- not_matched：已确认事实与要求矛盾，或完全没有证据。",
    "要求：",
    "1. 从 JD 中抽取 6–15 条要求，每条 source_quote 必须是 JD 原文的精确子串。",
    "2. type：hard=学历/专业/毕业时间/硬性经验；core=核心职责/技能；preferred=优先/加分；inferred=合理推断。",
    "3. 只能把 facts（已确认事实）作为 matched 的证据；evidence_ids 只能填 facts 的 id。",
    "4. 对 insufficient/pending 的要求，最多提 6 个追问问题，问题要具体到职责、方法、工具、结果或数字。",
    "5. 如果 follow_up_answers 中的回答是明确否定（如「没有」「没做过」「不会」），该要求必须判为 not_matched，不能作为 matched 证据；肯定回答可作为 answer-N 证据。",
    "6. 不要编造简历中没有的事实。",
    'JSON 形式：{"requirements":[{"type":"hard|core|preferred|inferred","category":"短类别","text":"要求","source_quote":"JD 原文子串"}],"matches":[{"requirement_index":0,"state":"matched","evidence_ids":["fact-1"],"reason":"一句话依据"}],"follow_ups":[{"requirement_index":0,"question":"追问","why":"缺口"}]}',
    "",
    `岗位：${request.job.title}`,
    `JD 描述：\n${request.job.description}`,
    `JD 要求：\n${request.job.requirements ?? ""}`,
    "",
    `候选人画像：\n${JSON.stringify(request.profile)}`,
    `已确认事实（JSON）：\n${JSON.stringify(facts)}`,
    answers.length ? `追问回答（JSON）：\n${JSON.stringify(answers)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function analyzeWithAnthropic(
  request: JdAnalyzeRequest,
  config: ProviderConfig,
): Promise<AnalysisDraft> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 12_000,
    system: "你是招聘诊断专家，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(request) }],
    output_config: {
      format: zodOutputFormat(analysisSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`JD_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("JD_EMPTY_OUTPUT");
  return analysisSchema.parse(JSON.parse(text));
}

async function analyzeWithLlm(
  request: JdAnalyzeRequest,
  config: ProviderConfig,
): Promise<AnalysisDraft> {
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
          { role: "system", content: "你是招聘诊断专家，只输出合法 JSON。" },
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
    return analysisSchema.parse(JSON.parse(content));
  } finally {
    clearTimeout(timeout);
  }
}

interface NormalizedAnalysis {
  requirements: Requirement[];
  matches: MatchResult[];
  followUps: FollowUpQuestion[];
  warnings: string[];
}

function normalizeAnalysis(
  draft: AnalysisDraft,
  request: JdAnalyzeRequest,
): NormalizedAnalysis {
  const jdText = [request.job.description, request.job.requirements ?? ""].join("\n");
  const factIds = new Set(request.facts.map((fact) => fact.fact_id));
  request.follow_up_answers.forEach((_answer, index) => factIds.add(`answer-${index + 1}`));
  const warnings: string[] = [];

  const requirements: Requirement[] = draft.requirements.map((item, index) => {
    const quote = item.source_quote.trim();
    let sourceQuote = quote;
    if (!quote || !jdText.includes(quote)) {
      warnings.push(`QUOTE_NOT_FOUND:req-${index + 1}`);
      sourceQuote = item.text.slice(0, 300);
    }
    return {
      id: `req-${index + 1}`,
      type: item.type,
      category: item.category || "general",
      text: item.text,
      sourceQuote,
      source: item.type === "inferred" ? "model_inference" : "jd",
    };
  });

  const byIndex = new Map(draft.matches.map((match) => [match.requirement_index, match]));
  const negativeIds = negativeRequirementIds(request);
  const matches: MatchResult[] = requirements.map((requirement, index) => {
    if (negativeIds.has(requirement.id)) {
      return {
        requirementId: requirement.id,
        state: "not_matched",
        evidenceIds: [],
        reason: "用户确认没有相关经历",
      };
    }

    const match = byIndex.get(index);
    if (!match) {
      return {
        requirementId: requirement.id,
        state: requirement.type === "inferred" ? "pending" : "not_matched",
        evidenceIds: [],
        reason: "模型未给出匹配",
      };
    }

    const evidenceIds = match.evidence_ids.filter((id) => factIds.has(id));
    if (match.state === "matched" && evidenceIds.length === 0) {
      warnings.push(`MATCHED_WITHOUT_EVIDENCE:${requirement.id}`);
      return {
        requirementId: requirement.id,
        state: "insufficient",
        evidenceIds: [],
        reason: match.reason || "缺少已确认证据",
      };
    }
    return {
      requirementId: requirement.id,
      state: match.state,
      evidenceIds,
      reason: match.reason,
    };
  });

  const stateById = new Map(matches.map((match) => [match.requirementId, match.state]));
  const followUps: FollowUpQuestion[] = draft.follow_ups
    .map((item): FollowUpQuestion | null => {
      const requirement = requirements[item.requirement_index];
      if (!requirement) return null;
      const state = stateById.get(requirement.id);
      if (state !== "insufficient" && state !== "pending") return null;
      const result: FollowUpQuestion = {
        requirement_id: requirement.id,
        question: item.question,
      };
      if (item.why) result.why = item.why;
      return result;
    })
    .filter((item): item is FollowUpQuestion => item !== null)
    .slice(0, 6);

  return { requirements, matches, followUps, warnings };
}

function keywordOverlap(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  const tokens = new Set<string>();

  for (const match of a.matchAll(/[a-z][a-z0-9+#.]{1,}/g)) {
    if (match[0].length >= 2) tokens.add(match[0]);
  }
  for (const segment of a.split(/[^一-龥]+/)) {
    for (let index = 0; index + 2 <= segment.length; index += 1) {
      tokens.add(segment.slice(index, index + 2));
    }
  }

  let hits = 0;
  for (const token of tokens) {
    if (token.length >= 2 && b.includes(token)) hits += 1;
  }
  return hits;
}

function heuristicAnalysis(
  request: JdAnalyzeRequest,
  generatedAt: string,
): JdAnalyzeResponse {
  const jdText = [request.job.description, request.job.requirements ?? ""].join("\n");
  const lines = jdText
    .split(/\n|(?=\d+[、.])|；|;/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 6)
    .slice(0, 12);

  const requirements: Requirement[] = lines.map((line, index) => ({
    id: `req-${index + 1}`,
    type: /优先|加分/.test(line)
      ? "preferred"
      : /本科|硕士|博士|学历|专业|届/.test(line)
        ? "hard"
        : "core",
    category: "general",
    text: line.slice(0, 300),
    sourceQuote: line.slice(0, 300),
    source: "jd",
  }));

  const answers = request.follow_up_answers.map((answer, index) => ({
    fact_id: `answer-${index + 1}`,
    label: "追问回答",
    value: answer.answer,
  }));
  const facts = [
    ...request.facts.filter((fact) => fact.category !== "basic"),
    ...answers,
  ];

  const negativeIds = negativeRequirementIds(request);
  const matches: MatchResult[] = requirements.map((requirement) => {
    if (negativeIds.has(requirement.id)) {
      return {
        requirementId: requirement.id,
        state: "not_matched",
        evidenceIds: [],
        reason: "用户确认没有相关经历",
      };
    }

    const scored = facts
      .map((fact) => ({
        fact,
        score: keywordOverlap(requirement.text, `${fact.label} ${fact.value}`),
      }))
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score);

    const strong = scored.filter((item) => item.score >= 2);
    if (strong.length) {
      return {
        requirementId: requirement.id,
        state: "matched",
        evidenceIds: strong.slice(0, 3).map((item) => item.fact.fact_id),
        reason: `命中：${strong.slice(0, 3).map((item) => item.fact.label).join("、")}`,
      };
    }
    if (scored.length) {
      return {
        requirementId: requirement.id,
        state: "insufficient",
        evidenceIds: scored.slice(0, 3).map((item) => item.fact.fact_id),
        reason: "有相关经历，但缺少职责、方法或结果细节",
      };
    }
    if (requirement.type === "inferred") {
      return {
        requirementId: requirement.id,
        state: "pending",
        evidenceIds: [],
        reason: "推断项，暂无已确认证据",
      };
    }
    return {
      requirementId: requirement.id,
      state: "not_matched",
      evidenceIds: [],
      reason: "未检索到证据",
    };
  });

  const followUps: FollowUpQuestion[] = matches
    .filter((match) => match.state === "insufficient")
    .slice(0, 2)
    .map((match) => ({
      requirement_id: match.requirementId,
      question: `针对「${
        requirements.find((item) => item.id === match.requirementId)?.text ?? ""
      }」，你具体负责什么？结果如何？`,
      why: "缺少职责/结果",
    }));

  const coverage = calculateCoverage(
    matches.filter((match) => match.state === "matched").length,
    requirements.length,
  );

  return jdAnalyzeResponseSchema.parse({
    requirements,
    matches,
    follow_ups: followUps,
    coverage,
    degraded: true,
    mode: "heuristic",
    warnings: ["HEURISTIC_FALLBACK"],
    generated_at: generatedAt,
  });
}

export async function analyzeJob(request: JdAnalyzeRequest): Promise<JdAnalyzeResponse> {
  const generatedAt = new Date().toISOString();
  const config = resolveProviderConfig();
  if (config.mode === "mock") return heuristicAnalysis(request, generatedAt);

  try {
    const draft =
      config.mode === "anthropic"
        ? await analyzeWithAnthropic(request, config)
        : await analyzeWithLlm(request, config);

    if (draft.requirements.length === 0) {
      return {
        ...heuristicAnalysis(request, generatedAt),
        warnings: ["AI_EMPTY_REQUIREMENTS", "HEURISTIC_FALLBACK"],
      };
    }

    const normalized = normalizeAnalysis(draft, request);
    return jdAnalyzeResponseSchema.parse({
      requirements: normalized.requirements,
      matches: normalized.matches,
      follow_ups: normalized.followUps,
      warnings: normalized.warnings,
      coverage: calculateCoverage(
        normalized.matches.filter((match) => match.state === "matched").length,
        normalized.requirements.length,
      ),
      degraded: false,
      mode: "ai",
      generated_at: generatedAt,
    });
  } catch (error) {
    console.warn(
      "[fitproof] jd analyze fallback",
      JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      }),
    );
    return {
      ...heuristicAnalysis(request, generatedAt),
      warnings: ["AI_FAILED", "HEURISTIC_FALLBACK"],
    };
  }
}
