import {
  hasUserMessage,
  selectCurrentMessages,
  useAppStore,
} from "../../lib/store.js";
import { AuditDrawer } from "../AuditDrawer.js";
import { QuestionPrompt } from "../QuestionPrompt.js";
import { ComposerDock } from "../ComposerDock.js";
import { SettingsDialog } from "../SettingsDialog.js";
import { AgentComposer } from "./AgentComposer.js";
import { AgentSidebar } from "./AgentSidebar.js";
import { AgentTimeline } from "./AgentTimeline.js";
import { AgentTopBar } from "./AgentTopBar.js";

/** The agent UI: workspace-bound sessions that can run tools. */
export function AgentShell() {
  const messages = useAppStore(selectCurrentMessages);
  const centered = messages !== undefined && !hasUserMessage(messages);
  return (
    <>
      <AgentSidebar />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <AgentTopBar />
        <main className="min-h-0 flex-1">
          <AgentTimeline />
        </main>
        <ComposerDock centered={centered}>
          <QuestionPrompt />
          <AgentComposer centered={centered} />
        </ComposerDock>
      </div>

      <SettingsDialog />
      <AuditDrawer />
    </>
  );
}
