import { lookup } from "node:dns/promises";
import { request as requestHttp, type IncomingHttpHeaders } from "node:http";
import { request as requestHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import type { PublicAuditErrorCode, PublicPageReport } from "./public-page-types";

const MAX_REDIRECTS = 4;
const REQUEST_DEADLINE_MS = 9_000;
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

type Address = { address: string; family: number };
type Snapshot = { status: number; headers: IncomingHttpHeaders };
type Dependencies = {
  resolve: (hostname: string) => Promise<Address[]>;
  request: (url: URL, endpoint: Address, signal: AbortSignal) => Promise<Snapshot>;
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
  let addresses: Address[];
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

function requestHeaders(url: URL, endpoint: Address, signal: AbortSignal): Promise<Snapshot> {
  const secure = url.protocol === "https:";
  const request = secure ? requestHttps : requestHttp;
  const host = hostnameOf(url);

  return new Promise((resolve, reject) => {
    // Connect only to the address we just validated. Keep the requested host for routing and TLS verification.
    const outgoing = request({
      hostname: endpoint.address,
      family: endpoint.family,
      path: url.pathname + url.search,
      method: "GET",
      agent: false,
      signal,
      maxHeaderSize: 24 * 1024,
      headers: {
        Host: url.host,
        Accept: "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5",
        "User-Agent": "PreReleaseSiteAuditor/1.0",
      },
      ...(secure ? { servername: isIP(host) ? "" : host, rejectUnauthorized: true } : {}),
    }, (response) => {
      if (response.statusCode === undefined) reject(new PublicAuditError("connection_error"));
      else resolve({ status: response.statusCode, headers: response.headers });
      response.destroy();
    });
    outgoing.once("error", reject);
    outgoing.end();
  });
}

const defaults: Dependencies = {
  resolve: (hostname) => lookup(hostname, { all: true }),
  request: requestHeaders,
};

function displayUrl(url: URL): string {
  return url.origin + url.pathname;
}

function readHeader(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return typeof value === "string" ? value.trim() : value?.join(", ").trim() ?? "";
}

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
    try {
      snapshot = await dependencies.request(current, endpoint, signal);
    } catch {
      throw new PublicAuditError(signal.aborted ? "timeout" : "connection_error");
    }
    const { status, headers } = snapshot;

    if (REDIRECTS.has(status) && typeof headers.location === "string" && headers.location) {
      if (redirects.length >= MAX_REDIRECTS) throw new PublicAuditError("redirect_error");
      const next = parsePublicTarget(headers.location, current);
      if (visited.has(next.href)) throw new PublicAuditError("redirect_error");
      visited.add(next.href);
      redirects.push({ status, from: displayUrl(current), to: displayUrl(next) });
      current = next;
      continue;
    }

    const https = current.protocol === "https:";
    const contentType = readHeader(headers, "content-type").slice(0, 120) || null;
    const html = /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(contentType ?? "");
    const hsts = readHeader(headers, "strict-transport-security")
      .match(/(?:^|;)\s*max-age\s*=\s*(?:"([0-9]+)"|([0-9]+))\s*(?=;|$)/i);

    return {
      requestedUrl: displayUrl(target),
      finalUrl: displayUrl(current),
      checkedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - start),
      https,
      status,
      contentType,
      redirects,
      headers: {
        csp: !html ? "not_applicable" : readHeader(headers, "content-security-policy") ? "present" : "missing",
        hsts: !https ? "not_applicable" : hsts && Number(hsts[1] ?? hsts[2]) > 0 ? "present" : "missing",
        nosniff: readHeader(headers, "x-content-type-options").toLowerCase() === "nosniff" ? "present" : "missing",
      },
    };
  }
}
