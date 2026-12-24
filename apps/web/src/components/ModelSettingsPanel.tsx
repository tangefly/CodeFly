import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plug,
  Plus,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_TOKENS,
  DEFAULT_REASONING_EFFORT,
  type LlmProfilePublic,
  type LlmTestResult,
  type ModelPricing,
  type PricingCurrency,
  type ReasoningEffort,
} from "@codefly/protocol";
import { asApiError } from "../lib/api.js";
import { parseCapacity } from "../lib/llm-capacity.js";
import {
  LLM_PROVIDERS,
  findPresetForProvider,
  findProviderByBaseUrl,
  type LlmProviderPreset,
} from "../lib/llm-providers.js";
import { useAppStore, type LlmProviderSaveInput } from "../lib/store.js";
import { cn, uid } from "../lib/utils.js";
import {
  ApiKeyField as KeyField,
  SETTINGS_INPUT_CLASS as INPUT_CLASS,
  SettingsField as Field,
  SettingsFold as FoldSection,
} from "./settings-ui.js";
import { DefaultModelSelect } from "./DefaultModelSelect.js";
import { Button, Modal } from "./ui.js";

/** Mirrors the server's URL normalization so groups match saved profiles. */
function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

function groupKey(providerId: string, baseUrl: string): string {
  return `${providerId.trim()}\n${normalizeUrl(baseUrl)}`;
}

/** One provider as the settings page shows it: profiles sharing ID and URL. */
interface ProviderGroup {
  key: string;
  providerId: string;
  baseUrl: string;
  displayName: string;
  profiles: LlmProfilePublic[];
  hasApiKey: boolean;
  apiKeyHint: string | null;
  activeModel: string | null;
  updatedAt: string;
}

function groupProfiles(profiles: LlmProfilePublic[]): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const profile of profiles) {
    const key = groupKey(profile.providerId, profile.baseUrl);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        key,
        providerId: profile.providerId,
        baseUrl: profile.baseUrl,
        displayName: profile.providerId,
        profiles: [],
        hasApiKey: false,
        apiKeyHint: null,
        activeModel: null,
        updatedAt: profile.updatedAt,
      };
      groups.set(key, group);
    }
    group.profiles.push(profile);
    if (profile.updatedAt > group.updatedAt) group.updatedAt = profile.updatedAt;
    if (profile.hasApiKey) {
      group.hasApiKey = true;
      group.apiKeyHint = group.apiKeyHint ?? profile.apiKeyHint;
    }
    if (profile.active) group.activeModel = profile.model;
  }
  for (const group of groups.values()) {
    group.displayName =
      findProviderByBaseUrl(group.baseUrl)?.label ?? group.providerId;
    // Active model first, keeping the store's useful reading order.
    group.profiles.sort((a, b) =>
      a.active === b.active ? 0 : a.active ? -1 : 1,
    );
  }
  return [...groups.values()].sort((a, b) => {
    const aActive = a.activeModel === null ? 0 : 1;
    const bActive = b.activeModel === null ? 0 : 1;
    return bActive - aActive || b.updatedAt.localeCompare(a.updatedAt);
  });
}

interface ModelDraftSeed {
  profileId?: string;
  model: string;
  contextWindow: string;
  maxTokens: string;
  thinking: boolean;
  /** Levels offered for this model; `default` is always present. */
  reasoningEfforts: ReasoningEffort[];
  /** Level currently selected for this model. */
  reasoningEffort: ReasoningEffort;
  /** Price fields as typed; ignored for providers with catalog pricing. */
  pricingCurrency: PricingCurrency;
  pricingInput: string;
  pricingOutput: string;
  pricingCached: string;
}

interface ModelDraft extends ModelDraftSeed {
  /** Stable local row identity across edits. */
  key: string;
}

interface RowError {
  model?: string;
  contextWindow?: string;
  maxTokens?: string;
  pricing?: string;
}

/** Per-model connection-probe state shown on a model row. */
interface ModelTestState {
  testing: boolean;
  result: LlmTestResult | null;
  error: string | null;
}

interface ParsedModel {
  key: string;
  profileId?: string;
  model: string;
  contextWindow: number | null;
  maxTokens: number | null;
  thinking: boolean;
  reasoningEfforts: ReasoningEffort[];
  reasoningEffort: ReasoningEffort;
  pricing: ModelPricing | null;
}

function formatMaxTokens(value: number): string {
  return value === DEFAULT_MAX_TOKENS ? "256k" : String(value);
}

function seedFromProfile(profile: LlmProfilePublic): ModelDraftSeed {
  return {
    profileId: profile.id,
    model: profile.model,
    contextWindow: String(profile.contextWindow ?? DEFAULT_CONTEXT_WINDOW),
    maxTokens: formatMaxTokens(profile.maxTokens ?? DEFAULT_MAX_TOKENS),
    thinking: profile.thinking,
    reasoningEfforts: profile.reasoningEfforts,
    reasoningEffort: profile.reasoningEffort,
    pricingCurrency: profile.pricing?.currency ?? "CNY",
    pricingInput:
      profile.pricing === null ? "" : String(profile.pricing.inputPerMillion),
    pricingOutput:
      profile.pricing === null ? "" : String(profile.pricing.outputPerMillion),
    pricingCached:
      profile.pricing?.cachedInputPerMillion === undefined
        ? ""
        : String(profile.pricing.cachedInputPerMillion),
  };
}

function seedFromModel(
  model: string,
  reasoningEfforts: readonly string[] = [DEFAULT_REASONING_EFFORT],
): ModelDraftSeed {
  return {
    model,
    contextWindow: String(DEFAULT_CONTEXT_WINDOW),
    maxTokens: formatMaxTokens(DEFAULT_MAX_TOKENS),
    thinking: true,
    reasoningEfforts: [...reasoningEfforts],
    reasoningEffort: DEFAULT_REASONING_EFFORT,
    pricingCurrency: "CNY",
    pricingInput: "",
    pricingOutput: "",
    pricingCached: "",
  };
}

function SelectField({
  value,
  onChange,
  ariaLabel,
  disabled,
  className,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        disabled={disabled}
        className={cn(INPUT_CLASS, "appearance-none pr-8", className)}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/60" />
    </div>
  );
}

