import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseResume } from "./profile.js";

let server: Server;
let previousEnv: NodeJS.ProcessEnv;

beforeAll(async () => {
  previousEnv = { ...process.env };
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const maxTokens = body.includes("MAX_TOKENS_TEST");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                candidates: [
                  {
                    category: "education",
                    label: "教育经历",
                    value: "市场营销本科（2022–2026）",
                    quote: "市场营销本科（2022–2026）",
                    block_id: "b1 page=1",
                    confidence: 0.9,
                  },
                ],
              }),
            },
          ],
          stop_reason: maxTokens ? "max_tokens" : "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 20 },
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  process.env.FITPROOF_PROVIDER = "anthropic";
  process.env.FITPROOF_API_KEY = "sk-ant-test";
  process.env.FITPROOF_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.FITPROOF_MODEL = "claude-opus-5-5";
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  process.env = previousEnv;
});

describe("Anthropic resume parsing", () => {
  it("parses structured output and validates quotes", async () => {
    const result = await parseResume("doc-1", [
      {
        block_id: "b1",
        page: 1,
        text: "教育背景：市场营销本科（2022–2026）",
      },
    ]);

    expect(result.degraded).toBe(false);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      category: "education",
      quote: "市场营销本科（2022–2026）",
      block_id: "b1",
      start: 5,
      end: 22,
    });
  });

  it("returns a max_tokens warning instead of silently dropping facts", async () => {
    const result = await parseResume("doc-max", [
      {
        block_id: "b1",
        page: 1,
        text: "MAX_TOKENS_TEST 教育背景：市场营销本科（2022–2026）",
      },
    ]);

    expect(result.degraded).toBe(true);
    expect(result.candidates).toEqual([]);
    expect(result.warnings).toContain("ANTHROPIC_MAX_TOKENS");
  });
});
