import { Settings } from "lucide-react";
import { useAppStore } from "../lib/store.js";

/** Simplified sidebar footer: settings gear plus the active model name. */
export function SidebarSettingsFooter() {
  const openSettings = useAppStore((state) => state.openSettings);
  const llmSettings = useAppStore((state) => state.llmSettings);
  const label =
    llmSettings?.configured && llmSettings.model
      ? llmSettings.model
      : "尚未配置模型";

  return (
    <div className="p-2.5">
      <button
        type="button"
        onClick={() => openSettings()}
        aria-label={`设置（${label}）`}
        title="设置"
        className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-sm transition-colors hover:border-link/25"
      >
        <Settings className="h-4 w-4 shrink-0 text-link" />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {label}
        </span>
      </button>
    </div>
  );
}
