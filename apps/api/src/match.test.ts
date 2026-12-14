import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormFieldDescriptor, FormMatchRequest } from "@fitproof/contracts";
import { matchFormFields } from "./match.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

function field(overrides: Partial<FormFieldDescriptor>): FormFieldDescriptor {
  return {
    field_id: "f1",
    label: "学院",
    name: "college",
    tag: "input",
    type: "text",
    control: "native",
    required: false,
    placeholder: null,
    label_candidates: ["学院"],
    nearby_text: ["教育经历"],
    section_hint: "教育经历",
    options: [],
    needs_semantic: false,
    ...overrides,
  };
}

const request: FormMatchRequest = {
  fields: [
    field({ field_id: "f-college" }),
    field({
      field_id: "f-degree",
      label: "学历",
      type: "select",
      control: "custom",
      options: ["本科", "硕士", "博士"],
    }),
    field({ field_id: "f-desc", label: "科研经历描述", tag: "textarea", type: "textarea" }),
    field({ field_id: "f-bad", label: "导师" }),
    field({ field_id: "f-file", label: "简历附件", type: "file" }),
    field({
      field_id: "f-opt",
      label: "科研经历描述",
      tag: "textarea",
      type: "textarea",
    }),
    field({
      field_id: "f-opt-bad",
      label: "项目描述",
      tag: "textarea",
      type: "textarea",
    }),
  ],
  sources: [
    {
      source_id: "edu:edu-1",
      kind: "education",
      label: "厦门大学 · 本科",
      values: {
        school: "厦门大学",
        degree: "本科",
        college: "信息学院",
        mentor: "张老师",
        date_range: "2022-09 ~ 2026-06",
      },
      text: null,
    },
    {
      source_id: "exp:exp-1",
      kind: "project",
      label: "科研论文",
      values: { project_name: "基于图神经网络的推荐系统" },
      text: "提出了一种新的图神经网络推荐方法，发表于某会议。",
    },
  ],
};

function useAnthropicMock(): void {
  process.env.FITPROOF_PROVIDER = "anthropic";
  process.env.FITPROOF_API_KEY = "sk-ant-test";
  process.env.FITPROOF_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.FITPROOF_MODEL = "claude-opus-5-5";
}

beforeAll(async () => {
  server = createServer((req, res) => {
    req.on("data", () => undefined);
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "msg_match",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                matches: [
                  {
                    field_id: "f-college",
                    value: "信息学院",
                    source_id: "edu:edu-1",
                    source_ids: ["edu:edu-1"],
                    optimized: false,
                    confidence: 0.96,
                    status: "fill",
                    reason: "教育经历 1 的学院",
                  },
                  {
                    field_id: "f-degree",
                    value: "本科",
                    source_id: "edu:edu-1",
                    source_ids: ["edu:edu-1"],
                    optimized: false,
                    confidence: 0.95,
                    status: "fill",
                    reason: "学历",
                  },
                  {
                    field_id: "f-desc",
                    value: "提出了一种新的图神经网络推荐方法，发表于某会议。",
                    source_id: "exp:exp-1",
                    source_ids: ["exp:exp-1"],
                    optimized: false,
                    confidence: 0.9,
                    status: "review",
                    reason: "科研论文描述",
                  },
                  {
                    field_id: "f-bad",
                    value: "编造导师",
                    source_id: "edu:edu-1",
                    source_ids: [],
                    optimized: false,
                    confidence: 0.9,
                    status: "fill",
                    reason: "不在来源中",
                  },
                  {
                    field_id: "f-file",
                    value: "附件.pdf",
                    source_id: "edu:edu-1",
                    source_ids: [],
                    optimized: false,
                    confidence: 0.9,
                    status: "fill",
                    reason: "文件",
                  },
                  {
                    field_id: "f-opt",
                    value: "提出了一种新的图神经网络推荐方法",
                    source_id: "exp:exp-1",
                    source_ids: [
                      "exp:exp-1",
                      "x1",
                      "x2",
                      "x3",
                      "x4",
                      "x5",
                      "x6",
                      "x7",
                      "x8",
                      "x9",
                      "x10",
                      "x11",
                    ],
                    optimized: true,
                    confidence: 0.92,
                    status: "review",
                    reason: "按 JD 突出方法创新",
                  },
                  {
                    field_id: "f-opt-bad",
                    value: "提出新方法，准确率提升 30%。",
                    source_id: "exp:exp-1",
                    source_ids: ["exp:exp-1"],
                    optimized: true,
                    confidence: 0.9,
                    status: "review",
                    reason: "新增数字",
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

describe("form match", () => {
  it("keeps only values traceable to a source, validates options and drops files", async () => {
    useAnthropicMock();
    const result = await matchFormFields({
      ...request,
      optimize: true,
      job: {
        title: "算法实习生",
        description: "负责推荐算法",
        requirements: "熟悉图神经网络",
      },
    });
    const byId = new Map(result.matches.map((item) => [item.field_id, item]));

    expect(result.mode).toBe("ai");
    expect(byId.get("f-college")).toMatchObject({
      value: "信息学院",
      source_id: "edu:edu-1",
      status: "fill",
    });
    expect(byId.get("f-degree")?.value).toBe("本科");
    expect(byId.get("f-desc")?.status).toBe("review");
    expect(byId.has("f-bad")).toBe(false);
    expect(byId.has("f-file")).toBe(false);
    expect(byId.get("f-opt")).toMatchObject({
      optimized: true,
      status: "review",
      source_ids: ["exp:exp-1"],
    });
    expect(byId.has("f-opt-bad")).toBe(false);
  });

  it("returns no matches without a model key", async () => {
    process.env.FITPROOF_PROVIDER = "mock";
    const result = await matchFormFields(request);
    expect(result.mode).toBe("heuristic");
    expect(result.degraded).toBe(true);
    expect(result.matches).toHaveLength(0);
  });
});
