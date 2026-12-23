import { expect, test } from "@playwright/test";

test("max views secret is deleted after the configured number of views", async ({ page }) => {
  const message = `e2e views ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);
  await page.getByPlaceholder("∞ views").fill("2");
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link);
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByText("This secret can still be opened 1 more time.")).toBeVisible();

  // A second goto(link) would only change the hash — navigate away for a real reload.
  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.getByText("This secret can only be opened once")).toBeVisible();
  await page.getByRole("button", { name: "Yes, open it" }).click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByText("Destroyed after read")).toBeVisible();

  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.getByText("Secret unavailable")).toBeVisible();
});

test("format dropdown switches between source editor and markdown preview", async ({ page }) => {
  const heading = `e2e md ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(`# ${heading}`);

  const formatSelect = page.locator(".option-row", { hasText: "Format" }).getByRole("combobox");

  await formatSelect.click();
  await page.locator(".ant-select-item-option", { hasText: "Source" }).click();
  await expect(page.getByPlaceholder("Write your secret in Markdown…")).toBeVisible();
  await expect(page.locator(".markdown-editor-preview")).toHaveCount(0);

  await formatSelect.click();
  await page.locator(".ant-select-item-option", { hasText: "Markdown" }).click();
  await expect(page.locator(".markdown-editor-preview")).toBeVisible();

  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
});

test("source format opens the finished secret in the source view", async ({ page }) => {
  const content = `**bold** ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(content);

  const formatSelect = page.locator(".option-row", { hasText: "Format" }).getByRole("combobox");
  await formatSelect.click();
  await page.locator(".ant-select-item-option", { hasText: "Source" }).click();

  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link);
  await expect(page.locator(".paste-code")).toBeVisible();
  await expect(page.locator(".markdown-body")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Rendered" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Source" })).toHaveCount(0);
});
