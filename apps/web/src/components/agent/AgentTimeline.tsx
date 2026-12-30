import { memo, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CalendarDays, Plus, Terminal } from "lucide-react";
import type {
  AgentSession,
  PaperSession,
  ScheduleSession,
} from "@codefly/protocol";
import {
  hasUserMessage,
  selectCurrentMessages,
  selectCurrentSession,
  useAppStore,
  type AssistantMessage,
  type ChatMessage,
  type UserMessage,
} from "../../lib/store.js";
import { useStickToBottom } from "../../lib/use-stick-to-bottom.js";
import { cn } from "../../lib/utils.js";
import { MessageBubble } from "../MessageBubble.js";
import { TurnActivity } from "../TurnActivity.js";
import { Button } from "../ui.js";

const EMPTY: ChatMessage[] = [];

export type TimelineItem =
  | { kind: "message"; message: ChatMessage }
  | {
      kind: "turn";
      id: string;
      activity: ChatMessage[];
      answer?: AssistantMessage;
    };

/**
 * Whether the active run needs a standalone pending process row. This covers
 * the gap between sending a message / starting a model request and the first
 * visible event, and also keeps the live timer visible while a reply streams
 * without tool calls. Once a live tool turn renders its own TurnActivity row,
 * the pending row yields to it.
 */
export function shouldShowPendingProcess(input: {
  busy: boolean;
  last: TimelineItem | undefined;
  anchoredLastTurnId: string | null;
}): boolean {
  if (!input.busy) return false;
  const { last } = input;
  if (
    last?.kind === "turn" &&
    last.id !== input.anchoredLastTurnId
  ) {
    return false;
  }
  return true;
}

export interface BusyAnchor {
  sessionId: string | null;
  lastTurnId: string | null;
}

/**
 * Tracks which turn was already on screen when a run started, so that prior
 * turn is not mistaken for the live one.
 *
 * Only a continuous idle→busy transition on the same session can identify the
 * last visible turn as the previous one. Mounting or switching into a session
 * while its run is already active says nothing about where the run started:
 * the visible turn may be the live turn itself, and anchoring it would render
 * a duplicate pending process row below it for the rest of the run.
 */
export function resolveBusyAnchor(input: {
  busy: boolean;
  sessionId: string | null;
  lastTurnId: string | null;
  current: BusyAnchor | null;
  previous: { sessionId: string | null; busy: boolean } | null;
}): BusyAnchor | null {
  if (!input.busy) return null;
  if (
    input.current !== null &&
    input.current.sessionId === input.sessionId
  ) {
    return input.current;
  }
  const justStarted =
    input.previous !== null &&
    input.previous.sessionId === input.sessionId &&
    !input.previous.busy;
  return {
    sessionId: input.sessionId,
    lastTurnId: justStarted ? input.lastTurnId : null,
  };
}

type TurnItem = Extract<TimelineItem, { kind: "turn" }>;

interface TurnCacheEntry {
  run: ChatMessage[];
  answerIndex: number;
  item: TurnItem;
  reasoningStep?: AssistantMessage;
  reasoningSource?: AssistantMessage;
}

/**
 * Reusable build state kept by the timeline component so a streaming delta in
 * one turn does not invalidate the objects handed to every other turn.
 */
export interface TimelineCache {
  turns: Map<string, TurnCacheEntry>;
}

/** Fields of the source answer that the synthetic reasoning step depends on. */
function sameReasoningSource(
  left: AssistantMessage,
  right: AssistantMessage,
): boolean {
  return (
    left.id === right.id &&
    left.reasoning === right.reasoning &&
    left.streaming === right.streaming &&
    left.durationMs === right.durationMs &&
    left.error === right.error &&
    left.cancelled === right.cancelled &&
    left.model === right.model &&
    left.usage === right.usage &&
    left.cost === right.cost &&
    left.firstTokenMs === right.firstTokenMs &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  );
}

function reuseMessageArray(
  cached: ChatMessage[] | undefined,
  next: ChatMessage[],
): ChatMessage[] {
  if (cached === undefined || cached.length !== next.length) return next;
  for (let index = 0; index < next.length; index += 1) {
    if (cached[index] !== next[index]) return next;
  }
  return cached;
}

