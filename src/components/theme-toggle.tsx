"use client";

import { useSyncExternalStore } from "react";
import { Tooltip } from "antd";
import { MoonOutlined, SunOutlined } from "@ant-design/icons";
import {
  getServerThemeMode,
  getThemeMode,
  setThemeMode,
  subscribeThemeMode,
} from "@/lib/theme-mode";

export function ThemeToggle() {
  const mode = useSyncExternalStore(subscribeThemeMode, getThemeMode, getServerThemeMode);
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
