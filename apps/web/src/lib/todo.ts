import type { TodoItem } from "@codefly/protocol";
import type { ChatMessage } from "./store.js";

function todosFromArguments(message: ChatMessage): TodoItem[] | undefined {
  if (message.kind !== "tool" || message.toolName !== "todo_write") {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(message.arguments);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const todos = (parsed as { todos?: unknown }).todos;
    return Array.isArray(todos) ? (todos as TodoItem[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Return the latest complete todo snapshot, including an explicitly empty list. */
export function latestTodoItems(
  messages: readonly ChatMessage[],
): TodoItem[] | undefined {
  // Persisted meta is authoritative. In particular, an empty array clears the list.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.kind !== "tool") continue;
    const todos = message.meta?.todos;
    if (Array.isArray(todos)) return todos;
  }

  // Arguments are only a fallback when no meta snapshot exists yet.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const todos = todosFromArguments(messages[index]!);
    if (todos !== undefined) return todos;
  }
  return undefined;
}
