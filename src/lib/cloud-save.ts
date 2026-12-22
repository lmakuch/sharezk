import { encodeBase64Url } from "@/lib/crypto";

/**
 * "Save to cloud" integrations for received files. Everything runs in the
 * browser: the decrypted files are uploaded directly from the viewer to the
 * user's own cloud account after an explicit click — no server involvement.
 *
 * Configuration (build-time, `NEXT_PUBLIC_*`):
 * - Google Drive: NEXT_PUBLIC_GOOGLE_CLIENT_ID (OAuth client of type
 *   "Web application"; add your origin as authorized JavaScript origin).
 *   Uses the Google Identity Services token model with the drive.file scope.
 * - Dropbox: NEXT_PUBLIC_DROPBOX_APP_KEY (App Console; redirect URI must be
 *   `<origin>/dropbox-callback`). Uses OAuth 2.0 PKCE in a popup window, so
 *   no client secret is required.
 */

export type CloudProvider = "google-drive" | "dropbox";

export function isGoogleDriveConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
}

export function isDropboxConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_DROPBOX_APP_KEY);
}

function loadScript(src: string, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(id) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load script.")), {
        once: true,
      });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.id = id;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error("Failed to load script."));
    document.head.appendChild(script);
  });
}

// --- Google Drive -----------------------------------------------------------

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GOOGLE_GSI_SCRIPT = "https://accounts.google.com/gsi/client";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleTokenClient {
  requestAccessToken(): void;
}

interface GoogleOAuth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: unknown) => void;
  }): GoogleTokenClient;
}

function getGoogleOAuth2(): GoogleOAuth2 | undefined {
  const google = (window as unknown as { google?: { accounts?: { oauth2?: GoogleOAuth2 } } }).google;
  return google?.accounts?.oauth2;
}

async function requestGoogleAccessToken(clientId: string): Promise<string> {
  await loadScript(GOOGLE_GSI_SCRIPT, "google-gsi-client");
  const oauth2 = getGoogleOAuth2();
  if (!oauth2) {
    throw new Error("The Google Identity library could not be loaded.");
  }
  return new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.access_token) {
          resolve(response.access_token);
        } else {
          reject(new Error(response.error ?? "Google Drive authorization was denied."));
        }
      },
      error_callback: (error) => {
        const message =
          typeof error === "object" && error !== null && "message" in error
            ? String((error as { message?: string }).message)
            : "Google Drive authorization failed.";
        reject(new Error(message));
      },
    });
    tokenClient.requestAccessToken();
  });
}

async function uploadToDrive(token: string, file: File): Promise<void> {
  const boundary = `sharezk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const metadata = JSON.stringify({
    name: file.name,
    mimeType: file.type || "application/octet-stream",
  });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`,
    file,
    `\r\n--${boundary}--\r\n`,
  ]);
  const response = await fetch(DRIVE_UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!response.ok) {
    throw new Error(`Google Drive upload failed with status ${response.status}.`);
  }
}

export async function saveToGoogleDrive(files: File[]): Promise<number> {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error(
      "Google Drive is not configured for this deployment. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID.",
    );
  }
  const token = await requestGoogleAccessToken(clientId);
  for (const file of files) {
    await uploadToDrive(token, file);
  }
  return files.length;
}

// --- Dropbox (OAuth 2.0 PKCE in a popup) --------------------------------------

const DROPBOX_AUTHORIZE_URL = "https://www.dropbox.com/oauth2/authorize";
const DROPBOX_TOKEN_URL = "https://api.dropboxapi.com/oauth2/token";
const DROPBOX_UPLOAD_URL = "https://content.dropboxapi.com/2/files/upload";
const DROPBOX_MESSAGE_TYPE = "sharezk:dropbox";

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = encodeBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

function requestDropboxCode(appKey: string, redirectUri: string, challenge: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const params = new URLSearchParams({
      client_id: appKey,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      redirect_uri: redirectUri,
      token_access_type: "online",
    });
    const popup = window.open(
      `${DROPBOX_AUTHORIZE_URL}?${params.toString()}`,
      "sharezk-dropbox",
      "width=520,height=680",
    );
    if (!popup) {
      reject(new Error("The Dropbox window was blocked. Allow popups and try again."));
      return;
    }

    let closedPoll = 0;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(closedPoll);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      const data = event.data as { type?: string; code?: string; error?: string } | null;
      if (!data || data.type !== DROPBOX_MESSAGE_TYPE) {
        return;
      }
      cleanup();
      popup.close();
      if (data.code) {
        resolve(data.code);
      } else {
        reject(new Error(data.error ?? "Dropbox authorization was denied."));
      }
    };
    closedPoll = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error("Dropbox authorization was cancelled."));
      }
    }, 500);
    window.addEventListener("message", onMessage);
  });
}

async function exchangeDropboxCode(
  appKey: string,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    client_id: appKey,
    redirect_uri: redirectUri,
  });
  const response = await fetch(DROPBOX_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new Error(`Dropbox token exchange failed with status ${response.status}.`);
  }
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Dropbox did not return an access token.");
  }
  return data.access_token;
}

/** HTTP headers must stay ASCII — escape non-ASCII characters as \uXXXX. */
function toAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function sanitizeDropboxPath(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, "_").trim();
  return `/${cleaned.length > 0 ? cleaned : "file"}`;
}

async function uploadToDropbox(token: string, file: File): Promise<void> {
  const response = await fetch(DROPBOX_UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": toAsciiJson({
        path: sanitizeDropboxPath(file.name),
        mode: "add",
        autorename: true,
        mute: true,
      }),
    },
    body: file,
  });
  if (!response.ok) {
    throw new Error(`Dropbox upload failed with status ${response.status}.`);
  }
}

export async function saveToDropbox(files: File[]): Promise<number> {
  const appKey = process.env.NEXT_PUBLIC_DROPBOX_APP_KEY;
  if (!appKey) {
    throw new Error(
      "Dropbox is not configured for this deployment. Set NEXT_PUBLIC_DROPBOX_APP_KEY.",
    );
  }
  const redirectUri = `${window.location.origin}/dropbox-callback`;
  const { verifier, challenge } = await createPkcePair();
  const code = await requestDropboxCode(appKey, redirectUri, challenge);
  const token = await exchangeDropboxCode(appKey, code, verifier, redirectUri);
  for (const file of files) {
    await uploadToDropbox(token, file);
  }
  return files.length;
}
