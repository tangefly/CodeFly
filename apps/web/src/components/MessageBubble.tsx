import { memo, useEffect, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  Copy,
  Info,
} from "lucide-react";
import type { ChatMessage } from "../lib/store.js";
import { formatTokens } from "../lib/token-stats.js";
import { cn, formatDuration } from "../lib/utils.js";
import { MarkdownRenderer } from "./MarkdownRenderer.js";
import { ProcessRow } from "./ProcessRow.js";
import { ToolCard } from "./ToolCard.js";
import { Button } from "./ui.js";

function firstLine(text: string): string {
  const index = text.indexOf("\n");
  return (index === -1 ? text : text.slice(0, index)).trim();
}

/**
 * While reasoning streams, the last paragraph is still growing; its first
 * completed paragraph is the most recent stable line to show.
 */
function reasoningSummary(text: string, streaming: boolean): string {
  const blocks = text.split(/\n\s*\n/).filter((block) => block.trim() !== "");
  if (blocks.length === 0) return "";
  const target =
    streaming && blocks.length > 1 ? blocks[blocks.length - 2] : blocks[blocks.length - 1];
  return firstLine(target ?? "").replaceAll("**", "");
}

function UserMessage({ id, text }: { id: string; text: string }) {
  const [copied, setCopied] = useState(false);

  const copy = (): void => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  return (
    <div className="group flex justify-end gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={copied ? "已复制消息" : "复制消息"}
        title={copied ? "已复制" : "复制消息"}
        onClick={copy}
        className="mt-1 h-6 w-6 shrink-0 text-muted-foreground/70 opacity-100 transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
      >
        {copied ? (
          <Check className="h-3 w-3 text-primary" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </Button>
      <div
        data-user-message-id={id}
        className="max-w-[86%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary/10 px-3.5 py-2 text-[14px] leading-6 text-foreground"
      >
        {text}
      </div>
    </div>
  );
}

function ReasoningBlock({
  text,
  streaming,
  tokens,
}: {
  text: string;
  streaming: boolean;
  tokens?: number;
}) {
  const [open, setOpen] = useState(streaming);

  useEffect(() => {
    setOpen(streaming);
  }, [streaming]);

  const summary = reasoningSummary(text, streaming);

  return (
    <ProcessRow
      icon={<Brain className="h-3.5 w-3.5" />}
      title={streaming ? "正在思考" : "思考"}
      summary={summary}
      suffix={
        tokens !== undefined && tokens > 0 ? (
          <span>{formatTokens(tokens)} tok</span>
        ) : undefined
      }
      status={streaming ? "running" : undefined}
      open={open}
      expandable
      onToggle={() => setOpen((value) => !value)}
    >
      <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-[12.5px] leading-6 text-muted-foreground/85">
        {text.trim() !== "" ? text : "等待模型输出…"}
      </div>
    </ProcessRow>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  actions = true,
}: {
  message: ChatMessage;
  /** Intermediate process steps hide the hover action row. */
  actions?: boolean;
}) {
  if (message.kind === "tool") {
    return <ToolCard message={message} />;
  }

  if (message.kind === "system") {
    return (
      <div className="flex justify-center py-0.5">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/25 px-3 py-1 text-[11px] text-muted-foreground">
          <Info className="h-3 w-3" />
          {message.text}
        </div>
      </div>
    );
  }

  if (message.kind === "user") {
    return <UserMessage id={message.id} text={message.text} />;
  }

  const hasReasoning = Boolean(message.reasoning?.trim());

  // A tool-call-only assistant step has no prose; the tool rows below carry
  // the useful content. Keep it visible when it has reasoning worth showing.
  if (
    !message.text &&
    !message.streaming &&
    message.toolCalls?.length &&
    !hasReasoning
  ) {
    return null;
  }

  return (
    <div className="group flex min-w-0 flex-col gap-1">
      {hasReasoning ? (
        <ReasoningBlock
          text={message.reasoning ?? ""}
          streaming={message.streaming}
          tokens={message.usage?.reasoningTokens}
        />
      ) : null}
      {message.text ? (
        <MarkdownRenderer text={message.text} streaming={message.streaming} />
      ) : message.streaming ? (
        <div className="flex items-center gap-1.5 py-1">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary/80" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary/60 [animation-delay:120ms]" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary/40 [animation-delay:240ms]" />
        </div>
      ) : hasReasoning ? null : message.error ? null : (
        <p className="py-0.5 text-xs text-muted-foreground/60">
          {message.cancelled ? "生成已停止" : "（空响应）"}
        </p>
      )}
      {message.error ? (
        <div className="flex items-start gap-1.5 py-0.5 text-[12px] leading-5 text-danger/90">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            <span className="font-medium">回复失败</span>
            <span className="mx-1.5 text-danger/40">·</span>
            {message.error}
          </span>
        </div>
      ) : null}
      {message.cancelled && !message.streaming && message.text ? (
        <p className="text-[11px] text-muted-foreground/60">生成已停止</p>
      ) : null}
      {actions ? <AssistantActions message={message} /> : null}
    </div>
  );
});

function AssistantActions({ message }: { message: Extract<ChatMessage, { kind: "assistant" }> }) {
  const [copied, setCopied] = useState(false);
  if (message.streaming) return null;
  const text = message.text;
  if (text.trim() === "") return null;

  const copy = (): void => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  return (
    <div className="flex h-5 items-center gap-2 opacity-100 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
      <Button
        variant="ghost"
        size="icon"
        aria-label={copied ? "已复制回复" : "复制回复"}
        title={copied ? "已复制" : "复制回复"}
        onClick={copy}
        className="h-5 w-5 text-muted-foreground/70"
      >
        {copied ? (
          <Check className="h-3 w-3 text-primary" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </Button>
      {message.durationMs !== undefined ? (
        <span className="font-mono text-[10px] text-muted-foreground/45">
          {formatDuration(message.durationMs)}
        </span>
      ) : null}
      {message.usage?.totalTokens !== undefined ? (
        <span className={cn("font-mono text-[10px] text-muted-foreground/45")}>
          {formatTokens(message.usage.totalTokens)} tok
        </span>
      ) : null}
    </div>
  );
}
