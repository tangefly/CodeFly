import {
  useCallback,
  useEffect,
  useRef,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

/** Distance from the bottom under which the view counts as staying on it. */
const STICK_THRESHOLD_PX = 48;
const TOUCH_DETACH_PX = 6;

export interface StickToBottomHandlers {
  onScroll: () => void;
  onWheel: (event: ReactWheelEvent<HTMLDivElement>) => void;
  onTouchStart: (event: ReactTouchEvent<HTMLDivElement>) => void;
  onTouchMove: (event: ReactTouchEvent<HTMLDivElement>) => void;
  onTouchEnd: () => void;
}

/**
 * Keeps a message list glued to its newest output while the user is at the
 * bottom, and stops following as soon as they scroll up. Reaching the bottom
 * again — by wheel, scrollbar, keyboard or momentum — resumes following.
 *
 * Following is re-applied when the content itself changes height, not just
 * when a message is added: streamed text, loaded images and folding panels all
 * grow the list without a message update, and without this the view drifts
 * above the newest line while still "stuck".
 */
export function useStickToBottom(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  /** Whether the scrollable content is mounted (the empty state has none). */
  active: boolean,
): {
  handlers: StickToBottomHandlers;
  /** Pin to the newest content and keep following it. */
  stickToBottom: () => void;
  /** Stop following until the user scrolls back down. */
  release: () => void;
} {
  const stuck = useRef(true);
  const lastScrollTop = useRef(0);
  const lastScrollHeight = useRef(0);
  const frame = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const pin = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    lastScrollTop.current = element.scrollTop;
    lastScrollHeight.current = element.scrollHeight;
  }, [scrollRef]);

  const schedulePin = useCallback(() => {
    if (!stuck.current || frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      if (stuck.current) pin();
    });
  }, [pin]);

  const stickToBottom = useCallback(() => {
    stuck.current = true;
    pin();
  }, [pin]);

  const release = useCallback(() => {
    const element = scrollRef.current;
    if (element && element.scrollHeight > element.clientHeight + 1) {
      stuck.current = false;
    }
  }, [scrollRef]);

  useEffect(() => {
    if (!active) return;
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;
    // Content height changes (streaming text, images, folding panels) must
    // re-pin; so must viewport height changes (window, sidebar, composer).
    const observer = new ResizeObserver(schedulePin);
    observer.observe(content);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, contentRef, scrollRef, schedulePin]);

  useEffect(() => {
    return () => {
      if (frame.current !== null) {
        window.cancelAnimationFrame(frame.current);
        frame.current = null;
      }
      if (scrollFrame.current !== null) {
        window.cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = null;
      }
    };
  }, []);

  const processScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const top = element.scrollTop;
    const height = element.scrollHeight;
    const distance = height - top - element.clientHeight;
    const movedUp = top < lastScrollTop.current;
    // A folding panel above the viewport shrinks the content, so the browser
    // clamps scrollTop. That is not the user scrolling up; without this check
    // the first fold of a run silently switches auto-follow off.
    const clampedByShrink = height < lastScrollHeight.current && distance <= 1;
    if (movedUp && !clampedByShrink) {
      // Upward movement always detaches, even by a sub-pixel amount close to
      // the bottom; otherwise one wheel notch would immediately re-stick.
      stuck.current = false;
    } else if (top > lastScrollTop.current) {
      // Downward movement re-attaches only when close to the bottom.
      stuck.current = distance <= STICK_THRESHOLD_PX;
    }
    // A neutral event (scrollTop unchanged) is our own scroll-to-bottom echo.
    // Content may have grown since, so the distance check would be misleading;
    // leave the stick state untouched.
    lastScrollTop.current = top;
    lastScrollHeight.current = height;
  }, [scrollRef]);

  const onScroll = useCallback(() => {
    // Trackpad/wheel scrolling can deliver several scroll events per frame;
    // coalescing avoids repeated scrollHeight/clientHeight layout reads.
    if (scrollFrame.current !== null) return;
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null;
      processScroll();
    });
  }, [processScroll]);

  const onWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      // Wheel-up is explicit user intent: detach before the next streamed
      // delta can snap the viewport back to the bottom.
      if (event.deltaY < 0) release();
    },
    [release],
  );

  const onTouchStart = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      touchStartY.current = event.touches[0]?.clientY ?? null;
    },
    [],
  );

  const onTouchMove = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      const y = event.touches[0]?.clientY;
      if (
        y !== undefined &&
        touchStartY.current !== null &&
        y > touchStartY.current + TOUCH_DETACH_PX
      ) {
        // Dragging the content down means the user is scrolling up.
        release();
      }
    },
    [release],
  );

  const onTouchEnd = useCallback(() => {
    touchStartY.current = null;
  }, []);

  return {
    handlers: { onScroll, onWheel, onTouchStart, onTouchMove, onTouchEnd },
    stickToBottom,
    release,
  };
}
