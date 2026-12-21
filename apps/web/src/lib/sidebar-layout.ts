import { create } from "zustand";

const WIDTH_KEY = "codefly.sidebar.width";

export const SIDEBAR_MIN = 256;
export const SIDEBAR_MAX = 480;
export const SIDEBAR_DEFAULT = 288;

function clampRange(width: number, max = SIDEBAR_MAX): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), max));
}

/** Clamp a dragged width against the current viewport's usable range. */
export function clampSidebarWidth(width: number): number {
  const viewportCap =
    typeof window !== "undefined"
      ? Math.max(SIDEBAR_MIN, Math.floor(window.innerWidth * 0.45))
      : SIDEBAR_MAX;
  return clampRange(width, Math.min(SIDEBAR_MAX, viewportCap));
}

function readStoredWidth(): number {
  try {
    if (typeof localStorage === "undefined") return SIDEBAR_DEFAULT;
    const stored = localStorage.getItem(WIDTH_KEY);
    if (stored === null) return SIDEBAR_DEFAULT;
    const value = Number(stored);
    return value > 0 ? clampRange(value) : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

interface SidebarLayoutState {
  width: number;
  setWidth(width: number): void;
}

/** Shared desktop sidebar width, persisted per browser. */
export const useSidebarLayout = create<SidebarLayoutState>((set) => ({
  width: readStoredWidth(),
  setWidth: (width) => {
    const next = clampSidebarWidth(width);
    try {
      localStorage.setItem(WIDTH_KEY, `${next}`);
    } catch {
      // Storage failures only cost persistence.
    }
    set({ width: next });
  },
}));
