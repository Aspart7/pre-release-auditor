"use client";

import { useEffect, useState } from "react";
import { BrowserIssueList } from "@/components/BrowserSiteAudit";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicBrowserResponse } from "@/lib/audit/browser-types";

const copy = {
  ru: {
    heading: "Загрузка страницы в Chromium",
    loading: "Открываем страницу в реальном Chromium и собираем ошибки…",
    noIssues: "При загрузке страницы в Chromium ошибок JS и сетевых отказов не зафиксировано.",
    limitedNotice: "Достигнут лимит загрузки песочницы",
    filteredNotice: "Песочница изолировала сторонние скрипты, трекеры и фоновые API",
    skipped: "пропущено запросов",
    blockedCount: "отсечено",
    unavailable: "Браузерную проверку не удалось завершить.",
    busy: "Браузер сейчас занят другим запросом. Повторите проверку через 15–30 секунд.",
    scope: "Проверяет публичную страницу в изолированном Chromium без авторизации и отправки форм.",
    notRun: "Браузерная проверка запускается после успешного ответа HTTP 2xx.",
  },
  en: {
    heading: "Chromium page runtime",
    loading: "Opening page in headless Chromium and collecting runtime errors…",
    noIssues: "No JavaScript errors or broken network assets were recorded during page load.",
    limitedNotice: "Sandbox load limit reached",
    filteredNotice: "Sandbox isolated third-party scripts, trackers, and background APIs",
    skipped: "requests skipped",
    blockedCount: "blocked",
    unavailable: "The browser check did not complete.",
    busy: "Chromium worker is busy with another scan. Try again in 15–30 seconds.",
    scope: "Inspects one public page in sandboxed Chromium without auth or form submissions.",
    notRun: "Browser runtime check runs after a healthy HTTP 2xx response.",
  },
} as const;

export function PublicBrowserPreview({
  url,
  lang,
  externalResponse,
}: {
  url: string | null;
  lang: AuditorLang;
  externalResponse?: PublicBrowserResponse | null;
}) {
  const t = copy[lang];
  const [internalResponse, setInternalResponse] = useState<PublicBrowserResponse | null>(null);
  const managedExternally = externalResponse !== undefined;
  const response = managedExternally ? externalResponse : internalResponse;

  useEffect(() => {
    if (managedExternally || !url) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await fetch("/api/audit/browser-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(34_000)]),
        });
        const data = (await result.json()) as PublicBrowserResponse;
        if (!controller.signal.aborted) setInternalResponse(data);
      } catch {
        if (!controller.signal.aborted) setInternalResponse({ ok: false, error: "browser_unavailable" });
      }
    })();
    return () => controller.abort();
  }, [managedExternally, url]);

  return (
    <section className="space-y-2 rounded-xl border border-[#F4F0E8]/20 bg-[#0D1321] p-4 text-sm" data-testid="public-browser-preview">
      <h3 className="text-lg font-bold">{t.heading}</h3>
      {!url ? (
        <p className="text-[#B5B1A7]">{t.notRun}</p>
      ) : !response ? (
        <p role="status" className="text-[#FFB45B]">{t.loading}</p>
      ) : !response.ok ? (
        <p role="status" className="text-rose-200">{response.error === "busy" ? t.busy : t.unavailable}</p>
      ) : (
        <>
          <p className="break-all font-mono text-xs text-[#D8D3C9]">{response.page.finalAddress}</p>
          {response.page.limited ? (
            <p className="text-xs text-[#FFB45B]">
              {t.limitedNotice} ({t.skipped}: {response.page.skippedRequests})
            </p>
          ) : response.page.skippedRequests > 0 ? (
            <p className="text-xs text-sky-300">
              {t.filteredNotice} ({t.blockedCount}: {response.page.skippedRequests})
            </p>
          ) : null}
          {response.page.issues.length ? (
            <BrowserIssueList issues={response.page.issues} lang={lang} />
          ) : (
            <p className="font-medium text-emerald-300">{response.page.status ? t.noIssues : t.unavailable}</p>
          )}
        </>
      )}
      <p className="text-xs leading-relaxed text-[#B5B1A7]">{t.scope}</p>
    </section>
  );
}
