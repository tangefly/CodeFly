import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  BookOpen,
  CalendarDays,
  Plus,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import type {
  AgentSession,
  PaperSession,
  ScheduleSession,
} from "@codefly/protocol";
import {
  selectCurrentMessages,
  selectCurrentSession,
  useAppStore,
  type AssistantMessage,
  type ChatMessage,
  type UserMessage,
} from "../../lib/store.js";
import { cn } from "../../lib/utils.js";
import { MessageBubble } from "../MessageBubble.js";
import { TurnActivity } from "../TurnActivity.js";
import { Button } from "../ui.js";

const EMPTY: ChatMessage[] = [];

type TimelineItem =
  | { kind: "message"; message: ChatMessage }
  | {
      kind: "turn";
      id: string;
      activity: ChatMessage[];
      answer?: AssistantMessage;
    };

/**
 * Splits the flat message list into turns. Everything the model did between
 * the user's question and its final answer (tool-call steps, tool results,
 * reasoning) becomes one foldable activity group; the final answer — the last
 * assistant message that requested no tools — stays visible.
 */
function buildTimeline(messages: ChatMessage[]): TimelineItem[] {
  const items: TimelineItem[] = [];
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
    let answer =
      answerIndex >= 0 && run[answerIndex]?.kind === "assistant"
        ? (run[answerIndex] as AssistantMessage)
        : undefined;
    const activity = run.filter((_, cursor) => cursor !== answerIndex);
    const hasTools = activity.some((entry) => entry.kind === "tool");

    if (!hasTools) {
      for (const entry of run) items.push({ kind: "message", message: entry });
      continue;
    }

    // The final reasoning happens just before the visible answer, so it
    // belongs to the work process too: keep only the answer text below the
    // disclosure, and append the reasoning as the process's last step.
    if (
      answer !== undefined &&
      answer.text.trim() !== "" &&
      answer.reasoning?.trim()
    ) {
      const reasoningStep: AssistantMessage = {
        ...answer,
        id: `${answer.id}__process`,
        text: "",
        toolCalls: undefined,
        error: undefined,
        cancelled: false,
      };
      answer = { ...answer, reasoning: undefined };
      activity.push(reasoningStep);
    }

    items.push({
      kind: "turn",
      id: activity[0]?.id ?? run[0]!.id,
      activity,
      answer,
    });
  }

  return items;
}

/** Distance from the bottom under which scrolling down re-attaches. */
const STICK_THRESHOLD_PX = 48;
const TOUCH_DETACH_PX = 6;

