"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { App as AntdApp, ConfigProvider, theme } from "antd";
import enUS from "antd/locale/en_US";
import { darkThemeConfig, themeConfig } from "@/theme/theme";
import {
  applyThemeMode,
  getThemeMode,
  subscribeThemeMode,
  type ThemeMode,
} from "@/lib/theme-mode";

export function Providers({
  children,
  defaultTheme,
}: {
  children: ReactNode;
  defaultTheme: ThemeMode;
}) {
  const mode = useSyncExternalStore(
    subscribeThemeMode,
    getThemeMode,
    () => defaultTheme,
  );

  useEffect(() => {
    applyThemeMode(mode);
  }, [mode]);

  return (
    <ConfigProvider
      theme={{
        ...(mode === "dark" ? darkThemeConfig : themeConfig),
        algorithm: mode === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm,
      }}
      locale={enUS}
    >
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
