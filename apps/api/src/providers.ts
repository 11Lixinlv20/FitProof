import type { ProviderPreset } from "@fitproof/contracts";

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai-compatible",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    docsUrl: "https://api-docs.deepseek.com/",
    capabilities: {
      jsonMode: true,
      toolUse: true,
      streaming: true,
      contextWindow: "64K",
    },
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-compatible",
    defaultModel: "gpt-4.1",
    models: ["gpt-4.1", "gpt-4.1-mini", "o4-mini"],
    docsUrl: "https://platform.openai.com/docs",
    capabilities: {
      jsonMode: true,
      toolUse: true,
      streaming: true,
      contextWindow: "1M",
    },
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic",
    defaultModel: "claude-opus-5-5",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    docsUrl: "https://docs.anthropic.com/",
    capabilities: {
      jsonMode: true,
      toolUse: true,
      streaming: true,
      contextWindow: "1M",
    },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    protocol: "openai-compatible",
    defaultModel: "openai/gpt-4.1",
    models: [
      "openai/gpt-4.1",
      "anthropic/claude-sonnet-4.5",
      "deepseek/deepseek-chat",
    ],
    docsUrl: "https://openrouter.ai/docs",
    capabilities: {
      jsonMode: true,
      toolUse: true,
      streaming: true,
      contextWindow: "由模型决定",
    },
  },
  {
    id: "custom",
    name: "自定义（OpenAI 兼容）",
    baseUrl: "http://127.0.0.1:11434/v1",
    protocol: "openai-compatible",
    defaultModel: "qwen2.5:7b",
    models: ["qwen2.5:7b", "llama3.1:8b"],
    capabilities: {
      jsonMode: true,
      toolUse: false,
      streaming: true,
      contextWindow: "由模型决定",
    },
  },
];

export function findPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}
