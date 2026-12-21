import { create } from "zustand";

export type Theme = "light" | "dark";
/** Persisted choice; "system" follows the OS preference. */
export type ThemeChoice = Theme | "system";

const THEME_KEY = "codefly.theme";

function readStoredChoice(): ThemeChoice | null {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" || stored === "system"
      ? stored
      : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function resolveTheme(choice: ThemeChoice): Theme {
  return choice === "system" ? systemTheme() : choice;
}

/** Sync <html>, color-scheme and the browser theme-color with the theme. */
function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#0e0e0f" : "#ffffff");
}

interface ThemeState {
  /** Resolved light/dark theme currently applied. */
  theme: Theme;
  /** Persisted choice; "system" follows the OS preference. */
  choice: ThemeChoice;
  /** Persist a choice, overriding the system preference unless "system". */
  setTheme: (choice: ThemeChoice) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>()((set, get) => ({
  // The inline script in index.html already applied the theme before paint.
  theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
  choice: readStoredChoice() ?? "system",
  setTheme: (choice) => {
    try {
      localStorage.setItem(THEME_KEY, choice);
    } catch {
      // Storage failures only cost persistence, not the current theme.
    }
    const theme = resolveTheme(choice);
    applyTheme(theme);
    set({ theme, choice });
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
  const choice = readStoredChoice() ?? "system";
  const theme = resolveTheme(choice);
  applyTheme(theme);
  useThemeStore.setState({ theme, choice });

  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      const stored = readStoredChoice();
      if (stored === "light" || stored === "dark") return;
      const next = systemTheme();
      applyTheme(next);
      useThemeStore.setState({ theme: next });
    });
}
