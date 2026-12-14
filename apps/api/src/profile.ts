import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { FactCandidate, SourceBlock } from "@fitproof/contracts";
import { profileParseResponseSchema } from "@fitproof/contracts";
import { locateQuote, normalizeFactValue } from "@fitproof/domain";

export interface ParseResult {
  document_id: string;
  candidates: FactCandidate[];
  degraded: boolean;
  warnings: string[];
}

const MAX_CANDIDATES = 100;
const MAX_BLOCK_CHARS = 60_000;

interface CandidateDraft {
  category: FactCandidate["category"];
  label: string;
  value: string;
  confidence: number;
}

type ResumeSection = "education" | "experience" | "project" | "skill" | "preference";

const SECTION_LABELS: Record<ResumeSection, string> = {
  education: "教育经历",
  experience: "实习/工作经历",
  project: "项目经历",
  skill: "技能",
  preference: "求职意向",
};

const SECTION_PATTERNS: Array<[RegExp, ResumeSection]> = [
  [/^教育(背景|经历)?\s*[:：]?$/, "education"],
  [/^实习经历\s*[:：]?$/, "experience"],
  [/^工作经历\s*[:：]?$/, "experience"],
  [/^项目经历\s*[:：]?$/, "project"],
  [/^技能(特长)?\s*[:：]?$/, "skill"],
  [/^专业技能\s*[:：]?$/, "skill"],
  [/^求职意向\s*[:：]?$/, "preference"],
  [/^期望(岗位|城市|职位)?\s*[:：]?$/, "preference"],
];

function detectSection(line: string): ResumeSection | null {
  for (const [pattern, section] of SECTION_PATTERNS) {
    if (pattern.test(line)) return section;
  }
  return null;
}

function classifyLine(line: string, section: ResumeSection | null): CandidateDraft | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (section) {
    return {
      category: section,
      label: SECTION_LABELS[section],
      value: normalizeFactValue(trimmed),
      confidence:
        section === "education"
          ? 0.8
          : section === "experience"
            ? 0.7
            : section === "project"
              ? 0.68
              : section === "skill"
                ? 0.66
                : 0.72,
    };
  }

  const name = trimmed.match(/^(?:姓名|Name)\s*[:：]\s*(.+)$/i);
  if (name?.[1]) {
    return {
      category: "basic",
      label: "姓名",
      value: normalizeFactValue(name[1]),
      confidence: 0.9,
    };
  }

  if (/^(?:电话|手机|Tel|Phone)\s*[:：]/i.test(trimmed)) {
    return null;
  }

  if (/教育|本科|硕士|博士|大学|学院|学校|专业/.test(trimmed)) {
    return {
      category: "education",
      label: "教育经历",
      value: normalizeFactValue(trimmed),
      confidence: 0.8,
    };
  }

  if (/实习|工作经历|任职|公司|岗位职责/.test(trimmed)) {
    return {
      category: "experience",
      label: "实习/工作经历",
      value: normalizeFactValue(trimmed),
      confidence: 0.7,
    };
  }

  if (/项目|课题|实践/.test(trimmed)) {
    return {
      category: "project",
      label: "项目经历",
      value: normalizeFactValue(trimmed),
      confidence: 0.68,
    };
  }

  if (/技能|Excel|SQL|Python|Office|英语|证书|数据分析/.test(trimmed)) {
    return {
      category: "skill",
      label: "技能",
      value: normalizeFactValue(trimmed),
      confidence: 0.66,
    };
  }

  if (/求职意向|期望|意向城市|目标岗位|到岗/.test(trimmed)) {
    return {
      category: "preference",
      label: "求职意向",
      value: normalizeFactValue(trimmed),
      confidence: 0.72,
    };
  }

  return null;
}

export function parseResumeMock(documentId: string, blocks: SourceBlock[]): ParseResult {
  const candidates: FactCandidate[] = [];
  const seen = new Set<string>();
  let index = 0;

  for (const block of blocks) {
    const lines = block.text.split(/\r?\n/);
    let section: ResumeSection | null = null;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const nextSection = detectSection(trimmed);
      if (nextSection) {
        section = nextSection;
        continue;
      }
      const draft = classifyLine(line, section);
      if (!draft) continue;
      const quote = line.trim();
      const range = locateQuote(block.text, quote);
      if (!range) continue;
      const key = `${draft.category}:${draft.value}`;
      if (seen.has(key)) continue;
      seen.add(key);

      candidates.push({
        candidate_id: `mock-${index + 1}`,
        category: draft.category,
        label: draft.label,
        value: draft.value,
        quote,
        block_id: block.block_id,
        start: range.start,
        end: range.end,
        confidence: draft.confidence,
        entity_key: draft.label,
        source: "resume",
        status: "pending",
      });

      index += 1;
      if (candidates.length >= MAX_CANDIDATES) break;
    }
    if (candidates.length >= MAX_CANDIDATES) break;
  }

  return {
    document_id: documentId,
    candidates,
    degraded: true,
    warnings:
      candidates.length === 0
        ? ["MOCK_PROVIDER", "NO_CANDIDATES"]
        : ["MOCK_PROVIDER"],
  };
}

