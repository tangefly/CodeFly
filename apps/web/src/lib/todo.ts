import { TODO_STATUSES } from "@codefly/protocol";
import type { TodoItem, TodoStatus } from "@codefly/protocol";
import type { ChatMessage } from "./store.js";

const argumentSnapshotCache = new WeakMap<ChatMessage, TodoItem[] | null>();

function isTodoStatus(value: unknown): value is TodoStatus {
  return (
    typeof value === "string" &&
    (TODO_STATUSES as readonly string[]).includes(value)
  );
}

/** Validate a raw todo array, returning the same array reference when valid. */
function parseTodoItems(value: unknown): TodoItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  for (const item of value) {
    if (typeof item !== "object" || item === null) return undefined;
    const candidate = item as { content?: unknown; status?: unknown };
    if (
      typeof candidate.content !== "string" ||
      candidate.content.trim() === "" ||
      !isTodoStatus(candidate.status)
    ) {
      return undefined;
    }
  }
  return value as TodoItem[];
}

function todosFromArguments(message: ChatMessage): TodoItem[] | undefined {
  if (message.kind !== "tool" || message.toolName !== "todo_write") {
    return undefined;
  }
  if (argumentSnapshotCache.has(message)) {
    return argumentSnapshotCache.get(message) ?? undefined;
  }
  let todos: TodoItem[] | undefined;
  try {
    const parsed: unknown = JSON.parse(message.arguments);
    if (typeof parsed === "object" && parsed !== null) {
      todos = parseTodoItems((parsed as { todos?: unknown }).todos);
    }
  } catch {
    todos = undefined;
  }
  argumentSnapshotCache.set(message, todos ?? null);
  return todos;
}

/**
 * Extract the task list snapshot carried by one todo_write call. Failed and
 * cancelled calls are ignored so invalid arguments never become a phantom plan.
 */
export function todoSnapshotForMessage(
  message: ChatMessage,
): TodoItem[] | undefined {
  if (message.kind !== "tool" || message.toolName !== "todo_write") {
    return undefined;
  }
  if (message.status === "error" || message.status === "cancelled") {
    return undefined;
  }
  const metaTodos = message.meta?.todos;
  if (metaTodos !== undefined) {
    const parsed = parseTodoItems(metaTodos);
    if (parsed !== undefined) return parsed;
  }
  return todosFromArguments(message);
}

/** Return the latest complete todo snapshot, including an explicitly empty list. */
export function latestTodoItems(
  messages: readonly ChatMessage[],
): TodoItem[] | undefined {
  // Single newest-to-oldest pass: the newest valid snapshot wins, whether it
  // comes from persisted meta (authoritative) or the call arguments.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const todos = todoSnapshotForMessage(message);
    if (todos !== undefined) return todos;
  }
  return undefined;
}

export interface TodoCounts {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
}

export function todoCounts(todos: readonly TodoItem[]): TodoCounts {
  const counts: TodoCounts = {
    total: todos.length,
    completed: 0,
    inProgress: 0,
    pending: 0,
  };
  for (const todo of todos) {
    if (todo.status === "completed") counts.completed += 1;
    else if (todo.status === "in_progress") counts.inProgress += 1;
    else counts.pending += 1;
  }
  return counts;
}

/** One-line description of the active item(s) for the collapsed row. */
export function todoActiveSummary(
  todos: readonly TodoItem[],
): string | undefined {
  const active = todos.filter((todo) => todo.status === "in_progress");
  const first = active[0];
  if (first === undefined) return undefined;
  return active.length === 1
    ? first.content
    : `${first.content} 等 ${active.length} 项进行中`;
}

/** Per-status progress summary in dsh's style, omitting zero-count segments. */
export function todoSummaryText(todos: readonly TodoItem[]): string {
  if (todos.length === 0) return "已清空";
  const counts = todoCounts(todos);
  const parts: string[] = [];
  if (counts.completed > 0) parts.push(`${counts.completed} 已完成`);
  if (counts.inProgress > 0) parts.push(`${counts.inProgress} 进行中`);
  if (counts.pending > 0) parts.push(`${counts.pending} 待处理`);
  return parts.join(" · ");
}

/** Label for the composer plan capsule. */
export function todoChipLabel(todos: readonly TodoItem[]): string {
  const counts = todoCounts(todos);
  if (counts.total > 0 && counts.completed === counts.total) {
    return `已完成 ${counts.completed}/${counts.total}`;
  }
  if (counts.inProgress > 1) {
    return `进行中 ${counts.inProgress} 项 · ${counts.completed}/${counts.total}`;
  }
  if (counts.inProgress > 0) {
    return `进行中 ${counts.completed}/${counts.total}`;
  }
  return `计划 ${counts.completed}/${counts.total}`;
}

export const TODO_STATUS_LABEL: Record<TodoStatus, string> = {
  pending: "待处理",
  in_progress: "进行中",
  completed: "已完成",
};

