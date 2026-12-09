import {
  PRESET_MODEL_PRICING,
  type ModelPricing,
  type ReasoningEffort,
} from "@codefly/protocol";

export interface LlmProviderPreset {
  id: string;
  label: string;
  /** OpenAI-compatible base URL, without a trailing slash. */
  baseUrl: string;
  /** Model ids offered in the dialog's model dropdown. */
  models: string[];
  /** Complete set of thinking levels the provider supports. */
  reasoningEfforts?: ReasoningEffort[];
  /** Catalog pricing per model id; models absent here are unpriced. */
  pricing?: Record<string, ModelPricing>;
  /** Optional note shown under the provider field. */
  note?: string;
}

export const CUSTOM_PROVIDER_ID = "custom";

/** Providers offered by the "从预设添加" flow. */
export const LLM_PROVIDERS: LlmProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-v4-pro", "deepseek-flash"],
    reasoningEfforts: ["default", "low", "high", "max"],
    pricing: PRESET_MODEL_PRICING.deepseek,
    note: "V4 模型默认开启思考模式；思考内容会显示在回复上方，可在下方关闭。",
  },
];

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

export function findProvider(id: string): LlmProviderPreset | null {
  return LLM_PROVIDERS.find((provider) => provider.id === id) ?? null;
}

/** Infers the provider preset from a saved base URL, if it matches one. */
export function findProviderByBaseUrl(
  baseUrl: string,
): LlmProviderPreset | null {
  const target = normalizeBaseUrl(baseUrl);
  if (target === "") return null;
  return (
    LLM_PROVIDERS.find(
      (provider) => normalizeBaseUrl(provider.baseUrl) === target,
    ) ?? null
  );
}

/**
 * The catalog preset behind a saved provider. Both the provider ID and the
 * base URL must match, so a manually declared provider that happens to use
 * the same address is still treated as custom.
 */
export function findPresetForProvider(
  providerId: string,
  baseUrl: string,
): LlmProviderPreset | null {
  const preset = findProvider(providerId);
  return preset !== null &&
    normalizeBaseUrl(preset.baseUrl) === normalizeBaseUrl(baseUrl)
    ? preset
    : null;
}
