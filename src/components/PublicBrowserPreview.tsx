"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { BrowserIssueList } from "@/components/BrowserSiteAudit";
import type { AuditorLang } from "@/lib/audit/i18n";
import { BROWSER_AUDIT_STAGES, type BrowserAuditStage, type BrowserIssue, type BrowserProgressEvent, type BrowserScreenshot, type PublicBrowserResponse } from "@/lib/audit/browser-types";

const copy = {
  ru: {
    heading: "Ошибки JavaScript",
    stage: ["Открытие страницы", "Загрузка доступных ресурсов", "Сбор ошибок и проверка разметки", "Скриншоты"],
    done: "готово",
    active: "в работе",
    queued: "ожидает",
    skipped: "не завершено",
    retry: "Повторить",
    busy: "Браузер занят. Повторите через минуту.",
    unavailable: "Браузерную проверку не удалось завершить. Данные ответа сервера доступны ниже.",
    timeout: "Страница слишком долго загружалась в браузере. Можно повторить проверку.",
    notRun: "Проверка в браузере пропущена. Для неё нужен успешный ответ HTML-страницы без параметров.",
    empty: "За время наблюдения ошибок JavaScript не обнаружено.",
    partial: "Загрузка была частичной. Пропущено запросов",
    unverified: "Требует подтверждения после полной загрузки",
    shots: "Скриншоты страницы",
    shotViews: ["Компьютер", "Мобильное окно"] as const,
    seconds: "с",
  },
  en: {
    heading: "JavaScript errors",
    stage: ["Opening the page", "Loading available resources", "Collecting errors and checking markup", "Screenshots"],
    done: "done",
    active: "in progress",
    queued: "queued",
    skipped: "incomplete",
    retry: "Retry",
    busy: "The browser is busy. Try again in a minute.",
    unavailable: "The browser check could not finish. The server response is still available below.",
    timeout: "The page took too long to load in the browser. You can retry the check.",
    notRun: "The browser check was skipped. It requires a successful HTML response without URL parameters.",
    empty: "No JavaScript errors were observed during this run.",
    partial: "The page loaded partially. Skipped requests",
    unverified: "Confirm after a complete load",
    shots: "Page screenshots",
    shotViews: ["Desktop", "Mobile viewport"] as const,
    seconds: "s",
  },
} as const;

export function usePublicBrowserRun(url: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ attempt: number; data: PublicBrowserResponse; timedOut?: boolean } | null>(null);
  const [completed, setCompleted] = useState<BrowserAuditStage[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const started = performance.now();
    const tick = () => setElapsedMs(Math.round(performance.now() - started));
    const timer = window.setInterval(tick, 250);
    void (async () => {
      try {
        const reply = await fetch("/api/audit/browser-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
          body: JSON.stringify({ url }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(34_000)]),
        });
        if (!reply.headers.get("content-type")?.includes("application/x-ndjson") || !reply.body) {
          const data = await reply.json() as PublicBrowserResponse;
          if (!controller.signal.aborted) setResponse({ attempt, data });
          return;
        }
        const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending = "";
        try {
          while (!controller.signal.aborted) {
            const next = await reader.read();
            if (next.done) break;
            pending += next.value;
            let newline = pending.indexOf("\n");
            while (newline !== -1) {
              const event = JSON.parse(pending.slice(0, newline)) as BrowserProgressEvent;
              pending = pending.slice(newline + 1);
              newline = pending.indexOf("\n");
              if ("stage" in event) {
                setCompleted((previous) => previous.includes(event.stage) ? previous : [...previous, event.stage]);
              } else {
                setResponse({ attempt, data: event.result });
                return;
              }
            }
          }
          if (!controller.signal.aborted) setResponse({ attempt, data: { ok: false, error: "browser_unavailable" } });
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      } catch (cause) {
        if (!controller.signal.aborted) setResponse({
          attempt, data: { ok: false, error: "browser_unavailable" },
          timedOut: cause instanceof Error && cause.name === "TimeoutError",
        });
      } finally {
        window.clearInterval(timer);
        if (!controller.signal.aborted) tick();
      }
    })();
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [url, attempt]);

  return {
    response: response?.attempt === attempt ? response.data : null,
    timedOut: response?.attempt === attempt && response.timedOut,
    pending: Boolean(url && response?.attempt !== attempt),
    completed,
    elapsedMs,
    retry: () => { setCompleted([]); setElapsedMs(0); setAttempt((current) => current + 1); },
  };
}

