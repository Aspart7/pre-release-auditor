"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { PublicUrlAudit } from "@/components/PublicUrlAudit";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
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
import {
  classifyLiveAbort,
  deriveLiveSyncBannerState,
  resolveReconciledChecks,
  shouldAcceptLiveResponse,
  type AbortReasonKind,
  type LiveSyncSnapshot,
} from "@/lib/audit/live-sync";
import { validateLiveApiResponse } from "@/lib/audit/schema";
import {
  summarizeChecks,
  type AuditCategory,
  type AuditCheckItem,
  type AuditDataSource,
  type AuditRunReport,
  type AuditStatus,
} from "@/lib/audit/types";

import { readReportRun, type ReportRun } from "@/lib/audit/report-url";

interface AuditorAppProps {
  originalReport: AuditRunReport;
  fixedReport: AuditRunReport;
  initialDemoOpen: boolean;
  initialExternalRun: ReportRun | null;
  initialTab: AuditCategory;
  initialVersion: StandVersion;
  initialLang: AuditorLang;
  reportValidationError: string | null;
}

const TAB_ORDER: AuditCategory[] = ["logic", "security", "params"];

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
  const src: AuditDataSource = item.dataSource ?? "recorded_playwright";
  const when = item.checkedAt ?? fallbackGeneratedAt;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#8E8B82]">
      <span
        data-testid={`source-label-${item.id}`}
        data-source={src}
        className="inline-flex items-center gap-1 text-[#B5B1A7]"
      >
        <Database className="h-3 w-3 text-[#FFB45B]" />
        <span>{DATA_SOURCE_LABELS[lang][src]}</span>
      </span>
      <span data-testid={`checked-at-${item.id}`} className="inline-flex items-center gap-1">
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
  initialExternalRun,
  initialTab,
  initialVersion,
  initialLang,
  reportValidationError,
}: AuditorAppProps) {
  const [lang, setLang] = useState<AuditorLang>(initialLang);
  const [externalRun, setExternalRun] = useState(initialExternalRun);
  const [reportStarted, setReportStarted] = useState(initialDemoOpen);
  const [version, setVersion] = useState<StandVersion>(initialVersion);
  const [activeTab, setActiveTab] = useState<AuditCategory>(initialTab);
  const [pinExpanded, setPinExpanded] = useState(true);
  const [liveState, setLiveState] = useState<Record<StandVersion, LiveSyncSnapshot>>({
    original: { status: "idle", version: "original", checks: null },
    fixed: { status: "idle", version: "fixed", checks: null },
  });
  const [selectedSecurityId, setSelectedSecurityId] = useState<string>("sec-api-contract");
  const [selectedParamId, setSelectedParamId] = useState<string>("param-cookie-flags");

  const seqCounterRef = useRef(0);
  const latestSeqByVersionRef = useRef<Record<StandVersion, number>>({ original: 0, fixed: 0 });
  const activeRequestByVersionRef = useRef<
    Record<StandVersion, { seq: number; cancel: (reason: "switched" | "superseded") => void } | null>
  >({
    original: null,
    fixed: null,
  });
  const tabRefs = useRef<Record<AuditCategory, HTMLButtonElement | null>>({
    logic: null,
    security: null,
    params: null,
  });

  const isEn = lang === "en";
  const syncUrl = useCallback(
    (next: { lang: AuditorLang; demo: boolean; tab: AuditCategory; version: StandVersion }) => {
      if (typeof window === "undefined") return;
      const u = new URL(window.location.href);
      u.searchParams.set("lang", next.lang);
      if (next.demo) {
        u.searchParams.set("demo", "1");
        u.searchParams.delete("url");
        u.searchParams.delete("run");
        u.searchParams.set("tab", next.tab);
        u.searchParams.set("version", next.version);
      } else {
        for (const key of ["demo", "tab", "version"]) u.searchParams.delete(key);
      }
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
      const external = readReportRun(sp.get("url"), sp.get("run"));
      setLang(sp.get("lang") === "en" ? "en" : "ru");
      setExternalRun(external);
      setReportStarted(!external && sp.get("demo") === "1");
      const rawTab = sp.get("tab");
      setActiveTab(rawTab === "security" || rawTab === "params" ? rawTab : "logic");
      setVersion(sp.get("version") === "fixed" ? "fixed" : "original");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const currentLive = liveState[version];
  const baseReport = version === "fixed" ? fixedReport : originalReport;

  const reconciled = resolveReconciledChecks({
    baseChecks: baseReport.checks,
    liveState: currentLive,
    activeVersion: version,
  });

  const activeChecks = reconciled.checks.map((item) => localizeCheckForDisplay(item, lang));
  const summary = summarizeChecks(activeChecks);
  const bannerState = deriveLiveSyncBannerState({
    liveState: currentLive,
    activeVersion: version,
    displayedChecks: activeChecks,
    reconciled,
  });

  const logicCheck = activeChecks.find((c) => c.category === "logic") ?? activeChecks[0];
  const securityChecks = activeChecks.filter((c) => c.category === "security");
  const paramChecks = activeChecks.filter((c) => c.category === "params");

  const selectedSecurity =
    securityChecks.find((c) => c.id === selectedSecurityId) ?? securityChecks[0];
  const selectedParam = paramChecks.find((c) => c.id === selectedParamId) ?? paramChecks[0];

  const syncLiveChecks = useCallback(async (targetVersion: StandVersion) => {
    activeRequestByVersionRef.current[targetVersion]?.cancel("superseded");
    const seq = ++seqCounterRef.current;
    latestSeqByVersionRef.current[targetVersion] = seq;

    const controller = new AbortController();
    let localAbortReason: AbortReasonKind = null;
    activeRequestByVersionRef.current[targetVersion] = {
      seq,
      cancel: (reason) => {
        if (localAbortReason === null) {
          localAbortReason = reason;
        }
        controller.abort();
      },
    };

    setLiveState((prev) => ({
      ...prev,
      [targetVersion]: {
        ...prev[targetVersion],
        status: "loading",
        version: targetVersion,
        errorCode: undefined,
        errorParams: undefined,
      },
    }));

    const timer = window.setTimeout(() => {
      if (localAbortReason === null) {
        localAbortReason = "timeout";
      }
      controller.abort();
    }, 7000);

    try {
      const res = await fetch(`/api/audit/live?version=${targetVersion}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (latestSeqByVersionRef.current[targetVersion] !== seq || localAbortReason !== null) {
        return;
      }

      if (!res.ok) {
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: {
            status: "error",
            version: targetVersion,
            errorCode: "live_endpoint_http_error",
            errorParams: { status: res.status, route: "/api/audit/live" },
            checks: null,
          },
        }));
        return;
      }

      const rawJson: unknown = await res.json();
      if (latestSeqByVersionRef.current[targetVersion] !== seq || localAbortReason !== null) {
        return;
      }

      const validated = validateLiveApiResponse(rawJson);
      if (!validated.ok) {
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: {
            status: "error",
            version: targetVersion,
            errorCode: "live_endpoint_schema_invalid",
            errorParams: { error: validated.error },
            checks: null,
          },
        }));
        return;
      }

      // Guard against stale or mismatched-version payload overwriting active stand state
      if (
        !shouldAcceptLiveResponse({
          latestSeqForVersion: latestSeqByVersionRef.current[targetVersion],
          responseSeq: seq,
          requestedVersion: targetVersion,
          responseVersion: validated.version,
        })
      ) {
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: {
            status: "error",
            version: targetVersion,
            errorCode: "live_endpoint_schema_invalid",
            errorParams: {
              error: `version mismatch: requested=${targetVersion}, got=${validated.version}`,
            },
            checks: null,
          },
        }));
        return;
      }

      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: {
          status: "live",
          version: validated.version,
          checkedAt: validated.checkedAt,
          checks: validated.checks,
        },
      }));
    } catch (err) {
      const kind = classifyLiveAbort(localAbortReason, err);
      // Cancelled by version toggle or superseded by a newer request: NEVER report as timeout or error
      if (kind === "cancelled" || latestSeqByVersionRef.current[targetVersion] !== seq) {
        if (localAbortReason === "switched" && latestSeqByVersionRef.current[targetVersion] === seq) {
          setLiveState((prev) =>
            prev[targetVersion].status === "loading"
              ? {
                  ...prev,
                  [targetVersion]: { status: "idle", version: targetVersion, checks: null },
                }
              : prev
          );
        }
        return;
      }

      const isTimeout = kind === "timeout";
      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: {
          status: "error",
          version: targetVersion,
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
      if (activeRequestByVersionRef.current[targetVersion]?.seq === seq) {
        activeRequestByVersionRef.current[targetVersion] = null;
      }
    }
  }, []);

  useEffect(() => {
    if (
      reportStarted &&
      currentLive.status === "idle" &&
      !activeRequestByVersionRef.current[version]
    ) {
      void syncLiveChecks(version);
    }
  }, [reportStarted, version, currentLive.status, syncLiveChecks]);

  const handleOpenVersion = (targetVersion: StandVersion) => {
    setExternalRun(null);
    setReportStarted(true);
    setVersion(targetVersion);
    setActiveTab("logic");
    syncUrl({ lang, demo: true, tab: "logic", version: targetVersion });
    void syncLiveChecks(targetVersion);
  };

  const handleToggleVersion = () => {
    const outgoingVersion = version;
    const next: StandVersion = outgoingVersion === "original" ? "fixed" : "original";
    // Cancel any in-flight request for outgoing version without flagging it as a timeout
    if (activeRequestByVersionRef.current[outgoingVersion]) {
      activeRequestByVersionRef.current[outgoingVersion]?.cancel("switched");
      activeRequestByVersionRef.current[outgoingVersion] = null;
      setLiveState((prev) =>
        prev[outgoingVersion].status === "loading"
          ? {
              ...prev,
              [outgoingVersion]: { status: "idle", version: outgoingVersion, checks: null },
            }
          : prev
      );
    }
    setVersion(next);
    setPinExpanded(true);
    syncUrl({ lang, demo: reportStarted, tab: activeTab, version: next });
    if (liveState[next].status !== "live") {
      void syncLiveChecks(next);
    }
  };

  const handleSelectTab = (nextTab: AuditCategory) => {
    setActiveTab(nextTab);
    syncUrl({ lang, demo: reportStarted, tab: nextTab, version });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") {
      nextIdx = (currentIdx + 1) % TAB_ORDER.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (currentIdx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = TAB_ORDER.length - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const targetTab = TAB_ORDER[nextIdx]!;
    handleSelectTab(targetTab);
    tabRefs.current[targetTab]?.focus();
  };

  const handleSwitchLang = (nextLang: AuditorLang) => {
    setLang(nextLang);
    syncUrl({ lang: nextLang, demo: reportStarted, tab: activeTab, version });
  };
  const startExternalRun = (run: ReportRun) => {
    const query = new URLSearchParams({ lang, url: run.url, run: run.id });
    window.history.pushState(null, "", "?" + query.toString());
    setExternalRun(run);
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
              {reportStarted && <p className="truncate font-mono text-[10px] text-[#8E8B82]">
                {isEn
                  ? "Test Stand Kaspian Flow · /stand/original & /stand/fixed"
                  : "Тестовый сайт Kaspian Flow · /stand/original и /stand/fixed"}
              </p>}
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

            {reportStarted && <a
              href={`/stand/${version}`}
              target="_blank"
              rel="noopener noreferrer"
              className="auditor-ui-transition hidden items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] px-3 py-1.5 font-mono text-[#E3DFD6] hover:border-[#FFB45B]/50 sm:inline-flex"
            >
              <span>{isEn ? `Test stand (${version})` : `Тестовый сайт (${version})`}</span>
              <ExternalLink className="h-3.5 w-3.5 text-[#FFB45B]" />
            </a>}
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

      <main className={`mx-auto min-w-0 space-y-6 px-4 py-8 sm:px-8 sm:py-10 ${reportStarted ? "max-w-6xl" : "max-w-[960px]"}`}>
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

        {!reportStarted && <PublicUrlAudit lang={lang} run={externalRun} onStart={startExternalRun} />}

        {!reportStarted ? (
          /* Initial Focused Entry: 2 Concise Sentences + See the Failure / See the Fix */
          <section className="rounded-3xl border border-[#F4F0E8]/14 bg-[#151D30] p-6 shadow-2xl sm:p-10">
            <div className="max-w-3xl space-y-5">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-3 py-1 font-mono text-[11px] font-semibold text-[#FFB45B]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {isEn
                    ? "Kaspian Flow Test Stand · Form, Security & Protection"
                    : "Тестовый сайт Kaspian Flow · Форма, риски безопасности и настройки"}
                </span>
              </span>

              <h2 className="font-display text-2xl font-bold tracking-tight text-[#F4F0E8] sm:text-3xl">
                {isEn ? "Try the Kaspian Flow demo" : "Попробуйте демо Kaspian Flow"}
              </h2>

              <p className="text-base leading-relaxed text-[#E3DFD6] sm:text-lg">
                {isEn
                  ? "The test form said the request was sent. Check what the server actually saved and compare it with the fixed build."
                  : "На тестовом сайте форма сообщила, что заявка отправлена. Проверьте, что сохранилось на сервере, и сравните с исправленной версией."}
              </p>

              <div className="grid gap-3 pt-1 sm:grid-cols-3">
                <div className="rounded-2xl border border-[#FFB45B]/35 bg-[#0D1321] p-4">
                  <MousePointerClick className="h-5 w-5 text-[#FFB45B]" />
                  <h3 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "1. Form" : "1. Форма"}
                  </h3>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Compares the green submit banner against what server storage actually saved (0 vs 1)."
                      : "Сравнивает зелёный ответ формы с тем, сколько записей реально попало в хранилище (0 или 1)."}
                  </p>
                </div>
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Code2 className="h-5 w-5 text-[#FFB45B]" />
                  <h3 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "2. Security risks" : "2. Риски безопасности"}
                  </h3>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Checks public API payloads for hidden internal fields and flags a vulnerable lockfile package."
                      : "Ищет лишние внутренние поля в публичном API и уязвимый пакет в тестовом lockfile."}
                  </p>
                </div>
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Lock className="h-5 w-5 text-[#FFB45B]" />
                  <h3 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    {isEn ? "3. Protection settings" : "3. Настройки защиты"}
                  </h3>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    {isEn
                      ? "Verifies live HTTP headers on the stand: cookie flags, strict CSP directives, and nosniff."
                      : "Проверяет живые HTTP-настройки стенда: атрибуты cookie, строгую CSP и защиту nosniff."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => handleOpenVersion("original")}
                  data-testid="start-demo-audit-btn"
                  className="auditor-ui-transition inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#FFB45B] px-6 py-3 text-sm font-bold text-[#101625] shadow-lg hover:bg-[#ffc37a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>{isEn ? "See the failure" : "Посмотреть сбой"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenVersion("fixed")}
                  data-testid="start-fixed-audit-btn"
                  className="auditor-ui-transition inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-[#F4F0E8]/25 bg-[#0D1321] px-6 py-3 text-sm font-bold text-[#F4F0E8] hover:border-[#FFB45B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B]"
                >
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <span>{isEn ? "See the fix" : "Посмотреть исправление"}</span>
                </button>
              </div>
            </div>
          </section>
        ) : (
          /* Interactive Report View */
          <div className="space-y-6">
            {/* Top Report Bar: Clear Source Attribution + Version Toggle + 4 Explicit Counters */}
            <section className="rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="logic-source-badge"
                      className="rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#FFB45B]"
                    >
                      {isEn ? "Form: Recorded run" : "Форма: Запись теста"}
                    </span>

                    {bannerState.kind === "live_complete" && (
                      <span
                        data-testid="live-audit-status-badge"
                        className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-300"
                      >
                        {isEn
                          ? "All live stand checks completed"
                          : "Все live-проверки стенда завершились"}
                      </span>
                    )}

                    {bannerState.kind === "live_partial" && (
                      <span
                        data-testid="live-audit-partial-badge"
                        className="rounded-full border border-rose-400/45 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-200"
                      >
                        {bannerState.inconclusiveCount > 0
                          ? isEn
                            ? `Response received · ${bannerState.inconclusiveCount} check(s) did not complete`
                            : `Ответ получен · Не завершились проверки (${bannerState.inconclusiveCount})`
                          : isEn
                            ? `Response received · Unexpected check IDs (${bannerState.unexpectedIds.length}) excluded`
                            : `Ответ получен · Лишние ID проверок исключены (${bannerState.unexpectedIds.length})`}
                      </span>
                    )}

                    {bannerState.kind === "loading" && (
                      <span
                        data-testid="live-audit-loading-badge"
                        className="rounded-full border border-sky-400/35 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-sky-300"
                      >
                        {isEn
                          ? `Recorded run (${formatUtcShort(baseReport.generatedAt)}) · Checking live stand...`
                          : `Запись теста (${formatUtcShort(baseReport.generatedAt)}) · Выполняется live-запрос...`}
                      </span>
                    )}

                    {bannerState.kind === "error" && (
                      <span
                        data-testid="live-audit-fallback-badge"
                        className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-300"
                      >
                        {isEn
                          ? `Live check failed · Recorded run (${formatUtcShort(baseReport.generatedAt)})`
                          : `Живой запрос не удался · Запись теста (${formatUtcShort(baseReport.generatedAt)})`}
                      </span>
                    )}

                    {bannerState.kind === "idle" && (
                      <span
                        data-testid="live-audit-idle-badge"
                        className="rounded-full border border-[#F4F0E8]/20 bg-[#0D1321] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#B5B1A7]"
                      >
                        {isEn
                          ? `Recorded run (${formatUtcShort(baseReport.generatedAt)})`
                          : `Запись теста (${formatUtcShort(baseReport.generatedAt)})`}
                      </span>
                    )}

                    <span className="font-mono text-[11px] text-[#8E8B82]">
                      {isEn ? "Test stand:" : "Тестовый сайт:"}{" "}
                      <strong className="text-[#F4F0E8]">Kaspian Flow ({version})</strong>
                    </span>
                  </div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F0E8] sm:text-3xl">
                    {isEn
                      ? isFixed
                        ? "Fixed version (after fixes)"
                        : "Original version (before fixes)"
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
                          {isEn ? "See the failure (0 saved)" : "Посмотреть сбой (0)"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {isEn ? "See the fix (1 saved)" : "Посмотреть исправление (1)"}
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

              {bannerState.kind === "error" && (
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
                      {bannerState.errorCode
                        ? formatLiveSyncError(
                            bannerState.errorCode,
                            bannerState.errorParams ?? {},
                            lang
                          )
                        : ""}
                    </span>{" "}
                    <span className="text-rose-200/85">
                      {isEn
                        ? "Fallback values below remain marked as recorded data with their original capture date."
                        : "Ниже показаны сохранённые данные с исходной датой и пометкой «Запись теста»."}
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

              {/* Explicit 4-Status Metrics Bar Matched Directly to Active Checks */}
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
                  <p
                    data-testid="count-needs-review"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-sky-300"
                  >
                    {summary.needs_review}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-400/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-rose-300">
                    {AUDITOR_STATUS_LABELS[lang].inconclusive}
                  </p>
                  <p
                    data-testid="count-inconclusive"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-rose-300"
                  >
                    {summary.inconclusive}
                  </p>
                </div>
              </div>
            </section>

            {/* WAI-ARIA APG Three Report Tabs */}
            <div
              role="tablist"
              aria-label={isEn ? "Audit sections" : "Разделы проверки"}
              className="flex flex-wrap gap-2 rounded-2xl border border-[#F4F0E8]/12 bg-[#151D30] p-1.5"
            >
              {(
                [
                  { id: "logic", label: isEn ? "Form" : "Форма" },
                  { id: "security", label: isEn ? "Security risks" : "Риски безопасности" },
                  { id: "params", label: isEn ? "Protection settings" : "Настройки защиты" },
                ] as const
              ).map((tab, idx) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[tab.id] = el;
                    }}
                    id={`auditor-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-controls={`auditor-panel-${tab.id}`}
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => handleSelectTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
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

            {/* Active WAI-ARIA TabPanel */}
            <div
              role="tabpanel"
              id={`auditor-panel-${activeTab}`}
              aria-labelledby={`auditor-tab-${activeTab}`}
              tabIndex={0}
              className="rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FFB45B]"
            >
              {/* TAB 1: FORM LOGIC */}
              {activeTab === "logic" && logicCheck && (
                <section className="space-y-4">
                  {/* Desktop Annotated Screenshot Scene + Story Below/Card */}
                  <div className="hidden rounded-2xl border border-[#F4F0E8]/15 bg-[#151D30] p-4 md:block">
                    <div className="relative overflow-hidden rounded-xl border border-[#F4F0E8]/20 bg-[#F8FAFC]">
                      <div className="relative aspect-[16/10] w-full">
                        <Image
                          src={logicCheck.evidence.screenshotSrc || `/reports/${version}-stand.png`}
                          alt={
                            isEn
                              ? `Screenshot of Kaspian Flow ${version} Russian test stand showing the “Заявка отправлена” (“Request sent”) confirmation banner`
                              : `Скриншот тестового сайта Kaspian Flow (${version}) с сообщением «Заявка отправлена»`
                          }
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
                          aria-label={
                            isEn
                              ? "Form status pin: The form said Request sent"
                              : "Пин на форме: Сайт показал «Заявка отправлена»"
                          }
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
                          <span>{isEn ? "UI: “Request sent”" : "UI: «Заявка отправлена»"}</span>
                        </button>
                      </div>
                    </div>

                    {isEn && (
                      <p
                        data-testid="auditor-en-stand-caption"
                        className="mt-2.5 rounded-lg border border-[#F4F0E8]/10 bg-[#0D1321]/70 px-3 py-1.5 text-xs text-[#D8D3C9]"
                      >
                        Test stand screenshot caption (Russian UI): the green box reads “Заявка отправлена” (“Request sent”). Look below for what server storage actually saved.
                      </p>
                    )}

                    {/* Clean Docked Card: What we found -> Why it matters -> How to fix */}
                    <div className="mt-3 space-y-3 rounded-xl border border-[#FFB45B]/35 bg-[#0D1321] p-4 text-[#F4F0E8]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge status={logicCheck.status} lang={lang} />
                        <SourceAndTimeMeta
                          item={logicCheck}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </div>

                      <div className="grid gap-3 md:grid-cols-3">
                        <div>
                          <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                            {isEn ? "1. What we found" : "1. Что нашли"}
                          </p>
                          <p
                            data-testid="logic-headline-desktop"
                            className="mt-1 font-display text-base font-bold text-[#F4F0E8]"
                          >
                            {logicCheck.actual}
                          </p>
                        </div>
                        <div>
                          <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                            {isEn ? "2. Why it matters" : "2. Почему это важно"}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#D8D3C9]">
                            {logicCheck.impact}
                          </p>
                        </div>
                        <div>
                          <p className="font-mono text-[10px] uppercase text-emerald-300">
                            {isEn ? "3. How to fix" : "3. Как исправить"}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-emerald-200">
                            {logicCheck.suggestedFix}
                          </p>
                        </div>
                      </div>

                      <details className="rounded-lg border border-[#F4F0E8]/12 bg-[#151D30]/80 px-3 py-2 text-xs">
                        <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-[11px] font-semibold text-[#B5B1A7] hover:text-[#F4F0E8]">
                          <span>
                            {isEn
                              ? "Technical details & evidence"
                              : "Технические детали и доказательство"}
                          </span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </summary>
                        <div className="mt-2.5 space-y-2 border-t border-[#F4F0E8]/10 pt-2.5">
                          <div className="grid gap-2 sm:grid-cols-3">
                            {(logicCheck.evidence.traceSteps ?? []).map((step, i) => (
                              <div
                                key={step}
                                className="rounded-lg border border-[#F4F0E8]/10 bg-[#0D1321] p-2.5 text-[11px]"
                              >
                                <span className="font-mono text-[10px] font-bold text-[#FFB45B]">
                                  {isEn ? `STEP 0${i + 1}` : `ШАГ 0${i + 1}`}
                                </span>
                                <p className="mt-1 text-[#E3DFD6]">{step}</p>
                              </div>
                            ))}
                          </div>
                          <p className="font-mono text-[11px] text-[#B5B1A7]">
                            <strong>{isEn ? "Expected: " : "Ожидалось: "}</strong>
                            {logicCheck.expected} · route: {logicCheck.evidence.route} · leads:{" "}
                            {logicCheck.evidence.storageResult?.actualCount ?? "err"}
                          </p>
                        </div>
                      </details>
                    </div>
                  </div>

                  {/* Mobile Zoomed Fragment (390px) + Clear Order Underneath */}
                  <div className="space-y-3 md:hidden">
                    <div className="overflow-hidden rounded-2xl border border-[#F4F0E8]/20 bg-white p-4 text-[#0F172A] shadow-xl">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2.5 text-xs">
                        <span className="font-display font-bold">Kaspian Flow ({version})</span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px]">
                          {isEn ? "Recorded test" : "Запись теста"}
                        </span>
                      </div>
                      <div className="mt-3 space-y-2">
                        <div className="flex items-center gap-2 rounded-xl border-2 border-emerald-500 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-900">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                          <span>Заявка отправлена</span>
                        </div>
                        {isEn && (
                          <p className="text-[11px] text-slate-600">
                            Russian UI confirmation badge translates to “Request sent”.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="space-y-3 rounded-2xl border border-[#FFB45B]/50 bg-[#151D30] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge status={logicCheck.status} lang={lang} />
                        <SourceAndTimeMeta
                          item={logicCheck}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </div>

                      <div>
                        <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                          {isEn ? "1. What we found" : "1. Что нашли"}
                        </p>
                        <p
                          data-testid="logic-headline-mobile"
                          className="mt-0.5 font-display text-lg font-bold text-[#F4F0E8]"
                        >
                          {logicCheck.actual}
                        </p>
                      </div>

                      <div>
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                          {isEn ? "2. Why it matters" : "2. Почему это важно"}
                        </p>
                        <p className="mt-0.5 text-xs text-[#D8D3C9]">{logicCheck.impact}</p>
                      </div>

                      <div>
                        <p className="font-mono text-[10px] uppercase text-emerald-300">
                          {isEn ? "3. How to fix" : "3. Как исправить"}
                        </p>
                        <p className="mt-0.5 text-xs text-emerald-200">{logicCheck.suggestedFix}</p>
                      </div>

                      <details className="rounded-lg border border-[#F4F0E8]/12 bg-[#0D1321]/80 px-3 py-2 text-xs">
                        <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-[10.5px] font-semibold text-[#B5B1A7]">
                          <span>
                            {isEn
                              ? "Technical details & evidence"
                              : "Технические детали и доказательство"}
                          </span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </summary>
                        <div className="mt-2 space-y-1.5 border-t border-[#F4F0E8]/10 pt-2 font-mono text-[10.5px] text-[#D8D3C9]">
                          {(logicCheck.evidence.traceSteps ?? []).map((step, i) => (
                            <p key={step}>
                              {i + 1}. {step}
                            </p>
                          ))}
                          <p className="text-[#8E8B82]">
                            route: {logicCheck.evidence.route} · leads:{" "}
                            {logicCheck.evidence.storageResult?.actualCount ?? "err"}
                          </p>
                        </div>
                      </details>
                    </div>
                  </div>
                </section>
              )}

              {/* TAB 2: SECURITY RISKS */}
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
                          aria-current={active ? "true" : undefined}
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
                        <SourceAndTimeMeta
                          item={selectedSecurity}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </div>

                      <div className="space-y-3 text-xs">
                        <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                            {isEn ? "1. What we found" : "1. Что нашли"}
                          </p>
                          <p className="mt-1 break-words text-sm font-semibold text-[#F4F0E8]">
                            {selectedSecurity.actual}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                            {isEn ? "2. Why it matters" : "2. Почему это важно"}
                          </p>
                          <p className="mt-1 break-words leading-relaxed text-[#D8D3C9]">
                            {selectedSecurity.impact}
                          </p>
                        </div>
                        <div className="rounded-xl border border-emerald-500/20 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-emerald-300">
                            {isEn ? "3. How to fix" : "3. Как исправить"}
                          </p>
                          <p className="mt-1 flex items-start gap-1.5 text-emerald-200">
                            <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{selectedSecurity.suggestedFix}</span>
                          </p>
                        </div>
                      </div>

                      <details className="rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321]/70 px-3.5 py-2.5 text-xs">
                        <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-[11px] font-semibold text-[#B5B1A7] hover:text-[#F4F0E8]">
                          <span>
                            {isEn
                              ? "Technical details & evidence"
                              : "Технические детали и доказательство"}
                          </span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </summary>
                        <div className="mt-3 space-y-3 border-t border-[#F4F0E8]/10 pt-3">
                          <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-[#B5B1A7]">
                            <span>
                              <strong>{isEn ? "Expected: " : "Ожидалось: "}</strong>
                              {selectedSecurity.expected}
                            </span>
                            {selectedSecurity.evidence.filePath && (
                              <span className="text-[#FFB45B]">
                                {selectedSecurity.evidence.filePath}
                                {selectedSecurity.evidence.lineRange
                                  ? `:${selectedSecurity.evidence.lineRange}`
                                  : ""}
                              </span>
                            )}
                          </div>
                          {selectedSecurity.evidence.codeSnippet && (
                            <pre className="max-w-full overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3 font-mono text-[11px] leading-relaxed text-[#E3DFD6]">
                              {selectedSecurity.evidence.codeSnippet}
                            </pre>
                          )}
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
                      </details>
                    </div>
                  )}
                </section>
              )}

              {/* TAB 3: PROTECTION SETTINGS */}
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
                          aria-current={active ? "true" : undefined}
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
                        <SourceAndTimeMeta
                          item={selectedParam}
                          lang={lang}
                          fallbackGeneratedAt={baseReport.generatedAt}
                        />
                      </div>

                      <div className="space-y-3 text-xs">
                        <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                            {isEn ? "1. What we found" : "1. Что нашли"}
                          </p>
                          <p className="mt-1 break-words text-sm font-semibold text-[#F4F0E8]">
                            {selectedParam.actual}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-[#8E8B82]">
                            {isEn ? "2. Why it matters" : "2. Почему это важно"}
                          </p>
                          <p className="mt-1 break-words leading-relaxed text-[#D8D3C9]">
                            {selectedParam.impact}
                          </p>
                        </div>
                        <div className="rounded-xl border border-emerald-500/20 bg-[#0D1321] p-3">
                          <p className="font-mono text-[10px] uppercase text-emerald-300">
                            {isEn ? "3. How to fix" : "3. Как исправить"}
                          </p>
                          <p className="mt-1 flex items-start gap-1.5 text-emerald-200">
                            <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{selectedParam.suggestedFix}</span>
                          </p>
                        </div>
                      </div>

                      <details className="rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321]/70 px-3.5 py-2.5 text-xs">
                        <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-[11px] font-semibold text-[#B5B1A7] hover:text-[#F4F0E8]">
                          <span>
                            {isEn
                              ? "Technical details & evidence"
                              : "Технические детали и доказательство"}
                          </span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </summary>
                        <div className="mt-3 space-y-3 border-t border-[#F4F0E8]/10 pt-3">
                          <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-[#B5B1A7]">
                            <span>
                              <strong>{isEn ? "Expected: " : "Ожидалось: "}</strong>
                              {selectedParam.expected}
                            </span>
                            {selectedParam.evidence.route && (
                              <span className="text-[#FFB45B]">{selectedParam.evidence.route}</span>
                            )}
                          </div>
                          {selectedParam.evidence.headerSnippet && (
                            <pre className="max-w-full overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3 font-mono text-[11px] text-[#E3DFD6]">
                              {selectedParam.evidence.headerSnippet}
                            </pre>
                          )}
                        </div>
                      </details>
                    </div>
                  )}
                </section>
              )}
            </div>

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
                {isEn
                  ? `Open test stand /stand/${version} ↗`
                  : `Открыть тестовый сайт /stand/${version} ↗`}
              </a>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
