import { useState } from "react";
import { Bot, Loader2, ShieldCheck } from "lucide-react";
import type { AgentToolName } from "@codefly/protocol";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import {
  SETTINGS_INPUT_CLASS as INPUT_CLASS,
  SettingsField as Field,
  SettingsFold,
} from "./settings-ui.js";
import { Button } from "./ui.js";

const TOOL_INFO: Array<{
  name: AgentToolName;
  label: string;
  description: string;
}> = [
  {
    name: "run_command",
    label: "运行命令",
    description:
      "bash -c，在 bwrap / Landlock 沙箱内执行；支持后台作业与一次性提权审批。",
  },
  {
    name: "read_file",
    label: "读取文件",
    description: "读取 UTF-8 文本文件；相对路径基于工作区。",
  },
  {
    name: "write_file",
    label: "写入文件",
    description: "创建/覆盖文件，受工作区围栏与受保护路径限制。",
  },
  {
    name: "edit_file",
    label: "编辑文件",
    description: "支持一次多处精确替换；默认要求唯一匹配，全部成功才写入。",
  },
  {
    name: "apply_patch",
    label: "应用补丁",
    description:
      "一次完成多文件新增、修改、删除与移动；全部校验通过才写入，失败会回滚。",
  },
  {
    name: "list_files",
    label: "列出目录",
    description: "浏览工作区或绝对目录，最多 500 项。",
  },
  {
    name: "grep",
    label: "搜索内容",
    description: "按正则递归搜索文件内容，可配合 glob 过滤；只读。",
  },
  {
    name: "glob",
    label: "查找文件",
    description: "按 glob 模式查找文件路径；只读。",
  },
  {
    name: "web_search",
    label: "联网搜索",
    description:
      "通过独立配置的搜索 API（DeepSeek Search）检索实时网页，返回标题、链接与摘要；未配置搜索 API 时不可用。",
  },
  {
    name: "web_fetch",
    label: "抓取网页",
    description:
      "直接抓取一个 http(s) URL 的正文（HTML 转文本），拒绝内网/回环地址；只读。",
  },
  {
    name: "read_image",
    label: "查看图片",
    description:
      "读取 PNG/JPEG/GIF/WebP 并附给模型查看，支持截图与图表；只读。",
  },
  {
    name: "job_output",
    label: "作业输出",
    description: "读取后台命令的输出，可按序列号增量读取并等待新输出。",
  },
  {
    name: "job_list",
    label: "作业列表",
    description: "列出当前会话的后台与前台作业及状态。",
  },
  {
    name: "job_kill",
    label: "停止作业",
    description: "按作业 id 停止一个仍在运行的命令。",
  },
  {
    name: "write_stdin",
    label: "写入输入",
    description: "向后台交互式命令的 stdin 写入内容并读取响应。",
  },
  {
    name: "todo_write",
    label: "任务清单",
    description: "维护多步任务的完整清单，UI 以 checklist 展示。",
  },
  {
    name: "ask_user_question",
    label: "询问用户",
    description:
      "在工具调用中间暂停，向用户提问并等待回答；支持选项、多选与自定义输入。",
  },
  {
    name: "spawn_agent",
    label: "创建子 Agent",
    description:
      "在独立子会话中执行一个自包含任务；默认后台运行，也可等待结果。",
  },
  {
    name: "wait_agent",
    label: "等待子 Agent",
    description: "等待指定子任务结束并获取结构化结果。",
  },
  {
    name: "list_agents",
    label: "子 Agent 列表",
    description: "查看当前会话直接创建的子任务及状态。",
  },
  {
    name: "agent_output",
    label: "子 Agent 输出",
    description: "读取子任务的最新输出或最终结果。",
  },
  {
    name: "agent_send",
    label: "向子 Agent 发送消息",
    description: "向运行中的子任务 steer，或恢复已结束的子会话。",
  },
  {
    name: "agent_stop",
    label: "停止子 Agent",
    description: "停止指定子任务，不取消父会话。",
  },
];

/**
 * The Code mode settings editor. Rendered inline under Code 模式 in the
 * settings page and by the standalone modal; both share this form.
 */
