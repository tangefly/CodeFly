import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import type { LlmProfilePublic } from "@codefly/protocol";
import { findProviderByBaseUrl } from "../lib/llm-providers.js";
import { cn } from "../lib/utils.js";
import { SettingsField } from "./settings-ui.js";

const MENU_MAX_HEIGHT = 320;

interface DefaultModelSelectProps {
  profiles: LlmProfilePublic[];
  activeProfileId: string | null;
  onActivate: (profileId: string) => void | Promise<unknown>;
  disabled?: boolean;
}

function providerLabel(profile: LlmProfilePublic): string {
  return findProviderByBaseUrl(profile.baseUrl)?.label ?? profile.providerId;
}

/** Settings-only selector for the process-wide default LLM profile. */
export function DefaultModelSelect({
  profiles,
  activeProfileId,
  onActivate,
  disabled = false,
}: DefaultModelSelectProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selectedProfile =
    profiles.find((profile) => profile.id === activeProfileId) ?? null;

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(rect.width, window.innerWidth - 24);
    const left = Math.min(
      Math.max(12, rect.left),
      Math.max(12, window.innerWidth - width - 12),
    );
    const desiredHeight = Math.min(
      MENU_MAX_HEIGHT,
      profiles.length * 48 + 12,
    );
    const openAbove =
      rect.bottom + 6 + desiredHeight > window.innerHeight &&
      rect.top > window.innerHeight - rect.bottom;
    const maxHeight = Math.min(
      MENU_MAX_HEIGHT,
      Math.max(
        120,
        openAbove ? rect.top - 18 : window.innerHeight - rect.bottom - 18,
      ),
    );
    const top = openAbove
      ? Math.max(12, rect.top - 6 - maxHeight)
      : rect.bottom + 6;
    setPosition({ left, top, width, maxHeight });
  }, [open, profiles.length]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // The settings dialog also listens for Escape on the bubble phase.
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const closeOnLayoutChange = (event: Event): void => {
      if (
        event.type === "scroll" &&
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    window.addEventListener("resize", closeOnLayoutChange);
    window.addEventListener("scroll", closeOnLayoutChange, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
      window.removeEventListener("resize", closeOnLayoutChange);
      window.removeEventListener("scroll", closeOnLayoutChange, true);
    };
  }, [open]);

  const choose = async (profile: LlmProfilePublic): Promise<void> => {
    setOpen(false);
    if (pending || profile.id === selectedProfile?.id) return;
    setPending(true);
    try {
      await onActivate(profile.id);
    } finally {
      setPending(false);
    }
  };

  return (
    <SettingsField label="默认模型" wrapper="div">
      <div>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="默认模型"
          title={
            selectedProfile
              ? `${providerLabel(selectedProfile)} / ${selectedProfile.model} · 点击切换`
              : profiles.length === 0
                ? "尚未配置模型"
                : "选择默认模型"
          }
          disabled={disabled || profiles.length === 0 || pending}
          onClick={() => {
            if (profiles.length > 0) setOpen((value) => !value);
          }}
          className={cn(
            "flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-background px-3 text-left text-xs text-foreground transition-colors",
            "hover:border-link/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-link/20",
            "disabled:cursor-not-allowed disabled:opacity-50",
            selectedProfile && "border-link/30 bg-link/[0.04]",
            open && "border-link/45 bg-link/[0.06] ring-2 ring-link/20",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {selectedProfile ? (
              <>
                <span
                  className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-link align-middle"
                  aria-hidden="true"
                />
                <span className="text-foreground">{selectedProfile.model}</span>
                <span className="ml-1.5 text-muted-foreground/65">
                  {providerLabel(selectedProfile)}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {profiles.length === 0 ? "尚未配置模型" : "选择默认模型"}
              </span>
            )}
          </span>
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-link" />
          ) : (
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 transition-transform",
                selectedProfile ? "text-link/70" : "text-muted-foreground/60",
                open && "rotate-180",
              )}
            />
          )}
        </button>

        {open && position
          ? createPortal(
              <div
                ref={menuRef}
                role="listbox"
                aria-label="默认模型"
                style={{
                  left: position.left,
                  top: position.top,
                  width: position.width,
                  maxHeight: position.maxHeight,
                }}
                className="cf-fade-up fixed z-[60] overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-2xl"
              >
                {profiles.map((profile) => {
                  const selected = profile.id === selectedProfile?.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => void choose(profile)}
                      className={cn(
                        "flex min-h-[42px] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                        selected ? "bg-link/10" : "hover:bg-muted/50",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-foreground">
                          {profile.model}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground/70">
                          {providerLabel(profile)}
                        </span>
                      </span>
                      {selected ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-link" />
                      ) : null}
                    </button>
                  );
                })}
              </div>,
              document.body,
            )
          : null}
      </div>
    </SettingsField>
  );
}
