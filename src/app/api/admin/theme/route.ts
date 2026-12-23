import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { getDefaultTheme, setDefaultTheme } from "@/lib/store";
import { parseThemeMode } from "@/lib/theme-mode";

/** Returns the deployment-wide default theme. */
export async function GET() {
  const denied = await adminGuard();
  if (denied) {
    return denied;
  }
  return NextResponse.json({ defaultTheme: await getDefaultTheme() });
}

/** Updates the default theme (`light` or `dark`). */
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

  const requested =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).defaultTheme
      : undefined;
  const theme = parseThemeMode(requested);
  if (!theme) {
    return NextResponse.json(
      { error: 'Invalid default theme. Use "light" or "dark".' },
      { status: 400 },
    );
  }

  return NextResponse.json({ defaultTheme: await setDefaultTheme(theme) });
}