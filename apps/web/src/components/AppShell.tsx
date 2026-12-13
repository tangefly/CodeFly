import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import { ApprovalDialog } from "./ApprovalDialog.js";
import { AgentShell } from "./agent/AgentShell.js";
import { ChatShell } from "./chat/ChatShell.js";
import { PaperShell } from "./paper/PaperShell.js";
import { ScheduleShell } from "./schedule/ScheduleShell.js";
import { TranslatorDock } from "./translator/TranslatorDock.js";

function NotificationToast() {
  const notification = useAppStore((state) => state.notification);
  const clear = useAppStore((state) => state.clearNotification);

  if (!notification) return null;
  const error = notification.kind === "error";

  return (
    <div className="cf-fade-up fixed right-4 top-16 z-[60] w-[min(92vw,380px)]">
      <div
        className={cn(
          "flex items-start gap-2.5 rounded-xl border p-3 shadow-2xl backdrop-blur",
          error
            ? "border-danger/30 bg-elevated/95"
            : "border-primary/30 bg-elevated/95",
        )}
        role="status"
      >
        {error ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        )}
        <p className="min-w-0 flex-1 whitespace-pre-wrap text-xs leading-5 text-foreground/90">
          {notification.message}
        </p>
        <button
          type="button"
          onClick={clear}
          aria-label="关闭提示"
          className="rounded p-0.5 text-muted-foreground/60 transition-colors hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function AppShell() {
  const mode = useAppStore((state) => state.mode);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {mode === "chat" ? (
        <ChatShell />
      ) : mode === "agent" ? (
        <AgentShell />
      ) : mode === "paper" ? (
        <PaperShell />
      ) : (
        <ScheduleShell />
      )}
      {/* Approvals belong to agent runs, but a run keeps going (or waits) when
          the user switches to chat; surfacing the dialog globally avoids
          silently blocking a background run until it times out. */}
      <ApprovalDialog />
      {/* Mounted globally so a detached PiP window survives mode switches;
          the dock itself only shows its entry in paper mode. */}
      <TranslatorDock />
      <NotificationToast />
    </div>
  );
}
