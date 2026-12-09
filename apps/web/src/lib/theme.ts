import { create } from "zustand";

export type Theme = "light" | "dark";

/** Persisted explicit choice; absent means "follow the system". */
const THEME_KEY = "codefly.theme";

function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** Sync <html>, color-scheme and the browser theme-color with the theme. */
function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#000000" : "#ffffff");
}

interface ThemeState {
  theme: Theme;
  /** Persist an explicit choice, overriding the system preference. */
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>()((set, get) => ({
  // The inline script in index.html already applied the theme before paint.
  theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage failures only cost persistence, not the current theme.
    }
    applyTheme(theme);
    set({ theme });
  },
  toggleTheme: () => {
    get().setTheme(get().theme === "dark" ? "light" : "dark");
  },
}));

/**
 * Applies the stored or system theme and follows OS changes while the user
 * has not made an explicit choice. Call once before rendering.
 */
export function initTheme(): void {
  const stored = readStoredTheme();
  const theme = stored ?? systemTheme();
  applyTheme(theme);
  useThemeStore.setState({ theme });

  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      if (readStoredTheme() !== null) return;
      const next = systemTheme();
      applyTheme(next);
      useThemeStore.setState({ theme: next });
    });
}
