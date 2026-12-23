import { NextResponse } from "next/server";

/** Liveness probe for container health checks. */
export async function GET() {
  return NextResponse.json({ ok: true });
}
