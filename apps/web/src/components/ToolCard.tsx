import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  Folder,
  Globe,
  Image as ImageIcon,
  ListTodo,
  Loader2,
  MessageCircleQuestion,
  Search,
  SquareTerminal,
  Terminal,
  Wrench,
} from "lucide-react";
import { useAppStore, type ToolMessage } from "../lib/store.js";
import {
  PAPER_TOOL_LABEL,
  SCHEDULE_TOOL_LABEL,
  isPaperTool,
  isScheduleTool,
} from "../lib/tool-labels.js";
import { cn, formatDuration } from "../lib/utils.js";
import { PaperToolCard } from "./paper/PaperToolCard.js";
import { ProcessRow, ProcessRowAction } from "./ProcessRow.js";
import { ScheduleToolCard } from "./schedule/ScheduleToolCard.js";
import { AgentTaskCard } from "./agent/AgentTaskCard.js";
import { FileTypeIcon } from "./agent/FileTypeIcon.js";

export const TOOL_LABEL: Record<string, string> = {
  ...PAPER_TOOL_LABEL,
  ...SCHEDULE_TOOL_LABEL,
  run_command: "运行命令",
  read_file: "读取文件",
  write_file: "写入文件",
  edit_file: "编辑文件",
  apply_patch: "应用补丁",
  list_files: "列出目录",
  grep: "搜索内容",
  glob: "查找文件",
  web_search: "联网搜索",
  web_fetch: "抓取网页",
  read_image: "查看图片",
  job_output: "作业输出",
  job_list: "作业列表",
  job_kill: "停止作业",
  write_stdin: "写入输入",
  todo_write: "任务清单",
  ask_user_question: "询问用户",
  spawn_agent: "创建子 Agent",
  wait_agent: "等待子 Agent",
  list_agents: "子 Agent 列表",
  agent_output: "子 Agent 输出",
  agent_send: "向子 Agent 发送消息",
  agent_stop: "停止子 Agent",
};

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}

