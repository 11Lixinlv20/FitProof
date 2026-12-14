import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  EvidenceFactInput,
  JobDetail,
  RecommendationProfile,
} from "@fitproof/contracts";
import { analyzeJob } from "./jd.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

const job: JobDetail = {
  job_id: "100",
  title: "产品运营实习生",
  company: "字节跳动",
  location: "上海",
  description: "负责用户增长、活动运营与数据分析。",
  requirements:
    "1、本科及以上学历；2、有活动运营经验者优先；3、熟练使用 Excel；4、会 SQL 者优先。",
  url: "https://jobs.bytedance.com/campus/position/100/detail",
};

const profile: RecommendationProfile = {
  degree: "本科",
  major: "市场营销",
  school: "示例大学",
  graduation_year: "2026",
  education: ["市场营销本科（2022–2026）"],
  experiences: ["校园活动运营实习，负责社群招募与渠道跟踪"],
  projects: [],
  skills: ["Excel 数据分析"],
  preferences: ["产品运营，上海"],
  other: [],
};

const facts: EvidenceFactInput[] = [
  {
    fact_id: "f1",
    category: "education",
    label: "教育经历",
    value: "市场营销本科（2022–2026）",
    quote: "市场营销本科（2022–2026）",
  },
  {
    fact_id: "f2",
    category: "experience",
    label: "实习经历",
    value: "校园活动运营实习，负责社群招募",
    quote: "校园活动运营实习，负责社群招募",
  },
  {
    fact_id: "f3",
    category: "skill",
    label: "技能",
    value: "Excel 数据分析",
    quote: "Excel 数据分析",
  },
];

function useAnthropicMock(): void {
  process.env.FITPROOF_PROVIDER = "anthropic";
  process.env.FITPROOF_API_KEY = "sk-ant-test";
  process.env.FITPROOF_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.FITPROOF_MODEL = "claude-opus-5-5";
}

beforeAll(async () => {
  server = createServer((request, response) => {
    request.on("data", () => undefined);
    request.on("end", () => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "msg_jd",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                requirements: [
                  {
                    type: "hard",
                    category: "学历",
                    text: "本科及以上学历",
                    source_quote: "本科及以上学历",
                  },
                  {
                    type: "core",
                    category: "运营",
                    text: "活动运营经验",
                    source_quote: "有活动运营经验者优先",
                  },
                  {
                    type: "hard",
                    category: "技能",
                    text: "熟练使用 Excel",
                    source_quote: "熟练使用 Excel",
                  },
                  {
                    type: "preferred",
                    category: "数据",
                    text: "SQL 使用能力",
                    source_quote: "SQL 不在 JD 原文中",
                  },
                ],
                matches: [
                  {
                    requirement_index: 0,
                    state: "matched",
                    evidence_ids: ["f1"],
                    reason: "本科学历",
                  },
                  {
                    requirement_index: 1,
                    state: "matched",
                    evidence_ids: ["f2"],
                    reason: "活动运营实习",
                  },
                  {
                    requirement_index: 2,
                    state: "matched",
                    evidence_ids: ["f3"],
                    reason: "Excel 技能",
                  },
                  {
                    requirement_index: 3,
                    state: "insufficient",
                    evidence_ids: [],
                    reason: "缺少 SQL 使用场景",
                  },
                ],
                follow_ups: [
                  {
                    requirement_index: 3,
                    question: "你在什么场景下使用过 SQL？",
                    why: "缺少 SQL 证据",
                  },
                ],
              }),
            },
          ],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 20 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  process.env = previousEnv;
});

describe("JD analyze", () => {
  it("parses requirements, matches four states and generates follow-ups", async () => {
    useAnthropicMock();

    const result = await analyzeJob({
      job,
      profile,
      facts,
      follow_up_answers: [],
    });

    expect(result.mode).toBe("ai");
    expect(result.degraded).toBe(false);
    expect(result.requirements).toHaveLength(4);
    expect(result.requirements[0]).toMatchObject({
      id: "req-1",
      type: "hard",
      source: "jd",
    });
    expect(result.matches.map((match) => match.state)).toEqual([
      "matched",
      "matched",
      "matched",
      "insufficient",
    ]);
    expect(result.coverage).toBe(75);
    expect(result.follow_ups).toHaveLength(1);
    expect(result.follow_ups[0]).toMatchObject({
      requirement_id: "req-4",
      question: "你在什么场景下使用过 SQL？",
    });
    // 模型引用的 quote 不在 JD 原文中时会降级为 text 并记录警告。
    expect(result.warnings).toContain("QUOTE_NOT_FOUND:req-4");
  });

  it("treats a negative follow-up answer as not_matched", async () => {
    useAnthropicMock();

    const result = await analyzeJob({
      job,
      profile,
      facts,
      follow_up_answers: [{ requirement_id: "req-4", answer: "没有，没使用过 SQL" }],
    });

    const match = result.matches.find((item) => item.requirementId === "req-4");
    expect(match).toMatchObject({
      state: "not_matched",
      evidenceIds: [],
    });
    expect(match?.reason).toContain("没有相关经历");
    expect(result.coverage).toBe(75);
  });

  it("downgrades matched without confirmed evidence", async () => {
    useAnthropicMock();
    // 用 mock 的第三个匹配（f3）替换成未知 id，验证服务端降级。
    // 直接复用 analyzeJob，无法改 mock 响应；这里用空 facts 触发 matched 无证据。
    const result = await analyzeJob({
      job,
      profile,
      facts: [],
      follow_up_answers: [],
    });

    expect(result.matches[0]?.state).toBe("insufficient");
    expect(result.warnings).toContain("MATCHED_WITHOUT_EVIDENCE:req-1");
  });

  it("falls back to heuristic analysis without a provider key", async () => {
    process.env = { ...previousEnv };
    process.env.FITPROOF_PROVIDER = "mock";

    const result = await analyzeJob({
      job,
      profile,
      facts,
      follow_up_answers: [],
    });

    expect(result.mode).toBe("heuristic");
    expect(result.degraded).toBe(true);
    expect(result.warnings).toContain("HEURISTIC_FALLBACK");
    expect(result.requirements.length).toBeGreaterThan(0);
    expect(result.matches).toHaveLength(result.requirements.length);
  });
});
