import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { visionOcr } from "./vision-ocr.js";

const previousEnv = { ...process.env };
let server: Server;
let port = 0;

const request = {
  page: 1,
  media_type: "image/jpeg" as const,
  data: "aGVsbG8=",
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
          id: "msg_vision",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: "HELLO FITPROOF 2026\n\n教育经历\n示例大学 市场营销 本科 2022.09-2026.06",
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

describe("vision OCR", () => {
  it("returns model transcription", async () => {
    useAnthropicMock();
    const result = await visionOcr(request);
    expect(result.page).toBe(1);
    expect(result.mode).toBe("ai");
    expect(result.text).toContain("HELLO FITPROOF 2026");
    expect(result.text).toContain("教育经历");
  });

  it("fails clearly without a model key", async () => {
    process.env.FITPROOF_PROVIDER = "mock";
    await expect(visionOcr(request)).rejects.toThrow("未配置模型 key");
  });
});
