"use client";

import { useEffect } from "react";

/**
 * Dropbox OAuth redirect target. Runs inside a popup opened by the viewer:
 * forwards the authorization code (or error) to the opener via postMessage
 * and closes itself.
 */
export default function DropboxCallbackPage() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code") ?? undefined;
    const error = params.get("error_description") ?? params.get("error") ?? undefined;

    if (window.opener) {
      window.opener.postMessage(
        { type: "sharezk:dropbox", code, error },
        window.location.origin,
      );
      window.close();
    }
  }, []);

  return (
    <main className="page page-centered">
      <div className="page-content" style={{ maxWidth: 420, textAlign: "center" }}>
        Completing Dropbox authorization… You can close this window.
      </div>
    </main>
  );
}
