import { create } from "zustand";

export const FONT_SIZE_ROLES = ["code", "conversation", "ui"] as const;

export type FontSizeRole = (typeof FONT_SIZE_ROLES)[number];

export interface FontSizes {
  code: number;
  conversation: number;
  ui: number;
}

export const FONT_SIZE_STORAGE_KEY = "codefly.fontSizes";

export const DEFAULT_FONT_SIZES: FontSizes = {
  code: 11,
  conversation: 14,
  ui: 13,
};

export const FONT_SIZE_RANGES: Record<
  FontSizeRole,
  { min: number; max: number }
> = {
  code: { min: 10, max: 16 },
  conversation: { min: 10, max: 22 },
  ui: { min: 10, max: 20 },
};

export const FONT_SIZE_VARIABLES: Record<FontSizeRole, string> = {
  code: "--cf-code-font-size",
  conversation: "--cf-conversation-font-size",
  ui: "--cf-ui-font-size",
};

export function clampFontSize(role: FontSizeRole, value: number): number {
  const { min, max } = FONT_SIZE_RANGES[role];
  if (!Number.isFinite(value)) return DEFAULT_FONT_SIZES[role];
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function parseFontSizeInput(
  role: FontSizeRole,
  input: string,
  fallback: number,
): number {
  const fallbackValue = clampFontSize(role, fallback);
  if (input.trim() === "") return fallbackValue;
  const value = Number(input);
  return Number.isFinite(value) ? clampFontSize(role, value) : fallbackValue;
}

export function normalizeFontSizes(value: unknown): FontSizes {
  if (typeof value !== "object" || value === null) {
    return { ...DEFAULT_FONT_SIZES };
  }
  const candidate = value as Record<string, unknown>;
  const readRole = (role: FontSizeRole): number =>
    clampFontSize(
      role,
      typeof candidate[role] === "number"
        ? (candidate[role] as number)
        : DEFAULT_FONT_SIZES[role],
    );
  return {
    code: readRole("code"),
    conversation: readRole("conversation"),
    ui: readRole("ui"),
  };
}

export function readStoredFontSizes(): FontSizes {
  try {
    const stored = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    return stored === null
      ? { ...DEFAULT_FONT_SIZES }
      : normalizeFontSizes(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_FONT_SIZES };
  }
}

export function applyFontSizes(sizes: FontSizes): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const role of FONT_SIZE_ROLES) {
    root.style.setProperty(FONT_SIZE_VARIABLES[role], `${sizes[role]}px`);
  }
}

interface FontSizeState {
  sizes: FontSizes;
  setFontSize: (role: FontSizeRole, value: number) => void;
}

export const useFontSizeStore = create<FontSizeState>()((set, get) => ({
  sizes: { ...DEFAULT_FONT_SIZES },
  setFontSize: (role, value) => {
    const sizes = {
      ...get().sizes,
      [role]: clampFontSize(role, value),
    };
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, JSON.stringify(sizes));
    } catch {
      // Storage failures only cost persistence, not the current font size.
    }
    applyFontSizes(sizes);
    set({ sizes });
  },
}));

/** Apply the stored sizes before rendering so the first paint uses them. */
export function initFontSizes(): void {
  const sizes = readStoredFontSizes();
  applyFontSizes(sizes);
  useFontSizeStore.setState({ sizes });
}
