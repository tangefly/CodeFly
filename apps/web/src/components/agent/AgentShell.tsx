import { useState } from "react";
import {
  selectCurrentHasMessages,
  selectCurrentHasUserMessage,
  selectCurrentSessionBusy,
  useAppStore,
} from "../../lib/store.js";
import { AuditDrawer } from "../AuditDrawer.js";
import { QuestionPrompt } from "../QuestionPrompt.js";
import { ComposerDock } from "../ComposerDock.js";
import { ConversationWidthControls } from "../ConversationWidthControls.js";
import { SettingsDialog } from "../SettingsDialog.js";
import { AgentComposer } from "./AgentComposer.js";
import { AgentSidebar } from "./AgentSidebar.js";
import { AgentTimeline } from "./AgentTimeline.js";
import { AgentTopBar } from "./AgentTopBar.js";
import { FileViewerPanel } from "./FileViewerPanel.js";

/** The agent UI: workspace-bound sessions that can run tools. */
export function AgentShell() {
  const messagesLoaded = useAppStore(selectCurrentHasMessages);
  const hasUser = useAppStore(selectCurrentHasUserMessage);
  const busy = useAppStore(selectCurrentSessionBusy);
  // Move out of the centered empty state as soon as a run starts, before the
  // server's first event (agent.started) arrives with the persisted message.
  const centered = messagesLoaded && !hasUser && !busy;
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <AgentSidebar />
      <div
        ref={setColumn}
        className="conversation-width-column relative flex min-w-0 flex-1 flex-col"
      >
        <AgentTopBar />
        <main className="min-h-0 flex-1">
          <AgentTimeline />
        </main>
        <ComposerDock centered={centered}>
          <QuestionPrompt />
          <AgentComposer centered={centered} />
        </ComposerDock>
        <ConversationWidthControls host={column} />
      </div>

      <FileViewerPanel />
      <SettingsDialog />
      <AuditDrawer />
    </>
  );
}