function stringArg(
  args: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function metaString(meta: Record<string, unknown>, key: string): string | undefined {
  const value = meta[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function diffTotals(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) removed += 1;
  }
  return { added, removed };
}

interface ToolFacts {
  args: Record<string, unknown>;
  meta: Record<string, unknown>;
  command?: string;
  path?: string;
  pattern?: string;
  query?: string;
  url?: string;
  jobId?: string;
  diff?: string;
  todos?: Array<{ content: string; status: string }>;
  imageDataUrl?: string;
  totalLines?: number;
  matches?: number;
  resultCount?: number;
  exitCode?: number;
  durationMs?: number;
  denied: boolean;
}

function readFacts(message: ToolMessage): ToolFacts {
  const args = parseArguments(message.arguments);
  const meta = message.meta ?? {};
  const diff = typeof meta.diff === "string" && meta.diff !== "" ? meta.diff : undefined;
  const todos = Array.isArray(meta.todos)
    ? (meta.todos as Array<{ content: string; status: string }>)
    : undefined;
  return {
    args,
    meta,
    command:
      typeof meta.command === "string"
        ? meta.command
        : stringArg(args, "command", "cmd"),
    path: typeof meta.path === "string" ? meta.path : stringArg(args, "path", "file"),
    pattern: stringArg(args, "pattern", "glob"),
    query:
      message.toolName === "web_search"
        ? stringArg(args, "query") ?? metaString(meta, "query")
        : undefined,
    url: message.toolName === "web_fetch" ? stringArg(args, "url") : undefined,
    jobId: typeof meta.jobId === "string" ? meta.jobId : stringArg(args, "job_id"),
    diff,
    todos,
    imageDataUrl:
      message.toolName === "read_image" && typeof meta.imageDataUrl === "string"
        ? meta.imageDataUrl
        : undefined,
    totalLines:
      typeof meta.totalLines === "number" ? meta.totalLines : undefined,
    matches: typeof meta.matches === "number" ? meta.matches : undefined,
    resultCount:
      typeof meta.resultCount === "number" ? meta.resultCount : undefined,
    exitCode: typeof meta.exitCode === "number" ? meta.exitCode : undefined,
    durationMs:
      typeof meta.durationMs === "number" ? meta.durationMs : undefined,
    denied: meta.denied === true,
  };
}

/** The single line shown after the tool name in a collapsed row. */
function summaryText(message: ToolMessage, facts: ToolFacts): string {
  const { args, meta } = facts;
  switch (message.toolName) {
    case "run_command":
      return facts.command?.split("\n")[0] ?? "";
    case "list_files":
      return facts.path ?? ".";
    case "read_file":
    case "write_file":
    case "edit_file":
    case "apply_patch":
    case "read_image":
      return facts.path ?? "";
    case "grep":
    case "glob":
      return facts.pattern
        ? `${facts.pattern}${facts.path ? ` · ${facts.path}` : ""}`
        : facts.path ?? "";
    case "web_search":
      return facts.query
        ? `“${facts.query}”${
            facts.resultCount !== undefined ? ` · ${facts.resultCount} 条` : ""
          }`
        : "";
    case "web_fetch": {
      const status =
        typeof meta.statusCode === "number" ? ` · HTTP ${meta.statusCode}` : "";
      return facts.url ? `${facts.url}${status}` : "";
    }
    case "job_output":
    case "job_list":
    case "job_kill":
    case "write_stdin":
      return facts.jobId ? `job ${facts.jobId}` : "";
    case "todo_write": {
      const items =
        facts.todos ??
        (Array.isArray(args.todos)
          ? (args.todos as Array<{ content: string; status: string }>)
          : []);
      if (items.length === 0) return "";
      const done = items.filter((todo) => todo.status === "completed").length;
      const current = items.find((todo) => todo.status === "in_progress");
      return `${done}/${items.length} 已完成${
        current ? ` · ${current.content}` : ""
      }`;
    }
    case "ask_user_question": {
      const questions = Array.isArray(meta.questions)
        ? (meta.questions as Array<{ question?: string }>)
        : Array.isArray(args.questions)
          ? (args.questions as Array<{ question?: string }>)
          : [];
      return questions[0]?.question ?? "";
    }
    default: {
      if (facts.path) return facts.path;
      if (facts.command) return facts.command;
      const first = Object.values(args).find(
        (value) => typeof value === "string" && value.trim() !== "",
      );
      return typeof first === "string" ? first : "";
    }
  }
}

function toolIcon(message: ToolMessage): ReactNode {
  const kind = message.meta?.kind;
  if (kind === "error") return <AlertTriangle className="h-3.5 w-3.5" />;
  if (kind === "command" || kind === "job") {
    return <SquareTerminal className="h-3.5 w-3.5" />;
  }
  if (kind === "read" || kind === "write" || kind === "edit" || kind === "patch") {
    return <FileText className="h-3.5 w-3.5" />;
  }
  if (kind === "list" || kind === "glob") return <Folder className="h-3.5 w-3.5" />;
  if (kind === "grep") return <Search className="h-3.5 w-3.5" />;
  if (kind === "search" || kind === "fetch") return <Globe className="h-3.5 w-3.5" />;
  if (kind === "image") return <ImageIcon className="h-3.5 w-3.5" />;
  if (kind === "todo") return <ListTodo className="h-3.5 w-3.5" />;
  if (kind === "question") return <MessageCircleQuestion className="h-3.5 w-3.5" />;

  switch (message.toolName) {
    case "run_command":
    case "job_output":
    case "job_list":
    case "job_kill":
    case "write_stdin":
      return <SquareTerminal className="h-3.5 w-3.5" />;
    case "todo_write":
      return <ListTodo className="h-3.5 w-3.5" />;
    case "ask_user_question":
      return <MessageCircleQuestion className="h-3.5 w-3.5" />;
    case "web_search":
    case "web_fetch":
      return <Globe className="h-3.5 w-3.5" />;
    case "read_image":
      return <ImageIcon className="h-3.5 w-3.5" />;
    case "grep":
      return <Search className="h-3.5 w-3.5" />;
    case "list_files":
    case "glob":
      return <Folder className="h-3.5 w-3.5" />;
    case "read_file":
    case "write_file":
    case "edit_file":
    case "apply_patch":
      return <FileText className="h-3.5 w-3.5" />;
    default:
      return <Wrench className="h-3.5 w-3.5" />;
  }
}

export function ToolCard({
  message,
  readOnly = false,
}: {
  message: ToolMessage;
  readOnly?: boolean;
}) {
  return (
    <div className="tool-card-theme min-w-0 max-w-full">
      {message.meta?.kind === "agent" &&
      typeof message.meta.taskId === "string" &&
      message.meta.taskId !== "" ? (
        <AgentTaskCard message={message} readOnly={readOnly} />
      ) : isPaperTool(message.toolName) ? (
        <PaperToolCard message={message} />
      ) : isScheduleTool(message.toolName) ? (
        <ScheduleToolCard message={message} />
      ) : (
        <StandardToolCard message={message} readOnly={readOnly} />
      )}
    </div>
  );
}

function StandardToolCard({
  message,
  readOnly = false,
}: {
  message: ToolMessage;
  readOnly?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const openFileViewer = useAppStore((state) => state.openFileViewer);

  useEffect(() => {
    if (message.status === "error") setOpen(false);
  }, [message.status]);

  const facts = useMemo(() => readFacts(message), [message]);
  const label = TOOL_LABEL[message.toolName] ?? message.toolName;
  const summary = useMemo(() => {
    const text = summaryText(message, facts);
    if (message.status === "error" && !text) return firstLine(message.content);
    return text;
  }, [message, facts]);

  const totals = useMemo(
    () => (facts.diff ? diffTotals(facts.diff) : null),
    [facts.diff],
  );
  const commandOutput = useMemo(() => {
    if (message.toolName !== "run_command") return undefined;
    const stdout = typeof facts.meta.stdout === "string" ? facts.meta.stdout : "";
    const stderr = typeof facts.meta.stderr === "string" ? facts.meta.stderr : "";
    if (stdout !== "" || stderr !== "") {
      return { stdout, stderr, fallback: false as const };
    }
    return {
      stdout: "",
      stderr: "",
      fallback: message.content.trim() !== "",
    };
  }, [message.toolName, message.content, facts.meta.stdout, facts.meta.stderr]);

  // A failed non-command call reads better as its first result line
  // ("permission denied", "file not found") than as its argument.
  const summaryForRow =
    message.status === "error" && message.toolName !== "run_command"
      ? firstLine(message.content) || summary
      : summary;

  const expandable =
    alreadyHasBody(message, facts) || message.content.trim() !== "";

  const copyText = (): void => {
    const text =
      message.toolName === "run_command"
        ? [facts.meta.stdout, facts.meta.stderr].filter(Boolean).join("\n") ||
          message.content
        : message.content;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const viewerPath = facts.path;
  const viewerType = message.toolName === "list_files" ? "directory" : "file";
  const canOpenInViewer =
    viewerPath !== undefined &&
    (message.toolName === "read_file" ||
      message.toolName === "write_file" ||
      message.toolName === "edit_file" ||
      message.toolName === "apply_patch" ||
      message.toolName === "list_files" ||
      message.toolName === "read_image");
  const viewerAction = !readOnly && canOpenInViewer ? (
    <ProcessRowAction
      label="在右侧查看"
      onClick={() => {
        if (viewerPath !== undefined) {
          openFileViewer({ path: viewerPath, type: viewerType });
        }
      }}
    >
      {message.toolName === "list_files" ? (
        <Folder className="h-3 w-3" />
      ) : (
        <FileTypeIcon path={viewerPath ?? ""} className="h-3 w-3" />
      )}
    </ProcessRowAction>
  ) : undefined;
  const copyAction =
    message.content.trim() !== "" ||
    facts.meta.stdout !== undefined ||
    facts.meta.stderr !== undefined ? (
      <ProcessRowAction
        label={copied ? "已复制" : "复制工具输出"}
        active={copied}
        onClick={copyText}
      >
        {copied ? (
          <Check className="h-3 w-3 text-primary" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </ProcessRowAction>
    ) : undefined;

  const suffix = (
    <>
      {typeof facts.matches === "number" ? (
        <span>{facts.matches} 处</span>
      ) : null}
      {facts.totalLines !== undefined ? <span>{facts.totalLines} 行</span> : null}
      {totals !== null ? (
        <span className="font-mono">
          <span className="text-primary/75">+{totals.added}</span>{" "}
          <span className="text-danger/75">-{totals.removed}</span>
        </span>
      ) : null}
      {facts.exitCode !== undefined &&
      (facts.exitCode !== 0 || message.status === "error") ? (
        <span className={facts.exitCode === 0 ? undefined : "text-danger/80"}>
          exit {facts.exitCode}
        </span>
      ) : null}
      {message.status === "cancelled" ? <span>已取消</span> : null}
      {message.status === "error" && facts.exitCode === undefined ? (
        <AlertTriangle className="h-3 w-3 text-danger/80" />
      ) : null}
      {facts.durationMs !== undefined && message.status !== "running" ? (
        <span>{formatDuration(facts.durationMs)}</span>
      ) : null}
      {facts.meta.running === true ? (
        <span className="inline-flex items-center gap-1 text-info/80">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          运行中
        </span>
      ) : null}
    </>
  );

  return (
    <ProcessRow
      icon={
        <span
          className={cn(
            message.status === "running" && "text-primary/80",
            message.status === "error" && "text-danger/80",
          )}
        >
          {toolIcon(message)}
        </span>
      }
      title={label}
      summary={summaryForRow}
      suffix={suffix}
      status={message.status === "complete" ? undefined : message.status}
      open={open}
      expandable={expandable}
      onToggle={() => setOpen((value) => !value)}
      action={
        viewerAction || copyAction ? (
          <>
            {viewerAction}
            {copyAction}
          </>
        ) : undefined
      }
    >
      <ToolBody
        message={message}
        facts={facts}
        totals={totals}
        commandOutput={commandOutput}
      />
    </ProcessRow>
  );
}

function alreadyHasBody(message: ToolMessage, facts: ToolFacts): boolean {
  return (
    message.toolName === "run_command" ||
    facts.diff !== undefined ||
    facts.todos !== undefined ||
    facts.imageDataUrl !== undefined ||
    facts.jobId !== undefined
  );
}

function ToolBody({
  message,
  facts,
  totals,
  commandOutput,
}: {
  message: ToolMessage;
  facts: ToolFacts;
  totals: { added: number; removed: number } | null;
  commandOutput:
    | { stdout: string; stderr: string; fallback: boolean }
    | undefined;
}) {
  if (facts.diff) {
    return (
      <>
        <DiffView diff={facts.diff} totals={totals} />
        {message.status === "error" && message.content.trim() !== "" ? (
          <pre className="mt-1 max-h-40 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg border border-danger/20 bg-danger/5 px-2.5 py-2 font-mono cf-tool-output leading-5 text-danger/90">
            {message.content}
          </pre>
        ) : null}
      </>
    );
  }
  if (facts.todos) {
    return <TodoChecklist todos={facts.todos} />;
  }
  if (facts.imageDataUrl) {
    return (
      <div className="space-y-1.5 py-1">
        <img
          src={facts.imageDataUrl}
          alt={facts.path ?? "image"}
          className="max-h-72 w-auto max-w-full rounded-md border border-border/60 object-contain"
        />
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground/60">
          {typeof facts.meta.width === "number" &&
          typeof facts.meta.height === "number" ? (
            <span>
              {facts.meta.width}×{facts.meta.height}
            </span>
          ) : null}
          {typeof facts.meta.mime === "string" ? (
            <span>{facts.meta.mime}</span>
          ) : null}
          {typeof facts.meta.bytes === "number" ? (
            <span>{Math.round(facts.meta.bytes / 1024)} KB</span>
          ) : null}
        </div>
      </div>
    );
  }
  if (commandOutput) {
    return (
      <CommandOutput
        command={facts.command ?? ""}
        message={message}
        facts={facts}
        output={commandOutput}
      />
    );
  }
  if (facts.jobId) {
    return (
      <>
        <div className="flex items-center gap-2 py-1 font-mono text-[10px] text-muted-foreground/80">
          <SquareTerminal className="h-3 w-3 text-info/80" />
          <span>job {facts.jobId}</span>
          {facts.meta.running === true ? (
            <span className="text-info">运行中</span>
          ) : (
            <span>已结束</span>
          )}
        </div>
        {message.content.trim() !== "" ? (
          <pre className="max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg border border-border/60 bg-panel/70 px-2.5 py-2 font-mono cf-tool-output leading-5 text-foreground/85">
            {message.content}
          </pre>
        ) : null}
      </>
    );
  }
  if (message.content.trim() !== "") {
    return (
      <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border/60 bg-panel/70">
        <pre
          className={cn(
            "max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-2.5 py-2 font-mono cf-tool-output leading-5",
            message.status === "error" || facts.denied
              ? "text-danger/90"
              : "text-foreground/85",
          )}
        >
          {message.content}
        </pre>
      </div>
    );
  }
  return null;
}

function CommandOutput({
  command,
  message,
  facts,
  output,
}: {
  command: string;
  message: ToolMessage;
  facts: ToolFacts;
  output: { stdout: string; stderr: string; fallback: boolean };
}) {
  const fallback = output.fallback ? message.content : "";
  const stdout = output.stdout;
  const stderr = output.stderr;
  const empty = stdout === "" && stderr === "" && fallback === "";
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border/60 bg-panel/70">
      <div className="flex items-center gap-2 border-b border-border/50 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground/80">
        <Terminal className="h-3 w-3 shrink-0 text-muted-foreground/60" />
        <code className="min-w-0 flex-1 truncate" title={command}>
          <span className="mr-1 text-primary/60">$</span>
          {command}
        </code>
        {facts.exitCode !== undefined ? (
          <span
            className={
              facts.exitCode === 0 ? "text-muted-foreground/60" : "text-danger/80"
            }
          >
            exit {facts.exitCode}
          </span>
        ) : null}
      </div>
      {empty ? (
        <p className="px-2.5 py-2 font-mono cf-tool-output text-muted-foreground/50">
          （无输出）
        </p>
      ) : (
        <>
          {stdout !== "" || fallback !== "" ? (
            <pre
              className={cn(
                "max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-2.5 py-2 font-mono cf-tool-output leading-5",
                fallback !== "" &&
                  (message.status === "error" || facts.denied)
                  ? "text-danger/90"
                  : "text-foreground/85",
              )}
            >
              {stdout || fallback}
            </pre>
          ) : null}
          {stderr !== "" ? (
            <pre
              className={cn(
                "max-h-40 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-2.5 py-2 font-mono cf-tool-output leading-5 text-danger/90",
                (stdout !== "" || fallback !== "") && "border-t border-danger/15",
              )}
            >
              {stderr}
            </pre>
          ) : null}
        </>
      )}
    </div>
  );
}

function TodoChecklist({
  todos,
}: {
  todos: Array<{ content: string; status: string }>;
}) {
  return (
    <ul className="space-y-0.5 py-1">
      {todos.map((todo, index) => (
        <li
          key={`${index}-${todo.content}`}
          className={cn(
            "flex items-start gap-2 text-[12px] leading-5",
            todo.status === "completed" && "text-muted-foreground/55",
          )}
        >
          <span
            className={cn(
              "mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[10px]",
              todo.status === "completed"
                ? "border-primary/40 bg-primary/15 text-primary"
                : todo.status === "in_progress"
                  ? "border-info/50 bg-info/10 text-info"
                  : "border-border text-transparent",
            )}
          >
            {todo.status === "completed" ? (
              <Check className="h-2.5 w-2.5" />
            ) : todo.status === "in_progress" ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              "·"
            )}
          </span>
          <span
            className={cn(
              "min-w-0 flex-1",
              todo.status === "completed" && "line-through",
            )}
          >
            {todo.content}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DiffView({
  diff,
  totals,
}: {
  diff: string;
  totals: { added: number; removed: number } | null;
}) {
  const lines = diff.split("\n");
  return (
    <div className="my-1 min-w-0 max-w-full overflow-hidden rounded-lg border border-border/60 bg-panel/70">
      {totals !== null ? (
        <div className="flex items-center gap-2 border-b border-border/50 px-2.5 py-1 font-mono text-[10px] text-muted-foreground/60">
          <span className="text-primary/80">+{totals.added}</span>
          <span className="text-danger/80">-{totals.removed}</span>
        </div>
      ) : null}
      <div className="max-h-72 overflow-auto py-1.5 font-mono cf-tool-output leading-5">
        {lines.map((line, index) => {
          const className =
            line.startsWith("+++") || line.startsWith("---")
              ? "text-muted-foreground/60"
              : line.startsWith("@@")
                ? "text-info/90"
                : line.startsWith("+")
                  ? "text-primary/90"
                  : line.startsWith("-")
                    ? "text-danger/90"
                    : "text-foreground/70";
          return (
            <div
              key={index}
              className={cn(
                "whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-2.5",
                className,
              )}
            >
              {line || " "}
            </div>
          );
        })}
      </div>
    </div>
  );
}
