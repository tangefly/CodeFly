import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

/** Floor for a dragged content width. */
const CONTENT_MIN = 480;
/** Horizontal room reserved for both handles and their safe edge zones. */
const CONTENT_EDGE_BUDGET = 128;
/** Default message column width; matches the 60rem CSS cap. */
const CONTENT_DEFAULT = 960;
/** Shared by every conversation mode; retain the existing chat key. */
const WIDTH_PREF_KEY = "codefly.chat.contentWidth";

function readWidthPreference(): number | null {
  try {
    const stored = localStorage.getItem(WIDTH_PREF_KEY);
    if (stored === null) return null;
    const value = Number(stored);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Clamps a content width to the usable range. Without a stored preference the
 * default mirrors the CSS fallback: 60rem capped by the column minus its
 * horizontal padding.
 */
function resolveContentWidth(
  columnWidth: number,
  preference: number | null,
): number {
  const max = Math.max(CONTENT_MIN, columnWidth - CONTENT_EDGE_BUDGET);
  if (preference !== null) {
    return Math.min(Math.max(preference, CONTENT_MIN), max);
  }
  return Math.min(CONTENT_DEFAULT, Math.max(CONTENT_MIN, columnWidth - 48));
}

type HandleSide = "left" | "right";

interface WidthHandleProps {
  side: HandleSide;
  host: HTMLDivElement;
  onStart: () => number;
  onDrag: (width: number) => void;
  onCommit: (width: number) => void;
  onEnd: () => void;
}

/**
 * One col-resize strip flanking a centered conversation column. Dragging it
 * publishes the new content width through `--conversation-content-width`; the
 * column stays centered while dragging, so one pixel of pointer travel changes
 * the width by two.
 */
function WidthHandle({
  side,
  host,
  onStart,
  onDrag,
  onCommit,
  onEnd,
}: WidthHandleProps) {
  const dragging = useRef(false);
  const width = useRef(0);
  const origin = useRef(0);
  const latest = useRef(0);
  const applied = useRef(0);
  const frame = useRef<number | null>(null);
  const callbacks = useRef({ onStart, onDrag, onCommit, onEnd });
  callbacks.current = { onStart, onDrag, onCommit, onEnd };

  const cancelFrame = (): void => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  };

  const outwardWidth = (): number => {
    const dx = latest.current - applied.current;
    applied.current = latest.current;
    const outward = side === "right" ? dx : -dx;
    width.current += outward * 2;
    return width.current;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    origin.current = event.clientX;
    latest.current = event.clientX;
    applied.current = event.clientX;
    width.current = callbacks.current.onStart();
    dragging.current = true;
    document.body.style.cursor = "col-resize";
    event.currentTarget.toggleAttribute("data-dragging", true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--conversation-handle-pointer-y",
      `${event.clientY - box.top}px`,
    );
    latest.current = event.clientX;
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null;
      callbacks.current.onDrag(outwardWidth());
    });
  };

  const finish = (
    event: ReactPointerEvent<HTMLDivElement>,
    commit: boolean,
  ): void => {
    if (!dragging.current) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    dragging.current = false;
    event.currentTarget.toggleAttribute("data-dragging", false);
    event.currentTarget.releasePointerCapture(event.pointerId);
    cancelFrame();
    latest.current = event.clientX;
    // A press-only gesture must not overwrite a stored preference with its
    // window-clamped display value.
    if (commit && latest.current !== origin.current) {
      callbacks.current.onCommit(outwardWidth());
    }
    document.body.style.cursor = "";
    callbacks.current.onEnd();
  };

  // The strip overlays the gutter beside the scrollport; forward wheel events
  // so scrolling keeps working while the pointer rests on the handle.
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const scrollport = host.querySelector<HTMLElement>(
      "[data-conversation-scroll]",
    );
    if (!scrollport) return;
    const delta =
      event.deltaMode === 1
        ? event.deltaY * 16
        : event.deltaMode === 2
          ? event.deltaY * scrollport.clientHeight
          : event.deltaY;
    scrollport.scrollBy({ top: delta });
  };

  // A mode switch can unmount the handle mid-drag; never strand the cursor.
  useEffect(() => {
    return () => {
      document.body.style.cursor = "";
    };
  }, []);

  return (
    <div
      className="conversation-width-handle z-10 hidden md:block"
      data-side={side}
      data-width-handle={side}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={(event) => finish(event, false)}
      onWheel={onWheel}
    />
  );
}

/**
 * Width controls for a conversation column: two draggable strips that resize
 * the content column and the composer together through
 * `--conversation-content-width`, following deepseek-harness's pointer-events
 * approach. Every mode shares WIDTH_PREF_KEY, so a drag in one mode applies
 * the same width when another mode is opened.
 */
export function ConversationWidthControls({
  host,
}: {
  host: HTMLDivElement | null;
}) {
  const publish = useCallback((): void => {
    if (!host) return;
    const preference = readWidthPreference();
    if (preference === null) {
      host.style.removeProperty("--conversation-content-width");
      return;
    }
    host.style.setProperty(
      "--conversation-content-width",
      `${resolveContentWidth(host.offsetWidth, preference)}px`,
    );
  }, [host]);

  useLayoutEffect(() => {
    if (!host) return;
    publish();
    // Window resizes change the column width, which re-clamps the stored
    // preference; the handles and content follow through the same variable.
    const observer = new ResizeObserver(publish);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host, publish]);

  const onStart = useCallback(
    (): number =>
      host
        ? resolveContentWidth(host.offsetWidth, readWidthPreference())
        : CONTENT_MIN,
    [host],
  );

  const onDrag = useCallback(
    (width: number): void => {
      if (!host) return;
      host.style.setProperty(
        "--conversation-content-width",
        `${resolveContentWidth(host.offsetWidth, width)}px`,
      );
    },
    [host],
  );

  const onCommit = useCallback(
    (width: number): void => {
      if (!host) return;
      try {
        localStorage.setItem(
          WIDTH_PREF_KEY,
          `${resolveContentWidth(host.offsetWidth, width)}`,
        );
      } catch {
        // Storage failures only cost persistence, not the current width.
      }
    },
    [host],
  );

  if (!host) return null;
  return (
    <>
      <WidthHandle
        side="left"
        host={host}
        onStart={onStart}
        onDrag={onDrag}
        onCommit={onCommit}
        onEnd={publish}
      />
      <WidthHandle
        side="right"
        host={host}
        onStart={onStart}
        onDrag={onDrag}
        onCommit={onCommit}
        onEnd={publish}
      />
    </>
  );
}