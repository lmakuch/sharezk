import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { pruneExpiredPastes } from "@/lib/store";

/** Deletes all expired secrets and reports how many were removed. */
export async function POST() {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }

  const removed = await pruneExpiredPastes();
  return NextResponse.json({ removed });
}
