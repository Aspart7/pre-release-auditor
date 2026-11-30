"use client";

import Image from "next/image";
import { Copy, ExternalLink, Globe } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PublicBrowserPreview, usePublicBrowserRun } from "@/components/PublicBrowserPreview";
import { FindingRows, LinksAndFiles, SecurityFindings } from "@/components/PublicUrlFindings";
import { ReportExportActions } from "@/components/ReportExportActions";
import { ReportComparison } from "@/components/ReportComparison";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicPageReport } from "@/lib/audit/public-page-types";
import { separateFindings } from "@/lib/audit/report-findings";

const strings = {
  ru: {
    title: "Отчёт по странице",
    copy: "Скопировать ссылку на отчёт",
    copied: "Ссылка скопирована",
    copyFailed: "Скопируйте адрес из строки браузера.",
    pending: "Итог появится после проверки в браузере.",
    partial: "Итог по доступным данным",
    severity: ["Критично", "Важно", "Совет", "Требует подтверждения"],
    links: "Проверено ссылок",
    files: "файлов",
    of: "из",
    noMarkup: "В ответе не удалось прочитать HTML со ссылками и файлами.",
    limited: "Охват ограничен разметкой и временем запроса.",
    uncertain: "Без однозначного ответа",
    deep: "Проверить всё",
    deepHint: "Расширенная проверка доступна после подтверждения домена.",
    observed: "Браузер открыл страницу, собрал ошибки загрузки и проверил отрендеренную разметку.",
    advice: "Стоит проверить",
    hypothesis: "Предположение по разметке",
    speed: "Скорость",
    server: "Проверка ответа, ссылок и файлов",
    dom: "Разметка готова",
    load: "Событие загрузки",
    seconds: "с",
    redirects: "Перенаправления",
  },
  en: {
    title: "Page report",
    copy: "Copy report link",
    copied: "Link copied",
    copyFailed: "Copy the address from your browser’s address bar.",
    pending: "The summary will appear after the browser check.",
    partial: "Summary from available results",
    severity: ["Critical", "Important", "Tip", "Needs confirmation"],
    links: "Links checked",
    files: "files",
    of: "of",
    noMarkup: "The response did not provide readable HTML with links and files.",
    limited: "Coverage is limited by available markup and request time.",
    uncertain: "Inconclusive responses",
    deep: "Check everything",
    deepHint: "The extended audit requires domain verification.",
    observed: "The browser opened the page, collected loading errors, and inspected the rendered markup.",
    advice: "Worth checking",
    hypothesis: "Markup hypothesis",
    speed: "Speed",
    server: "Server response, links, and files",
    dom: "DOM ready",
    load: "Load event",
    seconds: "s",
    redirects: "Redirects",
  },
} as const;

