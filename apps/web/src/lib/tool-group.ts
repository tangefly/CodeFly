import type { ToolMessage } from "./store.js";

const LOOKUP_TOOLS = new Set([
  "read_file",
  "list_files",
  "grep",
  "glob",
  "read_image",
  "web_search",
  "web_fetch",
]);
const EDIT_TOOLS = new Set(["write_file", "edit_file", "apply_patch"]);
const DELEGATE_TOOLS = new Set([
  "spawn_agent",
  "wait_agent",
  "list_agents",
  "agent_output",
  "agent_send",
  "agent_stop",
]);
const LOOKUP_KINDS = new Set([
  "read",
  "list",
  "grep",
  "glob",
  "search",
  "fetch",
  "image",
  "arxiv",
  "scholar",
  "paper",
  "library",
]);
const EDIT_KINDS = new Set(["write", "edit", "patch"]);

type ToolCategory =
  | "command"
  | "edit"
  | "lookup"
  | "delegate"
  | "question"
  | "other";

function categoryOf(tool: ToolMessage): ToolCategory {
  const kind = typeof tool.meta?.kind === "string" ? tool.meta.kind : undefined;
  if (tool.toolName === "run_command" || kind === "command") return "command";
  if (EDIT_TOOLS.has(tool.toolName) || (kind !== undefined && EDIT_KINDS.has(kind))) {
    return "edit";
  }
  if (LOOKUP_TOOLS.has(tool.toolName) || (kind !== undefined && LOOKUP_KINDS.has(kind))) {
    return "lookup";
  }
  if (
    DELEGATE_TOOLS.has(tool.toolName) ||
    kind === "agent"
  ) {
    return "delegate";
  }
  if (tool.toolName === "ask_user_question" || kind === "question") {
    return "question";
  }
  return "other";
}

function toolPath(tool: ToolMessage): string | undefined {
  const metaPath = tool.meta?.path;
  if (typeof metaPath === "string" && metaPath.trim() !== "") return metaPath;
  try {
    const parsed: unknown = JSON.parse(tool.arguments);
    if (typeof parsed === "object" && parsed !== null) {
      const args = parsed as { path?: unknown; file?: unknown };
      for (const path of [args.path, args.file]) {
        if (typeof path === "string" && path.trim() !== "") return path;
      }
    }
  } catch {
    // Invalid arguments are already represented by the tool's error state.
  }
  return undefined;
}

export interface ToolGroupStats {
  lookups: number;
  commands: number;
  modifiedFiles: number;
  delegated: number;
  questions: number;
  others: number;
  allCommands: boolean;
  hasEdits: boolean;
}

export function toolGroupStats(
  tools: readonly ToolMessage[],
): ToolGroupStats {
  const modifiedPaths = new Set<string>();
  let modifiedFallback = 0;
  let lookups = 0;
  let commands = 0;
  let delegated = 0;
  let questions = 0;
  let others = 0;
  let hasEdits = false;

  for (const tool of tools) {
    const category = categoryOf(tool);
    if (category === "command") {
      commands += 1;
    } else if (category === "edit") {
      hasEdits = true;
      if (tool.toolName === "apply_patch") {
        const count = tool.meta?.filesChanged;
        modifiedFallback += typeof count === "number" ? count : 1;
      } else {
        const path = toolPath(tool);
        if (path === undefined) modifiedFallback += 1;
        else modifiedPaths.add(path);
      }
    } else if (category === "lookup") {
      lookups += 1;
    } else if (category === "delegate") {
      delegated += 1;
    } else if (category === "question") {
      questions += 1;
    } else {
      others += 1;
    }
  }

  return {
    lookups,
    commands,
    modifiedFiles: modifiedPaths.size + modifiedFallback,
    delegated,
    questions,
    others,
    allCommands: tools.length > 0 && commands === tools.length,
    hasEdits,
  };
}

/** Compact summary shown on a collapsed run of consecutive tools. */
function summarizeStats(stats: ToolGroupStats, count: number): string {
  if (count === 0) return "";
  const parts: string[] = [];
  if (stats.lookups > 0) parts.push(`已查阅 ${stats.lookups} 项`);
  if (stats.commands > 0) parts.push(`已执行 ${stats.commands} 命令`);
  if (stats.modifiedFiles > 0) {
    parts.push(`已修改 ${stats.modifiedFiles} 文件`);
  }
  if (stats.delegated > 0) parts.push(`已委派 ${stats.delegated} 项`);
  if (stats.questions > 0) parts.push(`已询问 ${stats.questions} 次`);
  if (stats.others > 0) parts.push(`其他 ${stats.others} 项`);
  return parts.length > 0 ? parts.join("，") : `已执行 ${count} 个工具`;
}

export function summarizeToolGroup(tools: readonly ToolMessage[]): string {
  return summarizeStats(toolGroupStats(tools), tools.length);
}

export type ToolGroupIconKind = "command" | "edit" | "general";

function iconKindFromStats(stats: ToolGroupStats): ToolGroupIconKind {
  if (stats.hasEdits) return "edit";
  if (stats.allCommands) return "command";
  return "general";
}

export function toolGroupIconKind(
  tools: readonly ToolMessage[],
): ToolGroupIconKind {
  return iconKindFromStats(toolGroupStats(tools));
}

export interface ToolGroupModel {
  stats: ToolGroupStats;
  summary: string;
  iconKind: ToolGroupIconKind;
}

/** One-pass model for the collapsed group row (stats were computed 3x before). */
export function toolGroupModel(tools: readonly ToolMessage[]): ToolGroupModel {
  const stats = toolGroupStats(tools);
  return {
    stats,
    summary: summarizeStats(stats, tools.length),
    iconKind: iconKindFromStats(stats),
  };
}
