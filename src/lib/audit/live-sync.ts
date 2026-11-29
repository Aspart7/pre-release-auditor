import type { StandVersion } from "@/lib/public-contract";
import {
  summarizeChecks,
  type AuditCategory,
  type AuditCheckItem,
  type AuditReasonParams,
  type LiveSyncErrorCode,
} from "./types";

export const EXPECTED_LOGIC_CHECK_IDS = ["logic-lead-persistence"] as const;

export const EXPECTED_LIVE_CHECK_IDS = [
  "sec-api-contract",
  "sec-lockfile-minimist",
  "param-cookie-flags",
  "param-csp",
  "param-nosniff",
] as const;

export const EXPECTED_REPORT_CHECK_IDS = [
  ...EXPECTED_LOGIC_CHECK_IDS,
  ...EXPECTED_LIVE_CHECK_IDS,
] as const;

export type ExpectedLiveCheckId = (typeof EXPECTED_LIVE_CHECK_IDS)[number];

interface ExpectedCheckSpec {
  category: AuditCategory;
  titleRu: string;
  titleEn: string;
  expectedRu: string;
  expectedEn: string;
}

const EXPECTED_LIVE_SPECS: Record<ExpectedLiveCheckId, ExpectedCheckSpec> = {
  "sec-api-contract": {
    category: "security",
    titleRu: "Контракт публичного API (/profile)",
    titleEn: "Public API contract (/profile)",
    expectedRu: "Только поля белого списка PUBLIC_PROFILE_CONTRACT",
    expectedEn: "Strictly PUBLIC_PROFILE_CONTRACT keys",
  },
  "sec-lockfile-minimist": {
    category: "security",
    titleRu: "Проверка lockfile-фида зависимостей (minimist)",
    titleEn: "Dependency lockfile feed check (minimist)",
    expectedRu: "minimist >= 1.2.6",
    expectedEn: "minimist >= 1.2.6",
  },
  "param-cookie-flags": {
    category: "params",
    titleRu: "Флаги сессионной cookie (stand_session)",
    titleEn: "Session cookie attributes (stand_session)",
    expectedRu: "Set-Cookie содержит HttpOnly, Secure и SameSite=Lax/Strict",
    expectedEn: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
  },
  "param-csp": {
    category: "params",
    titleRu: "Заголовок Content-Security-Policy (CSP)",
    titleEn: "Content-Security-Policy (CSP) header",
    expectedRu: "Content-Security-Policy содержит default-src 'self' и frame-ancestors 'none'",
    expectedEn: "Content-Security-Policy includes default-src 'self' and strictly frame-ancestors 'none'",
  },
  "param-nosniff": {
    category: "params",
    titleRu: "Защита от MIME-сниффинга (X-Content-Type-Options)",
    titleEn: "MIME-sniffing protection (X-Content-Type-Options)",
    expectedRu: "X-Content-Type-Options: nosniff",
    expectedEn: "X-Content-Type-Options: nosniff",
  },
};

const EXPECTED_LIVE_ID_SET = new Set<string>(EXPECTED_LIVE_CHECK_IDS);
const HTTP_TRANSPORT_ERROR_IDS = new Set<string>(["param-http-status", "param-http-unreachable"]);

export interface LiveSyncSnapshot {
  status: "idle" | "loading" | "live" | "error";
  version?: StandVersion;
  errorCode?: LiveSyncErrorCode;
  errorParams?: AuditReasonParams;
  checkedAt?: string;
  checks: AuditCheckItem[] | null;
}

export interface ReconciledLiveResult {
  checks: AuditCheckItem[];
  missingIds: string[];
  duplicateIds: string[];
  unexpectedIds: string[];
  completeSet: boolean;
}

/**
 * Normalizes static checks from saved reports so recorded snapshots never impersonate live stand telemetry.
 * Fixture dependency checks preserve "fixture_lockfile"; everything else becomes "recorded_playwright".
 */
