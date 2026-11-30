"use client";

import { useEffect, useState } from "react";
import { diffFindings } from "@/lib/audit/report-diff";
import { createReportExport, type ExportFinding } from "@/lib/audit/report-export";
import type { BrowserPageResult } from "@/lib/audit/browser-types";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicPageReport } from "@/lib/audit/public-page-types";

const STORAGE_KEY = "pre-release-auditor:run-comparison:v1";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
interface SavedCheck {
  id: string;
  url: string;
  time: number;
  findings: ExportFinding[];
}

export function ReportComparison({ runId, report, browser, lang }: {
  runId: string;
  report: PublicPageReport;
  browser?: BrowserPageResult;
  lang: AuditorLang;
}) {
  const [comparison, setComparison] = useState<ReturnType<typeof diffFindings> | null>(null);
  const ru = lang === "ru";

  useEffect(() => {
    try {
      const current = createReportExport(report, browser);
      const time = Date.now();
      const disk = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
      const list = Array.isArray(disk) ? (disk as SavedCheck[]).filter((entry) =>
        entry && typeof entry.id === "string" && typeof entry.url === "string" &&
        Number.isFinite(entry.time) && entry.time > time - RETENTION_MS && Array.isArray(entry.findings)) : [];
      const previous = list.find((entry) => entry.url === current.url && entry.id !== runId);
      localStorage.setItem(STORAGE_KEY, JSON.stringify([
        { id: runId, url: current.url, time, findings: current.findings },
        ...list.filter((entry) => entry.id !== runId),
      ].slice(0, 8)));
      setComparison(previous ? diffFindings(previous.findings, current.findings) : null);
    } catch {
      setComparison(null);
    }
  }, [runId, report, browser]);

  if (!comparison) return null;
  const sections = [
    { label: ru ? "Новые" : "New", rows: comparison.new },
    { label: ru ? "Повторились" : "Still present", rows: comparison.stillPresent },
    { label: ru ? "Не повторились" : "Not seen again", rows: comparison.notReobserved },
  ];
  return (
    <details className="border-b border-white/15 py-3 text-sm" data-testid="report-comparison">
      <summary className="cursor-pointer font-semibold">{ru ? "Сравнение с прошлым запуском" : "Compare with previous run"}</summary>
      <p className="mt-2 text-xs text-[#B5B1A7]">{ru
        ? "История доступна в этом браузере. Разница в покрытии может изменить список результатов."
        : "History is saved in this browser. A change in coverage can affect what appears in the results."}</p>
      <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {sections.map(({ label, rows }) => <li key={label} className="min-w-0">
          <p className="font-semibold">{label} · {rows.length}</p>
          {rows.length > 0 && <ul className="mt-1 space-y-2 text-xs text-[#B5B1A7]">
            {rows.map((row, index) => <li key={row.kind + row.address + index} className="break-all">
              {row.httpStatus ? "HTTP " + row.httpStatus + " · " : ""}{row.address}{row.detail ? " · " + row.detail : ""}
            </li>)}
          </ul>}
        </li>)}
      </ul>
    </details>
  );
}
