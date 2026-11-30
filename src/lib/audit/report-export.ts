import type { BrowserPageResult } from "./browser-types";
import type { PublicPageReport } from "./public-page-types";
import { separateFindings } from "./report-findings";

type Evidence = "http" | "browser" | "server_markup" | "security_setting";
type Status = "observed" | "needs_confirmation";

export interface ExportFinding {
  status: Status;
  evidence: Evidence;
  kind: string;
  address: string;
  detail?: string;
  httpStatus?: number;
}

export function createReportExport(report: PublicPageReport, browser?: BrowserPageResult) {
  const { confirmed, suggestions } = separateFindings(report.findings, browser);
  const incomplete = !browser || browser.limited || browser.skippedRequests > 0;
  const issues = new Map<string, ExportFinding>();
  const add = (item: ExportFinding) => {
    const key = [item.status, item.kind, item.address, item.httpStatus, item.detail].join("\n");
    if (!issues.has(key)) issues.set(key, item);
  };
  for (const item of confirmed) add({
    status: "observed", evidence: item.kind === "missing_anchor" ? "browser" : "http",
    kind: item.kind, address: item.address, httpStatus: item.status, detail: item.contentType,
  });
  for (const item of suggestions) add({
    status: "needs_confirmation", evidence: "server_markup", kind: item.kind, address: item.address,
  });
  for (const issue of browser?.issues ?? []) {
    if (issue.kind !== "javascript" && issue.status != null &&
      confirmed.some((item) => item.address === issue.address && item.status === issue.status)) continue;
    add({
      status: issue.kind === "javascript" && incomplete ? "needs_confirmation" : "observed",
      evidence: "browser", kind: issue.kind, address: issue.address, detail: issue.detail, httpStatus: issue.status,
    });
  }
  for (const check of report.securityChecks) {
    if (check.status !== "review") continue;
    add({
      status: "observed", evidence: "security_setting", kind: check.id, address: report.finalUrl,
      detail: check.evidence ?? check.addresses?.join(" · "),
    });
  }
  return {
    schemaVersion: 1,
    url: report.finalUrl,
    checkedAt: report.checkedAt,
    responseStatus: report.status,
    coverage: report.coverage,
    browser: { status: !browser ? "unavailable" : incomplete ? "partial" : "completed", skippedRequests: browser?.skippedRequests ?? null },
    securityChecks: report.securityChecks,
    findings: [...issues.values()],
  };
}

type ExportReport = ReturnType<typeof createReportExport>;

function spreadsheetCell(value: string | number | undefined) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function reportCsv(report: ExportReport) {
  const headers = ["status", "evidence", "kind", "address", "http_status", "detail"];
  const entries = report.findings.map((item) => [item.status, item.evidence, item.kind, item.address, item.httpStatus, item.detail]);
  return [headers, ...entries].map((entry) => entry.map(spreadsheetCell).join(",")).join("\r\n") + "\r\n";
}

function markdownText(value: string) {
  return value.replace(/\s+/g, " ").replace(/@/g, "＠").replace(/[&<>]/g, (part) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[part]!).replace(/[\\[\]`*_#|]/g, "\\$&");
}

export function reportIssueMarkdown(report: ExportReport, lang: "ru" | "en") {
  const labels = lang === "ru"
    ? { title: "Проверка страницы перед релизом", coverage: "Покрытие", links: "ссылок", files: "файлов",
        observed: "Наблюдения", needs_confirmation: "Требует подтверждения", omitted: "Пропущено запросов", noFindings: "Нет результатов в этом разделе." }
    : { title: "Pre-release page audit", coverage: "Coverage", links: "links", files: "files",
        observed: "Observations", needs_confirmation: "Needs confirmation", omitted: "Requests skipped", noFindings: "No results in this section." };
  const { coverage } = report;
  const lines = [
    "## " + labels.title,
    "",
    markdownText(report.url) + " · HTTP " + report.responseStatus + " · " + markdownText(report.checkedAt),
    "",
    "## " + labels.coverage,
    "",
    "- " + coverage.linksProbed + "/" + coverage.linksFound + " " + labels.links,
    "- " + coverage.assetsProbed + "/" + coverage.assetsFound + " " + labels.files,
    "- " + labels.omitted + " · " + (report.browser.skippedRequests ?? "—"),
  ];
  for (const status of ["observed", "needs_confirmation"] as const) {
    lines.push("", "## " + labels[status], "");
    const items = report.findings.filter((item) => item.status === status);
    for (const item of items) {
      lines.push("- " + markdownText(item.kind) + " · " + markdownText(item.address) +
        (item.httpStatus ? " · HTTP " + item.httpStatus : "") + (item.detail ? " · " + markdownText(item.detail) : ""));
    }
    if (!items.length) lines.push(labels.noFindings);
  }
  return lines.join("\n") + "\n";
}
