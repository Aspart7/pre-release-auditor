export type BrowserIssueKind = "navigation_http" | "navigation_failed" | "resource_http" | "resource_failed" | "javascript";

export interface BrowserIssue {
  kind: BrowserIssueKind;
  address: string;
  detail?: string;
  status?: number;
}

export type FirstScreenPinSeverity = "critical" | "warning" | "tip" | "ok";

export interface FirstScreenPin {
  id: string;
  severity: FirstScreenPinSeverity;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  titleRu: string;
  titleEn: string;
  detailRu: string;
  detailEn: string;
  fixRu: string;
  fixEn: string;
}

export interface FirstScreenMetrics {
  hasH1: boolean;
  h1Text: string | null;
  ctaCountAboveFold: number;
  formFieldsAboveFold: number;
  hasMetaDescription: boolean;
  hasOgImage: boolean;
  hasLangAttr: boolean;
}

export interface FirstScreenAuditResult {
  screenshotDataUrl: string;
  viewport: { width: number; height: number };
  pageTitle: string;
  score: number;
  horizontalOverflowPx: number;
  brokenImageCount: number;
  captureComplete: boolean;
  skippedRequests: number;
  metrics: FirstScreenMetrics;
  pins: FirstScreenPin[];
}

export interface BrowserPageResult {
  path: string;
  finalAddress: string;
  status: number | null;
  links: string[];
  issues: BrowserIssue[];
  skippedRequests: number;
  limited: boolean;
  firstScreen?: FirstScreenAuditResult;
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
