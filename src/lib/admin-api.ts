import { readErrorDetail, type SecretKind } from "@/lib/api";
import type { AppLimits } from "@/lib/limits";
import type { ThemeMode } from "@/lib/theme-mode";

export interface AdminSecret {
  id: string;
  kind: SecretKind;
  passwordProtected: boolean;
  destroyAfterRead: boolean;
  /** Remaining allowed views (`null` = unlimited). */
  maxViews: number | null;
  createdAt: number;
  expiresAt: number;
  /** Ciphertext size in bytes — approximates the content size. */
  size: number;
}

export interface AdminSecretsResponse {
  storage: "postgres" | "memory";
  /** Server timestamp of the snapshot, used to classify expired rows. */
  now: number;
  items: AdminSecret[];
  limits: AppLimits;
  defaultTheme: ThemeMode;
}

/** `"unauthorized"` means login required, `"disabled"` means no ADMIN_TOKEN set. */
export type AdminSecretsLookup = AdminSecretsResponse | "unauthorized" | "disabled";

export async function fetchAdminSecrets(): Promise<AdminSecretsLookup> {
  const response = await fetch("/api/admin/secrets", { cache: "no-store" });
  if (response.status === 401) {
    return "unauthorized";
  }
  if (response.status === 404) {
    return "disabled";
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ??
        `Loading the secrets failed with status ${response.status}.`,
    );
  }
  return (await response.json()) as AdminSecretsResponse;
}

export async function adminLogin(token: string): Promise<boolean> {
  const response = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (response.status === 401) {
    return false;
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ?? `Signing in failed with status ${response.status}.`,
    );
  }
  return true;
}

export async function adminLogout(): Promise<void> {
  await fetch("/api/admin/logout", { method: "POST" });
}

export async function deleteAdminSecret(id: string): Promise<boolean> {
  const response = await fetch(`/api/admin/secrets/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (response.status === 204) {
    return true;
  }
  if (response.status === 404) {
    return false;
  }
  if (response.status === 401) {
    throw new Error("Your admin session has expired. Sign in again.");
  }
  throw new Error(
    (await readErrorDetail(response)) ??
      `Deleting the secret failed with status ${response.status}.`,
  );
}

export async function pruneAdminSecrets(): Promise<number> {
  const response = await fetch("/api/admin/prune", { method: "POST" });
  if (response.status === 401) {
    throw new Error("Your admin session has expired. Sign in again.");
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ?? `Cleaning up failed with status ${response.status}.`,
    );
  }
  const body = (await response.json()) as { removed?: unknown };
  return typeof body.removed === "number" ? body.removed : 0;
}

export async function updateAdminLimits(limits: AppLimits): Promise<AppLimits> {
  const response = await fetch("/api/admin/limits", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(limits),
  });
  if (response.status === 401) {
    throw new Error("Your admin session has expired. Sign in again.");
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ??
        `Saving the limits failed with status ${response.status}.`,
    );
  }
  return (await response.json()) as AppLimits;
}

export async function updateAdminTheme(theme: ThemeMode): Promise<ThemeMode> {
  const response = await fetch("/api/admin/theme", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ defaultTheme: theme }),
  });
  if (response.status === 401) {
    throw new Error("Your admin session has expired. Sign in again.");
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ??
        `Saving the default theme failed with status ${response.status}.`,
    );
  }
  const body = (await response.json()) as { defaultTheme?: unknown };
  return body.defaultTheme === "dark" ? "dark" : "light";
}
