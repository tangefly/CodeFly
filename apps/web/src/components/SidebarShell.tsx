import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  useSidebarLayout,
} from "../lib/sidebar-layout.js";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";

/**
 * Shared sidebar frame: mobile drawer, drag-to-resize right edge on desktop,
 * and persisted collapse state. Each mode only supplies its own content.
 */
export function SidebarShell({ children }: { children: ReactNode }) {
  const open = useAppStore((state) => state.ui.sidebarOpen);
  const close = useAppStore((state) => state.closeSidebar);
  const width = useSidebarLayout((state) => state.width);
  const setWidth = useSidebarLayout((state) => state.setWidth);
  const asideRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    latest: number;
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(
    () => () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    },
    [],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const aside = asideRef.current;
    if (!aside) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startWidth: aside.offsetWidth,
      latest: event.clientX,
      moved: false,
    };
    setDragging(true);
    event.currentTarget.toggleAttribute("data-dragging", true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--sidebar-handle-pointer-y",
      `${event.clientY - rect.top}px`,
    );
    drag.latest = event.clientX;
    if (event.clientX !== drag.startX) drag.moved = true;
    const next = clampSidebarWidth(
      drag.startWidth + (event.clientX - drag.startX),
    );
    asideRef.current?.style.setProperty("width", `${next}px`);
  };

  const finish = (
    event: ReactPointerEvent<HTMLDivElement>,
    commit: boolean,
  ): void => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging(false);
    event.currentTarget.toggleAttribute("data-dragging", false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (commit && drag.moved) {
      const next = clampSidebarWidth(
        drag.startWidth + (drag.latest - drag.startX),
      );
      setWidth(next);
    } else if (asideRef.current) {
      asideRef.current.style.width = `${width}px`;
    }
  };

  const resetWidth = (): void => {
    setWidth(SIDEBAR_DEFAULT);
    asideRef.current?.style.setProperty("width", `${SIDEBAR_DEFAULT}px`);
  };

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-[1px] lg:hidden"
          onClick={close}
          aria-hidden="true"
        />
      ) : null}

      <aside
        ref={asideRef}
        data-ui-font=""
        style={{ width: `${width}px` }}
        className={cn(
          "cf-sidebar fixed inset-y-0 left-0 z-40 flex max-w-[85vw] shrink-0 flex-col border-r border-border bg-canvas transition-transform duration-200 lg:relative lg:z-auto lg:max-w-[45vw] lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        {children}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整侧栏宽度"
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          aria-valuenow={Math.round(width)}
          title="拖动调整宽度，双击恢复默认"
          className={cn("sidebar-resize-handle hidden lg:block", dragging && "select-none")}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => finish(event, true)}
          onPointerCancel={(event) => finish(event, false)}
          onLostPointerCapture={(event) => finish(event, false)}
          onDoubleClick={resetWidth}
        />
      </aside>
    </>
  );
}
