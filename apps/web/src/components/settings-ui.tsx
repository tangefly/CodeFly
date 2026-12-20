import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Trash2,
} from "lucide-react";
import { cn } from "../lib/utils.js";

export const SETTINGS_INPUT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50";

/** A labelled settings field with an optional right-aligned hint and error. */
export function SettingsField({
  label,
  hint,
  error,
  children,
  wrapper = "label",
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  /** Composite editors with multiple controls should use a div wrapper. */
  wrapper?: "label" | "div";
}) {
  const Wrapper = wrapper;
  return (
    <Wrapper className="block min-w-0">
      <span className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {hint ? (
          <span className="text-[10px] text-muted-foreground/55">{hint}</span>
        ) : null}
      </span>
      {children}
      {error ? (
        <span className="mt-1 block text-[11px] leading-4 text-danger">
          {error}
        </span>
      ) : null}
    </Wrapper>
  );
}

/** A titled part of a settings card that folds; the body unmounts while folded. */
export function SettingsFold({
  title,
  open,
  onToggle,
  status,
  actions,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  status?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-border/60 pt-3">
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(!open)}
          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-medium text-foreground hover:bg-muted/60"
        >
          {title}
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
          )}
        </button>
        {status}
        {actions ? (
          <span className="ml-auto flex items-center gap-1">{actions}</span>
        ) : null}
      </div>
      {open ? <div className="mt-3 space-y-2">{children}</div> : null}
    </section>
  );
}

/**
 * API key field: a saved key stays read-only until the user asks to replace
 * or clear it, so a masked value never becomes an editable draft by accident.
 */
export function ApiKeyField({
  hasSavedKey,
  savedHint,
  value,
  onChange,
  clearKey,
  onClearKey,
  replacing,
  onReplacingChange,
  disabled,
  autoFocus,
  emptyHint,
  savedNote = "已保存的密钥不会回显；替换或清除后保存生效。",
  emptyPlaceholder = "sk-...（本地服务可留空）",
}: {
  hasSavedKey: boolean;
  savedHint: string | null;
  value: string;
  onChange: (value: string) => void;
  clearKey: boolean;
  onClearKey: (clear: boolean) => void;
  replacing: boolean;
  onReplacingChange: (replacing: boolean) => void;
  disabled: boolean;
  autoFocus?: boolean;
  emptyHint?: string;
  savedNote?: string;
  emptyPlaceholder?: string;
}) {
  const [reveal, setReveal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasEditing = useRef(!hasSavedKey || replacing);
  const editing = !hasSavedKey || replacing;

  // The replace action replaces its own button with the input, so move the
  // focus to the field the user just asked for.
  useEffect(() => {
    if (editing && !wasEditing.current) inputRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!editing) {
    return (
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-muted-foreground">
          API 密钥
        </span>
        <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-3">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          {clearKey ? (
            <span className="min-w-0 flex-1 truncate text-xs text-danger">
              保存后将清除已保存的密钥
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
              {savedHint ?? "••••••••"}
            </span>
          )}
          <span className="flex shrink-0 items-center gap-0.5">
            {clearKey ? (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                onClick={() => onClearKey(false)}
              >
                撤销
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label="替换 API 密钥"
                  title="替换 API 密钥"
                  disabled={disabled}
                  onClick={() => onReplacingChange(true)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground/65 transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-40"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="清除已保存的 API 密钥"
                  title="清除已保存的 API 密钥"
                  disabled={disabled}
                  onClick={() => onClearKey(true)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground/65 transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </span>
        </div>
        {!clearKey ? (
          <p className="text-[10px] leading-4 text-muted-foreground/60">
            {savedNote}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">
        API 密钥
      </span>
      <div
        className="relative"
        onBlur={(event) => {
          if (
            hasSavedKey &&
            value.trim() === "" &&
            !event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            onReplacingChange(false);
          }
        }}
      >
        <input
          ref={inputRef}
          type={reveal ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          autoFocus={autoFocus}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={
            hasSavedKey
              ? "输入新的 API Key（留空保持不变）"
              : emptyPlaceholder
          }
          className={cn(SETTINGS_INPUT_CLASS, "pr-10 font-mono")}
        />
        <button
          type="button"
          aria-label={reveal ? "隐藏密钥" : "显示密钥"}
          aria-pressed={reveal}
          disabled={disabled}
          onClick={() => setReveal((current) => !current)}
          className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
        >
          {reveal ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      {hasSavedKey ? (
        <p className="text-[10px] leading-4 text-muted-foreground/60">
          留空保持不变；填写后保存生效。
        </p>
      ) : emptyHint ? (
        <p className="text-[10px] leading-4 text-muted-foreground/60">
          {emptyHint}
        </p>
      ) : null}
    </div>
  );
}
