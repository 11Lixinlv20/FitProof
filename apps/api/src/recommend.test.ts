import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobPosting, RecommendationProfile } from "@fitproof/contracts";
import { recommendJobs } from "./recommend.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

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

const jobs: JobPosting[] = [
  {
    job_id: "100",
    title: "产品运营实习生",
    company: "字节跳动",
    location: "上海",
    publish_time: "2026-12-01",
    deadline: "2027-01-15",
    url: "https://jobs.bytedance.com/campus/position/100/detail",
    description: "负责用户增长与活动运营。",
    requirements: "本科及以上学历。",
    source: "api",
  },
  {
    job_id: "200",
    title: "用户运营实习生",
    company: "字节跳动",
    location: "上海",
    publish_time: "2026-12-02",
    deadline: "2027-01-15",
    url: "https://jobs.bytedance.com/campus/position/200/detail",
    description: "负责社群运营与活动转化。",
    requirements: "本科及以上学历。",
    source: "api",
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
          id: "msg_rec",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                rankings: [
                  { job_id: "200", score: 88, reason: "社群运营经历直接对应" },
                  { job_id: "100", score: 55, reason: "技能部分相关" },
                  { job_id: "unknown", score: 99, reason: "should be dropped" },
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

describe("LLM job recommendation", () => {
  it("ranks jobs with the model and drops unknown ids", async () => {
    useAnthropicMock();

    const result = await recommendJobs({ profile, jobs, limit: 10 });

    expect(result.mode).toBe("ai");
    expect(result.degraded).toBe(false);
    expect(result.items.map((item) => item.job_id)).toEqual(["200", "100"]);
    expect(result.items[0]).toMatchObject({
      title: "用户运营实习生",
      score: 88,
      location: "上海",
      reason: "社群运营经历直接对应",
    });
  });

  it("falls back to keyword ranking without a provider key", async () => {
    process.env = { ...previousEnv };
    process.env.FITPROOF_PROVIDER = "mock";

    const result = await recommendJobs({ profile, jobs, limit: 10 });

    expect(result.mode).toBe("keyword");
    expect(result.degraded).toBe(true);
    expect(result.warnings).toContain("MOCK_PROVIDER");
    expect(result.items.length).toBeGreaterThan(0);
  });

  it("returns no recommendations when the profile has no evidence", async () => {
    process.env = { ...previousEnv };
    process.env.FITPROOF_PROVIDER = "mock";

    const result = await recommendJobs({
      profile: {
        degree: null,
        major: null,
        school: null,
        graduation_year: null,
        education: [],
        experiences: [],
        projects: [],
        skills: [],
        preferences: [],
        other: [],
      },
      jobs,
      limit: 10,
    });

    expect(result.items).toEqual([]);
    expect(result.warnings).toContain("PROFILE_INSUFFICIENT");
  });
});
