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
        className="relative flex w-full items-center justify-center rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm transition-colors hover:border-link/25"
      >
        <Settings className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-link" />
        {/* px-4 keeps the centered name clear of the pinned gear when truncating. */}
        <span className="min-w-0 truncate px-4 text-xs text-muted-foreground">
          {label}
        </span>
      </button>
    </div>
  );
}
