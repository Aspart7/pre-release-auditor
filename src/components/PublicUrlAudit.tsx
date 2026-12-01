"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  Globe,
  LoaderCircle,
  Monitor,
  Play,
  Shield,
  Terminal,
} from "lucide-react";
import { BrowserSiteAudit } from "@/components/BrowserSiteAudit";
import { FirstScreenPinViewer } from "@/components/FirstScreenPinViewer";
import { PublicBrowserPreview } from "@/components/PublicBrowserPreview";
import { PublicUrlFindings } from "@/components/PublicUrlFindings";
import type { PublicBrowserResponse } from "@/lib/audit/browser-types";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicAuditErrorCode, PublicAuditResponse, PublicPageReport } from "@/lib/audit/public-page-types";
import { buildSecurityFixSnippets, computeSecurityGrade } from "@/lib/audit/security-score";
import type { StandVersion } from "@/lib/public-contract";

type UnifiedTab = "ux" | "security" | "runtime";

const copy = {
  ru: {
    badge: "Живой аудит в Chromium · OWASP AppSec · UX 1280×800",
    heading: "Проверьте любой сайт перед релизом",
    intro:
      "Вставьте URL — сервис откроет страницу в headless Chromium, соберёт ошибки JS/ссылок, выставит оценку безопасности (Grade A+..F) с готовым конфигом и расставит UX-пины на реальном снимке 1280×800.",
    label: "Адрес публичной страницы",
    submit: "Запустить проверку",
    preparing: "Загружаем…",
    checking: "Сканируем…",
    hint: "Быстрые сценарии:",
    presetPortfolio: "Проверить temirlan-about.vercel.app",
    presetExample: "example.com",
    presetKaspian: "Кейс Kaspian Flow (0 → 1)",
    result: "Единый отчёт проверки",
    requested: "Введённый адрес",
    final: "Конечный адрес",
    response: "Ответ сервера",
    responseOk: "Страница ответила",
    responseIssue: "Проверьте статус ответа",
    connection: "Соединение",
    insecure: "HTTP без шифрования",
    redirects: "Перенаправления",
    noRedirects: "Без перенаправлений",
    type: "Тип ответа",
    unknown: "Не указан",
    timing: "Время проверки",
    milliseconds: "мс",
    tabUx: "Первый экран 1280×800",
    tabSec: "Безопасность (OWASP)",
    tabRun: "Браузер и ссылки",
    kpiRuntime: "Браузер и ссылки",
    kpiSecurity: "Безопасность OWASP",
    kpiUx: "Первый экран 1280×800",
    kpiWaiting: "Снимок Chromium…",
    copyMd: "Скопировать Markdown",
    copiedMd: "Скопировано",
    downloadJson: "Скачать JSON",
    snippetTitle: "Готовый фикс недостающих заголовков",
    snippetCopy: "Копировать код",
    ownerToggle: "Глубокая проверка нескольких страниц (для владельца домена)",
    uxUnavailable: "Живой снимок недоступен для ответа с параметрами или статусом не 2xx, либо браузер занят.",
    errors: {
      invalid_url: "Введите корректный адрес, например example.com.",
      restricted_url: "Доступны публичные адреса HTTP и HTTPS на стандартных портах.",
      dns_error: "Не удалось найти адрес сайта. Проверьте домен и попробуйте снова.",
      timeout: "Сайт не ответил за отведённое время. Попробуйте повторить проверку.",
      connection_error:
        "Не удалось получить ответ. Сайт мог отклонить запрос или его сертификат недоступен для проверки.",
      redirect_error: "Страница зацикливает запрос или отдаёт слишком много перенаправлений.",
      busy: "Слишком много проверок. Повторите через минуту.",
    },
  },
  en: {
    badge: "Live Chromium · OWASP AppSec · First-Screen UX 1280×800",
    heading: "Audit any live site before release",
    intro:
      "Paste any public URL to open it in headless Chromium, catch JS/asset errors, compute an OWASP security grade (A+..F) with copy-ready fixes, and place UX pins on a real 1280×800 screenshot.",
    label: "Public page URL",
    submit: "Run Audit",
    preparing: "Loading…",
    checking: "Scanning…",
    hint: "Quick presets:",
    presetPortfolio: "Audit temirlan-about.vercel.app",
    presetExample: "example.com",
    presetKaspian: "Kaspian Flow Case (0 → 1)",
    result: "Unified Pre-Release Report",
    requested: "Entered address",
    final: "Final address",
    response: "Server response",
    responseOk: "Healthy response",
    responseIssue: "Review status",
    connection: "Transport",
    insecure: "Unencrypted HTTP",
    redirects: "Redirects",
    noRedirects: "Direct (0 redirects)",
    type: "Content-Type",
    unknown: "Not specified",
    timing: "HTTP latency",
    milliseconds: "ms",
    tabUx: "First Screen 1280×800",
    tabSec: "Security (OWASP)",
    tabRun: "Browser & Links",
    kpiRuntime: "Runtime & Links",
    kpiSecurity: "Security Posture",
    kpiUx: "First Screen 1280×800",
    kpiWaiting: "Capturing Chromium…",
    copyMd: "Copy Markdown",
    copiedMd: "Copied",
    downloadJson: "Download JSON",
    snippetTitle: "Copy-ready header hardening snippet",
    snippetCopy: "Copy snippet",
    ownerToggle: "Multi-page owner verification audit (domain verification)",
    uxUnavailable: "Live 1280×800 capture runs only for clean HTTP 2xx pages without query strings.",
    errors: {
      invalid_url: "Enter a valid address, such as example.com.",
      restricted_url: "Only public HTTP and HTTPS URLs on standard ports are permitted.",
      dns_error: "The domain could not be resolved. Check the address and try again.",
      timeout: "The site took too long to respond. Try checking again.",
      connection_error:
        "The request did not receive a response. The site may block requests or have a certificate issue.",
      redirect_error: "The page loops or returns too many redirects.",
      busy: "Too many checks. Try again in a minute.",
    },
  },
} satisfies Record<
  AuditorLang,
  {
    [key: string]: unknown;
    errors: Record<PublicAuditErrorCode, string>;
  }