/**
 * Splits the flat message list into turns. Everything the model did between
 * the user's question and its final answer (tool-call steps, tool results,
 * reasoning) becomes one foldable activity group; the final answer — the last
 * assistant message that requested no tools — stays visible.
 *
 * When a `cache` is supplied, unchanged turns (and their activity arrays) are
 * reused by reference so memoized process rows can skip re-rendering while
 * another turn streams.
 */
export function buildTimeline(
  messages: ChatMessage[],
  cache?: TimelineCache,
): TimelineItem[] {
  const items: TimelineItem[] = [];
  const nextTurns = new Map<string, TurnCacheEntry>();
  let index = 0;

  while (index < messages.length) {
    const message = messages[index]!;
    if (message.kind === "user" || message.kind === "system") {
      items.push({ kind: "message", message });
      index += 1;
      continue;
    }

    const run: ChatMessage[] = [];
    while (
      index < messages.length &&
      messages[index]!.kind !== "user" &&
      messages[index]!.kind !== "system"
    ) {
      run.push(messages[index]!);
      index += 1;
    }

    let answerIndex = -1;
    for (let cursor = run.length - 1; cursor >= 0; cursor -= 1) {
      const candidate = run[cursor]!;
      if (candidate.kind === "assistant" && !candidate.toolCalls?.length) {
        answerIndex = cursor;
        break;
      }
    }

    const runKey = run[0]!.id;
    const cached = cache?.turns.get(runKey);
    let turnItem: TurnItem | undefined;
    let reasoningStep: AssistantMessage | undefined;
    let reasoningSource: AssistantMessage | undefined;

    if (
      cached !== undefined &&
      cached.run.length === run.length &&
      cached.answerIndex === answerIndex
    ) {
      let unchanged = true;
      for (let cursor = 0; cursor < run.length; cursor += 1) {
        if (cached.run[cursor] !== run[cursor]) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) {
        turnItem = cached.item;
        reasoningStep = cached.reasoningStep;
        reasoningSource = cached.reasoningSource;
      }
    }

    if (turnItem === undefined) {
      let answer =
        answerIndex >= 0 && run[answerIndex]?.kind === "assistant"
          ? (run[answerIndex] as AssistantMessage)
          : undefined;
      const activity = run.filter((_, cursor) => cursor !== answerIndex);
      const hasTools = activity.some((entry) => entry.kind === "tool");

      if (!hasTools) {
        // A turn without tool calls has no "work process" to disclose. Keep
        // each assistant message as a normal bubble (its reasoning renders as
        // a standalone thinking block directly above the answer text). This
        // also keeps reasoning-only turns from being wrapped in a disclosure
        // that would hide or reorder the thinking relative to the answer.
        for (const entry of run) {
          // The server creates an empty streaming assistant record before the
          // model request. Do not render it as an invisible bubble: the pending
          // process row covers this prefill gap instead.
          if (
            entry.kind === "assistant" &&
            entry.streaming &&
            entry.text.trim() === "" &&
            !entry.reasoning?.trim() &&
            !entry.toolCalls?.length
          ) {
            continue;
          }
          items.push({ kind: "message", message: entry });
        }
        continue;
      }

      // With tools present, the final reasoning belongs to the work process:
      // strip it from the answer and append it as the process's last step so
      // it folds together with the tool steps instead of showing up separately
      // after the answer text.
      if (answer !== undefined && answer.reasoning?.trim()) {
        reasoningSource = answer;
        if (
          cached?.reasoningStep !== undefined &&
          cached.reasoningSource !== undefined &&
          sameReasoningSource(cached.reasoningSource, answer)
        ) {
          reasoningStep = cached.reasoningStep;
        } else {
          reasoningStep = {
            ...answer,
            id: `${answer.id}__process`,
            text: "",
            toolCalls: undefined,
            error: undefined,
            cancelled: false,
          };
        }
        answer = { ...answer, reasoning: undefined };
        activity.push(reasoningStep);
      }

      // Streaming answer text changes the answer object on every delta, but
      // the tool/reasoning activity beside it is unchanged. Keep that array's
      // identity so the process row can bail out of rendering.
      const stableActivity = reuseMessageArray(
        cached?.item.activity,
        activity,
      );
      turnItem = {
        kind: "turn",
        id: activity[0]?.id ?? run[0]!.id,
        activity: stableActivity,
        answer,
      };
    }

    if (cache !== undefined) {
      nextTurns.set(runKey, {
        run,
        answerIndex,
        item: turnItem,
        reasoningStep,
        reasoningSource,
      });
    }
    items.push(turnItem);
  }

  if (cache !== undefined) {
    cache.turns = nextTurns;
  }
  return items;
}

