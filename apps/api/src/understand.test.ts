import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FormFieldDescriptor, FormUnderstandRequest } from "@fitproof/contracts";
import { understandForm } from "./understand.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

function descriptor(overrides: Partial<FormFieldDescriptor>): FormFieldDescriptor {
  return {
    field_id: "f1",
    label: "未命名字段（x）",
    name: "x",
    tag: "input",
    type: "text",
    control: "native",
    required: false,
    placeholder: null,
    label_candidates: [],
    nearby_text: [],
    section_hint: null,
    options: [],
    needs_semantic: true,
    ...overrides,
  };
}

const request: FormUnderstandRequest = {
  url: "https://example.com/apply",
  title: "示例网申",
  fields: [
    descriptor({
      field_id: "f1",
      label: null,
      name: "name",
      label_candidates: ["姓名"],
      nearby_text: ["基本信息"],
      section_hint: "基本信息",
    }),
    descriptor({
      field_id: "f2",
      label: null,
      name: "mobile",
      label_candidates: ["手机号码"],
      section_hint: "基本信息",
    }),
    descriptor({
      field_id: "f3",
      label: null,
      name: "school",
      label_candidates: ["学校名称", "请输入学校名称"],
      section_hint: "教育经历",
    }),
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
          id: "msg_understand",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                sections: [
                  { title: "基本信息", kind: "basic", field_ids: ["f1", "f2"] },
                  { title: "教育经历", kind: "education", field_ids: ["f3", "unknown"] },
                ],
                fields: [
                  {
                    field_id: "f1",
                    label: "姓名",
                    kind: "name",
                    fillable: true,
                    confidence: 0.98,
                  },
                  {
                    field_id: "f2",
                    label: "手机号码",
                    kind: "phone",
                    fillable: true,
                    confidence: 0.96,
                  },
                  {
                    field_id: "f3",
                    label: "学校名称",
                    kind: "school",
                    fillable: true,
                    confidence: 0.95,
                  },
                  {
                    field_id: "unknown",
                    label: "编造字段",
                    kind: "other",
                    fillable: false,
                    confidence: 0.2,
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

describe("form understand", () => {
  it("labels fields and drops unknown ids", async () => {
    useAnthropicMock();
    const result = await understandForm(request);

    expect(result.mode).toBe("ai");
    expect(result.fields.map((field) => field.label)).toEqual([
      "姓名",
      "手机号码",
      "学校名称",
    ]);
    expect(result.fields.some((field) => field.field_id === "unknown")).toBe(false);
    expect(result.sections[1]!.field_ids).toEqual(["f3"]);
  });

  it("falls back to local labels without a model key", async () => {
    process.env.FITPROOF_PROVIDER = "mock";
    const result = await understandForm(request);

    expect(result.mode).toBe("heuristic");
    expect(result.degraded).toBe(true);
    expect(result.fields[0]!.label).toBe("姓名");
    expect(result.fields[2]!.label).toBe("学校名称");
    expect(result.sections.map((section) => section.title)).toEqual([
      "基本信息",
      "教育经历",
    ]);
  });
});
