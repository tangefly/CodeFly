import { useState } from "react";
import {
  selectCurrentHasMessages,
  selectCurrentHasUserMessage,
  selectCurrentSessionBusy,
  useAppStore,
} from "../../lib/store.js";
import { QuestionPrompt } from "../QuestionPrompt.js";
import { ComposerDock } from "../ComposerDock.js";
import { SettingsDialog } from "../SettingsDialog.js";
import { ChatComposer } from "./ChatComposer.js";
import { ChatConversation } from "./ChatConversation.js";
import { ChatSidebar } from "./ChatSidebar.js";
import { ChatTopBar } from "./ChatTopBar.js";
import { ChatWidthControls } from "./ChatWidthControls.js";

/** The chat UI: workspace-free conversations with the model. */
export function ChatShell() {
  const messagesLoaded = useAppStore(selectCurrentHasMessages);
  const hasUser = useAppStore(selectCurrentHasUserMessage);
  const busy = useAppStore(selectCurrentSessionBusy);
  const centered = messagesLoaded && !hasUser && !busy;
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <ChatSidebar />
      <div
        ref={setColumn}
        className="conversation-width-column relative flex min-w-0 flex-1 flex-col"
      >
        <ChatTopBar />
        <main className="min-h-0 flex-1">
          <ChatConversation />
        </main>
        <ComposerDock centered={centered}>
          <QuestionPrompt />
          <ChatComposer centered={centered} />
        </ComposerDock>
        <ChatWidthControls host={column} />
      </div>

      <SettingsDialog />
    </>
  );
}
