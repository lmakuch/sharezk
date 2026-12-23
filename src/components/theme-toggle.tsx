"use client";

import { useSyncExternalStore } from "react";
import { Tooltip } from "antd";
import { MoonOutlined, SunOutlined } from "@ant-design/icons";
import {
  getThemeMode,
  setThemeMode,
  subscribeThemeMode,
  type ThemeMode,
} from "@/lib/theme-mode";

export function ThemeToggle({ defaultTheme }: { defaultTheme: ThemeMode }) {
  const mode = useSyncExternalStore(
    subscribeThemeMode,
    getThemeMode,
    () => defaultTheme,
  );
  const label = mode === "dark" ? "Switch to light mode" : "Switch to dark mode";

  return (
    <Tooltip title={label}>
      <button
        type="button"
        className="theme-toggle"
        aria-label={label}
        onClick={() => setThemeMode(mode === "dark" ? "light" : "dark")}
      >
        {mode === "dark" ? <SunOutlined /> : <MoonOutlined />}
      </button>
    </Tooltip>
  );
}
