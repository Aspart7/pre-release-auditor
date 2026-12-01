import { lookup } from "node:dns/promises";
import { request as requestHttp, type IncomingHttpHeaders } from "node:http";
import { request as requestHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { inspectExtendedSecurity, inspectPageLinks, inspectProtection, readHeader } from "./public-diagnostics";
import { analyzePageMarkup, displayPageAddress } from "./public-markup";
import type { PublicAuditErrorCode, PublicPageReport } from "./public-page-types";

const MAX_REDIRECTS = 4;
const REQUEST_DEADLINE_MS = 11_000;
const MAX_MARKUP_BYTES = 192 * 1024;
const HTML = /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NON_PUBLIC_SUFFIXES = [
  ".local", ".localhost", ".internal", ".home.arpa", ".test", ".example", ".invalid", ".onion",
];

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");

export class PublicAuditError extends Error {
  constructor(readonly code: PublicAuditErrorCode) {
    super(code);
  }
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) {
    return !address.includes("%") && globalIpv6.check(address, "ipv6") && !blocked.check(address, "ipv6");
  }
  return false;
}

export function parsePublicTarget(input: string, base?: URL): URL {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 2_048 || /[\x00-\x20\x7f\\]/.test(trimmed)) {
    throw new PublicAuditError("invalid_url");
  }

  let url: URL;
  try {
    const value = base || /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    url = new URL(value, base);
  } catch {
    throw new PublicAuditError("invalid_url");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.port) {
    throw new PublicAuditError("restricted_url");
  }

  const host = hostnameOf(url);
  const ip = isIP(host);
  if (
    ip ? !isPublicAddress(host) :
      !host.includes(".") || NON_PUBLIC_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw new PublicAuditError("restricted_url");
  }
  if (!ip) url.hostname = host;
  url.hash = "";
  return url;
}

export type PublicAddress = { address: string; family: number };
type Snapshot = {
  status: number;
  headers: IncomingHttpHeaders;
  markup?: { text: string; complete: boolean };
};
type Dependencies = {
  resolve: (hostname: string) => Promise<PublicAddress[]>;
  request: (url: URL, endpoint: PublicAddress, signal: AbortSignal, method: "GET" | "HEAD") => Promise<Snapshot>;
};

function withinDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new PublicAuditError("timeout"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function resolveEndpoint(url: URL, resolve: Dependencies["resolve"], signal: AbortSignal) {
  const host = hostnameOf(url);
  const family = isIP(host);
  if (family) return { address: host, family };
  let addresses: PublicAddress[];
  try {
    addresses = await withinDeadline(resolve(host), signal);
  } catch (error) {
    if (error instanceof PublicAuditError) throw error;
    throw new PublicAuditError("dns_error");
  }
  const address = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!address) throw new PublicAuditError("dns_error");
  if (addresses.some((entry) => !isPublicAddress(entry.address) || isIP(entry.address) !== entry.family)) {
    throw new PublicAuditError("restricted_url");
  }
  return address;
}

export function resolvePublicAddress(url: URL, signal: AbortSignal): Promise<PublicAddress> {
  return resolveEndpoint(url, defaults.resolve, signal);
}

export function pinnedRequestOptions(url: URL, endpoint: PublicAddress, signal: AbortSignal, method: "GET" | "HEAD") {
  const host = hostnameOf(url);
  return {
    hostname: endpoint.address, family: endpoint.family, path: url.pathname + url.search, method,
    agent: false as const, signal, maxHeaderSize: 24 * 1024,
    ...(url.protocol === "https:" ? { servername: isIP(host) ? "" : host, rejectUnauthorized: true } : {}),
  };
}

const SUPPORTED_HTML_ENCODINGS = new Set(["", "identity", "gzip", "x-gzip", "deflate", "br"]);

function decompressMarkupBuffer(raw: Buffer, encoding: string): { buf: Buffer; complete: boolean } | null {
  if (!encoding || encoding === "identity") return { buf: raw, complete: true };
  try {
    if (encoding === "gzip" || encoding === "x-gzip") {
      return { buf: gunzipSync(raw, { maxOutputLength: MAX_MARKUP_BYTES }), complete: true };
    }
    if (encoding === "deflate") {
      return { buf: inflateSync(raw, { maxOutputLength: MAX_MARKUP_BYTES }), complete: true };
    }
    if (encoding === "br") {
      return { buf: brotliDecompressSync(raw, { maxOutputLength: MAX_MARKUP_BYTES }), complete: true };
    }
  } catch (err) {
    if (err instanceof RangeError || (err instanceof Error && "code" in err && err.code === "ERR_BUFFER_TOO_LARGE")) {
      return null;
    }
  }
  return null;
}

