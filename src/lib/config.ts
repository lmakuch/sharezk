import { DEFAULT_LIMITS, type AppLimits } from "@/lib/limits";

/** Fetches the deployment's upload limits; falls back to defaults on failure. */
export async function fetchLimits(): Promise<AppLimits> {
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    if (!response.ok) {
      return DEFAULT_LIMITS;
    }
    return (await response.json()) as AppLimits;
  } catch {
    return DEFAULT_LIMITS;
  }
}
