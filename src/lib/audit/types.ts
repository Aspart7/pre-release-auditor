import type { StandVersion } from "@/lib/public-contract";

export type AuditCategory = "security" | "logic" | "params";

export type AuditStatus =
  | "passed"
  | "confirmed_issue"
  | "needs_review"
  | "inconclusive";

export type AuditDataSource =
  | "recorded_playwright"
  | "live_stand_request"
  | "fixture_lockfile";

export const AUDIT_STATUS_LABEL: Record<AuditStatus, string> = {
  passed: "Прошло",
  confirmed_issue: "Подтверждена проблема",
  needs_review: "Требует уточнения",
  inconclusive: "Проверка не завершилась",
};

export interface AuditBoxPct {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface AuditFindingEvidence {
  filePath?: string;
  lineRange?: string;
  codeSnippet?: string;
  extraFields?: string[];
  advisoryId?: string;
  advisoryUrl?: string;
  packageVersion?: string;
  route?: string;
  headerSnippet?: string;
  storageResult?: {
    ok: boolean;
    errorType?: "missing" | "uninitialized" | "corrupt" | "read_error";
    expectedCount: number;
    actualCount: number | null;
    error?: string;
  };
  traceSteps?: string[];
  screenshotSrc?: string;
  pinBoxPct?: AuditBoxPct;
}

export interface AuditCheckItem {
  id: string;
  category: AuditCategory;
  title: string;
  status: AuditStatus;
  dataSource?: AuditDataSource;
  checkedAt?: string;
  expected: string;
  actual: string;
  impact: string;
  suggestedFix: string;
  evidence: AuditFindingEvidence;
}

export interface AuditSummaryCounts {
  total: number;
  passed: number;
  confirmed_issue: number;
  needs_review: number;
  inconclusive: number;
}

export interface AuditRunReport {
  version: StandVersion;
  runLabel: string;
  generatedAt: string;
  targetUrl: string;
  executionMode: "playwright_live_run" | "recorded_run_with_live_http";
  summary: AuditSummaryCounts;
  checks: AuditCheckItem[];
}

export function summarizeChecks(checks: AuditCheckItem[]): AuditSummaryCounts {
  return checks.reduce<AuditSummaryCounts>(
    (acc, item) => {
      acc.total += 1;
      acc[item.status] += 1;
      return acc;
    },
    { total: 0, passed: 0, confirmed_issue: 0, needs_review: 0, inconclusive: 0 }
  );
}
