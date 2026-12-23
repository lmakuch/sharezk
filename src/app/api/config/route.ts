import { NextResponse } from "next/server";
import { getLimits } from "@/lib/store";

/** Public upload limits, used by the create form before encrypting. */
export async function GET() {
  return NextResponse.json(await getLimits());
}
