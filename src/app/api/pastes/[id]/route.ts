import { NextResponse } from "next/server";
import { checkRateLimit, getClientKey, rateLimitResponse } from "@/lib/rate-limit";
import { consumePaste, deletePaste, peekPaste } from "@/lib/store";

const READ_LIMIT_MAX = 120;
const READ_LIMIT_WINDOW_MS = 60_000;
const DELETE_LIMIT_MAX = 30;
const DELETE_LIMIT_WINDOW_MS = 60_000;

// Secret payloads and metadata must never be cached by browsers or proxies.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request, context: RouteContext<"/api/pastes/[id]">) {
  const limit = checkRateLimit(
    `read:${getClientKey(request)}`,
    READ_LIMIT_MAX,
    READ_LIMIT_WINDOW_MS,
  );
  if (!limit.ok) {
    return rateLimitResponse(limit);
  }

  const { id } = await context.params;
  if (new URL(request.url).searchParams.get("peek") === "1") {
    const metadata = await peekPaste(id);
    if (!metadata) {
      return NextResponse.json(
        { error: "This secret does not exist or has already been destroyed." },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        kind: metadata.kind,
        passwordProtected: metadata.passwordProtected,
        destroyAfterRead: metadata.destroyAfterRead,
        maxViews: metadata.maxViews,
      },
      { headers: NO_STORE },
    );
  }

  const paste = await consumePaste(id);

  if (!paste) {
    return NextResponse.json(
      { error: "This secret does not exist or has already been destroyed." },
      { status: 404, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ciphertext: paste.ciphertext,
      kind: paste.kind,
      passwordProtected: paste.passwordProtected,
      destroyedAfterRead: paste.destroyAfterRead,
      remainingViews: paste.maxViews,
    },
    { headers: NO_STORE },
  );
}

/** Revokes a secret early. The creator authenticates with the delete token. */
export async function DELETE(request: Request, context: RouteContext<"/api/pastes/[id]">) {
  const limit = checkRateLimit(
    `delete:${getClientKey(request)}`,
    DELETE_LIMIT_MAX,
    DELETE_LIMIT_WINDOW_MS,
  );
  if (!limit.ok) {
    return rateLimitResponse(limit);
  }

  const deleteToken = request.headers.get("x-delete-token");
  if (!deleteToken) {
    return NextResponse.json({ error: "Missing delete token." }, { status: 400 });
  }

  const { id } = await context.params;
  const deleted = await deletePaste(id, deleteToken);
  if (!deleted) {
    return NextResponse.json(
      { error: "Unknown secret or invalid delete token." },
      { status: 404 },
    );
  }

  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
