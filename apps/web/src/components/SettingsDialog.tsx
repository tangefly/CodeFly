import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Boxes, Settings, X } from "lucide-react";
import { useAppStore, type SettingsTab } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import { GeneralSettingsPanel } from "./GeneralSettingsPanel.js";
import { ModelSettingsPanel } from "./ModelSettingsPanel.js";
import { Button } from "./ui.js";

const NAV: Array<{ id: SettingsTab; label: string; icon: typeof Settings }> = [
  { id: "general", label: "通用设置", icon: Settings },
  { id: "models", label: "模型", icon: Boxes },
];

/** A confirm modal opened from a section owns the keyboard while it is up. */
function hasNestedDialog(): boolean {
  return document.querySelectorAll('[role="dialog"]').length > 1;
}

/**
 * Settings shell modeled on deepseek-harness: a centered panel whose left rail
 * carries the section menu (通用设置 / 模型), with the active section scrolling
 * in the right column. Narrow viewports turn the rail into a horizontal strip
 * and fill the screen.
 */
export function SettingsDialog() {
  const open = useAppStore((state) => state.ui.settingsOpen);
  const tab = useAppStore((state) => state.ui.settingsTab);
  const openSettings = useAppStore((state) => state.openSettings);
  const closeSettings = useAppStore((state) => state.closeSettings);

  if (!open) return null;
  return (
    <SettingsPanel
      tab={tab}
      onSelect={openSettings}
      onClose={closeSettings}
    />
  );
}

function NavCell({
  id,
  label,
  icon: Icon,
  active,
  onSelect,
}: {
  id: SettingsTab;
  label: string;
  icon: typeof Settings;
  active: boolean;
  onSelect: (id: SettingsTab) => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => onSelect(id)}
      className={cn(
        "flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm transition-colors",
        "max-md:flex-1 max-md:justify-center max-md:px-2",
        active
          ? "bg-muted font-medium text-foreground"
          : "text-foreground/85 hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function SettingsPanel({
  tab,
  onSelect,
  onClose,
}: {
  tab: SettingsTab;
  onSelect: (id: SettingsTab) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);

  // Reset the content scroll position when the section changes, while keeping
  // the rail where it was.
  useEffect(() => {
    optionsRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  // Tab is held inside the dialog for as long as it is open.
  useEffect(() => {
    const trapTab = (event: KeyboardEvent): void => {
      if (event.key !== "Tab" || hasNestedDialog()) return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !panel.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trapTab);
    return () => document.removeEventListener("keydown", trapTab);
  }, []);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // Composing input (e.g. an IME candidate window) keeps its own Escape.
      if (event.isComposing) return;
      // The topmost nested dialog closes first.
      if (hasNestedDialog()) return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [onClose]);

  const iconClass = "h-4 w-4";

  return createPortal(
    <div
      data-ui-font=""
      className="fixed inset-0 z-50 flex items-center justify-center max-md:items-stretch max-md:p-0 md:p-6"
    >
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        className={cn(
          "cf-fade-up relative flex h-[min(800px,calc(100dvh-48px))] w-[824px] max-w-[calc(100vw-24px)]",
          "overflow-hidden rounded-2xl border border-border bg-card shadow-2xl focus:outline-none",
          "max-md:h-dvh max-md:w-full max-md:max-w-none max-md:rounded-none max-md:border-0",
        )}
      >
        {/* Rail (desktop). */}
        <aside className="hidden w-[212px] shrink-0 flex-col md:flex">
          <div className="px-6 pb-2 pt-[22px] text-base font-medium text-foreground">
            设置
          </div>
          <nav
            aria-label="设置分类"
            className="flex min-h-0 flex-col gap-1 overflow-y-auto px-3 pt-2.5"
          >
            {NAV.map((item) => (
              <NavCell key={item.id} {...item} active={tab === item.id} onSelect={onSelect} />
            ))}
          </nav>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Mobile title row: title left, close right. */}
          <div className="flex items-center justify-between gap-3 px-4 pt-4 md:hidden">
            <span className="text-base font-medium text-foreground">设置</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="关闭设置"
              className="h-8 w-8 shrink-0"
              onClick={onClose}
            >
              <X className={iconClass} />
            </Button>
          </div>

          {/* Mobile horizontal section strip. */}
          <nav
            aria-label="设置分类"
            className="flex shrink-0 gap-1 overflow-x-auto px-4 pb-3 pt-3 md:hidden"
          >
            {NAV.map((item) => (
              <NavCell key={item.id} {...item} active={tab === item.id} onSelect={onSelect} />
            ))}
          </nav>

          {/* Desktop header seat: close at the top-right. */}
          <div className="hidden h-[54px] shrink-0 items-start justify-end px-3.5 pt-5 md:flex">
            <Button
              variant="ghost"
              size="icon"
              aria-label="关闭设置"
              className="h-7 w-7"
              onClick={onClose}
            >
              <X className={iconClass} />
            </Button>
          </div>

          <div
            ref={optionsRef}
            className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 md:px-6"
          >
            {tab === "models" ? <ModelSettingsPanel /> : <GeneralSettingsPanel />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
