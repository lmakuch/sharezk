import { expect, test, type Page } from "@playwright/test";

async function createPaste(page: Page, text: string): Promise<string> {
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(text);
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";
  expect(link).toMatch(/\/p\/[A-Za-z0-9_-]{12}#/);
  return link;
}

test("creates a paste, decrypts it in the viewer and downloads it as .txt", async ({ page }) => {
  const message = `e2e paste ${Date.now()}`;
  const link = await createPaste(page, message);

  await page.goto(link);
  await expect(page.getByText("Shared secret")).toBeVisible();
  await expect(page.getByText(message)).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .txt" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^sharezk-[A-Za-z0-9_-]{12}\.txt$/);
});

test("password-protected secret unlocks with the password", async ({ page }) => {
  const message = `e2e pw ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);

  const passwordRow = page.locator(".option-row", { hasText: "Password protection" });
  await passwordRow.getByRole("switch").click();
  await page.getByPlaceholder("At least 8 characters").fill("super-secret-123");
  await page.getByRole("button", { name: "Create secret link" }).click();

  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";
  expect(link).toContain("#s=");

  await page.goto(link);
  await expect(page.getByText("This secret is password protected")).toBeVisible();
  await expect(page.getByText("This secret can only be opened once")).toHaveCount(0);

  await page.getByPlaceholder("Password").fill("super-secret-123");
  await page.getByRole("button", { name: "Unlock secret" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("one-time password secret combines the warning with the password screen", async ({
  page,
}) => {
  const message = `e2e burn pw ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);

  await page
    .locator(".option-row", { hasText: "Destroy after read" })
    .getByRole("switch")
    .click();
  await page.locator(".option-row", { hasText: "Password protection" }).getByRole("switch").click();
  await page.getByPlaceholder("At least 8 characters").fill("one-time-pass");
  await page.getByRole("button", { name: "Create secret link" }).click();

  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link);
  await expect(page.getByText("This secret can only be opened once")).toBeVisible();
  await page.getByPlaceholder("Password").fill("one-time-pass");
  await page.getByRole("button", { name: "Unlock and open once" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("burn-after-read asks for confirmation before opening", async ({ page }) => {
  const message = `e2e burn ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);
  await page
    .locator(".option-row", { hasText: "Destroy after read" })
    .getByRole("switch")
    .click();
  await page.getByRole("button", { name: "Create secret link" }).click();

  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link);
  await expect(page.getByText("This secret can only be opened once")).toBeVisible();
  await page.getByRole("button", { name: "Yes, open it" }).click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByText("Destroyed after read")).toBeVisible();
});