const TimelineRows = memo(function TimelineRows({
  timeline,
  busy,
  readOnly,
  anchoredLastTurnId,
  liveStartedAt,
}: {
  timeline: TimelineItem[];
  busy: boolean;
  readOnly: boolean;
  anchoredLastTurnId: string | null;
  liveStartedAt: number | undefined;
}) {
  const showPending = shouldShowPendingProcess({
    busy,
    last: timeline[timeline.length - 1],
    anchoredLastTurnId,
  });
  // Place the live timer row above streaming assistant content of this run
  // (after the user message), keeping it at the top of the work process even
  // before tool calls arrive.
  let pendingIndex = timeline.length;
  while (pendingIndex > 0) {
    const candidate = timeline[pendingIndex - 1]!;
    if (
      candidate.kind === "message" &&
      candidate.message.kind === "assistant" &&
      candidate.message.streaming
    ) {
      pendingIndex -= 1;
    } else {
      break;
    }
  }
  const lastTimelineItem = timeline[timeline.length - 1];
  const visibleAssistantStream =
    lastTimelineItem?.kind === "message" &&
    lastTimelineItem.message.kind === "assistant" &&
    lastTimelineItem.message.streaming &&
    (lastTimelineItem.message.text.trim() !== "" ||
      (lastTimelineItem.message.reasoning?.trim() ?? "") !== "");
  const pendingRow = showPending ? (
    <div key="pending-process" className="flex flex-col gap-2">
      <TurnActivity
        messages={EMPTY}
        busy
        startedAt={liveStartedAt}
        waiting={!visibleAssistantStream}
      />
    </div>
  ) : null;

  const rows = timeline.flatMap((item, index) => {
    const element =
      item.kind === "message" ? (
        <MessageBubble key={item.message.id} message={item.message} />
      ) : (
        <div key={item.id} className="flex flex-col gap-2">
          <TurnActivity
            messages={item.activity}
            final={item.answer}
            readOnly={readOnly}
            startedAt={
              busy &&
              index === timeline.length - 1 &&
              item.id !== anchoredLastTurnId
                ? liveStartedAt
                : undefined
            }
            busy={
              busy &&
              index === timeline.length - 1 &&
              item.id !== anchoredLastTurnId
            }
          />
          {item.answer ? <MessageBubble message={item.answer} /> : null}
        </div>
      );
    return showPending && index === pendingIndex
      ? [pendingRow, element]
      : [element];
  });
  if (showPending && pendingIndex >= timeline.length && pendingRow) {
    rows.push(pendingRow);
  }
  return <>{rows}</>;
});

