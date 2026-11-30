export type BrowserIssueKind = "navigation_http" | "navigation_failed" | "resource_http" | "resource_failed"
  | "javascript" | "console" | "csp" | "mixed_content";

export type BrowserSkipReason =
  | "outside_origin" | "credentials" | "method" | "navigation_scope" | "request_type"
  | "action_path" | "request_budget" | "byte_budget" | "deadline" | "resource_size"
  | "redirect_scope" | "download" | "websocket" | "address_unavailable" | "asset_integrity";

export interface BrowserSkippedRequest {
  reason: BrowserSkipReason;
  address: string;
  method: string;
  type: string;
}

export interface BrowserIssue {
  kind: BrowserIssueKind;
  address: string;
  detail?: string;
  status?: number;
  requiresConfirmation?: boolean;
  unavailableDependency?: string;
  observedInPartialLoad?: boolean;
  screenshot?: BrowserScreenshot;
}

export interface BrowserScreenshot {
  width: number;
  height: number;
  data: string;
}

export interface BrowserLoadMetrics {
  lcpMs: number | null;
  cls: number | null;
  longTasks: number | null;
  sampleMs: number;
}

export interface BrowserPageResult {
  path: string;
  finalAddress: string;
  status: number | null;
  links: string[];
  issues: BrowserIssue[];
  skippedRequests: number;
  skippedDetails?: BrowserSkippedRequest[];
  skippedByReason?: Partial<Record<BrowserSkipReason, number>>;
  loadedTrustedAssets?: string[];
  screenshots?: { desktop?: BrowserScreenshot; mobile?: BrowserScreenshot };
  metrics?: BrowserLoadMetrics;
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
