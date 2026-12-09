import { ArrowUp, Square } from "lucide-react";
import { cn } from "../lib/utils.js";

/**
 * Circular primary send control, per the deepseek-harness composer: an arrow
 * while idle and a stop square while the run is in flight. A submit-button
 * form ancestor turns the idle arrow into the form's submit action.
 */
export function ComposerSendButton({
  busy,
  disabled = false,
  label,
  onStop,
  className,
}: {
  busy: boolean;
  disabled?: boolean;
  /** Accessible label of the idle send action ("发送" / "开始"). */
  label: string;
  onStop: () => void;
  className?: string;
}) {
  if (busy) {
    return (
      <button
        type="button"
        aria-label="停止"
        title="停止"
        onClick={onStop}
        className={cn(
          "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90",
          className,
        )}
      >
        <Square className="h-3.5 w-3.5" fill="currentColor" />
      </button>
    );
  }

  return (
    <button
      type="submit"
      aria-label={label}
      title={`${label}（Enter）`}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90",
        "disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}
