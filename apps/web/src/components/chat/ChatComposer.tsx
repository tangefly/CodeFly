import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  selectCurrentChatSession,
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
} from "../../lib/store.js";
import {
  handleComposerPaste,
  useComposerImages,
} from "../../lib/composer-images.js";
import { cn } from "../../lib/utils.js";
import { ComposerImageRail } from "../ComposerImageRail.js";
import { ComposerSendButton } from "../ComposerSendButton.js";
import { ModelSelect } from "../ModelSelect.js";
import { SessionHero } from "../SessionHero.js";
import { UsageBar } from "../UsageBar.js";

const EMPTY: ChatMessage[] = [];

export function ChatComposer({ centered = false }: { centered?: boolean }) {
  const session = useAppStore(selectCurrentChatSession);
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const sendChat = useAppStore((state) => state.sendChat);
  const cancelChat = useAppStore((state) => state.cancelChat);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const chatBusy = useAppStore((state) => state.chatBusy);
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
  const streaming = session ? Boolean(chatBusy[session.id]) : false;
  // Keep the composer aligned with the message column, which reserves a
  // right gutter for the question navigation once it is visible.
  const reserveQuestionNav =
    Boolean(session) &&
    messages.filter(
      (message) =>
        message.kind === "user" &&
        (message.text.trim() !== "" || (message.images?.length ?? 0) > 0),
    ).length >= 2;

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
    if (streaming) return;

    const images = imageInputs();
    void sendChat(value, images);
    setText("");
    clearImages();
    const element = textareaRef.current;
    if (element) element.style.height = "auto";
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
        // The composer stays 4rem wider than the message column, matching the
        // previous max-w-5xl vs max-w-[60rem] relationship; dragged widths
        // publish --conversation-content-width on the column.
        style={{ maxWidth: "calc(var(--conversation-content-width, 60rem) + 4rem)" }}
      >
        {centered ? <SessionHero /> : null}
        {!ready ? (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>
              对话尚未配置模型。打开左下角「设置 → 模型」添加一个
              OpenAI-compatible 服务。
            </span>
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="cf-composer-card rounded-2xl border border-border/70 bg-card"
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
              placeholder="输入消息…"
              className={cn(
                "max-h-[240px] w-full resize-none bg-transparent py-1 font-mono text-[13px] leading-6 text-foreground placeholder:font-sans placeholder:text-muted-foreground/60 focus:outline-none disabled:cursor-not-allowed",
                centered ? "min-h-[68px]" : "min-h-[56px]",
              )}
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 pb-2 pt-1">
            <div className="ml-auto flex items-center gap-2">
              <ModelSelect />
              <ComposerSendButton
                busy={streaming}
                disabled={
                  !session ||
                  (!text.trim() && composerImages.length === 0) ||
                  imagesPending > 0 ||
                  !ready
                }
                label="发送"
                onStop={cancelChat}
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
