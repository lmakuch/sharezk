"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Image, Modal, Spin, Tooltip } from "antd";
import { FileOutlined, FilePdfOutlined, FolderOutlined } from "@ant-design/icons";
import { indexZip, type ZipEntry } from "@/lib/zip";

type PreviewKind = "image" | "video" | "audio" | "pdf" | "zip" | "text" | "other";

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|m4a|flac)$/i;
const TEXT_EXTENSIONS = /\.(txt|md|json|log|csv|xml|ya?ml|jsx?|tsx?|css|html?)$/i;
const TEXT_PREVIEW_LIMIT = 800;
const ZIP_ENTRY_LIMIT = 50;

function getPreviewKind(file: File): PreviewKind {
  const type = file.type.toLowerCase();
  if (type.startsWith("image/") || IMAGE_EXTENSIONS.test(file.name)) {
    return "image";
  }
  if (type.startsWith("video/") || VIDEO_EXTENSIONS.test(file.name)) {
    return "video";
  }
  if (type.startsWith("audio/") || AUDIO_EXTENSIONS.test(file.name)) {
    return "audio";
  }
  if (type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    return "pdf";
  }
  if (
    type === "application/zip" ||
    type === "application/x-zip-compressed" ||
    /\.zip$/i.test(file.name)
  ) {
    return "zip";
  }
  if (type.startsWith("text/") || type === "application/json" || TEXT_EXTENSIONS.test(file.name)) {
    return "text";
  }
  return "other";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type ZipPreviewState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; entries: ZipEntry[] };

function ZipPreview({ file }: { file: File }) {
  const [state, setState] = useState<ZipPreviewState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const entries = indexZip(bytes);
        if (!cancelled) {
          setState({ status: "ready", entries });
        }
      } catch {
        if (!cancelled) {
          setState({ status: "error" });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [file]);

  if (state.status === "loading") {
    return <Spin size="small" />;
  }
  if (state.status === "error") {
    return <span className="preview-note">Could not read archive</span>;
  }

  const visible = state.entries.slice(0, ZIP_ENTRY_LIMIT);
  const hidden = state.entries.length - visible.length;

  return (
    <div className="zip-list">
      <div className="zip-heading">{state.entries.length} entries</div>
      {visible.map((entry, index) => (
        <div className="zip-entry" key={`${index}-${entry.name}`}>
          {entry.isDirectory ? <FolderOutlined /> : <FileOutlined />}
          <span className="zip-entry-name">{entry.name}</span>
          {entry.isDirectory ? null : (
            <span className="zip-entry-size">{formatBytes(entry.size)}</span>
          )}
        </div>
      ))}
      {hidden > 0 ? <div className="zip-entry zip-entry-more">… and {hidden} more</div> : null}
    </div>
  );
}

type TextPreviewState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; text: string; truncated: boolean };

function TextPreview({ file }: { file: File }) {
  const [state, setState] = useState<TextPreviewState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const text = await file.slice(0, TEXT_PREVIEW_LIMIT).text();
        if (!cancelled) {
          setState({ status: "ready", text, truncated: file.size > TEXT_PREVIEW_LIMIT });
        }
      } catch {
        if (!cancelled) {
          setState({ status: "error" });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [file]);

  if (state.status === "loading") {
    return <Spin size="small" />;
  }
  if (state.status === "error") {
    return <span className="preview-note">No preview available</span>;
  }
  return (
    <pre className="text-preview">
      {state.text.trim()}
      {state.truncated ? "\n…" : ""}
    </pre>
  );
}

export interface FilePreviewCardProps {
  file: File;
  /** Overlay button in the top-right corner (remove in the form, download in the viewer). */
  action?: ReactNode;
}

/**
 * Creates the object URL inside the effect and recreates it on every effect
 * run. React Strict Mode's simulated unmount/remount (dev) always runs the
 * cleanup, so a URL created earlier (render / state initializer) would stay
 * revoked and images, videos or PDFs would silently fail to load.
 */
function useObjectUrl(blob: Blob): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    // Syncing state with an external browser resource (object URL): it must be
    // created per effect run, so this one targeted exception is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  return url;
}

export function FilePreviewCard({ file, action }: FilePreviewCardProps) {
  const kind = getPreviewKind(file);
  // Files are unpacked from an attacker-controlled manifest, and a blob URL
  // keeps the blob's MIME type. Serving those bytes with a manifest-supplied
  // type inside the PDF iframe would let e.g. HTML named `*.pdf` execute in
  // this origin — so the PDF preview source is always pinned to
  // application/pdf. Non-PDF bytes then fail to render in the PDF viewer.
  const previewSource = useMemo(
    () => (kind === "pdf" ? new Blob([file], { type: "application/pdf" }) : file),
    [file, kind],
  );
  const url = useObjectUrl(previewSource);
  const [pdfOpen, setPdfOpen] = useState(false);

  return (
    <div className="preview-card">
      <div className="preview-card-media">
        {kind === "image" && url ? (
          <Image
            src={url}
            alt={file.name}
            width="100%"
            height={120}
            style={{ objectFit: "cover" }}
          />
        ) : null}
        {kind === "video" && url ? (
          <video src={url} controls preload="metadata" className="preview-video" />
        ) : null}
        {kind === "audio" && url ? <audio src={url} controls className="preview-audio" /> : null}
        {kind === "pdf" ? (
          <button
            type="button"
            className="pdf-tile"
            onClick={() => setPdfOpen(true)}
            aria-label={`Preview ${file.name}`}
          >
            <FilePdfOutlined className="pdf-tile-icon" />
            <span className="pdf-tile-label">PDF</span>
          </button>
        ) : null}
        {kind === "zip" ? <ZipPreview file={file} /> : null}
        {kind === "text" ? <TextPreview file={file} /> : null}
        {kind === "other" ? <FileOutlined className="preview-other-icon" /> : null}
        {action ? <div className="preview-card-action">{action}</div> : null}
      </div>
      <div className="preview-card-meta">
        <Tooltip title={file.name}>
          <span className="preview-card-name">{file.name}</span>
        </Tooltip>
        <span className="preview-card-size">{formatBytes(file.size)}</span>
      </div>
      {kind === "pdf" ? (
        <Modal
          open={pdfOpen}
          onCancel={() => setPdfOpen(false)}
          title={file.name}
          footer={null}
          centered
          width="min(860px, 94vw)"
        >
          {url ? <iframe src={url} title={file.name} className="pdf-frame" /> : null}
          <p className="pdf-hint">
            Rendered by the browser built-in PDF viewer. If nothing appears, your browser cannot
            display PDFs inline.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}

export function FilePreviewGrid({ children }: { children: ReactNode }) {
  return <div className="preview-grid">{children}</div>;
}
