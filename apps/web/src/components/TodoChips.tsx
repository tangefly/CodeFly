import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ListTodo, Loader2 } from "lucide-react";
import type { TodoItem, TodoStatus } from "@codefly/protocol";
import {
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
} from "../lib/store.js";
import { latestTodoItems } from "../lib/todo.js";
import { cn } from "../lib/utils.js";

const EMPTY_MESSAGES: ChatMessage[] = [];

function TodoStatusIcon({ status }: { status: TodoStatus }) {
  if (status === "completed") {
    return (
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-success/40 bg-success/15 text-success">
        <Check className="h-2.5 w-2.5" strokeWidth={2.5} />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-link/50 bg-link/10 text-link">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
      </span>
    );
  }
  return (
    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-link/25">
      <span className="h-1 w-1 rounded-full bg-link/50" />
    </span>
  );
}

export function TodoChips() {
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY_MESSAGES;
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const todos = useMemo(() => latestTodoItems(messages), [messages]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [currentSessionId]);

  useEffect(() => {
    if (todos === undefined || todos.length === 0) setOpen(false);
  }, [todos]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (
        rootRef.current !== null &&
        !rootRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (todos === undefined || todos.length === 0) return null;

  const completed = todos.filter((todo) => todo.status === "completed").length;
  const inProgress = todos.some((todo) => todo.status === "in_progress");
  const allCompleted = completed === todos.length;
  const label = allCompleted
    ? `已完成 ${completed}/${todos.length}`
    : inProgress
      ? `进行中 ${completed}/${todos.length}`
      : `计划 ${completed}/${todos.length}`;

  return (
    <div
      ref={rootRef}
      data-todo-chips
      className="relative mb-2 flex px-1"
      aria-label="计划清单"
    >
      {open ? (
        <div
          id="todo-chips-popover"
          role="dialog"
          aria-label="计划清单"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-[min(28rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border border-link/20 bg-elevated/95 p-3 shadow-2xl backdrop-blur"
        >
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {todos.map((todo: TodoItem, index) => (
              <div
                key={`${index}-${todo.content}`}
                className="flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-[13px] leading-5"
              >
                <TodoStatusIcon status={todo.status} />
                <span
                  className={cn(
                    "min-w-0 flex-1 break-words",
                    todo.status === "completed" && "text-muted-foreground/60",
                  )}
                >
                  {todo.content}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="todo-chips-popover"
        title="查看计划清单"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border px-2 text-[11px] shadow-sm backdrop-blur transition-colors",
          open
            ? "border-link/45 bg-link/10 text-foreground"
            : "border-link/20 bg-link/5 text-muted-foreground hover:border-link/40 hover:bg-link/10 hover:text-foreground",
        )}
      >
        <span
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded-full",
            allCompleted ? "bg-success/15 text-success" : "bg-link/10 text-link",
          )}
        >
          {allCompleted ? (
            <Check className="h-3 w-3" strokeWidth={2.5} />
          ) : inProgress ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ListTodo className="h-3 w-3" />
          )}
        </span>
        <span className="whitespace-nowrap">{label}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
    </div>
  );
}
