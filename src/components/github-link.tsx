"use client";

import { Tooltip } from "antd";
import { GithubOutlined } from "@ant-design/icons";

const REPO_URL = "https://github.com/lmakuch/sharezk";

export function GithubLink() {
  return (
    <Tooltip title="View sharezk on GitHub">
      <a
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="View sharezk on GitHub"
        className="github-link"
      >
        <GithubOutlined />
      </a>
    </Tooltip>
  );
}
