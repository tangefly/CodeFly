import { useState } from "react";
import { CheckCircle2, Globe, Loader2, Search, XCircle } from "lucide-react";
import type {
  SearchSettingsInput,
  SearchTestInput,
  SearchTestResult,
} from "@codefly/protocol";
import { asApiError } from "../lib/api.js";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import {
  ApiKeyField,
  SETTINGS_INPUT_CLASS as INPUT_CLASS,
  SettingsField as Field,
} from "./settings-ui.js";
import { Button } from "./ui.js";

const DEEPSEEK_SEARCH_BASE_URL = "https://api.deepseek.com/v1";

/** Mirrors the server's endpoint derivation for a live preview. */
function previewEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed === "") return "";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  const pathname = url.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/tools/search")) {
    return `${url.protocol}//${url.host}${pathname}`;
  }
  if (pathname.endsWith("/v1")) {
    return `${url.protocol}//${url.host}${pathname}/tools/search`;
  }
  return `${url.protocol}//${url.host}${pathname}/v1/tools/search`;
}

/**
 * The web-search settings editor. Rendered inline under 联网搜索 in the
 * settings page and by the standalone modal; both share this form.
 */
export function SearchSettingsForm({
  onClose,
  showStatus = false,
}: {
  /** Collapse (inline) or close (modal) after saving or cancelling. */
  onClose: () => void;
  /** Show the current-state strip; the inline card's summary already says it. */
  showStatus?: boolean;
}) {
  const current = useAppStore((state) => state.searchSettings);
  const saveSearchSettings = useAppStore((state) => state.saveSearchSettings);
  const testSearch = useAppStore((state) => state.testSearch);

  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [timeoutMs, setTimeoutMs] = useState(
    String(current?.timeoutMs ?? 60_000),
  );
  const [clearApiKey, setClearApiKey] = useState(false);
  const [replacingKey, setReplacingKey] = useState(
    !(current?.hasApiKey ?? false),
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<SearchTestResult | null>(null);

  const endpointPreview = previewEndpoint(baseUrl);
  const busy = saving || testing;

  const parseForm = (): {
    settings: SearchSettingsInput;
    test: SearchTestInput;
  } | null => {
    const base = baseUrl.trim();
    if (base !== "") {
      if (!/^https?:\/\/\S+$/i.test(base)) {
        setFormError("Base URL 必须以 http:// 或 https:// 开头。");
        return null;
      }
      try {
        const parsed = new URL(base);
        if (parsed.username !== "" || parsed.password !== "") {
          setFormError("Base URL 不能包含用户名或密码，请使用 API Key 字段。");
          return null;
        }
        if (parsed.search !== "") {
          setFormError("Base URL 不能包含查询参数，请只填写服务基础地址。");
          return null;
        }
      } catch {
        setFormError("Base URL 不是合法地址。");
        return null;
      }
    }

    const timeout = Number(timeoutMs);
    if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 600_000) {
      setFormError("超时必须是 1000 到 600000 毫秒之间的整数。");
      return null;
    }

    const key = apiKey.trim();
    const settings: SearchSettingsInput = {
      baseUrl: base,
      timeoutMs: timeout,
      ...(key !== "" ? { apiKey: key } : {}),
      ...(clearApiKey ? { clearApiKey: true } : {}),
    };
    const test: SearchTestInput = {
      baseUrl: base,
      timeoutMs: timeout,
      ...(key !== "" ? { apiKey: key } : {}),
      ...(clearApiKey ? { clearApiKey: true } : {}),
    };

    setFormError(null);
    return { settings, test };
  };

  const runTest = async (): Promise<void> => {
    const parsed = parseForm();
    if (!parsed) return;
    if (parsed.test.baseUrl === "") {
      setFormError("请先填写 Base URL 再测试。");
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testSearch(parsed.test);
      setTestResult(result);
    } catch (error) {
      setFormError(asApiError(error).message);
    } finally {
      setTesting(false);
    }
  };

  const save = async (): Promise<void> => {
    const parsed = parseForm();
    if (!parsed) return;
    setSaving(true);
    const ok = await saveSearchSettings(parsed.settings);
    setSaving(false);
    if (ok) onClose();
  };

  const notes =
    formError !== null || testResult !== null ? (
      <>
        {formError !== null ? (
          <p className="flex items-start gap-1.5 text-[11px] leading-4 text-danger">
            <XCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{formError}</span>
          </p>
        ) : null}
        {testResult !== null ? (
          <p
            className={cn(
              "flex items-start gap-1.5 text-[11px] leading-4",
              testResult.ok ? "text-success" : "text-danger",
            )}
          >
            {testResult.ok ? (
              <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            )}
            <span className="break-words">
              {testResult.message} · {testResult.latencyMs} ms
            </span>
          </p>
        ) : null}
      </>
    ) : null;

  return (
    <div className="space-y-3">
      {showStatus ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[10px] text-muted-foreground">
          <Search className="h-3.5 w-3.5 shrink-0 text-link" />
          <span>
            当前状态：
            <span
              className={cn(
                current?.configured ? "text-success" : "text-warning",
              )}
            >
              {current?.configured ? "已配置" : "未配置"}
            </span>
            {current?.configured ? " · web_search 可用" : " · web_search 隐藏"}
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 font-mono">
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                current?.hasApiKey ? "bg-success" : "bg-muted-foreground/30",
              )}
              aria-hidden="true"
            />
            {current?.hasApiKey ? current.apiKeyHint : "无 Key"}
          </span>
        </div>
      ) : null}

      <Field
        label="Base URL"
        hint="DeepSeek Search 兼容，自动拼接 /v1/tools/search"
      >
        <input
          value={baseUrl}
          onChange={(event) => {
            setBaseUrl(event.target.value);
            setFormError(null);
            setTestResult(null);
          }}
          placeholder={DEEPSEEK_SEARCH_BASE_URL}
          spellCheck={false}
          disabled={busy}
          className={cn(INPUT_CLASS, "font-mono")}
        />
      </Field>
      <div className="-mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBaseUrl(DEEPSEEK_SEARCH_BASE_URL);
            setFormError(null);
            setTestResult(null);
          }}
          className="inline-flex items-center gap-1 text-[10px] text-link hover:underline disabled:opacity-50"
        >
          <Globe className="h-3 w-3" />
          填入 DeepSeek 默认地址
        </button>
        <span className="max-w-[70%] truncate font-mono text-[11px] text-muted-foreground/60">
          {endpointPreview === "" ? "预览：—" : `预览：${endpointPreview}`}
        </span>
      </div>

      <ApiKeyField
        hasSavedKey={current?.hasApiKey ?? false}
        savedHint={current?.apiKeyHint ?? null}
        value={apiKey}
        onChange={(value) => {
          setApiKey(value);
          setFormError(null);
          setTestResult(null);
        }}
        clearKey={clearApiKey}
        onClearKey={(clear) => {
          setClearApiKey(clear);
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
          if (replacing) setClearApiKey(false);
        }}
        disabled={busy}
        emptyHint="DeepSeek Search 需要 Key；本地兼容网关可留空。"
        emptyPlaceholder="sk-..."
      />

      <Field label="请求超时（ms）" hint="单次 web_search 的等待上限">
        <input
          value={timeoutMs}
          onChange={(event) => setTimeoutMs(event.target.value)}
          inputMode="numeric"
          disabled={busy}
          className={cn(INPUT_CLASS, "font-mono")}
        />
      </Field>

      <p className="text-[10px] leading-5 text-muted-foreground/70">
        搜索服务需兼容 DeepSeek Search 的{" "}
        <code className="rounded bg-muted/60 px-1 font-mono text-[11px]">
          POST /v1/tools/search
        </code>{" "}
        请求与响应格式。Base URL 留空并保存会清除配置，web_search
        将不会再出现在 Code 工具列表中。Key 单独保存在本机{" "}
        <code className="rounded bg-muted/60 px-1 font-mono text-[11px]">
          data/search.json
        </code>
        ，不会传给执行 shell 的进程。
      </p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/60 pt-3">
        <div className="min-w-0 flex-1 basis-[180px] space-y-1">{notes}</div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || baseUrl.trim() === ""}
            onClick={() => void runTest()}
          >
            {testing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            测试搜索
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存配置"}
          </Button>
        </div>
      </div>
    </div>
  );
}
