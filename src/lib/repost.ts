/**
 * In-memory handoff for the "Repost" flow: the viewer stores the decrypted
 * content here and navigates to the create page, which picks it up once on
 * mount. Nothing touches network or browser storage — the content stays in
 * memory and disappears on reload.
 */

export type RepostDraft =
  | { mode: "paste"; text: string; markdown?: boolean }
  | { mode: "file"; files: File[]; note?: string };

let pendingDraft: RepostDraft | null = null;

export function setRepostDraft(draft: RepostDraft): void {
  pendingDraft = draft;
}

/** Non-destructive read — safe to call from lazy state initializers. */
export function peekRepostDraft(): RepostDraft | null {
  return pendingDraft;
}

export function clearRepostDraft(): void {
  pendingDraft = null;
}
