import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_CONTEXT_WINDOW,
  type ContextUsageBreakdown,
} from "@codefly/protocol";
import {
  selectCurrentMessages,
  useAppStore,
  type ChatMessage,
} from "../lib/store.js";
import { cn } from "../lib/utils.js";
import {
  computeConversationSize,
  computeSessionCost,
  computeSessionUsage,
  formatCost,
  formatSpeed,
  formatTokens,
} from "../lib/token-stats.js";

/** Ring geometry: 14px viewBox, 2px stroke, matching dsh's ContextMeter. */
const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const BREAKDOWN_ROWS = [
  {
    key: "systemTokens",
    label: "系统提示词",
    swatch: "bg-[#94a3b8]",
  },
  {
    key: "toolsTokens",
    label: "工具定义",
    swatch: "bg-[#8b5cf6] dark:bg-[#a78bfa]",
  },
  {
    key: "messageTokens",
    label: "对话消息",
    swatch: "bg-[#3b82f6] dark:bg-[#60a5fa]",
  },
] as const;

function ContextRatioRing({
  usedTokens,
  contextWindow,
  breakdown,
}: {
  usedTokens: number;
  contextWindow: number;
  breakdown: ContextUsageBreakdown | null;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!(contextWindow > 0) || !Number.isFinite(usedTokens)) return null;
  const rawPercent = Math.max(0, Math.min(100, (usedTokens / contextWindow) * 100));
  const percent = Math.round(rawPercent);
  const dash = (RING_CIRCUMFERENCE * rawPercent) / 100;
  const hint = `上下文已用 ${percent}%（约 ${formatTokens(usedTokens)} / ${formatTokens(contextWindow)} tok）`;
  const ringTone =
    rawPercent >= 90
      ? "text-danger"
      : rawPercent >= 70
        ? "text-warning"
        : "text-link";
  const fillClass =
    rawPercent >= 90
      ? "bg-danger"
      : rawPercent >= 70
        ? "bg-warning"
        : "bg-link";

  // The provider's exact percent sets the bar length; the heuristic
  // breakdown only proportions its segments, matching dsh's ContextMeter.
  const breakdownTotal = breakdown
    ? breakdown.systemTokens + breakdown.toolsTokens + breakdown.messageTokens
    : 0;
  const segments =
    breakdown && breakdownTotal > 0
      ? BREAKDOWN_ROWS.map((row) => ({
          key: row.key,
          swatch: row.swatch,
          width: (rawPercent * breakdown[row.key]) / breakdownTotal,
        })).filter((segment) => segment.width > 0)
      : [{ key: "total", swatch: fillClass, width: rawPercent }];

  return (
    <span ref={rootRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={hint}
        title={hint}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-5 items-center gap-1.5 rounded-md px-1 font-mono text-[11px] leading-4 transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
          open ? "bg-muted/50 text-foreground" : "text-muted-foreground/70",
        )}
      >
        <svg
          viewBox="0 0 14 14"
          width="14"
          height="14"
          aria-hidden="true"
          className={cn("shrink-0", ringTone)}
        >
          <circle
            cx="7"
            cy="7"
            r={RING_RADIUS}
            fill="none"
            stroke="var(--border)"
            strokeWidth="2"
          />
          {rawPercent > 0 ? (
            <circle
              cx="7"
              cy="7"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${dash} ${RING_CIRCUMFERENCE}`}
              transform="rotate(-90 7 7)"
            />
          ) : null}
        </svg>
        <span className="tabular-nums">{percent}%</span>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="上下文用量"
          className="cf-fade-up absolute bottom-full right-0 z-30 mb-1.5 w-[min(264px,calc(100vw-24px))] rounded-xl border border-border bg-card p-3 text-left text-xs leading-5 text-muted-foreground shadow-2xl"
        >
          <div className="flex items-center gap-1.5">
            <span>上下文已用</span>
            <span className="font-medium text-foreground">{percent}%</span>
            <span className="ml-auto font-medium tabular-nums text-foreground/90">
              ~{formatTokens(usedTokens)} / {formatTokens(contextWindow)}
            </span>
          </div>
          <div className="mb-3 mt-2.5 flex h-1 gap-px overflow-hidden rounded-full bg-muted">
            {segments.map((segment) => (
              <div
                key={segment.key}
                className={cn("h-full min-w-[2px] rounded-[1px]", segment.swatch)}
                style={{ width: `${segment.width}%` }}
              />
            ))}
          </div>
          {breakdown ? (
            <dl className="mt-1.5 space-y-0.5">
              {BREAKDOWN_ROWS.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-3 py-0.5"
                >
                  <dt className="flex items-center gap-1.5">
                    <span
                      className={cn("h-2 w-2 rounded-[2px]", row.swatch)}
                      aria-hidden="true"
                    />
                    {row.label}
                  </dt>
                  <dd className="tabular-nums text-foreground/90">
                    ~{formatTokens(breakdown[row.key])}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}

/**
 * Token usage summary shared by the chat and agent composers. In the docked
 * composer the slot keeps a fixed height even before readings arrive so the
 * input card never shifts when usage appears. A compact context-ring sits on
 * the right edge, mirroring dsh's composer context meter.
 */
const EMPTY_MESSAGES: ChatMessage[] = [];

export function UsageBar({
  messages,
  sessionId,
  reserveSpace = false,
  wrapStats = false,
}: {
  /** Explicit messages for embedded views; omit to follow the current session. */
  messages?: ChatMessage[];
  /** Follow a specific session's messages when `messages` is omitted. */
  sessionId?: string;
  reserveSpace?: boolean;
  /** Wrap statistic items in narrow panels while keeping the ring on the right. */
  wrapStats?: boolean;
}) {
  const llmSettings = useAppStore((state) => state.llmSettings);
  const storeMessages = useAppStore((state) => {
    if (messages !== undefined) return undefined;
    return sessionId === undefined
      ? selectCurrentMessages(state)
      : state.messages[sessionId];
  });
  const resolvedMessages = messages ?? storeMessages ?? EMPTY_MESSAGES;
  const sessionUsage = useMemo(
    () => computeSessionUsage(resolvedMessages),
    [resolvedMessages],
  );
  const conversationSize = useMemo(
    () => computeConversationSize(resolvedMessages),
    [resolvedMessages],
  );
  const sessionCost = useMemo(
    () => computeSessionCost(resolvedMessages),
    [resolvedMessages],
  );

  if (!sessionUsage) {
    return reserveSpace ? (
      <div aria-hidden="true" className="mt-1.5 h-5" />
    ) : null;
  }

  const contextWindow =
    llmSettings?.contextWindow ??
    llmSettings?.profiles.find((profile) => profile.active)?.contextWindow ??
    DEFAULT_CONTEXT_WINDOW;
  const contextUsed = sessionUsage.contextTokens ?? conversationSize.tokens;

  return (
    <div
      className={cn(
        "mt-1.5 flex gap-x-3 px-1",
        wrapStats ? "min-h-5 items-start" : "h-5 items-center",
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-x-3 whitespace-nowrap font-mono text-[11px] leading-4 text-muted-foreground/55 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          wrapStats ? "flex-wrap gap-y-1" : "overflow-x-auto",
        )}
      >
        {sessionCost.length > 0 ? (
          <span className="flex shrink-0 items-center gap-x-2">
            <span className="font-sans text-foreground/70">花费</span>
            {sessionCost.map((cost) => (
              <span
                key={cost.currency}
                className="text-foreground/70"
                title="按每次请求发起时的模型定价与空闲时段累计；思考 token 已含在输出中，缓存价自动应用"
              >
                {formatCost(cost.amount, cost.currency)}
              </span>
            ))}
          </span>
        ) : null}
        {contextUsed > 0 ? (
          <span
            className="text-foreground/70"
            title={
              sessionUsage.contextTokens !== null
                ? `${sessionUsage.contextTokens} tokens（最近一次请求实际发送的上下文，含系统提示词、工具定义、历史消息与缓存命中）`
                : `当前会话 ${conversationSize.messages} 条消息，共 ${conversationSize.chars} 字符；尚无实际请求统计，tokens 按字符数估算`
            }
          >
            上下文 {formatTokens(contextUsed)} tok
          </span>
        ) : null}
        {sessionUsage.promptTokens > 0 ? (
          <span
            title={`${sessionUsage.promptTokens} input tokens（本会话所有请求的累计输入，包含缓存命中）`}
          >
            累计输入 {formatTokens(sessionUsage.promptTokens)} tok
          </span>
        ) : null}
        {sessionUsage.completionTokens > 0 ? (
          <span title={`${sessionUsage.completionTokens} completion tokens（本会话累计）`}>
            累计输出 {formatTokens(sessionUsage.completionTokens)} tok
          </span>
        ) : null}
        {sessionUsage.reasoningTokens > 0 ? (
          <span title={`${sessionUsage.reasoningTokens} reasoning tokens（已计入输出）`}>
            思考 {formatTokens(sessionUsage.reasoningTokens)} tok
          </span>
        ) : null}
        {sessionUsage.promptTokens === 0 &&
        sessionUsage.completionTokens === 0 &&
        sessionUsage.totalTokens > 0 ? (
          <span title={`${sessionUsage.totalTokens} total tokens`}>
            合计 {formatTokens(sessionUsage.totalTokens)} tok
          </span>
        ) : null}
        {sessionUsage.speed !== null ? (
          <span title="按最近一次请求的生成阶段耗时计算（不含首 token 延迟）">
            {formatSpeed(sessionUsage.speed)} tok/s
          </span>
        ) : null}
        {sessionUsage.cacheHitRate !== null ? (
          <span title={`${sessionUsage.cachedTokens} cached prompt tokens`}>
            缓存命中 {(sessionUsage.cacheHitRate * 100).toFixed(2)}%
          </span>
        ) : null}
      </div>
      <ContextRatioRing
        usedTokens={contextUsed}
        contextWindow={contextWindow}
        breakdown={sessionUsage.contextBreakdown}
      />
    </div>
  );
}
