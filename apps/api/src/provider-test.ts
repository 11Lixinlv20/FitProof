import Anthropic from "@anthropic-ai/sdk";
import type { ProviderTestRequest, ProviderTestResponse } from "@fitproof/contracts";
import { resolveProviderConfig } from "./profile.js";

export class ProviderTestError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ProviderTestError";
  }
}

function openAiBase(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return /\/v1$/.test(base) ? base : `${base}/v1`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "认证失败（401），请检查 key";
  if (error instanceof Anthropic.RateLimitError) return "触发限流（429），请稍后重试";
  if (error instanceof Anthropic.APIError) {
    return `模型服务返回 HTTP ${error.status ?? "ERROR"}`;
  }
  if (error instanceof Error && error.name === "TimeoutError") return "连接超时";
  return "连接失败";
}

async function testAnthropic(
  apiKey: string,
  baseUrl: string,
  model: string,
): Promise<void> {
  const client = new Anthropic({
    apiKey,
    baseURL: baseUrl,
    timeout: 20_000,
    maxRetries: 0,
  });

  try {
    await client.models.list();
    return;
  } catch (error) {
    if (error instanceof Anthropic.APIError && [404, 405].includes(error.status ?? 0)) {
      await client.messages.create({
        model,
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }],
      });
      return;
    }
    throw error;
  }
}

async function testOpenAiCompatible(
  apiKey: string,
  baseUrl: string,
  model: string,
): Promise<void> {
  const base = openAiBase(baseUrl);
  const headers = {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
  };
  const modelsResponse = await fetch(`${base}/models`, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });

  if (modelsResponse.ok) return;
  if (![404, 405].includes(modelsResponse.status)) {
    throw new ProviderTestError(
      modelsResponse.status === 401 || modelsResponse.status === 403 ? 401 : 502,
      `模型服务返回 HTTP ${modelsResponse.status}`,
    );
  }

  const chatResponse = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model,
      max_tokens: 1,
      messages: [{ role: "user", content: "ping" }],
    }),
  });
  if (!chatResponse.ok) {
    throw new ProviderTestError(
      chatResponse.status === 401 || chatResponse.status === 403 ? 401 : 502,
      `模型服务返回 HTTP ${chatResponse.status}`,
    );
  }
}

export async function testProviderConnection(
  payload: ProviderTestRequest,
): Promise<ProviderTestResponse & { usedEnv: boolean }> {
  const env = resolveProviderConfig();
  const useEnv = !payload.apiKey?.trim() && env.mode !== "mock";
  const apiKey = payload.apiKey?.trim() || (useEnv ? env.apiKey : "");
  const baseUrl = useEnv ? env.baseUrl : payload.baseUrl;
  const model = useEnv ? env.model : payload.model;
  const providerId = useEnv && env.mode === "anthropic" ? "anthropic" : payload.providerId;

  if (!apiKey) {
    throw new ProviderTestError(
      400,
      "未配置 API Key。请在本地 API 的 apps/api/.env 填写 FITPROOF_API_KEY，或在设置页输入 key。",
    );
  }

  const startedAt = performance.now();
  try {
    if (providerId === "anthropic") {
      await testAnthropic(apiKey, baseUrl, model);
    } else {
      await testOpenAiCompatible(apiKey, baseUrl, model);
    }
  } catch (error) {
    if (error instanceof ProviderTestError) throw error;
    throw new ProviderTestError(502, errorMessage(error), { cause: error });
  }

  return {
    ok: true,
    providerId,
    model,
    latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
    message: useEnv ? "真实连接成功 · 使用本地 .env 配置" : "真实连接成功",
    usedEnv: useEnv,
  };
}
