import { useId, useState } from "react";
import { ChevronDown, ListTodo } from "lucide-react";
import type { TodoItem } from "@codefly/protocol";
import { todoSummaryText } from "../lib/todo.js";
import { cn } from "../lib/utils.js";
import { TodoChecklist } from "./TodoChecklist.js";

/**
 * Compact read-only task strip for panels that have no composer status chip
 * (for example the subagent process side panel). Collapsed by default.
 */
export function TodoPanel({ todos }: { todos: readonly TodoItem[] }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (todos.length === 0) return null;

  return (
    <section
      data-todo-panel
      aria-label="任务清单"
      className="shrink-0 border-b border-border/50 bg-panel/30 px-3 py-2"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full min-w-0 items-center gap-2 rounded-md text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <ListTodo
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
        />
        <span className="shrink-0 text-[12px] font-medium text-foreground/80">
          任务
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] leading-5">
          {todoSummaryText(todos)}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <div id={bodyId} className="mt-2 max-h-48 overflow-y-auto">
          <TodoChecklist todos={todos} size="md" />
        </div>
      ) : null}
    </section>
  );
}
