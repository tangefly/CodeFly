import { BrandLogo } from "./BrandLogo.js";
import { ModeSwitcher } from "./ModeSwitcher.js";

export function SidebarHeader() {
  return (
    <div className="px-3 pb-2 pt-4">
      <div className="flex items-center gap-2.5 px-1">
        <BrandLogo alt="" className="h-8 w-auto" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold tracking-tight">CodeFly</span>
            <span className="rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground/70">
              v0.1
            </span>
          </div>
        </div>
        <div className="ml-auto shrink-0">
          <ModeSwitcher />
        </div>
      </div>
    </div>
  );
}
