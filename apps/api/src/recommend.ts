import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type {
  JobPosting,
  JobRecommendRequest,
  JobRecommendResponse,
  RecommendationProfile,
} from "@fitproof/contracts";
import { jobRecommendResponseSchema } from "@fitproof/contracts";
import {
  comparePublishTimeDesc,
  hasMatchEvidence,
  prefilterJobs,
  rankRecommendations,
  type MatchProfile,
} from "@fitproof/domain";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const MAX_CANDIDATES = 30;
const MAX_DESCRIPTION_CHARS = 400;
const MAX_REQUIREMENTS_CHARS = 250;
const LLM_TIMEOUT_MS = 150_000;

const rankingSchema = z.object({
  rankings: z
    .array(
      z.object({
        job_id: z.string().min(1),
        score: z.number().min(0).max(100),
        reason: z.string().max(200),
      }),
    )
    .max(60),
});

type Ranking = z.infer<typeof rankingSchema>["rankings"][number];

function toMatchProfile(profile: RecommendationProfile): MatchProfile {
  return {
    degree: profile.degree,
    major: profile.major,
    education: profile.education,
    experiences: profile.experiences,
    projects: profile.projects,
    skills: profile.skills,
    preferences: profile.preferences,
    other: profile.other,
  };
}

function buildProfileText(profile: RecommendationProfile): string {
  const lines: string[] = [];
  const basic = [
    profile.degree ? `学历：${profile.degree}` : "",
    profile.major ? `专业：${profile.major}` : "",
    profile.school ? `学校：${profile.school}` : "",
    profile.graduation_year ? `毕业年份：${profile.graduation_year}` : "",
  ].filter(Boolean);
  if (basic.length) lines.push(basic.join("；"));

  const list = (label: string, values: string[]) => {
    const items = values.map((value) => value.trim()).filter(Boolean);
    if (items.length) lines.push(`${label}：\n${items.map((item) => `- ${item}`).join("\n")}`);
  };

  list("教育", profile.education);
  list("技能", profile.skills);
  list("经历", profile.experiences);
  list("项目", profile.projects);
  list("求职意向", profile.preferences);
  list("其他", profile.other);

  return lines.join("\n");
}

function buildPrompt(
  profile: RecommendationProfile,
  candidates: JobPosting[],
  limit: number,
): string {
  const jobs = candidates.map((job) => ({
    job_id: job.job_id,
    title: job.title,
    location: job.location,
    description: job.description?.slice(0, MAX_DESCRIPTION_CHARS) ?? null,
    requirements: job.requirements?.slice(0, MAX_REQUIREMENTS_CHARS) ?? null,
  }));

  return [
    "你是招聘匹配专家。请根据候选人的简历画像，对岗位做语义匹配评分（0-100），只输出 JSON。",
    "评分标准：",
    "- 90-100：高度匹配，职责/技能/经历直接对应；",
    "- 70-89：较匹配，大部分要求能覆盖；",
    "- 50-69：有一定相关性，但存在明显缺口；",
    "- 0-49：不匹配。",
    "注意：",
    "1. 结合岗位职责与要求，不要只看标题。",
    "2. 不要因为专业名称相同就给高分；以实际职责、技能与经历为准。",
    "3. 只对 >=40 分的岗位输出；不相关岗位可以省略。",
    `4. 最多输出 ${limit} 条，按分数降序。`,
    "5. reason 用一句话说明匹配依据，不展示给用户。",
    'JSON 形式：{"rankings":[{"job_id":"...","score":85,"reason":"..."}]}',
    "",
    "候选人画像：",
    buildProfileText(profile),
    "",
    "岗位列表（JSON）：",
    JSON.stringify(jobs),
  ].join("\n");
}