>;

export function PublicUrlAudit({
  lang,
  initialUrl = "",
  onOpenDemo,
}: {
  lang: AuditorLang;
  initialUrl?: string;
  onOpenDemo?: (version?: StandVersion) => void;
}) {
  const t = copy[lang];
  const en = lang === "en";
  const [url, setUrl] = useState(initialUrl);
  const [report, setReport] = useState<PublicPageReport | null>(null);
  const [browserResp, setBrowserResp] = useState<PublicBrowserResponse | null>(null);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [error, setError] = useState<PublicAuditErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<UnifiedTab>("ux");
  const [snippetKind, setSnippetKind] = useState<"next" | "nginx">("next");
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const inFlight = useRef(false);
  const autoRanRef = useRef(false);
  const browserAbortRef = useRef<AbortController | null>(null);
  const reportHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => setReady(true), []);

  useEffect(() => {
    return () => {
      browserAbortRef.current?.abort();
    };
  }, []);

  const runBrowserPreview = useCallback(async (targetUrl: string) => {
    browserAbortRef.current?.abort();
    const ctrl = new AbortController();
    browserAbortRef.current = ctrl;
    setBrowserLoading(true);
    setBrowserResp(null);
    try {
      const result = await fetch("/api/audit/browser-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl }),
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(34_000)]),
      });
      const data = (await result.json()) as PublicBrowserResponse;
      if (!ctrl.signal.aborted) {
        setBrowserResp(data);
      }
    } catch {
      if (!ctrl.signal.aborted) {
        setBrowserResp({ ok: false, error: "browser_unavailable" });
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setBrowserLoading(false);
      }
    }
  }, []);

  const executeAudit = useCallback(
    async (rawTarget: string) => {
      const target = rawTarget.trim();
      if (inFlight.current) return;
      if (!target) {
        setReport(null);
        setBrowserResp(null);
        setError("invalid_url");
        return;
      }

      inFlight.current = true;
      browserAbortRef.current?.abort();
      setPending(true);
      setError(null);
      setReport(null);
      setBrowserResp(null);
      setActiveTab("ux");

      try {
        const response = await fetch("/api/audit/url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: target }),
          signal: AbortSignal.timeout(17_000),
        });
        const data = (await response.json()) as PublicAuditResponse;
        if (
          data.ok &&
          Array.isArray(data.report.findings) &&
          Array.isArray(data.report.securityChecks) &&
          data.report.coverage
        ) {
          setReport(data.report);
          if (
            data.report.status >= 200 &&
            data.report.status < 300 &&
            !data.report.urlParametersStripped
          ) {
            void runBrowserPreview(data.report.finalUrl);
          }
        } else if (data.ok) {
          setError("connection_error");
        } else {
          setError(Object.hasOwn(t.errors, data.error) ? data.error : "connection_error");
        }
      } catch (cause) {
        setError(cause instanceof Error && cause.name === "TimeoutError" ? "timeout" : "connection_error");
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [runBrowserPreview, t.errors]
  );

  // Auto-run once if launched with ?url=... deep-link
  useEffect(() => {
    if (ready && initialUrl.trim() && !autoRanRef.current) {
      autoRanRef.current = true;
      void executeAudit(initialUrl);
    }
  }, [ready, initialUrl, executeAudit]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeAudit(url);
  }

  function handlePreset(targetUrl: string) {
    setUrl(targetUrl);
    void executeAudit(targetUrl);
  }

  const secSummary = report ? computeSecurityGrade(report.securityChecks) : null;
  const snippets = report ? buildSecurityFixSnippets(report.securityChecks) : null;
  const liveBrowserPage = browserResp?.ok ? browserResp.page : null;
  const firstScreen = liveBrowserPage?.firstScreen ?? null;

  const runtimeIssuesTotal =
    (report?.findings.length ?? 0) + (liveBrowserPage?.issues.length ?? 0);

  const handleCopyMarkdown = async () => {
    if (!report || !secSummary) return;
    const lines = [
      `# Pre-Release Audit: ${report.finalUrl}`,
      `- HTTP Status: ${report.status} (${report.durationMs}ms)`,
      `- Security Grade: ${secSummary.grade} (${secSummary.score}/100, review=${secSummary.review})`,
      firstScreen ? `- First-Screen UX 1280x800: ${firstScreen.score}/100 (${firstScreen.pins.length} pins)` : "",
      liveBrowserPage ? `- Browser Runtime Issues: ${liveBrowserPage.issues.length}` : "",
      `- Static Link/Asset Findings: ${report.findings.length}`,
    ].filter(Boolean);
    await navigator.clipboard?.writeText(lines.join("\n")).catch(() => undefined);
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  const handleDownloadJson = () => {
    if (!report || !secSummary) return;
    const payload = {
      report,
      securityGrade: secSummary,
      browser: liveBrowserPage
        ? {
            ...liveBrowserPage,
            firstScreen: liveBrowserPage.firstScreen
              ? { ...liveBrowserPage.firstScreen, screenshotDataUrl: "<omitted_jpeg_base64>" }
              : undefined,
          }
        : null,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "pre-release-audit-report.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleCopySnippet = async () => {
    if (!snippets) return;
    const text = snippetKind === "next" ? snippets.nextConfig : snippets.nginx;
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  return (
    <section className="rounded-3xl border border-[#F4F0E8]/14 bg-[#151D30] p-5 shadow-2xl sm:p-9">
      <div className="max-w-4xl space-y-4">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-3 py-1 font-mono text-[11px] font-semibold text-[#FFB45B]">
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t.badge}</span>
        </span>

        <h1 className="font-display text-3xl font-bold tracking-tight text-[#F4F0E8] sm:text-5xl">
          {t.heading}
        </h1>
        <p className="max-w-3xl text-base leading-relaxed text-[#E3DFD6] sm:text-lg">
          {t.intro}
        </p>

        <form onSubmit={handleSubmit} aria-busy={!ready || pending} className="space-y-3 pt-1">
          <label htmlFor="public-page-url" className="block text-sm font-semibold text-[#F4F0E8]">
            {t.label}
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="public-page-url"
              name="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              maxLength={2048}
              disabled={!ready}
              aria-describedby="public-page-hint"
              aria-invalid={error === "invalid_url" || error === "restricted_url" ? true : undefined}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-[#F4F0E8]/25 bg-[#0D1321] px-4 text-base text-[#F4F0E8] outline-none placeholder:text-[#B5B1A7]/75 focus:border-[#FFB45B]"
            />
            <button
              type="submit"
              disabled={!ready || pending}
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#FFB45B] px-6 text-sm font-bold text-[#101625] shadow-lg transition hover:bg-[#ffc37a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B] disabled:cursor-wait disabled:opacity-70"
            >
              {!ready || pending ? (
                <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{!ready ? t.preparing : pending ? t.checking : t.submit}</span>
            </button>
          </div>

          <div id="public-page-hint" className="flex flex-wrap items-center gap-2 text-xs text-[#B5B1A7]">
            <span>{t.hint}</span>
            <button
              type="button"
              onClick={() => handlePreset("https://temirlan-about.vercel.app")}
              className="rounded-lg border border-[#FFB45B]/45 bg-[#0D1321] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#FFB45B] transition hover:border-[#FFB45B] hover:bg-[#192338]"
            >
              {t.presetPortfolio}
            </button>
            <button
              type="button"
              onClick={() => handlePreset("https://example.com")}
              className="rounded-lg border border-[#F4F0E8]/20 bg-[#0D1321] px-2.5 py-1 font-mono text-[11px] text-[#D8D3C9] transition hover:border-[#F4F0E8]/45"
            >
              {t.presetExample}
            </button>
            {onOpenDemo && (
              <button
                type="button"
                onClick={() => onOpenDemo("original")}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 transition hover:border-emerald-400"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>{t.presetKaspian}</span>
              </button>
            )}
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">
              {t.errors[error]}
            </p>
          )}
        </form>
      </div>

      {/* UNIFIED 3-KPI EXECUTIVE REPORT */}
      {report && secSummary && (
        <div className="mt-8 space-y-6 border-t border-[#F4F0E8]/14 pt-7" data-testid="public-url-report">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <h2 ref={reportHeading} tabIndex={-1} className="font-display text-2xl font-bold text-[#F4F0E8]">
                {t.result}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#B5B1A7]">
                <span className="truncate">{report.finalUrl}</span>
                <span>·</span>
                <time dateTime={report.checkedAt}>
                  {new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(
                    new Date(report.checkedAt)
                  )}
                </time>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#F4F0E8]/20 bg-[#0D1321] px-3 py-2 font-mono text-xs font-semibold text-[#F4F0E8] transition hover:border-[#FFB45B]"
              >
                {copiedMd ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5 text-[#FFB45B]" />}
                <span>{copiedMd ? t.copiedMd : t.copyMd}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadJson}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#F4F0E8]/20 bg-[#0D1321] px-3 py-2 font-mono text-xs font-semibold text-[#F4F0E8] transition hover:border-[#FFB45B]"
              >
                <Download className="h-3.5 w-3.5 text-[#FFB45B]" />
                <span>{t.downloadJson}</span>
              </button>
            </div>
          </div>

          {/* 3-KPI Top Summary Grid */}
          <div className="grid gap-3.5 sm:grid-cols-3">
            {/* KPI 1: Browser Runtime & Links */}
            <button
              type="button"
              onClick={() => setActiveTab("runtime")}
              className={`rounded-2xl border p-4 text-left transition ${
                activeTab === "runtime"
                  ? "border-[#FFB45B]/60 bg-[#0D1321] shadow-md"
                  : "border-[#F4F0E8]/12 bg-[#0D1321]/75 hover:border-[#F4F0E8]/30"
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-[#B5B1A7]">
                <span>{t.kpiRuntime}</span>
                <Terminal className="h-4 w-4 text-[#FFB45B]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span
                  className={`font-display text-2xl font-extrabold ${
                    runtimeIssuesTotal === 0 && report.status < 400 ? "text-emerald-300" : "text-[#FFB45B]"
                  }`}
                >
                  HTTP {report.status}
                </span>
                <span className="font-mono text-xs text-[#B5B1A7]">{report.durationMs} {t.milliseconds}</span>
              </div>
              <p className="mt-1 text-xs text-[#D8D3C9]">
                {browserLoading
                  ? t.kpiWaiting
                  : en
                    ? `Issues confirmed: ${runtimeIssuesTotal}`
                    : `Подтверждено проблем: ${runtimeIssuesTotal}`}
              </p>
            </button>

            {/* KPI 2: Security OWASP Grade */}
            <button
              type="button"
              onClick={() => setActiveTab("security")}
              data-testid="kpi-security-grade"
              className={`rounded-2xl border p-4 text-left transition ${
                activeTab === "security"
                  ? "border-[#FFB45B]/60 bg-[#0D1321] shadow-md"
                  : "border-[#F4F0E8]/12 bg-[#0D1321]/75 hover:border-[#F4F0E8]/30"
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-[#B5B1A7]">
                <span>{t.kpiSecurity}</span>
                <Shield className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span
                  className={`font-display text-2xl font-extrabold ${
                    secSummary.grade === "A+" || secSummary.grade === "A"
                      ? "text-emerald-300"
                      : secSummary.grade === "B"
                        ? "text-[#FFB45B]"
                        : "text-rose-300"
                  }`}
                >
                  Grade {secSummary.grade}
                </span>
                <span className="font-mono text-xs text-[#B5B1A7]">{secSummary.score} / 100</span>
              </div>
              <p className="mt-1 text-xs text-[#D8D3C9]">
                {en
                  ? `${secSummary.passed} passed · ${secSummary.review} to review`
                  : `Норма: ${secSummary.passed} · проверить: ${secSummary.review}`}
              </p>
            </button>

            {/* KPI 3: First-Screen UX 1280x800 */}
            <button
              type="button"
              onClick={() => setActiveTab("ux")}
              data-testid="kpi-first-screen-ux"
              className={`rounded-2xl border p-4 text-left transition ${
                activeTab === "ux"
                  ? "border-[#FFB45B]/60 bg-[#0D1321] shadow-md"
                  : "border-[#F4F0E8]/12 bg-[#0D1321]/75 hover:border-[#F4F0E8]/30"
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-[#B5B1A7]">
                <span>{t.kpiUx}</span>
                <Monitor className="h-4 w-4 text-sky-400" />
              </div>
              {browserLoading ? (
                <div className="mt-2 flex items-center gap-2 text-sm font-semibold text-[#FFB45B]">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  <span>{t.kpiWaiting}</span>
                </div>
              ) : firstScreen ? (
                <>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span
                      className={`font-display text-2xl font-extrabold ${
                        firstScreen.score >= 85 ? "text-emerald-300" : "text-[#FFB45B]"
                      }`}
                    >
                      {firstScreen.score} / 100
                    </span>
                    <span className="font-mono text-xs text-[#B5B1A7]">
                      {firstScreen.pins.length}{" "}
                      {en
                        ? firstScreen.pins.length === 1
                          ? "pin"
                          : "pins"
                        : firstScreen.pins.length % 10 === 1 && firstScreen.pins.length % 100 !== 11
                          ? "пин"
                          : firstScreen.pins.length % 10 >= 2 &&
                              firstScreen.pins.length % 10 <= 4 &&
                              (firstScreen.pins.length % 100 < 10 || firstScreen.pins.length % 100 >= 20)
                            ? "пина"
                            : "пинов"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#D8D3C9]">
                    {en ? "Live 1280×800 DOM capture ready" : "Живой снимок 1280×800 с DOM-пинами"}
                  </p>
                </>
              ) : (
                <>
                  <div className="mt-2 font-display text-xl font-bold text-[#B5B1A7]">—</div>
                  <p className="mt-1 text-xs text-[#8E8B82]">
                    {en ? "Preview skipped or unavailable" : "Снимок пропущен или недоступен"}
                  </p>
                </>
              )}
            </button>
          </div>

          {/* 3 Clean Report Tabs */}
          <div
            role="tablist"
            aria-label={t.result}
            className="flex flex-wrap gap-2 rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-1.5"
          >
            {(
              [
                { id: "ux", label: t.tabUx },
                { id: "security", label: `${t.tabSec} · ${secSummary.grade}` },
                { id: "runtime", label: t.tabRun },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-xl px-4 py-2 font-mono text-xs font-bold transition ${
                  activeTab === tab.id
                    ? "bg-[#FFB45B] text-[#101625] shadow"
                    : "text-[#B5B1A7] hover:text-[#F4F0E8]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 1: First-Screen UX 1280x800 Chromium Capture + Interactive Pins */}
          <div hidden={activeTab !== "ux"} className="space-y-4">
            {browserLoading ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-2xl border border-[#F4F0E8]/14 bg-[#0D1321] p-8 text-center">
                <LoaderCircle className="h-8 w-8 animate-spin text-[#FFB45B]" />
                <p className="font-mono text-sm font-semibold text-[#F4F0E8]">{t.kpiWaiting}</p>
                <p className="max-w-md text-xs text-[#B5B1A7]">
                  {en
                    ? "Rendering 1280×800 page in headless Chromium, mapping CTA/H1 DOM coordinates and collecting runtime telemetry…"
                    : "Открываем страницу в headless Chromium (1280×800), снимаем координаты H1/CTA/форм и собираем ошибки браузера…"}
                </p>
              </div>
            ) : firstScreen ? (
              <FirstScreenPinViewer firstScreen={firstScreen} url={report.finalUrl} lang={lang} />
            ) : (
              <div className="rounded-2xl border border-[#F4F0E8]/14 bg-[#0D1321] p-5 text-sm text-[#B5B1A7]">
                {t.uxUnavailable}
              </div>
            )}
          </div>

          {/* TAB 2: OWASP Security Checks + Auto-Generated Fix Snippet */}
          <div hidden={activeTab !== "security"} className="space-y-4">
            {snippets && (
              <div className="rounded-2xl border border-emerald-500/30 bg-[#0D1321] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-emerald-300">{t.snippetTitle}</span>
                  <div className="flex items-center gap-1.5">
                    {(["next", "nginx"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setSnippetKind(k)}
                        className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold ${
                          snippetKind === k
                            ? "bg-[#FFB45B] text-[#101625]"
                            : "border border-[#F4F0E8]/15 text-[#B5B1A7] hover:text-[#F4F0E8]"
                        }`}
                      >
                        {k === "next" ? "next.config.ts" : "nginx.conf"}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleCopySnippet}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F4F0E8]/20 bg-[#151D30] px-2.5 py-1 font-mono text-[11px] text-[#F4F0E8] hover:border-[#FFB45B]"
                    >
                      {copiedCode ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-[#FFB45B]" />}
                      <span>{copiedCode ? t.copiedMd : t.snippetCopy}</span>
                    </button>
                  </div>
                </div>
                <pre className="mt-3 overflow-x-auto rounded-xl border border-[#F4F0E8]/10 bg-[#070B14] p-3 font-mono text-[11px] leading-relaxed text-[#E3DFD6]">
                  <code>{snippetKind === "next" ? snippets.nextConfig : snippets.nginx}</code>
                </pre>
              </div>
            )}

            <PublicUrlFindings report={report} lang={lang} section="security" />
          </div>

          {/* TAB 3: Chromium Runtime & Links / Metadata */}
          <div hidden={activeTab !== "runtime"} className="space-y-4">
            <PublicBrowserPreview
              key={report.checkedAt}
              url={
                report.status >= 200 && report.status < 300 && !report.urlParametersStripped
                  ? report.finalUrl
                  : null
              }
              lang={lang}
              externalResponse={browserResp}
            />

            <PublicUrlFindings report={report} lang={lang} section="findings" />

            <dl className="grid gap-3 rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-[#B5B1A7]">{t.requested}</dt>
                <dd className="break-all font-mono text-xs">{report.requestedUrl}</dd>
              </div>
              <div>
                <dt className="text-[#B5B1A7]">{t.final}</dt>
                <dd className="break-all font-mono text-xs">{report.finalUrl}</dd>
              </div>
              <div>
                <dt className="text-[#B5B1A7]">{t.response}</dt>
                <dd className={report.status >= 200 && report.status < 300 ? "font-semibold text-emerald-300" : "font-semibold text-amber-300"}>
                  HTTP {report.status} · {report.status >= 200 && report.status < 300 ? t.responseOk : t.responseIssue}
                </dd>
              </div>
              <div>
                <dt className="text-[#B5B1A7]">{t.connection}</dt>
                <dd>{report.https ? "HTTPS" : t.insecure}</dd>
              </div>
              <div>
                <dt className="text-[#B5B1A7]">{t.type}</dt>
                <dd className="break-all font-mono text-xs">{report.contentType ?? t.unknown}</dd>
              </div>
              <div>
                <dt className="text-[#B5B1A7]">{t.timing}</dt>
                <dd>{report.durationMs} {t.milliseconds}</dd>
              </div>
            </dl>

            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[#F4F0E8]">{t.redirects}</h3>
              {report.redirects.length ? (
                <ol className="space-y-1.5">
                  {report.redirects.map((redirect, index) => (
                    <li key={index} className="break-all rounded-lg bg-[#0D1321] p-3 font-mono text-xs text-[#D8D3C9]">
                      HTTP {redirect.status} · {redirect.from} → {redirect.to}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-[#B5B1A7]">{t.noRedirects}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Owner Multi-Page Verification Audit cleanly tucked into collapsible section */}
      <details className="mt-6 rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321]/70 px-4 py-3">
        <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-[#B5B1A7] hover:text-[#F4F0E8]">
          <span>{t.ownerToggle}</span>
          <ChevronDown className="h-4 w-4" />
        </summary>
        <div className="mt-4">
          <BrowserSiteAudit lang={lang} initialUrl={url} />
        </div>
      </details>
    </section>
  );
}
