import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ADMIN_COOKIE = "sharezk_admin";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The configured admin token, or `null` when the panel is disabled. */
export function getAdminToken(): string | null {
  const token = process.env.ADMIN_TOKEN;
  return token && token.length > 0 ? token : null;
}

/** Constant-time comparison of a candidate against `ADMIN_TOKEN`. */
export function tokenMatches(candidate: string): boolean {
  const expected = getAdminToken();
  if (!expected) {
    return false;
  }
  return safeEqual(sha256Hex(candidate), sha256Hex(expected));
}

/**
 * Value stored in the session cookie: a hash of the token, so the raw token
 * never has to sit in the browser.
 */
export function adminSessionValue(): string | null {
  const expected = getAdminToken();
  return expected ? sha256Hex(expected) : null;
}

/** Validates the admin session cookie of the current request. */
export async function isAdminAuthenticated(): Promise<boolean> {
  const expected = adminSessionValue();
  if (!expected) {
    return false;
  }
  const cookieStore = await cookies();
  const value = cookieStore.get(ADMIN_COOKIE)?.value;
  return value ? safeEqual(value, expected) : false;
}

/**
 * Guard for admin API routes: `null` when the request may proceed, otherwise
 * the error response to return (`404` while `ADMIN_TOKEN` is unset, `401`
 * without a valid session).
 */
export async function adminGuard(): Promise<NextResponse | null> {
  if (!getAdminToken()) {
    return NextResponse.json({ error: "Admin panel is not configured." }, { status: 404 });
  }
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  return null;
}