export function PublicUrlReport({ runId, report, lang, onDeepAudit }: {
  runId: string;
  report: PublicPageReport;
  lang: AuditorLang;
  onDeepAudit: () => void;
}) {
  const t = strings[lang];
  const heading = useRef<HTMLHeadingElement>(null);
  const [copyStatus, setCopyStatus] = useState<"done" | "error" | null>(null);
  const [iconFailed, setIconFailed] = useState(false);
  const browserUrl = report.status >= 200 && report.status < 300 &&
    !report.urlParametersStripped && /^(text\/html|application\/xhtml\+xml)(;|$)/i.test(report.contentType ?? "")
    ? report.finalUrl : null;
  const check = usePublicBrowserRun(browserUrl);
  const browser = check.response?.ok ? check.response.page : undefined;
  const { confirmed, suggestions } = separateFindings(report.findings, browser);
  const partialBrowser = Boolean(browser?.limited || browser?.skippedRequests);
  const js = browser?.issues.filter((issue) => issue.kind === "javascript") ?? [];
  const files = browser?.issues.filter((issue) => issue.kind !== "javascript" && !confirmed.some(
    (finding) => finding.address === issue.address && finding.status === issue.status,
  )) ?? [];
  const critical = confirmed.filter((finding) => (finding.status ?? 0) >= 500).length
    + files.filter((issue) => (issue.status ?? 0) >= 500).length + (partialBrowser ? 0 : js.length);
  const securityReviews = report.securityChecks.filter((item) => item.status === "review").length;
  const tips = report.redirects.length > 2 ? 1 : 0;
  const important = confirmed.length + files.length + securityReviews + (partialBrowser ? 0 : js.length) - critical;
  const severityValues = [critical, important, tips, suggestions.length + (partialBrowser ? js.length : 0)];
  const { coverage } = report;
  const limited = coverage.markup !== "complete" || coverage.linksProbed < coverage.linksFound
    || coverage.assetsProbed < coverage.assetsFound || coverage.unverified > 0;
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  const duration = (ms: number) => number.format(ms / 1000) + " " + t.seconds;
  const favicon = report.favicon ?? new URL("/favicon.ico", report.finalUrl).href;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("article")?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyStatus("done");
    } catch {
      setCopyStatus("error");
    }
  }

  return (
    <article className="mt-6 min-w-0 scroll-mt-28 rounded-2xl border border-white/15 bg-[#151D30] px-4 py-5 sm:scroll-mt-20 sm:px-7"
      aria-labelledby="url-report-title" data-testid="public-url-report">
      <header className="space-y-3 border-b border-white/15 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="url-report-title" ref={heading} tabIndex={-1} className="font-display text-2xl font-bold outline-none">{t.title}</h2>
            <a className="mt-2 inline-flex max-w-full items-center gap-2 text-sm text-[#FFB45B] hover:underline"
              href={report.finalUrl} target="_blank" rel="noopener noreferrer">
              {!iconFailed ? <Image src={favicon} alt="" width={18} height={18} unoptimized referrerPolicy="no-referrer"
                className="h-[18px] w-[18px] shrink-0 rounded-sm" onError={() => setIconFailed(true)} />
                : <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />}
              <span className="min-w-0 break-all">{report.finalUrl}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
          <div>
            <button type="button" onClick={() => void copyLink()}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/20 px-3 text-xs font-semibold">
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />{t.copy}
            </button>
            {copyStatus && <p role="status" className="mt-1 text-xs text-[#D8D3C9]">{copyStatus === "done" ? t.copied : t.copyFailed}</p>}
          </div>
        </div>
        <p className="flex flex-wrap gap-x-2 text-xs text-[#B5B1A7]">
          <time dateTime={report.checkedAt}>{new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(report.checkedAt))}</time>
          <span>· HTTP {report.status}</span>
          {!check.pending && <span>· {duration(report.durationMs + check.elapsedMs)}</span>}
        </p>
        {check.pending ? <p role="status" className="text-sm text-[#D8D3C9]">{t.pending}</p>
          : <div data-testid="report-severity">
              {(!browser || partialBrowser) && <p className="mb-1 text-xs text-[#B5B1A7]">{t.partial}</p>}
              <p className="flex flex-wrap gap-x-2 gap-y-1 text-sm font-semibold">
                {t.severity.map((label, index) => <span key={label}>{index > 0 && <span className="hidden sm:inline" aria-hidden="true">· </span>}{label} {severityValues[index]}</span>)}
              </p>
            </div>}
        <div className="space-y-1 text-sm" data-testid="public-url-coverage">
          <p>{coverage.markup === "unavailable" ? t.noMarkup
            : t.links + " " + coverage.linksProbed + " " + t.of + " " + coverage.linksFound
              + ", " + t.files + " " + coverage.assetsProbed + " " + t.of + " " + coverage.assetsFound + "."}</p>
          {coverage.unverified > 0 && <p className="text-xs text-[#B5B1A7]">{t.uncertain} · {coverage.unverified}</p>}
          {limited && <div className="flex flex-wrap items-center gap-x-3 text-xs text-[#B5B1A7]">
            <p>{t.limited} {t.deepHint}</p>
            <button type="button" onClick={onDeepAudit} className="min-h-10 font-semibold text-[#FFB45B] underline underline-offset-2">{t.deep}</button>
          </div>}
          {browser?.renderedChecks && <p className="text-xs text-[#B5B1A7]">{t.observed}</p>}
        </div>
      </header>

      <PublicBrowserPreview check={check} lang={lang} issues={js} />
      <LinksAndFiles findings={confirmed} issues={files} lang={lang} />
      <SecurityFindings checks={report.securityChecks} lang={lang} />
      <details className="border-b border-white/15 py-3">
        <summary className="cursor-pointer font-semibold">{t.speed}</summary>
        <dl className="mt-2 space-y-2 text-sm text-[#D8D3C9]">
          <div><dt className="inline">{t.server} · </dt><dd className="inline">{duration(report.durationMs)}</dd></div>
          {browser?.renderedChecks?.domReadyMs != null && <div><dt className="inline">{t.dom} · </dt><dd className="inline">{duration(browser.renderedChecks.domReadyMs)}</dd></div>}
          {browser?.renderedChecks?.loadMs != null && <div><dt className="inline">{t.load} · </dt><dd className="inline">{duration(browser.renderedChecks.loadMs)}</dd></div>}
        </dl>
      </details>
      {report.redirects.length > 0 && <details open={tips > 0} className="border-b border-white/15 py-3 text-sm">
        <summary className="cursor-pointer font-semibold">{t.redirects} · {report.redirects.length}</summary>
        <ol className="mt-2 space-y-2">{report.redirects.map((step) =>
          <li key={step.from + step.to} className="break-all text-[#D8D3C9]">HTTP {step.status} · {step.from} → {step.to}</li>)}</ol>
      </details>}
      {!check.pending && suggestions.length > 0 && <details className="py-3" data-testid="report-hypotheses">
        <summary className="cursor-pointer font-semibold">{t.advice} · {suggestions.length}</summary>
        <span className="mt-2 inline-block rounded-full bg-white/10 px-2 py-1 text-xs text-[#D8D3C9]">{t.hypothesis}</span>
        <FindingRows findings={suggestions} lang={lang} />
      </details>}
      {!check.pending && <>
        <ReportComparison runId={runId} report={report} browser={browser} lang={lang} />
        <ReportExportActions report={report} browser={browser} lang={lang} />
      </>}
    </article>
  );
}
