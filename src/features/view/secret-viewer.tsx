"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Input,
  Result,
  Spin,
  Tooltip,
  Typography,
} from "antd";
import {
  CodeOutlined,
  CopyOutlined,
  DownloadOutlined,
  DropboxOutlined,
  EyeOutlined,
  FireOutlined,
  GoogleOutlined,
  KeyOutlined,
  LinkOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  RetweetOutlined,
  ShareAltOutlined,
} from "@ant-design/icons";
import { FilePreviewCard, FilePreviewGrid } from "@/components/file-preview";
import { MarkdownView } from "@/components/markdown-view";
import {
  fetchSecret,
  peekSecret,
  type SecretMetadata,
  type SecretResponse,
} from "@/lib/api";
import { unpackFiles } from "@/lib/bundle";
import {
  isDropboxConfigured,
  isGoogleDriveConfigured,
  saveToDropbox,
  saveToGoogleDrive,
  type CloudProvider,
} from "@/lib/cloud-save";
import { decodeBase64Url, decryptBytes, deriveKey, importKey } from "@/lib/crypto";
import { extractKey, extractSalt, parseFragment } from "@/lib/link-fragment";
import { unpackPaste } from "@/lib/paste-payload";
import { setRepostDraft } from "@/lib/repost";
import { shareLink as shareSecretLink, useCanWebShare } from "@/lib/share";
import { createZip } from "@/lib/zip";

const { Text, Title } = Typography;

// Build-time configuration (`NEXT_PUBLIC_*` is inlined by Next.js).
const GOOGLE_DRIVE_ENABLED = isGoogleDriveConfigured();
const DROPBOX_ENABLED = isDropboxConfigured();
const CLOUD_SAVE_ENABLED = GOOGLE_DRIVE_ENABLED || DROPBOX_ENABLED;

interface DecryptedPaste {
  kind: "paste";
  markdown?: boolean;
  source?: boolean;
  text: string;
}

interface DecryptedFiles {
  kind: "file";
  files: File[];
  note?: string;
}

type DecryptedContent = DecryptedPaste | DecryptedFiles;

/** Where the key came from — drives the hint shown when it does not work. */
type KeySource = "fragment" | "entered";

type ViewerState =
  | { status: "loading" }
  | { status: "error"; title: string; message: string; retryable: boolean }
  | { status: "confirm"; metadata: SecretMetadata }
  | { status: "key"; metadata: SecretMetadata; error?: KeySource }
  | { status: "password"; metadata: SecretMetadata; salt: string | null }
  | { status: "ready"; secret: SecretResponse; shareLink: string; content: DecryptedContent };

