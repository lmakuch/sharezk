import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { parseLimits } from "@/lib/limits";
import { getLimits, setLimits } from "@/lib/store";

/** Returns the current upload limits. */
export async function GET() {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }
  return NextResponse.json(await getLimits());
}

/** Updates the upload limits (sizes in bytes). */
export async function PUT(request: Request) {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const limits = parseLimits(body);
  if (!limits) {
    return NextResponse.json(
      {
        error:
          "Invalid limits. Use whole byte sizes between 1 KB and 100 MB, and keep the total at least as large as a single file.",
      },
      { status: 400 },
    );
  }

  return NextResponse.json(await setLimits(limits));
}