export function normalizeRecordedChecks(checks: AuditCheckItem[]): AuditCheckItem[] {
  return checks.map((item) => ({
    ...item,
    dataSource:
      item.dataSource === "fixture_lockfile" ? "fixture_lockfile" : "recorded_playwright",
  }));
}

/**
 * Ensures an in-flight /api/audit/live response matches both the latest request sequence
 * and the requested stand version, blocking stale or mismatched-version overwrites.
 */
export function shouldAcceptLiveResponse(params: {
  latestSeqForVersion: number;
  responseSeq: number;
  requestedVersion: StandVersion;
  responseVersion: StandVersion;
}): boolean {
  return (
    params.latestSeqForVersion === params.responseSeq &&
    params.requestedVersion === params.responseVersion
  );
}

/**
 * Distinguishes request cancellation ("switched" / "superseded") from real request timeout or network failure.
 */
export type AbortReasonKind = "timeout" | "switched" | "superseded" | null;

export function classifyLiveAbort(
  abortReason: AbortReasonKind,
  err: unknown
): "cancelled" | "timeout" | "network" {
  if (abortReason === "switched" || abortReason === "superseded") {
    return "cancelled";
  }
  const isAbortErr = err instanceof Error && err.name === "AbortError";
  if (abortReason === "timeout" || isAbortErr) {
    return "timeout";
  }
  return "network";
}

function buildSynthesizedInconclusiveItem(params: {
  id: ExpectedLiveCheckId;
  reasonCode: "live_check_missing" | "live_check_duplicate" | AuditCheckItem["reasonCode"];
  reasonParams: AuditReasonParams;
  actualRu: string;
  impactRu: string;
  fixRu: string;
  checkedAt?: string;
  evidence?: AuditCheckItem["evidence"];
}): AuditCheckItem {
  const spec = EXPECTED_LIVE_SPECS[params.id];
  return {
    id: params.id,
    category: spec.category,
    title: spec.titleRu,
    status: "inconclusive",
    reasonCode: params.reasonCode,
    reasonParams: {
      ...params.reasonParams,
      fallbackTitleEn: spec.titleEn,
      expectedEn: spec.expectedEn,
    },
    dataSource: params.id === "sec-lockfile-minimist" ? "fixture_lockfile" : "live_stand_request",
    checkedAt: params.checkedAt ?? new Date().toISOString(),
    expected: spec.expectedRu,
    actual: params.actualRu,
    impact: impactRuOrDefault(params.impactRu),
    suggestedFix: params.fixRu,
    evidence: params.evidence ?? {},
  };
}

function impactRuOrDefault(val: string): string {
  return val || "Проверка не завершилась и не может считаться пройденной.";
}

/**
 * Reconciles /api/audit/live checks against the fixed canonical set of 6 expected report checks:
 * - Preserves logic-lead-persistence from the recorded Playwright baseline (never overwritten by live HTTP response).
 * - Preserves transport-level inconclusive errors (param-http-status / param-http-unreachable) across missing HTTP param slots.
 * - Flags missing, duplicate, or unexpected check IDs so incomplete HTTP 200 responses never inflate pass ratios or look complete.
 */
