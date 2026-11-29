export type PublicAuditErrorCode =
  | "invalid_url"
  | "restricted_url"
  | "dns_error"
  | "timeout"
  | "connection_error"
  | "redirect_error"
  | "busy";

export type HeaderObservation = "present" | "missing" | "not_applicable";

export interface PublicPageReport {
  requestedUrl: string;
  finalUrl: string;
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
}

export type PublicAuditResponse =
  | { ok: true; report: PublicPageReport }
  | { ok: false; error: PublicAuditErrorCode };
