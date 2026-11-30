import { headers } from "next/headers";
import { AuditorApp } from "@/components/AuditorApp";
import { loadRecordedReport } from "@/lib/audit/load-reports";
import type { AuditCategory, AuditRunReport } from "@/lib/audit/types";
import type { StandVersion } from "@/lib/public-contract";
import { readReportRun } from "@/lib/audit/report-url";

export type AuditorLang = "ru" | "en";

const FALLBACK_ERROR_REPORT = (version: StandVersion, errorMsg: string): AuditRunReport => ({
  version,
  runLabel:
    version === "original" ? "Исходная версия (до правок)" : "Исправленная версия (после фиксов)",
  generatedAt: new Date().toISOString(),
  targetUrl: `/stand/${version}`,
  executionMode: "recorded_run_with_live_http",
  summary: { total: 1, passed: 0, confirmed_issue: 0, needs_review: 0, inconclusive: 1 },
  checks: [
    {
      id: "logic-report-corrupt",
      category: "logic",
      title: "Загрузка и валидация сохранённого отчёта",
      status: "inconclusive",
      reasonCode: "report_corrupt",
      reasonParams: { error: errorMsg },
      dataSource: "recorded_playwright",
      checkedAt: new Date().toISOString(),
      expected: "Валидный JSON-отчёт прогона стенда",
      actual: `Проверка не завершилась: ${errorMsg}`,
      impact: "Повреждённый отчёт не допускается к отображению как успешная проверка.",
      suggestedFix: "Перезапустить npm run audit:run в изолированном тестовом окружении.",
      evidence: { route: `/stand/${version}` },
    },
  ],
});

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string; tab?: string; version?: string; lang?: string; url?: string; run?: string }>;
}) {
  const params = await searchParams;
  const hdrs = await headers();
  const initialLang: AuditorLang =
    params.lang === "en" || hdrs.get("x-auditor-lang") === "en" ? "en" : "ru";
  const initialExternalRun = readReportRun(params.url, params.run);
  const initialDemoOpen = !initialExternalRun && params.demo === "1";
  const initialTab: AuditCategory =
    params.tab === "security" || params.tab === "params" ? params.tab : "logic";
  const initialVersion: StandVersion = params.version === "fixed" ? "fixed" : "original";

  const origLoaded = loadRecordedReport("original");
  const fixedLoaded = loadRecordedReport("fixed");

  const originalReport = origLoaded.ok
    ? origLoaded.report
    : FALLBACK_ERROR_REPORT("original", origLoaded.error);
  const fixedReport = fixedLoaded.ok
    ? fixedLoaded.report
    : FALLBACK_ERROR_REPORT("fixed", fixedLoaded.error);

  return (
    <AuditorApp
      originalReport={originalReport}
      fixedReport={fixedReport}
      initialDemoOpen={initialDemoOpen}
      initialExternalRun={initialExternalRun}
      initialTab={initialTab}
      initialVersion={initialVersion}
      initialLang={initialLang}
      reportValidationError={
        !origLoaded.ok
          ? origLoaded.error
          : !fixedLoaded.ok
            ? fixedLoaded.error
            : null
      }
    />
  );
}
