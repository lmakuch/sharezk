"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Input,
  InputNumber,
  Popconfirm,
  Result,
  Segmented,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableProps,
} from "antd";
import {
  ClearOutlined,
  DeleteOutlined,
  FireOutlined,
  LockOutlined,
  LogoutOutlined,
  MoonOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SunOutlined,
} from "@ant-design/icons";
import {
  adminLogin,
  adminLogout,
  deleteAdminSecret,
  fetchAdminSecrets,
  pruneAdminSecrets,
  updateAdminLimits,
  updateAdminTheme,
  type AdminSecret,
  type AdminSecretsLookup,
} from "@/lib/admin-api";
import type { ThemeMode } from "@/lib/theme-mode";

const { Text, Title } = Typography;

type Phase = "loading" | "login" | "disabled" | "error" | "ready";

function formatTimestamp(value: number): string {
  return new Date(value).toLocaleString();
}

/** Rough duration like "2d 12h 42min", "3h 5min", "42min" or "12s". */
function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}min`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}min`;
  }
  if (minutes > 0) {
    return `${minutes}min`;
  }
  return `${totalSeconds}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

function bytesToMegabytes(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function megabytesToBytes(megabytes: number): number {
  return Math.round(megabytes * 1024 * 1024);
}

export function AdminPanel() {
  const { message } = App.useApp();
  const [phase, setPhase] = useState<Phase>("loading");
  const [items, setItems] = useState<AdminSecret[]>([]);
  const [storage, setStorage] = useState<"postgres" | "memory">("memory");
  const [snapshotAt, setSnapshotAt] = useState(0);
  const [token, setToken] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fileLimitMb, setFileLimitMb] = useState<number | null>(10);
  const [totalLimitMb, setTotalLimitMb] = useState<number | null>(25);
  const [savingLimits, setSavingLimits] = useState(false);
  const [defaultTheme, setDefaultTheme] = useState<ThemeMode>("light");
  const [savingTheme, setSavingTheme] = useState(false);

  const applyLookup = useCallback((result: AdminSecretsLookup) => {
    if (result === "disabled") {
      setPhase("disabled");
      return;
    }
    if (result === "unauthorized") {
      setPhase("login");
      return;
    }
    setItems(result.items);
    setStorage(result.storage);
    setSnapshotAt(result.now);
    setFileLimitMb(bytesToMegabytes(result.limits.maxFileSizeBytes));
    setTotalLimitMb(bytesToMegabytes(result.limits.maxTotalSizeBytes));
    setDefaultTheme(result.defaultTheme);
    setPhase("ready");
  }, []);

  const refresh = useCallback(async () => {
    try {
      applyLookup(await fetchAdminSecrets());
    } catch {
      setPhase("error");
    }
  }, [applyLookup]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const result = await fetchAdminSecrets();
        if (!cancelled) {
          applyLookup(result);
        }
      } catch {
        if (!cancelled) {
          setPhase("error");
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [applyLookup]);

  const handleSignIn = async () => {
    if (signingIn || token.length === 0) {
      return;
    }
    setSigningIn(true);
    try {
      const ok = await adminLogin(token);
      if (!ok) {
        message.error("Invalid admin token.");
        return;
      }
      setToken("");
      setPhase("loading");
      await refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Signing in failed.");
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await adminLogout();
    } finally {
      setItems([]);
      setPhase("login");
    }
  };

  const handleRefresh = async () => {
    if (refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handlePrune = async () => {
    if (pruning) {
      return;
    }
    setPruning(true);
    try {
      const removed = await pruneAdminSecrets();
      message.success(
        removed === 0
          ? "No expired secrets to clean up."
          : `Removed ${removed} expired ${removed === 1 ? "secret" : "secrets"}.`,
      );
      await refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Cleaning up failed.");
    } finally {
      setPruning(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId) {
      return;
    }
    setDeletingId(id);
    try {
      const removed = await deleteAdminSecret(id);
      if (removed) {
        message.success("The secret was deleted. Its link no longer works.");
      } else {
        message.info("This secret no longer exists.");
      }
      await refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Deleting the secret failed.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveTheme = async () => {
    if (savingTheme) {
      return;
    }
    setSavingTheme(true);
    try {
      const saved = await updateAdminTheme(defaultTheme);
      setDefaultTheme(saved);
      message.success("Default theme saved.");
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : "Saving the default theme failed.",
      );
    } finally {
      setSavingTheme(false);
    }
  };

  const handleSaveLimits = async () => {
    if (savingLimits) {
      return;
    }
    if (fileLimitMb === null || totalLimitMb === null) {
      message.warning("Enter both limits first.");
      return;
    }
    setSavingLimits(true);
    try {
      const saved = await updateAdminLimits({
        maxFileSizeBytes: megabytesToBytes(fileLimitMb),
        maxTotalSizeBytes: megabytesToBytes(totalLimitMb),
      });
      setFileLimitMb(bytesToMegabytes(saved.maxFileSizeBytes));
      setTotalLimitMb(bytesToMegabytes(saved.maxTotalSizeBytes));
      message.success("Upload limits saved.");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Saving the limits failed.");
    } finally {
      setSavingLimits(false);
    }
  };

  if (phase === "loading") {
    return (
      <main className="page page-centered">
        <Spin size="large" />
      </main>
    );
  }

  if (phase === "disabled") {
    return (
      <main className="page page-centered">
        <div className="page-content" style={{ maxWidth: 560 }}>
          <Result
            status="warning"
            title="Admin panel unavailable"
            subTitle="Set the ADMIN_TOKEN environment variable to enable the admin panel."
            extra={
              <Link href="/">
                <Button type="primary">Create a new secret</Button>
              </Link>
            }
          />
        </div>
      </main>
    );
  }

  if (phase === "error") {
    return (
      <main className="page page-centered">
        <div className="page-content" style={{ maxWidth: 560 }}>
          <Result
            status="error"
            title="Could not load the admin panel"
            subTitle="The request failed. Check your connection and try again."
            extra={
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => {
                  setPhase("loading");
                  void refresh();
                }}
              >
                Try again
              </Button>
            }
          />
        </div>
      </main>
    );
  }

  if (phase === "login") {
    return (
      <main className="page page-centered">
        <div className="page-content" style={{ maxWidth: 400 }}>
          <Card>
            <Flex vertical gap={16}>
              <Flex vertical align="center" gap={4}>
                <SafetyCertificateOutlined style={{ fontSize: 28 }} />
                <Title level={4} style={{ margin: "8px 0 0" }}>
                  Admin panel
                </Title>
                <Text type="secondary" style={{ textAlign: "center" }}>
                  Enter the admin token to continue.
                </Text>
              </Flex>
              <Input.Password
                size="large"
                placeholder="Admin token"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                onPressEnter={() => {
                  void handleSignIn();
                }}
                autoFocus
              />
              <Button
                type="primary"
                size="large"
                block
                icon={<LockOutlined />}
                loading={signingIn}
                onClick={() => {
                  void handleSignIn();
                }}
              >
                Sign in
              </Button>
            </Flex>
          </Card>
        </div>
      </main>
    );
  }

  const active = items.filter((item) => item.expiresAt > snapshotAt);
  const expired = items.length - active.length;
  const pastes = active.filter((item) => item.kind === "paste").length;
  const files = active.length - pastes;
  const passwordProtected = active.filter((item) => item.passwordProtected).length;
  const burnAfterRead = active.filter((item) => item.destroyAfterRead).length;

  const columns: TableProps<AdminSecret>["columns"] = [
    {
      title: "ID",
      dataIndex: "id",
      key: "id",
      render: (id: string) => <Text code>{id}</Text>,
    },
    {
      title: "Kind",
      dataIndex: "kind",
      key: "kind",
      render: (kind: AdminSecret["kind"]) => (
        <Tag color={kind === "file" ? "blue" : "default"}>
          {kind === "file" ? "Files" : "Paste"}
        </Tag>
      ),
    },
    {
      title: "Size",
      dataIndex: "size",
      key: "size",
      render: (size: number) => (
        <Tooltip title="Encrypted payload size — the shared content plus a small overhead (IV, GCM tag, bundle headers)">
          <span>{formatBytes(size)}</span>
        </Tooltip>
      ),
    },
    {
      title: "Flags",
      key: "flags",
      render: (_, item) => (
        <Flex gap={4} wrap>
          {item.passwordProtected ? <Tag icon={<LockOutlined />}>Password</Tag> : null}
          {item.destroyAfterRead ? (
            <Tag color="orange" icon={<FireOutlined />}>
              One-time
            </Tag>
          ) : item.maxViews !== null ? (
            <Tag color="gold">{item.maxViews} views</Tag>
          ) : null}
          {!item.passwordProtected && !item.destroyAfterRead && item.maxViews === null ? (
            <Text type="secondary">—</Text>
          ) : null}
        </Flex>
      ),
    },
    {
      title: "Created",
      dataIndex: "createdAt",
      key: "createdAt",
      render: (value: number) => (
        <Tooltip title={formatTimestamp(value)}>
          <span>{formatDuration(snapshotAt - value)} ago</span>
        </Tooltip>
      ),
    },
    {
      title: "Expires",
      dataIndex: "expiresAt",
      key: "expiresAt",
      render: (value: number) => (
        <Tooltip title={formatTimestamp(value)}>
          <span>
            {value > snapshotAt
              ? `in ${formatDuration(value - snapshotAt)}`
              : `${formatDuration(snapshotAt - value)} ago`}
          </span>
        </Tooltip>
      ),
    },
    {
      title: "Status",
      key: "status",
      render: (_, item) =>
        item.expiresAt > snapshotAt ? <Tag color="green">Active</Tag> : <Tag>Expired</Tag>,
    },
    {
      title: "",
      key: "actions",
      align: "right",
      render: (_, item) => (
        <Popconfirm
          title="Delete this secret?"
          description="The link stops working immediately and cannot be restored."
          okText="Delete"
          okButtonProps={{ danger: true }}
          onConfirm={() => {
            void handleDelete(item.id);
          }}
        >
          <Button
            danger
            size="small"
            icon={<DeleteOutlined />}
            loading={deletingId === item.id}
            aria-label={`Delete secret ${item.id}`}
          >
            Delete
          </Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <main className="page">
      <div className="page-content" style={{ maxWidth: 1080 }}>
        <Flex vertical gap={16}>
          <Flex align="center" justify="space-between" gap={12} wrap>
            <Flex align="center" gap={10} wrap>
              <SafetyCertificateOutlined style={{ fontSize: 22 }} />
              <Title level={4} style={{ margin: 0 }}>
                Admin panel
              </Title>
              <Tag color={storage === "postgres" ? "green" : "default"}>
                {storage === "postgres" ? "PostgreSQL" : "In-memory store"}
              </Tag>
            </Flex>
            <Flex gap={8} wrap>
              <Button
                icon={<ReloadOutlined />}
                loading={refreshing}
                onClick={() => {
                  void handleRefresh();
                }}
              >
                Refresh
              </Button>
              <Button
                icon={<ClearOutlined />}
                loading={pruning}
                onClick={() => {
                  void handlePrune();
                }}
              >
                Clean up expired
              </Button>
              <Button
                icon={<LogoutOutlined />}
                onClick={() => {
                  void handleSignOut();
                }}
              >
                Sign out
              </Button>
            </Flex>
          </Flex>

          <Flex gap={12} wrap>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="Active secrets" value={active.length} />
            </Card>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="Pastes" value={pastes} />
            </Card>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="Files" value={files} />
            </Card>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="Password" value={passwordProtected} />
            </Card>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="One-time" value={burnAfterRead} />
            </Card>
            <Card size="small" style={{ flex: "1 1 120px", minWidth: 120 }}>
              <Statistic title="Expired" value={expired} />
            </Card>
          </Flex>

          <Card
            size="small"
            title="Upload limits"
            extra={
              <Button
                type="primary"
                size="small"
                loading={savingLimits}
                onClick={() => {
                  void handleSaveLimits();
                }}
              >
                Save limits
              </Button>
            }
          >
            <Flex gap={16} wrap align="center">
              <Flex vertical gap={4}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Max size per file
                </Text>
                <InputNumber
                  min={0.01}
                  step={1}
                  value={fileLimitMb}
                  onChange={setFileLimitMb}
                  addonAfter="MB"
                  style={{ width: 170 }}
                />
              </Flex>
              <Flex vertical gap={4}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Max total size
                </Text>
                <InputNumber
                  min={0.01}
                  step={1}
                  value={totalLimitMb}
                  onChange={setTotalLimitMb}
                  addonAfter="MB"
                  style={{ width: 170 }}
                />
              </Flex>
              <Text type="secondary" style={{ fontSize: 11, maxWidth: 380 }}>
                Applies immediately to new secrets — the create form picks these values up
                from /api/config. Keep them below your hosting limit (e.g. 4.5 MB on Vercel).
              </Text>
            </Flex>
          </Card>

          <Card
            size="small"
            title="Default theme"
            extra={
              <Button
                type="primary"
                size="small"
                loading={savingTheme}
                onClick={() => {
                  void handleSaveTheme();
                }}
              >
                Save theme
              </Button>
            }
          >
            <Flex gap={16} wrap align="center">
              <Flex vertical gap={4}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Theme for new visitors
                </Text>
                <Segmented<ThemeMode>
                  value={defaultTheme}
                  onChange={(value) => setDefaultTheme(value)}
                  options={[
                    { value: "light", label: "Light", icon: <SunOutlined /> },
                    { value: "dark", label: "Dark", icon: <MoonOutlined /> },
                  ]}
                />
              </Flex>
              <Text type="secondary" style={{ fontSize: 11, maxWidth: 380 }}>
                Applies to visitors without a saved theme choice — the toggle in the corner
                lets everyone switch modes at any time.
              </Text>
            </Flex>
          </Card>

          <Alert
            type="info"
            showIcon
            title="Zero-knowledge"
            description="Secrets are end-to-end encrypted in the browser. The admin panel only ever sees ciphertext and metadata — it cannot read shared content, only revoke it."
          />

          <Card size="small" styles={{ body: { padding: 0 } }}>
            <Table<AdminSecret>
              rowKey="id"
              size="middle"
              columns={columns}
              dataSource={items}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              scroll={{ x: 880 }}
            />
          </Card>
        </Flex>
      </div>
    </main>
  );
}
