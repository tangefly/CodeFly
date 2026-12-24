import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_TOKENS,
  DEFAULT_REASONING_EFFORT,
  PRESET_MODEL_PRICING,
  type LlmSettingsInput,
  type LlmSettingsPublic,
  type ModelPricing,
  type ReasoningEffort,
  type Session,
} from "@codefly/protocol";
import { AppError, isNotFound } from "../http/errors.js";
import { config as appConfig } from "../config.js";

export const DEFAULT_SYSTEM_PROMPT =
  "你是 CodeFly 的对话助手。当前为聊天模式：你不能执行命令、读写文件或调用工具，只能与用户对话。请使用与用户相同的语言回答；需要代码时使用 Markdown 代码块。";

export interface LlmInternalConfig {
  providerId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  contextWindow: number | null;
  maxTokens: number | null;
  systemPrompt: string;
  timeoutMs: number;
  thinking: boolean;
  /** Levels offered for this model; always starts with `default`. */
  reasoningEfforts: ReasoningEffort[];
  /** Level currently in use. */
  reasoningEffort: ReasoningEffort;
  /** Per-million-token rates; null when no price is configured. */
  pricing: ModelPricing | null;
  updatedAt: string | null;
}

/**
 * One saved model configuration. The active configuration is always backed by
 * one of these records, so configuring another model never discards the
 * previous one.
 */
export interface LlmProfileRecord {
  id: string;
  providerId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  contextWindow: number | null;
  maxTokens: number | null;
  systemPrompt: string;
  timeoutMs: number;
  thinking: boolean;
  reasoningEfforts: ReasoningEffort[];
  reasoningEffort: ReasoningEffort;
  pricing: ModelPricing | null;
  createdAt: string;
  updatedAt: string;
}

/** On-disk layout of `data/llm.json` (version 2). */
interface PersistedLlmConfig {
  version: 2;
  activeId: string | null;
  profiles: LlmProfileRecord[];
}

const DEFAULTS: LlmInternalConfig = {
  providerId: "",
  baseUrl: "",
  apiKey: "",
  model: "",
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxTokens: DEFAULT_MAX_TOKENS,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  timeoutMs: appConfig.llm.defaultTimeoutMs,
  thinking: true,
  reasoningEfforts: [DEFAULT_REASONING_EFFORT],
  reasoningEffort: DEFAULT_REASONING_EFFORT,
  pricing: null,
  updatedAt: null,
};

/** DeepSeek retired these aliases in favor of the V4 family. */
const LEGACY_DEEPSEEK_MODELS: Record<string, string> = {
  "deepseek-chat": "deepseek-flash",
  "deepseek-v4-flash": "deepseek-flash",
  "deepseek-reasoner": "deepseek-v4-pro",
};

function isDeepSeekHost(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return hostname === "deepseek.com" || hostname.endsWith(".deepseek.com");
  } catch {
    return false;
  }
}

function migrateModel(baseUrl: string, model: string): string {
  if (!isDeepSeekHost(baseUrl)) return model;
  return LEGACY_DEEPSEEK_MODELS[model] ?? model;
}

function sanitizeReasoningEffort(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 64) return null;
  return /^[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : null;
}

/** Level list kept on disk: `default` first, deduped, invalid names dropped. */
function normalizeReasoningEfforts(value: unknown): string[] {
  const efforts: string[] = [DEFAULT_REASONING_EFFORT];
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (efforts.length >= 20) break;
      const effort = sanitizeReasoningEffort(entry);
      if (effort !== null && !efforts.includes(effort)) efforts.push(effort);
    }
  }
  return efforts;
}

/** Per-million-token rates from disk or an update; null when invalid. */
function sanitizePricing(value: unknown): ModelPricing | null {
  if (typeof value !== "object" || value === null) return null;
  const parsed = value as Record<string, unknown>;
  const currency =
    parsed.currency === "CNY" || parsed.currency === "USD"
      ? parsed.currency
      : null;
  const input = numberOrNull(parsed.inputPerMillion);
  const output = numberOrNull(parsed.outputPerMillion);
  if (
    currency === null ||
    input === null ||
    output === null ||
    input < 0 ||
    output < 0
  ) {
    return null;
  }
  const cached = numberOrNull(parsed.cachedInputPerMillion);
  const multiplier = numberOrNull(parsed.offPeakMultiplier);
  return {
    currency,
    inputPerMillion: input,
    outputPerMillion: output,
    ...(cached !== null && cached >= 0
      ? { cachedInputPerMillion: cached }
      : {}),
    ...(multiplier !== null && multiplier > 0 && multiplier <= 1
      ? { offPeakMultiplier: multiplier }
      : {}),
    ...(parsed.schedule === "deepseek-cn"
      ? { schedule: "deepseek-cn" as const }
      : {}),
  };
}

