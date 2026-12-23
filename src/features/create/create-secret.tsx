"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Form,
  Input,
  Modal,
  Popconfirm,
  QRCode,
  Segmented,
  Select,
  Switch,
  Typography,
  Upload,
  theme,
  type UploadFile,
} from "antd";
import {
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  FileMarkdownOutlined,
  FileTextOutlined,
  FireOutlined,
  InboxOutlined,
  LockOutlined,
  MailOutlined,
  PlusOutlined,
  QrcodeOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  ShareAltOutlined,
  XOutlined,
} from "@ant-design/icons";
import { FilePreviewCard, FilePreviewGrid } from "@/components/file-preview";
import { createSecret, deleteSecret } from "@/lib/api";
import { fetchLimits } from "@/lib/config";
import { DEFAULT_LIMITS, formatMegabytes, type AppLimits } from "@/lib/limits";
import { MarkdownEditor } from "@/features/create/markdown-editor";
import { packFiles } from "@/lib/bundle";
import {
  deriveKey,
  encodeBase64Url,
  encryptBytes,
  exportKey,
  generateKey,
  generateSalt,
} from "@/lib/crypto";
import { stripMetadata } from "@/lib/metadata";
import { packPaste } from "@/lib/paste-payload";
import { clearRepostDraft, peekRepostDraft } from "@/lib/repost";
import { shareLink, useCanWebShare } from "@/lib/share";
import type { RcFile } from "antd/es/upload/interface";

const { Text } = Typography;

type UploadMode = "paste" | "file";

interface CreateFormValues {
  ttl: number;
  destroyAfterRead: boolean;
  markdown: boolean;
  stripMetadata: boolean;
  passwordEnabled: boolean;
  password?: string;
  emailEnabled: boolean;
  email?: string;
}

interface CreatedSecret {
  id: string;
  deleteToken: string;
  link: string;
  email?: string;
  kind: UploadMode;
  destroyAfterRead: boolean;
  passwordProtected: boolean;
}

const ttlOptions = [
  { value: 3600, label: "1 hour" },
  { value: 21600, label: "6 hours" },
  { value: 86400, label: "1 day" },
  { value: 259200, label: "3 days" },
  { value: 604800, label: "7 days" },
  { value: 2592000, label: "30 days" },
];

