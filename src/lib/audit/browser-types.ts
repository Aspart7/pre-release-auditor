export type BrowserIssueKind = "navigation_http" | "navigation_failed" | "resource_http" | "resource_failed" | "javascript";

export interface BrowserIssue {
  kind: BrowserIssueKind;
  address: string;
  detail?: string;
  status?: number;
}

export type BrowserAuditStage = "opening" | "resources" | "errors" | "screenshots";
export const BROWSER_AUDIT_STAGES: readonly BrowserAuditStage[] = ["opening", "resources", "errors", "screenshots"];
export interface BrowserScreenshot {
  width: number;
  height: number;
  data: string;
}
export interface RenderedPageChecks {
  formsWithoutControls: number;
  missingAnchors: string[];
  domReadyMs: number | null;
  loadMs: number | null;
}

export interface BrowserPageResult {
  path: string;
  finalAddress: string;
  status: number | null;
  links: string[];
  issues: BrowserIssue[];
  skippedRequests: number;
  limited: boolean;
  renderedChecks?: RenderedPageChecks;
  screenshots?: { desktop?: BrowserScreenshot; mobile?: BrowserScreenshot };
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

export type BrowserProgressEvent =
  | { stage: BrowserAuditStage }
  | { result: PublicBrowserResponse };
