"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  Database,
  ExternalLink,
  HelpCircle,
  Lock,
  MousePointerClick,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import type { StandVersion } from "@/lib/public-contract";
import {
  AUDITOR_STATUS_LABELS,
  DATA_SOURCE_LABELS,
  formatLiveSyncError,
  localizeCheckForDisplay,
  type AuditorLang,
} from "@/lib/audit/i18n";
import { validateLiveApiResponse } from "@/lib/audit/schema";
import {
  summarizeChecks,
  type AuditCategory,
  type AuditCheckItem,
  type AuditDataSource,
  type AuditReasonParams,
  type AuditRunReport,
  type AuditStatus,
  type LiveSyncErrorCode,
} from "@/lib/audit/types";

interface AuditorAppProps {
  originalReport: AuditRunReport;
  fixedReport: AuditRunReport;
  initialDemoOpen: boolean;
  initialTab: AuditCategory;
  initialVersion: StandVersion;
  initialLang: AuditorLang;
  reportValidationError: string | null;
}

interface LiveSyncState {
  status: "idle" | "loading" | "live" | "error";
  errorCode?: LiveSyncErrorCode;
  errorParams?: AuditReasonParams;
  checkedAt?: string;
  checks: AuditCheckItem[] | null;
}

function StatusBadge({ status, lang }: { status: AuditStatus; lang: AuditorLang }) {
  const styles: Record<AuditStatus, string> = {
    passed: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    confirmed_issue: "border-[#FFB45B]/50 bg-[#FFB45B]/15 text-[#FFB45B]",
    needs_review: "border-sky-400/40 bg-sky-400/15 text-sky-300",
    inconclusive: "border-rose-400/40 bg-rose-400/15 text-rose-300",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${styles[status]}`}
    >
      {status === "passed" && <CheckCircle2 className="h-3.5 w-3.5" />}
      {status === "confirmed_issue" && <AlertTriangle className="h-3.5 w-3.5" />}
      {status === "needs_review" && <HelpCircle className="h-3.5 w-3.5" />}
      {status === "inconclusive" && <ShieldAlert className="h-3.5 w-3.5" />}
      <span>{AUDITOR_STATUS_LABELS[lang][status]}</span>
    </span>
  );
}

function formatUtcShort(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function SourceAndTimeMeta({
  item,
  lang,
  fallbackGeneratedAt,
}: {
  item: AuditCheckItem;
  lang: AuditorLang;
  fallbackGeneratedAt: string;
}) {
  const src: AuditDataSource = item.dataSource ?? (item.category === "logic" ? "recorded_playwright" : "live_stand_request");
  const when = item.checkedAt ?? fallbackGeneratedAt;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#8E8B82]">
      <span className="inline-flex items-center gap-1 text-[#B5B1A7]">
        <Database className="h-3 w-3 text-[#FFB45B]" />
        <span>{DATA_SOURCE_LABELS[lang][src]}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <Clock className="h-3 w-3" />
        <span>{formatUtcShort(when)}</span>
      </span>
    </div>
  );
}

export function AuditorApp({
  originalReport,
  fixedReport,
  initialDemoOpen,
  initialTab,
  initialVersion,
  initialLang,
  reportValidationError,
}: AuditorAppProps) {
  const [lang, setLang] = useState<AuditorLang>(initialLang);
  const [reportStarted, setReportStarted] = useState(initialDemoOpen);
  const [version, setVersion] = useState<StandVersion>(initialVersion);
  const [activeTab, setActiveTab] = useState<AuditCategory>(initialTab);
  const [pinExpanded, setPinExpanded] = useState(true);
  const [liveState, setLiveState] = useState<Record<StandVersion, LiveSyncState>>({
    original: { status: "idle", checks: null },
    fixed: { status: "idle", checks: null },
  });
  const [selectedSecurityId, setSelectedSecurityId] = useState<string>("sec-api-contract");
  const [selectedParamId, setSelectedParamId] = useState<string>("param-cookie-flags");

  const isEn = lang === "en";
  const syncUrl = useCallback(
    (next: { lang: AuditorLang; demo: boolean; tab: AuditCategory; version: StandVersion }) => {
      if (typeof window === "undefined") return;
      const u = new URL(window.location.href);
      u.searchParams.set("lang", next.lang);
      if (next.demo) {
        u.searchParams.set("demo", "1");
      } else {
        u.searchParams.delete("demo");
      }
      u.searchParams.set("tab", next.tab);
      u.searchParams.set("version", next.version);
      window.history.pushState(next, "", u.toString());
    },
    []
  );

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onPop = () => {
      const sp = new URLSearchParams(window.location.search);
      setLang(sp.get("lang") === "en" ? "en" : "ru");
      setReportStarted(sp.get("demo") === "1");
      const rawTab = sp.get("tab");
      setActiveTab(rawTab === "security" || rawTab === "params" ? rawTab : "logic");
      setVersion(sp.get("version") === "fixed" ? "fixed" : "original");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const currentLive = liveState[version];
  const baseReport = version === "fixed" ? fixedReport : originalReport;

  // When live fails, mark non-logic fallback items explicitly as recorded_playwright
  const rawActiveChecks =
    currentLive.status === "live" && currentLive.checks
      ? [...baseReport.checks.filter((c) => c.category === "logic"), ...currentLive.checks]
      : baseReport.checks.map((c): AuditCheckItem =>
          c.category === "logic"
            ? c
            : currentLive.status === "error"
              ? {
                  ...c,
                  dataSource:
                    c.dataSource === "fixture_lockfile"
                      ? "fixture_lockfile"
                      : "recorded_playwright",
                }
              : c
        );

  const activeChecks = rawActiveChecks.map((item) => localizeCheckForDisplay(item, lang));
  const summary = summarizeChecks(activeChecks);

  const logicCheck = activeChecks.find((c) => c.category === "logic") ?? activeChecks[0];
  const securityChecks = activeChecks.filter((c) => c.category === "security");
  const paramChecks = activeChecks.filter((c) => c.category === "params");

  const selectedSecurity =
    securityChecks.find((c) => c.id === selectedSecurityId) ?? securityChecks[0];
  const selectedParam = paramChecks.find((c) => c.id === selectedParamId) ?? paramChecks[0];

  const syncLiveChecks = useCallback(async (targetVersion: StandVersion) => {
    setLiveState((prev) => ({
      ...prev,
      [targetVersion]: {
        ...prev[targetVersion],
        status: "loading",
        errorCode: undefined,
        errorParams: undefined,
      },
    }));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(`/api/audit/live?version=${targetVersion}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) {
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: {
            status: "error",
            errorCode: "live_endpoint_http_error",
            errorParams: { status: res.status, route: "/api/audit/live" },
            checks: null,
          },
        }));
        return;
      }
      const rawJson: unknown = await res.json();
      const validated = validateLiveApiResponse(rawJson);
      if (!validated.ok) {
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: {
            status: "error",
            errorCode: "live_endpoint_schema_invalid",
            errorParams: { error: validated.error },
            checks: null,
          },
        }));
        return;
      }
      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: {
          status: "live",
          checkedAt: validated.checkedAt,
          checks: validated.checks,
        },
      }));
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: {
          status: "error",
          errorCode: isTimeout ? "live_endpoint_timeout" : "live_endpoint_network_error",
          errorParams: isTimeout
            ? { timeoutMs: 7000, route: "/api/audit/live" }
            : {
                route: "/api/audit/live",
                error: err instanceof Error ? err.message : String(err),
              },
          checks: null,
        },
      }));
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (reportStarted && currentLive.status === "idle") {
      void syncLiveChecks(version);
    }
  }, [reportStarted, version, currentLive.status, syncLiveChecks]);

  const handleStartAction1 = () => {
    setReportStarted(true);
    setVersion("original");
    setActiveTab("logic");
    syncUrl({ lang, demo: true, tab: "logic", version: "original" });
    void syncLiveChecks("original");
  };

  const handleToggleVersion = () => {
    const next: StandVersion = version === "original" ? "fixed" : "original";
    setVersion(next);
    setPinExpanded(true);
    syncUrl({ lang, demo: reportStarted, tab: activeTab, version: next });
  };

  const handleSelectTab = (nextTab: AuditCategory) => {
    setActiveTab(nextTab);
    syncUrl({ lang, demo: reportStarted, tab: nextTab, version });
  };

  const handleSwitchLang = (nextLang: AuditorLang) => {
    setLang(nextLang);
    syncUrl({ lang: nextLang, demo: reportStarted, tab: activeTab, version });
  };

  const isFixed = version === "fixed";
  const pinBox = logicCheck?.evidence.pinBoxPct ?? {
    leftPct: 53.2,
    topPct: 22.75,
    widthPct: 32.97,
    heightPct: 6,
  };

  const tabCounts: Record<AuditCategory, number> = {
    logic: activeChecks.filter((c) => c.category === "logic").length,
    security: securityChecks.length,
    params: paramChecks.length,
  };

  return (
    <div className="bg-coord-grid min-h-screen">
      {/* Compact Header with Explicit RU / EN Language Switcher */}
      <header className="sticky top-0 z-30 border-b border-[#F4F0E8]/10 bg-[#0D1321]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#FFB45B]/50 bg-[#151D30] font-mono text-xs font-bold text-[#FFB45B]">
              PR
            </span>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-[#F4F0E8]">
                {isEn ? "Pre-Release Site Auditor" : "Проверка сайта перед релизом"}
              </p>
              <p className="truncate font-mono text-[10px] text-[#8E8B82]">
                {isEn
                  ? "Controlled Test Stand Kaspian Flow · /stand/original & /stand/fixed"
                  : "Тестовый стенд Kaspian Flow · /stand/original & /stand/fixed"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <div
              role="group"
              aria-label={isEn ? "Switch language" : "Переключить язык"}
              className="flex items-center rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] p-0.5 font-mono text-[11px] font-bold"
            >
              {(["ru", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleSwitchLang(code)}
                  aria-pressed={lang === code}
                  className={`min-h-[30px] rounded-lg px-2 uppercase ${
                    lang === code ? "bg-[#FFB45B] text-[#101625]" : "text-[#B5B1A7] hover:text-[#F4F0E8]"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            <a
              href={`/stand/${version}`}
              target="_blank"
              rel="noopener noreferrer"
              className="auditor-ui-transition hidden items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] px-3 py-1.5 font-mono text-[#E3DFD6] hover:border-[#FFB45B]/50 sm:inline-flex"
            >
              <span>{isEn ? `Test stand (${version})` : `Тестовый стенд (${version})`}</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#FFB45B]" />
            </a>
            <a
              href="https://github.com/Aspart7/pre-release-auditor"
              target="_blank"
              rel="noopener noreferrer"
              className="auditor-ui-transition inline-flex items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] px-3 py-1.5 font-mono text-[#E3DFD6] hover:border-[#FFB45B]/50"
            >
              <span>GitHub</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#FFB45B]" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-8 sm:py-10">
        {reportValidationError && (
          <div
            data-testid="report-schema-error-banner"
            role="alert"
            className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-xs text-rose-200"
          >
            <strong>
              {isEn ? "Stored report validation failed: " : "Ошибка схемы сохранённого отчёта: "}
            </strong>
            <span>{reportValidationError}</span>
          </div>
        )}

        {!reportStarted ? (
          /* Initial Focused View: 1 Clear Sentence + 2-Step Guided Action */
          <section className="rounded-3xl border border-[#F4F0E8]/14 bg-[#151D30] p-6 shadow-2xl sm:p-10">
            <div className="max-w-3xl space-y-5">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-3 py-1 font-mono text-[11px] font-semibold text-[#FFB45B]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {isEn
                    ? "Controlled Kaspian Flow Test Stand · 3 pre-release checks"
                    : "Контролируемый тестовый стенд Kaspian Flow · 3 вида проверок"}
                </span>
              </span>

              <h1 className="font-display text-3xl font-bold tracking-tight text-[#F4F0E8] sm:text-5xl">
                {isEn ? "Pre-Release Site Auditor" : "Проверка сайта перед релизом"}
              </h1>

              <p className="text-base leading-relaxed text-[#E3DFD6] sm:text-lg">
                {isEn
                  ? "Shows on a controlled Kaspian Flow test stand whether a submitted lead was actually saved, whether the public profile API matches its contract, and whether HTTP security headers are configured."
                  : "Показывает на контролируемом тестовом стенде Kaspian Flow, сохранилась ли заявка после отправки формы, совпадает ли API с ожидаемым контрактом и выставлены ли указанные HTTP-настройки."}
              </p>

              <div className="grid gap-3 pt-1 sm:grid-cols-3">
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Code2 className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "1. Vulnerabilities" : "1. Уязвимости"}
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Checks /api/stand/[version]/profile against PUBLIC_PROFILE_CONTRACT plus test lockfile GHSA feed."
                      : "Сверка JSON-ответа API с белым списком контракта и тестового lockfile-фида с GHSA."}
                  </p>
                </div>
                <div className="rounded-2xl border border-[#FFB45B]/35 bg-[#0D1321] p-4">
                  <MousePointerClick className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "2. Form Logic" : "2. Логика сайта"}
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Playwright submits the stand form, sees green UI confirmation, and reads isolated storage (0 vs 1)."
                      : "Запись Playwright-прогона: форма показывает успех, а изолированное хранилище проверяет 0 vs 1 запись."}
                  </p>
                </div>
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Lock className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "3. HTTP Parameters" : "3. Параметры сайта"}
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Live HTTP check on the stand routes for stand_session cookie flags, CSP directives, and nosniff."
                      : "Живой запрос к стенду: атрибуты stand_session (с маскировкой значений), директивы CSP и nosniff."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleStartAction1}
                  data-testid="start-demo-audit-btn"
                  className="auditor-ui-transition inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#FFB45B] px-6 py-3 text-sm font-bold text-[#101625] shadow-lg hover:bg-[#ffc37a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>
                    {isEn
                      ? "Step 1: Inspect UI confirmation with 0 saved leads"
                      : "1. Показать сбой: UI подтвердил при 0 записях"}
                  </span>
                </button>
              </div>
            </div>
          </section>
        ) : (
          /* Interactive Report View */
          <div className="space-y-6">
            {/* Top Report Bar: Clear Data-Source Disclosure + Action #2 Switcher + 4 Statuses */}
            <section className="rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#FFB45B]">
                      {isEn ? "Logic: Recorded Playwright run" : "Логика: Запись тестового прогона"}
                    </span>
                    {currentLive.status === "live" && (
                      <span
                        data-testid="live-audit-status-badge"
                        className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-300"
                      >
                        {isEn
                          ? "API & HTTP verified live on test stand"
                          : "API и параметры проверены live сейчас"}
                      </span>
                    )}
                    {currentLive.status === "loading" && (
                      <span className="rounded-full border border-sky-400/35 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-sky-300">
                        {isEn ? "Checking live stand..." : "Выполняется живой запрос к стенду..."}
                      </span>
                    )}
                    {currentLive.status === "error" && (
                      <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-300">
                        {isEn ? "Live check failed · Showing recorded data" : "Живой запрос не удался · Показана запись"}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#8E8B82]">
                      {isEn ? "Test stand:" : "Тестовый стенд:"}{" "}
                      <strong className="text-[#F4F0E8]">Kaspian Flow ({version})</strong>
                    </span>
                  </div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F0E8] sm:text-3xl">
                    {isEn
                      ? isFixed
                        ? "Fixed stand version (after fixes)"
                        : "Original stand version (before fixes)"
                      : baseReport.runLabel}
                  </h1>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleVersion}
                    data-testid="toggle-stand-version-btn"
                    className={`auditor-ui-transition inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B] ${
                      !isFixed
                        ? "bg-[#FFB45B] text-[#101625] hover:bg-[#ffc37a]"
                        : "border border-[#F4F0E8]/25 bg-[#0D1321] text-[#F4F0E8] hover:border-[#FFB45B]/50"
                    }`}
                  >
                    {isFixed ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5 text-[#FFB45B]" />
                        <span>
                          {isEn
                            ? "Back to original (0 saved)"
                            : "Вернуться к исходной (0 записей)"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {isEn
                            ? "Step 2: Switch to fixed (1 saved)"
                            : "2. Переключить на исправленную (1 запись)"}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setReportStarted(false);
                      syncUrl({ lang, demo: false, tab: activeTab, version });
                    }}
                    className="auditor-ui-transition inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#0D1321] px-3 py-2 text-xs text-[#B5B1A7] hover:text-[#F4F0E8]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{isEn ? "Overview" : "Обзор"}</span>
                  </button>
                </div>
              </div>

              {currentLive.status === "error" && (
                <div
                  data-testid="live-audit-error-banner"
                  role="alert"
                  className="mt-3 flex flex-col justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 sm:flex-row sm:items-center"
                >
                  <div>
                    <strong className="font-semibold text-rose-100">
                      {isEn ? "Live stand check failed: " : "Живой запрос аудитора не удался: "}
                    </strong>
                    <span>
                      {currentLive.errorCode
                        ? formatLiveSyncError(
                            currentLive.errorCode,
                            currentLive.errorParams ?? {},
                            lang
                          )
                        : ""}
                    </span>{" "}
                    <span className="text-rose-200/85">
                      {isEn
                        ? "Fallback values below are explicitly marked as recorded data."
                        : "Ниже показаны записанные данные с пометкой «Запись Playwright-прогона»."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void syncLiveChecks(version)}
                    className="shrink-0 rounded-lg border border-rose-300/40 bg-[#0D1321] px-3 py-1 font-mono text-[11px] font-semibold text-rose-200 hover:border-rose-200"
                  >
                    {isEn ? "Retry live" : "Повторить live"}
                  </button>
                </div>
              )}

              {/* Explicit 4-Status Metrics Bar */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[#F4F0E8]/10 pt-4 sm:grid-cols-4">
                <div className="rounded-xl border border-emerald-500/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-emerald-300">
                    {AUDITOR_STATUS_LABELS[lang].passed}
                  </p>
                  <p
                    data-testid="count-passed"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-emerald-400"
                  >
                    {summary.passed} / {summary.total}
                  </p>
                </div>
                <div className="rounded-xl border border-[#FFB45B]/30 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                    {AUDITOR_STATUS_LABELS[lang].confirmed_issue}
                  </p>
                  <p
                    data-testid="count-confirmed"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-[#FFB45B]"
                  >
                    {summary.confirmed_issue}
                  </p>
                </div>
                <div className="rounded-xl border border-sky-400/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-sky-300">
                    {AUDITOR_STATUS_LABELS[lang].needs_review}
                  </p>
                  <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-sky-300">
                    {summary.needs_review}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-400/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-rose-300">
                    {AUDITOR_STATUS_LABELS[lang].inconclusive}
                  </p>
                  <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-rose-300">
                    {summary.inconclusive}
                  </p>
                </div>
              </div>
            </section>

            {/* Three Report Tabs */}
            <div
              role="tablist"
              aria-label={isEn ? "Pre-release audit sections" : "Разделы аудита перед релизом"}
              className="flex flex-wrap gap-2 rounded-2xl border border-[#F4F0E8]/12 bg-[#151D30] p-1.5"
            >
              {(
                [
                  { id: "logic", label: isEn ? "Logic" : "Логика" },
                  { id: "security", label: isEn ? "Vulnerabilities" : "Уязвимости" },
                  { id: "params", label: isEn ? "Parameters" : "Параметры" },
                ] as const
              ).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`auditor-ui-transition inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B] ${
                      selected
                        ? "bg-[#FFB45B] text-[#101625] shadow-sm"
                        : "text-[#B5B1A7] hover:text-[#F4F0E8]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        selected ? "bg-[#101625]/15 text-[#101625]" : "bg-[#0D1321] text-[#8E8B82]"
                      }`}
                    >
                      {tabCounts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* TAB 1: FEATURED LOGIC SCENE */}
            {activeTab === "logic" && logicCheck && (
              <section className="space-y-4">
                {/* Desktop Annotated Screenshot Scene */}
                <div className="hidden rounded-2xl border border-[#F4F0E8]/15 bg-[#151D30] p-4 md:block">
                  <div className="relative overflow-hidden rounded-xl border border-[#F4F0E8]/20 bg-[#F8FAFC]">
                    <div className="relative aspect-[16/10] w-full">
                      <Image
                        src={logicCheck.evidence.screenshotSrc || `/reports/${version}-stand.png`}
                        alt={`Kaspian Flow ${version} screenshot`}
                        width={1280}
                        height={800}
                        className="h-full w-full object-cover"
                        priority
                      />

                      <div
                        style={{
                          left: `${pinBox.leftPct}%`,
                          top: `${pinBox.topPct}%`,
                          width: `${pinBox.widthPct}%`,
                          height: `${pinBox.heightPct}%`,
                        }}
                        className={`pointer-events-none absolute rounded-xl border-2 transition-colors duration-300 ${
                          isFixed
                            ? "border-emerald-500 bg-emerald-500/12 shadow-[0_0_24px_rgba(16,185,129,0.28)]"
                            : "border-[#FFB45B] bg-[#FFB45B]/15 shadow-[0_0_24px_rgba(255,180,91,0.35)]"
                        }`}
                      />

                      <button
                        type="button"
                        onClick={() => setPinExpanded((v) => !v)}
                        aria-expanded={pinExpanded}
                        style={{ left: `${pinBox.leftPct}%`, top: `${pinBox.topPct}%` }}
                        className="auditor-ui-transition absolute z-20 inline-flex min-h-[34px] translate-x-2 -translate-y-[115%] items-center gap-1.5 rounded-full border border-[#FFB45B]/80 bg-[#0D1321]/95 px-3 py-1 text-xs font-bold text-[#F4F0E8] shadow-xl hover:scale-105"
                      >
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px] font-extrabold ${
                            isFixed
                              ? "bg-emerald-400 text-[#0D1321]"
                              : "bg-[#FFB45B] text-[#101625]"
                          }`}
                        >
                          {isFixed ? "✓" : "!"}
                        </span>
                        <span>Заявка отправлена</span>
                      </button>

                      <svg
                        aria-hidden="true"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute inset-0 z-10 h-full w-full"
                      >
                        <path
                          d={`M ${pinBox.leftPct} ${pinBox.topPct + 3} L 44 ${pinBox.topPct + 3} L 44 68 L 36 68`}
                          fill="none"
                          stroke={isFixed ? "#34D399" : "#FFB45B"}
                          strokeWidth="0.45"
                          strokeDasharray="1.8 1.2"
                        />
                        <circle
                          cx="36"
                          cy="68"
                          r="0.9"
                          fill={isFixed ? "#34D399" : "#FFB45B"}
                        />
                      </svg>

                      <div className="absolute bottom-4 left-4 z-20 w-[44%] min-w-[330px] space-y-2 rounded-xl border border-[#FFB45B]/55 bg-[#0D1321]/95 p-4 text-[#F4F0E8] shadow-2xl backdrop-blur-md">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusBadge status={logicCheck.status} lang={lang} />
                          <span className="font-mono text-[10.5px] text-[#8E8B82]">
                            {logicCheck.evidence.route}
                          </span>
                        </div>
                        <p
                          data-testid="logic-headline-desktop"
                          className="font-display text-lg font-bold text-[#F4F0E8]"
                        >
                          {logicCheck.actual}
                        </p>
                        <p className="text-xs leading-relaxed text-[#D8D3C9]">{logicCheck.impact}</p>
                        <SourceAndTimeMeta
                          item={logicCheck}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={handleToggleVersion}
                            className="auditor-ui-transition inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#FFB45B] px-3 py-1 text-xs font-bold text-[#101625] hover:bg-[#ffc37a]"
                          >
                            <span>
                              {isFixed
                                ? isEn
                                  ? "Back to original (0)"
                                  : "Вернуться к исходной (0)"
                                : isEn
                                  ? "Check fixed version (1)"
                                  : "Проверить исправленную (1)"}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mobile Zoomed Fragment (390px) + Result Right Underneath */}
                <div className="space-y-3 md:hidden">
                  <div className="overflow-hidden rounded-2xl border border-[#F4F0E8]/20 bg-white p-4 text-[#0F172A] shadow-xl">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2.5 text-xs">
                      <span className="font-display font-bold">Kaspian Flow ({version})</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px]">
                        {isEn ? "Recorded run" : "Запись тестового прогона"}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      <div className="flex items-center gap-2 rounded-xl border-2 border-emerald-500 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-900">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                        <span>Заявка отправлена</span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-[#FFB45B]/50 bg-[#151D30] p-4">
                    <StatusBadge status={logicCheck.status} lang={lang} />
                    <p
                      data-testid="logic-headline-mobile"
                      className="font-display text-lg font-bold text-[#F4F0E8]"
                    >
                      {logicCheck.actual}
                    </p>
                    <p className="text-xs text-[#D8D3C9]">{logicCheck.impact}</p>
                    <SourceAndTimeMeta
                      item={logicCheck}
                      lang={lang}
                      fallbackGeneratedAt={baseReport.generatedAt}
                    />
                    <button
                      type="button"
                      onClick={handleToggleVersion}
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#FFB45B] px-4 py-2 text-xs font-bold text-[#101625]"
                    >
                      <span>
                        {isFixed
                          ? isEn
                            ? "Back to original (0)"
                            : "Вернуться к исходной (0)"
                          : isEn
                            ? "Check fixed version (1)"
                            : "Проверить исправленную (1)"}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Sequence + Safe Fix */}
                <div className="rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5">
                  <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#FFB45B]">
                    {isEn
                      ? "Submit → UI Response → Isolated Storage Check"
                      : "Отправка → Ответ UI → Проверка хранилища"}
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    {(logicCheck.evidence.traceSteps ?? []).map((step, i) => (
                      <div
                        key={step}
                        className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3 text-xs"
                      >
                        <span className="font-mono text-[10px] font-bold text-[#FFB45B]">
                          {isEn ? `STEP 0${i + 1}` : `ШАГ 0${i + 1}`}
                        </span>
                        <p className="mt-1 leading-relaxed text-[#E3DFD6]">{step}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-col justify-between gap-2 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3 text-xs sm:flex-row sm:items-center">
                    <div>
                      <span className="font-semibold text-[#F4F0E8]">
                        {isEn ? "Expected: " : "Ожидалось: "}
                      </span>
                      <span className="text-[#B5B1A7]">{logicCheck.expected}</span>
                      <span className="mx-2 text-[#F4F0E8]/20">|</span>
                      <span className="font-semibold text-emerald-300">
                        {isEn ? "Fix: " : "Правка: "}
                      </span>
                      <span className="text-[#D8D3C9]">{logicCheck.suggestedFix}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#FFB45B]">
                      leads: {logicCheck.evidence.storageResult?.actualCount ?? "err"}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* TAB 2: SECURITY */}
            {activeTab === "security" && (
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="min-w-0 space-y-2.5 lg:col-span-5">
                  {securityChecks.map((item) => {
                    const active = selectedSecurity?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedSecurityId(item.id)}
                        className={`auditor-ui-transition w-full min-w-0 space-y-2 rounded-2xl border p-4 text-left ${
                          active
                            ? "border-[#FFB45B] bg-[#151D30]"
                            : "border-[#F4F0E8]/12 bg-[#151D30]/60 hover:border-[#F4F0E8]/30"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusBadge status={item.status} lang={lang} />
                          <span className="min-w-0 break-all font-mono text-[10px] text-[#8E8B82]">
                            {item.evidence.filePath}
                          </span>
                        </div>
                        <p className="break-words font-display text-sm font-bold text-[#F4F0E8]">
                          {item.title}
                        </p>
                        <p className="break-words text-xs text-[#B5B1A7]">{item.actual}</p>
                        <SourceAndTimeMeta
                          item={item}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </button>
                    );
                  })}
                </div>

                {selectedSecurity && (
                  <div className="min-w-0 space-y-4 rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5 lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={selectedSecurity.status} lang={lang} />
                      <span className="min-w-0 break-all font-mono text-xs text-[#FFB45B]">
                        {selectedSecurity.evidence.filePath}
                        {selectedSecurity.evidence.lineRange
                          ? `:${selectedSecurity.evidence.lineRange}`
                          : ""}
                      </span>
                    </div>

                    <SourceAndTimeMeta
                      item={selectedSecurity}
                      lang={lang}
                      fallbackGeneratedAt={baseReport.generatedAt}
                    />

                    <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div className="min-w-0 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "Expected" : "Ожидалось"}
                        </p>
                        <p className="mt-1 break-words text-[#E3DFD6]">{selectedSecurity.expected}</p>
                      </div>
                      <div className="min-w-0 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "Actual" : "Фактически"}
                        </p>
                        <p className="mt-1 break-words text-[#F4F0E8]">{selectedSecurity.actual}</p>
                      </div>
                    </div>

                    {selectedSecurity.evidence.codeSnippet && (
                      <div className="min-w-0">
                        <p className="mb-1.5 font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "Redacted source / fixture slice" : "Фрагмент кода / lockfile-фида (значения скрыты)"}
                        </p>
                        <pre className="max-w-full overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3.5 font-mono text-[11px] leading-relaxed text-[#E3DFD6]">
                          {selectedSecurity.evidence.codeSnippet}
                        </pre>
                      </div>
                    )}

                    <div className="space-y-2 break-words text-xs">
                      <p className="text-[#D8D3C9]">
                        <strong className="text-[#F4F0E8]">{isEn ? "Impact: " : "Чем грозит: "}</strong>
                        {selectedSecurity.impact}
                      </p>
                      <p className="flex items-start gap-1.5 text-emerald-300">
                        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>{isEn ? "Fix: " : "Точная правка: "}</strong>
                          {selectedSecurity.suggestedFix}
                        </span>
                      </p>
                      {selectedSecurity.evidence.advisoryUrl && (
                        <a
                          href={selectedSecurity.evidence.advisoryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 break-all font-mono text-[#FFB45B] hover:underline"
                        >
                          <span>Advisory: {selectedSecurity.evidence.advisoryId}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* TAB 3: SITE PARAMETERS */}
            {activeTab === "params" && (
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="min-w-0 space-y-2.5 lg:col-span-5">
                  {paramChecks.map((item) => {
                    const active = selectedParam?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedParamId(item.id)}
                        className={`auditor-ui-transition w-full min-w-0 space-y-2 rounded-2xl border p-4 text-left ${
                          active
                            ? "border-[#FFB45B] bg-[#151D30]"
                            : "border-[#F4F0E8]/12 bg-[#151D30]/60 hover:border-[#F4F0E8]/30"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusBadge status={item.status} lang={lang} />
                          <span className="min-w-0 break-all font-mono text-[10px] text-[#8E8B82]">
                            {item.evidence.route}
                          </span>
                        </div>
                        <p className="break-words font-display text-sm font-bold text-[#F4F0E8]">
                          {item.title}
                        </p>
                        <p className="break-words text-xs text-[#B5B1A7]">{item.actual}</p>
                        <SourceAndTimeMeta
                          item={item}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </button>
                    );
                  })}
                </div>

                {selectedParam && (
                  <div className="min-w-0 space-y-4 rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5 lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={selectedParam.status} lang={lang} />
                      <span className="min-w-0 break-all font-mono text-xs text-[#FFB45B]">
                        {isEn ? "Route: " : "Маршрут: "}
                        {selectedParam.evidence.route}
                      </span>
                    </div>

                    <SourceAndTimeMeta
                      item={selectedParam}
                      lang={lang}
                      fallbackGeneratedAt={baseReport.generatedAt}
                    />

                    <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div className="min-w-0 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "Expected" : "Ожидалось"}
                        </p>
                        <p className="mt-1 break-words text-[#E3DFD6]">{selectedParam.expected}</p>
                      </div>
                      <div className="min-w-0 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "Actual" : "Фактически"}
                        </p>
                        <p className="mt-1 break-words text-[#F4F0E8]">{selectedParam.actual}</p>
                      </div>
                    </div>

                    {selectedParam.evidence.headerSnippet && (
                      <div className="min-w-0">
                        <p className="mb-1.5 font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn
                            ? "Redacted HTTP response header slice"
                            : "Безопасный срез HTTP-заголовка (значения cookie скрыты)"}
                        </p>
                        <pre className="max-w-full overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3.5 font-mono text-[11px] text-[#E3DFD6]">
                          {selectedParam.evidence.headerSnippet}
                        </pre>
                      </div>
                    )}

                    <div className="space-y-2 text-xs">
                      <p className="text-[#D8D3C9]">
                        <strong className="text-[#F4F0E8]">
                          {isEn ? "Why it matters: " : "Объяснение: "}
                        </strong>
                        {selectedParam.impact}
                      </p>
                      <p className="flex items-start gap-1.5 text-emerald-300">
                        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>{isEn ? "Suggested fix: " : "Что поправить: "}</strong>
                          {selectedParam.suggestedFix}
                        </span>
                      </p>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Footer Run Instructions Note */}
            <section className="flex flex-col justify-between gap-3 rounded-2xl border border-[#F4F0E8]/10 bg-[#151D30]/70 px-4 py-3 text-xs text-[#B5B1A7] sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#FFB45B]" />
                <span>
                  {isEn
                    ? "Local isolated Playwright run & reset: "
                    : "Полный прогон с Playwright и изолированным хранилищем: "}
                  <code className="rounded bg-[#0D1321] px-1.5 py-0.5 font-mono text-[#FFB45B]">
                    ALLOW_STAND_RESET=1 npm run audit:run
                  </code>
                </span>
              </div>
              <a
                href={`/stand/${version}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#FFB45B] hover:underline"
              >
                {isEn ? `Open live stand /stand/${version} ↗` : `Открыть живой стенд /stand/${version} ↗`}
              </a>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