function IconButton({
  label,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground/65 transition-colors disabled:opacity-40",
        danger
          ? "hover:bg-danger/10 hover:text-danger"
          : "hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** A thinking level name accepted by the server. */
const EFFORT_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Non-negative decimal from a price field; null when blank or invalid. */
function parsePriceInput(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Pricing for a model row: catalog providers keep the catalog price, custom
 * providers parse the typed per-million-token fields (all blank = unpriced).
 */
function draftPricing(
  row: ModelDraft,
  systemPricing: ModelPricing | null,
  locked: boolean,
): { pricing: ModelPricing | null; error?: string } {
  if (locked) return { pricing: systemPricing };
  const input = row.pricingInput.trim();
  const output = row.pricingOutput.trim();
  const cached = row.pricingCached.trim();
  if (input === "" && output === "" && cached === "") {
    return { pricing: null };
  }
  const inputValue = parsePriceInput(input);
  const outputValue = parsePriceInput(output);
  const cachedValue = cached === "" ? null : parsePriceInput(cached);
  if (
    inputValue === null ||
    outputValue === null ||
    (cached !== "" && cachedValue === null)
  ) {
    return {
      pricing: null,
      error: "请填写有效的非负单价（每百万 tokens）。",
    };
  }
  return {
    pricing: {
      currency: row.pricingCurrency,
      inputPerMillion: inputValue,
      outputPerMillion: outputValue,
      ...(cachedValue !== null ? { cachedInputPerMillion: cachedValue } : {}),
    },
  };
}

function formatPricingSummary(pricing: ModelPricing): string {
  const symbol = pricing.currency === "CNY" ? "¥" : "$";
  const cached = pricing.cachedInputPerMillion ?? pricing.inputPerMillion;
  return `输入 ${symbol}${pricing.inputPerMillion} · 缓存命中 ${symbol}${cached} · 输出 ${symbol}${pricing.outputPerMillion}`;
}

/** Edits the model's thinking levels: `default` plus any names the user adds. */
function ThinkingEffortsEditor({
  efforts,
  selected,
  disabled,
  onChange,
  draftKey,
  onOpenChange,
}: {
  efforts: ReasoningEffort[];
  selected: ReasoningEffort;
  disabled: boolean;
  onChange: (patch: Partial<ModelDraft>) => void;
  draftKey: string;
  onOpenChange: (key: string, open: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const skipBlurRef = useRef(false);
  const actionButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onOpenChange(draftKey, adding);
  }, [adding, draftKey, onOpenChange]);

  useEffect(() => {
    if (disabled) {
      setAdding(false);
      setDraft("");
      setError(null);
    }
  }, [disabled]);

  useEffect(
    () => () => onOpenChange(draftKey, false),
    [draftKey, onOpenChange],
  );

  const startAdd = (): void => {
    if (disabled) return;
    if (efforts.length >= 20) {
      setError("最多添加 20 个思考等级。");
      return;
    }
    skipBlurRef.current = false;
    setError(null);
    setDraft("");
    setAdding(true);
  };

  const cancelAdd = (): void => {
    skipBlurRef.current = true;
    setAdding(false);
    setDraft("");
    setError(null);
  };

  /** Returns whether the editor closed, so key handling can suppress its blur. */
  const add = (): boolean => {
    if (disabled) return false;
    const value = draft.trim();
    if (value === "") return false;
    if (efforts.length >= 20) {
      setError("最多添加 20 个思考等级。");
      return false;
    }
    if (value.length > 64) {
      setError("等级名不能超过 64 个字符。");
      return false;
    }
    if (!EFFORT_NAME_PATTERN.test(value)) {
      setError("只能包含字母、数字、点、下划线和短横线。");
      return false;
    }
    if (efforts.includes(value)) {
      setError("该等级已存在。");
      return false;
    }
    setError(null);
    setDraft("");
    setAdding(false);
    onChange({ reasoningEfforts: [...efforts, value] });
    return true;
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>): void => {
    if (
      skipBlurRef.current ||
      event.relatedTarget === actionButtonRef.current
    ) {
      skipBlurRef.current = false;
      return;
    }
    if (disabled) return;
    if (draft.trim() === "") {
      cancelAdd();
      return;
    }
    add();
  };

  const remove = (effort: ReasoningEffort): void => {
    if (effort === DEFAULT_REASONING_EFFORT) return;
    onChange({
      reasoningEfforts: efforts.filter((candidate) => candidate !== effort),
      // Removing the selected level falls back to "provider default".
      ...(selected === effort
        ? { reasoningEffort: DEFAULT_REASONING_EFFORT }
        : {}),
    });
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {efforts.map((effort) => (
          <span
            key={effort}
            className="inline-flex h-6 w-fit shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground"
          >
            {effort}
            {effort === DEFAULT_REASONING_EFFORT ? null : (
              <button
                type="button"
                aria-label={`删除思考等级 ${effort}`}
                title={`删除思考等级 ${effort}`}
                disabled={disabled}
                onClick={() => remove(effort)}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-40"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        {adding ? (
          <span className="inline-flex h-6 w-fit shrink-0 items-center rounded-md border border-primary/40 bg-background px-2 font-mono text-[11px] text-foreground">
            <input
              autoFocus
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelAdd();
                  return;
                }
                const composing =
                  event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
                if (event.key !== "Enter" || composing) return;
                event.preventDefault();
                if (add()) skipBlurRef.current = true;
              }}
              onBlur={handleBlur}
              aria-label="思考强度名称"
              aria-invalid={error !== null}
              disabled={disabled}
              spellCheck={false}
              className="h-5 min-w-[5ch] max-w-40 bg-transparent p-0 font-mono text-[11px] outline-none"
              style={{ width: `${Math.max(5, draft.length)}ch` }}
            />
          </span>
        ) : null}
        <button
          ref={actionButtonRef}
          type="button"
          aria-label={adding ? "取消添加思考等级" : "添加思考等级"}
          title={adding ? "取消添加思考等级" : "添加思考等级"}
          disabled={disabled}
          onClick={adding ? cancelAdd : startAdd}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:opacity-40"
        >
          {adding ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        </button>
      </div>
      {error !== null ? (
        <p className="text-[11px] leading-4 text-danger">{error}</p>
      ) : null}
    </div>
  );
}

/** One model row: a folded summary that unfolds into its own parameters. */
function ModelRowEditor({
  index,
  draft,
  expanded,
  error,
  disabled,
  systemEfforts,
  systemPricing,
  pricingLocked,
  testState,
  onChange,
  onToggle,
  onRemove,
  onTest,
  onEffortEditorOpenChange,
}: {
  index: number;
  draft: ModelDraft;
  expanded: boolean;
  error: RowError | undefined;
  disabled: boolean;
  /** Levels supplied by a catalog provider; null for custom providers. */
  systemEfforts: ReasoningEffort[] | null;
  /** Catalog price for this model; null when unpriced or custom. */
  systemPricing: ModelPricing | null;
  /** Catalog providers keep their price; custom providers edit it. */
  pricingLocked: boolean;
  /** Connection-probe state for this model; undefined until first tested. */
  testState: ModelTestState | undefined;
  onChange: (patch: Partial<ModelDraft>) => void;
  onToggle: () => void;
  onRemove: () => void;
  onTest: () => void;
  onEffortEditorOpenChange: (key: string, open: boolean) => void;
}) {
  const invalid = error !== undefined;
  const testOk = testState?.error === null && testState?.result?.ok === true;
  const testMessage =
    testState?.error ??
    (testState?.result !== null && testState?.result !== undefined
      ? testOk
        ? `连接成功 · ${testState.result.latencyMs} ms${
            testState.result.message ? ` · 回复：${testState.result.message}` : ""
          }`
        : testState.result.message
      : null);
  return (
    <div
      className={cn(
        "rounded-xl border bg-background",
        expanded
          ? "border-border"
          : invalid
            ? "border-danger/50"
            : "border-border/80",
      )}
    >
      <div className="flex items-center gap-1 px-2 py-1.5">
        {expanded ? (
          <input
            value={draft.model}
            onChange={(event) => onChange({ model: event.target.value })}
            placeholder="模型 ID，例如 deepseek-v4-pro"
            aria-label={`模型 ID ${index + 1}`}
            aria-invalid={error?.model !== undefined || undefined}
            disabled={disabled}
            spellCheck={false}
            className={cn(
              "h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground/45 focus:outline-none focus:ring-2 focus:ring-primary/20",
              error?.model !== undefined
                ? "border-danger/60 focus:border-danger"
                : "border-border focus:border-primary/40",
            )}
          />
        ) : (
          <button
            type="button"
            onClick={onToggle}
            className="flex h-8 min-w-0 flex-1 items-center rounded-lg px-1.5 text-left"
          >
            <span
              className={cn(
                "truncate text-sm",
                draft.model === ""
                  ? "text-muted-foreground/50"
                  : "text-foreground",
              )}
            >
              {draft.model === "" ? "填写模型 ID" : draft.model}
            </span>
          </button>
        )}
        <IconButton
          label={`测试模型 ${index + 1} 的连接`}
          disabled={disabled}
          onClick={onTest}
        >
          {testState?.testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plug className="h-3.5 w-3.5" />
          )}
        </IconButton>
        <IconButton
          label={expanded ? "收起模型设置" : "展开模型设置"}
          onClick={onToggle}
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </IconButton>
        <IconButton
          label={`删除模型 ${index + 1}`}
          danger
          disabled={disabled}
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      {testMessage !== null ? (
        <div
          className={cn(
            "flex items-start gap-1.5 px-3 pb-2 text-[11px] leading-4",
            testOk ? "text-primary" : "text-danger",
          )}
        >
          {testOk ? (
            <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="mt-px h-3.5 w-3.5 shrink-0" />
          )}
          <span className="break-words">{testMessage}</span>
        </div>
      ) : null}

      {expanded ? (
        <div className="space-y-3 border-t border-border/60 px-3 py-3">
          {error?.model ? (
            <p className="text-[11px] leading-4 text-danger">{error.model}</p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="上下文窗口" error={error?.contextWindow}>
              <input
                value={draft.contextWindow}
                onChange={(event) =>
                  onChange({ contextWindow: event.target.value })
                }
                inputMode="numeric"
                placeholder="1048576"
                disabled={disabled}
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </Field>
            <Field label="最大输出 token 数" error={error?.maxTokens}>
              <input
                value={draft.maxTokens}
                onChange={(event) =>
                  onChange({ maxTokens: event.target.value })
                }
                inputMode="numeric"
                placeholder="256k"
                disabled={disabled}
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </Field>
          </div>
          <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
            {draft.thinking ? (
              <div className="mt-2.5">
                {systemEfforts === null ? (
                  <Field label="思考强度" wrapper="div">
                    <ThinkingEffortsEditor
                      efforts={draft.reasoningEfforts}
                      selected={draft.reasoningEffort}
                      disabled={disabled}
                      onChange={onChange}
                      draftKey={draft.key}
                      onOpenChange={onEffortEditorOpenChange}
                    />
                  </Field>
                ) : (
                  <Field label="思考强度" hint="系统内置，无需手动添加">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {systemEfforts.map((effort) => (
                        <span
                          key={effort}
                          className="inline-flex h-6 items-center rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground"
                        >
                          {effort}
                        </span>
                      ))}
                    </div>
                  </Field>
                )}
              </div>
            ) : null}
          </div>
          <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[11px] font-medium text-foreground">
                价格
              </span>
              <span className="text-[10px] text-muted-foreground/60">
                每百万 tokens
              </span>
            </div>
            {pricingLocked ? (
              systemPricing !== null ? (
                <div className="mt-2 space-y-1">
                  <p className="font-mono text-[11px] leading-4 text-muted-foreground">
                    {formatPricingSummary(systemPricing)}
                  </p>
                  {systemPricing.offPeakMultiplier !== undefined &&
                  systemPricing.offPeakMultiplier < 1 ? (
                    <p className="text-[10px] leading-4 text-muted-foreground/65">
                      空闲时段按 ×{systemPricing.offPeakMultiplier} 计价：北京时间
                      周一至周五 9:00–12:00、14:00–18:00（法定节假日除外）为高峰，
                      其余为空闲。
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-2 text-[11px] leading-4 text-muted-foreground/60">
                  该模型未配置价格，不显示费用。
                </p>
              )
            ) : (
              <>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <Field label="货币">
                    <SelectField
                      value={draft.pricingCurrency}
                      onChange={(value) =>
                        onChange({ pricingCurrency: value as PricingCurrency })
                      }
                      ariaLabel="价格货币"
                      disabled={disabled}
                    >
                      <option value="CNY">人民币（¥）</option>
                      <option value="USD">美元（$）</option>
                    </SelectField>
                  </Field>
                  <Field label="输入">
                    <input
                      value={draft.pricingInput}
                      onChange={(event) =>
                        onChange({ pricingInput: event.target.value })
                      }
                      inputMode="decimal"
                      placeholder="如 2"
                      disabled={disabled}
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </Field>
                  <Field label="输出">
                    <input
                      value={draft.pricingOutput}
                      onChange={(event) =>
                        onChange({ pricingOutput: event.target.value })
                      }
                      inputMode="decimal"
                      placeholder="如 8"
                      disabled={disabled}
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </Field>
                  <Field label="缓存命中输入" hint="可选">
                    <input
                      value={draft.pricingCached}
                      onChange={(event) =>
                        onChange({ pricingCached: event.target.value })
                      }
                      inputMode="decimal"
                      placeholder="默认同输入价"
                      disabled={disabled}
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </Field>
                </div>
                {error?.pricing !== undefined ? (
                  <p className="mt-1.5 text-[11px] leading-4 text-danger">
                    {error.pricing}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : invalid ? (
        <p className="px-3 pb-2 text-[11px] leading-4 text-danger">
          {error?.model ??
            error?.contextWindow ??
            error?.maxTokens ??
            error?.pricing}
        </p>
      ) : null}
    </div>
  );
}

type FormKind = "existing" | "preset" | "custom";

interface ProviderEditorFormProps {
  kind: FormKind;
  /** Fixed provider ID for existing/preset, initial value for custom. */
  providerId: string;
  providerLabel: string;
  /** Hide the provider title row; the add card's provider select already names it. */
  hideHeader?: boolean;
  providerNote?: string;
  initialBaseUrl: string;
  initialModels: ModelDraftSeed[];
  originalProfiles: LlmProfilePublic[];
  hasSavedKey: boolean;
  savedKeyHint: string | null;
  activeModel: string | null;
  /** Provider keys and base URLs owned by other groups, so a save cannot merge into them. */
  takenKeys: ReadonlySet<string>;
  takenBaseUrls: ReadonlySet<string>;
  onClose: (saved: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}

/**
 * The provider editing card: API key, model catalog, advanced fields, and the
 * sticky commit row, following deepseek-harness's provider editor. One card
 * owns all models of one provider; saving writes one profile per model.
 */
function ProviderEditorForm(props: ProviderEditorFormProps) {
  const saveProvider = useAppStore((state) => state.saveLlmProvider);
  const testLlm = useAppStore((state) => state.testLlm);
  const { onClose, onBusyChange } = props;
  const baseline = props.originalProfiles[0];

  const [providerId, setProviderId] = useState(props.providerId);
  const [baseUrl, setBaseUrl] = useState(props.initialBaseUrl);
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [replacingKey, setReplacingKey] = useState(!props.hasSavedKey);
  const [timeoutMs, setTimeoutMs] = useState(() =>
    String(baseline?.timeoutMs ?? 120000),
  );
  // Catalog providers supply the complete thinking-level list; only custom
  // providers let the user define levels. Both the provider ID and the base
  // URL must match, so a manually declared provider stays custom.
  const initialSystemEfforts =
    props.kind === "custom"
      ? null
      : (findPresetForProvider(props.providerId, props.initialBaseUrl)
          ?.reasoningEfforts ?? null);
  const [models, setModels] = useState<ModelDraft[]>(() =>
    props.initialModels.map((seed) => {
      if (initialSystemEfforts === null) {
        return { ...seed, key: uid() };
      }
      return {
        ...seed,
        key: uid(),
        reasoningEfforts: [...initialSystemEfforts],
        reasoningEffort: initialSystemEfforts.includes(seed.reasoningEffort)
          ? seed.reasoningEffort
          : DEFAULT_REASONING_EFFORT,
      };
    }),
  );
  const [openEffortEditors, setOpenEffortEditors] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const setEffortEditorOpen = useCallback((key: string, open: boolean) => {
    setOpenEffortEditors((current) => {
      if (current.has(key) === open) return current;
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const first = models[0];
    return props.kind === "custom" && first !== undefined
      ? new Set([first.key])
      : new Set<string>();
  });
  const [modelsOpen, setModelsOpen] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [rowErrors, setRowErrors] = useState<ReadonlyMap<string, RowError>>(
    new Map(),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [modelTests, setModelTests] = useState<
    ReadonlyMap<string, ModelTestState>
  >(() => new Map());
  const [saving, setSaving] = useState(false);

  // Live variant: editing the Base URL in "高级设置" can move a card between
  // a catalog provider (fixed levels) and a custom provider (editable ones).
  const systemEfforts =
    props.kind === "custom"
      ? null
      : (findPresetForProvider(props.providerId, baseUrl)?.reasoningEfforts ??
        null);
  // Catalog providers also keep their built-in pricing; custom providers edit
  // their own per-million-token rates.
  const pricingPreset =
    props.kind === "custom"
      ? null
      : findPresetForProvider(props.providerId, baseUrl);
  const pricingLocked = pricingPreset !== null;
  const systemPricingForModel = (model: string): ModelPricing | null =>
    pricingPreset?.pricing?.[model.trim()] ?? null;

  const anyTesting = [...modelTests.values()].some((state) => state.testing);

  useEffect(() => {
    onBusyChange?.(saving || anyTesting);
  }, [saving, anyTesting, onBusyChange]);

  const setModelTest = (key: string, patch: Partial<ModelTestState>): void => {
    setModelTests((current) => {
      const existing = current.get(key) ?? {
        testing: false,
        result: null,
        error: null,
      };
      const next = new Map(current);
      next.set(key, { ...existing, ...patch });
      return next;
    });
  };

  const clearModelTest = (key: string): void => {
    setModelTests((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  };

  const clearAllModelTests = (): void => setModelTests(new Map());

  const clearError = (key: string): void => {
    setRowErrors((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  };

  const patchModel = (key: string, patch: Partial<ModelDraft>): void => {
    setModels((current) =>
      current.map((model) =>
        model.key === key ? { ...model, ...patch } : model,
      ),
    );
    clearError(key);
    setFailure(null);
    clearModelTest(key);
  };

  const addModel = (): void => {
    const base = models[0];
    const efforts =
      systemEfforts ?? base?.reasoningEfforts ?? [DEFAULT_REASONING_EFFORT];
    const selected = base?.reasoningEffort ?? DEFAULT_REASONING_EFFORT;
    const row: ModelDraft = {
      key: uid(),
      model: "",
      contextWindow: String(DEFAULT_CONTEXT_WINDOW),
      maxTokens: formatMaxTokens(DEFAULT_MAX_TOKENS),
      thinking: base?.thinking ?? true,
      reasoningEfforts: [...efforts],
      reasoningEffort: efforts.includes(selected)
        ? selected
        : DEFAULT_REASONING_EFFORT,
      pricingCurrency: base?.pricingCurrency ?? "CNY",
      pricingInput: base?.pricingInput ?? "",
      pricingOutput: base?.pricingOutput ?? "",
      pricingCached: base?.pricingCached ?? "",
    };
    setModels((current) => [...current, row]);
    setExpanded((current) => new Set([...current, row.key]));
  };

  const removeModel = (key: string): void => {
    setModels((current) => current.filter((model) => model.key !== key));
    setExpanded((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    clearError(key);
    setFailure(null);
    clearModelTest(key);
  };

  const toggleExpanded = (key: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  const parseAll = (): {
    providerId: string;
    baseUrl: string;
    timeoutMs: number;
    rows: ParsedModel[];
    errors: Map<string, RowError>;
    failure: string | null;
  } => {
    const errors = new Map<string, RowError>();
    const rows: ParsedModel[] = [];
    const seen = new Set<string>();
    let failure: string | null = null;

    const providerKey =
      props.kind === "custom" ? providerId.trim() : props.providerId;
    if (props.kind === "custom") {
      if (providerKey === "") {
        failure = "Provider ID 不能为空，例如 deepseek 或 my-relay。";
      } else if (providerKey.length > 64) {
        failure = "Provider ID 不能超过 64 个字符。";
      } else if (!/^[A-Za-z0-9._-]+$/.test(providerKey)) {
        failure = "Provider ID 只能包含字母、数字、点、下划线和短横线。";
      }
    }

    const base = baseUrl.trim();
    if (failure === null) {
      if (!/^https?:\/\/\S+$/i.test(base)) {
        failure = "Base URL 必须以 http:// 或 https:// 开头。";
      } else if (props.takenBaseUrls.has(normalizeUrl(base))) {
        failure = "该 Base URL 已由其他提供商配置，请直接编辑那个提供商。";
      } else if (
        props.kind === "custom" &&
        props.takenKeys.has(groupKey(providerKey, base))
      ) {
        failure = "该提供商已配置，请直接编辑现有提供商。";
      }
    }

    const timeoutRaw = timeoutMs.trim();
    const timeout = timeoutRaw === "" ? 120000 : Number(timeoutRaw);
    if (
      failure === null &&
      (!Number.isInteger(timeout) || timeout < 0 || timeout > 600_000)
    ) {
      failure = "超时必须是 0 到 600000 毫秒之间的整数（0 表示不限制）。";
    }
    for (const row of models) {
      const rowError: RowError = {};
      const id = row.model.trim();
      if (id === "") {
        rowError.model = "模型 ID 不能为空。";
      } else if (seen.has(id)) {
        rowError.model = "模型 ID 不能重复。";
      } else {
        seen.add(id);
      }

      const contextWindow = parseCapacity(
        row.contextWindow,
        DEFAULT_CONTEXT_WINDOW,
      );
      if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) {
        rowError.contextWindow = "上下文窗口必须是正整数。";
      }

      const maxTokens = parseCapacity(row.maxTokens, DEFAULT_MAX_TOKENS);
      if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
        rowError.maxTokens = "最大输出 token 数必须是正整数。";
      }

      const systemPricing = systemPricingForModel(id);
      const pricingResult = draftPricing(row, systemPricing, pricingLocked);
      if (pricingResult.error !== undefined) {
        rowError.pricing = pricingResult.error;
      }

      if (Object.keys(rowError).length > 0) errors.set(row.key, rowError);
      const efforts = systemEfforts ?? row.reasoningEfforts;
      rows.push({
        key: row.key,
        profileId: row.profileId,
        model: id,
        contextWindow,
        maxTokens,
        thinking: row.thinking,
        reasoningEfforts: [...efforts],
        reasoningEffort: efforts.includes(row.reasoningEffort)
          ? row.reasoningEffort
          : DEFAULT_REASONING_EFFORT,
        pricing: pricingResult.pricing,
      });
    }

    if (models.length === 0) {
      failure = failure ?? "至少添加一个模型。";
    }
    if (errors.size > 0) {
      failure = failure ?? "请修正标红的字段后再保存。";
    }

    return { providerId: providerKey, baseUrl: base, timeoutMs: timeout, rows, errors, failure };
  };

  const showErrors = (errors: Map<string, RowError>): void => {
    setRowErrors(errors);
    if (errors.size === 0) return;
    setModelsOpen(true);
    setExpanded((current) => new Set([...current, ...errors.keys()]));
  };

  /** Probes the connection for a single model row, not the whole provider. */
  const runModelTest = async (key: string): Promise<void> => {
    const row = models.find((model) => model.key === key);
    if (row === undefined) return;
    const model = row.model.trim();
    const base = baseUrl.trim();
    if (model === "") {
      setModelTest(key, {
        testing: false,
        result: null,
        error: "请先填写模型 ID。",
      });
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(base)) {
      setModelTest(key, {
        testing: false,
        result: null,
        error: "Base URL 必须以 http:// 或 https:// 开头。",
      });
      return;
    }
    const timeoutRaw = timeoutMs.trim();
    const timeout = timeoutRaw === "" ? 120000 : Number(timeoutRaw);
    if (!Number.isInteger(timeout) || timeout < 0 || timeout > 600_000) {
      setModelTest(key, {
        testing: false,
        result: null,
        error: "超时必须是 0 到 600000 毫秒之间的整数。",
      });
      return;
    }
    const typedKey = apiKey.trim();
    const testProfileId = row.profileId ?? baseline?.id;
    setModelTest(key, { testing: true, result: null, error: null });
    try {
      const result = await testLlm({
        baseUrl: base,
        model,
        timeoutMs: timeout,
        ...(typedKey !== "" ? { apiKey: typedKey } : {}),
        ...(testProfileId !== undefined ? { profileId: testProfileId } : {}),
      });
      setModelTest(key, { testing: false, result, error: null });
    } catch (error) {
      setModelTest(key, {
        testing: false,
        result: null,
        error: asApiError(error).message,
      });
    }
  };

  const save = async (): Promise<void> => {
    setFailure(null);
    clearAllModelTests();
    const parsed = parseAll();
    showErrors(parsed.errors);
    if (parsed.failure !== null) {
      setFailure(parsed.failure);
      return;
    }

    const key = apiKey.trim();
    const originalUrl = baseline?.baseUrl;
    const urlChanged =
      originalUrl !== undefined &&
      normalizeUrl(originalUrl) !== normalizeUrl(parsed.baseUrl);
    if (urlChanged && props.hasSavedKey && !clearKey && key === "") {
      setFailure(
        "Base URL 已更改，请重新填写 API Key（或清除已保存的密钥）。",
      );
      return;
    }

    // The last write activates its profile. Saving the previously active
    // model last keeps the composer on the same model the card was opened on.
    const orderedRows = [...parsed.rows].sort((a, b) => {
      const aActive = a.model === props.activeModel ? 1 : 0;
      const bActive = b.model === props.activeModel ? 1 : 0;
      return aActive - bActive;
    });
    // Saving a provider the user is not currently using must not switch the
    // composer onto one of its models; the writes activate, so restore.
    const activeProfileId =
      useAppStore.getState().llmSettings?.activeProfileId ?? null;
    const restoreActiveProfileId =
      props.kind === "existing" &&
      activeProfileId !== null &&
      !props.originalProfiles.some((profile) => profile.id === activeProfileId)
        ? activeProfileId
        : undefined;
    const input: LlmProviderSaveInput = {
      providerId: parsed.providerId,
      baseUrl: parsed.baseUrl,
      timeoutMs: parsed.timeoutMs,
      ...(restoreActiveProfileId !== undefined ? { restoreActiveProfileId } : {}),
      removeProfileIds: props.originalProfiles
        .filter(
          (profile) => !models.some((row) => row.profileId === profile.id),
        )
        .map((profile) => profile.id),
      ...(key !== "" ? { apiKey: key } : {}),
      ...(clearKey ? { clearApiKey: true } : {}),
      ...(baseline !== undefined ? { profileId: baseline.id } : {}),
      models: orderedRows.map((row) => ({
        profileId: row.profileId,
        model: row.model,
        contextWindow: row.contextWindow,
        maxTokens: row.maxTokens,
        thinking: row.thinking,
        reasoningEfforts: row.reasoningEfforts,
        reasoningEffort: row.reasoningEffort,
        pricing: row.pricing,
      })),
    };

    setSaving(true);
    const result = await saveProvider(input);
    setSaving(false);
    if (!result.ok) {
      setFailure(result.error ?? "保存失败。");
      return;
    }
    onClose(true);
  };

  const busy = saving || anyTesting;
  const disabled = busy;
  const effortEditorOpen = openEffortEditors.size > 0;
  const notes =
    failure !== null
      ? [
          <p
            key="failure"
            className="flex items-start gap-1.5 text-[11px] leading-4 text-danger"
          >
            <XCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{failure}</span>
          </p>,
        ]
      : null;

  return (
    <div className="flex flex-col gap-3.5">
      {props.kind === "preset" && props.hideHeader !== true ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-sm font-medium text-foreground">
            {props.providerLabel}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/60">
            {props.providerId}
          </span>
          {props.activeModel ? (
            <span className="rounded-full border border-link/35 bg-link/10 px-1.5 py-px text-[11px] font-medium text-link">
              使用中 · {props.activeModel}
            </span>
          ) : null}
        </div>
      ) : null}
      {props.kind === "preset" && props.providerNote ? (
        <p className="text-[11px] leading-4 text-muted-foreground/70">
          {props.providerNote}
        </p>
      ) : null}

      {props.kind === "custom" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Provider ID" hint="必填，唯一标识该提供商">
            <input
              value={providerId}
              onChange={(event) => {
                setProviderId(event.target.value);
                setFailure(null);
                clearAllModelTests();
              }}
              placeholder="deepseek / my-relay"
              spellCheck={false}
              disabled={disabled}
              className={cn(INPUT_CLASS, "font-mono")}
            />
          </Field>
          <Field label="Base URL" hint="OpenAI-compatible 地址">
            <input
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setFailure(null);
                clearAllModelTests();
              }}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              disabled={disabled}
              className={cn(INPUT_CLASS, "font-mono")}
            />
          </Field>
        </div>
      ) : null}

      <KeyField
        hasSavedKey={props.hasSavedKey}
        savedHint={props.savedKeyHint}
        value={apiKey}
        onChange={(value) => {
          setApiKey(value);
          setFailure(null);
          clearAllModelTests();
        }}
        clearKey={clearKey}
        onClearKey={(clear) => {
          setClearKey(clear);
          if (clear) {
            setApiKey("");
            setReplacingKey(false);
          } else {
            setReplacingKey(false);
          }
        }}
        replacing={replacingKey}
        onReplacingChange={(replacing) => {
          setReplacingKey(replacing);
          if (replacing) setClearKey(false);
        }}
        disabled={disabled}
        autoFocus={props.kind === "preset"}
      />

      <FoldSection
        title="模型"
        open={modelsOpen}
        onToggle={setModelsOpen}
        status={
          <span className="text-[11px] text-muted-foreground/60">
            {models.length} 个
          </span>
        }
      >
        {models.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-3 text-xs text-muted-foreground/60">
            还没有模型，点击下方按钮添加。
          </p>
        ) : null}
        {models.map((model, index) => (
          <ModelRowEditor
            key={model.key}
            index={index}
            draft={model}
            expanded={expanded.has(model.key)}
            error={rowErrors.get(model.key)}
            disabled={disabled}
            systemEfforts={systemEfforts}
            systemPricing={systemPricingForModel(model.model)}
            pricingLocked={pricingLocked}
            testState={modelTests.get(model.key)}
            onChange={(patch) => patchModel(model.key, patch)}
            onToggle={() => toggleExpanded(model.key)}
            onRemove={() => removeModel(model.key)}
            onTest={() => void runModelTest(model.key)}
            onEffortEditorOpenChange={setEffortEditorOpen}
          />
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={addModel}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          添加模型
        </button>
      </FoldSection>

      <FoldSection
        title="自定义设置"
        open={advancedOpen}
        onToggle={setAdvancedOpen}
      >
        {props.kind !== "custom" ? (
          <Field label="Base URL" hint="OpenAI-compatible 接口地址">
            <input
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setFailure(null);
                clearAllModelTests();
              }}
              placeholder={
                props.kind === "preset"
                  ? "https://api.example.com/v1"
                  : "https://api.example.com/v1"
              }
              spellCheck={false}
              disabled={disabled}
              className={cn(INPUT_CLASS, "font-mono")}
            />
          </Field>
        ) : null}
        <Field label="无输出超时（ms）">
          <input
            value={timeoutMs}
            onChange={(event) => setTimeoutMs(event.target.value)}
            inputMode="numeric"
            disabled={disabled}
            className={cn(INPUT_CLASS, "font-mono")}
          />
        </Field>
      </FoldSection>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/60 bg-muted px-4 py-3 after:absolute after:inset-x-0 after:top-full after:h-screen after:bg-inherit after:content-['']">
        {notes !== null ? (
          <div className="min-w-0 flex-1 basis-[200px] space-y-1">{notes}</div>
        ) : (
          <div className="min-w-0 flex-1" />
        )}
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => onClose(false)}
          >
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy || effortEditorOpen}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}

type AddMode = "catalog" | "custom";

/** The dashed-entry card behind “添加模型提供商”: preset catalog or custom route. */
function AddProviderCard({
  groups,
  onEdit,
  onClose,
}: {
  groups: readonly ProviderGroup[];
  /** Open an already-configured provider from the preset panel. */
  onEdit: (group: ProviderGroup) => void;
  onClose: () => void;
}) {
  const presets: LlmProviderPreset[] = LLM_PROVIDERS;
  const catalogEnabled = presets.length > 0;
  const [mode, setMode] = useState<AddMode>(
    catalogEnabled ? "catalog" : "custom",
  );
  const [visited, setVisited] = useState<ReadonlySet<AddMode>>(
    () => new Set<AddMode>([catalogEnabled ? "catalog" : "custom"]),
  );
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  const preset =
    presets.find((candidate) => candidate.id === presetId) ??
    presets[0] ??
    null;
  // A preset whose endpoint already exists is the same provider: offer its
  // editor instead of writing a second copy.
  const configuredGroup =
    preset === null
      ? undefined
      : groups.find(
          (group) =>
            normalizeUrl(group.baseUrl) === normalizeUrl(preset.baseUrl),
        );
  const takenKeys = new Set(
    groups.map((group) => groupKey(group.providerId, group.baseUrl)),
  );
  const takenBaseUrls = new Set(
    groups.map((group) => normalizeUrl(group.baseUrl)),
  );

  const switchMode = (next: AddMode): void => {
    if (busy) return;
    setMode(next);
    setVisited((current) => new Set([...current, next]));
  };

  return (
    <div className="overflow-clip rounded-2xl border border-transparent bg-muted p-4">
      <div className="flex flex-col gap-2">
        {catalogEnabled ? (
          <div
            role="tablist"
            aria-label="添加方式"
            className="flex w-fit gap-1 rounded-xl border border-border bg-background p-1"
          >
            {(
              [
                { value: "catalog", label: "模型提供商" },
                { value: "custom", label: "自定义模型 API" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={mode === option.value}
                disabled={busy}
                onClick={() => switchMode(option.value)}
                className={cn(
                  "h-7 rounded-lg px-3 text-xs font-medium transition-colors disabled:opacity-50",
                  mode === option.value
                    ? "bg-muted text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-[13px] font-medium text-foreground">
            添加模型提供商
          </div>
        )}
        <p className="text-[11px] leading-4 text-muted-foreground/70">
          {mode === "catalog"
            ? configuredGroup !== undefined
              ? "该提供商已配置；可直接编辑现有提供商，或切到「自定义模型 API」添加其他服务。"
              : "从内置目录选择提供商，填入 API 密钥并保存；目录会提供接口地址与模型列表。"
            : "手动声明一个 OpenAI-compatible 服务，自定义 ID、地址与模型列表。"}
        </p>
      </div>

      {catalogEnabled && visited.has("catalog") ? (
        <div className={cn("mt-4 space-y-3", mode !== "catalog" && "hidden")}>
          <Field label="提供商" hint="选择后自动填充地址与模型">
            <SelectField
              value={preset?.id ?? ""}
              onChange={setPresetId}
              ariaLabel="提供商"
              disabled={busy}
            >
              {presets.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}（{candidate.id}）
                </option>
              ))}
            </SelectField>
          </Field>
          {configuredGroup !== undefined ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5">
              <span className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
                {preset?.label ?? "该提供商"} 已配置，可直接编辑现有提供商。
              </span>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => onEdit(configuredGroup)}
              >
                编辑 {configuredGroup.displayName}
              </Button>
            </div>
          ) : preset !== null ? (
            <ProviderEditorForm
              key={`catalog:${preset.id}`}
              kind="preset"
              providerId={preset.id}
              providerLabel={preset.label}
              hideHeader
              {...(preset.note !== undefined ? { providerNote: preset.note } : {})}
              initialBaseUrl={preset.baseUrl}
              initialModels={preset.models.map((model) =>
                seedFromModel(model, preset.reasoningEfforts),
              )}
              originalProfiles={[]}
              hasSavedKey={false}
              savedKeyHint={null}
              activeModel={null}
              takenKeys={takenKeys}
              takenBaseUrls={takenBaseUrls}
              onBusyChange={setBusy}
              onClose={() => onClose()}
            />
          ) : null}
        </div>
      ) : null}

      {visited.has("custom") ? (
        <div className={cn("mt-4", mode !== "custom" && "hidden")}>
          <ProviderEditorForm
            kind="custom"
            providerId=""
            providerLabel=""
            initialBaseUrl=""
            initialModels={[]}
            originalProfiles={[]}
            hasSavedKey={false}
            savedKeyHint={null}
            activeModel={null}
            takenKeys={takenKeys}
            takenBaseUrls={takenBaseUrls}
            onBusyChange={setBusy}
            onClose={() => onClose()}
          />
        </div>
      ) : null}
    </div>
  );
}

function ProviderRow({
  group,
  onEdit,
  onDelete,
}: {
  group: ProviderGroup;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-muted/50 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium text-foreground">
            {group.displayName}
          </span>
          {group.displayName !== group.providerId ? (
            <span
              title="Provider ID"
              className="max-w-[10rem] shrink-0 truncate rounded border border-border/70 bg-background/60 px-1 py-px font-mono text-[11px] text-muted-foreground/70"
            >
              {group.providerId}
            </span>
          ) : null}
          {group.activeModel !== null ? (
            <span className="max-w-[14rem] shrink-0 truncate rounded-full border border-link/35 bg-link/10 px-1.5 py-px text-[11px] font-medium text-link">
              使用中 · {group.activeModel}
            </span>
          ) : null}
          {group.hasApiKey ? (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-success ring-2 ring-success/20"
              role="img"
              aria-label="API 密钥已配置"
              title="API 密钥已配置"
            />
          ) : (
            <span
              className="inline-flex items-center gap-1 text-[10px] text-muted-foreground/60"
              title="未配置 API 密钥；本地模型可留空"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/50"
                aria-hidden="true"
              />
              未配置密钥
            </span>
          )}
        </div>
        <p className="mt-1 truncate text-[11px] leading-4 text-muted-foreground/65">
          {group.profiles.map((profile) => profile.model).join(" · ")}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          aria-label={`编辑 ${group.displayName}`}
          onClick={onEdit}
        >
          编辑
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`删除 ${group.displayName}`}
          className="text-danger hover:bg-danger/10 hover:text-danger"
          onClick={onDelete}
        >
          删除
        </Button>
      </div>
    </div>
  );
}

/**
 * The 模型 settings section: provider cards joined from saved profiles, one
 * editor card at a time, and the add card behind “添加模型提供商”. Mirrors the
 * deepseek-harness models page: API key and model catalog at the provider
 * level, advanced fields folded, and a sticky cancel/save row per card.
 */
export function ModelSettingsPanel() {
  const current = useAppStore((state) => state.llmSettings);
  const activateProfile = useAppStore((state) => state.activateLlmProfile);
  const deleteProfiles = useAppStore((state) => state.deleteLlmProfiles);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [deleteGroup, setDeleteGroup] = useState<ProviderGroup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const addCardRef = useRef<HTMLDivElement>(null);
  const editorCardRef = useRef<HTMLDivElement>(null);
  const previousEditing = useRef<string | null>(null);

  const profiles = current?.profiles ?? [];
  const groups = groupProfiles(profiles);

  // Opening a card at the end of a long provider list must bring the card
  // into view; otherwise its sticky footer floats over fields still offscreen.
  useEffect(() => {
    const openedEditor =
      editingKey !== null && editingKey !== previousEditing.current;
    previousEditing.current = editingKey;
    if (!addOpen && !openedEditor) return;
    const frame = requestAnimationFrame(() => {
      const target = addOpen ? addCardRef.current : editorCardRef.current;
      target?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [addOpen, editingKey]);

  const confirmDelete = async (): Promise<void> => {
    if (deleteGroup === null || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteProfiles(
      deleteGroup.profiles.map((profile) => profile.id),
    );
    setDeleting(false);
    if (result.ok) {
      setDeleteGroup(null);
      setEditingKey(null);
    } else {
      setDeleteError(result.error ?? "删除失败。");
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="space-y-4 pb-7 pt-1">
        <h2 className="text-lg font-medium text-foreground">模型</h2>
        <DefaultModelSelect
          profiles={current?.profiles ?? []}
          activeProfileId={current?.activeProfileId ?? null}
          onActivate={activateProfile}
        />
      </header>

      <div className="space-y-3">
        {groups.map((group) =>
          editingKey === group.key ? (
            <div
              key={group.key}
              ref={editorCardRef}
              className="scroll-mt-3 overflow-clip rounded-2xl border border-transparent bg-muted p-4"
            >
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">
                  {group.displayName}
                </span>
                {group.displayName !== group.providerId ? (
                  <span className="font-mono text-[11px] text-muted-foreground/60">
                    {group.providerId}
                  </span>
                ) : null}
                {group.activeModel !== null ? (
                  <span className="rounded-full border border-link/35 bg-link/10 px-1.5 py-px text-[11px] font-medium text-link">
                    使用中 · {group.activeModel}
                  </span>
                ) : null}
              </div>
              <ProviderEditorForm
                kind="existing"
                providerId={group.providerId}
                providerLabel={group.displayName}
                initialBaseUrl={group.baseUrl}
                initialModels={group.profiles.map(seedFromProfile)}
                originalProfiles={group.profiles}
                hasSavedKey={group.hasApiKey}
                savedKeyHint={group.apiKeyHint}
                activeModel={group.activeModel}
                takenKeys={
                  new Set(
                    groups
                      .filter((candidate) => candidate.key !== group.key)
                      .map((candidate) =>
                        groupKey(candidate.providerId, candidate.baseUrl),
                      ),
                  )
                }
                takenBaseUrls={
                  new Set(
                    groups
                      .filter((candidate) => candidate.key !== group.key)
                      .map((candidate) => normalizeUrl(candidate.baseUrl)),
                  )
                }
                onClose={() => setEditingKey(null)}
              />
            </div>
          ) : (
            <ProviderRow
              key={group.key}
              group={group}
              onEdit={() => {
                setAddOpen(false);
                setEditingKey(group.key);
              }}
              onDelete={() => {
                setDeleteError(null);
                setDeleteGroup(group);
              }}
            />
          ),
        )}

        {groups.length === 0 && !addOpen ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-xs leading-5 text-muted-foreground/70">
            还没有添加模型提供商。填入 API 密钥后即可在对话、Code 与论文助手中使用模型。
          </p>
        ) : null}

        {addOpen ? (
          <div ref={addCardRef} className="scroll-mt-3">
            <AddProviderCard
              groups={groups}
              onEdit={(group) => {
                setAddOpen(false);
                setEditingKey(group.key);
              }}
              onClose={() => setAddOpen(false)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setEditingKey(null);
              setAddOpen(true);
            }}
            className="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:bg-muted/30 hover:text-foreground"
          >
            <Plus className="h-4 w-4" />
            添加模型提供商
          </button>
        )}
      </div>

      <Modal
        open={deleteGroup !== null}
        onClose={deleting ? undefined : () => setDeleteGroup(null)}
        title="删除模型提供商"
        description={
          deleteGroup === null
            ? undefined
            : deleteGroup.displayName === deleteGroup.providerId
              ? deleteGroup.providerId
              : `${deleteGroup.displayName}（${deleteGroup.providerId}）`
        }
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteGroup(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "删除中…" : "删除"}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted-foreground">
          {deleteGroup === null
            ? ""
            : `将删除该提供商下的 ${deleteGroup.profiles.length} 个模型配置${
                deleteGroup.hasApiKey ? "，已保存的 API 密钥一并删除" : ""
              }。${
                deleteGroup.activeModel !== null
                  ? "其中包含正在使用的配置，删除后会自动切换到其他模型。"
                  : ""
              }`}
        </p>
        {deleteError !== null ? (
          <p className="mt-2 text-[11px] leading-4 text-danger">{deleteError}</p>
        ) : null}
      </Modal>
    </div>
  );
}
