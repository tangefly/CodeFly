import { useEffect, useState, type ReactNode } from "react";
import {
  Bot,
  ChevronDown,
  Eye,
  Globe,
  Monitor,
  Moon,
  Pencil,
  ShieldCheck,
  ShieldOff,
  Sun,
} from "lucide-react";
import type { SandboxMode } from "@codefly/protocol";
import { useThemeStore } from "../lib/theme.js";
import { useAppStore } from "../lib/store.js";
import { MODE_LABEL, cn } from "../lib/utils.js";
import { AgentSettingsForm } from "./AgentSettingsForm.js";
import { SearchSettingsForm } from "./SearchSettingsForm.js";
import { Button } from "./ui.js";

const OPTIONS: Array<{
  mode: SandboxMode;
  icon: typeof Eye;
  description: string;
}> = [
  {
    mode: "read-only",
    icon: Eye,
    description: "新会话不能写文件，只读浏览与搜索。",
  },
  {
    mode: "workspace-write",
    icon: Pencil,
    description: "新会话只能写工作区与 /tmp；推荐默认值。",
  },
  {
    mode: "danger-full-access",
    icon: ShieldOff,
    description: "新会话无沙箱、无审批；需要风险确认。",
  },
];

/** A titled settings group drawn as a card, matching the dsh settings shell. */
function Group({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3 px-0.5">
        <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
        {meta}
      </div>
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-muted/40">
        {children}
      </div>
    </section>
  );
}

