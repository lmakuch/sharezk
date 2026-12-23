"use client";

import { useRef } from "react";
import { Input } from "antd";
import { MarkdownView } from "@/components/markdown-view";

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** When false the live preview pane is hidden (full-width source editor). */
  showPreview?: boolean;
}

/**
 * Split-view Markdown editor: editor-style textarea with line numbers and
 * alternating line backgrounds on the left, live-rendered preview on the
 * right (same renderer as the viewer). The gutter and zebra stripes come from
 * a backdrop layer that is scroll-synced with the textarea; `wrap="off"`
 * keeps one logical line on exactly one visual row.
 */
export function MarkdownEditor({ value, onChange, showPreview = true }: MarkdownEditorProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const lines = value.split("\n");
  const wordCount = value.trim().length === 0 ? 0 : value.trim().split(/\s+/).length;

  return (
    <div style={{ marginTop: 16 }}>
      <div className={showPreview ? "markdown-editor" : "markdown-editor markdown-editor-source"}>
        <div className="markdown-editor-pane">
          <div className="markdown-editor-label">
            <span>{showPreview ? "Markdown" : "Source"}</span>
            {showPreview ? <span className="markdown-editor-live">Live preview</span> : null}
          </div>
          <div className="editor-body">
            <div className="editor-backdrop" ref={backdropRef} aria-hidden="true">
              {lines.map((_, index) => (
                <div className={index % 2 === 1 ? "editor-row alt" : "editor-row"} key={index}>
                  <span className="editor-row-ln">{index + 1}</span>
                  <span className="editor-row-fill" />
                </div>
              ))}
            </div>
            <Input.TextArea
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onScroll={(event) => {
                if (backdropRef.current) {
                  backdropRef.current.scrollTop = event.currentTarget.scrollTop;
                }
              }}
              placeholder="Write your secret in Markdown…"
              variant="borderless"
              className="markdown-editor-input"
              spellCheck={false}
              wrap="off"
            />
          </div>
        </div>
        {showPreview ? (
          <div className="markdown-editor-pane">
            <div className="markdown-editor-label">Preview</div>
            <div className="markdown-editor-preview">
              {value.trim().length > 0 ? (
                <MarkdownView text={value} />
              ) : (
                <span className="markdown-editor-empty">
                  Nothing to preview yet — start typing on the left.
                </span>
              )}
            </div>
          </div>
        ) : null}
      </div>
      <div className="markdown-editor-status">
        {value.length.toLocaleString("en-US")} characters · {wordCount}{" "}
        {wordCount === 1 ? "word" : "words"} · {lines.length}{" "}
        {lines.length === 1 ? "line" : "lines"}
      </div>
    </div>
  );
}
