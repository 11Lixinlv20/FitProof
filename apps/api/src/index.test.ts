import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "./index.js";

let app: FastifyInstance;

beforeAll(async () => {
  process.env.FITPROOF_PROVIDER = "mock";
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe("fitproof api", () => {
  it("returns health", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("fitproof-api");
  });

  it("returns capabilities and provider presets", async () => {
    const response = await app.inject({ method: "GET", url: "/v1/system/capabilities" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.stage).toBe("M5");
    expect(body.providers.map((provider: { id: string }) => provider.id)).toEqual([
      "deepseek",
      "openai",
      "anthropic",
      "openrouter",
      "custom",
    ]);
    expect(body.features.find((feature: { id: string }) => feature.id === "vault").enabled).toBe(
      true,
    );
    expect(
      body.features.find((feature: { id: string }) => feature.id === "async_parse").enabled,
    ).toBe(true);
  });

  it("rejects a provider test without a key", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/providers/test",
      payload: {
        providerId: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("PROVIDER_TEST_FAILED");
  });

  it("tests a real OpenAI-compatible endpoint", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "gpt-4.1" }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const response = await app.inject({
        method: "POST",
        url: "/v1/providers/test",
        payload: {
          providerId: "openai",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "gpt-4.1",
          apiKey: "sk-test",
        },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.message).toContain("真实连接成功");
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("rejects an invalid provider configuration", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/providers/test",
      payload: { providerId: "deepseek" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("INVALID_REQUEST");
  });
});

interface JobResponse {
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  stage: string;
  progress: number;
  result: {
    document_id: string;
    candidates: Array<{
      start: number;
      end: number;
      quote: string;
      category: string;
      value: string;
    }>;
    degraded: boolean;
    warnings: string[];
  } | null;
  error: { code: string; message: string } | null;
}

async function waitForJob(jobId: string): Promise<JobResponse> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const response = await app.inject({
      method: "GET",
      url: `/v1/profile/parse/${jobId}`,
    });
    expect(response.statusCode).toBe(200);
    const job = response.json().data.job as JobResponse;
    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("解析任务未在 5 秒内完成");
}

describe("profile parse", () => {
  it("extracts candidates with exact quotes", async () => {
    const text = [
      "姓名：林禾",
      "教育背景：市场营销本科（2022–2026）",
      "实习经历：校园活动运营实习，负责社群招募与渠道跟踪",
      "技能：Excel 数据分析、SQL（学习中）",
      "求职意向：产品运营 / 用户运营，上海",
    ].join("\n");

    const response = await app.inject({
      method: "POST",
      url: "/v1/profile/parse",
      payload: {
        document_id: "doc-1",
        source_blocks: [{ block_id: "b1", page: 1, text }],
        authorization: {
          provider: "mock",
          model: "mock",
          scope: "profile_parse",
        },
      },
    });

    expect(response.statusCode).toBe(202);
    const jobId = response.json().data.job.job_id as string;
    expect(jobId).toBeTruthy();

    const job = await waitForJob(jobId);
    expect(job.status).toBe("succeeded");
    expect(job.progress).toBe(1);
    expect(job.result?.document_id).toBe("doc-1");
    expect(job.result?.candidates.length).toBeGreaterThan(0);
    expect(job.result?.degraded).toBe(true);
    for (const candidate of job.result?.candidates ?? []) {
      expect(text.slice(candidate.start, candidate.end)).toBe(candidate.quote);
    }
  });

  it("rejects an invalid parse request", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/profile/parse",
      payload: { document_id: "doc-1", source_blocks: [] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("INVALID_REQUEST");
  });

  it("returns 404 for an unknown job", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/profile/parse/does-not-exist",
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("JOB_NOT_FOUND");
  });

  it("keeps a finished job idempotent on cancel", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/profile/parse",
      payload: {
        document_id: "doc-cancel",
        source_blocks: [{ block_id: "b1", page: 1, text: "教育背景：市场营销本科" }],
        authorization: { provider: "mock", model: "mock", scope: "profile_parse" },
      },
    });
    const jobId = response.json().data.job.job_id as string;
    await waitForJob(jobId);

    const cancelled = await app.inject({
      method: "POST",
      url: `/v1/profile/parse/${jobId}/cancel`,
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().data.job.status).toBe("succeeded");
  });
});

import { resolveProviderConfig } from "./profile.js";

describe("provider resolution", () => {
  it("uses mock without a key", () => {
    expect(resolveProviderConfig({} as NodeJS.ProcessEnv).mode).toBe("mock");
  });

  it("resolves Anthropic and normalizes the base URL", () => {
    const config = resolveProviderConfig({
      FITPROOF_PROVIDER: "anthropic",
      FITPROOF_API_KEY: "sk-ant-test",
      FITPROOF_BASE_URL: "https://api.anthropic.com/v1",
      FITPROOF_MODEL: "claude-opus-5-5",
    } as NodeJS.ProcessEnv);
    expect(config).toMatchObject({
      mode: "anthropic",
      baseUrl: "https://api.anthropic.com",
      model: "claude-opus-5-5",
    });
  });

  it("auto-detects Anthropic from a Claude model", () => {
    const config = resolveProviderConfig({
      FITPROOF_API_KEY: "sk-ant-test",
      FITPROOF_MODEL: "claude-sonnet-5-5",
    } as NodeJS.ProcessEnv);
    expect(config.mode).toBe("anthropic");
  });

  it("resolves OpenAI-compatible providers", () => {
    const config = resolveProviderConfig({
      FITPROOF_API_KEY: "sk-test",
      FITPROOF_BASE_URL: "https://api.openai.com/v1",
      FITPROOF_MODEL: "gpt-4.1",
    } as NodeJS.ProcessEnv);
    expect(config).toMatchObject({
      mode: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4.1",
    });
  });

  it("honors an explicit mock provider", () => {
    const config = resolveProviderConfig({
      FITPROOF_PROVIDER: "mock",
      FITPROOF_API_KEY: "sk-test",
    } as NodeJS.ProcessEnv);
    expect(config.mode).toBe("mock");
  });
});

describe("profile name fallback", () => {
  it("uses the first line when the resume has no name label", async () => {
    const text = "李欣钰的简历\n教育背景：市场营销本科（2022–2026）";
    const response = await app.inject({
      method: "POST",
      url: "/v1/profile/parse",
      payload: {
        document_id: "doc-name",
        source_blocks: [{ block_id: "b1", page: 1, text }],
        authorization: { provider: "mock", model: "mock", scope: "profile_parse" },
      },
    });
    expect(response.statusCode).toBe(202);
    const job = await waitForJob(response.json().data.job.job_id as string);
    expect(
      job.result?.candidates.some(
        (candidate) => candidate.category === "basic" && candidate.value === "李欣钰",
      ),
    ).toBe(true);
  });
});
