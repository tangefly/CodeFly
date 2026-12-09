import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";

const MENU_WIDTH = 320;

/**
 * Compact model seat for the composer toolbar: the current model name opens
 * an upward menu listing saved configurations (click to switch) plus a link
 * to the full model settings. Mirrors the model chip used by deepseek-harness.
 */
export function ModelSelect() {
  const settings = useAppStore((state) => state.llmSettings);
  const activateProfile = useAppStore((state) => state.activateLlmProfile);

  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const configured = Boolean(settings?.configured);
  const profiles = settings?.profiles ?? [];
  const activeProfile = profiles.find((profile) => profile.active) ?? null;
  const label = configured ? (settings?.model ?? "未配置模型") : "未配置模型";

  // Anchor the menu above the whole composer card, not just the trigger, so
  // it never covers the draft. The card is the composer's <form>.
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const card = trigger.closest("form") ?? trigger;
    const triggerRect = trigger.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const left = Math.min(
      Math.max(12, triggerRect.left),
      Math.max(12, window.innerWidth - MENU_WIDTH - 12),
    );
    setPosition({
      left,
      bottom: Math.max(12, window.innerHeight - cardRect.top + 8),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeOnResize = (): void => setOpen(false);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnResize);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [open]);

  const choose = (profileId: string, active: boolean): void => {
    setOpen(false);
    if (!active) void activateProfile(profileId);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={configured ? `模型：${label}` : "未配置模型"}
        title={
          configured
            ? `${label} · 点击切换模型`
            : "未配置模型 · 请在设置中添加"
        }
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-7 max-w-[220px] min-w-0 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium transition-colors",
          "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
          open && "bg-muted/50 text-foreground",
        )}
      >
        <Sparkles
          className={cn(
            "h-3 w-3 shrink-0",
            configured ? "text-primary" : "text-warning",
          )}
        />
        <span className="truncate">{label}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="模型"
              style={{
                left: position.left,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="cf-fade-up fixed z-50 max-w-[calc(100vw-24px)] rounded-xl border border-border bg-card p-1.5 shadow-2xl"
            >
              <p className="px-2 pb-1 pt-1.5 text-[9px] font-medium uppercase tracking-[0.14em] text-muted-foreground/60">
                模型
              </p>

              {profiles.length === 0 ? (
                <p className="px-2 py-1.5 text-[10px] leading-4 text-muted-foreground/70">
                  {configured
                    ? "当前配置尚未保存为档案。"
                    : "尚未配置模型。请在「设置 → 模型」中添加。"}
                </p>
              ) : (
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {profiles.map((profile) => (
                    <button
                      key={profile.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={profile.active}
                      title={`${profile.model} · ${profile.baseUrl}`}
                      onClick={() => choose(profile.id, profile.active)}
                      className={cn(
                        "flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                        profile.active
                          ? "bg-primary/10"
                          : "hover:bg-muted/50",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                          profile.active
                            ? "border-primary/30 bg-primary/10 text-primary"
                            : "border-border bg-muted/40 text-muted-foreground",
                        )}
                      >
                        <Sparkles className="h-3 w-3" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-foreground">
                          {profile.model}
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-center gap-1">
                          <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-px font-mono text-[8px] text-muted-foreground/70">
                            {profile.providerId}
                          </span>
                          <span className="truncate font-mono text-[9px] text-muted-foreground/60">
                            {profile.baseUrl}
                          </span>
                        </span>
                      </span>
                      {profile.active ? (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      ) : null}
                    </button>
                  ))}
                </div>
              )}

              {configured && !activeProfile ? (
                <p className="px-2 py-1 font-mono text-[9px] text-muted-foreground/60">
                  当前使用 {settings?.baseUrl}
                </p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
