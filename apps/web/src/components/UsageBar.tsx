import { useMemo } from "react";
import type { ChatMessage } from "../lib/store.js";
import {
  computeConversationSize,
  computeSessionCost,
  computeSessionUsage,
  formatCost,
  formatSpeed,
  formatTokens,
} from "../lib/token-stats.js";

/**
 * Token usage summary shared by the chat and agent composers. In the docked
 * composer the slot keeps a fixed height even before readings arrive so the
 * input card never shifts when usage appears.
 */
export function UsageBar({
  messages,
  reserveSpace = false,
}: {
  messages: ChatMessage[];
  reserveSpace?: boolean;
}) {
  const sessionUsage = useMemo(
    () => computeSessionUsage(messages),
    [messages],
  );
  const conversationSize = useMemo(
    () => computeConversationSize(messages),
    [messages],
  );
  const sessionCost = useMemo(() => computeSessionCost(messages), [messages]);

  if (!sessionUsage) {
    return reserveSpace ? (
      <div aria-hidden="true" className="mt-1.5 h-5" />
    ) : null;
  }

  return (
    <div className="mt-1.5 flex h-5 items-center gap-x-3 overflow-x-auto whitespace-nowrap px-1 font-mono text-[10px] leading-4 text-muted-foreground/55 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {sessionCost.length > 0 ? (
        <span className="flex shrink-0 items-center gap-x-2">
          <span className="font-sans text-foreground/70">花费</span>
          {sessionCost.map((cost) => (
            <span
              key={cost.currency}
              className="text-foreground/70"
              title="按每次请求完成时所用模型的定价累计；思考 token 已含在输出中，缓存与空闲时段折扣会自动应用"
            >
              {formatCost(cost.amount, cost.currency)}
            </span>
          ))}
        </span>
      ) : null}
      {conversationSize.messages > 0 ? (
        <span
          className="text-foreground/70"
          title={`当前会话 ${conversationSize.messages} 条消息，共 ${conversationSize.chars} 字符；tokens 按字符数估算，仅供参考`}
        >
          上下文 {formatTokens(conversationSize.tokens)} tok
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
  );
}
