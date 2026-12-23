import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Geist, Geist_Mono } from "next/font/google";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import "antd/dist/reset.css";
import { Providers } from "@/components/providers";
import { GithubLink } from "@/components/github-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { getDefaultTheme } from "@/lib/store";
import { DEFAULT_THEME_MODE, type ThemeMode } from "@/lib/theme-mode";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1022" },
  ],
};

// Applies the admin-configured default (or the visitor's stored override) before
// the first paint so nobody sees a flash of the wrong theme (mirrors
// src/lib/theme-mode.ts).
function buildThemeInitScript(defaultTheme: ThemeMode): string {
  return `(function(){var m=${JSON.stringify(defaultTheme)};try{var s=localStorage.getItem("sharezk-theme");if(s==="light"||s==="dark"){m=s}}catch(e){}document.documentElement.setAttribute("data-theme",m);document.documentElement.style.colorScheme=m})()`;
}

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "sharezk — Zero-knowledge pastebin",
    template: "%s | sharezk",
  },
  description:
    "Share secrets, passwords and files with client-side encryption. The decryption key lives in the URL fragment and never reaches the server.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The default theme is admin-editable at runtime, so the document renders per request.
  await connection();
  const defaultTheme = await getDefaultTheme().catch(() => DEFAULT_THEME_MODE);

  return (
    <html
      lang="en"
      data-theme={defaultTheme}
      data-theme-default={defaultTheme}
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: buildThemeInitScript(defaultTheme) }} />
      </head>
      <body>
        <AntdRegistry>
          <Providers defaultTheme={defaultTheme}>
            {children}
            <ThemeToggle defaultTheme={defaultTheme} />
            <GithubLink />
          </Providers>
        </AntdRegistry>
      </body>
    </html>
  );
}
