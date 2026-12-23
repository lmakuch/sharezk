import { NextResponse } from "next/server";
import { ADMIN_COOKIE, adminSessionValue, tokenMatches } from "@/lib/admin-auth";
import { checkRateLimit, getClientKey, rateLimitResponse } from "@/lib/rate-limit";

const LOGIN_LIMIT_MAX = 10;
const LOGIN_LIMIT_WINDOW_MS = 60_000;
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

/** Signs the admin in: sets an HttpOnly session cookie when the token matches. */
export async function POST(request: Request) {
  const limit = checkRateLimit(
    `admin-login:${getClientKey(request)}`,
    LOGIN_LIMIT_MAX,
    LOGIN_LIMIT_WINDOW_MS,
  );
  if (!limit.ok) {
    return rateLimitResponse(limit);
  }

  const sessionValue = adminSessionValue();
  if (!sessionValue) {
    return NextResponse.json({ error: "Admin panel is not configured." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  let token: string | null = null;
  if (typeof body === "object" && body !== null) {
    const candidate = (body as { token?: unknown }).token;
    if (typeof candidate === "string") {
      token = candidate;
    }
  }
  if (!token || !tokenMatches(token)) {
    return NextResponse.json({ error: "Invalid admin token." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const secure = new URL(request.url).protocol === "https:" || forwardedProto === "https";
  response.cookies.set({
    name: ADMIN_COOKIE,
    value: sessionValue,
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
