import { AuditorApp } from "@/components/AuditorApp";
import { loadRecordedReport } from "@/lib/audit/load-reports";
import type { AuditCategory, AuditRunReport } from "@/lib/audit/types";
import type { StandVersion } from "@/lib/public-contract";

const FALLBACK_REPORT = (version: StandVersion): AuditRunReport => ({
  version,
  runLabel: version === "original" ? "Исходная версия (до правок)" : "Исправленная версия",
  generatedAt: "2026-11-29T00:00:00Z",
  targetUrl: `/stand/${version}`,
  executionMode: "recorded_run_with_live_http",
  summary: { total: 0, passed: 0, confirmed_issue: 0, needs_review: 0, inconclusive: 0 },
  checks: [],
});

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string; tab?: string; version?: string }>;
}) {
  const params = await searchParams;
  const initialDemoOpen = params.demo === "1";
  const initialTab: AuditCategory =
    params.tab === "security" || params.tab === "params" ? params.tab : "logic";
  const initialVersion: StandVersion = params.version === "fixed" ? "fixed" : "original";

  const originalReport = loadRecordedReport("original") ?? FALLBACK_REPORT("original");
  const fixedReport = loadRecordedReport("fixed") ?? FALLBACK_REPORT("fixed");

  return (
    <AuditorApp
      originalReport={originalReport}
      fixedReport={fixedReport}
      initialDemoOpen={initialDemoOpen}
      initialTab={initialTab}
      initialVersion={initialVersion}
    />
  );
}
