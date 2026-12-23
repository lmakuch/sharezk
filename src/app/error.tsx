"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button, Flex, Result } from "antd";
import { ReloadOutlined } from "@ant-design/icons";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="page page-centered">
      <div className="page-content" style={{ maxWidth: 560 }}>
        <Result
          status="error"
          title="Something went wrong"
          subTitle="An unexpected error occurred. Try again or head back to the start page."
          extra={
            <Flex gap={8} justify="center" wrap>
              <Button type="primary" icon={<ReloadOutlined />} onClick={reset}>
                Try again
              </Button>
              <Link href="/">
                <Button>Create a new secret</Button>
              </Link>
            </Flex>
          }
        />
      </div>
    </main>
  );
}
