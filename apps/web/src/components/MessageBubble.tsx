import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ChatImage } from "@codefly/protocol";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
} from "lucide-react";
import {
  selectCurrentAgentSession,
  useAppStore,
  type ChatMessage,
} from "../lib/store.js";
import { formatTokens } from "../lib/token-stats.js";
import { cn, formatDuration } from "../lib/utils.js";
import { ImageGallery } from "./ImageGallery.js";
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

/** User messages longer than this many lines collapse until expanded. */
const USER_MESSAGE_COLLAPSE_LINES = 6;
/** Matches the bubble's `leading-6` line height (1.5rem = 24px). */
const USER_MESSAGE_LINE_HEIGHT = 24;
/**
 * Fades out only the bottom of a collapsed message's text. Applied as a mask
 * on the text layer, so the bubble's own background and rounded edge stay
 * crisp instead of dissolving into the page.
 */
const USER_MESSAGE_FADE_MASK =
  "linear-gradient(to bottom, black calc(100% - 40px), transparent 100%)";

function UserMessage({
  id,
  text,
  images = [],
}: {
  id: string;
  text: string;
  images?: readonly ChatImage[];
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // Detect whether the wrapped text exceeds the collapsed height; re-check
  // when the bubble width changes. scrollHeight stays the full content
  // height in both states, so the check is valid while expanded too.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const clampHeight = USER_MESSAGE_COLLAPSE_LINES * USER_MESSAGE_LINE_HEIGHT;
    const check = (): void => {
      setOverflowing(el.scrollHeight > clampHeight + 1);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  const copy = (): void => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const collapsed = overflowing && !expanded && images.length === 0;
  const hasText = text.trim() !== "";

  return (
    <div className="group flex justify-end gap-1">
      {hasText ? (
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
      ) : null}
      <div className="relative max-w-[86%]">
        {/* Bubble background lives on its own layer so the rounded edge stays
            crisp while only the text fades at the bottom. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl rounded-br-md bg-link/10"
        />
        <div
          ref={contentRef}
          data-user-message-id={id}
          className={cn(
            "relative whitespace-pre-wrap break-words px-3.5 py-2 cf-conversation-text leading-6 text-foreground",
            images.length > 0 && "space-y-2",
            collapsed && "overflow-hidden"
          )}
          style={
            collapsed
              ? {
                  maxHeight: USER_MESSAGE_COLLAPSE_LINES * USER_MESSAGE_LINE_HEIGHT,
                  maskImage: USER_MESSAGE_FADE_MASK,
                  WebkitMaskImage: USER_MESSAGE_FADE_MASK,
                }
              : undefined
          }
        >
          <ImageGallery images={images} />
          {text}
        </div>
        {overflowing && images.length === 0 ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-label={expanded ? "收起消息" : "展开消息"}
            title={expanded ? "收起" : "展开全部"}
            className="absolute bottom-1 left-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            {expanded ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        ) : null}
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
  // Thinking stays folded by default, including while it streams; the user
  // expands it explicitly when they want to read the reasoning.
  const [open, setOpen] = useState(false);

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
      <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words cf-reasoning-text leading-6 text-muted-foreground/85">
        {text.trim() !== "" ? text : "等待模型输出…"}
      </div>
    </ProcessRow>
  );
}

function ConversationMarkdownRenderer({
  text,
  streaming,
  readOnly = false,
}: {
  text: string;
  streaming?: boolean;
  readOnly?: boolean;
}) {
  // Only the presence of a Code session matters; subscribing to the session
  // object would re-render every assistant bubble on title/status updates.
  const hasAgentSession = useAppStore(
    (state) => selectCurrentAgentSession(state) !== null,
  );
  const openFileViewer = useAppStore((state) => state.openFileViewer);
  const openLocalFile = useCallback(
    (path: string) => {
      if (hasAgentSession && !readOnly) {
        openFileViewer({ path, type: "file" });
      }
    },
    [hasAgentSession, openFileViewer, readOnly],
  );
  const onLocalFileOpen =
    hasAgentSession && !readOnly ? openLocalFile : undefined;

  return (
    <MarkdownRenderer
      text={text}
      streaming={streaming}
      onLocalFileOpen={onLocalFileOpen}
    />
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  actions = true,
  readOnly = false,
}: {
  message: ChatMessage;
  /** Intermediate process steps hide the hover action row. */
  actions?: boolean;
  /** Disables session-dependent file and child-session actions. */
  readOnly?: boolean;
}) {
  if (message.kind === "tool") {
    return <ToolCard message={message} readOnly={readOnly} />;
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
    return (
      <UserMessage
        id={message.id}
        text={message.text}
        images={message.images}
      />
    );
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
        <ConversationMarkdownRenderer
          text={message.text}
          streaming={message.streaming}
          readOnly={readOnly}
        />
      ) : message.streaming ? null : hasReasoning ? null : message.error ? null : (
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
