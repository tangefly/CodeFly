import { ArrowUp, Square } from "lucide-react";
import { cn } from "../lib/utils.js";

const PRIMARY =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90";

/**
 * Circular primary send control, per the deepseek-harness composer: an arrow
 * while idle and a stop square while the run is in flight. A submit-button
 * form ancestor turns the arrow into the form's submit action.
 *
 * While a run is in flight and the draft has text, the arrow queues the
 * message above the composer (it is delivered at the next turn) and a
 * secondary stop square sits beside it, so the run can still be stopped.
 */
export function ComposerSendButton({
  busy,
  queueable = false,
  disabled = false,
  label,
  busySendLabel = "排队发送",
  onStop,
  className,
}: {
  busy: boolean;
  /** The draft can be queued while the run is in flight. */
  queueable?: boolean;
  disabled?: boolean;
  /** Accessible label of the idle send action ("发送" / "开始"). */
  label: string;
  /** Accessible label of the queue action while busy. */
  busySendLabel?: string;
  onStop: () => void;
  className?: string;
}) {
  if (busy) {
    return (
      <div className={cn("flex items-center gap-1.5", className)}>
        {queueable ? (
          <button
            type="submit"
            aria-label={busySendLabel}
            title={`${busySendLabel}（Enter）`}
            disabled={disabled}
            className={cn(PRIMARY, "disabled:pointer-events-none disabled:opacity-40")}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        ) : null}
        <button
          type="button"
          aria-label="停止"
          title="停止"
          onClick={onStop}
          className={cn(
            queueable
              ? "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted"
              : PRIMARY,
          )}
        >
          <Square className="h-3.5 w-3.5" fill="currentColor" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="submit"
      aria-label={label}
      title={`${label}（Enter）`}
      disabled={disabled}
      className={cn(
        PRIMARY,
        "disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}
