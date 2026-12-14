import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProfileStructureFact } from "@fitproof/contracts";
import { structureProfile } from "./structure.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

const facts: ProfileStructureFact[] = [
  {
    fact_id: "f1",
    category: "education",
    label: "教育经历",
    value: "示例大学 市场营销 本科 2022.09-2026.06",
    quote: "示例大学 市场营销 本科 2022.09-2026.06",
  },
  {
    fact_id: "f2",
    category: "education",
    label: "教育经历",
    value: "示例理工大学 计算机 硕士 2026.09-2029.06",
    quote: "示例理工大学 计算机 硕士 2026.09-2029.06",
  },
  {
    fact_id: "f3",
    category: "experience",
    label: "实习经历",
    value: "示例科技 产品运营实习生 2025.06-2025.09 负责社群招募",
    quote: "示例科技 产品运营实习生 2025.06-2025.09 负责社群招募",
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
          id: "msg_structure",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                education: [
                  {
                    school: "示例大学",
                    degree: "本科",
                    major: "市场营销",
                    college: "商学院",
                    lab: null,
                    field: null,
                    mentor: null,
                    start: "2022-09",
                    end: "2026-06",
                    summary: "市场营销本科",
                    evidence_ids: ["f1", "unknown"],
                  },
                  {
                    school: "示例理工大学",
                    degree: "硕士",
                    major: "计算机",
                    college: null,
                    lab: "智能实验室",
                    field: "自然语言处理",
                    mentor: "张老师",
                    start: "2026-09",
                    end: "2029-06",
                    summary: "计算机硕士",
                    evidence_ids: ["f2"],
                  },
                ],
                experiences: [
                  {
                    kind: "internship",
                    organization: "示例科技",
                    title: "产品运营实习生",
                    department: null,
                    location: "上海",
                    start: "2025-06",
                    end: "2025-09",
                    description: "负责社群招募",
                    link: null,
                    evidence_ids: ["f3"],
                  },
                  {
                    kind: "work",
                    organization: "编造公司",
                    title: "编造岗位",
                    department: null,
                    location: null,
                    start: "2020-01",
                    end: "2020-02",
                    description: "没有证据",
                    link: null,
                    evidence_ids: ["unknown"],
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

describe("profile structure", () => {
  it("keeps two education entries and drops entries without valid evidence", async () => {
    useAnthropicMock();
    const result = await structureProfile({ facts });

    expect(result.mode).toBe("ai");
    expect(result.degraded).toBe(false);
    expect(result.education.map((entry) => entry.school)).toEqual([
      "示例大学",
      "示例理工大学",
    ]);
    expect(result.education[0].evidence_ids).toEqual(["f1"]);
    expect(result.education[1]).toMatchObject({
      lab: "智能实验室",
      field: "自然语言处理",
      mentor: "张老师",
    });
    expect(result.experiences).toHaveLength(1);
    expect(result.experiences[0]).toMatchObject({
      kind: "internship",
      organization: "示例科技",
      start: "2025-06",
      end: "2025-09",
    });
  });

  it("falls back to heuristic rules when no model key is configured", async () => {
    process.env.FITPROOF_PROVIDER = "mock";
    const result = await structureProfile({ facts });

    expect(result.mode).toBe("heuristic");
    expect(result.degraded).toBe(true);
    expect(result.education).toHaveLength(2);
    expect(result.education[0]).toMatchObject({
      school: "示例大学",
      degree: "本科",
      start: "2022-09",
      end: "2026-06",
    });
    expect(result.experiences[0]).toMatchObject({
      kind: "internship",
      organization: "示例科技",
      start: "2025-06",
      end: "2025-09",
    });
  });
});
