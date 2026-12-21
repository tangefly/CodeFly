import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  selectCurrentAgentSession,
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
  type QueuedMessage,
} from "../../lib/store.js";
import { ComposerImageRail } from "../ComposerImageRail.js";
import { ComposerQueue } from "../ComposerQueue.js";
import { ComposerSendButton } from "../ComposerSendButton.js";
import { ModelSelect } from "../ModelSelect.js";
import { PermissionPicker } from "../PermissionPicker.js";
import { SessionHero } from "../SessionHero.js";
import { UsageBar } from "../UsageBar.js";
import { WorkspaceMenu } from "../WorkspaceMenu.js";
import {
  handleComposerPaste,
  useComposerImages,
} from "../../lib/composer-images.js";
import { cn } from "../../lib/utils.js";

const EMPTY: ChatMessage[] = [];
const EMPTY_QUEUE: QueuedMessage[] = [];

export function AgentComposer({ centered = false }: { centered?: boolean }) {
  const session = useAppStore(selectCurrentAgentSession);
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const sendAgent = useAppStore((state) => state.sendAgent);
  const cancelAgent = useAppStore((state) => state.cancelAgent);
  const queueDraft = useAppStore((state) => state.queueDraft);
  const removeQueuedMessage = useAppStore((state) => state.removeQueuedMessage);
  const editQueuedMessage = useAppStore((state) => state.editQueuedMessage);
  const sendQueuedMessage = useAppStore((state) => state.sendQueuedMessage);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const agentBusy = useAppStore((state) => state.agentBusy);
  const queued = useAppStore(
    (state) =>
      (session ? state.queuedMessages[session.id] : undefined) ?? EMPTY_QUEUE,
  );
  const createSession = useAppStore((state) => state.createSession);

  const notify = useAppStore((state) => state.notify);
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const {
    images: composerImages,
    pending: imagesPending,
    isPending: imagesPendingRef,
    addFiles,
    remove: removeImage,
    clear: clearImages,
    imageInputs,
  } = useComposerImages((message) => notify("error", message));

  const ready = Boolean(llmSettings?.configured);
  const streaming = session ? Boolean(agentBusy[session.id]) : false;
  const userMessageCount = messages.filter(
    (message) =>
      message.kind === "user" &&
      (message.text.trim() !== "" || (message.images?.length ?? 0) > 0),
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
    if ((!value && composerImages.length === 0) || !session) return;
    if (imagesPendingRef()) return;
    if (!ready) {
      openLlmSettings();
      return;
    }
    const images = imageInputs();
    if (streaming) {
      // Queue it above the composer: the user can steer it into the running
      // turn, or it is sent as the next turn when this one finishes.
      queueDraft(value, images);
      setText("");
      clearImages();
      const element = textareaRef.current;
      if (element) element.style.height = "auto";
      return;
    }

    void sendAgent(value, images);
    setText("");
    clearImages();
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
        "pointer-events-none px-4 pb-3 sm:px-6",
        !centered &&
          "bg-gradient-to-t from-background via-background/85 to-transparent pt-8",
        reserveQuestionNav && "md:pr-14",
      )}
    >
      <div
        className="pointer-events-auto mx-auto w-full"
        style={{
          maxWidth: "calc(var(--conversation-content-width, 60rem) + 4rem)",
        }}
      >
        {centered ? <SessionHero /> : null}

        {!ready ? (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>
              Code 模式尚未配置模型。打开左下角「设置 → 模型」添加一个
              OpenAI-compatible 服务。
            </span>
          </div>
        ) : null}

        <ComposerQueue
          items={queued}
          running={streaming}
          onSendNow={sendQueuedMessage}
          onRemove={removeQueuedMessage}
          onEdit={editQueuedMessage}
        />

        {showWorkspacePicker ? (
          <div className="mb-2 flex min-w-0 items-center px-1">
            <WorkspaceMenu
              value={session?.workspaceRoot ?? null}
              onSelect={(path) => void createSessionIn(path)}
              onCreateSession={(path) => void createSessionIn(path)}
              className="max-w-[240px]"
            />
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className={cn(
            "cf-composer-card rounded-2xl border border-border/70 bg-card",
            // The queue panel tucks 3px under the opaque input card, whose
            // own rounded top border closes the shared surface (dsh's dock).
            queued.length > 0 && "relative",
          )}
        >
          <ComposerImageRail images={composerImages} onRemove={removeImage} />
          <div className="flex items-start gap-2 px-3 pt-2.5">
            <span className="mt-1.5 select-none font-mono text-xs text-mode/80">
              ›
            </span>
            <textarea
              ref={textareaRef}
              value={text}
              rows={1}
              data-composer-input
              disabled={!session || !ready}
              onChange={(event) => setText(event.target.value)}
              onPaste={(event) => handleComposerPaste(event, addFiles)}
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
              placeholder="描述任务…"
              className={cn(
                "max-h-[240px] w-full resize-none bg-transparent py-1 font-mono text-[13px] leading-6 text-foreground placeholder:font-sans placeholder:text-muted-foreground/60 focus:outline-none disabled:cursor-not-allowed",
                centered ? "min-h-[68px]" : "min-h-[56px]",
              )}
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 pb-2 pt-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <PermissionPicker disabled={!session} placement="up" align="start" />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <ModelSelect />
              <ComposerSendButton
                busy={streaming}
                queueable={
                  streaming &&
                  (text.trim() !== "" || composerImages.length > 0)
                }
                disabled={
                  !session ||
                  (!text.trim() && composerImages.length === 0) ||
                  imagesPending > 0 ||
                  !ready
                }
                label="开始"
                onStop={cancelAgent}
              />
            </div>
          </div>
        </form>

        <UsageBar
          messages={messages}
          reserveSpace={!centered && session !== null}
        />
      </div>
    </div>
  );
}
