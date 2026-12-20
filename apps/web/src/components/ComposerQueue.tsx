import { useEffect, useId, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { QueuedMessage } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import { ImageGallery } from "./ImageGallery.js";

/**
 * dsh's queue glyph: a circular arrow around two short lines.
 * @see deepseek-harness ui-primitives `queue-outline`.
 */
function QueueGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth={1.25}
      className={className}
      aria-hidden
    >
      <path d="M5 6.75H11" stroke="currentColor" />
      <path d="M5 9H8" stroke="currentColor" />
      <path
        d="M2.37067 11.2497C1.5872 9.89252 1.32042 8.29798 1.61945 6.7597C1.91847 5.22141 2.76317 3.84293 3.99801 2.87809C5.23285 1.91325 6.7747 1.427 8.33964 1.50888C9.90458 1.59076 11.3873 2.23526 12.5147 3.32369C13.6422 4.41232 14.3384 5.8717 14.4751 7.43304C14.6118 8.99438 14.1797 10.5525 13.2585 11.8205C12.3372 13.0885 10.9889 13.9809 9.4617 14.3334C8.18666 14.6277 6.8587 14.529 5.64964 14.0601C5.17095 13.8745 4.76937 13.4929 4.26509 13.3963C3.67389 13.2832 2.95232 13.5595 2.0377 14.3334"
        stroke="currentColor"
      />
    </svg>
  );
}

/**
 * dsh's send glyph: an upward arrow with a thin stem.
 * @see deepseek-harness ui-primitives `send-outline`.
 */
function SendGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth={1.25}
      className={className}
      aria-hidden
    >
      <path
        d="M6.97211 1.94476C7.55785 1.35914 8.50767 1.35919 9.09343 1.94476L13.921 6.77228L13.2138 7.47939L8.38632 2.65187C8.19108 2.45682 7.87443 2.45677 7.67922 2.65187L2.74397 7.58711L2.03687 6.88L6.97211 1.94476Z"
        fill="currentColor"
      />
      <path
        d="M7.97571 14.5732L8.02421 2.34139"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const ACTION =
  "grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-45";

/**
 * The queued-message strip above the composer, following deepseek-harness's
 * QueueDock: one row renders inline with the queue glyph, several rows fold
 * behind a count header, and each row offers edit, remove, and send-now.
 */
export function ComposerQueue({
  items,
  running,
  onSendNow,
  onRemove,
  onEdit,
}: {
  items: QueuedMessage[];
  running: boolean;
  /** Resolve false when the message could not be sent and stays queued. */
  onSendNow: (id: string) => Promise<boolean>;
  onRemove: (id: string) => void;
  onEdit: (id: string, text: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const listId = useId();
  const count = items.length;
  const editingItem = items.find((item) => item.id === editingId);

  useEffect(() => {
    if (count === 0 && !collapsed) setCollapsed(true);
  }, [count, collapsed]);

  useEffect(() => {
    if (editingId !== null && !items.some((item) => item.id === editingId)) {
      setEditingId(null);
    }
  }, [editingId, items]);

  if (count === 0) return null;

  const interactionActive = editingId !== null || busyId !== null;
  const expanded = count === 1 || !collapsed;
  const listVisible = count === 1 || expanded;

  const sendNow = (id: string): void => {
    setBusyId(id);
    void onSendNow(id).finally(() => {
      setBusyId((current) => (current === id ? null : current));
    });
  };

  const startEdit = (item: QueuedMessage): void => {
    setEditingId(item.id);
    setDraft(item.text);
  };

  const saveEdit = (): void => {
    const text = draft.trim();
    if (
      editingId === null ||
      (text === "" && (editingItem?.images?.length ?? 0) === 0)
    )
      return;
    onEdit(editingId, text);
    setEditingId(null);
  };

  return (
    <div className="relative -mb-[3px] overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card py-0.5">
      {count > 1 ? (
        <button
          type="button"
          aria-controls={listId}
          aria-expanded={expanded}
          disabled={interactionActive}
          onClick={() => setCollapsed((value) => !value)}
          className="flex h-9 w-full items-center gap-2.5 px-3 py-1 text-left disabled:cursor-default"
        >
          <span className="flex shrink-0 items-center text-muted-foreground">
            <QueueGlyph className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1 text-[13px] font-medium leading-6 text-foreground">
            {count} 条排队消息
          </span>
          <span className="grid h-3.5 w-3.5 shrink-0 place-items-center text-muted-foreground">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </span>
        </button>
      ) : null}

      <ul
        id={listId}
        hidden={!listVisible}
        className="max-h-[180px] overflow-y-auto"
      >
        {items.map((item) => {
          const editing = editingId === item.id;
          const busy = busyId !== null;
          return (
            <li
              key={item.id}
              className={cn(
                "flex min-h-9 items-center gap-2.5 py-1 pl-3 pr-1.5",
                "[&+&]:border-t [&+&]:border-border/60",
              )}
            >
              {count === 1 ? (
                <span className="flex shrink-0 items-center text-muted-foreground">
                  <QueueGlyph className="h-3.5 w-3.5" />
                </span>
              ) : null}

              {editing ? (
                <textarea
                  rows={1}
                  value={draft}
                  autoFocus
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      saveEdit();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setEditingId(null);
                    }
                  }}
                  aria-label="编辑排队消息"
                  className="max-h-24 min-w-0 flex-1 resize-none rounded-md bg-muted/40 px-2 py-1 text-[13px] leading-5 text-foreground outline-none ring-1 ring-primary/30"
                />
              ) : (
                <div className="min-w-0 flex-1 space-y-1">
                  <ImageGallery images={item.images ?? []} />
                  <span
                    className="block truncate text-[13px] leading-5 text-foreground/80"
                    title={item.text || "图片"}
                  >
                    {item.text || (item.images?.length ? "图片" : "")}
                  </span>
                </div>
              )}

              <div className="flex shrink-0 items-center gap-2">
                {editing ? (
                  <>
                    <button
                      type="button"
                      aria-label="保存排队消息"
                      title="保存"
                      disabled={
                        draft.trim() === "" &&
                        (editingItem?.images?.length ?? 0) === 0
                      }
                      onClick={saveEdit}
                      className={ACTION}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="取消编辑"
                      title="取消"
                      onClick={() => setEditingId(null)}
                      className={ACTION}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label="编辑排队消息"
                      title="编辑"
                      disabled={busy}
                      onClick={() => startEdit(item)}
                      className={ACTION}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="删除排队消息"
                      title="删除"
                      disabled={busy}
                      onClick={() => onRemove(item.id)}
                      className={ACTION}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="插话发送"
                      title={running ? "插话发送" : "发送"}
                      disabled={busy}
                      onClick={() => sendNow(item.id)}
                      className={ACTION}
                    >
                      <SendGlyph className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