export function GeneralSettingsPanel() {
  const settings = useAppStore((state) => state.settings);
  const sandbox = useAppStore((state) => state.sandbox);
  const searchSettings = useAppStore((state) => state.searchSettings);
  const agentSettings = useAppStore((state) => state.agentSettings);
  const saveDefaultPreset = useAppStore((state) => state.saveDefaultPreset);
  const themeChoice = useThemeStore((state) => state.choice);
  const setTheme = useThemeStore((state) => state.setTheme);

  const [preset, setPreset] = useState<SandboxMode>("workspace-write");
  const [pending, setPending] = useState(false);
  const [dangerAcknowledged, setDangerAcknowledged] = useState(false);
  // Both editors unfold in place, like the model provider cards.
  const [searchEditing, setSearchEditing] = useState(false);
  const [agentEditing, setAgentEditing] = useState(false);

  useEffect(() => {
    setPreset(settings?.defaultPreset ?? "workspace-write");
    setDangerAcknowledged(false);
  }, [settings?.defaultPreset]);

  const needsDangerConfirmation =
    preset === "danger-full-access" &&
    settings?.defaultPreset !== "danger-full-access";

  const save = async (): Promise<void> => {
    setPending(true);
    await saveDefaultPreset(preset);
    setPending(false);
    setDangerAcknowledged(false);
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="space-y-1 pb-7 pt-1">
        <h2 className="text-lg font-medium text-foreground">通用设置</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          外观、新会话默认权限与沙箱状态；会话创建后权限仍可单独切换。
        </p>
      </header>

      <div className="space-y-7">
        <Group
          title="外观"
          meta={
            <span className="font-mono text-[10px] text-muted-foreground/60">
              仅当前浏览器
            </span>
          }
        >
          <div className="grid grid-cols-1 gap-2 p-3 min-[480px]:grid-cols-3">
            {(
              [
                { value: "light", icon: Sun, label: "浅色", hint: "纯白背景" },
                { value: "dark", icon: Moon, label: "深色", hint: "纯黑背景" },
                { value: "system", icon: Monitor, label: "跟随系统", hint: "跟随系统外观" },
              ] as const
            ).map((option) => {
              const Icon = option.icon;
              const active = themeChoice === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setTheme(option.value)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
                    active
                      ? "border-primary/35 bg-primary/10"
                      : "border-border bg-background/60 hover:bg-muted/50",
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      active ? "text-primary" : "text-muted-foreground",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-foreground">
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                      {option.hint}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "h-3 w-3 shrink-0 rounded-full border",
                      active ? "border-primary bg-primary" : "border-border",
                    )}
                  />
                </button>
              );
            })}
          </div>
        </Group>

        <Group
          title="联网搜索"
          meta={
            <span
              className={cn(
                "rounded-full border px-1.5 py-px text-[9px]",
                searchSettings?.configured
                  ? "border-primary/30 bg-primary/10 text-primary"
                  : "border-warning/30 bg-warning/10 text-warning",
              )}
            >
              {searchSettings?.configured ? "已配置" : "未配置"}
            </span>
          }
        >
          {searchEditing ? (
            <div className="p-4">
              <SearchSettingsForm onClose={() => setSearchEditing(false)} />
            </div>
          ) : (
            <div className="flex items-start gap-2.5 px-4 py-3">
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                {searchSettings?.configured ? (
                  <>
                    <p className="truncate text-xs font-medium text-foreground">
                      {searchSettings.endpoint}
                    </p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      独立搜索 Key：{searchSettings.hasApiKey ? "已保存" : "未设置"}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] leading-5 text-muted-foreground">
                    Code 的 web_search 需要单独配置搜索 API；与聊天模型互不复用。
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                aria-expanded={false}
                onClick={() => {
                  setSearchEditing(true);
                  setAgentEditing(false);
                }}
              >
                配置
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </Group>

        <Group title="Code 模式">
          {agentEditing ? (
            <div className="p-4">
              <AgentSettingsForm onClose={() => setAgentEditing(false)} />
            </div>
          ) : (
            <div className="flex items-start gap-2.5 px-4 py-3">
              <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] leading-5 text-muted-foreground">
                  tool-calling 循环：模型可调用命令与文件工具，不限制步数，直到模型自己停止；已启用{" "}
                  {agentSettings?.enabledTools.length ?? 0} 个工具。
                </p>
                <p className="mt-0.5 text-[9px] text-muted-foreground/60">
                  工具在会话权限下执行；提权需一次性审批。
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                aria-expanded={false}
                onClick={() => {
                  setAgentEditing(true);
                  setSearchEditing(false);
                }}
              >
                配置
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </Group>

        <Group title="新会话默认权限">
          <div className="divide-y divide-border/60">
            {OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = preset === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  onClick={() => setPreset(option.mode)}
                  className={cn(
                    "flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors",
                    active ? "bg-primary/10" : "hover:bg-muted/40",
                  )}
                >
                  <Icon
                    className={cn(
                      "mt-0.5 h-4 w-4 shrink-0",
                      option.mode === "danger-full-access"
                        ? "text-danger/80"
                        : active
                          ? "text-primary"
                          : "text-muted-foreground",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-foreground">
                      {MODE_LABEL[option.mode]}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                      {option.description}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "mt-1 h-3 w-3 shrink-0 rounded-full border",
                      active ? "border-primary bg-primary" : "border-border",
                    )}
                  />
                </button>
              );
            })}
          </div>
          {needsDangerConfirmation ? (
            <label className="flex cursor-pointer items-start gap-2 border-t border-danger/25 bg-danger/5 px-4 py-2.5 text-[10px] leading-4 text-muted-foreground">
              <input
                type="checkbox"
                checked={dangerAcknowledged}
                onChange={(event) => setDangerAcknowledged(event.target.checked)}
                className="mt-0.5 h-3 w-3 accent-[var(--danger)]"
              />
              <span>
                我了解：新会话默认使用「完全权限」，命令将无沙箱、无审批地读写工作区外文件并访问网络。
              </span>
            </label>
          ) : null}
          <div className="flex items-center gap-2 border-t border-border/60 px-4 py-2.5">
            <span className="min-w-0 flex-1 text-[10px] leading-4 text-muted-foreground/65">
              新会话的默认权限；已有会话不受影响。
            </span>
            <Button
              variant="primary"
              size="sm"
              disabled={
                pending ||
                preset === settings?.defaultPreset ||
                (needsDangerConfirmation && !dangerAcknowledged)
              }
              onClick={() => void save()}
            >
              {pending ? "保存中…" : "保存默认权限"}
            </Button>
          </div>
        </Group>

        <Group title="沙箱">
          <div className="px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <ShieldCheck
                className={cn(
                  "h-4 w-4",
                  sandbox?.available ? "text-primary" : "text-danger",
                )}
              />
              <span className="font-medium text-foreground">
                {sandbox?.available
                  ? `${sandbox.runner} · ${sandbox.probe}`
                  : "沙箱不可用"}
              </span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">
                {sandbox?.platform ?? "unknown"}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
              {sandbox?.details ??
                "非完全权限模式要求至少一个可用的沙箱 runner，否则拒绝执行。"}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[10px] leading-4 text-muted-foreground/70">
              <li>读取与网络默认不隔离：命令可以读本机文件并联网。</li>
              <li>沙箱不可用时 fail-closed，不会降级为无沙箱执行。</li>
              <li>文件工具额外拒绝写入 .git/、.claude/ 等受保护路径。</li>
              <li>审批一次性有效；超时或断连都视为拒绝。</li>
            </ul>
          </div>
        </Group>
      </div>
    </div>
  );
}
