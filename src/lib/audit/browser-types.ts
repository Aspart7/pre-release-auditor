export type BrowserIssueKind = "navigation_http" | "navigation_failed" | "resource_http" | "resource_failed" | "javascript";

export interface BrowserIssue {
  kind: BrowserIssueKind;
  address: string;
  detail?: string;
  status?: number;
}

export interface BrowserPageResult {
  path: string;
  finalAddress: string;
  status: number | null;
  links: string[];
  issues: BrowserIssue[];
  skippedRequests: number;
  limited: boolean;
}

export type BrowserAuditError =
  | "invalid_url" | "restricted_url" | "proof_missing" | "busy" | "browser_unavailable";

export interface BrowserProof {
  token: string;
  name: string;
  path: string;
  content: string;
}

export type BrowserApiResponse =
  | { ok: true; proof: BrowserProof; origin: string; initialPath: string }
  | { ok: true; pages: BrowserPageResult[] }
  | { ok: false; error: BrowserAuditError };

export type PublicBrowserResponse =
  | { ok: true; page: BrowserPageResult }
  | { ok: false; error: Exclude<BrowserAuditError, "proof_missing"> };
