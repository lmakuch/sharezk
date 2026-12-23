import { expect, test } from "@playwright/test";

const ADMIN_TOKEN = "e2e-admin-token";

test("admin panel requires the token and lists stored secrets", async ({ page, request }) => {
  const created = await request.post("/api/pastes", {
    data: {
      ciphertext: "QUJD",
      kind: "paste",
      ttlSeconds: 3600,
      destroyAfterRead: false,
      passwordProtected: false,
    },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = (await created.json()) as { id: string };

  await page.goto("/admin");
  await expect(page.getByText("Enter the admin token to continue.")).toBeVisible();

  await page.getByPlaceholder("Admin token").fill("wrong-token");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid admin token.")).toBeVisible();

  await page.getByPlaceholder("Admin token").fill(ADMIN_TOKEN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Upload limits")).toBeVisible();
  await expect(page.getByText(id)).toBeVisible();
});

test("public config exposes the limits and the admin can change them", async ({ request }) => {
  const before = (await (await request.get("/api/config")).json()) as {
    maxFileSizeBytes: number;
    maxTotalSizeBytes: number;
  };
  expect(before.maxFileSizeBytes).toBeGreaterThan(0);

  const login = await request.post("/api/admin/login", { data: { token: ADMIN_TOKEN } });
  expect(login.ok()).toBeTruthy();

  const updated = await request.put("/api/admin/limits", {
    data: { maxFileSizeBytes: 2 * 1024 * 1024, maxTotalSizeBytes: 4 * 1024 * 1024 },
  });
  expect(updated.ok()).toBeTruthy();

  const after = (await (await request.get("/api/config")).json()) as {
    maxTotalSizeBytes: number;
  };
  expect(after.maxTotalSizeBytes).toBe(4 * 1024 * 1024);

  const tooBig = await request.post("/api/pastes", {
    data: {
      ciphertext: "A".repeat(6_000_000),
      kind: "paste",
      ttlSeconds: 3600,
      destroyAfterRead: false,
      passwordProtected: false,
    },
  });
  expect(tooBig.status()).toBe(413);

  const restore = await request.put("/api/admin/limits", {
    data: { maxFileSizeBytes: 10 * 1024 * 1024, maxTotalSizeBytes: 25 * 1024 * 1024 },
  });
  expect(restore.ok()).toBeTruthy();
});

test("sends the security headers", async ({ request }) => {
  const response = await request.get("/");
  const headers = response.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["permissions-policy"]).toContain("camera=()");
  expect(headers["content-security-policy"]).toContain("default-src 'self'");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
});