/** Catalog price used when a known model has no saved pricing. */
function defaultPricing(baseUrl: string, model: string): ModelPricing | null {
  if (!isDeepSeekHost(baseUrl)) return null;
  return PRESET_MODEL_PRICING.deepseek?.[migrateModel(baseUrl, model)] ?? null;
}

/**
 * Normalizes and validates an OpenAI-compatible base URL. Returns the URL
 * without a trailing slash; the client appends /chat/completions.
 */
export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AppError(
      "LLM_INVALID_CONFIG",
      "Base URL 必须是合法的 http(s) 地址",
      400,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError(
      "LLM_INVALID_CONFIG",
      "Base URL 只支持 http:// 或 https://",
      400,
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new AppError(
      "LLM_INVALID_CONFIG",
      "Base URL 不能包含用户名或密码；请使用 API Key 字段",
      400,
    );
  }
  if (url.search !== "") {
    throw new AppError(
      "LLM_INVALID_CONFIG",
      "Base URL 不能包含查询参数；请只填写服务基础地址",
      400,
    );
  }
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

/** Lenient variant used while loading a file we cannot reject. */
function sanitizeBaseUrl(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") return "";
  try {
    return normalizeBaseUrl(trimmed);
  } catch {
    return "";
  }
}

function maskApiKey(apiKey: string): string | null {
  if (apiKey === "") return null;
  if (apiKey.length <= 8) return "••••";
  return `••••${apiKey.slice(-4)}`;
}

/** Provider IDs double as settings keys, so keep them in a small alphabet. */
function sanitizeProviderId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 64) return null;
  return /^[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : null;
}

/** Stable provider label for configs saved before Provider IDs existed. */
function deriveProviderId(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host === "localhost") return "localhost";
    if (/^\d+(\.\d+){3}$/.test(host) || host.includes(":")) return "local";
    const labels = host.split(".").filter(Boolean);
    const commonTlds = new Set([
      "com", "cn", "io", "ai", "org", "net", "dev", "app", "co", "me",
    ]);
    const core =
      labels.length >= 2 && commonTlds.has(labels[labels.length - 1]!)
        ? labels[labels.length - 2]!
        : labels[0]!;
    const id = core
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return id === "" ? "provider" : id.slice(0, 64);
  } catch {
    return "provider";
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Token capacities accepted from disk; blank or invalid values use the supplied default. */
function sanitizeTokenCount(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : fallback;
}

/** Timeout accepted from disk: any non-negative value up to the ceiling. */
function sanitizeTimeoutMs(value: unknown): number {
  return typeof value === "number" &&
    value >= 0 &&
    value <= appConfig.llm.maxTimeoutMs
    ? Math.round(value)
    : appConfig.llm.defaultTimeoutMs;
}

/** Timeout accepted from an update: 0 means unlimited, otherwise >= 1s. */
function resolveTimeoutMs(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === 0) return 0;
  return Math.min(appConfig.llm.maxTimeoutMs, Math.max(1000, value));
}

function sanitizeReasoning(
  parsed: Record<string, unknown>,
): Pick<LlmProfileRecord, "reasoningEfforts" | "reasoningEffort"> {
  const reasoningEffort =
    sanitizeReasoningEffort(parsed.reasoningEffort) ?? DEFAULT_REASONING_EFFORT;
  const reasoningEfforts = normalizeReasoningEfforts(parsed.reasoningEfforts);
  // Profiles saved before per-model level lists (or files whose list lost
  // the selection) keep the saved selection as an available level.
  if (!reasoningEfforts.includes(reasoningEffort)) {
    reasoningEfforts.push(reasoningEffort);
  }
  return { reasoningEfforts, reasoningEffort };
}

