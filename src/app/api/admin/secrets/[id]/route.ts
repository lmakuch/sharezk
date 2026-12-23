import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { deletePasteById } from "@/lib/store";

/** Revokes a secret without needing its delete token (admin action). */
export async function DELETE(
  _request: Request,
  context: RouteContext<"/api/admin/secrets/[id]">,
) {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }

  const { id } = await context.params;
  const removed = await deletePasteById(id);
  if (!removed) {
    return NextResponse.json({ error: "Unknown secret." }, { status: 404 });
  }
  return new NextResponse(null, { status: 204 });
}