export type PublicBrowserRun = ReturnType<typeof usePublicBrowserRun>;

function Screenshot({ image, label }: { image: BrowserScreenshot; label: string }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 text-xs text-[#B5B1A7]">{label} · {image.width}×{image.height}</figcaption>
      <Image src={"data:image/webp;base64," + image.data} width={image.width} height={image.height}
        alt={label} className="h-auto w-full rounded-lg border border-white/10" />
    </figure>
  );
}

export function PublicBrowserPreview({ check, lang, issues }: { check: PublicBrowserRun; lang: AuditorLang; issues: BrowserIssue[] }) {
  const t = copy[lang];
  const page = check.response?.ok ? check.response.page : undefined;
  const incomplete = Boolean(page?.limited || page?.skippedRequests);
  const error = check.response?.ok === false ? check.response.error : null;
  const failed = error !== null;
  const activeStage = BROWSER_AUDIT_STAGES.find((stage) => !check.completed.includes(stage));
  const open = check.pending || failed || issues.length > 0;

  return (
    <details open={open} className="border-b border-white/15 py-3 text-sm" data-testid="public-browser-preview">
      <summary className="cursor-pointer font-semibold">{t.heading}{!check.pending && issues.length > 0 ? " · " + issues.length : ""}</summary>
      <div className="mt-3 space-y-3">
        {(check.pending || check.completed.length > 0) && (
          <div className="text-xs text-[#D8D3C9]" aria-busy={check.pending} data-testid="browser-progress">
            <p className="tabular-nums">{(check.elapsedMs / 1000).toFixed(1)} {t.seconds}</p>
            <ol className="mt-2 grid gap-2 sm:grid-cols-2">
              {BROWSER_AUDIT_STAGES.map((stage, index) => {
                const done = check.completed.includes(stage);
                const current = check.pending && activeStage === stage;
                return <li key={stage} aria-current={current ? "step" : undefined}>
                  <span className={done ? "text-emerald-300" : "text-[#B5B1A7]"} aria-hidden="true">{done ? "✓" : current ? "●" : "○"} </span>
                  {t.stage[index]} <span className="sr-only">{done ? t.done : current ? t.active : check.pending ? t.queued : t.skipped}</span>
                </li>;
              })}
            </ol>
          </div>
        )}
        {!check.pending && !check.response && <p>{t.notRun}</p>}
        {failed && (
          <div role="alert" className="space-y-2">
            <p>{check.timedOut ? t.timeout : error === "busy" ? t.busy : t.unavailable}</p>
            <button type="button" className="min-h-10 rounded-lg border border-white/20 px-3 font-semibold" onClick={check.retry}>{t.retry}</button>
          </div>
        )}
        {incomplete && <p className="text-amber-200">{t.partial} {page?.skippedRequests}.</p>}
        {page && (issues.length ? <>
          {incomplete && <p className="text-xs text-amber-200">{t.unverified}</p>}
          <BrowserIssueList issues={issues} lang={lang} />
        </> : <p>{t.empty}</p>)}
        {(page?.screenshots?.desktop || page?.screenshots?.mobile) && (
          <details>
            <summary className="cursor-pointer text-[#D8D3C9]">{t.shots}</summary>
            <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              {page.screenshots.desktop && <Screenshot image={page.screenshots.desktop} label={t.shotViews[0]} />}
              {page.screenshots.mobile && <Screenshot image={page.screenshots.mobile} label={t.shotViews[1]} />}
            </div>
          </details>
        )}
      </div>
    </details>
  );
}