function requestSnapshot(url: URL, endpoint: PublicAddress, signal: AbortSignal, method: "GET" | "HEAD"): Promise<Snapshot> {
  const request = url.protocol === "https:" ? requestHttps : requestHttp;
  return new Promise((resolve, reject) => {
    // Connect only to the address we just validated. Keep the requested host for routing and TLS verification.
    const outgoing = request({
      ...pinnedRequestOptions(url, endpoint, signal, method),
      headers: {
        Host: url.host,
        Accept: method === "HEAD" ? "*/*" : "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5",
        "Accept-Encoding": "identity",
        "User-Agent": "PreReleaseSiteAuditor/1.0",
      },
    }, (response) => {
      const { statusCode: status, headers } = response;
      if (status === undefined) {
        reject(new PublicAuditError("connection_error"));
        response.destroy();
        return;
      }
      const contentType = readHeader(headers, "content-type");
      const encoding = readHeader(headers, "content-encoding").split(",")[0]?.trim().toLowerCase() ?? "";
      if (method === "HEAD" || status < 200 || status >= 300 || !HTML.test(contentType) || !SUPPORTED_HTML_ENCODINGS.has(encoding)) {
        resolve({ status, headers });
        response.destroy();
        return;
      }
      const buffers: Buffer[] = [];
      let bytes = 0;
      const finish = (complete: boolean) => {
        const joined = Buffer.concat(buffers);
        const decompressed = decompressMarkupBuffer(joined, encoding);
        if (!decompressed) {
          resolve({ status, headers });
          return;
        }
        const charset = contentType.match(/;\s*charset\s*=\s*["']?([\w.-]+)/i)?.[1];
        let decoder: TextDecoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        resolve({
          status,
          headers,
          markup: { text: decoder.decode(decompressed.buf), complete: complete && decompressed.complete },
        });
      };
      response.on("data", (data: Buffer) => {
        const remaining = MAX_MARKUP_BYTES - bytes;
        buffers.push(data.subarray(0, remaining));
        bytes += Math.min(data.length, remaining);
        if (data.length > remaining) {
          finish(false);
          response.destroy();
        }
      });
      response.once("end", () => finish(true));
      response.once("aborted", () => finish(false));
      response.once("error", reject);
    });
    outgoing.once("error", reject);
    outgoing.end();
  });
}

const defaults: Dependencies = {
  resolve: (hostname) => lookup(hostname, { all: true }),
  request: requestSnapshot,
};

export async function auditPublicPage(
  target: URL,
  dependencies: Dependencies = defaults,
): Promise<PublicPageReport> {
  const start = performance.now();
  const signal = AbortSignal.timeout(REQUEST_DEADLINE_MS);
  const visited = new Set([target.href]);
  const redirects: PublicPageReport["redirects"] = [];
  let current = target;

  for (;;) {
    const endpoint = await resolveEndpoint(current, dependencies.resolve, signal);
    let snapshot: Snapshot;
    const pageSignal = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
    try {
      snapshot = await dependencies.request(current, endpoint, pageSignal, "GET");
    } catch {
      throw new PublicAuditError(pageSignal.aborted ? "timeout" : "connection_error");
    }
    const { status, headers } = snapshot;

    if (REDIRECTS.has(status) && typeof headers.location === "string" && headers.location) {
      if (redirects.length >= MAX_REDIRECTS) throw new PublicAuditError("redirect_error");
      const next = parsePublicTarget(headers.location, current);
      if (visited.has(next.href)) throw new PublicAuditError("redirect_error");
      visited.add(next.href);
      redirects.push({ status, from: displayPageAddress(current), to: displayPageAddress(next) });
      current = next;
      continue;
    }

    const https = current.protocol === "https:";
    const contentType = readHeader(headers, "content-type").slice(0, 120) || null;
    const html = HTML.test(contentType ?? "");
    const hsts = readHeader(headers, "strict-transport-security")
      .match(/(?:^|;)\s*max-age\s*=\s*(?:"([0-9]+)"|([0-9]+))\s*(?=;|$)/i);
    const observations: PublicPageReport["headers"] = {
      csp: !html ? "not_applicable" : readHeader(headers, "content-security-policy") ? "present" : "missing",
      hsts: !https ? "not_applicable" : hsts && Number(hsts[1] ?? hsts[2]) > 0 ? "present" : "missing",
      nosniff: readHeader(headers, "x-content-type-options").toLowerCase() === "nosniff" ? "present" : "missing",
    };
    const markup = snapshot.markup ? analyzePageMarkup(snapshot.markup.text, current, snapshot.markup.complete) : null;
    const { coverage, findings } = await inspectPageLinks(markup, signal,
      (url, probeSignal) => dependencies.request(url, endpoint, probeSignal, "HEAD"));
    if (status < 200 || status >= 300) findings.unshift({ kind: "page_error", address: displayPageAddress(current), status });

    return {
      requestedUrl: displayPageAddress(target),
      finalUrl: displayPageAddress(current),
      urlParametersStripped: Boolean(target.search || current.search),
      checkedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - start),
      https,
      status,
      contentType,
      redirects,
      headers: observations,
      findings,
      coverage,
      securityChecks: inspectProtection(https, headers, observations, markup),
      extendedSecurity: inspectExtendedSecurity(headers),
    };
  }
}
