import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import "antd/dist/reset.css";
import { Providers } from "@/components/providers";
import { GithubLink } from "@/components/github-link";
import { ThemeToggle } from "@/components/theme-toggle";
import "./globals.css";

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
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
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
