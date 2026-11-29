import { createHash, randomBytes } from "node:crypto";
import { isStatefulPublicPath } from "./public-markup";
import type { BrowserProof } from "./browser-types";

const DOCUMENT_DOWNLOAD = /\.(?:pdf|zip|gz|tar|rar|7z|exe|dmg|docx?|xlsx?|pptx?|png|webp|jpe?g|svg|gif|mp4|mp3|woff2?)$/i;

export function browserNavigationPath(value: string, from: URL): string | null {
  if (value.length > 1800 || !value.trim()) return null;
  try {
    const url = new URL(value, from);
    if (url.origin !== from.origin || url.username || url.password || url.search) return null;
    const path = decodeURIComponent(url.pathname);
    if (isStatefulPublicPath(url.pathname) || DOCUMENT_DOWNLOAD.test(path) || !url.pathname.startsWith("/") || url.pathname.startsWith("//")) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

export function browserDisplayAddress(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin + parsed.pathname;
  } catch {
    return "";
  }
}

export function createBrowserProof(token = randomBytes(32).toString("hex")): BrowserProof | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = createHash("sha256").update(token).digest("hex");
  const name = "pre-release-auditor-" + hash + ".txt";
  return {
    token,
    name,
    path: "/.well-known/" + name,
    content: "pre-release-auditor:" + hash,
  };
}
