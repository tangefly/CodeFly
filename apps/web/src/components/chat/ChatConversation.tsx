import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MessageSquare, Plus } from "lucide-react";
import {
  hasUserMessage,
  selectCurrentChatSession,
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
  type UserMessage,
} from "../../lib/store.js";
import { useStickToBottom } from "../../lib/use-stick-to-bottom.js";
import { cn } from "../../lib/utils.js";
import { MessageBubble } from "../MessageBubble.js";
import { Button } from "../ui.js";

const EMPTY: ChatMessage[] = [];

export function ChatConversation() {
  const session = useAppStore(selectCurrentChatSession);
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const createChatSession = useAppStore((state) => state.createChatSession);
  const chatCreating = useAppStore((state) => state.chatCreating);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const activeFrame = useRef<number | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const started = hasUserMessage(messages);
  const { handlers, stickToBottom, release } = useStickToBottom(
    scrollRef,
    contentRef,
    started,
  );

  const questions = useMemo(
    () =>
      messages.filter(
        (message): message is UserMessage =>
          message.kind === "user" &&
          (message.text.trim() !== "" || (message.images?.length ?? 0) > 0),
      ),
    [messages],
  );
  const showQuestionNav = Boolean(session) && questions.length >= 2;
  /** Changes only when user messages are added, not on every stream delta. */
  const questionSignature = useMemo(
    () => questions.map((question) => question.id).join("|"),
    [questions],
  );

  const updateActiveQuestion = (): void => {
    if (!showQuestionNav) return;
    if (activeFrame.current !== null) return;
    activeFrame.current = window.requestAnimationFrame(() => {
      activeFrame.current = null;
      const element = scrollRef.current;
      if (!element) return;
      const nodes = element.querySelectorAll<HTMLElement>(
        "[data-user-message-id]",
      );
      if (nodes.length === 0) {
        setActiveQuestionId(null);
        return;
      }
      const threshold = element.getBoundingClientRect().top + 96;
      let current = nodes[0]?.dataset.userMessageId ?? null;
      for (const node of nodes) {
        if (node.getBoundingClientRect().top <= threshold) {
          current = node.dataset.userMessageId ?? current;
        } else {
          break;
        }
      }
      setActiveQuestionId(current);
    });
  };

  useEffect(() => {
    return () => {
      if (activeFrame.current !== null) {
        window.cancelAnimationFrame(activeFrame.current);
      }
    };
  }, []);

  useEffect(() => {
    stickToBottom();
    setActiveQuestionId(null);
    updateActiveQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  useEffect(() => {
    // A new user message was sent: re-attach so the view jumps to the bottom
    // to show the message and the reply as it streams in, even if the user had
    // scrolled up earlier.
    stickToBottom();
    updateActiveQuestion();
    // The active question depends on node positions, which only change when a
    // user message is added or the viewport scrolls. Streamed assistant text
    // must not force a layout read on every chunk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionSignature]);

  const jumpToQuestion = (id: string): void => {
    const element = scrollRef.current;
    if (!element) return;
    const target = Array.from(
      element.querySelectorAll<HTMLElement>("[data-user-message-id]"),
    ).find((node) => node.dataset.userMessageId === id);
    if (!target) return;
    release();
    setActiveQuestionId(id);
    const top =
      target.getBoundingClientRect().top -
      element.getBoundingClientRect().top +
      element.scrollTop -
      24;
    element.scrollTo({ top, behavior: "smooth" });
    target.classList.add("cf-jump-highlight");
    window.setTimeout(() => {
      target.classList.remove("cf-jump-highlight");
    }, 800);
  };

  return (
    <div className="relative h-full">
      <div
        ref={scrollRef}
        data-conversation-scroll
        onScroll={() => {
          handlers.onScroll();
          if (showQuestionNav) updateActiveQuestion();
        }}
        onWheel={handlers.onWheel}
        onTouchStart={handlers.onTouchStart}
        onTouchMove={handlers.onTouchMove}
        onTouchEnd={handlers.onTouchEnd}
        style={{
          overflowAnchor: "none",
          // The composer floats over this scroll area; reserve its measured
          // height so the last message can scroll clear above it.
          paddingBottom: "calc(var(--composer-height, 0px) + 1.5rem)",
        }}
        className={cn(
          "h-full overflow-y-auto overscroll-contain px-4 py-6 sm:px-6",
          showQuestionNav && "md:pr-14",
        )}
      >
        {!session ? (
          <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center gap-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
              <MessageSquare className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">开始一段对话</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                对话不绑定工作区，也不会执行命令或读写文件。
              </p>
            </div>
            <Button
              variant="primary"
              disabled={chatCreating}
              onClick={() => void createChatSession()}
            >
              {chatCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {chatCreating ? "创建中…" : "新建对话"}
            </Button>
          </div>
        ) : !started ? (
          null
        ) : (
          <div
            ref={contentRef}
            className="mx-auto flex flex-col gap-5 pb-2"
            // Dragged widths publish --conversation-content-width on the column; the
            // 60rem fallback keeps the untouched default.
            style={{ maxWidth: "var(--conversation-content-width, 60rem)" }}
          >
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
          </div>
        )}
      </div>

      {showQuestionNav ? (
        <nav
          aria-label="用户提问导航"
          data-question-nav
          className="absolute right-3 top-1/2 z-20 hidden max-h-[70%] -translate-y-1/2 flex-col items-end gap-1 overflow-y-auto overflow-x-hidden py-1 md:flex"
        >
          {questions.map((question, index) => {
            const preview =
              question.text.replace(/\s+/g, " ").trim() ||
              question.images?.[0]?.name ||
              "图片";
            const active = question.id === activeQuestionId;
            return (
              <button
                key={question.id}
                type="button"
                title={preview}
                aria-label={`跳转到第 ${index + 1} 个问题：${preview.slice(0, 60)}`}
                aria-current={active ? "true" : undefined}
                onClick={() => jumpToQuestion(question.id)}
                className={cn(
                  "group/nav flex max-w-[16rem] shrink-0 items-center gap-1.5 rounded-full border py-1 pl-1 pr-1.5 text-[10px] shadow-lg backdrop-blur transition-colors",
                  active
                    ? "border-blue-500/25 bg-blue-500/[0.06] text-blue-700/85 dark:border-blue-400/20 dark:bg-blue-400/[0.08] dark:text-blue-200/85"
                    : "border-border/70 bg-card/90 text-muted-foreground hover:border-blue-400/25 hover:text-foreground dark:hover:border-blue-400/20",
                )}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-medium transition-colors",
                    active
                      ? "bg-blue-500/15 text-blue-700 dark:bg-blue-400/15 dark:text-blue-200"
                      : "bg-muted/70 text-muted-foreground group-hover/nav:bg-blue-500/[0.08] group-hover/nav:text-blue-600/80 dark:group-hover/nav:bg-blue-400/10 dark:group-hover/nav:text-blue-200/80",
                  )}
                >
                  {index + 1}
                </span>
                <span className="max-w-0 overflow-hidden whitespace-nowrap text-left opacity-0 transition-all duration-200 group-hover/nav:max-w-[11rem] group-hover/nav:pr-1 group-hover/nav:opacity-100 group-focus-visible/nav:max-w-[11rem] group-focus-visible/nav:pr-1 group-focus-visible/nav:opacity-100">
                  {preview}
                </span>
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}

