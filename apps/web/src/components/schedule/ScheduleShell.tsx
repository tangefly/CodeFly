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
import { ScheduleComposer } from "./ScheduleComposer.js";
import { ScheduleEmailSettingsDialog } from "./ScheduleEmailSettingsDialog.js";
import { SchedulePanel } from "./SchedulePanel.js";
import { ScheduleSidebar } from "./ScheduleSidebar.js";
import { ScheduleTimeline } from "./ScheduleTimeline.js";
import { ScheduleTopBar } from "./ScheduleTopBar.js";

/** The schedule assistant UI: memory, weekly plan and PNG/email export. */
export function ScheduleShell() {
  const messages = useAppStore(selectCurrentMessages);
  const busy = useAppStore(selectCurrentSessionBusy);
  const centered = messages !== undefined && !hasUserMessage(messages) && !busy;
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <ScheduleSidebar />
      <div
        ref={setColumn}
        className="conversation-width-column relative flex min-w-0 flex-1 flex-col"
      >
        <ScheduleTopBar />
        <main className="min-h-0 flex-1">
          <ScheduleTimeline />
        </main>
        <ComposerDock centered={centered}>
          <QuestionPrompt />
          <ScheduleComposer centered={centered} />
        </ComposerDock>
        <ConversationWidthControls host={column} />
      </div>

      <SchedulePanel />
      <ScheduleEmailSettingsDialog />
      <SubagentSidePanel />
      <SettingsDialog />
      <AuditDrawer />
    </>
  );
}
