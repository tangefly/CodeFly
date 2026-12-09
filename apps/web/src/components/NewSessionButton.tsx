import { Loader2, MessageSquarePlus } from "lucide-react";

/**
 * Full-width "new session" entry shared by all four sidebars. Mirrors the Code
 * sidebar's button so switching modes never changes the primary action's shape.
 */
export function NewSessionButton({
  onClick,
  creating = false,
  label = "新会话",
}: {
  onClick: () => void;
  creating?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      disabled={creating}
      onClick={onClick}
      className="flex h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-elevated px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {creating ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : (
        <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
      )}
      {creating ? "创建中…" : label}
    </button>
  );
}