function buildMailto(email: string, link: string): string {
  const subject = "A secret was shared with you";
  const body = [
    "Hi,",
    "",
    "a secret was shared with you via sharezk.",
    "Open the link below to reveal it:",
    "",
    link,
    "",
    "The link contains the decryption key. Do not forward it.",
  ].join("\n");
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function buildTweetUrl(link: string): string {
  const text =
    "I shared a secret via sharezk — encrypted in the browser and gone once it is read:";
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`;
}

function toUploadFiles(files: File[]): UploadFile[] {
  return files.map((file, index) => ({
    uid: `repost-${index}`,
    name: file.name,
    status: "done",
    originFileObj: file as RcFile,
  }));
}

interface OptionRowProps {
  icon: ReactNode;
  title: string;
  description: string;
  control: ReactNode;
  active?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}

function OptionRow({
  icon,
  title,
  description,
  control,
  active = true,
  onToggle,
  children,
}: OptionRowProps) {
  const { token } = theme.useToken();

  return (
    <div className="option-row" style={{ padding: "14px 16px" }}>
      <Flex
        align="center"
        justify="space-between"
        gap={16}
        onClick={onToggle}
        style={{
          cursor: onToggle ? "pointer" : undefined,
          userSelect: onToggle ? "none" : undefined,
        }}
      >
        <Flex align="center" gap={12} style={{ minWidth: 0 }}>
          <span
            aria-hidden
            style={{
              display: "grid",
              placeItems: "center",
              width: 34,
              height: 34,
              borderRadius: 10,
              fontSize: 16,
              flexShrink: 0,
              transition: "background-color 0.2s ease, color 0.2s ease",
              backgroundColor: active ? token.colorPrimaryBg : token.colorFillSecondary,
              color: active ? token.colorPrimary : token.colorTextTertiary,
            }}
          >
            {icon}
          </span>
          <div style={{ minWidth: 0 }}>
            <Text strong style={{ display: "block" }}>
              {title}
            </Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {description}
            </Text>
          </div>
        </Flex>
        <div style={{ flexShrink: 0 }} onClick={(event) => event.stopPropagation()}>
          {control}
        </div>
      </Flex>
      {children ? <div style={{ paddingLeft: 46, marginTop: 12 }}>{children}</div> : null}
    </div>
  );
}

export function CreateSecret() {
  const { message } = App.useApp();
  const canShare = useCanWebShare();
  const [form] = Form.useForm<CreateFormValues>();
  const [mode, setMode] = useState<UploadMode>(() => peekRepostDraft()?.mode ?? "paste");
  const [text, setText] = useState(() => {
    const draft = peekRepostDraft();
    return draft?.mode === "paste" ? draft.text : "";
  });
  const [fileList, setFileList] = useState<UploadFile[]>(() => {
    const draft = peekRepostDraft();
    return draft?.mode === "file" ? toUploadFiles(draft.files) : [];
  });
  const [note, setNote] = useState(() => {
    const draft = peekRepostDraft();
    return draft?.mode === "file" ? (draft.note ?? "") : "";
  });
  const [initialMarkdown] = useState(() => {
    const draft = peekRepostDraft();
    return draft?.mode === "paste" ? (draft.markdown ?? false) : false;
  });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedSecret | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [limits, setLimits] = useState<AppLimits>(DEFAULT_LIMITS);

  // A repost draft is picked up once — reloading the page starts clean.
  useEffect(() => {
    clearRepostDraft();
  }, []);

  // Upload limits are admin-configurable; pick up the active values once.
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const fetched = await fetchLimits();
      if (!cancelled) {
        setLimits(fetched);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const destroyAfterRead = Form.useWatch("destroyAfterRead", form) ?? false;
  const markdownEnabled = Form.useWatch("markdown", form) ?? false;
  const stripMetadataEnabled = Form.useWatch("stripMetadata", form) ?? false;
  const passwordEnabled = Form.useWatch("passwordEnabled", form) ?? false;
  const emailEnabled = Form.useWatch("emailEnabled", form) ?? false;

  const fileTotalSize = fileList.reduce((sum, item) => sum + (item.originFileObj?.size ?? 0), 0);
  const totalTooLarge = mode === "file" && fileTotalSize > limits.maxTotalSizeBytes;
  const hasContent =
    mode === "paste" ? text.trim().length > 0 : fileList.length > 0 && !totalTooLarge;
  const mailtoHref = created ? buildMailto(created.email ?? "", created.link) : undefined;
  const tweetHref = created ? buildTweetUrl(created.link) : undefined;

  const handleCreate = async (values: CreateFormValues) => {
    if (!hasContent || creating) {
      return;
    }

    let plain: Uint8Array<ArrayBuffer>;
    let kind: UploadMode;

    if (mode === "paste") {
      plain = packPaste({ text, markdown: values.markdown });
      kind = "paste";
    } else {
      const files: File[] = [];
      for (const item of fileList) {
        if (item.originFileObj) {
          files.push(item.originFileObj);
        }
      }
      if (files.length === 0 || totalTooLarge) {
        return;
      }
      const inputs = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          type: file.type || "application/octet-stream",
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      const prepared = values.stripMetadata
        ? await Promise.all(
            inputs.map(async (input) => ({
              ...input,
              bytes: await stripMetadata(input),
            })),
          )
        : inputs;
      plain = packFiles(prepared, note.trim() || undefined);
      kind = "file";
    }

    setCreating(true);
    try {
      let key: CryptoKey;
      let fragment: string;
      if (values.passwordEnabled && values.password) {
        const salt = generateSalt();
        key = await deriveKey(values.password, salt);
        fragment = `s=${salt}`;
      } else {
        key = await generateKey();
        fragment = await exportKey(key);
      }

      const ciphertext = encodeBase64Url(await encryptBytes(plain, key));

      const { id, deleteToken } = await createSecret({
        ciphertext,
        kind,
        ttlSeconds: values.ttl,
        destroyAfterRead: values.destroyAfterRead,
        passwordProtected: Boolean(values.passwordEnabled),
      });

      const link = `${window.location.origin}/p/${id}#${fragment}`;
      const email = values.emailEnabled && values.email ? values.email : undefined;
      setCreated({
        id,
        deleteToken,
        link,
        email,
        kind,
        destroyAfterRead: values.destroyAfterRead,
        passwordProtected: Boolean(values.passwordEnabled),
      });

      if (email) {
        // Client-side handoff to the local mail app: the server never sees the
        // recipient or the fragment (key / salt).
        window.location.href = buildMailto(email, link);
      }
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : "Could not create the secret. Please try again.",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!created || deleting) {
      return;
    }
    setDeleting(true);
    try {
      const removed = await deleteSecret(created.id, created.deleteToken);
      setDeleted(true);
      if (removed) {
        message.success("The secret was deleted. The link no longer works.");
      } else {
        message.info("This secret no longer exists.");
      }
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : "Deleting the secret failed. Please try again.",
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleRemoveFile = (uid: string) => {
    setFileList((current) => current.filter((item) => item.uid !== uid));
  };

  const handleCopyLink = async () => {
    if (!created) {
      return;
    }
    try {
      await navigator.clipboard.writeText(created.link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      message.error("Copying the link failed. Please copy it manually.");
    }
  };

  const handleShare = async () => {
    if (!created) {
      return;
    }
    try {
      await shareLink(created.link, "A secret was shared with you via sharezk.");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Sharing failed.");
    }
  };

  const handleReset = () => {
    setCreated(null);
    setMode("paste");
    setText("");
    setFileList([]);
    setNote("");
    setCopied(false);
    setQrOpen(false);
    setDeleted(false);
    setDeleting(false);
    form.resetFields();
  };

  return (
    <main className="page">
      <div className="page-content">
        {created && deleted ? (
          <Card>
            <Flex vertical gap={16}>
              <Alert
                type="success"
                showIcon
                title="Secret deleted"
                description="The link is dead — nobody can open this secret anymore."
              />
              <div>
                <Button icon={<PlusOutlined />} onClick={handleReset}>
                  Create another
                </Button>
              </div>
            </Flex>
          </Card>
        ) : created ? (
          <>
            <Card>
              <Flex vertical gap={16}>
                <Alert
                  type="success"
                  showIcon
                  title="Secret created"
                  description="The encrypted secret is stored on the server. Share the link below."
                />
                <div>
                  <Text type="secondary" style={{ display: "block", marginBottom: 6 }}>
                    Secret link — click to copy
                  </Text>
                  <button
                    type="button"
                    className="link-pill"
                    onClick={() => {
                      void handleCopyLink();
                    }}
                    aria-label="Copy secret link to clipboard"
                  >
                    <span className="link-pill-url">{created.link}</span>
                    <span className={copied ? "link-pill-action copied" : "link-pill-action"}>
                      {copied ? <CheckOutlined /> : <CopyOutlined />}
                      {copied ? "Copied" : "Copy"}
                    </span>
                  </button>
                </div>
                <Flex gap={8} wrap>
                  <Button icon={<QrcodeOutlined />} onClick={() => setQrOpen(true)}>
                    QR code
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
                  <Button icon={<SendOutlined />} href={mailtoHref}>
                    Send via email
                  </Button>
                  <Button
                    icon={<XOutlined />}
                    href={tweetHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Post on X
                  </Button>
                  <Popconfirm
                    title="Delete this secret now?"
                    description="The link will stop working immediately and cannot be restored."
                    okText="Delete"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => {
                      void handleDelete();
                    }}
                  >
                    <Button danger icon={<DeleteOutlined />} loading={deleting}>
                      Delete now
                    </Button>
                  </Popconfirm>
                </Flex>
                <Alert
                  type="warning"
                  showIcon
                  title="Share carefully"
                  description={
                    created.passwordProtected
                      ? "The link only contains the password salt. The recipient needs the password you set to decrypt the secret."
                      : "The link contains the decryption key in the fragment (#…). It never reaches the server — anyone with the link can read the secret."
                  }
                />
                {created.destroyAfterRead && (
                  <Text type="secondary">
                    This secret will be destroyed the first time it is opened.
                  </Text>
                )}
                <div>
                  <Button icon={<PlusOutlined />} onClick={handleReset}>
                    Create another
                  </Button>
                </div>
              </Flex>
            </Card>

            <Modal
              open={qrOpen}
              onCancel={() => setQrOpen(false)}
              title="Scan to open"
              footer={null}
              centered
              width={380}
            >
              <Flex vertical align="center" gap={12} style={{ paddingTop: 8 }}>
                <QRCode value={created.link} size={224} bordered={false} />
                <Text type="secondary" style={{ textAlign: "center" }}>
                  Scan with your phone camera. The code contains the full link, including the
                  decryption key.
                </Text>
              </Flex>
            </Modal>
          </>
        ) : (
          <Card>
            <Form<CreateFormValues>
              form={form}
              layout="vertical"
              initialValues={{
                ttl: 86400,
                destroyAfterRead: false,
                markdown: initialMarkdown,
                stripMetadata: true,
                passwordEnabled: false,
                emailEnabled: false,
              }}
              onFinish={handleCreate}
            >
              <Segmented
                block
                value={mode}
                onChange={(value) => setMode(value as UploadMode)}
                options={[
                  { value: "paste", label: "Paste", icon: <FileTextOutlined /> },
                  { value: "file", label: "Upload file", icon: <CloudUploadOutlined /> },
                ]}
              />

              {mode === "paste" ? (
                markdownEnabled ? (
                  <MarkdownEditor value={text} onChange={setText} />
                ) : (
                  <Input.TextArea
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder="Paste your secret here…"
                    autoSize={{ minRows: 8, maxRows: 16 }}
                    style={{ marginTop: 16 }}
                  />
                )
              ) : (
                <>
                  <Upload.Dragger
                    style={{ marginTop: 16 }}
                    multiple
                    showUploadList={false}
                    fileList={fileList}
                    beforeUpload={(file) => {
                      if (file.size > limits.maxFileSizeBytes) {
                        message.error(
                          `${file.name} is larger than ${formatMegabytes(limits.maxFileSizeBytes)}.`,
                        );
                        return Upload.LIST_IGNORE;
                      }
                      return false;
                    }}
                    onChange={({ fileList: next }) => setFileList(next)}
                  >
                    <p className="ant-upload-drag-icon">
                      <InboxOutlined />
                    </p>
                    <p className="ant-upload-text">Click or drag files to this area</p>
                    <p className="ant-upload-hint">
                      Up to {formatMegabytes(limits.maxFileSizeBytes)} per file,{" "}
                      {formatMegabytes(limits.maxTotalSizeBytes)} in total — encrypted in your
                      browser before upload
                    </p>
                  </Upload.Dragger>

                  {fileList.length > 0 ? (
                    <div style={{ marginTop: 12 }}>
                      <FilePreviewGrid>
                        {fileList.map((item) =>
                          item.originFileObj ? (
                            <FilePreviewCard
                              key={item.uid}
                              file={item.originFileObj}
                              action={
                                <Button
                                  size="small"
                                  shape="circle"
                                  icon={<CloseOutlined />}
                                  aria-label={`Remove ${item.name}`}
                                  onClick={() => handleRemoveFile(item.uid)}
                                />
                              }
                            />
                          ) : null,
                        )}
                      </FilePreviewGrid>
                      {totalTooLarge ? (
                        <Text
                          type="danger"
                          style={{ display: "block", marginTop: 8, fontSize: 12 }}
                        >
                          The selected files exceed the{" "}
                          {formatMegabytes(limits.maxTotalSizeBytes)} limit. Remove some files
                          to continue.
                        </Text>
                      ) : null}
                    </div>
                  ) : null}

                  <Input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Add a note for the recipient (optional)"
                    maxLength={280}
                    allowClear
                    style={{ marginTop: 12 }}
                  />
                </>
              )}

              <div className="settings-panel">
                <OptionRow
                  icon={<ClockCircleOutlined />}
                  title="Delete after"
                  description="The secret is removed automatically after this time."
                  control={
                    <Form.Item name="ttl" noStyle>
                      <Select options={ttlOptions} style={{ width: 128 }} />
                    </Form.Item>
                  }
                />
                <div className="settings-pair">
                  <OptionRow
                    icon={<FireOutlined />}
                    title="Destroy after read"
                    description="Delete the secret the first time it is opened."
                    active={destroyAfterRead}
                    onToggle={() => form.setFieldValue("destroyAfterRead", !destroyAfterRead)}
                    control={
                      <Form.Item name="destroyAfterRead" valuePropName="checked" noStyle>
                        <Switch />
                      </Form.Item>
                    }
                  />
                  <OptionRow
                    icon={<LockOutlined />}
                    title="Password protection"
                    description="Require a password to open the secret."
                    active={passwordEnabled}
                    onToggle={() => form.setFieldValue("passwordEnabled", !passwordEnabled)}
                    control={
                      <Form.Item name="passwordEnabled" valuePropName="checked" noStyle>
                        <Switch />
                      </Form.Item>
                    }
                  >
                    {passwordEnabled ? (
                      <Form.Item
                        name="password"
                        style={{ marginBottom: 0 }}
                        rules={[
                          { required: true, message: "Please enter a password" },
                          { min: 8, message: "Use at least 8 characters" },
                        ]}
                      >
                        <Input.Password
                          autoFocus
                          prefix={<LockOutlined />}
                          placeholder="At least 8 characters"
                          autoComplete="new-password"
                        />
                      </Form.Item>
                    ) : null}
                  </OptionRow>
                </div>
                {mode === "paste" ? (
                  <OptionRow
                    icon={<FileMarkdownOutlined />}
                    title="Markdown formatting"
                    description="Render this paste as Markdown in the viewer."
                    active={markdownEnabled}
                    onToggle={() => form.setFieldValue("markdown", !markdownEnabled)}
                    control={
                      <Form.Item name="markdown" valuePropName="checked" noStyle>
                        <Switch />
                      </Form.Item>
                    }
                  />
                ) : null}
                {mode === "file" ? (
                  <OptionRow
                    icon={<SafetyCertificateOutlined />}
                    title="Strip metadata"
                    description="Remove EXIF, PDF info and other metadata from files before encryption."
                    active={stripMetadataEnabled}
                    onToggle={() => form.setFieldValue("stripMetadata", !stripMetadataEnabled)}
                    control={
                      <Form.Item name="stripMetadata" valuePropName="checked" noStyle>
                        <Switch />
                      </Form.Item>
                    }
                  />
                ) : null}
                <OptionRow
                  icon={<MailOutlined />}
                  title="Send email notification"
                  description="Notify the recipient by email."
                  active={emailEnabled}
                  onToggle={() => form.setFieldValue("emailEnabled", !emailEnabled)}
                  control={
                    <Form.Item name="emailEnabled" valuePropName="checked" noStyle>
                      <Switch />
                    </Form.Item>
                  }
                >
                  {emailEnabled ? (
                    <Form.Item
                      name="email"
                      style={{ marginBottom: 0, maxWidth: 380 }}
                      rules={[
                        { required: true, message: "Please enter an email address" },
                        { type: "email", message: "Please enter a valid email address" },
                      ]}
                      extra="Opens your mail client with the secret link — the server never sees the recipient or the key."
                    >
                      <Input
                        autoFocus
                        prefix={<MailOutlined />}
                        placeholder="name@example.com"
                        autoComplete="email"
                      />
                    </Form.Item>
                  ) : null}
                </OptionRow>
              </div>

              <Button
                type="primary"
                htmlType="submit"
                size="large"
                block
                loading={creating}
                disabled={!hasContent}
                icon={<LockOutlined />}
                style={{ marginTop: 20 }}
              >
                Create secret link
              </Button>
            </Form>
          </Card>
        )}
      </div>
    </main>
  );
}

