"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Code2,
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
  AUDIT_STATUS_LABEL,
  summarizeChecks,
  type AuditCategory,
  type AuditCheckItem,
  type AuditRunReport,
  type AuditStatus,
} from "@/lib/audit/types";

interface LiveSyncState {
  status: "idle" | "loading" | "live" | "error";
  error?: string;
  checkedAt?: string;
  checks: AuditCheckItem[] | null;
}

interface AuditorAppProps {
  originalReport: AuditRunReport;
  fixedReport: AuditRunReport;
  initialDemoOpen: boolean;
  initialTab: AuditCategory;
  initialVersion: StandVersion;
}

function StatusBadge({ status }: { status: AuditStatus }) {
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
      <span>{AUDIT_STATUS_LABEL[status]}</span>
    </span>
  );
}

export function AuditorApp({
  originalReport,
  fixedReport,
  initialDemoOpen,
  initialTab,
  initialVersion,
}: AuditorAppProps) {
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

  const currentLive = liveState[version];
  const baseReport = version === "fixed" ? fixedReport : originalReport;
  const activeChecks = currentLive.checks
    ? [
        ...baseReport.checks.filter((c) => c.category === "logic"),
        ...currentLive.checks,
      ]
    : baseReport.checks;

  const summary = summarizeChecks(activeChecks);

  const logicCheck = activeChecks.find((c) => c.category === "logic") ?? baseReport.checks[0];
  const securityChecks = activeChecks.filter((c) => c.category === "security");
  const paramChecks = activeChecks.filter((c) => c.category === "params");

  const selectedSecurity =
    securityChecks.find((c) => c.id === selectedSecurityId) ?? securityChecks[0];
  const selectedParam = paramChecks.find((c) => c.id === selectedParamId) ?? paramChecks[0];

  const syncLiveChecks = async (targetVersion: StandVersion) => {
    setLiveState((prev) => ({
      ...prev,
      [targetVersion]: { ...prev[targetVersion], status: "loading", error: undefined },
    }));
    try {
      const res = await fetch(`/api/audit/live?version=${targetVersion}`, { cache: "no-store" });
      if (!res.ok) {
        const msg = `HTTP ${res.status} от /api/audit/live`;
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: { ...prev[targetVersion], status: "error", error: msg, checks: null },
        }));
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        checkedAt?: string;
        checks?: AuditCheckItem[];
      };
      if (data.ok === false || !Array.isArray(data.checks)) {
        const msg = data.error || "Сервер не вернул список live-проверок";
        setLiveState((prev) => ({
          ...prev,
          [targetVersion]: { ...prev[targetVersion], status: "error", error: msg, checks: null },
        }));
        return;
      }
      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: {
          status: "live",
          checkedAt: data.checkedAt,
          checks: data.checks ?? null,
        },
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLiveState((prev) => ({
        ...prev,
        [targetVersion]: { ...prev[targetVersion], status: "error", error: msg, checks: null },
      }));
    }
  };

  useEffect(() => {
    if (reportStarted && currentLive.status === "idle") {
      void syncLiveChecks(version);
    }
  }, [reportStarted, version, currentLive.status]);

  const handleStartDemo = () => {
    setReportStarted(true);
    setActiveTab("logic");
    void syncLiveChecks(version);
  };

  const handleToggleVersion = () => {
    const next: StandVersion = version === "original" ? "fixed" : "original";
    setVersion(next);
    setPinExpanded(true);
  };

  const isFixed = version === "fixed";
  const pinBox = logicCheck?.evidence.pinBoxPct ?? {
    leftPct: 52.8,
    topPct: 26.5,
    widthPct: 40.5,
    heightPct: 6.5,
  };

  const tabCounts: Record<AuditCategory, number> = {
    logic: activeChecks.filter((c) => c.category === "logic").length,
    security: securityChecks.length,
    params: paramChecks.length,
  };

  return (
    <div className="bg-coord-grid min-h-screen">
      {/* Compact Header */}
      <header className="sticky top-0 z-30 border-b border-[#F4F0E8]/10 bg-[#0D1321]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#FFB45B]/50 bg-[#151D30] font-mono text-xs font-bold text-[#FFB45B]">
              PR
            </span>
            <div>
              <p className="font-display text-sm font-bold text-[#F4F0E8]">
                Проверка сайта перед релизом
              </p>
              <p className="font-mono text-[10px] text-[#8E8B82]">
                Тестовый стенд Kaspian Flow · /stand/original & /stand/fixed
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <a
              href={`/stand/${version}`}
              target="_blank"
              rel="noopener noreferrer"
              className="auditor-ui-transition hidden items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] px-3 py-1.5 font-mono text-[#E3DFD6] hover:border-[#FFB45B]/50 sm:inline-flex"
            >
              <span>Открыть стенд ({version})</span>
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
        {!reportStarted ? (
          /* Initial Focused Hero View With One Clear CTA */
          <section className="rounded-3xl border border-[#F4F0E8]/14 bg-[#151D30] p-6 shadow-2xl sm:p-10">
            <div className="max-w-3xl space-y-5">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-3 py-1 font-mono text-[11px] font-semibold text-[#FFB45B]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>3 автоматические проверки до публикации</span>
              </span>

              <h1 className="font-display text-3xl font-bold tracking-tight text-[#F4F0E8] sm:text-5xl">
                Проверка сайта перед релизом
              </h1>

              <p className="text-base leading-relaxed text-[#E3DFD6] sm:text-lg">
                За 30 секунд показывает три критичных класса сбоев на реальном стенде{" "}
                <span className="font-mono text-[#FFB45B]">Kaspian Flow</span>: утечку внутренних
                полей в коде API, «тихую потерю лида» в форме и слабые HTTP-параметры.
              </p>

              <div className="grid gap-3 pt-1 sm:grid-cols-3">
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Code2 className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    1. Уязвимости
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    Сверка кода API с белым списком контракта и lockfile-фида с бюллетенем GHSA.
                  </p>
                </div>
                <div className="rounded-2xl border border-[#FFB45B]/35 bg-[#0D1321] p-4">
                  <MousePointerClick className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    2. Логика сайта
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    Playwright отправляет форму, видит успех и проверяет изолированное хранилище (0 vs 1).
                  </p>
                </div>
                <div className="rounded-2xl border border-[#F4F0E8]/12 bg-[#0D1321] p-4">
                  <Lock className="h-5 w-5 text-[#FFB45B]" />
                  <h2 className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                    3. Параметры сайта
                  </h2>
                  <p className="mt-1 text-xs text-[#B5B1A7]">
                    Живой HTTP-разбор Set-Cookie, CSP и X-Content-Type-Options до и после фиксов.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleStartDemo}
                  data-testid="start-demo-audit-btn"
                  className="auditor-ui-transition inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#FFB45B] px-6 py-3 text-sm font-bold text-[#101625] shadow-lg hover:bg-[#ffc37a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Проверить демо-сайт</span>
                </button>
                <span className="font-mono text-xs text-[#8E8B82]">
                  Без регистрации · открывает отчёт по /stand/original и /stand/fixed
                </span>
              </div>
            </div>
          </section>
        ) : (
          /* Interactive Report View */
          <div className="space-y-6">
            {/* Top Report Bar: Status Disclosure + Version Switcher + Summary Counters */}
            <section className="rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#FFB45B]/45 bg-[#FFB45B]/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#FFB45B]">
                      Логика (Playwright): запись прогона
                    </span>
                    {currentLive.status === "live" && (
                      <span
                        data-testid="live-audit-status-badge"
                        className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-300"
                      >
                        API и параметры проверены live сейчас
                      </span>
                    )}
                    {currentLive.status === "loading" && (
                      <span className="rounded-full border border-sky-400/35 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-sky-300">
                        Выполняется live-запрос API и HTTP...
                      </span>
                    )}
                    {currentLive.status === "error" && (
                      <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-300">
                        Live-запрос не удался · показана запись прогона
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#8E8B82]">
                      Версия стенда: <strong className="text-[#F4F0E8]">{version}</strong>
                    </span>
                  </div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F0E8] sm:text-3xl">
                    {baseReport.runLabel}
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
                        <span>Вернуть исходную версию</span>
                      </>
                    ) : (
                      <>
                        <span>Проверить исправленную версию</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setReportStarted(false)}
                    className="auditor-ui-transition inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[#F4F0E8]/15 bg-[#0D1321] px-3 py-2 text-xs text-[#B5B1A7] hover:text-[#F4F0E8]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Обзор</span>
                  </button>
                </div>
              </div>

              {/* Explicit Live Request Failure Disclosure */}
              {currentLive.status === "error" && (
                <div
                  data-testid="live-audit-error-banner"
                  role="alert"
                  className="mt-3 flex flex-col justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 sm:flex-row sm:items-center"
                >
                  <div>
                    <strong className="font-semibold text-rose-100">
                      Live-запрос аудитора не удался:{" "}
                    </strong>
                    <span>{currentLive.error || "не удалось связаться с /api/audit/live"}. </span>
                    <span className="text-rose-200/85">
                      Ниже показан сохранённый отчёт с пометкой «Запись прогона».
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void syncLiveChecks(version)}
                    className="shrink-0 rounded-lg border border-rose-300/40 bg-[#0D1321] px-3 py-1 font-mono text-[11px] font-semibold text-rose-200 hover:border-rose-200"
                  >
                    Повторить live
                  </button>
                </div>
              )}

              {/* Explicit 4-Status Metrics Bar */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[#F4F0E8]/10 pt-4 sm:grid-cols-4">
                <div className="rounded-xl border border-emerald-500/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-emerald-300">Прошло</p>
                  <p
                    data-testid="count-passed"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-emerald-400"
                  >
                    {summary.passed} / {summary.total}
                  </p>
                </div>
                <div className="rounded-xl border border-[#FFB45B]/30 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-[#FFB45B]">
                    Подтверждена проблема
                  </p>
                  <p
                    data-testid="count-confirmed"
                    className="mt-0.5 font-display text-2xl font-bold tabular-nums text-[#FFB45B]"
                  >
                    {summary.confirmed_issue}
                  </p>
                </div>
                <div className="rounded-xl border border-sky-400/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-sky-300">Требует проверки</p>
                  <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-sky-300">
                    {summary.needs_review}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-400/25 bg-[#0D1321] px-3.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase text-rose-300">
                    Проверка не завершилась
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
              aria-label="Разделы аудита перед релизом"
              className="flex flex-wrap gap-2 rounded-2xl border border-[#F4F0E8]/12 bg-[#151D30] p-1.5"
            >
              {(
                [
                  { id: "logic", label: "Логика · Запись прогона" },
                  {
                    id: "security",
                    label:
                      currentLive.status === "live"
                        ? "Уязвимости · Live"
                        : "Уязвимости · Запись прогона",
                  },
                  {
                    id: "params",
                    label:
                      currentLive.status === "live"
                        ? "Параметры · Live"
                        : "Параметры · Запись прогона",
                  },
                ] as const
              ).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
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
                        alt={`Скриншот стенда ${version} после отправки заявки`}
                        width={1280}
                        height={800}
                        className="h-full w-full object-cover"
                        priority
                      />

                      {/* Highlight Zone Around [data-stand-banner='submitted'] */}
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

                      {/* Amber Pin Above Confirmation Banner */}
                      <button
                        type="button"
                        onClick={() => setPinExpanded((v) => !v)}
                        aria-expanded={pinExpanded}
                        style={{
                          left: `${pinBox.leftPct}%`,
                          top: `${pinBox.topPct}%`,
                        }}
                        className="auditor-ui-transition absolute z-20 inline-flex min-h-[34px] translate-x-2 -translate-y-[115%] items-center gap-1.5 rounded-full border border-[#FFB45B]/80 bg-[#0D1321]/95 px-3 py-1 text-xs font-bold text-[#F4F0E8] shadow-xl hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FFB45B]"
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

                      {/* Leader Line -> Result Card on Bottom-Left (Keeps Form 100% Clear) */}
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

                      {/* Floating Card: Ожидали 1 заявку · Сохранено 0 / 1 */}
                      <div className="absolute bottom-4 left-4 z-20 w-[44%] min-w-[320px] rounded-xl border border-[#FFB45B]/55 bg-[#0D1321]/95 p-4 text-[#F4F0E8] shadow-2xl backdrop-blur-md">
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={logicCheck.status} />
                          <span className="font-mono text-[10.5px] text-[#8E8B82]">
                            {logicCheck.evidence.route}
                          </span>
                        </div>
                        <p
                          data-testid="logic-headline-desktop"
                          className="mt-2 font-display text-lg font-bold text-[#F4F0E8]"
                        >
                          {logicCheck.actual}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-[#D8D3C9]">
                          {logicCheck.impact}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleToggleVersion}
                            className="auditor-ui-transition inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#FFB45B] px-3 py-1 text-xs font-bold text-[#101625] hover:bg-[#ffc37a]"
                          >
                            <span>
                              {isFixed
                                ? "Вернуть исходную версию"
                                : "Проверить исправленную версию"}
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
                        Запись прогона
                      </span>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      <div className="flex items-center gap-2 rounded-xl border-2 border-emerald-500 bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-900">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                        <span>Заявка отправлена</span>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        <p>Имя: Алия Серикова</p>
                        <p>Email: demo@kaspianflow.example</p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#FFB45B]/50 bg-[#151D30] p-4">
                    <StatusBadge status={logicCheck.status} />
                    <p
                      data-testid="logic-headline-mobile"
                      className="mt-2 font-display text-lg font-bold text-[#F4F0E8]"
                    >
                      {logicCheck.actual}
                    </p>
                    <p className="mt-1 text-xs text-[#D8D3C9]">{logicCheck.impact}</p>
                    <button
                      type="button"
                      onClick={handleToggleVersion}
                      className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#FFB45B] px-4 py-2 text-xs font-bold text-[#101625]"
                    >
                      <span>
                        {isFixed ? "Вернуть исходную версию" : "Проверить исправленную версию"}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Explicit Sequence Under Card + Safe Storage Proof */}
                <div className="rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-4 sm:p-5">
                  <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#FFB45B]">
                    Форма отправлена → сайт показал успех → серверная запись проверена
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    {(logicCheck.evidence.traceSteps ?? []).map((step, i) => (
                      <div
                        key={step}
                        className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3 text-xs"
                      >
                        <span className="font-mono text-[10px] font-bold text-[#FFB45B]">
                          ШАГ 0{i + 1}
                        </span>
                        <p className="mt-1 leading-relaxed text-[#E3DFD6]">{step}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-col justify-between gap-2 rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3 text-xs sm:flex-row sm:items-center">
                    <div>
                      <span className="font-semibold text-[#F4F0E8]">Предлагаемая правка: </span>
                      <span className="text-[#B5B1A7]">{logicCheck.suggestedFix}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#FFB45B]">
                      storage.leads.length === {logicCheck.evidence.storageResult?.actualCount}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* TAB 2: SECURITY (SOURCE API + LOCKFILE ADVISORY) */}
            {activeTab === "security" && (
              <section className="grid gap-4 lg:grid-cols-12">
                <div className="space-y-2.5 lg:col-span-5">
                  {securityChecks.map((item) => {
                    const active = selectedSecurity?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedSecurityId(item.id)}
                        className={`auditor-ui-transition w-full rounded-2xl border p-4 text-left ${
                          active
                            ? "border-[#FFB45B] bg-[#151D30]"
                            : "border-[#F4F0E8]/12 bg-[#151D30]/60 hover:border-[#F4F0E8]/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={item.status} />
                          <span className="font-mono text-[10px] text-[#8E8B82]">
                            {item.evidence.filePath}
                          </span>
                        </div>
                        <p className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                          {item.title}
                        </p>
                        <p className="mt-1 text-xs text-[#B5B1A7]">{item.actual}</p>
                      </button>
                    );
                  })}
                </div>

                {selectedSecurity && (
                  <div className="space-y-4 rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-5 lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={selectedSecurity.status} />
                      <span className="font-mono text-xs text-[#FFB45B]">
                        {selectedSecurity.evidence.filePath}
                        {selectedSecurity.evidence.lineRange
                          ? `:${selectedSecurity.evidence.lineRange}`
                          : ""}
                      </span>
                    </div>

                    <div className="grid gap-3 text-xs sm:grid-cols-2">
                      <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">Ожидалось</p>
                        <p className="mt-1 text-[#E3DFD6]">{selectedSecurity.expected}</p>
                      </div>
                      <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">Фактически</p>
                        <p className="mt-1 text-[#F4F0E8]">{selectedSecurity.actual}</p>
                      </div>
                    </div>

                    {selectedSecurity.evidence.codeSnippet && (
                      <div>
                        <p className="mb-1.5 font-mono text-[10px] uppercase text-[#8E8B82]">
                          Фрагмент кода / lockfile-фида
                        </p>
                        <pre className="overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3.5 font-mono text-[11px] leading-relaxed text-[#E3DFD6]">
                          {selectedSecurity.evidence.codeSnippet}
                        </pre>
                      </div>
                    )}

                    <div className="space-y-2 text-xs">
                      <p className="text-[#D8D3C9]">
                        <strong className="text-[#F4F0E8]">Чем грозит: </strong>
                        {selectedSecurity.impact}
                      </p>
                      <p className="flex items-start gap-1.5 text-emerald-300">
                        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>Точная правка: </strong>
                          {selectedSecurity.suggestedFix}
                        </span>
                      </p>
                      {selectedSecurity.evidence.advisoryUrl && (
                        <a
                          href={selectedSecurity.evidence.advisoryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[#FFB45B] hover:underline"
                        >
                          <span>Бюллетень: {selectedSecurity.evidence.advisoryId}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* TAB 3: SITE PARAMETERS (HTTP HEADERS & COOKIES) */}
            {activeTab === "params" && (
              <section className="grid gap-4 lg:grid-cols-12">
                <div className="space-y-2.5 lg:col-span-5">
                  {paramChecks.map((item) => {
                    const active = selectedParam?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedParamId(item.id)}
                        className={`auditor-ui-transition w-full rounded-2xl border p-4 text-left ${
                          active
                            ? "border-[#FFB45B] bg-[#151D30]"
                            : "border-[#F4F0E8]/12 bg-[#151D30]/60 hover:border-[#F4F0E8]/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={item.status} />
                          <span className="font-mono text-[10px] text-[#8E8B82]">
                            {item.evidence.route}
                          </span>
                        </div>
                        <p className="mt-2 font-display text-sm font-bold text-[#F4F0E8]">
                          {item.title}
                        </p>
                        <p className="mt-1 text-xs text-[#B5B1A7]">{item.actual}</p>
                      </button>
                    );
                  })}
                </div>

                {selectedParam && (
                  <div className="space-y-4 rounded-2xl border border-[#F4F0E8]/14 bg-[#151D30] p-5 lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge status={selectedParam.status} />
                      <span className="font-mono text-xs text-[#FFB45B]">
                        Маршрут: {selectedParam.evidence.route}
                      </span>
                    </div>

                    <div className="grid gap-3 text-xs sm:grid-cols-2">
                      <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">Ожидалось</p>
                        <p className="mt-1 text-[#E3DFD6]">{selectedParam.expected}</p>
                      </div>
                      <div className="rounded-xl border border-[#F4F0E8]/10 bg-[#0D1321] p-3">
                        <p className="font-mono text-[10px] uppercase text-[#8E8B82]">Фактически</p>
                        <p className="mt-1 text-[#F4F0E8]">{selectedParam.actual}</p>
                      </div>
                    </div>

                    {selectedParam.evidence.headerSnippet && (
                      <div>
                        <p className="mb-1.5 font-mono text-[10px] uppercase text-[#8E8B82]">
                          Безопасный срез HTTP-заголовка ответа сервера
                        </p>
                        <pre className="overflow-x-auto rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] p-3.5 font-mono text-[11px] text-[#E3DFD6]">
                          {selectedParam.evidence.headerSnippet}
                        </pre>
                      </div>
                    )}

                    <div className="space-y-2 text-xs">
                      <p className="text-[#D8D3C9]">
                        <strong className="text-[#F4F0E8]">Объяснение: </strong>
                        {selectedParam.impact}
                      </p>
                      <p className="flex items-start gap-1.5 text-emerald-300">
                        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>Что поправить: </strong>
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
                  Полный прогон с Playwright и изолированным хранилищем:{" "}
                  <code className="rounded bg-[#0D1321] px-1.5 py-0.5 font-mono text-[#FFB45B]">
                    npm run audit:run
                  </code>
                </span>
              </div>
              <a
                href={`/stand/${version}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#FFB45B] hover:underline"
              >
                Открыть живой стенд /stand/{version} ↗
              </a>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