export function AgentTimeline({
  mode = "agent",
}: {
  mode?: "agent" | "paper" | "schedule";
} = {}) {
  const session = useAppStore(
    (state): AgentSession | PaperSession | ScheduleSession | null => {
      const current = selectCurrentSession(state);
      return current !== null && current.kind === mode ? current : null;
    },
  );
  const messages = useAppStore(selectCurrentMessages) ?? EMPTY;
  const newAgentSession = useAppStore((state) => state.newAgentSession);
  const createPaperSession = useAppStore((state) => state.createPaperSession);
  const createScheduleSession = useAppStore(
    (state) => state.createScheduleSession,
  );
  const sendAgent = useAppStore((state) => state.sendAgent);
  const sendPaper = useAppStore((state) => state.sendPaper);
  const sendSchedule = useAppStore((state) => state.sendSchedule);
  const openPaperLibrary = useAppStore((state) => state.openPaperLibrary);
  const openSchedulePanel = useAppStore((state) => state.openSchedulePanel);
  const scheduleOverview = useAppStore((state) => state.scheduleOverview);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const setMode = useAppStore((state) => state.setMode);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const busy = useAppStore(
    (state) =>
      state.currentSessionId !== null &&
      (mode === "agent"
        ? state.agentBusy[state.currentSessionId]
        : mode === "paper"
          ? state.paperBusy[state.currentSessionId]
          : state.scheduleBusy[state.currentSessionId]) === true,
  );
  const send =
    mode === "agent"
      ? sendAgent
      : mode === "paper"
        ? sendPaper
        : sendSchedule;
  const newSession =
    mode === "agent"
      ? newAgentSession
      : mode === "paper"
        ? () => void createPaperSession()
        : () => void createScheduleSession();

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const activeFrame = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  /** Last known scrollTop, used to tell upward movement from stream growth. */
  const lastScrollTop = useRef(0);
  const touchStartY = useRef<number | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);

  const questions = useMemo(
    () =>
      messages.filter(
        (message): message is UserMessage =>
          message.kind === "user" && message.text.trim() !== "",
      ),
    [messages],
  );
  const showQuestionNav = Boolean(session) && questions.length >= 2;
  /** Changes only when user messages are added, not on every stream delta. */
  const questionSignature = useMemo(
    () => questions.map((question) => question.id).join("|"),
    [questions],
  );
  const timeline = useMemo(() => buildTimeline(messages), [messages]);

  const updateActiveQuestion = (): void => {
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
      if (scrollFrame.current !== null) {
        window.cancelAnimationFrame(scrollFrame.current);
      }
    };
  }, []);

  useEffect(() => {
    stickToBottom.current = true;
    setActiveQuestionId(null);
    const element = scrollRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
      lastScrollTop.current = element.scrollTop;
    }
    updateActiveQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  useEffect(() => {
    // A new user message was sent: re-attach so the view jumps to the bottom
    // to show the message and the reply as it streams in, even if the user had
    // scrolled up earlier.
    stickToBottom.current = true;
    updateActiveQuestion();
    // The active question depends on node positions, which only change when a
    // user message is added or the viewport scrolls. Streamed assistant text
    // must not force a layout read on every chunk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionSignature]);

  useEffect(() => {
    // Coalesce streamed deltas into one scroll per frame, and re-check the
    // user's intent at frame time so an upward scroll cannot be overridden.
    if (scrollFrame.current === null) {
      scrollFrame.current = window.requestAnimationFrame(() => {
        scrollFrame.current = null;
        const element = scrollRef.current;
        if (!element || !stickToBottom.current) return;
        if (element.scrollTop < lastScrollTop.current) {
          // The compositor can move the viewport before the wheel/scroll
          // handler runs. Treat that upward movement as user intent instead of
          // yanking the viewport back to the bottom.
          stickToBottom.current = false;
          return;
        }
        element.scrollTop = element.scrollHeight;
        lastScrollTop.current = element.scrollTop;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  const detachFromBottom = (): void => {
    const element = scrollRef.current;
    if (element && element.scrollHeight > element.clientHeight + 1) {
      stickToBottom.current = false;
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    // Wheel-up is explicit user intent: detach before the next streamed delta
    // can snap the viewport back to the bottom.
    if (event.deltaY < 0) detachFromBottom();
  };

  const onTouchStart = (event: ReactTouchEvent<HTMLDivElement>): void => {
    touchStartY.current = event.touches[0]?.clientY ?? null;
  };

  const onTouchMove = (event: ReactTouchEvent<HTMLDivElement>): void => {
    const y = event.touches[0]?.clientY;
    if (
      y !== undefined &&
      touchStartY.current !== null &&
      y > touchStartY.current + TOUCH_DETACH_PX
    ) {
      // Dragging the content down means the user is scrolling up.
      detachFromBottom();
    }
  };

  const onTouchEnd = (): void => {
    touchStartY.current = null;
  };

  const onScroll = (): void => {
    const element = scrollRef.current;
    if (!element) return;
    const distance =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    if (element.scrollTop < lastScrollTop.current) {
      // Upward movement always detaches, even by a sub-pixel amount close to
      // the bottom; otherwise one wheel notch would immediately re-stick.
      stickToBottom.current = false;
    } else if (element.scrollTop > lastScrollTop.current) {
      // Downward movement re-attaches only when close to the bottom.
      stickToBottom.current = distance <= STICK_THRESHOLD_PX;
    }
    // A neutral event (scrollTop unchanged) comes from our own programmatic
    // scroll-to-bottom. Content may have grown since, so the distance check
    // would be misleading; leave the stick state untouched.
    lastScrollTop.current = element.scrollTop;
    updateActiveQuestion();
  };

  const jumpToQuestion = (id: string): void => {
    const element = scrollRef.current;
    if (!element) return;
    const target = Array.from(
      element.querySelectorAll<HTMLElement>("[data-user-message-id]"),
    ).find((node) => node.dataset.userMessageId === id);
    if (!target) return;
    stickToBottom.current = false;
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
        onScroll={onScroll}
        onWheel={onWheel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{
          overflowAnchor: "none",
          // The composer floats over this scroll area; reserve its measured
          // height so the last item can scroll clear above it.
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
          <Button variant="primary" onClick={newSession}>
            <Plus className="h-4 w-4" />
            新建会话
          </Button>
        </div>
      ) : messages.length === 0 ? (
        <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary shadow-[0_0_40px_-12px_var(--primary)]">
            {mode === "agent" ? (
              <Zap className="h-6 w-6" />
            ) : mode === "paper" ? (
              <BookOpen className="h-6 w-6" />
            ) : (
              <CalendarDays className="h-6 w-6" />
            )}
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold">
              {mode === "agent"
                ? "本地安全执行，从这里开始"
                : mode === "paper"
                  ? "从 arXiv 到结构化笔记"
                  : "把一周安排明白"}
            </h2>
            <p className="mx-auto max-w-md text-sm leading-6 text-muted-foreground">
              {mode === "agent" ? (
                <>
                  Code 会在本机沙箱（bwrap / Landlock）内运行命令与文件工具，写操作被限制在工作区与{" "}
                  <code className="rounded bg-muted/60 px-1 py-0.5 font-mono text-[11px]">
                    /tmp
                  </code>
                  。默认权限为「工作区内修改」，越界命令需要一次性审批。
                </>
              ) : mode === "paper" ? (
                "论文助手会检索 arXiv、下载并解析 PDF、把阅读笔记和标签整理进全局论文库。它不会执行命令，也不会读写工作区文件。"
              ) : (
                "日程助手会读取你的偏好、约束和任务，按工作时段生成今天起未来 7 天的按天议程；任务没做完时，会把剩余工作推后并重新排期，最后导出图片。"
              )}
            </p>
          </div>
          <div className="grid w-full gap-2 sm:grid-cols-3">
            {mode === "agent" ? (
              <>
                <SuggestionCard
                  icon={<Terminal className="h-4 w-4" />}
                  title="让 Code 看看工作区"
                  hint="列出内容并总结"
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send("请列出当前工作区的内容，并简要总结项目结构。");
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
                <SuggestionCard
                  icon={<Zap className="h-4 w-4" />}
                  title="运行 Node 检查"
                  hint='node -e "console.log(2 ** 100)"'
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send(
                        '运行 node -e "console.log(2 ** 100)" 并告诉我结果。',
                      );
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
                <SuggestionCard
                  icon={<Sparkles className="h-4 w-4" />}
                  title="切换到对话模式"
                  hint={
                    llmSettings?.configured
                      ? `模型：${llmSettings.model}`
                      : "需要先配置模型 API"
                  }
                  onClick={() => setMode("chat")}
                />
              </>
            ) : mode === "paper" ? (
              <>
                <SuggestionCard
                  icon={<BookOpen className="h-4 w-4" />}
                  title="找最新论文"
                  hint="最近一周 cs.CL 的 RAG 论文"
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send(
                        "帮我搜索最近一周 cs.CL 中关于 RAG 的论文，按提交时间排序，并挑 3 篇值得读的列出理由。",
                      );
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
                <SuggestionCard
                  icon={<BookOpen className="h-4 w-4" />}
                  title="打开论文库"
                  hint="标签、阅读状态与笔记"
                  onClick={openPaperLibrary}
                />
                <SuggestionCard
                  icon={<Sparkles className="h-4 w-4" />}
                  title="读一篇论文"
                  hint="先目录，再分节总结"
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send(
                        "找一篇最近高相关的 arXiv 论文，先给我目录，然后分节阅读并写出结构化笔记。",
                      );
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
              </>
            ) : (
              <>
                <SuggestionCard
                  icon={<CalendarDays className="h-4 w-4" />}
                  title="规划这一周"
                  hint="先读偏好，再生成计划"
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send(
                        "帮我规划这一周的安排。先读取我的排期偏好和任务清单；如果偏好还没配置，先问我要工作时段。",
                      );
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
                <SuggestionCard
                  icon={<Sparkles className="h-4 w-4" />}
                  title="记录任务进度"
                  hint="没做完就自动推后"
                  onClick={() => {
                    if (llmSettings?.configured) {
                      void send(
                        "我有一个任务没做完，请帮我记录进度，并把未完成的部分从今天开始重新排期。",
                      );
                    } else {
                      openLlmSettings();
                    }
                  }}
                />
                <SuggestionCard
                  icon={<BookOpen className="h-4 w-4" />}
                  title="打开日程面板"
                  hint="日程、记忆与任务"
                  onClick={openSchedulePanel}
                />
              </>
            )}
          </div>
          {mode === "agent" ? (
            <p className="max-w-md text-[11px] leading-5 text-muted-foreground/70">
              当前会话工作区：
              <span className="ml-1 break-all font-mono text-foreground/70">
                {session.kind === "agent" ? session.workspaceRoot : ""}
              </span>
            </p>
          ) : mode === "paper" ? (
            <p className="max-w-md text-[11px] leading-5 text-muted-foreground/70">
              当前上下文：
              {session.kind === "paper" && session.paperIds.length > 0
                ? `${session.paperIds.length} 篇论文`
                : "尚未添加论文，可以让我先检索 arXiv"}
            </p>
          ) : (
            <p className="max-w-md text-[11px] leading-5 text-muted-foreground/70">
              未来 7 天：
              {scheduleOverview
                ? `${scheduleOverview.rangeStart} ~ ${scheduleOverview.rangeEnd} · ${
                    scheduleOverview.tasks.filter(
                      (task) =>
                        (task.status === "todo" ||
                          task.status === "in_progress") &&
                        task.remainingMinutes > 0,
                    ).length
                  } 项待办 · 偏好${
                    scheduleOverview.preferencesConfigured
                      ? "已配置"
                      : "待配置"
                  }`
                : "正在加载日程数据…"}
            </p>
          )}
        </div>
      ) : (
        <div className="mx-auto flex max-w-[60rem] flex-col gap-5 pb-2">
          {timeline.map((item, index) =>
            item.kind === "message" ? (
              <MessageBubble key={item.message.id} message={item.message} />
            ) : (
              <div key={item.id} className="flex flex-col gap-2">
                <TurnActivity
                  messages={item.activity}
                  final={item.answer}
                  busy={busy && index === timeline.length - 1}
                />
                {item.answer ? (
                  <MessageBubble message={item.answer} />
                ) : null}
              </div>
            ),
          )}
        </div>
      )}
      </div>

      {showQuestionNav ? (
        <nav
          aria-label="用户提问导航"
          className="absolute right-3 top-1/2 z-20 hidden max-h-[70%] -translate-y-1/2 flex-col items-end gap-1 overflow-y-auto overflow-x-hidden py-1 md:flex"
        >
          {questions.map((question, index) => {
            const preview = question.text.replace(/\s+/g, " ").trim();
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
                    ? "border-primary/45 bg-primary/10 text-primary"
                    : "border-border/70 bg-card/90 text-muted-foreground hover:border-primary/35 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[9px] font-medium",
                    active ? "bg-primary/20 text-primary" : "bg-muted/70",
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

function SuggestionCard({
  icon,
  title,
  hint,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group rounded-xl border border-border bg-card/60 p-3 text-left transition-colors hover:border-primary/35 hover:bg-card"
    >
      <span className="flex items-center gap-2 text-xs font-medium text-foreground">
        <span className="text-primary/80">{icon}</span>
        {title}
      </span>
      <span className="mt-2 block truncate font-mono text-[10px] text-muted-foreground/80">
        {hint}
      </span>
    </button>
  );
}