async function recommendWithAnthropic(
  profile: RecommendationProfile,
  candidates: JobPosting[],
  config: ProviderConfig,
  limit: number,
): Promise<Ranking[]> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.parse({
    model: config.model,
    max_tokens: 8_000,
    system: "你是招聘匹配专家，只输出合法 JSON。",
    messages: [{ role: "user", content: buildPrompt(profile, candidates, limit) }],
    output_config: {
      format: zodOutputFormat(rankingSchema),
    },
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`RANKING_${response.stop_reason.toUpperCase()}`);
  }
  if (!response.parsed_output) {
    throw new Error("RANKING_EMPTY_OUTPUT");
  }
  return response.parsed_output.rankings;
}

async function recommendWithLlm(
  profile: RecommendationProfile,
  candidates: JobPosting[],
  config: ProviderConfig,
  limit: number,
): Promise<Ranking[]> {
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
          { role: "system", content: "你是招聘匹配专家，只输出合法 JSON。" },
          { role: "user", content: buildPrompt(profile, candidates, limit) },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`LLM_HTTP_${response.status}`);
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("LLM_EMPTY_RESPONSE");

    return rankingSchema.parse(JSON.parse(content)).rankings;
  } finally {
    clearTimeout(timeout);
  }
}

function keywordFallback(
  candidates: JobPosting[],
  profile: MatchProfile,
  limit: number,
  generatedAt: string,
  warnings: string[],
): JobRecommendResponse {
  return jobRecommendResponseSchema.parse({
    items: rankRecommendations(candidates, profile, limit),
    degraded: true,
    mode: "keyword",
    warnings,
    generated_at: generatedAt,
  });
}

export async function recommendJobs(request: JobRecommendRequest): Promise<JobRecommendResponse> {
  const generatedAt = new Date().toISOString();
  const matchProfile = toMatchProfile(request.profile);

  if (!hasMatchEvidence(matchProfile)) {
    return jobRecommendResponseSchema.parse({
      items: [],
      degraded: true,
      mode: "keyword",
      warnings: ["PROFILE_INSUFFICIENT"],
      generated_at: generatedAt,
    });
  }

  const candidates = prefilterJobs(request.jobs, matchProfile, MAX_CANDIDATES);
  if (candidates.length === 0) {
    return jobRecommendResponseSchema.parse({
      items: [],
      degraded: true,
      mode: "keyword",
      warnings: ["NO_CANDIDATES"],
      generated_at: generatedAt,
    });
  }

  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    return keywordFallback(candidates, matchProfile, request.limit, generatedAt, [
      "MOCK_PROVIDER",
    ]);
  }

  try {
    const rankings =
      config.mode === "anthropic"
        ? await recommendWithAnthropic(request.profile, candidates, config, request.limit)
        : await recommendWithLlm(request.profile, candidates, config, request.limit);

    const byId = new Map(candidates.map((job) => [job.job_id, job]));
    const items = rankings
      .filter((ranking) => byId.has(ranking.job_id))
      .map((ranking) => {
        const job = byId.get(ranking.job_id)!;
        return {
          job_id: job.job_id,
          title: job.title,
          company: job.company,
          score: Math.max(0, Math.min(100, Math.round(ranking.score))),
          location: job.location,
          publish_time: job.publish_time,
          deadline: job.deadline,
          url: job.url,
          matched_keywords: [],
          reason: ranking.reason,
        };
      })
      .sort(
        (left, right) =>
          right.score - left.score ||
          comparePublishTimeDesc(left.publish_time, right.publish_time) ||
          left.job_id.localeCompare(right.job_id),
      )
      .slice(0, request.limit);

    if (items.length === 0) {
      return keywordFallback(candidates, matchProfile, request.limit, generatedAt, [
        "AI_EMPTY_RANKING",
      ]);
    }

    return jobRecommendResponseSchema.parse({
      items,
      degraded: false,
      mode: "ai",
      warnings: [],
      generated_at: generatedAt,
    });
  } catch (error) {
    console.warn(
      "[fitproof] recommend fallback",
      JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
        candidates: candidates.length,
      }),
    );
    return keywordFallback(candidates, matchProfile, request.limit, generatedAt, ["AI_FAILED"]);
  }
}
