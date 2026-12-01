"use client";

import { useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Eye, EyeOff, Info, ShieldCheck, Sparkles } from "lucide-react";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { FirstScreenAuditResult, FirstScreenPin, FirstScreenPinSeverity } from "@/lib/audit/browser-types";

interface FirstScreenPinViewerProps {
  firstScreen: FirstScreenAuditResult;
  url: string;
  lang: AuditorLang;
}

const SEVERITY_STYLES: Record<
  FirstScreenPinSeverity,
  {
    box: string;
    pin: string;
    badge: string;
    labelRu: string;
    labelEn: string;
  }
> = {
  critical: {
    box: "border-rose-400 bg-rose-500/12",
    pin: "bg-rose-500 text-white border-rose-200",
    badge: "bg-rose-500/15 text-rose-300 border-rose-400/35",
    labelRu: "Критично",
    labelEn: "Critical",
  },
  warning: {
    box: "border-[#FFB45B] bg-[#FFB45B]/12",
    pin: "bg-[#FFB45B] text-[#101625] border-[#FAF6EE]",
    badge: "bg-[#FFB45B]/15 text-[#FFB45B] border-[#FFB45B]/40",
    labelRu: "Важно",
    labelEn: "Warning",
  },
  tip: {
    box: "border-sky-400 bg-sky-400/12",
    pin: "bg-sky-400 text-[#0D1321] border-sky-100",
    badge: "bg-sky-400/15 text-sky-300 border-sky-400/35",
    labelRu: "Совет",
    labelEn: "Tip",
  },
  ok: {
    box: "border-emerald-400 bg-emerald-400/10",
    pin: "bg-emerald-400 text-[#0D1321] border-emerald-100",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-400/35",
    labelRu: "Проверено",
    labelEn: "Verified",
  },
};

function SeverityIcon({ severity }: { severity: FirstScreenPinSeverity }) {
  if (severity === "critical") return <AlertCircle className="h-3.5 w-3.5 text-rose-400" />;
  if (severity === "warning") return <AlertTriangle className="h-3.5 w-3.5 text-[#FFB45B]" />;
  if (severity === "tip") return <Info className="h-3.5 w-3.5 text-sky-400" />;
  return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />;
}

