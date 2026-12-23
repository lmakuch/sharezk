import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { getDefaultTheme, getLimits, getStorageKind, listPastes } from "@/lib/store";

/** Lists metadata of all stored secrets for the admin panel. */
export async function GET() {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }

  return NextResponse.json({
    storage: getStorageKind(),
    now: Date.now(),
    items: await listPastes(),
    limits: await getLimits(),
    defaultTheme: await getDefaultTheme(),
  });
}