interface LlmCandidate {
  category: FactCandidate["category"];
  label: string;
  value: string;
  quote: string;
  block_id: string;
  start?: number;
  end?: number;
  confidence?: number;
  entity_key?: string;
}

const extractionSchema = z.object({
  candidates: z
    .array(
      z.object({
        category: z.enum([
          "basic",
          "education",
          "experience",
          "project",
          "skill",
          "preference",
          "other",
        ]),
        label: z.string().min(1).max(80),
        value: z.string().min(1).max(4_000),
        quote: z.string().min(1).max(4_000),
        block_id: z.string().min(1),
        confidence: z.number().min(0).max(1).optional(),
        entity_key: z.string().optional(),
      }),
    )
    .max(MAX_CANDIDATES),
});

function buildPrompt(blocks: SourceBlock[]): string {
  const text = blocks
    .map((block) =>
      [
        `<block id="${block.block_id}" page="${block.page ?? "null"}">`,
        block.text.slice(0, MAX_BLOCK_CHARS),
        "</block>",
      ].join("\n"),
    )
    .join("\n\n");

  return [
    "你是一个严格的信息抽取器。请从简历文本中抽取候选事实，只输出 JSON。",
    'JSON 形式：{"candidates":[{"category":"basic|education|experience|project|skill|preference|other","label":"短标签","value":"事实值","quote":"简历原文中的精确子串","block_id":"来源块 id","confidence":0到1,"entity_key":"可选分组"}]}',
    "规则：",
    "1. quote 必须是来源块原文的精确子串，不能改写、不能补造。",
    "2. 只抽取文本中明确出现的事实；推断内容不要输出。",
    "3. 每条事实尽量短，聚焦学历、经历、项目、技能、求职意向。",
    "4. 简历中出现的姓名、电话、邮箱、身份证号、住址、政治面貌等字段都可以抽取；只抽取原文，不要推断或补造。",
    "5. block_id 只填 <block> 的 id 属性值，不要带 page、方括号或其他文字。",
    "6. 如果简历没有可抽取事实，返回空 candidates 数组。",
    "7. 控制输出长度：最多 60 条候选；每条 value 不超过 120 字，quote 只保留最小可验证片段；同一事实不要重复输出。",
    "",
    text,
  ].join("\n");
}

