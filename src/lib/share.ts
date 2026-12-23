import { useSyncExternalStore } from "react";

/** Client-only helpers around the Web Share API. */

export function canUseWebShare(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

const emptySubscribe = () => () => {};

/** SSR-safe capability check (server renders `false`, client updates after mount). */
export function useCanWebShare(): boolean {
  return useSyncExternalStore(emptySubscribe, canUseWebShare, () => false);
}

/**
 * Opens the native share sheet. Resolves `true` when shared and `false` when
 * the user dismissed the sheet; rejects for unexpected errors.
 */
export async function shareLink(url: string, text?: string): Promise<boolean> {
  try {
    await navigator.share({ title: "sharezk", text, url });
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return false;
    }
    throw error;
  }
}
