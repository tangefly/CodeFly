import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  FONT_SIZE_RANGES,
  FONT_SIZE_ROLES,
  clampFontSize,
  parseFontSizeInput,
  useFontSizeStore,
  type FontSizeRole,
} from "../lib/font-size.js";
import { Button } from "./ui.js";

const LABELS: Record<FontSizeRole, { title: string; description: string }> = {
  code: {
    title: "代码字号",
    description: "用于代码块、行内代码与工具输出",
  },
  conversation: {
    title: "会话字号",
    description: "仅影响会话内容的字号",
  },
  ui: {
    title: "界面字号",
    description: "用于侧栏、顶栏、输入区、设置与弹窗等主要界面文字",
  },
};

function FontSizeStepper({
  role,
  value,
  onChange,
}: {
  role: FontSizeRole;
  value: number;
  onChange: (value: number) => void;
}) {
  const { min, max } = FONT_SIZE_RANGES[role];
  const { title, description } = LABELS[role];
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const update = (next: number): void => {
    const clamped = clampFontSize(role, next);
    setDraft(String(clamped));
    onChange(clamped);
  };

  const commit = (): void => {
    const next = parseFontSizeInput(role, draft, value);
    setDraft(String(next));
    onChange(next);
  };

  return (
    <div
      data-font-size-role={role}
      className="flex items-center justify-between gap-3 px-4 py-3"
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-foreground">{title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground">
          {description}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div className="group/stepper relative">
          <input
            type="number"
            min={min}
            max={max}
            step={1}
            inputMode="numeric"
            autoComplete="off"
            aria-label={`输入${title}`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit();
              }
            }}
            className="h-8 w-16 rounded-lg border border-border bg-background px-2 pr-6 text-center font-mono text-xs tabular-nums text-foreground [appearance:textfield] focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <div className="absolute right-1 top-1/2 flex -translate-y-1/2 flex-col gap-0.5 opacity-0 transition-opacity group-hover/stepper:opacity-100 group-focus-within/stepper:opacity-100 max-sm:opacity-100">
            <Button
              variant="ghost"
              size="icon"
              className="h-3.5 w-4 rounded-sm bg-muted/40 p-0 hover:bg-muted"
              aria-label={`增大${title}`}
              disabled={value >= max}
              onClick={() => update(value + 1)}
            >
              <ChevronUp className="h-3 w-3" strokeWidth={2.5} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-3.5 w-4 rounded-sm bg-muted/40 p-0 hover:bg-muted"
              aria-label={`减小${title}`}
              disabled={value <= min}
              onClick={() => update(value - 1)}
            >
              <ChevronDown className="h-3 w-3" strokeWidth={2.5} />
            </Button>
          </div>
        </div>
        <span className="text-[10px] text-muted-foreground">px</span>
      </div>
    </div>
  );
}

export function FontSizeControls() {
  const sizes = useFontSizeStore((state) => state.sizes);
  const setFontSize = useFontSizeStore((state) => state.setFontSize);

  return (
    <div className="border-t border-border/60">
      {FONT_SIZE_ROLES.map((role) => (
        <FontSizeStepper
          key={role}
          role={role}
          value={sizes[role]}
          onChange={(value) => setFontSize(role, value)}
        />
      ))}
    </div>
  );
}