export function AgentTimeline({
  mode = "agent",
  sessionId,
  readOnly = false,
  busyOverride,
}: {
  mode?: "agent" | "paper" | "schedule";
  /** Render a specific session instead of the currently selected session. */
  sessionId?: string;
  /** Hide session-switching chrome and question navigation. */
  readOnly?: boolean;
  /** Useful for embedded read-only views such as a subagent side pane. */
  busyOverride?: boolean;
}) {
  const session = useAppStore(
    (state): AgentSession | PaperSession | ScheduleSession | null => {
      const current =
        sessionId === undefined
          ? selectCurrentSession(state)
          : state.sessions.find((candidate) => candidate.id === sessionId) ??
            null;
      return current !== null && current.kind === mode ? current : null;
    },
  );
  const messages =
    useAppStore((state) =>
      sessionId === undefined
        ? selectCurrentMessages(state)
        : state.messages[sessionId],
    ) ?? EMPTY;
  const newAgentSession = useAppStore((state) => state.newAgentSession);
  const createPaperSession = useAppStore((state) => state.createPaperSession);
  const createScheduleSession = useAppStore(
    (state) => state.createScheduleSession,
  );
  const storeBusy = useAppStore((state) => {
    const id = sessionId ?? state.currentSessionId;
    if (id === null) return false;
    return (
      mode === "agent"
        ? state.agentBusy[id]
        : mode === "paper"
          ? state.paperBusy[id]
          : state.scheduleBusy[id]
    ) === true;
  });
  const busy = busyOverride ?? storeBusy;
  const newSession =
    mode === "agent"
      ? newAgentSession
      : mode === "paper"
        ? () => void createPaperSession()
        : () => void createScheduleSession();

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
  const showQuestionNav =
    !readOnly && Boolean(session) && questions.length >= 2;
  /** Changes only when user messages are added, not on every stream delta. */
  const questionSignature = useMemo(
    () => questions.map((question) => question.id).join("|"),
    [questions],
  );
  const timelineCache = useRef<TimelineCache>({ turns: new Map() });
  const timeline = useMemo(
    () => buildTimeline(messages, timelineCache.current),
    [messages],
  );
  // A run flips the busy flag before its first message lands. Remember which
  // turn was on screen at that moment so the previous turn is not treated as
  // the live one and auto-expanded until the new turn actually appears.
  const busyAnchor = useRef<BusyAnchor | null>(null);
  const previousRender = useRef<{
    sessionId: string | null;
    busy: boolean;
  } | null>(null);
  const lastItem = timeline[timeline.length - 1];
  busyAnchor.current = resolveBusyAnchor({
    busy,
    sessionId: session?.id ?? null,
    lastTurnId: lastItem?.kind === "turn" ? lastItem.id : null,
    current: busyAnchor.current,
    previous: previousRender.current,
  });
  previousRender.current = { sessionId: session?.id ?? null, busy };
  // Capture the moment a live run starts so the timer covers the gap from
  // send to first event and stays continuous when pending hands off to the
  // turn's own TurnActivity row.
  const liveRunStart = useRef<{ sessionId: string | null; at: number } | null>(
    null,
  );
  const currentSessionId = session?.id ?? null;
  if (!busy) {
    liveRunStart.current = null;
  } else if (
    liveRunStart.current === null ||
    liveRunStart.current.sessionId !== currentSessionId
  ) {
    liveRunStart.current = { sessionId: currentSessionId, at: Date.now() };
  }
  const liveStartedAt = busy ? liveRunStart.current?.at : undefined;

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
          // height so the last item can scroll clear above it.
          paddingBottom: "calc(var(--composer-height, 0px) + 1.5rem)",
        }}
        className={cn(
          "h-full min-w-0 max-w-full overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-6 sm:px-6",
          showQuestionNav && "md:pr-14",
        )}
      >
      {!session ? (
        <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center gap-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
            {mode === "agent" ? (
              <Terminal className="h-6 w-6" />
            ) : mode === "paper" ? (
              <BookOpen className="h-6 w-6" />
            ) : (
              <CalendarDays className="h-6 w-6" />
            )}
          </div>
          <div>
            <h2 className="text-lg font-semibold">
              {mode === "agent"
                ? "还没有 Code 会话"
                : mode === "paper"
                  ? "还没有论文会话"
                  : "还没有日程会话"}
            </h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {mode === "agent"
                ? "创建会话并绑定一个本机工作区目录。Code 工具都通过本机服务在沙箱内运行。"
                : mode === "paper"
                  ? "创建一个论文会话，开始检索 arXiv、阅读 PDF 并整理论文库。"
                  : "创建一个日程会话，让助手记住你的偏好、安排今天起未来 7 天，并在变化时自动重排。"}
            </p>
          </div>
          {!readOnly ? (
            <Button variant="primary" onClick={newSession}>
              <Plus className="h-4 w-4" />
              新建会话
            </Button>
          ) : null}
        </div>
      ) : !started && !busy ? (
        null
      ) : (
        <div
          ref={contentRef}
          className="mx-auto flex w-full min-w-0 flex-col gap-5 pb-2"
          style={{ maxWidth: "var(--conversation-content-width, 60rem)" }}
        >
          <TimelineRows
            timeline={timeline}
            busy={busy}
            readOnly={readOnly}
            anchoredLastTurnId={busyAnchor.current?.lastTurnId ?? null}
            liveStartedAt={liveStartedAt}
          />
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

