import { useEffect, useRef, useState } from "react";
import { CalendarDays, Sparkles } from "lucide-react";
import {
  selectCurrentMessages,
  selectCurrentScheduleSession,
  useAppStore,
  type ChatMessage,
} from "../../lib/store.js";
import { ComposerSendButton } from "../ComposerSendButton.js";
import { ModelSelect } from "../ModelSelect.js";
import { UsageBar } from "../UsageBar.js";
import { cn } from "../../lib/utils.js";

const EMPTY: ChatMessage[] = [];

export function ScheduleComposer() {
  const session = useAppStore(selectCurrentScheduleSession);
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const overview = useAppStore((state) => state.scheduleOverview);
  const sendSchedule = useAppStore((state) => state.sendSchedule);
  const cancelSchedule = useAppStore((state) => state.cancelSchedule);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const scheduleBusy = useAppStore((state) => state.scheduleBusy);

  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const ready = Boolean(llmSettings?.configured);
  const streaming = session ? Boolean(scheduleBusy[session.id]) : false;
  // Match the timeline's question-navigation gutter so the input card and the
  // message column share the same center and width.
  const reserveQuestionNav =
    Boolean(session) &&
    messages.filter(
      (message) => message.kind === "user" && message.text.trim() !== "",
    ).length >= 2;
  const needsPreferences = overview !== null && !overview.preferencesConfigured;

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

    void sendSchedule(value);
    setText("");
    const element = textareaRef.current;
    if (element) element.style.height = "auto";
  };

  return (
    <div
      className={cn(
        "pointer-events-none bg-gradient-to-t from-background via-background/85 to-transparent px-4 pb-3 pt-8 sm:px-6",
        reserveQuestionNav && "md:pr-14",
      )}
    >
      <div className="pointer-events-auto mx-auto w-full max-w-5xl">
        {!ready ? (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-warning">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>
              日程助手尚未配置模型。打开右上角「设置 → 模型」添加一个
              OpenAI-compatible 服务。
            </span>
          </div>
        ) : needsPreferences ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 text-[11px] text-primary">
            <CalendarDays className="h-3.5 w-3.5 shrink-0" />
            <span>
              首次使用：直接告诉助手你的工作日、上下班时间和休息时间，它会保存为结构化偏好。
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
            <div className="ml-auto flex items-center gap-2">
              <ModelSelect />
              <ComposerSendButton
                busy={streaming}
                disabled={!session || !text.trim() || !ready}
                label="发送"
                onStop={cancelSchedule}
              />
            </div>
          </div>
        </form>

        <UsageBar messages={messages} />
      </div>
    </div>
  );
}
