import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, Database } from "lucide-react";
import {
  type LlmProfilePublic,
  type LlmSettingsPublic,
  type ReasoningEffort,
  type Session,
} from "@codefly/protocol";
import { findPresetForProvider, findProviderByBaseUrl } from "../lib/llm-providers.js";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";

const MENU_WIDTH = 240;

type Pane = "root" | "models" | "effort";

interface ProviderModelGroup {
  key: string;
  name: string;
  profiles: LlmProfilePublic[];
}

function groupProfiles(profiles: LlmProfilePublic[]): ProviderModelGroup[] {
  const groups = new Map<string, ProviderModelGroup>();
  for (const profile of profiles) {
    const key = `${profile.providerId}\n${profile.baseUrl}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        key,
        name:
          findProviderByBaseUrl(profile.baseUrl)?.label ?? profile.providerId,
        profiles: [],
      };
      groups.set(key, group);
    }
    group.profiles.push(profile);
  }
  return [...groups.values()];
}

/** Derives the effective model controls without reading or mutating global state. */
export function resolveModelSelectState(
  settings: LlmSettingsPublic | null,
  session: Session | undefined,
) {
  const profiles = settings?.profiles ?? [];
  const globalProfile = profiles.find((profile) => profile.active) ?? null;
  const sessionProfile =
    session?.llmProfileId == null
      ? null
      : (profiles.find((profile) => profile.id === session.llmProfileId) ?? null);
  const activeProfile = sessionProfile ?? globalProfile;
  const configured = Boolean(activeProfile) || Boolean(settings?.configured);
  const checkedProfileId = session
    ? (sessionProfile?.id ?? null)
    : (globalProfile?.id ?? null);
  const thinking =
    session?.llmThinking ?? activeProfile?.thinking ?? settings?.thinking ?? false;
  const reasoningEffort =
    session?.llmReasoningEffort ??
    activeProfile?.reasoningEffort ??
    settings?.reasoningEffort ??
    "default";
  // Catalog providers always offer the catalog's complete level list, even
  // for profiles saved before the list existed; only custom providers use
  // their own saved levels.
  const presetEfforts =
    activeProfile === null
      ? null
      : (findPresetForProvider(activeProfile.providerId, activeProfile.baseUrl)
          ?.reasoningEfforts ?? null);
  const effortOptions =
    presetEfforts ??
    activeProfile?.reasoningEfforts ??
    settings?.reasoningEfforts ??
    [];
  const label =
    activeProfile?.model ??
    (settings?.configured ? (settings.model ?? "未配置模型") : "未配置模型");
  const effortLabel = configured ? (thinking ? reasoningEffort : "off") : null;

  return {
    profiles,
    activeProfile,
    configured,
    checkedProfileId,
    thinking,
    reasoningEffort,
    effortOptions,
    label,
    effortLabel,
  };
}

/**
 * The composer's model seat, following deepseek-harness's ModelSelect: the
 * trigger shows the model and effort; the menu opens directly above the
 * trigger with a root pair (模型 / 思考强度) that drills into the
 * provider-grouped model list or the effort levels.
 */
export function ModelSelect() {
  const settings = useAppStore((state) => state.llmSettings);
  const currentSession = useAppStore((state) =>
    state.sessions.find((session) => session.id === state.currentSessionId),
  );
  const activateProfile = useAppStore((state) => state.activateLlmProfile);
  const updateSessionLlm = useAppStore((state) => state.updateSessionLlm);
  const setThinking = useAppStore((state) => state.setLlmThinking);

  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<Pane>("root");
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const {
    profiles,
    activeProfile,
    configured,
    checkedProfileId,
    thinking,
    reasoningEffort,
    effortOptions,
    label,
    effortLabel,
  } = resolveModelSelectState(settings, currentSession);
  const groups = useMemo(() => groupProfiles(profiles), [profiles]);

  // Anchor the menu above the trigger itself, right-aligned like dsh's
  // anchored menu, not above the whole composer card.
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    // Center the menu on the trigger while keeping it inside the viewport.
    const left = Math.min(
      Math.max(12, rect.left + rect.width / 2 - MENU_WIDTH / 2),
      Math.max(12, window.innerWidth - MENU_WIDTH - 12),
    );
    setPosition({
      left,
      bottom: Math.max(12, window.innerHeight - rect.top + 8),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
      setPane("root");
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // Escape backs out of a drilled pane first, then closes.
      if (pane !== "root") {
        setPane("root");
        return;
      }
      setOpen(false);
    };
    const closeOnResize = (): void => {
      setOpen(false);
      setPane("root");
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnResize);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [open, pane]);

  const close = (): void => {
    setOpen(false);
    setPane("root");
  };

  const chooseProfile = (profileId: string, checked: boolean): void => {
    close();
    if (checked) return;
    if (currentSession) {
      void updateSessionLlm(currentSession.id, { llmProfileId: profileId });
    } else {
      void activateProfile(profileId);
    }
  };

  const chooseGlobalProfile = (): void => {
    close();
    if (currentSession) {
      void updateSessionLlm(currentSession.id, { llmProfileId: null });
    }
  };

  const chooseEffort = (effort: ReasoningEffort): void => {
    close();
    if (currentSession) {
      void updateSessionLlm(currentSession.id, {
        llmThinking: true,
        llmReasoningEffort: effort,
      });
    } else {
      void setThinking(true, effort);
    }
  };

  const chooseOff = (): void => {
    close();
    if (currentSession) {
      void updateSessionLlm(currentSession.id, { llmThinking: false });
    } else {
      void setThinking(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          configured
            ? `模型：${label}${
                effortLabel !== null ? `，思考强度：${effortLabel}` : ""
              }`
            : "未配置模型"
        }
        title={
          configured
            ? `${label}${effortLabel !== null ? ` · ${effortLabel}` : ""} · 点击切换`
            : "未配置模型 · 请在设置中添加"
        }
        onClick={() => {
          if (open) {
            close();
          } else {
            setPane("root");
            setOpen(true);
          }
        }}
        className={cn(
          "inline-flex h-7 max-w-[360px] min-w-0 items-center gap-1 rounded-lg px-2 text-[13px] font-normal transition-colors",
          "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
          open && "bg-muted/50 text-foreground",
        )}
      >
        <Database
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            configured ? "text-muted-foreground/70" : "text-warning",
          )}
        />
        <span className="truncate">{label}</span>
        {effortLabel !== null ? (
          <span className="shrink-0 text-[13px] text-muted-foreground/70">
            {effortLabel}
          </span>
        ) : null}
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
              aria-label={
                pane === "effort"
                  ? "思考强度"
                  : pane === "models"
                    ? "模型"
                    : "模型与思考强度"
              }
              style={{
                left: position.left,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="cf-fade-up fixed z-50 max-w-[calc(100vw-24px)] rounded-xl border border-border bg-card p-1 shadow-2xl"
            >
              {profiles.length === 0 ? (
                <p className="px-2 py-1.5 text-[10px] leading-4 text-muted-foreground/70">
                  {configured
                    ? "当前配置尚未保存为档案。"
                    : "尚未配置模型。请在「设置 → 模型」中添加。"}
                </p>
              ) : pane === "root" ? (
                <div className="space-y-px">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setPane("models")}
                    className="flex h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left text-[13px] text-foreground transition-colors hover:bg-muted/50"
                  >
                    <span className="shrink-0">模型</span>
                    <span className="ml-auto min-w-0 truncate text-muted-foreground">
                      {label}
                    </span>
                    <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />
                  </button>
                  {configured ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setPane("effort")}
                      className="flex h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left text-[13px] text-foreground transition-colors hover:bg-muted/50"
                    >
                      <span className="shrink-0">思考强度</span>
                      <span className="ml-auto text-muted-foreground">
                        {effortLabel}
                      </span>
                      <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />
                    </button>
                  ) : null}
                  {configured && !activeProfile ? (
                    <p className="px-2 py-1 font-mono text-[10px] text-muted-foreground">
                      当前使用 {settings?.baseUrl}
                    </p>
                  ) : null}
                </div>
              ) : pane === "models" ? (
                <div className="max-h-[min(360px,calc(100dvh-96px))] overflow-y-auto">
                  {currentSession ? (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={checkedProfileId === null}
                      onClick={chooseGlobalProfile}
                      className="flex min-h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left transition-colors hover:bg-muted/50"
                    >
                      <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                        跟随全局默认
                      </span>
                      {checkedProfileId === null ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                      ) : null}
                    </button>
                  ) : null}
                  {groups.map((group) => (
                    <div key={group.key} className="pb-0.5">
                      <p className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
                        {group.name}
                      </p>
                      {group.profiles.map((profile) => (
                        <button
                          key={profile.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={profile.id === checkedProfileId}
                          title={`${profile.model} · ${profile.baseUrl}`}
                          onClick={() =>
                            chooseProfile(profile.id, profile.id === checkedProfileId)
                          }
                          className="flex min-h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left transition-colors hover:bg-muted/50"
                        >
                          <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                            {profile.model}
                          </span>
                          {profile.id === checkedProfileId ? (
                            <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-px">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={thinking === false}
                    onClick={chooseOff}
                    className="flex min-h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left transition-colors hover:bg-muted/50"
                  >
                    <span className="flex-1 truncate text-[13px] text-foreground">
                      off
                    </span>
                    {thinking === false ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                    ) : null}
                  </button>
                  {effortOptions.map((effort) => {
                    const checked = thinking && reasoningEffort === effort;
                    return (
                      <button
                        key={effort}
                        type="button"
                        role="menuitemradio"
                        aria-checked={checked}
                        onClick={() => chooseEffort(effort)}
                        className="flex min-h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-left transition-colors hover:bg-muted/50"
                      >
                        <span className="flex-1 truncate text-[13px] text-foreground">
                          {effort}
                        </span>
                        {checked ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                        ) : null}
                      </button>
                    );
                  })}
                  {configured && effortOptions.length <= 1 ? (
                    <p className="px-2 pb-1 pt-1.5 text-[11px] leading-4 text-muted-foreground">
                      可在「设置 → 模型」中为这个模型添加思考等级。
                    </p>
                  ) : null}
                </div>
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
