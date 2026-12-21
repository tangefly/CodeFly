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
      className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-[13px] font-medium text-foreground shadow-sm transition-colors hover:border-link/30 hover:bg-link/[0.04] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {creating ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-link" />
      ) : (
        <MessageSquarePlus className="h-4 w-4 shrink-0 text-link" />
      )}
      {creating ? "创建中…" : label}
    </button>
  );
}
