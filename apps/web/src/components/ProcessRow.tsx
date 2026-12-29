import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/utils.js";

export type ProcessStatus = "running" | "error" | "cancelled";

export interface ProcessRowProps {
  /** Leading glyph, swapped for a chevron while the row is hovered or open. */
  icon: ReactNode;
  title: string;
  /** One-line detail after a dot separator; truncates when narrow. */
  summary?: string;
  /** Trailing meta outside the ellipsized summary: duration, exit code, counts. */
  suffix?: ReactNode;
  status?: ProcessStatus;
  open: boolean;
  expandable?: boolean;
  onToggle?: () => void;
  /** Control rendered after the row content, outside the disclosure target. */
  action?: ReactNode;
  /** Expanded content, indented under the title with a guide line. */
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Draw a hairline under the header, used by the turn-level process row. */
  separated?: boolean;
  titleClassName?: string;
}

/**
 * A compact 28px process line modeled on deepseek-harness: [icon 14px]
 * [title 13px] [2px dot] [summary, truncated] [suffix] [chevron on hover].
 * The whole row toggles; an independent action (copy) sits outside it.
 */
export function ProcessRow({
  icon,
  title,
  summary,
  suffix,
  status,
  open,
  expandable = false,
  onToggle,
  action,
  children,
  className,
  bodyClassName,
  separated = false,
  titleClassName,
}: ProcessRowProps) {
  const canToggle = expandable && onToggle !== undefined;
  const running = status === "running";
  const cancelled = status === "cancelled";

  const content = (
    <>
      <span
        aria-hidden="true"
        className="relative flex h-4 w-4 shrink-0 items-center justify-center"
      >
        <span
          className={cn(
            "flex items-center justify-center transition-opacity",
            canToggle && "group-hover/process:opacity-0 group-focus-within/process:opacity-0",
            canToggle && open && "opacity-0",
          )}
        >
          {icon}
        </span>
        {canToggle ? (
          <ChevronRight
            className={cn(
              "absolute h-3.5 w-3.5 opacity-0 transition-[opacity,transform] group-hover/process:opacity-100 group-focus-within/process:opacity-100",
              open && "rotate-90 opacity-100",
            )}
          />
        ) : null}
      </span>
      <span
        className={cn(
          "shrink-0 text-[13px] leading-5",
          running && "cf-shimmer-text",
          cancelled && "text-muted-foreground/60",
          titleClassName,
        )}
      >
        {title}
      </span>
      {summary ? (
        <>
          <span
            aria-hidden="true"
            className="mx-1.5 h-0.5 w-0.5 shrink-0 rounded-full bg-muted-foreground/40"
          />
          <span
            title={summary}
            className={cn(
              "min-w-0 flex-1 truncate text-[13px] leading-5 text-muted-foreground/75",
              running && "cf-shimmer-text",
              status === "error" && "text-danger/90",
              cancelled && "text-muted-foreground/50",
            )}
          >
            {summary}
          </span>
        </>
      ) : (
        <span className="min-w-0 flex-1" />
      )}
      {suffix ? (
        <span className="flex shrink-0 items-center gap-2 pl-2 text-[10px] tabular-nums text-muted-foreground/50">
          {suffix}
        </span>
      ) : null}
    </>
  );

  // The hover/focus group belongs to the header only. Nested ProcessRows (for
  // example tool cards inside a turn's work-process body) share the same group
  // name, so putting it on the wrapper would make hovering the outer row turn
  // every inner row's icon into a chevron as well.
  return (
    <div className={cn("min-w-0", className)}>
      <div
        className={cn(
          "group/process flex min-h-7 min-w-0 items-center gap-1.5",
          separated && "border-b border-border/60 pb-2",
        )}
      >
        {canToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            title={summary ?? title}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-1.5 rounded-md text-left text-muted-foreground transition-colors",
              "hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
            )}
          >
            {content}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
            {content}
          </div>
        )}
        {action ? <span className="flex shrink-0 items-center">{action}</span> : null}
      </div>
      {open && canToggle && children !== undefined ? (
        <div
          className={cn(
            "mb-1 ml-[22px] mt-1 min-w-0 max-w-full border-l border-border/60 pl-2.5",
            bodyClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** A hover/focus-revealed icon action sized for a process row. */
export function ProcessRowAction({
  label,
  onClick,
  children,
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/60 transition-opacity",
        "hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
        "opacity-100 sm:opacity-0 sm:group-hover/process:opacity-100 sm:group-focus-within/process:opacity-100",
        active && "text-primary sm:opacity-100",
      )}
    >
      {children}
    </button>
  );
}
