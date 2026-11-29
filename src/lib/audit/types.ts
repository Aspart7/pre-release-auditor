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

export type AuditReasonCode =
  | "http_non_2xx"
  | "http_redirect"
  | "http_timeout"
  | "http_unreachable"
  | "cookie_missing"
  | "cookie_other_only"
  | "cookie_missing_flags"
  | "cookie_ok"
  | "csp_missing"
  | "csp_multi_policy"
  | "csp_duplicate_effective_fail"
  | "csp_duplicate_directive"
  | "csp_frame_ancestors_conflicting"
  | "csp_ambiguous_sources"
  | "csp_invalid_directives"
  | "csp_ok"
  | "nosniff_missing"
  | "nosniff_mismatch"
  | "nosniff_ok"
  | "api_http_non_2xx"
  | "api_timeout"
  | "api_unreachable"
  | "api_invalid_json"
  | "api_empty_object"
  | "api_extra_fields"
  | "api_missing_fields"
  | "api_contract_ok"
  | "api_source_missing"
  | "api_source_read_error"
  | "api_source_unparseable"
  | "lockfile_missing"
  | "lockfile_corrupt"
  | "lockfile_bad_semver"
  | "lockfile_vulnerable"
  | "lockfile_ok"
  | "logic_storage_error"
  | "logic_missing_ui_banner"
  | "logic_silent_loss"
  | "logic_duplicates"
  | "logic_ok"
  | "live_check_missing"
  | "live_check_duplicate"
  | "report_corrupt";

export type LiveSyncErrorCode =
  | "live_endpoint_http_error"
  | "live_endpoint_timeout"
  | "live_endpoint_network_error"
  | "live_endpoint_schema_invalid";

export type AuditReasonParams = Record<string, string | number | boolean | undefined>;

export interface AuditCheckItem {
  id: string;
  category: AuditCategory;
  title: string;
  status: AuditStatus;
  reasonCode?: AuditReasonCode;
  reasonParams?: AuditReasonParams;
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
