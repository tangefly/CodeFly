import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  selectCurrentAgentSession,
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
} from "../../lib/store.js";
import { ComposerSendButton } from "../ComposerSendButton.js";
import { ModelSelect } from "../ModelSelect.js";
import { PermissionPicker } from "../PermissionPicker.js";
import { UsageBar } from "../UsageBar.js";
import { WorkspaceMenu } from "../WorkspaceMenu.js";
import { cn } from "../../lib/utils.js";

const EMPTY: ChatMessage[] = [];

export function AgentComposer() {
  const session = useAppStore(selectCurrentAgentSession);
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const sendAgent = useAppStore((state) => state.sendAgent);
  const cancelAgent = useAppStore((state) => state.cancelAgent);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const agentBusy = useAppStore((state) => state.agentBusy);
  const createSession = useAppStore((state) => state.createSession);

  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const ready = Boolean(llmSettings?.configured);
  const streaming = session ? Boolean(agentBusy[session.id]) : false;
  const userMessageCount = messages.filter(
    (message) => message.kind === "user" && message.text.trim() !== "",
  ).length;
  // Match the timeline's question-navigation gutter so the input card and the
  // message column share the same center and width.
  const reserveQuestionNav = Boolean(session) && userMessageCount >= 2;
  // The picker starts a session in the chosen workspace, so it only matters
  // before the first user turn; afterwards the workspace is fixed and already
  // shown in the top bar.
  const showWorkspacePicker = userMessageCount === 0;

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 240)}px`;
  }, [text]);

  const submit = (): void => {
    const value = text.trim();
    if (!value || !session) return;
    if (!ready) {
      openLlmSettings();
      return;
    }
    if (streaming) return;

    void sendAgent(value);
    setText("");
    const element = textareaRef.current;
    if (element) element.style.height = "auto";
  };

  /**
   * Picking a workspace above the composer always starts a fresh session in
   * it (mirroring deepseek-harness), even when that workspace already has
   * sessions.
   */
  const createSessionIn = async (path: string): Promise<void> => {
    await createSession(path);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  return (
    <div
      className={cn(
        "pointer-events-none bg-gradient-to-t from-background via-background/85 to-transparent px-4 pb-3 pt-8 sm:px-6",
        reserveQuestionNav && "md:pr-14",
      )}
    >
      <div className="pointer-events-auto mx-auto w-full max-w-5xl">
        {showWorkspacePicker ? (
          <div className="mb-1 flex items-center pl-2">
            <WorkspaceMenu
              value={session?.workspaceRoot ?? null}
              onSelect={(path) => void createSessionIn(path)}
              onCreateSession={(path) => void createSessionIn(path)}
            />
          </div>
        ) : null}

        {!ready ? (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-warning">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>
              Code 模式尚未配置模型。打开左下角「设置 → 模型」添加一个
              OpenAI-compatible 服务。
            </span>
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="rounded-2xl border border-border bg-card/70 shadow-sm transition-colors focus-within:border-primary/35"
        >
          <div className="flex items-start gap-2 px-3 pt-2.5">
            <span className="mt-1.5 select-none font-mono text-xs text-primary/70">
              ›
            </span>
            <textarea
              ref={textareaRef}
              value={text}
              rows={1}
              disabled={!session || !ready}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  submit();
                }
              }}
              spellCheck={false}
              className="max-h-[240px] min-h-[64px] w-full resize-none bg-transparent py-1 font-mono text-[13px] leading-6 text-foreground placeholder:font-sans placeholder:text-muted-foreground/45 focus:outline-none disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 px-2.5 pb-2.5 pt-1">
            <PermissionPicker disabled={!session} placement="up" align="start" />
            <div className="ml-auto flex items-center gap-2">
              <ModelSelect />
              <ComposerSendButton
                busy={streaming}
                disabled={!session || !text.trim() || !ready}
                label="开始"
                onStop={cancelAgent}
              />
            </div>
          </div>
        </form>

        <UsageBar messages={messages} />
      </div>
    </div>
  );
}
