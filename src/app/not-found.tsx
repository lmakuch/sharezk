"use client";

import Link from "next/link";
import { Button, Result } from "antd";

export default function NotFound() {
  return (
    <main className="page page-centered">
      <div className="page-content" style={{ maxWidth: 560 }}>
        <Result
          status="404"
          title="404"
          subTitle="The page you are looking for does not exist."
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
