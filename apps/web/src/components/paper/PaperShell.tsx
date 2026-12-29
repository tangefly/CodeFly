import { useState } from "react";
import {
  hasUserMessage,
  selectCurrentMessages,
  selectCurrentSessionBusy,
  useAppStore,
} from "../../lib/store.js";
import { AuditDrawer } from "../AuditDrawer.js";
import { QuestionPrompt } from "../QuestionPrompt.js";
import { ComposerDock } from "../ComposerDock.js";
import { ConversationWidthControls } from "../ConversationWidthControls.js";
import { SettingsDialog } from "../SettingsDialog.js";
import { SubagentSidePanel } from "../agent/SubagentSidePanel.js";
import { PaperComposer } from "./PaperComposer.js";
import { PaperLibraryDrawer } from "./PaperLibraryDrawer.js";
import { PaperSidebar } from "./PaperSidebar.js";
import { PaperTimeline } from "./PaperTimeline.js";
import { PaperTopBar } from "./PaperTopBar.js";

/** The paper assistant UI: global library, multi-source search and PDF reading. */
export function PaperShell() {
  const messages = useAppStore(selectCurrentMessages);
  const busy = useAppStore(selectCurrentSessionBusy);
  const centered = messages !== undefined && !hasUserMessage(messages) && !busy;
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <PaperSidebar />
      <div
        ref={setColumn}
        className="conversation-width-column relative flex min-w-0 flex-1 flex-col"
      >
        <PaperTopBar />
        <main className="min-h-0 flex-1">
          <PaperTimeline />
        </main>
        <ComposerDock centered={centered}>
          <QuestionPrompt />
          <PaperComposer centered={centered} />
        </ComposerDock>
        <ConversationWidthControls host={column} />
      </div>

      <PaperLibraryDrawer />
      <SubagentSidePanel />
      <SettingsDialog />
      <AuditDrawer />
    </>
  );
}