export function reconcileLiveChecks(params: {
  baseChecks: AuditCheckItem[];
  liveChecks: AuditCheckItem[];
  activeVersion: StandVersion;
  liveCheckedAt?: string;
}): ReconciledLiveResult {
  const { baseChecks, liveChecks, activeVersion, liveCheckedAt } = params;
  const recordedLogic = normalizeRecordedChecks(
    baseChecks.filter((c) => c.id === "logic-lead-persistence" || c.category === "logic")
  );
  const logicSlot: AuditCheckItem =
    recordedLogic[0] ?? {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Проверка сохранения заявки",
      status: "inconclusive",
      reasonCode: "logic_storage_error",
      dataSource: "recorded_playwright",
      checkedAt: new Date().toISOString(),
      expected: "1 заявка в хранилище после подтверждения UI",
      actual: "Проверка не завершилась: отсутствует базовая запись теста.",
      impact: "Нет данных о сохранении заявки.",
      suggestedFix: "Перезапустите Playwright-аудит.",
      evidence: { route: activeVersion === "fixed" ? "/stand/fixed" : "/stand/original" },
    };

  const itemsById = new Map<string, AuditCheckItem[]>();
  let transportHttpError: AuditCheckItem | null = null;
  const unexpectedIds: string[] = [];

  for (const item of liveChecks) {
    if (HTTP_TRANSPORT_ERROR_IDS.has(item.id) && item.status === "inconclusive") {
      if (!transportHttpError) {
        transportHttpError = item;
      }
      continue;
    }
    if (!EXPECTED_LIVE_ID_SET.has(item.id)) {
      unexpectedIds.push(item.id);
      continue;
    }
    const existing = itemsById.get(item.id) ?? [];
    existing.push(item);
    itemsById.set(item.id, existing);
  }

  const missingIds: string[] = [];
  const duplicateIds: string[] = [];
  const reconciledLiveSlots: AuditCheckItem[] = [];

  for (const expectedId of EXPECTED_LIVE_CHECK_IDS) {
    const spec = EXPECTED_LIVE_SPECS[expectedId];
    const matches = itemsById.get(expectedId) ?? [];

    if (matches.length === 1) {
      const candidate = matches[0]!;
      if (candidate.category === spec.category) {
        reconciledLiveSlots.push({
          ...candidate,
          dataSource:
            expectedId === "sec-lockfile-minimist" ? "fixture_lockfile" : "live_stand_request",
          checkedAt: candidate.checkedAt ?? liveCheckedAt,
        });
      } else {
        missingIds.push(expectedId);
        reconciledLiveSlots.push(
          buildSynthesizedInconclusiveItem({
            id: expectedId,
            reasonCode: "live_check_missing",
            reasonParams: { checkId: expectedId },
            actualRu: `Проверка не завершилась: категория элемента «${expectedId}» не соответствует ожидаемой`,
            impactRu: "Некорректная категория проверки не может засчитываться как успешная.",
            fixRu: "Верните корректную категорию для каждого ID проверки и повторите запрос.",
            checkedAt: liveCheckedAt,
          })
        );
      }
    } else if (matches.length > 1) {
      duplicateIds.push(expectedId);
      reconciledLiveSlots.push(
        buildSynthesizedInconclusiveItem({
          id: expectedId,
          reasonCode: "live_check_duplicate",
          reasonParams: { checkId: expectedId, count: matches.length },
          actualRu: `Проверка не завершилась: в ответе получены дубликаты «${expectedId}» (${matches.length})`,
          impactRu: "Дублирующиеся результаты делают итог живой проверки неоднозначным.",
          fixRu: "Возвращайте каждый ожидаемый ID проверки ровно один раз в /api/audit/live.",
          checkedAt: liveCheckedAt,
        })
      );
    } else {
      missingIds.push(expectedId);
      if (spec.category === "params" && transportHttpError) {
        reconciledLiveSlots.push({
          ...transportHttpError,
          id: expectedId,
          category: spec.category,
          dataSource: "live_stand_request",
          checkedAt: transportHttpError.checkedAt ?? liveCheckedAt,
        });
      } else {
        reconciledLiveSlots.push(
          buildSynthesizedInconclusiveItem({
            id: expectedId,
            reasonCode: "live_check_missing",
            reasonParams: { checkId: expectedId },
            actualRu: `Проверка не завершилась: живой ответ не вернул результат «${expectedId}»`,
            impactRu: "Отсутствующий в ответе пункт проверки не может засчитываться как пройденный.",
            fixRu: "Проверьте полный ответ /api/audit/live по всем 6 ожидаемым пунктам и повторите.",
            checkedAt: liveCheckedAt,
          })
        );
      }
    }
  }

  const checks = [logicSlot, ...reconciledLiveSlots];
  const completeSet =
    missingIds.length === 0 && duplicateIds.length === 0 && unexpectedIds.length === 0;

  return {
    checks,
    missingIds,
    duplicateIds,
    unexpectedIds,
    completeSet,
  };
}

