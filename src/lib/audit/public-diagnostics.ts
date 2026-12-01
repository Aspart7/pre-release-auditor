import type { IncomingHttpHeaders } from "node:http";
import { displayPageAddress, type MarkupScan, type PageProbe } from "./public-markup";
import type {
  ExtendedSecurityTelemetry,
  PageCoverage,
  PublicPageFinding,
  PublicPageReport,
  SecurityCheck,
} from "./public-page-types";

const LIMITED_REFERRERS = new Set([
  "no-referrer", "same-origin", "strict-origin", "strict-origin-when-cross-origin", "origin",
]);
const REFERRER_POLICIES = new Set([
  ...LIMITED_REFERRERS, "no-referrer-when-downgrade", "origin-when-cross-origin", "unsafe-url",
]);

export function readHeader(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return typeof value === "string" ? value.trim() : value?.join(", ").trim() ?? "";
}

export function inspectProtection(
  https: boolean,
  headers: IncomingHttpHeaders,
  base: PublicPageReport["headers"],
  markup: MarkupScan | null,
): SecurityCheck[] {
  const statusFor = (state: "present" | "missing" | "not_applicable") =>
    state === "present" ? "ok" : state === "missing" ? "review" : "not_applicable";
  const csp = readHeader(headers, "content-security-policy");
  const frames = readHeader(headers, "x-frame-options").toLowerCase();
  const framePolicy = csp.split(";").find((part) => /^\s*frame-ancestors(?:\s|$)/i.test(part));
  const frameSources = framePolicy?.trim().split(/\s+/).slice(1).map((item) => item.toLowerCase()) ?? [];
  const cspDefinesFrames = /(^|[;,])\s*frame-ancestors(?:\s|$)/i.test(csp);
  const frameGuard = cspDefinesFrames
    ? frameSources.length === 1 && (frameSources[0] === "'none'" || frameSources[0] === "'self'")
    : frames === "deny" || frames === "sameorigin";
  const referrer = readHeader(headers, "referrer-policy").toLowerCase().split(",")
    .map((item) => item.trim()).filter((item) => REFERRER_POLICIES.has(item)).at(-1);
  const cookies = (headers["set-cookie"] ?? []).map((cookie) => cookie.split(";").slice(1)
    .map((attribute) => attribute.trim().toLowerCase()));

  function cookieCheck(id: SecurityCheck["id"], missing: (attributes: string[]) => boolean): SecurityCheck {
    if (!cookies.length) return { id, status: "not_applicable" };
    const count = cookies.filter(missing).length;
    return count ? { id, status: "review", count } : { id, status: "ok" };
  }

  function markupCheck(id: SecurityCheck["id"], addresses: string[] | undefined, applicable: boolean): SecurityCheck {
    if (addresses?.length) {
      return { id, status: "review", count: addresses.length, addresses: [...new Set(addresses)].slice(0, 3) };
    }
    if (!markup?.complete) return { id, status: "not_checked" };
    return { id, status: applicable ? "ok" : "not_applicable" };
  }

  return [
    { id: "https", status: https ? "ok" : "review" },
    { id: "hsts", status: statusFor(base.hsts) },
    { id: "csp", status: statusFor(base.csp) },
    { id: "nosniff", status: statusFor(base.nosniff) },
    { id: "framing", status: base.csp === "not_applicable" ? "not_applicable" : frameGuard ? "ok" : "review" },
    { id: "referrer", status: referrer && LIMITED_REFERRERS.has(referrer) ? "ok" : "review" },
    cookieCheck("cookie_secure", (attributes) => !attributes.includes("secure")),
    cookieCheck("cookie_http_only", (attributes) => !attributes.includes("httponly")),
    cookieCheck("cookie_same_site", (attributes) => !attributes.some((attribute) =>
      /^samesite\s*=\s*(lax|strict)$/.test(attribute) ||
      (/^samesite\s*=\s*none$/.test(attribute) && attributes.includes("secure")))),
    https
      ? markupCheck("mixed_content", markup?.mixedContent, true)
      : { id: "mixed_content", status: "not_applicable" },
    markupCheck("form_transport", markup?.insecureForms, Boolean(markup?.formCount)),
    markupCheck("password_method", markup?.passwordsInUrl, Boolean(markup?.formCount)),
  ];
}

