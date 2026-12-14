import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  EvidenceFactInput,
  JdAnalyzeResponse,
  JobDetail,
  RecommendationProfile,
} from "@fitproof/contracts";
import { generateMaterial } from "./material.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

const job: JobDetail = {
  job_id: "100",
  title: "产品运营实习生",
  company: "字节跳动",
  location: "上海",
  description: "负责用户增长、活动运营与数据分析。",
  requirements: "1、本科及以上学历；2、有活动运营经验者优先；3、会 SQL 者优先。",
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

const analysis: JdAnalyzeResponse = {
  requirements: [
    {
      id: "req-1",
      type: "hard",
      category: "学历",
      text: "本科及以上学历",
      sourceQuote: "本科及以上学历",
      source: "jd",
    },
    {
      id: "req-2",
      type: "core",
      category: "运营",
      text: "活动运营经验",
      sourceQuote: "有活动运营经验者优先",
      source: "jd",
    },
    {
      id: "req-3",
      type: "preferred",
      category: "数据",
      text: "SQL 使用能力",
      sourceQuote: "会 SQL 者优先",
      source: "jd",
    },
  ],
  matches: [
    { requirementId: "req-1", state: "matched", evidenceIds: ["f1"], reason: "本科学历" },
    { requirementId: "req-2", state: "matched", evidenceIds: ["f2"], reason: "活动运营实习" },
    { requirementId: "req-3", state: "not_matched", evidenceIds: [], reason: "未检索到 SQL 证据" },
  ],
  follow_ups: [],
  coverage: 67,
  degraded: false,
  mode: "ai",
  warnings: [],
  generated_at: new Date().toISOString(),
};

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
          id: "msg_material",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                diff: [
                  {
                    section: "experience",
                    before: "校园活动运营实习，负责社群招募",
                    after: "校园活动运营实习：负责社群招募与渠道跟踪，支撑活动转化",
                    evidence_ids: ["f2", "unknown"],
                    reason: "贴合活动运营要求",
                  },
                ],
                open_questions: [
                  {
                    question: "请做一次自我介绍。",
                    answer: "市场营销本科，有校园活动运营实习经历。",
                    evidence_ids: ["f1", "f2"],
                  },
                ],
                tailored_resume: {
                  name: "模型编造的名字",
                  headline: "产品运营实习生",
                  summary: "目标产品运营，有活动运营实习经历。",
                  contact: {
                    phone: "13800000000",
                    email: "fake@example.com",
                    location: "上海",
                  },
                  education: [
                    {
                      title: "教育经历",
                      subtitle: null,
                      period: null,
                      bullets: ["市场营销本科（2022–2026）"],
                      evidence_ids: ["f1"],
                    },
                  ],
                  experiences: [
                    {
                      title: "实习经历",
                      subtitle: null,
                      period: null,
                      bullets: ["校园活动运营实习，负责社群招募"],
                      evidence_ids: ["f2"],
                    },
                  ],
                  projects: [],
                  skills: ["Excel 数据分析"],
                  preferences: ["产品运营，上海"],
                },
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

describe("material generate", () => {
  it("generates diff, open questions and computes gaps", async () => {
    useAnthropicMock();

    const result = await generateMaterial({ job, profile, facts, analysis });

    expect(result.mode).toBe("ai");
    expect(result.degraded).toBe(false);
    expect(result.diff).toHaveLength(1);
    expect(result.diff[0].evidence_ids).toEqual(["f2"]); // unknown id 被过滤
    expect(result.open_questions[0].evidence_ids).toEqual(["f1", "f2"]);
    expect(result.gaps).toEqual([
      {
        requirement_id: "req-3",
        text: "SQL 使用能力",
        reason: "未检索到 SQL 证据",
      },
    ]);
    // 模型编造的姓名/联系方式不会进入预览。
    expect(result.tailored_resume.name).toBeNull();
    expect(result.tailored_resume.contact).toEqual({
      phone: null,
      email: null,
      location: null,
    });
  });

  it("falls back to heuristic material without a provider key", async () => {
    process.env = { ...previousEnv };
    process.env.FITPROOF_PROVIDER = "mock";

    const result = await generateMaterial({ job, profile, facts, analysis });

    expect(result.mode).toBe("heuristic");
    expect(result.degraded).toBe(true);
    expect(result.warnings).toContain("HEURISTIC_FALLBACK");
    expect(result.diff.length).toBeGreaterThan(0);
    expect(result.open_questions.length).toBeGreaterThan(0);
    expect(result.gaps).toHaveLength(1);
    expect(result.tailored_resume.name).toBeNull();
  });
});