export type LiveBannerKind =
  | "idle"
  | "loading"
  | "error"
  | "live_partial"
  | "live_complete";

export interface DerivedLiveBannerState {
  kind: LiveBannerKind;
  inconclusiveCount: number;
  completeSet: boolean;
  missingIds: string[];
  duplicateIds: string[];
  unexpectedIds: string[];
  errorCode?: LiveSyncErrorCode;
  errorParams?: AuditReasonParams;
}

/**
 * Resolves visible checks + canonical completeness metadata for the active stand version.
 * When live data is active for the requested version, strictly enforces all 6 expected checks.
 * When idle/loading/error, returns normalized recorded checks preserving their original timestamps.
 */
export function resolveReconciledChecks(params: {
  baseChecks: AuditCheckItem[];
  liveState: LiveSyncSnapshot;
  activeVersion: StandVersion;
}): ReconciledLiveResult {
  const { baseChecks, liveState, activeVersion } = params;

  if (
    liveState.status === "live" &&
    liveState.version === activeVersion &&
    liveState.checks &&
    liveState.checks.length > 0
  ) {
    return reconcileLiveChecks({
      baseChecks,
      liveChecks: liveState.checks,
      activeVersion,
      liveCheckedAt: liveState.checkedAt,
    });
  }

  return {
    checks: normalizeRecordedChecks(baseChecks),
    missingIds: [],
    duplicateIds: [],
    unexpectedIds: [],
    completeSet: false,
  };
}

/**
 * Resolves visible checks array for backward-compatible callers.
 */
export function resolveDisplayedChecks(params: {
  baseChecks: AuditCheckItem[];
  liveState: LiveSyncSnapshot;
  activeVersion: StandVersion;
}): AuditCheckItem[] {
  return resolveReconciledChecks(params).checks;
}

/**
 * Guarantees "live_complete" ONLY appears when:
 * - Live response is active for activeVersion
 * - All canonical checks matched cleanly with zero missing, duplicate, or unexpected IDs
 * - Zero checks are inconclusive
 */
export function deriveLiveSyncBannerState(params: {
  liveState: LiveSyncSnapshot;
  activeVersion: StandVersion;
  displayedChecks: AuditCheckItem[];
  reconciled?: ReconciledLiveResult;
}): DerivedLiveBannerState {
  const { liveState, activeVersion, displayedChecks, reconciled } = params;
  const summary = summarizeChecks(displayedChecks);
  const missingIds = reconciled?.missingIds ?? [];
  const duplicateIds = reconciled?.duplicateIds ?? [];
  const unexpectedIds = reconciled?.unexpectedIds ?? [];
  const completeSet = reconciled
    ? reconciled.completeSet
    : displayedChecks.length === EXPECTED_REPORT_CHECK_IDS.length;

  if (liveState.status === "loading" && liveState.version === activeVersion) {
    return {
      kind: "loading",
      inconclusiveCount: summary.inconclusive,
      completeSet: false,
      missingIds: [],
      duplicateIds: [],
      unexpectedIds: [],
    };
  }

  if (liveState.status === "error" && liveState.version === activeVersion) {
    return {
      kind: "error",
      inconclusiveCount: summary.inconclusive,
      completeSet: false,
      missingIds: [],
      duplicateIds: [],
      unexpectedIds: [],
      errorCode: liveState.errorCode,
      errorParams: liveState.errorParams,
    };
  }

  if (liveState.status === "live" && liveState.version === activeVersion && liveState.checks) {
    const isComplete =
      completeSet &&
      summary.inconclusive === 0 &&
      displayedChecks.length === EXPECTED_REPORT_CHECK_IDS.length;
    return {
      kind: isComplete ? "live_complete" : "live_partial",
      inconclusiveCount: summary.inconclusive,
      completeSet,
      missingIds,
      duplicateIds,
      unexpectedIds,
    };
  }

  return {
    kind: "idle",
    inconclusiveCount: summary.inconclusive,
    completeSet: false,
    missingIds: [],
    duplicateIds: [],
    unexpectedIds: [],
  };
}
