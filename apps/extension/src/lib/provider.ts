import type { ProviderPreset } from "@fitproof/contracts";

export interface ProviderConfig {
  providerId: string;
  providerName: string;
  baseUrl: string;
  protocol: ProviderPreset["protocol"];
  model: string;
  apiKey: string;
}

export const DEFAULT_PROVIDER: ProviderConfig = {
  providerId: "deepseek",
  providerName: "DeepSeek",
  baseUrl: "https://api.deepseek.com/v1",
  protocol: "openai-compatible",
  model: "deepseek-chat",
  apiKey: "",
};

export function configFromPreset(preset: ProviderPreset): ProviderConfig {
  return {
    providerId: preset.id,
    providerName: preset.name,
    baseUrl: preset.baseUrl,
    protocol: preset.protocol,
    model: preset.defaultModel,
    apiKey: "",
  };
}
