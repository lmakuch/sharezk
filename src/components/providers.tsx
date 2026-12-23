"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { App as AntdApp, ConfigProvider, theme } from "antd";
import enUS from "antd/locale/en_US";
import { themeConfig } from "@/theme/theme";
import {
  applyThemeMode,
  getServerThemeMode,
  getThemeMode,
  subscribeThemeMode,
} from "@/lib/theme-mode";

export function Providers({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeThemeMode, getThemeMode, getServerThemeMode);

  useEffect(() => {
    applyThemeMode(mode);
  }, [mode]);

  return (
    <ConfigProvider
      theme={{
        ...themeConfig,
        algorithm: mode === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm,
      }}
      locale={enUS}
    >
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
