/** Light/dark theme mode backed by localStorage with a system-preference default. */

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "sharezk-theme";
const listeners = new Set<() => void>();
let current: ThemeMode | null = null;

function readInitialMode(): ThemeMode {
  if (typeof window === "undefined") {
    return "light";
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    // Storage unavailable (private mode) — fall through to the system preference.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getThemeMode(): ThemeMode {
  if (current === null) {
    current = readInitialMode();
  }
  return current;
}

export function getServerThemeMode(): ThemeMode {
  return "light";
}

export function subscribeThemeMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setThemeMode(mode: ThemeMode): void {
  current = mode;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage failures; the mode still applies for this session.
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Applies the mode to the document (custom CSS reads `data-theme`). */
export function applyThemeMode(mode: ThemeMode): void {
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
  // Keep the browser chrome (status bar / address bar) in sync with the toggle,
  // not only with the system preference.
  const themeColor = mode === "dark" ? "#0a1022" : "#f4f5f9";
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = themeColor;
  }
}
