/** Light/dark theme mode backed by localStorage with an admin-configured default. */

export type ThemeMode = "light" | "dark";

/** Deployment default until an admin configures another one (see /api/admin/theme). */
export const DEFAULT_THEME_MODE: ThemeMode = "light";

const STORAGE_KEY = "sharezk-theme";
const listeners = new Set<() => void>();
let current: ThemeMode | null = null;

/** Validates a theme mode from an untrusted source. Returns `null` when invalid. */
export function parseThemeMode(value: unknown): ThemeMode | null {
  return value === "light" || value === "dark" ? value : null;
}

function readDefaultMode(): ThemeMode {
  if (typeof document !== "undefined") {
    const configured = parseThemeMode(document.documentElement.dataset.themeDefault);
    if (configured) {
      return configured;
    }
  }
  return DEFAULT_THEME_MODE;
}

function readInitialMode(): ThemeMode {
  if (typeof window === "undefined") {
    return DEFAULT_THEME_MODE;
  }
  try {
    const stored = parseThemeMode(window.localStorage.getItem(STORAGE_KEY));
    if (stored) {
      return stored;
    }
  } catch {
    // Storage unavailable (private mode) — fall through to the admin-configured default.
  }
  return readDefaultMode();
}

export function getThemeMode(): ThemeMode {
  if (current === null) {
    current = readInitialMode();
  }
  return current;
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
