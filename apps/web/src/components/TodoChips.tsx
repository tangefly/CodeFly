import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, ListTodo, Loader2 } from "lucide-react";
import type { TodoItem } from "@codefly/protocol";
import { useShallow } from "zustand/react/shallow";
import {
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
} from "../lib/store.js";
import {
  latestTodoItems,
  todoActiveSummary,
  todoChipLabel,
  todoCounts,
  todoSummaryText,
} from "../lib/todo.js";
import { cn } from "../lib/utils.js";
import { TodoChecklist } from "./TodoChecklist.js";

const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_TODOS: TodoItem[] = [];

export function TodoChips() {
  const todos = useAppStore(
    useShallow((state) => {
      const messages = selectCurrentMessages(state);
      return (
        (messages === undefined ? undefined : latestTodoItems(messages)) ??
        EMPTY_TODOS
      );
    }),
  );
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    setOpen(false);
  }, [currentSessionId]);

  useEffect(() => {
    if (todos.length === 0) setOpen(false);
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

  if (todos.length === 0) return null;

  const counts = todoCounts(todos);
  const allCompleted = counts.completed === counts.total;
  const hasInProgress = counts.inProgress > 0;
  const label = todoChipLabel(todos);
  const activePreview = todoActiveSummary(todos);
  const accessibleLabel = activePreview
    ? `${label}，当前：${activePreview}，查看计划清单`
    : `${label}，查看计划清单`;

  return (
    <div
      ref={rootRef}
      data-todo-chips
      className="relative mb-2 flex px-1"
      aria-label="计划清单"
    >
      {open ? (
        <div
          id={popoverId}
          role="dialog"
          aria-label="计划清单"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-[min(28rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border border-border/70 bg-elevated/95 p-3 shadow-2xl backdrop-blur"
        >
          <div className="mb-1.5 flex min-w-0 items-center gap-2 border-b border-border/50 px-1 pb-2 text-[12px] leading-4">
            <span className="shrink-0 font-medium text-foreground/85">任务</span>
            <span className="min-w-0 truncate text-muted-foreground">
              {todoSummaryText(todos)}
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <TodoChecklist todos={todos} size="md" />
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        aria-label={accessibleLabel}
        title={activePreview ? `${label} · ${activePreview} · 查看计划清单` : "查看计划清单"}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12px] shadow-sm backdrop-blur transition-colors",
          open
            ? "border-border bg-muted/70 text-foreground"
            : "border-border/70 bg-card/80 text-muted-foreground hover:border-border hover:bg-muted/50 hover:text-foreground",
        )}
      >
        <span aria-hidden="true" className="flex shrink-0 items-center justify-center">
          {allCompleted ? (
            <Check className="h-3.5 w-3.5 text-success" strokeWidth={2} />
          ) : hasInProgress ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground/70" />
          ) : (
            <ListTodo className="h-3.5 w-3.5 text-muted-foreground/70" />
          )}
        </span>
        <span className="whitespace-nowrap">{label}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
    </div>
  );
}
