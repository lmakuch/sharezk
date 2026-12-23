import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import "antd/dist/reset.css";
import { Providers } from "@/components/providers";
import { GithubLink } from "@/components/github-link";
import { ThemeToggle } from "@/components/theme-toggle";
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

// Applies the stored/system theme before the first paint so dark-mode users
// never see a light flash (mirrors src/lib/theme-mode.ts).
const themeInitScript = `(function(){try{var m=localStorage.getItem("sharezk-theme");if(m!=="light"&&m!=="dark"){m=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.setAttribute("data-theme",m);document.documentElement.style.colorScheme=m}catch(e){}})()`;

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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <AntdRegistry>
          <Providers>
            {children}
            <ThemeToggle />
            <GithubLink />
          </Providers>
        </AntdRegistry>
      </body>
    </html>
  );
}
