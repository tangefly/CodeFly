import { useMemo, useState } from "react";
import { Library, Loader2, Trash2 } from "lucide-react";
import type { PaperSession } from "@codefly/protocol";
import { useAppStore } from "../../lib/store.js";
import { cn, relativeTime } from "../../lib/utils.js";
import { NewSessionButton } from "../NewSessionButton.js";
import { SidebarHeader } from "../SidebarHeader.js";
import { SidebarShell } from "../SidebarShell.js";
import { SidebarSettingsFooter } from "../SidebarSettingsFooter.js";
import { Button, Modal } from "../ui.js";

/** Sidebar for paper sessions, with a shortcut to the global library. */
export function PaperSidebar() {
  const allSessions = useAppStore((state) => state.sessions);
  const sessions = useMemo(
    () =>
      allSessions.filter(
        (session): session is PaperSession =>
          session.kind === "paper" && session.origin !== "subagent",
      ),
    [allSessions],
  );
  const currentId = useAppStore((state) => state.currentSessionId);
  const selectSession = useAppStore((state) => state.selectSession);
  const createPaperSession = useAppStore((state) => state.createPaperSession);
  const paperCreating = useAppStore((state) => state.paperCreating);
  const paperBusy = useAppStore((state) => state.paperBusy);
  const deleteSession = useAppStore((state) => state.deleteSession);
  const openPaperLibrary = useAppStore((state) => state.openPaperLibrary);
  const [pendingDelete, setPendingDelete] = useState<PaperSession | null>(null);
  const [deleting, setDeleting] = useState(false);

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    const deleted = await deleteSession(pendingDelete.id);
    setDeleting(false);
    if (deleted) setPendingDelete(null);
  };

  return (
    <>
      <SidebarShell>
        <SidebarHeader />

        <div className="space-y-2 px-3 pb-2">
          <NewSessionButton
            creating={paperCreating}
            onClick={() => void createPaperSession()}
          />
          <button
            type="button"
            onClick={openPaperLibrary}
            className="group flex h-9 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 text-left shadow-sm transition-colors hover:border-violet-400/30 hover:bg-violet-500/[0.03] dark:hover:border-violet-400/20 dark:hover:bg-violet-400/[0.04]"
          >
            <Library className="h-4 w-4 shrink-0 text-violet-600/75 transition-colors group-hover:text-violet-600 dark:text-violet-300/70 dark:group-hover:text-violet-300" />
            <span className="min-w-0 flex-1 text-[13px] font-medium">论文库</span>
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {sessions.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
              还没有论文会话。
              <br />
              新建一个，开始检索和阅读论文。
            </p>
          ) : (
            <ul className="space-y-1">
              {sessions.map((session) => {
                const active = session.id === currentId;
                const busy = Boolean(paperBusy[session.id]);
                return (
                  <li key={session.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => selectSession(session.id)}
                      className={cn(
                        "w-full rounded-xl border px-2.5 py-2 pr-9 text-left transition-colors",
                        active
                          ? "border-transparent bg-link/10"
                          : "border-transparent hover:bg-link/[0.05]",
                      )}
                      title={session.title}
                    >
                      <div className="flex items-center gap-2">
                        {busy ? (
                          <Loader2
                            className="h-3.5 w-3.5 shrink-0 animate-spin text-link"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span
                          className={cn(
                            "truncate text-[13px] font-medium",
                            active ? "font-semibold text-foreground" : "text-foreground/75",
                          )}
                        >
                          {session.title}
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-1.5">
                          {session.paperIds.length > 0 ? (
                            <span className="rounded bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                              {session.paperIds.length} 篇
                            </span>
                          ) : null}
                          <span className="text-[11px] text-muted-foreground">
                            {relativeTime(session.updatedAt)}
                          </span>
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(session)}
                      disabled={busy}
                      aria-label={`删除论文会话 ${session.title}`}
                      title={busy ? "会话执行中，停止后才能删除" : "删除会话"}
                      className="absolute right-1.5 top-1.5 rounded-md p-1.5 text-muted-foreground/60 opacity-100 transition-colors hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-30 lg:opacity-0 lg:group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <SidebarSettingsFooter />
      </SidebarShell>

      <Modal
        open={pendingDelete !== null}
        onClose={deleting ? undefined : () => setPendingDelete(null)}
        title="删除论文会话"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? "删除中…" : "删除"}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted-foreground">
          删除「{pendingDelete?.title ?? ""}」及其全部消息，论文库不受影响。
        </p>
      </Modal>
    </>
  );
}