function profileToInternal(profile: LlmProfileRecord): LlmInternalConfig {
  return {
    providerId: profile.providerId,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model,
    contextWindow: profile.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    maxTokens: profile.maxTokens ?? DEFAULT_MAX_TOKENS,
    systemPrompt: profile.systemPrompt,
    timeoutMs: profile.timeoutMs,
    thinking: profile.thinking,
    reasoningEfforts: profile.reasoningEfforts,
    reasoningEffort: profile.reasoningEffort,
    pricing: profile.pricing,
    updatedAt: profile.updatedAt,
  };
}

function sanitizeProfile(value: unknown): LlmProfileRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const parsed = value as Record<string, unknown>;
  const baseUrl = sanitizeBaseUrl(parsed.baseUrl);
  const model = typeof parsed.model === "string" ? parsed.model.trim() : "";
  if (baseUrl === "" || model === "") return null;

  const now = new Date().toISOString();
  const id =
    typeof parsed.id === "string" && parsed.id.trim() !== ""
      ? parsed.id.trim()
      : randomUUID();
  const createdAt =
    typeof parsed.createdAt === "string" ? parsed.createdAt : now;

  return {
    id,
    providerId:
      sanitizeProviderId(parsed.providerId) ?? deriveProviderId(baseUrl),
    baseUrl,
    apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
    model,
    contextWindow: sanitizeTokenCount(parsed.contextWindow, DEFAULT_CONTEXT_WINDOW),
    maxTokens: sanitizeTokenCount(parsed.maxTokens, DEFAULT_MAX_TOKENS),
    systemPrompt:
      typeof parsed.systemPrompt === "string"
        ? parsed.systemPrompt
        : DEFAULT_SYSTEM_PROMPT,
    timeoutMs: sanitizeTimeoutMs(parsed.timeoutMs),
    thinking: parsed.thinking !== false,
    ...sanitizeReasoning(parsed),
    pricing:
      parsed.pricing === null
        ? null
        : (sanitizePricing(parsed.pricing) ??
          defaultPricing(baseUrl, model)),
    createdAt,
    updatedAt:
      typeof parsed.updatedAt === "string" ? parsed.updatedAt : createdAt,
  };
}

/**
 * Persists OpenAI-compatible provider configurations in `data/llm.json`.
 * Every save stores the settings as a reusable profile and activates it, so
 * previously configured models stay available. The API key is never returned
 * by the public view and the file is written with mode 0600.
 */
export class LlmConfigStore {
  private current: LlmInternalConfig = { ...DEFAULTS };
  private profiles: LlmProfileRecord[] = [];
  private activeId: string | null = null;
  private persistQueue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async init(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (error) {
      if (!isNotFound(error)) {
        console.error("[llm] ignoring unreadable llm.json");
      }
      return;
    }

    let shouldPersist = false;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (Array.isArray(parsed.profiles)) {
        shouldPersist = this.loadProfiles(parsed);
      } else {
        // Legacy single-config layout: fold it into a profile and rewrite.
        shouldPersist = this.loadLegacy(parsed as Partial<LlmInternalConfig>);
      }
    } catch {
      console.error("[llm] ignoring corrupt llm.json");
      return;
    }

    // Never rewrite the file to an empty profile list: that would discard a
    // configuration we merely failed to parse.
    if (shouldPersist && this.profiles.length > 0) {
      await this.persist();
    }

