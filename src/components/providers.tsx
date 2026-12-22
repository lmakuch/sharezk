"use client";

import type { ReactNode } from "react";
import { App as AntdApp, ConfigProvider } from "antd";
import enUS from "antd/locale/en_US";
import { themeConfig } from "@/theme/theme";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider theme={themeConfig} locale={enUS}>
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
