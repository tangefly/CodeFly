import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  MessageSquare,
} from "lucide-react";
import type { SessionKind } from "@codefly/protocol";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";

const MODES: Array<{
  id: SessionKind;
  label: string;
  description: string;
  icon: typeof MessageSquare;
}> = [
  {
    id: "chat",
    label: "对话",
    description: "不绑定工作区，只和模型聊天。",
    icon: MessageSquare,
  },
  {
    id: "agent",
    label: "Code",
    description: "绑定工作区，运行命令并读写文件。",
    icon: Bot,
  },
  {
    id: "paper",
    label: "论文",
    description: "检索会议/期刊/arXiv，阅读 PDF 并整理论文库。",
    icon: BookOpen,
  },
  {
    id: "schedule",
    label: "日程",
    description: "记住偏好，规划未来 7 天并导出日程。",
    icon: CalendarDays,
  },
];

const MENU_MIN_WIDTH = 264;
const MENU_MAX_WIDTH = 320;
const VIEWPORT_MARGIN = 12;

/**
 * Mode seat modeled on deepseek-harness's agent-preset seat: a compact chip
 * showing the current mode's icon and name, opening a menu that describes each
 * mode. Switches between the independent UIs (chat, code, paper, schedule).
 */
export function ModeSwitcher() {
  const mode = useAppStore((state) => state.mode);
  const setMode = useAppStore((state) => state.setMode);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const current = MODES.find((entry) => entry.id === mode) ?? MODES[0]!;
  const CurrentIcon = current.icon;

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(
      Math.max(rect.width, MENU_MIN_WIDTH),
      MENU_MAX_WIDTH,
      window.innerWidth - VIEWPORT_MARGIN * 2,
    );
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN),
    );
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const menuHeight = 4 * 52 + 12;
    const top =
      spaceBelow < menuHeight && rect.top > spaceBelow
        ? Math.max(VIEWPORT_MARGIN, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    setPosition({ left, top, width });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeOnResize = (): void => setOpen(false);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnResize);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [open]);

  return (
    <div className="flex">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`当前模式：${current.label}`}
        title={current.description}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-7 max-w-full items-center gap-1 rounded-md px-2 text-[13px] font-medium text-foreground transition-colors",
          "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
          open && "bg-muted/50",
        )}
      >
        <CurrentIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 truncate">{current.label}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground/70" />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="工作模式"
              style={{
                left: position.left,
                top: position.top,
                width: position.width,
              }}
              className="cf-fade-up fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-card p-1.5 shadow-2xl"
            >
              {MODES.map(({ id, label, description, icon: Icon }) => {
                const active = mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      setOpen(false);
                      setMode(id);
                    }}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                      active ? "bg-primary/10" : "hover:bg-muted/60",
                    )}
                  >
                    <Icon
                      className={cn(
                        "mt-0.5 h-3.5 w-3.5 shrink-0",
                        active ? "text-primary" : "text-muted-foreground",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-foreground">
                        {label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                        {description}
                      </span>
                    </span>
                    {active ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
