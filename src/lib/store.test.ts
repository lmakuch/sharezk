import { beforeAll, describe, expect, it } from "vitest";
import {
  consumePaste,
  deletePaste,
  deletePasteById,
  getDefaultTheme,
  getStorageKind,
  listPastes,
  peekPaste,
  pruneExpiredPastes,
  savePaste,
  setDefaultTheme,
} from "@/lib/store";

const base = {
  ciphertext: "QUJD",
  kind: "paste" as const,
  ttlSeconds: 3600,
  destroyAfterRead: false,
  passwordProtected: false,
};

beforeAll(() => {
  delete process.env.DATABASE_URL;
});

describe("memory store", () => {
  it("falls back to the in-memory store without DATABASE_URL", () => {
    expect(getStorageKind()).toBe("memory");
  });

  it("saves, peeks and consumes a secret", async () => {
    const { id, deleteToken } = await savePaste({ ...base, passwordProtected: true });
    expect(id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(deleteToken).toMatch(/^[A-Za-z0-9_-]{24}$/);

    expect(await peekPaste(id)).toMatchObject({
      id,
      kind: "paste",
      passwordProtected: true,
      destroyAfterRead: false,
    });

    const consumed = await consumePaste(id);
    expect(consumed?.ciphertext).toBe("QUJD");
    expect(await consumePaste(id)).not.toBeNull();
  });

  it("burn-after-read secrets survive peek and vanish after the first consume", async () => {
    const { id } = await savePaste({ ...base, destroyAfterRead: true });
    expect(await peekPaste(id)).not.toBeNull();
    expect(await peekPaste(id)).not.toBeNull();
    expect(await consumePaste(id)).not.toBeNull();
    expect(await consumePaste(id)).toBeNull();
    expect(await peekPaste(id)).toBeNull();
  });

  it("revokes a secret only with the matching delete token", async () => {
    const { id, deleteToken } = await savePaste(base);
    expect(await deletePaste(id, "wrong-token")).toBe(false);
    expect(await consumePaste(id)).not.toBeNull();
    expect(await deletePaste(id, deleteToken)).toBe(true);
    expect(await consumePaste(id)).toBeNull();
  });

  it("admin helpers list entries with ciphertext size and delete by id", async () => {
    const { id } = await savePaste({ ...base, ciphertext: "A".repeat(40) });
    const entry = (await listPastes()).find((item) => item.id === id);
    expect(entry).toMatchObject({ id, kind: "paste", destroyAfterRead: false, size: 30 });
    expect(entry?.createdAt).toBeGreaterThan(0);
    expect(entry?.expiresAt).toBeGreaterThan(entry?.createdAt ?? 0);

    expect(await deletePasteById(id)).toBe(true);
    expect(await deletePasteById(id)).toBe(false);
  });

  it("expires and prunes secrets past their TTL", async () => {
    const { id } = await savePaste({ ...base, ttlSeconds: 0.01 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await consumePaste(id)).toBeNull();

    const { id: another } = await savePaste({ ...base, ttlSeconds: 0.01 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await pruneExpiredPastes()).toBeGreaterThanOrEqual(1);
    expect(await peekPaste(another)).toBeNull();
  });

  it("deletes a secret after the configured number of views", async () => {
    const { id } = await savePaste({ ...base, maxViews: 2 });
    expect(await peekPaste(id)).toMatchObject({ destroyAfterRead: false, maxViews: 2 });

    const first = await consumePaste(id);
    expect(first).toMatchObject({ destroyAfterRead: false, maxViews: 1 });
    expect(await peekPaste(id)).toMatchObject({ destroyAfterRead: true, maxViews: 1 });

    const second = await consumePaste(id);
    expect(second).toMatchObject({ destroyAfterRead: true, maxViews: 0 });
    expect(await consumePaste(id)).toBeNull();
  });

  it("caps the view limit at one when destroy-after-read is on", async () => {
    const { id } = await savePaste({ ...base, destroyAfterRead: true, maxViews: 5 });
    expect(await peekPaste(id)).toMatchObject({ destroyAfterRead: true, maxViews: 1 });

    const consumed = await consumePaste(id);
    expect(consumed).toMatchObject({ destroyAfterRead: true, maxViews: 0 });
    expect(await consumePaste(id)).toBeNull();
  });

  it("stores the admin-configured default theme", async () => {
    expect(await getDefaultTheme()).toBe("light");
    expect(await setDefaultTheme("dark")).toBe("dark");
    expect(await getDefaultTheme()).toBe("dark");
    expect(await setDefaultTheme("light")).toBe("light");
    expect(await getDefaultTheme()).toBe("light");
  });
});
