import Anthropic from "@anthropic-ai/sdk";
import { visionOcrResponseSchema, type VisionOcrRequest, type VisionOcrResponse } from "@fitproof/contracts";
import { resolveProviderConfig, type ProviderConfig } from "./profile.js";

const LLM_TIMEOUT_MS = 120_000;

const PROMPT = [
  "请逐字转录这张简历图片里的文字。",
  "要求：",
  "1. 只输出图片中真实存在的文字，不要总结、润色、补全或猜测。",
  "2. 保留原有的换行、段落和标点；表格按从上到下、从左到右读取。",
  "3. 看不清的字用 [无法识别] 标记，不要编造。",
  "4. 不要输出解释、Markdown 代码块或额外说明。",
].join("\n");

function clean(text: string): string {
  return text
    .trim()
    .replace(/^```(?:text)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

async function withAnthropic(
  request: VisionOcrRequest,
  config: ProviderConfig,
): Promise<string> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: LLM_TIMEOUT_MS,
    maxRetries: 0,
  });

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 8_000,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: request.media_type,
              data: request.data,
            },
          },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    throw new Error(`VISION_${response.stop_reason.toUpperCase()}`);
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) throw new Error("VISION_EMPTY_OUTPUT");
  return text;
}

async function withOpenAiCompatible(
  request: VisionOcrRequest,
  config: ProviderConfig,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("timeout")), LLM_TIMEOUT_MS);
  timeout.unref?.();

  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: 8_000,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT },
              {
                type: "image_url",
                image_url: {
                  url: `data:${request.media_type};base64,${request.data}`,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) throw new Error(`LLM_HTTP_${response.status}`);
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("LLM_EMPTY_RESPONSE");
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

export async function visionOcr(request: VisionOcrRequest): Promise<VisionOcrResponse> {
  const config = resolveProviderConfig();
  if (config.mode === "mock") {
    throw new Error("未配置模型 key，无法使用视觉兜底。");
  }

  let text: string;
  try {
    text =
      config.mode === "anthropic"
        ? await withAnthropic(request, config)
        : await withOpenAiCompatible(request, config);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "未知错误";
    throw new Error(`视觉识别失败：${reason}`);
  }

  const cleaned = clean(text);
  if (!cleaned) throw new Error("视觉识别没有返回文字。");

  return visionOcrResponseSchema.parse({
    page: request.page,
    text: cleaned.slice(0, 20_000),
    mode: "ai",
    warnings: [],
    generated_at: new Date().toISOString(),
  });
}
