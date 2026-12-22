"use client";

import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const markdownComponents: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  ),
  // Remote images are rendered as links instead of being loaded: an
  // auto-loaded image would leak the viewer's IP address to a third-party host.
  img: ({ src, alt }) =>
    typeof src === "string" && src.length > 0 ? (
      <a href={src} target="_blank" rel="noopener noreferrer nofollow">
        {alt ? `[image: ${alt}]` : "[image]"}
      </a>
    ) : null,
};

/**
 * Shared Markdown renderer used by the viewer and the live editor preview:
 * GitHub-flavored (remark-gfm), sanitised (no raw HTML), no remote image loads.
 */
export function MarkdownView({ text }: { text: string }) {
  return (
    <div className="markdown-body">
      <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {text}
      </Markdown>
    </div>
  );
}
