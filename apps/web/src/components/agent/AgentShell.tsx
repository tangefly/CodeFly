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
  return (
    <>
      <AgentSidebar />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <AgentTopBar />
        <main className="min-h-0 flex-1">
          <AgentTimeline />
        </main>
        <ComposerDock>
          <QuestionPrompt />
          <AgentComposer />
        </ComposerDock>
      </div>

      <SettingsDialog />
      <AuditDrawer />
    </>
  );
}
