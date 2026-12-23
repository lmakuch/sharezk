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

test("a link without a fragment asks for the decryption key", async ({ page }) => {
  const message = `e2e incomplete ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link.split("#")[0]);
  await expect(page.getByText("Incomplete link")).toBeVisible();
  await page.getByPlaceholder("Full link or #key").fill(link);
  await page.getByRole("button", { name: "Open secret" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("a burn-after-read link without a fragment confirms after entering the key", async ({
  page,
}) => {
  const message = `e2e incomplete burn ${Date.now()}`;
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
  const key = link.split("#")[1] ?? "";

  await page.goto(link.split("#")[0]);
  await page.getByPlaceholder("Full link or #key").fill(key);
  await page.getByRole("button", { name: "Open secret" }).click();
  await expect(page.getByText("This secret can only be opened once")).toBeVisible();
  await page.getByRole("button", { name: "Yes, open it" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("a malformed key in the fragment asks for the key with a hint", async ({ page }) => {
  const message = `e2e broken key ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";
  const [base, key] = link.split("#");

  await page.goto(`${base}#broken`);
  await expect(page.getByText("Invalid decryption key")).toBeVisible();
  await expect(page.getByText("The key in this link is invalid")).toBeVisible();

  await page.getByPlaceholder("Full link or #key").fill(key ?? "");
  await page.getByRole("button", { name: "Open secret" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("a wrong key in the fragment asks for the key with a hint", async ({ page }) => {
  const message = `e2e wrong key ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  // A syntactically valid 256-bit key that does not match the secret.
  await page.goto(`${link.split("#")[0]}#${"A".repeat(43)}`);
  await expect(page.getByText("Invalid decryption key")).toBeVisible();
  await expect(page.getByText("The key in this link is invalid")).toBeVisible();

  await page.getByPlaceholder("Full link or #key").fill(link);
  await page.getByRole("button", { name: "Open secret" }).click();
  await expect(page.getByText(message)).toBeVisible();
});

test("a password link without its salt asks for password and salt", async ({ page }) => {
  const message = `e2e incomplete pw ${Date.now()}`;
  await page.goto("/");
  await page.getByPlaceholder("Paste your secret here…").fill(message);

  const passwordRow = page.locator(".option-row", { hasText: "Password protection" });
  await passwordRow.getByRole("switch").click();
  await page.getByPlaceholder("At least 8 characters").fill("super-secret-123");
  await page.getByRole("button", { name: "Create secret link" }).click();
  const linkPill = page.locator(".link-pill-url");
  await expect(linkPill).toBeVisible();
  const link = (await linkPill.textContent())?.trim() ?? "";

  await page.goto(link.split("#")[0]);
  await expect(page.getByText("This secret is password protected")).toBeVisible();
  await expect(page.getByText("This link is missing its password salt.")).toBeVisible();

  // Both fields are required — submitting only the password must not fetch the secret.
  await page.getByPlaceholder("Password").fill("super-secret-123");
  await page.getByRole("button", { name: "Unlock secret" }).click();
  await expect(page.getByText("Please enter the salt from the shared link.")).toBeVisible();

  await page.getByPlaceholder("Salt or full link").fill(link);
  await page.getByPlaceholder("Password").fill("super-secret-123");
  await page.getByRole("button", { name: "Unlock secret" }).click();
  await expect(page.getByText(message)).toBeVisible();
});
