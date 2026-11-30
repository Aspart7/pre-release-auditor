import { createHash } from "node:crypto";
import { readBrowserResponse, type BrowserHttpResponse } from "./browser-http";
import { isPublicAddress, parsePublicTarget, resolvePublicAddress, type PublicAddress } from "./public-page";
import type { BrowserIssue, BrowserSkippedRequest, BrowserSkipReason } from "./browser-types";

const AOS_SCRIPT = "https://unpkg.com/aos@2.3.1/dist/aos.js";
const STATIC_ASSET_BYTES = 96 * 1024;

type StaticAsset = {
  type: "script" | "stylesheet";
  contentType: string;
  sha256: string;
};
const trusted = new Map<string, StaticAsset>([
  [AOS_SCRIPT, {
    type: "script", contentType: "text/javascript; charset=utf-8",
    sha256: "f268612ba59ead1b24353bb77d66783bcc435aff1c22be5f93c40bac3869968e",
  }],
  ["https://unpkg.com/aos@2.3.1/dist/aos.css", {
    type: "stylesheet", contentType: "text/css; charset=utf-8",
    sha256: "1aa8845fd06e475aefe733d4e55b36a92fcd487975049c8172341827ac9cc03e",
  }],
]);

export function allowedBrowserAsset(url: URL, method: string, resourceType: string): StaticAsset | undefined {
  if (method !== "GET" || url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) {
    return undefined;
  }
  const asset = trusted.get(url.href);
  return asset?.type === resourceType ? asset : undefined;
}

export class GuardedAssetError extends Error {
  constructor(readonly reason: BrowserSkipReason) {
    super(reason);
  }
}

export function classifyExternalRequest(url: URL): BrowserSkipReason {
  try {
    parsePublicTarget(url.href);
    return "outside_origin";
  } catch {
    return "address_unavailable";
  }
}

export function createBrowserNetworkGuard(
  resolve: typeof resolvePublicAddress = resolvePublicAddress,
  read: typeof readBrowserResponse = readBrowserResponse,
) {
  const dns = new Map<string, Promise<PublicAddress>>();
  const responses = new Map<string, Promise<BrowserHttpResponse>>();

  return (url: URL, type: string, signal: AbortSignal): Promise<BrowserHttpResponse> => {
    const asset = allowedBrowserAsset(url, "GET", type);
    if (!asset) return Promise.reject(new GuardedAssetError("outside_origin"));
    const saved = responses.get(url.href);
    if (saved) return saved;

    const load = (async (): Promise<BrowserHttpResponse> => {
      let lookup = dns.get(url.hostname);
      if (!lookup) {
        lookup = resolve(new URL(url.origin), signal);
        dns.set(url.hostname, lookup);
      }
      let endpoint: PublicAddress;
      try { endpoint = await lookup; } catch { throw new GuardedAssetError("address_unavailable"); }
      if (!isPublicAddress(endpoint.address)) throw new GuardedAssetError("address_unavailable");
      const response = await read(url, endpoint, signal, "GET", STATIC_ASSET_BYTES);
      if (response.status >= 300 && response.status < 400) {
        throw new GuardedAssetError("redirect_scope");
      }
      if (response.status !== 200) {
        return { status: response.status, headers: {}, body: Buffer.alloc(0) };
      }
      if (createHash("sha256").update(response.body).digest("hex") !== asset.sha256) {
        throw new GuardedAssetError("asset_integrity");
      }
      return {
        status: 200,
        headers: {
          "content-type": asset.contentType,
          "access-control-allow-origin": "*",
          "cross-origin-resource-policy": "cross-origin",
          "x-content-type-options": "nosniff",
        },
        body: response.body,
      };
    })();
    responses.set(url.href, load);
    return load;
  };
}

export function findBlockedDependency(issue: BrowserIssue, requests: BrowserSkippedRequest[]): string | undefined {
  const detail = issue.detail;
  if (!detail) return undefined;
  return requests.find(({ type, address }) => {
    if (type !== "script" || !address) return false;
    if (detail.includes(address) || (address === AOS_SCRIPT && /^AOS is not defined\b/.test(detail))) return true;
    try {
      const script = new URL(address);
      return script.origin === new URL(issue.address).origin && detail.includes(" · " + script.pathname + ":");
    } catch {
      return false;
    }
  })?.address;
}
