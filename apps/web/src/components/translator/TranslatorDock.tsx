import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TranslateInput, TranslationEvent } from "@codefly/protocol";
import {
  ArrowRight,
  Check,
  Copy,
  Languages,
  Loader2,
  Minimize2,
  PictureInPicture2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useAppStore } from "../../lib/store.js";
import { isAbortError, streamSse } from "../../lib/sse.js";
import {
  openDocumentPip,
  supportsDocumentPip,
  type PipSession,
} from "../../lib/document-pip.js";
import { cn } from "../../lib/utils.js";
import { Button } from "../ui.js";

type Target = TranslateInput["target"];

const TARGET_KEY = "codefly.translator.target";
/** Mirrors translateSchema's limit so the UI can explain it before POSTing. */
const MAX_TRANSLATE_CHARS = 20_000;
/** Delay before an open dock folds into the ball after the pointer leaves. */
const AUTO_COLLAPSE_MS = 500;
/** Hover-intent delay before the ball expands back into the dock. */
const BALL_HOVER_MS = 120;

function readTarget(): Target {
  try {
    return localStorage.getItem(TARGET_KEY) === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

/**
 * Floating translation assistant for paper reading. The edge tab opens a
 * Document Picture-in-Picture window when available so it stays above other
 * tabs and apps; otherwise it opens an in-page dock that folds into a ball
 * when the pointer leaves and expands again when the pointer approaches.
 */
export function TranslatorDock() {
  const mode = useAppStore((state) => state.mode);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const openLlmSettings = useAppStore((state) => state.openLlmSettings);
  const notify = useAppStore((state) => state.notify);

  const [canDetach] = useState(() => supportsDocumentPip());
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>(readTarget);
  const [text, setText] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [detaching, setDetaching] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  /** Tracks whether the dock was last folded into the floating ball. */
  const [ball, setBall] = useState(false);

  const pipRef = useRef<PipSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const collapseTimer = useRef<number | undefined>(undefined);
  const expandTimer = useRef<number | undefined>(undefined);
  const focusOnOpenRef = useRef(false);

  const ready = Boolean(llmSettings?.configured);
  const inPaper = mode === "paper";
  const detached = pipWindow !== null;

  const clearCollapseTimer = (): void => {
    window.clearTimeout(collapseTimer.current);
    collapseTimer.current = undefined;
  };

  const clearExpandTimer = (): void => {
    window.clearTimeout(expandTimer.current);
    expandTimer.current = undefined;
  };

  const handlePipClosed = useCallback((): void => {
    pipRef.current?.dispose();
    pipRef.current = null;
    setPipWindow(null);
    setOpen(false);
    setBall(false);
  }, []);

  /** Explicit close: tear down the detached window and return to the tab. */
  const collapse = (): void => {
    clearCollapseTimer();
    clearExpandTimer();
    const session = pipRef.current;
    pipRef.current = null;
    if (session) {
      session.dispose();
      session.window.close();
      setPipWindow(null);
    }
    setOpen(false);
    setBall(false);
  };

  /** Open the dock from the tab or the ball; only explicit actions focus it. */
  const openPanel = (focus: boolean): void => {
    clearCollapseTimer();
    clearExpandTimer();
    setBall(false);
    if (focus) {
      if (open) {
        textareaRef.current?.focus();
      } else {
        focusOnOpenRef.current = true;
      }
    }
    setOpen(true);
  };

  /** Pointer left the open dock: fold into the ball after a short grace period. */
  const scheduleCollapse = (): void => {
    if (detached) return;
    clearCollapseTimer();
    collapseTimer.current = window.setTimeout(() => {
      collapseTimer.current = undefined;
      if (pipRef.current) return;
      setOpen(false);
      setBall(true);
    }, AUTO_COLLAPSE_MS);
  };

  const hoverBall = (): void => {
    clearCollapseTimer();
    clearExpandTimer();
    expandTimer.current = window.setTimeout(() => {
      expandTimer.current = undefined;
      openPanel(false);
    }, BALL_HOVER_MS);
  };

  const leaveBall = (): void => {
    clearExpandTimer();
  };

  const stop = (): void => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setStreaming(false);
  };

  const changeTarget = (next: Target): void => {
    setTarget(next);
    try {
      localStorage.setItem(TARGET_KEY, next);
    } catch {
      // Persistence is optional.
    }
  };

  const runTranslate = async (value?: string): Promise<void> => {
    const source = (value ?? text).trim();
    if (source === "" || abortRef.current !== null) return;
    if (source.length > MAX_TRANSLATE_CHARS) {
      setError(
        `单次最多翻译 ${MAX_TRANSLATE_CHARS.toLocaleString()} 个字符，请分段粘贴。`,
      );
      return;
    }
    if (!ready) {
      openLlmSettings();
      collapse();
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setError(null);
    setResult("");
    setCopied(false);

    const body: TranslateInput = { text: source, target };
    try {
      await streamSse<TranslationEvent>({
        url: "/api/translate",
        method: "POST",
        body,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "translation.delta") {
            setResult((current) => current + event.data);
          } else if (event.type === "translation.done") {
            setResult(event.text);
          } else {
            setError(event.message);
          }
        },
      });
    } catch (err) {
      if (!isAbortError(err)) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
      }
    }
  };

  const copy = async (): Promise<void> => {
    if (result === "") return;
    try {
      const clipboard = (pipWindow?.navigator ?? navigator).clipboard;
      await clipboard.writeText(result);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify("error", "复制失败，请手动选择译文复制。");
    }
  };

  const detach = async (): Promise<void> => {
    if (detaching) return;
    if (!canDetach) {
      notify("error", "当前浏览器不支持画中画小窗，请使用 Chrome 或 Edge。");
      return;
    }
    if (pipRef.current) {
      pipRef.current.window.focus();
      return;
    }

    clearCollapseTimer();
    clearExpandTimer();
    setDetaching(true);
    try {
      // Must stay in the click turn: requestWindow needs transient activation.
      const session = await openDocumentPip({
        // Prefer the narrowest width; desktop Chrome clamps Document PiP to
        // at least 300×300, so the detached window opens at the browser
        // minimum while the in-page card stays compact at 220px.
        width: 220,
        height: 330,
        title: "翻译助手",
      });
      pipRef.current = session;
      session.window.addEventListener("pagehide", handlePipClosed, {
        once: true,
      });
      focusOnOpenRef.current = true;
      setBall(false);
      setPipWindow(session.window);
      setOpen(true);
    } catch (err) {
      notify(
        "error",
        err instanceof Error ? err.message : "无法打开独立小窗",
      );
      // Falling back to the in-page panel is better than doing nothing when
      // the browser rejects the request (permission, activation, …).
      focusOnOpenRef.current = true;
      setBall(false);
      setOpen(true);
    } finally {
      setDetaching(false);
    }
  };

  /** The edge tab prefers the always-on-top PiP window when available. */
  const openTranslator = (): void => {
    if (canDetach) {
      void detach();
    } else {
      openPanel(true);
    }
  };

  useEffect(() => {
    if (mode !== "paper" && pipWindow === null) {
      setOpen(false);
      setBall(false);
    }
  }, [mode, pipWindow]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 96)}px`;
  }, [text, open, pipWindow]);

  useEffect(() => {
    if (!open && pipWindow === null) return;
    if (!focusOnOpenRef.current) return;
    focusOnOpenRef.current = false;
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open, pipWindow]);

  useEffect(() => {
    if (!streaming) return;
    const element = resultRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [result, streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      const session = pipRef.current;
      pipRef.current = null;
      session?.dispose();
      session?.window.close();
      window.clearTimeout(copiedTimer.current);
      window.clearTimeout(collapseTimer.current);
      window.clearTimeout(expandTimer.current);
    };
  }, []);

  if (!inPaper && !detached) return null;

  const panel = (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-card text-foreground",
        detached
          ? ""
          : "cf-dock-expand origin-right rounded-l-xl border border-r-0 border-blue-200/70 shadow-2xl dark:border-blue-400/15",
      )}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          collapse();
        }
      }}
    >
      <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-blue-100 bg-gradient-to-r from-blue-50 via-white to-blue-50/60 px-2.5 dark:border-blue-400/10 dark:from-blue-400/10 dark:via-transparent dark:to-blue-400/[0.04]">
        <Languages className="h-3.5 w-3.5 shrink-0 text-blue-500 dark:text-blue-300" />
        <p className="min-w-0 flex-1 truncate text-xs font-semibold">翻译助手</p>
        {detached ? (
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:bg-blue-100/70 hover:text-blue-700 dark:hover:bg-blue-400/15 dark:hover:text-blue-200"
            title="收回并折叠"
            aria-label="收回并折叠"
            onClick={collapse}
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:bg-blue-100/70 hover:text-blue-700 dark:hover:bg-blue-400/15 dark:hover:text-blue-200"
              disabled={!canDetach || detaching}
              title={
                canDetach
                  ? "独立为始终置顶的小窗"
                  : "当前浏览器不支持画中画小窗（需 Chrome / Edge）"
              }
              aria-label="独立小窗"
              onClick={() => void detach()}
            >
              {detaching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PictureInPicture2 className="h-3.5 w-3.5" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:bg-blue-100/70 hover:text-blue-700 dark:hover:bg-blue-400/15 dark:hover:text-blue-200"
              title="折叠"
              aria-label="折叠翻译助手"
              onClick={collapse}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2">
        {!ready ? (
          <div className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5 text-[10px] leading-4 text-warning">
            <span className="min-w-0 flex-1">
              尚未配置模型，翻译助手无法工作。
            </span>
            <button
              type="button"
              onClick={() => {
                openLlmSettings();
                collapse();
              }}
              className="shrink-0 hover:text-warning/80"
            >
              去配置
            </button>
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={text}
          rows={2}
          spellCheck={false}
          disabled={!ready}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void runTranslate();
            }
          }}
          placeholder="粘贴或输入需要翻译的段落…"
          className="max-h-24 min-h-[60px] w-full shrink-0 resize-none rounded-md border border-blue-200/70 bg-blue-50/50 px-2 py-1.5 text-[12px] leading-5 text-foreground placeholder:text-muted-foreground/50 focus:border-blue-400/60 focus:ring-1 focus:ring-blue-300/30 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:border-blue-400/15 dark:bg-blue-400/[0.06] dark:focus:border-blue-400/40"
        />

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            title="点击切换翻译方向"
            aria-label={
              target === "zh"
                ? "当前方向：英文到中文，点击切换"
                : "当前方向：中文到英文，点击切换"
            }
            onClick={() => changeTarget(target === "zh" ? "en" : "zh")}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-blue-200/70 bg-blue-50 px-2 text-[10px] font-medium text-blue-700 transition-colors hover:bg-blue-100/80 dark:border-blue-400/20 dark:bg-blue-400/10 dark:text-blue-200 dark:hover:bg-blue-400/15"
          >
            <span>{target === "zh" ? "EN" : "中"}</span>
            <ArrowRight className="h-3 w-3 text-blue-500/70 dark:text-blue-300/70" />
            <span>{target === "zh" ? "中" : "EN"}</span>
          </button>
          <div className="ml-auto">
            {streaming ? (
              <Button
                size="sm"
                variant="primary"
                className="h-7 border border-blue-200/80 bg-blue-100/70 px-2.5 text-[11px] text-blue-700 shadow-none hover:bg-blue-200/60 dark:border-blue-400/20 dark:bg-blue-400/15 dark:text-blue-200 dark:hover:bg-blue-400/25"
                onClick={stop}
              >
                <Square className="h-3 w-3" fill="currentColor" />
                停止
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                className="h-7 border border-blue-200/80 bg-blue-100/70 px-2.5 text-[11px] text-blue-700 shadow-none hover:bg-blue-200/60 dark:border-blue-400/20 dark:bg-blue-400/15 dark:text-blue-200 dark:hover:bg-blue-400/25"
                title={
                  ready
                    ? "翻译（Ctrl/⌘ + Enter）"
                    : "请先在设置中配置模型"
                }
                disabled={!ready || text.trim() === ""}
                onClick={() => void runTranslate()}
              >
                <Sparkles className="h-3 w-3" />
                翻译
              </Button>
            )}
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-blue-200/60 bg-gradient-to-b from-blue-50/60 to-transparent dark:border-blue-400/15 dark:from-blue-400/[0.06] dark:to-transparent">
          {result !== "" ? (
            <button
              type="button"
              title={copied ? "已复制" : "复制译文"}
              aria-label={copied ? "已复制" : "复制译文"}
              onClick={() => void copy()}
              className="absolute right-1.5 top-1.5 z-10 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-white/70 hover:text-blue-600 dark:hover:bg-white/10 dark:hover:text-blue-300"
            >
              {copied ? (
                <Check className="h-3 w-3 text-blue-600 dark:text-blue-300" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          ) : null}
          <div
            ref={resultRef}
            className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 pr-7"
          >
            {result === "" ? (
              <p className="text-[11px] leading-5 text-blue-700/45 dark:text-blue-200/40">
                {streaming ? "正在翻译…" : "译文显示在这里。"}
              </p>
            ) : (
              <p className="whitespace-pre-wrap break-words text-[12px] leading-6 text-foreground/90">
                {result}
              </p>
            )}
            {error ? (
              <p className="mt-1.5 rounded border border-danger/30 bg-danger/10 px-2 py-1 text-[10px] leading-4 text-danger">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  if (detached && pipWindow !== null) {
    return createPortal(
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-card text-foreground">
        {panel}
      </div>,
      pipWindow.document.body,
    );
  }

  if (!open && ball) {
    return createPortal(
      // The padded wrapper enlarges the hover target so the ball expands as
      // soon as the pointer gets close, not only when it lands on the circle.
      <div
        className="fixed right-0 top-1/2 z-30 -translate-y-1/2 p-2.5"
        onMouseEnter={hoverBall}
        onMouseLeave={leaveBall}
      >
        <button
          type="button"
          title="翻译助手（靠近展开）"
          aria-label="展开翻译助手"
          onClick={() => openPanel(true)}
          className="cf-ball-in flex h-10 w-10 items-center justify-center rounded-full border border-blue-200/80 bg-gradient-to-br from-white to-blue-50 text-blue-500 shadow-lg shadow-blue-500/15 ring-1 ring-white/70 backdrop-blur transition-all duration-200 hover:scale-105 hover:border-blue-300 hover:text-blue-600 active:scale-95 focus-visible:ring-2 focus-visible:ring-blue-400/60 focus-visible:outline-none dark:border-blue-400/25 dark:from-[#172a47] dark:to-[#122036] dark:text-blue-300 dark:shadow-black/40 dark:ring-white/5 dark:hover:border-blue-400/40 dark:hover:text-blue-200"
        >
          <Languages className="h-[18px] w-[18px]" />
        </button>
      </div>,
      document.body,
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        title={canDetach ? "翻译助手（独立小窗）" : "翻译助手"}
        aria-label={canDetach ? "打开翻译助手独立小窗" : "打开翻译助手"}
        disabled={detaching}
        onClick={openTranslator}
        className="fixed right-0 top-1/2 z-30 flex -translate-y-1/2 items-center rounded-l-lg border border-r-0 border-blue-200/80 bg-blue-50/95 px-1.5 py-2.5 text-blue-600 shadow-lg backdrop-blur transition-colors hover:bg-blue-100 hover:text-blue-700 dark:border-blue-400/20 dark:bg-[#122036]/95 dark:text-blue-300 dark:hover:bg-[#172a47]"
      >
        {detaching ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Languages className="h-3.5 w-3.5" />
        )}
      </button>
    );
  }

  return createPortal(
    <div
      className="fixed right-0 top-1/2 z-40 h-[min(70dvh,330px)] w-[min(92vw,220px)] -translate-y-1/2"
      onMouseEnter={clearCollapseTimer}
      onMouseLeave={scheduleCollapse}
    >
      {panel}
    </div>,
    document.body,
  );
}
