import type { StandVersion } from "@/lib/public-contract";
import {
  summarizeChecks,
  type AuditCheckItem,
  type AuditReasonParams,
  type LiveSyncErrorCode,
} from "./types";

export interface LiveSyncSnapshot {
  status: "idle" | "loading" | "live" | "error";
  version?: StandVersion;
  errorCode?: LiveSyncErrorCode;
  errorParams?: AuditReasonParams;
  checkedAt?: string;
  checks: AuditCheckItem[] | null;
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

export type LiveBannerKind =
  | "idle"
  | "loading"
  | "error"
  | "live_partial"
  | "live_complete";

export interface DerivedLiveBannerState {
  kind: LiveBannerKind;
  inconclusiveCount: number;
  errorCode?: LiveSyncErrorCode;
  errorParams?: AuditReasonParams;
}

/**
 * Resolves visible checks for the active stand version:
 * - Only merges live checks when status === "live" AND version === activeVersion.
 * - Otherwise returns recorded logic + normalized recorded checks preserving original checkedAt.
 */
export function resolveDisplayedChecks(params: {
  baseChecks: AuditCheckItem[];
  liveState: LiveSyncSnapshot;
  activeVersion: StandVersion;
}): AuditCheckItem[] {
  const { baseChecks, liveState, activeVersion } = params;
  const recordedLogic = normalizeRecordedChecks(
    baseChecks.filter((c) => c.category === "logic")
  );

  if (
    liveState.status === "live" &&
    liveState.version === activeVersion &&
    liveState.checks &&
    liveState.checks.length > 0
  ) {
    return [...recordedLogic, ...liveState.checks];
  }

  return normalizeRecordedChecks(baseChecks);
}

/**
 * Distinguishes "response received with partial/inconclusive checks" from "all checks completed",
 * ensuring summary counters and top banner stay 100% consistent.
 */
export function deriveLiveSyncBannerState(params: {
  liveState: LiveSyncSnapshot;
  activeVersion: StandVersion;
  displayedChecks: AuditCheckItem[];
}): DerivedLiveBannerState {
  const { liveState, activeVersion, displayedChecks } = params;
  const summary = summarizeChecks(displayedChecks);

  if (liveState.status === "loading" && liveState.version === activeVersion) {
    return { kind: "loading", inconclusiveCount: summary.inconclusive };
  }

  if (liveState.status === "error" && liveState.version === activeVersion) {
    return {
      kind: "error",
      inconclusiveCount: summary.inconclusive,
      errorCode: liveState.errorCode,
      errorParams: liveState.errorParams,
    };
  }

  if (liveState.status === "live" && liveState.version === activeVersion && liveState.checks) {
    return {
      kind: summary.inconclusive > 0 ? "live_partial" : "live_complete",
      inconclusiveCount: summary.inconclusive,
    };
  }

  return { kind: "idle", inconclusiveCount: summary.inconclusive };
}