export function AgentSettingsForm({
  onClose,
  showIntro = false,
}: {
  /** Collapse (inline) or close (modal) after saving or cancelling. */
  onClose: () => void;
  /** Show the loop explanation; the inline card's summary already says it. */
  showIntro?: boolean;
}) {
  const settings = useAppStore((state) => state.agentSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const searchSettings = useAppStore((state) => state.searchSettings);
  const saveAgentSettings = useAppStore((state) => state.saveAgentSettings);

  const [commandTimeoutMs, setCommandTimeoutMs] = useState(
    String(settings?.commandTimeoutMs ?? 60_000),
  );
  const [enabledTools, setEnabledTools] = useState<AgentToolName[]>(
    settings?.enabledTools ?? TOOL_INFO.map((tool) => tool.name),
  );
  const [personaPrefix, setPersonaPrefix] = useState(
    settings?.personaPrefix ?? "",
  );
  const [personaSuffix, setPersonaSuffix] = useState(
    settings?.personaSuffix ?? "",
  );
  const [toolsOpen, setToolsOpen] = useState(false);
  const [personaOpen, setPersonaOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleTool = (name: AgentToolName): void => {
    setEnabledTools((current) =>
      current.includes(name)
        ? current.filter((tool) => tool !== name)
        : [...current, name],
    );
    setError(null);
  };

  const save = async (): Promise<void> => {
    const timeout = Number(commandTimeoutMs);
    if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 600_000) {
      setError("命令超时必须是 1000 到 600000 毫秒之间的整数。");
      return;
    }
    setSaving(true);
    const ok = await saveAgentSettings({
      commandTimeoutMs: timeout,
      enabledTools,
      personaPrefix,
      personaSuffix,
    });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="space-y-4">
      {showIntro ? (
        <div className="flex gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[10px] leading-5 text-muted-foreground">
          <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-link" />
          <span>
            Code 会循环「模型 → 工具 → 模型」，直到模型不再调用工具。
            当前模型：
            <span className="text-foreground">
              {llmSettings?.model || "未配置"}
            </span>
          </span>
        </div>
      ) : null}

      <div className="max-w-xs">
        <Field label="命令超时（ms）" hint="每步工具">
          <input
            value={commandTimeoutMs}
            onChange={(event) => {
              setCommandTimeoutMs(event.target.value);
              setError(null);
            }}
            inputMode="numeric"
            disabled={saving}
            className={cn(INPUT_CLASS, "font-mono")}
          />
        </Field>
      </div>

      <SettingsFold
        title="启用的工具"
        open={toolsOpen}
        onToggle={setToolsOpen}
        status={
          <span className="text-[11px] text-muted-foreground/60">
            {enabledTools.length}/{TOOL_INFO.length}
          </span>
        }
      >
        <div className="space-y-1.5">
          {TOOL_INFO.map((tool) => {
            const active = enabledTools.includes(tool.name);
            return (
              <label
                key={tool.name}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors",
                  active
                    ? "border-link/30 bg-link/5"
                    : "border-border bg-background/60 hover:bg-muted/30",
                )}
              >
                <input
                  type="checkbox"
                  checked={active}
                  disabled={saving}
                  onChange={() => toggleTool(tool.name)}
                  className="mt-0.5 h-3 w-3 accent-[var(--link)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-medium text-foreground">
                    {tool.label}
                    <span className="ml-1.5 font-mono text-[11px] font-normal text-muted-foreground/60">
                      {tool.name}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                    {tool.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {enabledTools.length === 0 ? (
          <p className="text-[10px] text-warning">
            未启用任何工具，Code 只能对话。
          </p>
        ) : null}
        {enabledTools.includes("web_search") &&
        !searchSettings?.configured ? (
          <p className="text-[10px] leading-4 text-warning">
            尚未配置搜索 API，web_search 不会出现在模型工具列表中；请先在「联网搜索」中配置。
          </p>
        ) : null}
      </SettingsFold>

      <SettingsFold
        title="高级：自定义 persona（前缀 / 后缀）"
        open={personaOpen}
        onToggle={setPersonaOpen}
      >
        <p className="text-[10px] leading-4 text-muted-foreground">
          前缀拼接在默认系统指导之前，后缀拼接在工具指导之后；都留空则完全使用默认行为。核心工作方式与安全边界始终保留。
        </p>
        <textarea
          value={personaPrefix}
          onChange={(event) => setPersonaPrefix(event.target.value)}
          rows={3}
          disabled={saving}
          placeholder="persona 前缀，例如角色设定…（可留空）"
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[11px] leading-5 text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
        />
        <textarea
          value={personaSuffix}
          onChange={(event) => setPersonaSuffix(event.target.value)}
          rows={3}
          disabled={saving}
          placeholder="persona 后缀，例如额外约束…（可留空）"
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[11px] leading-5 text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
        />
      </SettingsFold>

      <div className="flex gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[10px] leading-5 text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
        <span>
          文件工具不能请求一次性提权；被围栏拒绝时模型会收到错误。命令被沙箱拒绝后，模型可用
          <code className="mx-1 rounded bg-muted/60 px-1 font-mono text-[11px]">
            sandbox_permissions + justification
          </code>
          重试同一条命令，由你在审批弹窗中决定。
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/60 pt-3">
        <div className="min-w-0 flex-1 basis-[180px]">
          {error !== null ? (
            <p className="text-[11px] leading-4 text-danger">{error}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            保存 Code 配置
          </Button>
        </div>
      </div>
    </div>
  );
}
