import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecret, deleteSecret, fetchSecret } from "@/lib/api";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createSecret", () => {
  it("posts the payload as JSON and returns the created ids", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(201, { id: "abc", deleteToken: "tok" }));
    vi.stubGlobal("fetch", fetchMock);

    const payload = {
      ciphertext: "QUJD",
      kind: "paste" as const,
      ttlSeconds: 3600,
      destroyAfterRead: false,
      passwordProtected: false,
    };
    await expect(createSecret(payload)).resolves.toEqual({ id: "abc", deleteToken: "tok" });
    expect(fetchMock).toHaveBeenCalledWith("/api/pastes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  });

  it("surfaces the server error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(400, { error: "Invalid ciphertext." })),
    );
    await expect(
      createSecret({
        ciphertext: "",
        kind: "paste",
        ttlSeconds: 60,
        destroyAfterRead: false,
        passwordProtected: false,
      }),
    ).rejects.toThrow("Invalid ciphertext.");
  });
});

describe("deleteSecret", () => {
  it("returns true for 204 and false for 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(deleteSecret("id", "token")).resolves.toBe(true);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(404, { error: "nope" })));
    await expect(deleteSecret("id", "token")).resolves.toBe(false);
  });
});

describe("fetchSecret", () => {
  it("returns null for 404 responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(404, { error: "gone" })));
    await expect(fetchSecret("missing-id-test")).resolves.toBeNull();
  });

  it("deduplicates requests per page session", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        ciphertext: "QUJD",
        kind: "paste",
        passwordProtected: false,
        destroyedAfterRead: false,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([
      fetchSecret("dedupe-id-test"),
      fetchSecret("dedupe-id-test"),
    ]);
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
