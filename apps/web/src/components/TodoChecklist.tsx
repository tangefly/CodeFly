import type { TodoItem, TodoStatus } from "@codefly/protocol";
import { TODO_STATUS_LABEL } from "../lib/todo.js";
import { cn } from "../lib/utils.js";

/**
 * Compact status marker in dsh's StateDot language: a solid success dot for
 * completed, a quiet ring spinner for in-progress, and a faint idle dot.
 */
export function TodoStatusIcon({
  status,
  className,
}: {
  status: TodoStatus;
  className?: string;
}) {
  if (status === "completed") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex h-4 w-4 shrink-0 items-center justify-center text-success",
          className,
        )}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-current" />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "relative flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground/70",
          className,
        )}
      >
        <span className="relative h-3 w-3">
          <span className="absolute inset-0 rounded-full border-[1.5px] border-current opacity-20" />
          <span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-transparent border-t-current" />
        </span>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center",
        className,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/25" />
    </span>
  );
}

export function TodoChecklist({
  todos,
  highlightedIndexes,
  size = "sm",
  className,
}: {
  todos: readonly TodoItem[];
  highlightedIndexes?: ReadonlySet<number>;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "flex flex-col",
        size === "sm" ? "gap-1 py-0.5" : "gap-1.5",
        className,
      )}
    >
      {todos.map((todo, index) => {
        const highlighted = highlightedIndexes?.has(index) === true;
        return (
          <li
            key={`${index}-${todo.content}`}
            data-todo-status={todo.status}
            data-todo-highlighted={highlighted ? "true" : undefined}
            className={cn(
              "flex min-w-0 items-center gap-2.5 rounded-lg text-[13px] leading-5",
              size === "md" ? "px-1.5 py-1" : "py-0.5",
              highlighted && "bg-muted/60",
              todo.status === "completed"
                ? "text-muted-foreground/60"
                : "text-muted-foreground",
            )}
          >
            <TodoStatusIcon status={todo.status} />
            <span className="sr-only">{TODO_STATUS_LABEL[todo.status]}：</span>
            <span
              title={todo.content}
              className="min-w-0 flex-1 truncate"
            >
              {todo.content}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