export function FirstScreenPinViewer({
  firstScreen,
  url,
  lang,
}: FirstScreenPinViewerProps) {
  const en = lang === "en";
  const [selectedId, setSelectedId] = useState<string>(firstScreen.pins[0]?.id ?? "");
  const [showPins, setShowPins] = useState(true);

  const activePin: FirstScreenPin | undefined =
    firstScreen.pins.find((p) => p.id === selectedId) ?? firstScreen.pins[0];

  const scoreTone =
    firstScreen.score >= 85
      ? "text-emerald-300 border-emerald-400/35 bg-emerald-500/10"
      : firstScreen.score >= 65
        ? "text-[#FFB45B] border-[#FFB45B]/40 bg-[#FFB45B]/10"
        : "text-rose-300 border-rose-400/40 bg-rose-500/10";

  return (
    <div className="space-y-4" data-testid="first-screen-pin-viewer">
      {/* Compact Metadata & Quick Metrics Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#F4F0E8]/12 bg-[#0D1321] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono font-bold ${scoreTone}`}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {en ? "First-Screen UX:" : "Первый экран:"} {firstScreen.score} / 100
            </span>
          </span>
          <span className="rounded-lg border border-[#F4F0E8]/12 bg-[#151D30] px-2.5 py-1 font-mono text-[11px] text-[#D8D3C9]">
            {en ? "Overflow:" : "Переполнение:"}{" "}
            <strong className={firstScreen.horizontalOverflowPx > 2 ? "text-rose-300" : "text-emerald-300"}>
              {Math.round(firstScreen.horizontalOverflowPx)}px
            </strong>
          </span>
          <span className="rounded-lg border border-[#F4F0E8]/12 bg-[#151D30] px-2.5 py-1 font-mono text-[11px] text-[#D8D3C9]">
            CTAs: {firstScreen.metrics.ctaCountAboveFold} · {en ? "Inputs:" : "Поля:"}{" "}
            {firstScreen.metrics.formFieldsAboveFold}
          </span>
          {!firstScreen.captureComplete ? (
            <span
              title={
                en
                  ? "Reached the 48-request / 12 MB / 12s sandbox safety cap during capture."
                  : "Во время захвата достигнут защитный лимит песочницы (48 запросов / 12 МБ / 12 с)."
              }
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 font-mono text-[10.5px] text-amber-200"
            >
              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
              <span>
                {en
                  ? `Sandbox limit reached (${firstScreen.skippedRequests} skipped)`
                  : `Достигнут лимит песочницы (пропущено ${firstScreen.skippedRequests})`}
              </span>
            </span>
          ) : firstScreen.skippedRequests > 0 ? (
            <span
              title={
                en
                  ? "Third-party scripts, trackers, WebSockets, and background APIs are intentionally blocked for SSRF & isolation."
                  : "Сторонние скрипты, трекеры, WebSocket и фоновые API намеренно блокируются для защиты от SSRF."
              }
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1 font-mono text-[10.5px] text-sky-200"
            >
              <ShieldCheck className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
              <span>
                {en
                  ? `Sandbox: ${firstScreen.skippedRequests} third-party/API blocked`
                  : `Песочница: отсечено ${firstScreen.skippedRequests} сторонних/API`}
              </span>
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setShowPins((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#F4F0E8]/18 bg-[#151D30] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#E3DFD6] transition hover:border-[#FFB45B]"
        >
          {showPins ? <EyeOff className="h-3.5 w-3.5 text-[#FFB45B]" /> : <Eye className="h-3.5 w-3.5 text-emerald-400" />}
          <span>
            {showPins
              ? en
                ? "Clean screenshot"
                : "Чистый снимок"
              : en
                ? "Show pins"
                : "Показать пины"}
          </span>
        </button>
      </div>

      {/* Main Split View: Real Chromium 1280x800 Screenshot + Synchronized Pin List */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-[#F4F0E8]/20 bg-[#0D1321] shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-[#F4F0E8]/10 bg-[#151D30] px-3.5 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-400" />
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400" />
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" />
                <span className="ml-2 truncate font-mono text-[11px] text-[#B5B1A7]">
                  {url}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[#8E8B82]">
                Chromium 1280×800
              </span>
            </div>

            <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0D1321]">
              {/* Real runtime data URI JPEG captured by Chromium in Playwright */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={firstScreen.screenshotDataUrl}
                alt={en ? `1280x800 Chromium capture of ${url}` : `Снимок 1280x800 сайта ${url}`}
                className="h-full w-full object-cover object-top"
              />

              {showPins && (
                <>
                  <div className="pointer-events-none absolute inset-0 bg-[#0D1321]/8" />
                  {firstScreen.pins.map((pin, idx) => {
                    const isSelected = activePin?.id === pin.id;
                    const st = SEVERITY_STYLES[pin.severity];
                    // Place pin badge right above/outside top-left corner so inner CTA/H1 text stays 100% readable
                    const topPos = pin.yPct < 5 ? "top-1" : "-top-3";
                    const leftPos = pin.xPct < 4 ? "left-1" : "-left-2.5";
                    return (
                      <div
                        key={pin.id}
                        style={{
                          left: `${pin.xPct}%`,
                          top: `${pin.yPct}%`,
                          width: `${pin.wPct}%`,
                          height: `${pin.hPct}%`,
                        }}
                        className={`pointer-events-none absolute rounded-lg border-2 transition-all duration-150 ${
                          st.box
                        } ${isSelected ? "opacity-100 ring-2 ring-white/80" : "opacity-65"}`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedId(pin.id)}
                          aria-label={`${idx + 1}. ${en ? pin.titleEn : pin.titleRu}`}
                          aria-pressed={isSelected}
                          className={`pointer-events-auto absolute ${leftPos} ${topPos} inline-flex h-6 w-6 items-center justify-center rounded-full border-2 font-mono text-[11px] font-extrabold shadow-lg transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                            st.pin
                          } ${isSelected ? "scale-110 ring-2 ring-white/80" : ""}`}
                        >
                          {idx + 1}
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2.5 lg:col-span-5">
          {firstScreen.pins.map((pin, idx) => {
            const isSelected = activePin?.id === pin.id;
            const st = SEVERITY_STYLES[pin.severity];
            const title = en ? pin.titleEn : pin.titleRu;
            const detail = en ? pin.detailEn : pin.detailRu;
            const fix = en ? pin.fixEn : pin.fixRu;
            const isOk = pin.severity === "ok";

            return (
              <div
                key={pin.id}
                className={`rounded-xl border transition-colors ${
                  isSelected
                    ? "border-[#FFB45B]/60 bg-[#0D1321] shadow-md"
                    : "border-[#F4F0E8]/12 bg-[#0D1321]/65 hover:border-[#F4F0E8]/28"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(pin.id)}
                  className="flex w-full items-start justify-between gap-2.5 p-3 text-left"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${st.pin}`}
                    >
                      {idx + 1}
                    </span>
                    <span className="min-w-0 text-xs font-bold leading-snug text-[#F4F0E8] sm:text-sm">
                      {title}
                    </span>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${st.badge}`}
                  >
                    <SeverityIcon severity={pin.severity} />
                    <span>{en ? st.labelEn : st.labelRu}</span>
                  </span>
                </button>

                {isSelected && (
                  <div className="space-y-2 border-t border-[#F4F0E8]/10 px-3 pb-3 pt-2 text-xs">
                    <p className="leading-relaxed text-[#D8D3C9]">{detail}</p>
                    <div
                      className={`rounded-lg border px-2.5 py-2 text-[#E3DFD6] ${
                        isOk
                          ? "border-emerald-500/25 bg-emerald-500/8"
                          : "border-[#FFB45B]/30 bg-[#FFB45B]/8"
                      }`}
                    >
                      {isOk ? (
                        <span className="mr-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          {en ? "Verified:" : "Подтверждено:"}
                        </span>
                      ) : (
                        <span className="mr-1.5 font-mono text-[10px] font-bold uppercase text-[#FFB45B]">
                          {en ? "Fix:" : "Как исправить:"}
                        </span>
                      )}
                      <span>{fix}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