    try {
      await chmod(this.file, 0o600);
    } catch {
      // Best effort; the file may live on a filesystem without POSIX modes.
    }
  }

  /** Loads the versioned layout. Returns true when the file needs rewriting. */
  private loadProfiles(parsed: Record<string, unknown>): boolean {
    let changed = parsed.version !== 2;
    const profiles: LlmProfileRecord[] = [];
    const seenIds = new Set<string>();

    for (const entry of parsed.profiles as unknown[]) {
      const profile = sanitizeProfile(entry);
      if (profile === null) continue;
      const rawProfile =
        typeof entry === "object" && entry !== null
          ? (entry as Record<string, unknown>)
          : {};
      // Backfill Provider IDs for configs written before they existed.
      if (sanitizeProviderId(rawProfile.providerId) === null) changed = true;
      // Remove the retired per-model temperature setting, including null values.
      if ("temperature" in rawProfile) changed = true;
      // Backfill per-model thinking levels for older profiles as well.
      if (!Array.isArray(rawProfile.reasoningEfforts)) changed = true;
      // Backfill catalog pricing for profiles saved before pricing existed.
      if (rawProfile.pricing === undefined && profile.pricing !== null) changed = true;
      // Backfill capacity defaults and remove invalid values.
      if (
        rawProfile.contextWindow !== profile.contextWindow ||
        rawProfile.maxTokens !== profile.maxTokens
      ) {
        changed = true;
      }
      if (seenIds.has(profile.id)) {
        profile.id = randomUUID();
        changed = true;
      }
      seenIds.add(profile.id);

      const migrated = migrateModel(profile.baseUrl, profile.model);
      if (migrated !== profile.model) {
        profile.model = migrated;
        changed = true;
      }

      // Keep the most recently used profile when the same model was saved
      // twice by an older/hand-edited file.
      const duplicateIndex = profiles.findIndex(
        (candidate) =>
          candidate.baseUrl === profile.baseUrl &&
          candidate.model === profile.model,
      );
      if (duplicateIndex >= 0) {
        changed = true;
        if (
          profile.updatedAt > profiles[duplicateIndex]!.updatedAt ||
          parsed.activeId === profile.id
        ) {
          profiles[duplicateIndex] = profile;
        }
        continue;
      }
      profiles.push(profile);
    }

    this.profiles = profiles;
    const requestedId =
      typeof parsed.activeId === "string" ? parsed.activeId : null;
    const active =
      profiles.find((profile) => profile.id === requestedId) ??
      profiles[0] ??
      null;
    this.activeId = active?.id ?? null;
    this.current = active ? profileToInternal(active) : { ...DEFAULTS };
    return changed;
  }

  /** Folds a legacy flat config into a profile. Returns true on success. */
  private loadLegacy(parsed: Partial<LlmInternalConfig>): boolean {
    const baseUrl = sanitizeBaseUrl(parsed.baseUrl);
    const rawModel =
      typeof parsed.model === "string" ? parsed.model.trim() : "";
    if (baseUrl === "" || rawModel === "") {
      this.profiles = [];
      this.activeId = null;
      this.current = { ...DEFAULTS };
      return false;
    }

    const now = new Date().toISOString();
    const updatedAt =
      typeof parsed.updatedAt === "string" ? parsed.updatedAt : now;
    const profile: LlmProfileRecord = {
      id: randomUUID(),
      providerId: deriveProviderId(baseUrl),
      baseUrl,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: migrateModel(baseUrl, rawModel),
      contextWindow: sanitizeTokenCount(parsed.contextWindow, DEFAULT_CONTEXT_WINDOW),
      maxTokens: sanitizeTokenCount(parsed.maxTokens, DEFAULT_MAX_TOKENS),
      systemPrompt:
        typeof parsed.systemPrompt === "string"
          ? parsed.systemPrompt
          : DEFAULT_SYSTEM_PROMPT,
      timeoutMs: sanitizeTimeoutMs(parsed.timeoutMs),
      thinking: parsed.thinking !== false,
      ...sanitizeReasoning(parsed as Record<string, unknown>),
      pricing:
        parsed.pricing === null
          ? null
          : (sanitizePricing(parsed.pricing) ??
            defaultPricing(baseUrl, rawModel)),
      createdAt: updatedAt,
      updatedAt,
    };

    this.profiles = [profile];
    this.activeId = profile.id;
    this.current = profileToInternal(profile);
    return true;
  }

  getInternal(): LlmInternalConfig {
    return { ...this.current };
  }

  /** Resolves a session's profile without changing the global active profile. */
  getInternalForSession(session: Session): LlmInternalConfig {
    const profile =
      session.llmProfileId == null
        ? null
        : (this.profiles.find((candidate) => candidate.id === session.llmProfileId) ??
          null);
    const config = profile === null ? { ...this.current } : profileToInternal(profile);
    if (session.llmThinking !== undefined && session.llmThinking !== null) {
      config.thinking = session.llmThinking;
    }
    if (session.llmReasoningEffort != null) {
      config.reasoningEffort = session.llmReasoningEffort;
    }
    return config;
  }

  hasProfile(profileId: string): boolean {
    return this.profiles.some((profile) => profile.id === profileId);
  }

  getPublic(): LlmSettingsPublic {
    const config = this.current;
    return {
      configured: this.isConfigured(),
      providerId: config.providerId,
      baseUrl: config.baseUrl,
      model: config.model,
      hasApiKey: config.apiKey !== "",
      apiKeyHint: maskApiKey(config.apiKey),
      contextWindow: config.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
      maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
      systemPrompt: config.systemPrompt,
      timeoutMs: config.timeoutMs,
      thinking: config.thinking,
      reasoningEfforts: config.reasoningEfforts,
      reasoningEffort: config.reasoningEffort,
      pricing: config.pricing,
      activeProfileId: this.activeId,
      profiles: this.listProfilesPublic(),
      updatedAt: config.updatedAt,
    };
  }

  private listProfilesPublic(): LlmSettingsPublic["profiles"] {
    return [...this.profiles]
      .sort((a, b) => {
        if (a.id === this.activeId) return -1;
        if (b.id === this.activeId) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .map((profile) => ({
        id: profile.id,
        providerId: profile.providerId,
        baseUrl: profile.baseUrl,
        model: profile.model,
        hasApiKey: profile.apiKey !== "",
        apiKeyHint: maskApiKey(profile.apiKey),
        contextWindow: profile.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
        maxTokens: profile.maxTokens ?? DEFAULT_MAX_TOKENS,
        systemPrompt: profile.systemPrompt,
        timeoutMs: profile.timeoutMs,
        thinking: profile.thinking,
        reasoningEfforts: profile.reasoningEfforts,
        reasoningEffort: profile.reasoningEffort,
        pricing: profile.pricing,
        active: profile.id === this.activeId,
        updatedAt: profile.updatedAt,
      }));
  }

  isConfigured(): boolean {
    return this.current.baseUrl !== "" && this.current.model !== "";
  }

  isConfiguredForSession(session: Session): boolean {
    const config = this.getInternalForSession(session);
    return config.baseUrl !== "" && config.model !== "";
  }

  /**
   * API key that a save with these values would keep. Mirrors update()'s
   * inheritance so a connection probe never borrows a key from another
   * provider. Both arguments must already be normalized/trimmed.
   */
  resolveApiKey(baseUrl: string, model: string, profileId?: string): string {
    const existing = this.profiles.find(
      (profile) => profile.baseUrl === baseUrl && profile.model === model,
    );
    if (existing) return existing.apiKey;

    const source =
      profileId !== undefined
        ? (this.profiles.find((profile) => profile.id === profileId) ?? null)
        : null;
    if (source !== null && source.baseUrl === baseUrl) return source.apiKey;
    if (this.current.baseUrl === baseUrl) return this.current.apiKey;
    return "";
  }

  /** Switches the active configuration to a saved profile. */
  async activateProfile(profileId: string): Promise<LlmSettingsPublic> {
    const profile = this.profiles.find(
      (candidate) => candidate.id === profileId,
    );
    if (profile === undefined) {
      throw new AppError(
        "LLM_PROFILE_NOT_FOUND",
        "模型配置不存在或已被删除",
        404,
      );
    }
    this.activeId = profile.id;
    this.current = profileToInternal(profile);
    await this.persist();
    return this.getPublic();
  }

  /**
   * Removes a saved profile. Deleting the active profile falls back to the
   * most recently updated remaining one, or clears the active config.
   */
  async deleteProfile(profileId: string): Promise<LlmSettingsPublic> {
    const index = this.profiles.findIndex(
      (candidate) => candidate.id === profileId,
    );
    if (index < 0) {
      throw new AppError(
        "LLM_PROFILE_NOT_FOUND",
        "模型配置不存在或已被删除",
        404,
      );
    }

    const wasActive = this.activeId === profileId;
    this.profiles.splice(index, 1);
    if (wasActive) {
      const next = this.profiles.reduce<LlmProfileRecord | null>(
        (latest, candidate) =>
          latest === null || candidate.updatedAt > latest.updatedAt
            ? candidate
            : latest,
        null,
      );
      this.activeId = next?.id ?? null;
      this.current = next ? profileToInternal(next) : { ...DEFAULTS };
    }
    await this.persist();
    return this.getPublic();
  }

  async update(input: LlmSettingsInput): Promise<LlmSettingsPublic> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const model = migrateModel(baseUrl, input.model.trim());
    if (model === "") {
      throw new AppError("LLM_INVALID_CONFIG", "Model 不能为空", 400);
    }

    // Profiles are keyed by Base URL + model: saving the same pair updates it
    // in place, while saving another model adds a profile and keeps the old.
    const existing =
      this.profiles.find(
        (profile) => profile.baseUrl === baseUrl && profile.model === model,
      ) ?? null;
    const source =
      input.profileId !== undefined
        ? (this.profiles.find((profile) => profile.id === input.profileId) ??
          null)
        : null;
    const sameProviderSource =
      source !== null && source.baseUrl === baseUrl ? source : null;
    const basis = existing ?? sameProviderSource ?? this.current;

    let apiKey: string;
    if (input.clearApiKey === true) {
      apiKey = "";
    } else if (input.apiKey !== undefined && input.apiKey.trim() !== "") {
      apiKey = input.apiKey.trim();
    } else if (existing !== null) {
      apiKey = existing.apiKey;
    } else if (sameProviderSource !== null) {
      apiKey = sameProviderSource.apiKey;
    } else if (this.current.baseUrl === baseUrl) {
      // Adding another model on the currently active provider reuses its key.
      apiKey = this.current.apiKey;
    } else {
      apiKey = "";
    }

    // A list from the form replaces the saved one; otherwise the saved list
    // is kept. The selected level must belong to the list — when the form
    // removed it, fall back to `default`.
    const reasoningEfforts =
      input.reasoningEfforts === undefined
        ? [...basis.reasoningEfforts]
        : normalizeReasoningEfforts(input.reasoningEfforts);
    let reasoningEffort =
      input.reasoningEffort === undefined
        ? basis.reasoningEffort
        : (sanitizeReasoningEffort(input.reasoningEffort) ??
          DEFAULT_REASONING_EFFORT);
    if (!reasoningEfforts.includes(reasoningEffort)) {
      if (input.reasoningEfforts === undefined) {
        // A selection-only update may introduce a level from the composer.
        reasoningEfforts.push(reasoningEffort);
      } else {
        reasoningEffort = DEFAULT_REASONING_EFFORT;
      }
    }

    // Pricing: an omitted value keeps the saved price (or falls back to the
    // catalog for a new known model); null clears it explicitly.
    const pricing =
      input.pricing === undefined
        ? (existing?.pricing ?? defaultPricing(baseUrl, model))
        : input.pricing === null
          ? null
          : (sanitizePricing(input.pricing) ??
            defaultPricing(baseUrl, model));

    const now = new Date().toISOString();
    const record: LlmProfileRecord = {
      id: existing?.id ?? randomUUID(),
      providerId:
        sanitizeProviderId(input.providerId) ??
        existing?.providerId ??
        deriveProviderId(baseUrl),
      baseUrl,
      apiKey,
      model,
      contextWindow:
        input.contextWindow === undefined
          ? (basis.contextWindow ?? DEFAULT_CONTEXT_WINDOW)
          : sanitizeTokenCount(input.contextWindow, DEFAULT_CONTEXT_WINDOW),
      maxTokens:
        input.maxTokens === undefined
          ? (basis.maxTokens ?? DEFAULT_MAX_TOKENS)
          : sanitizeTokenCount(input.maxTokens, DEFAULT_MAX_TOKENS),
      systemPrompt:
        input.systemPrompt === undefined
          ? basis.systemPrompt
          : input.systemPrompt,
      timeoutMs: resolveTimeoutMs(input.timeoutMs, basis.timeoutMs),
      thinking:
        input.thinking === undefined ? basis.thinking : input.thinking,
      reasoningEfforts,
      reasoningEffort,
      pricing,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const index = existing === null ? -1 : this.profiles.indexOf(existing);
    if (index >= 0) {
      this.profiles[index] = record;
    } else {
      this.profiles.push(record);
    }
    this.activeId = record.id;
    this.current = profileToInternal(record);

    await this.persist();
    return this.getPublic();
  }

  private persist(): Promise<void> {
    const payload: PersistedLlmConfig = {
      version: 2,
      activeId: this.activeId,
      profiles: this.profiles,
    };
    const data = JSON.stringify(payload, null, 2);
    this.persistQueue = this.persistQueue
      .then(async () => {
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, data, { encoding: "utf8", mode: 0o600 });
        await rename(tmp, this.file);
        try {
          await chmod(this.file, 0o600);
        } catch {
          // Best effort.
        }
      })
      .catch((error: unknown) => {
        console.error("[llm] failed to persist configuration", error);
      });
    return this.persistQueue;
  }
}