/** Code-style paste view: sticky line numbers, zebra-striped rows. */
function PasteCodeView({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="paste-code">
      <div className="paste-code-inner">
        {lines.map((line, index) => (
          <div className="paste-code-line" key={index}>
            <span className="paste-code-ln" aria-hidden="true">
              {index + 1}
            </span>
            <span className="paste-code-text">{line}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Burn-after-read secrets the user already confirmed in this tab. A remount
 * (back navigation, Strict Mode) must not ask again after the user committed.
 */
const openedBurnSecrets = new Set<string>();

export function SecretViewer({ pasteId }: { pasteId: string }) {
  const { message } = App.useApp();
  const canShare = useCanWebShare();
  const router = useRouter();
  const [state, setState] = useState<ViewerState>({ status: "loading" });
  const [password, setPassword] = useState("");
  const [saltInput, setSaltInput] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [manualKey, setManualKey] = useState<{ pasteId: string; key: string } | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [cloudSave, setCloudSave] = useState<CloudProvider | null>(null);
  const [markdownSource, setMarkdownSource] = useState(false);

  const finalize = useCallback(
    (secret: SecretResponse, plain: Uint8Array<ArrayBuffer>, fragment: string) => {
      // Drop the fragment from the address bar so the key does not linger in history.
      window.history.replaceState(null, "", window.location.pathname);
      const shareLink = `${window.location.origin}/p/${pasteId}#${fragment}`;
      if (secret.kind === "file") {
        const bundle = unpackFiles(plain);
        const files = bundle.files.map(
          (entry) => new File([entry.bytes], entry.name, { type: entry.type }),
        );
        setState({
          status: "ready",
          secret,
          shareLink,
          content: { kind: "file", files, note: bundle.note },
        });
      } else {
        const paste = unpackPaste(plain);
        setMarkdownSource(false);
        setState({
          status: "ready",
          secret,
          shareLink,
          content: {
            kind: "paste",
            text: paste.text,
            markdown: paste.markdown,
            source: paste.source,
          },
        });
      }
    },
    [pasteId],
  );

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const manual = manualKey?.pasteId === pasteId ? manualKey : null;
      const rawFragment = manual ? manual.key : window.location.hash.slice(1);
      // Keys live bare in the fragment (#<base64url>); legacy #k=<key> links still open.
      const { salt, key: rawKey } = parseFragment(rawFragment);
      const keySource: KeySource = manual ? "entered" : "fragment";

      let metadata: SecretMetadata | null;
      try {
        metadata = await peekSecret(pasteId);
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            title: "Could not reach the server",
            message: "The request failed. Check your connection and try again.",
            retryable: true,
          });
        }
        return;
      }
      if (cancelled) {
        return;
      }

      if (!metadata) {
        setState({
          status: "error",
          title: "Secret unavailable",
          message: "This secret does not exist or has already been destroyed.",
          retryable: false,
        });
        return;
      }

      // Incomplete links can be completed on the page — ask for the missing part
      // before the secret is touched. Password-protected secrets need both the
      // password and the salt when the fragment is missing.
      if (metadata.passwordProtected) {
        // Nothing has been fetched yet: the consuming GET only happens when the
        // password is submitted, so backing out at the password screen keeps
        // burn-after-read secrets alive. That screen carries the one-time warning.
        setState({ status: "password", metadata, salt });
        return;
      }

      if (!rawKey) {
        setState({
          status: "key",
          metadata,
          error: rawFragment.trim().length > 0 ? "fragment" : undefined,
        });
        return;
      }

      // Validate the key material before a burn-after-read secret is fetched. A
      // malformed key in the link asks for the key instead of consuming the secret.
      let key: CryptoKey;
      try {
        key = await importKey(rawKey);
      } catch {
        if (!cancelled) {
          setState({ status: "key", metadata, error: keySource });
        }
        return;
      }
      if (cancelled) {
        return;
      }

      if (metadata.destroyAfterRead && !openedBurnSecrets.has(pasteId)) {
        setState({ status: "confirm", metadata });
        return;
      }

      let secret: SecretResponse | null;
      try {
        secret = await fetchSecret(pasteId);
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            title: "Could not reach the server",
            message: "The request failed. Check your connection and try again.",
            retryable: true,
          });
        }
        return;
      }
      if (cancelled) {
        return;
      }

      if (!secret) {
        setState({
          status: "error",
          title: "Secret unavailable",
          message: "This secret does not exist or has already been destroyed.",
          retryable: false,
        });
        return;
      }

      let plain: Uint8Array<ArrayBuffer>;
      try {
        plain = await decryptBytes(decodeBase64Url(secret.ciphertext), key);
      } catch {
        // The key did not decrypt the secret — offer the key input with a hint.
        if (!cancelled) {
          setState({ status: "key", metadata, error: keySource });
        }
        return;
      }
      if (cancelled) {
        return;
      }

      try {
        finalize(secret, plain, rawKey);
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            title: "Could not decrypt this secret",
            message: "The link may be corrupted or the decryption key does not match.",
            retryable: false,
          });
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [pasteId, finalize, attempt, manualKey]);

  const handleKeySubmit = async () => {
    if (state.status !== "key" || unlocking) {
      return;
    }
    const key = extractKey(keyInput);
    if (!key) {
      message.warning("Enter the missing part of the link — the part after the #.");
      return;
    }
    setUnlocking(true);
    try {
      // Rejects malformed key material before a burn-after-read secret is fetched.
      await importKey(key);
    } catch {
      setUnlocking(false);
      message.warning("That does not look like a valid decryption key.");
      return;
    }
    setManualKey({ pasteId, key });
    setState({ status: "loading" });
    setUnlocking(false);
  };

  const handleUnlock = async () => {
    if (state.status !== "password" || unlocking) {
      return;
    }
    const linkedSalt = state.salt;
    const salt = linkedSalt ?? extractSalt(saltInput);
    if (password.length === 0) {
      message.warning("Please enter the password.");
      return;
    }
    if (!salt) {
      message.warning("Please enter the salt from the shared link.");
      return;
    }
    if (!linkedSalt) {
      try {
        decodeBase64Url(salt);
      } catch {
        message.warning("That does not look like a valid salt.");
        return;
      }
    }
    setUnlocking(true);
    try {
      let secret: SecretResponse | null;
      try {
        // Commit point: for burn-after-read secrets this GET destroys them. A
        // wrong password stays retryable because `fetchSecret` caches the
        // ciphertext for the rest of the page session.
        secret = await fetchSecret(pasteId);
      } catch {
        message.error("Could not reach the server. Check your connection and try again.");
        return;
      }
      if (!secret) {
        setState({
          status: "error",
          title: "Secret unavailable",
          message: "This secret does not exist or has already been destroyed.",
          retryable: false,
        });
        return;
      }
      try {
        const key = await deriveKey(password, salt);
        const plain = await decryptBytes(decodeBase64Url(secret.ciphertext), key);
        finalize(secret, plain, `s=${salt}`);
      } catch {
        message.error(
          linkedSalt
            ? "Wrong password. The secret could not be decrypted."
            : "Wrong password or salt. The secret could not be decrypted.",
        );
      }
    } finally {
      setUnlocking(false);
    }
  };

  const handleConfirmRead = () => {
    if (state.status !== "confirm") {
      return;
    }
    openedBurnSecrets.add(pasteId);
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success("Copied to clipboard.");
    } catch {
      message.error("Copying to the clipboard failed.");
    }
  };

  const handleShare = async () => {
    if (state.status !== "ready") {
      return;
    }
    try {
      await shareSecretLink(state.shareLink);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Sharing failed.");
    }
  };

  const handleDownload = (file: File) => {
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadText = () => {
    if (state.status !== "ready" || state.content.kind !== "paste") {
      return;
    }
    const blob = new Blob([state.content.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `sharezk-${pasteId}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadZip = async () => {
    if (state.status !== "ready" || state.content.kind !== "file" || zipping) {
      return;
    }
    setZipping(true);
    try {
      const zip = await createZip(
        await Promise.all(
          state.content.files.map(async (file) => ({
            name: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
        ),
      );
      const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `sharezk-${pasteId}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      message.error("Could not create the ZIP archive.");
    } finally {
      setZipping(false);
    }
  };

  const handleCloudSave = async (provider: CloudProvider) => {
    if (state.status !== "ready" || state.content.kind !== "file" || cloudSave) {
      return;
    }
    const files = state.content.files;
    setCloudSave(provider);
    try {
      const count =
        provider === "google-drive" ? await saveToGoogleDrive(files) : await saveToDropbox(files);
      const label = provider === "google-drive" ? "Google Drive" : "Dropbox";
      message.success(`${count} ${count === 1 ? "file" : "files"} saved to ${label}.`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Saving to the cloud failed.");
    } finally {
      setCloudSave(null);
    }
  };

  const handleRepost = () => {
    if (state.status !== "ready") {
      return;
    }
    if (state.content.kind === "paste") {
      setRepostDraft({
        mode: "paste",
        text: state.content.text,
        markdown: state.content.markdown,
      });
    } else {
      setRepostDraft({
        mode: "file",
        files: state.content.files,
        note: state.content.note,
      });
    }
    router.push("/");
  };

  const shell = (children: ReactNode) => (
    <main className="page page-centered">
      <div className="page-content" style={{ maxWidth: 560 }}>
        {children}
      </div>
    </main>
  );

  if (state.status === "loading") {
    return shell(
      <Flex align="center" justify="center" style={{ padding: "64px 0" }}>
        <Spin size="large" />
      </Flex>,
    );
  }

  if (state.status === "error") {
    return shell(
      <Result
        status={state.retryable ? "error" : "warning"}
        title={state.title}
        subTitle={state.message}
        extra={
          <Flex gap={8} justify="center" wrap>
            {state.retryable ? (
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => {
                  setState({ status: "loading" });
                  setAttempt((value) => value + 1);
                }}
              >
                Try again
              </Button>
            ) : null}
            <Link href="/">
              <Button type={state.retryable ? "default" : "primary"}>
                Create a new secret
              </Button>
            </Link>
          </Flex>
        }
      />,
    );
  }

  if (state.status === "key") {
    const invalid = state.error !== undefined;
    return shell(
      <Card>
        <Flex vertical gap={16}>
          <Flex vertical align="center" gap={4}>
            <KeyOutlined style={{ fontSize: 28 }} />
            <Title level={4} style={{ margin: "8px 0 0" }}>
              {invalid ? "Invalid decryption key" : "Incomplete link"}
            </Title>
            <Text type="secondary" style={{ textAlign: "center" }}>
              {invalid
                ? "Enter the decryption key or paste the full link to open this secret."
                : "This link is missing its decryption key. Paste the full link or just the part after the #."}
            </Text>
          </Flex>
          {invalid ? (
            <Alert
              type="warning"
              showIcon
              title={
                state.error === "fragment"
                  ? "The key in this link is invalid"
                  : "That key does not decrypt this secret"
              }
              description={
                state.error === "fragment"
                  ? "It may be corrupted, incomplete or belong to a different secret. Enter the correct decryption key below."
                  : "Check the key and try again — or paste the full link."
              }
            />
          ) : null}
          <Input
            size="large"
            placeholder="Full link or #key"
            value={keyInput}
            onChange={(event) => setKeyInput(event.target.value)}
            onPressEnter={() => {
              void handleKeySubmit();
            }}
            autoFocus
          />
          <Button
            type="primary"
            size="large"
            block
            loading={unlocking}
            onClick={() => {
              void handleKeySubmit();
            }}
          >
            Open secret
          </Button>
        </Flex>
      </Card>,
    );
  }

  if (state.status === "confirm") {
    return shell(
      <Card>
        <Flex vertical gap={16}>
          <Flex vertical align="center" gap={4}>
            <FireOutlined style={{ fontSize: 28 }} />
            <Title level={4} style={{ margin: "8px 0 0" }}>
              This secret can only be opened once
            </Title>
            <Text type="secondary" style={{ textAlign: "center" }}>
              {state.metadata.kind === "file" ? "This secret contains files. " : ""}
              Only one view is left. Opening it destroys the secret and it cannot be read
              afterwards. Do you really want to open it now?
            </Text>
          </Flex>
          <Button
            type="primary"
            size="large"
            block
            icon={<EyeOutlined />}
            onClick={handleConfirmRead}
          >
            Yes, open it
          </Button>
          <Link href="/">
            <Button size="large" block>
              Cancel
            </Button>
          </Link>
        </Flex>
      </Card>,
    );
  }

  if (state.status === "password") {
    const oneTime = state.metadata.destroyAfterRead;
    const saltMissing = state.salt === null;
    return shell(
      <Card>
        <Flex vertical gap={16}>
          <Flex vertical align="center" gap={4}>
            {oneTime ? (
              <FireOutlined style={{ fontSize: 28 }} />
            ) : (
              <LockOutlined style={{ fontSize: 28 }} />
            )}
            <Title level={4} style={{ margin: "8px 0 0" }}>
              This secret is password protected
            </Title>
            <Text type="secondary" style={{ textAlign: "center" }}>
              {saltMissing
                ? "This link is missing its password salt. Enter both the password and the salt from the shared link."
                : "Enter the password you received from the sender."}
            </Text>
          </Flex>
          {oneTime ? (
            <Alert
              type="warning"
              showIcon
              title="This secret can only be opened once"
              description="Unlocking destroys it on the server and it cannot be read afterwards. If you are not ready to read it now, just leave this page — until you unlock it, the secret stays intact."
            />
          ) : null}
          {saltMissing ? (
            <Input
              size="large"
              placeholder="Salt or full link"
              value={saltInput}
              onChange={(event) => setSaltInput(event.target.value)}
              onPressEnter={() => {
                void handleUnlock();
              }}
              autoFocus
            />
          ) : null}
          <Input.Password
            size="large"
            placeholder="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onPressEnter={() => {
              void handleUnlock();
            }}
            autoFocus={!saltMissing}
          />
          <Button
            type="primary"
            size="large"
            block
            loading={unlocking}
            onClick={() => {
              void handleUnlock();
            }}
          >
            {oneTime ? "Unlock and open once" : "Unlock secret"}
          </Button>
        </Flex>
      </Card>,
    );
  }

  const { secret, shareLink, content } = state;
  const cardTitle =
    content.kind === "paste"
      ? "Shared secret"
      : content.files.length > 1
        ? "Shared files"
        : "Shared file";

  return shell(
    <Flex vertical gap={16}>
      <Card
        title={cardTitle}
        extra={
          <Flex gap={8} wrap justify="flex-end">
            {content.kind === "paste" && content.markdown && !content.source ? (
              <Button
                icon={markdownSource ? <EyeOutlined /> : <CodeOutlined />}
                onClick={() => setMarkdownSource((value) => !value)}
              >
                {markdownSource ? "Rendered" : "Source"}
              </Button>
            ) : null}
            {secret.destroyedAfterRead ? (
              <Tooltip title="The original link is dead after the first read. Repost hands this content to the create form for a fresh secret.">
                <Button icon={<RetweetOutlined />} onClick={handleRepost}>
                  Repost
                </Button>
              </Tooltip>
            ) : (
              <>
                <Button
                  icon={<LinkOutlined />}
                  onClick={() => {
                    void handleCopy(shareLink);
                  }}
                >
                  Copy link
                </Button>
                {canShare ? (
                  <Button
                    icon={<ShareAltOutlined />}
                    onClick={() => {
                      void handleShare();
                    }}
                  >
                    Share
                  </Button>
                ) : null}
              </>
            )}
          </Flex>
        }
      >
        {content.kind === "paste" ? (
          <Flex vertical gap={12}>
            {content.markdown && !content.source && !markdownSource ? (
              <div className="secret-paste-box">
                <MarkdownView text={content.text} />
              </div>
            ) : (
              <PasteCodeView text={content.text} />
            )}
            <Flex align="center" justify="space-between" gap={8} wrap>
              <Button icon={<DownloadOutlined />} onClick={handleDownloadText}>
                Download .txt
              </Button>
              <Button
                icon={<CopyOutlined />}
                onClick={() => {
                  void handleCopy(content.text);
                }}
              >
                Copy
              </Button>
            </Flex>
          </Flex>
        ) : (
          <Flex vertical gap={12}>
            {content.note ? <div className="secret-note">{content.note}</div> : null}
            <FilePreviewGrid>
              {content.files.map((file, index) => (
                <FilePreviewCard
                  key={`${index}-${file.name}`}
                  file={file}
                  action={
                    <Button
                      size="small"
                      shape="circle"
                      icon={<DownloadOutlined />}
                      aria-label={`Download ${file.name}`}
                      onClick={() => handleDownload(file)}
                    />
                  }
                />
              ))}
            </FilePreviewGrid>
            {CLOUD_SAVE_ENABLED ? (
              <Flex vertical gap={6}>
                <Flex gap={8} wrap align="center">
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    Save to:
                  </Text>
                  {GOOGLE_DRIVE_ENABLED ? (
                    <Button
                      size="small"
                      icon={<GoogleOutlined />}
                      loading={cloudSave === "google-drive"}
                      disabled={cloudSave !== null && cloudSave !== "google-drive"}
                      onClick={() => {
                        void handleCloudSave("google-drive");
                      }}
                    >
                      Google Drive
                    </Button>
                  ) : null}
                  {DROPBOX_ENABLED ? (
                    <Button
                      size="small"
                      icon={<DropboxOutlined />}
                      loading={cloudSave === "dropbox"}
                      disabled={cloudSave !== null && cloudSave !== "dropbox"}
                      onClick={() => {
                        void handleCloudSave("dropbox");
                      }}
                    >
                      Dropbox
                    </Button>
                  ) : null}
                </Flex>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  Uploads the decrypted files to your own cloud account.
                </Text>
              </Flex>
            ) : null}
            <Flex align="center" justify="space-between" gap={8} wrap>
              <Button
                icon={<DownloadOutlined />}
                loading={zipping}
                onClick={() => {
                  void handleDownloadZip();
                }}
              >
                Download all (.zip)
              </Button>
            </Flex>
          </Flex>
        )}
      </Card>

      {secret.destroyedAfterRead && (
        <Alert
          type="info"
          showIcon
          title="Destroyed after read"
          description="This secret has been removed from the server and cannot be opened again."
        />
      )}

      {secret.remainingViews !== null && secret.remainingViews > 0 && (
        <Alert
          type="info"
          showIcon
          title="Limited views"
          description={`This secret can still be opened ${secret.remainingViews} more ${
            secret.remainingViews === 1 ? "time" : "times"
          }.`}
        />
      )}

      <Flex vertical align="center" gap={8} style={{ paddingTop: 4 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          Want to share something yourself?
        </Text>
        <Link href="/">
          <Button icon={<PlusOutlined />}>Create your own secret</Button>
        </Link>
      </Flex>
    </Flex>,
  );
}