function resolveBlock(
  blocks: SourceBlock[],
  blockMap: Map<string, SourceBlock>,
  rawBlockId: string,
): SourceBlock | null {
  const direct = blockMap.get(rawBlockId);
  if (direct) return direct;

  const cleaned = rawBlockId
    .replace(/^\[|\]$/g, "")
    .replace(/^block_id\s*[:=]\s*/i, "")
    .trim();
  const normalized = cleaned.split(/\s+/)[0]?.replace(/["']/g, "");
  if (normalized) {
    const byNormalized = blockMap.get(normalized);
    if (byNormalized) return byNormalized;
  }

  return blocks.find((block) => rawBlockId.startsWith(block.block_id)) ?? null;
}

function mapCandidates(
  blocks: SourceBlock[],
  raw: LlmCandidate[],
  prefix: string,
): { candidates: FactCandidate[]; warnings: string[] } {
  const blockMap = new Map(blocks.map((block) => [block.block_id, block]));
  const candidates: FactCandidate[] = [];
  const warnings: string[] = [];

  for (const [index, candidate] of raw.entries()) {
    const block = resolveBlock(blocks, blockMap, candidate.block_id?.trim() ?? "");
    if (!block) {
      warnings.push(`UNKNOWN_BLOCK:${candidate.block_id}`);
      continue;
    }
    const quote = candidate.quote?.trim();
    if (!quote) continue;
    const range =
      typeof candidate.start === "number" &&
      typeof candidate.end === "number" &&
      block.text.slice(candidate.start, candidate.end) === quote
        ? { start: candidate.start, end: candidate.end }
        : locateQuote(block.text, quote);
    if (!range) {
      warnings.push(`QUOTE_NOT_FOUND:${candidate.block_id}`);
      continue;
    }

    candidates.push({
      candidate_id: `${prefix}-${index + 1}`,
      category: candidate.category,
      label: candidate.label,
      value: normalizeFactValue(candidate.value || quote),
      quote,
      block_id: block.block_id,
      start: range.start,
      end: range.end,
      confidence: Math.max(0, Math.min(1, candidate.confidence ?? 0.7)),
      entity_key: candidate.entity_key,
      source: "resume",
      status: "pending",
    });
    if (candidates.length >= MAX_CANDIDATES) break;
  }

  return { candidates, warnings };
}

export type ProviderMode = "mock" | "anthropic" | "openai-compatible";

export interface ProviderConfig {
  mode: ProviderMode;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function resolveProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const apiKey = env.FITPROOF_API_KEY?.trim() ?? "";
  const rawBase = env.FITPROOF_BASE_URL?.trim() ?? "";
  const rawModel = env.FITPROOF_MODEL?.trim() ?? "";
  const explicit = env.FITPROOF_PROVIDER?.trim().toLowerCase();

  if (!apiKey || explicit === "mock") {
    return { mode: "mock", apiKey: "", baseUrl: "", model: "" };
  }

  const anthropic =
    explicit === "anthropic" ||
    (!explicit && (/anthropic\.com/i.test(rawBase) || /^claude[-]/i.test(rawModel)));

  if (anthropic) {
    let baseUrl = (rawBase || "https://api.anthropic.com").replace(/\/+$/, "");
    if (baseUrl.endsWith("/v1")) baseUrl = baseUrl.slice(0, -3);
    return {
      mode: "anthropic",
      apiKey,
      baseUrl,
      model: rawModel || "claude-opus-5-5",
    };
  }

  let baseUrl = (rawBase || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  if (!/\/v1$/.test(baseUrl)) baseUrl = `${baseUrl}/v1`;
  return {
    mode: "openai-compatible",
    apiKey,
    baseUrl,
    model: rawModel || "deepseek-chat",
  };
}

function anthropicWarning(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "ANTHROPIC_401";
  if (error instanceof Anthropic.RateLimitError) return "ANTHROPIC_429";
  if (error instanceof Anthropic.APIError) {
    return `ANTHROPIC_HTTP_${error.status ?? "ERROR"}`;
  }
  return `ANTHROPIC_ERROR:${error instanceof Error ? error.name : "UNKNOWN"}`;
}

export interface ParseOptions {
  /** 从 HTTP 任务传入；用户取消或任务超时后中止底层模型请求。 */
  signal?: AbortSignal;
}

async function parseResumeWithAnthropic(
  documentId: string,
  blocks: SourceBlock[],
  config: ProviderConfig,
  options: ParseOptions = {},
): Promise<ParseResult | null> {
  if (config.mode !== "anthropic") return null;

  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    // 真实简历可能输出 60–80 条候选，14k+ output tokens；留足生成时间。
    timeout: 300_000,
    maxRetries: 0,
  });

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await client.messages.parse(
        {
          model: config.model,
          // 16k 在真实简历上会偶发截断（输出 14.5k 已接近上限），提高上限。
          max_tokens: 32_000,
          system:
            "你是一个严格的信息抽取器。只抽取简历原文中明确出现的事实，所有 quote 必须是来源块原文的精确子串；不要补造、不要推断。",
          messages: [{ role: "user", content: buildPrompt(blocks) }],
          output_config: {
            format: zodOutputFormat(extractionSchema),
          },
        },
        options.signal ? { signal: options.signal } : undefined,
      );

      if (response.stop_reason === "refusal") {
        return {
          document_id: documentId,
          candidates: [],
          degraded: true,
          warnings: ["ANTHROPIC_REFUSAL"],
        };
      }

      if (response.stop_reason === "max_tokens") {
        return {
          document_id: documentId,
          candidates: [],
          degraded: true,
          warnings: ["ANTHROPIC_MAX_TOKENS"],
        };
      }

      const parsed = response.parsed_output;
      if (parsed) {
        const { candidates, warnings } = mapCandidates(
          blocks,
          parsed.candidates as LlmCandidate[],
          "anthropic",
        );

        return {
          document_id: documentId,
          candidates,
          degraded: false,
          warnings,
        };
      }

      // 网关偶发返回不可解析的 JSON；重试一次，仍失败再返回可读警告。
      console.warn(
        "[fitproof] anthropic empty output",
        JSON.stringify({
          attempt,
          stop_reason: response.stop_reason,
          usage: response.usage,
          blocks: response.content?.map((block) => block.type),
        }),
      );
    }

    return {
      document_id: documentId,
      candidates: [],
      degraded: true,
      warnings: ["ANTHROPIC_EMPTY_OUTPUT"],
    };
  } catch (error) {
    console.error(
      "[fitproof] anthropic error",
      JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message.slice(0, 800) : String(error).slice(0, 800),
        causeName: error instanceof Error && error.cause instanceof Error ? error.cause.name : null,
        causeMessage:
          error instanceof Error && error.cause instanceof Error
            ? error.cause.message.slice(0, 800)
            : null,
      }),
    );
    return {
      document_id: documentId,
      candidates: [],
      degraded: true,
      warnings: [anthropicWarning(error)],
    };
  }
}

