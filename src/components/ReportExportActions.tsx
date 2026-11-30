"use client";

import { useState } from "react";
import { createReportExport, reportCsv, reportIssueMarkdown } from "@/lib/audit/report-export";
import type { BrowserPageResult } from "@/lib/audit/browser-types";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicPageReport } from "@/lib/audit/public-page-types";

export function ReportExportActions({ report, browser, lang }: {
  report: PublicPageReport;
  browser?: BrowserPageResult;
  lang: AuditorLang;
}) {
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
  const ru = lang === "ru";
  const style = "min-h-10 rounded-lg border border-white/20 px-3 font-semibold hover:border-[#FFB45B]";

  function download(format: "json" | "csv") {
    const data = createReportExport(report, browser);
    const content = format === "csv" ? "\uFEFF" + reportCsv(data) : JSON.stringify(data, null, 2);
    const blob = new Blob([content], { type: format === "csv" ? "text/csv;charset=utf-8" : "application/json" });
    const resource = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = resource;
    anchor.download = "site-audit." + format;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(resource), 1000);
  }

  async function copyIssue() {
    try {
      await navigator.clipboard.writeText(reportIssueMarkdown(createReportExport(report, browser), lang));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <details className="border-t border-white/15 pt-3 text-sm">
      <summary className="cursor-pointer font-semibold">{ru ? "Экспорт отчёта" : "Export report"}</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={style} onClick={() => download("json")}>JSON</button>
        <button type="button" className={style} onClick={() => download("csv")}>CSV</button>
        <button type="button" className={style} onClick={() => void copyIssue()}>
          {ru ? "Скопировать как GitHub Issue" : "Copy as GitHub Issue"}
        </button>
      </div>
      {copy && <p className="mt-2 text-xs text-[#B5B1A7]" role="status">
        {copy === "copied" ? (ru ? "Markdown скопирован" : "Markdown copied")
          : (ru ? "Не удалось скопировать. Можно скачать отчёт." : "Copy failed. You can download the report.")}
      </p>}
    </details>
  );
}
