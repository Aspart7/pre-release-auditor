export type PublicAuditErrorCode =
  | "invalid_url"
  | "restricted_url"
  | "dns_error"
  | "timeout"
  | "connection_error"
  | "redirect_error"
  | "busy";

export type HeaderObservation = "present" | "missing" | "not_applicable";

export type SecurityCheckId =
  | "https" | "hsts" | "csp" | "nosniff" | "framing" | "referrer"
  | "cookie_secure" | "cookie_http_only" | "cookie_same_site"
  | "mixed_content" | "form_transport" | "password_method";

export interface SecurityCheck {
  id: SecurityCheckId;
  status: "ok" | "review" | "not_applicable" | "not_checked";
  count?: number;
  addresses?: string[];
}

export interface ExtendedSecurityTelemetry {
  cspRaw: string | null;
  cspWeaknesses: string[];
  hstsRaw: string | null;
  nosniffRaw: string | null;
  xFrameRaw: string | null;
  referrerRaw: string | null;
  permissionsPolicyRaw: string | null;
  serverBanner: string | null;
  corsOrigin: string | null;
}

export interface PublicPageFinding {
  kind: "page_error" | "broken_link" | "broken_asset" | "bad_asset_type" | "missing_anchor" | "empty_link" | "missing_submit";
  address: string;
  status?: number;
  contentType?: string;
  count?: number;
}

export interface PageCoverage {
  markup: "complete" | "partial" | "unavailable";
  linksFound: number;
  assetsFound: number;
  linksProbed: number;
  assetsProbed: number;
  unverified: number;
}

export interface PublicPageReport {
  requestedUrl: string;
  finalUrl: string;
  urlParametersStripped: boolean;
  status: number;
  contentType: string | null;
  checkedAt: string;
  durationMs: number;
  https: boolean;
  redirects: { status: number; from: string; to: string }[];
  headers: {
    csp: HeaderObservation;
    hsts: HeaderObservation;
    nosniff: HeaderObservation;
  };
  findings: PublicPageFinding[];
  securityChecks: SecurityCheck[];
  coverage: PageCoverage;
  extendedSecurity?: ExtendedSecurityTelemetry;
}

export type PublicAuditResponse =
  | { ok: true; report: PublicPageReport }
  | { ok: false; error: PublicAuditErrorCode };