async function parseResumeWithLlm(
  documentId: string,
  blocks: SourceBlock[],
  config: ProviderConfig,
  options: ParseOptions = {},
): Promise<ParseResult | null> {
  if (config.mode !== "openai-compatible") return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("timeout")), 120_000);
  timeout.unref?.();
  const onAbort = () => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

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
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "你只输出合法 JSON，不输出 Markdown。所有 quote 必须来自用户提供的简历原文。",
          },
          { role: "user", content: buildPrompt(blocks) },
        ],
      }),
    });

    if (!response.ok) {
      return {
        document_id: documentId,
        candidates: [],
        degraded: true,
        warnings: [`LLM_HTTP_${response.status}`],
      };
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    if (!content) {
      return {
        document_id: documentId,
        candidates: [],
        degraded: true,
        warnings: ["LLM_EMPTY_RESPONSE"],
      };
    }

    const parsed = JSON.parse(content) as { candidates?: LlmCandidate[] };
    const { candidates, warnings } = mapCandidates(blocks, parsed.candidates ?? [], "llm");

    return {
      document_id: documentId,
      candidates,
      degraded: false,
      warnings,
    };
  } catch (error) {
    return {
      document_id: documentId,
      candidates: [],
      degraded: true,
      warnings: [
        error instanceof Error && error.name === "AbortError"
          ? "LLM_TIMEOUT"
          : "LLM_ERROR",
      ],
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function ensureNameCandidate(blocks: SourceBlock[], result: ParseResult): ParseResult {
  if (
    result.candidates.some(
      (candidate) => candidate.category === "basic" && /姓名|Name/i.test(candidate.label),
    )
  ) {
    return result;
  }

  const block = blocks[0];
  if (!block) return result;
  const firstLine = block.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return result;

  const match = firstLine.match(/^([一-龥]{2,4}?)(?:的简历|简历|[-–—·\s]|$)/);
  const name = match?.[1]?.trim();
  if (!name || ["个人", "简历", "求职", "个人简历", "求职简历", "基本信息"].includes(name)) {
    return result;
  }

  const range = locateQuote(block.text, name) ?? locateQuote(block.text, firstLine);
  if (!range) return result;

  const candidate: FactCandidate = {
    candidate_id: "name-fallback",
    category: "basic",
    label: "姓名",
    value: name,
    quote: block.text.slice(range.start, range.end),
    block_id: block.block_id,
    start: range.start,
    end: range.end,
    confidence: 0.8,
    entity_key: "姓名",
    source: "resume",
    status: "pending",
  };

  return {
    ...result,
    candidates: [candidate, ...result.candidates].slice(0, MAX_CANDIDATES),
  };
}

export async function parseResume(
  documentId: string,
  blocks: SourceBlock[],
  options: ParseOptions = {},
): Promise<ParseResult> {
  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    return profileParseResponseSchema.parse(
      ensureNameCandidate(blocks, parseResumeMock(documentId, blocks)),
    );
  }

  const result =
    config.mode === "anthropic"
      ? await parseResumeWithAnthropic(documentId, blocks, config, options)
      : await parseResumeWithLlm(documentId, blocks, config, options);

  if (result) {
    return profileParseResponseSchema.parse(ensureNameCandidate(blocks, result));
  }

  return profileParseResponseSchema.parse({
    document_id: documentId,
    candidates: [],
    degraded: true,
    warnings: ["PROVIDER_UNAVAILABLE"],
  });
}
