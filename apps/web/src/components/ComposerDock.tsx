import { useEffect, useRef, type ReactNode } from "react";

/**
 * Bottom dock for the question prompt and composer. It floats over the
 * conversation instead of taking a row below it, and publishes its measured
 * height as `--composer-height` on the column so the message list can reserve
 * enough space to scroll clear of it.
 */
export function ComposerDock({ children }: { children: ReactNode }) {
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dock = dockRef.current;
    const column = dock?.parentElement;
    if (!dock || !column) return;

    const update = (): void => {
      column.style.setProperty(
        "--composer-height",
        `${dock.offsetHeight}px`,
      );
    };
    update();

    // Textarea growth, a pending question, and font loading all change the
    // dock's height after mount.
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      column.style.removeProperty("--composer-height");
    };
  }, []);

  return (
    <div
      ref={dockRef}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-10"
    >
      {children}
    </div>
  );
}