export function inspectExtendedSecurity(headers: IncomingHttpHeaders): ExtendedSecurityTelemetry {
  const cspRaw = readHeader(headers, "content-security-policy") || null;
  const cspWeaknesses: string[] = [];
  if (cspRaw) {
    const lower = cspRaw.toLowerCase();
    if (/(?:^|[\s;])\*+(?:$|[\s;])/.test(lower)) cspWeaknesses.push("wildcard_*");
    if (lower.includes("'unsafe-eval'")) cspWeaknesses.push("unsafe-eval");
    if (!/\bframe-ancestors\b/.test(lower)) cspWeaknesses.push("missing_frame-ancestors");
    if (!/\bobject-src\b/.test(lower)) cspWeaknesses.push("missing_object-src");
  }

  const serverParts = [readHeader(headers, "server"), readHeader(headers, "x-powered-by")].filter(Boolean);
  return {
    cspRaw: cspRaw ? cspRaw.slice(0, 600) : null,
    cspWeaknesses,
    hstsRaw: readHeader(headers, "strict-transport-security").slice(0, 180) || null,
    nosniffRaw: readHeader(headers, "x-content-type-options").slice(0, 80) || null,
    xFrameRaw: readHeader(headers, "x-frame-options").slice(0, 80) || null,
    referrerRaw: readHeader(headers, "referrer-policy").slice(0, 120) || null,
    permissionsPolicyRaw: readHeader(headers, "permissions-policy").slice(0, 220) || null,
    serverBanner: serverParts.length ? serverParts.join(" · ").slice(0, 160) : null,
    corsOrigin: readHeader(headers, "access-control-allow-origin").slice(0, 160) || null,
  };
}

type HeadResponse = { status: number; headers: IncomingHttpHeaders };

function explainProbe(probe: PageProbe, result: HeadResponse): { issue?: PublicPageFinding; unverified?: boolean } {
  const { status } = result;
  const address = displayPageAddress(probe.url);
  if (status === 404 || status === 410 || (status >= 500 && status < 600)) {
    return { issue: { kind: probe.kind === "link" ? "broken_link" : "broken_asset", address, status } };
  }
  if (status < 200 || status >= 300) return { unverified: true };
  const contentType = readHeader(result.headers, "content-type").slice(0, 120);
  if (probe.kind === "asset" && /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
    return { issue: { kind: "bad_asset_type", address, status, contentType } };
  }
  return {};
}

export async function inspectPageLinks(
  markup: MarkupScan | null,
  signal: AbortSignal,
  head: (url: URL, signal: AbortSignal) => Promise<HeadResponse>,
): Promise<{ coverage: PageCoverage; findings: PublicPageFinding[] }> {
  const coverage: PageCoverage = {
    markup: !markup ? "unavailable" : markup.complete ? "complete" : "partial",
    linksFound: markup?.links.length ?? 0,
    assetsFound: markup?.assets.length ?? 0,
    linksProbed: 0,
    assetsProbed: 0,
    unverified: 0,
  };
  const findings = [...(markup?.findings ?? [])];
  const probes = [...(markup?.links.slice(0, 6) ?? []), ...(markup?.assets.slice(0, 6) ?? [])];
  for (let offset = 0; offset < probes.length; offset += 3) {
    if (signal.aborted) break;
    const results = await Promise.all(probes.slice(offset, offset + 3).map(async (probe) => {
      if (probe.kind === "link") coverage.linksProbed++;
      else coverage.assetsProbed++;
      try {
        const result = await head(probe.url, AbortSignal.any([signal, AbortSignal.timeout(2600)]));
        return explainProbe(probe, result);
      } catch {
        return { unverified: true };
      }
    }));
    for (const result of results) {
      if (result.unverified) coverage.unverified++;
      if ("issue" in result && result.issue) findings.push(result.issue);
    }
  }
  return { coverage, findings };
}
