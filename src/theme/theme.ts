import type { ThemeConfig } from "antd";

const sharedToken = {
  colorPrimary: "#fb462b",
  colorInfo: "#fb462b",
  borderRadius: 8,
  fontFamily:
    "var(--font-geist-sans), -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  fontFamilyCode:
    "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

export const themeConfig: ThemeConfig = {
  token: sharedToken,
};

/**
 * Dark theme: deep indigo surfaces with a vivid coral accent. Seed tokens feed
 * antd's darkAlgorithm, while the alias-token overrides are merged after the
 * algorithm and replace its murky neutral greys with blue-tinted surfaces,
 * brighter text and clearly separated borders.
 */
export const darkThemeConfig: ThemeConfig = {
  token: {
    ...sharedToken,
    colorPrimary: "#ff5d3f",
    colorInfo: "#ff5d3f",
    colorSuccess: "#3ddc84",
    colorWarning: "#fbbf24",
    colorError: "#ff6b6b",
    colorLink: "#ff917b",
    // Seeds that tint the algorithm-generated palette.
    colorBgBase: "#0a1022",
    colorTextBase: "#eef2ff",
    // Surfaces: page < container < elevated, each step clearly separated.
    colorBgLayout: "#0a1022",
    colorBgContainer: "#121a33",
    colorBgElevated: "#1b2547",
    colorBgSpotlight: "#26325c",
    colorBgMask: "rgba(4, 7, 18, 0.66)",
    // Borders: visible blue instead of faint grey.
    colorBorder: "#33426f",
    colorBorderSecondary: "#27335a",
    // Text: crisp near-white with legible secondary tiers.
    colorText: "#eef2ff",
    colorTextSecondary: "#bac5e3",
    colorTextTertiary: "#93a1c8",
    colorTextQuaternary: "rgba(203, 213, 245, 0.45)",
    // Fills: blue-tinted overlays (icon chips, hover states, tracks).
    colorFill: "rgba(148, 166, 220, 0.26)",
    colorFillSecondary: "rgba(148, 166, 220, 0.15)",
    colorFillTertiary: "rgba(148, 166, 220, 0.1)",
    colorFillQuaternary: "rgba(148, 166, 220, 0.06)",
    // Primary tints: brighter rings, selected states and soft accents.
    colorPrimaryBg: "rgba(255, 93, 63, 0.16)",
    colorPrimaryBgHover: "rgba(255, 93, 63, 0.26)",
    colorPrimaryBorder: "rgba(255, 93, 63, 0.45)",
    colorPrimaryBorderHover: "#ff6e54",
    colorPrimaryText: "#ff917b",
    colorPrimaryTextHover: "#ffb3a4",
    colorPrimaryTextActive: "#ff7a5f",
    colorLinkHover: "#ffb3a2",
    colorLinkActive: "#ff7a5f",
  },
};

