import { NextResponse } from "next/server";
import {
  CREATE_LIMIT_MAX,
  CREATE_LIMIT_WINDOW_MS,
  checkRateLimit,
  getClientKey,
  rateLimitResponse,
} from "@/lib/rate-limit";
import { formatMegabytes, maxCiphertextLength } from "@/lib/limits";
import { getLimits, savePaste } from "@/lib/store";

const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 30 * 24 * 60 * 60;

export async function POST(request: Request) {
  const limit = checkRateLimit(
    `create:${getClientKey(request)}`,
    CREATE_LIMIT_MAX,
    CREATE_LIMIT_WINDOW_MS,
  );
  if (!limit.ok) {
    return rateLimitResponse(limit);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { ciphertext, kind, ttlSeconds, destroyAfterRead, passwordProtected, maxViews } =
    body as Record<string, unknown>;

  if (typeof ciphertext !== "string" || ciphertext.length === 0) {
    return NextResponse.json({ error: "Invalid ciphertext." }, { status: 400 });
  }

  const limits = await getLimits();
  if (ciphertext.length > maxCiphertextLength(limits)) {
    return NextResponse.json(
      {
        error: `This secret is too large. The current limit is ${formatMegabytes(limits.maxTotalSizeBytes)} of content.`,
      },
      { status: 413 },
    );
  }

  if (kind !== "paste" && kind !== "file") {
    return NextResponse.json({ error: "Invalid kind." }, { status: 400 });
  }

  if (
    typeof ttlSeconds !== "number" ||
    !Number.isFinite(ttlSeconds) ||
    ttlSeconds < MIN_TTL_SECONDS ||
    ttlSeconds > MAX_TTL_SECONDS
  ) {
    return NextResponse.json({ error: "Invalid time to live." }, { status: 400 });
  }

  const { id, deleteToken } = await savePaste({
    ciphertext,
    kind,
    ttlSeconds,
    destroyAfterRead: destroyAfterRead === true,
    passwordProtected: passwordProtected === true,
    maxViews:
      typeof maxViews === "number" && Number.isInteger(maxViews) && maxViews >= 1 && maxViews <= 1000
        ? maxViews
        : null,
  });

  return NextResponse.json(
    { id, deleteToken },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
