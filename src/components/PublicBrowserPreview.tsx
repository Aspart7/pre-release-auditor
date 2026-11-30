"use client";

import { useEffect, useState } from "react";
import { BrowserCoverage, BrowserIssueList, BrowserMetrics, BrowserScreenshotImage } from "@/components/BrowserSiteAudit";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicBrowserResponse } from "@/lib/audit/browser-types";

const copy = {
  ru: {
    heading: "Загрузка страницы в браузере",
    loading: "Открываем страницу в Chromium и собираем ошибки…",
    noIssues: "При этой загрузке доступной части страницы ошибок браузера не зафиксировано.",
    incomplete: "Часть запросов пропущена. Ошибки ниже относятся к этому ограниченному прогону.",
    unavailable: "Браузерную проверку не удалось завершить.",
    busy: "Браузер занят. Повторите проверку через минуту.",
    scope: "Запускается для одной публичной страницы без параметров в адресе. Проверка ссылок показана отдельно.",
    notRun: "Браузерная проверка запускается после успешного ответа страницы с адресом без параметров.",
  },
  en: {
    heading: "Browser page load",
    loading: "Opening the page in Chromium and collecting errors…",
    noIssues: "No browser errors were recorded in the portion of the page that loaded.",
    incomplete: "Some requests were skipped. The results below reflect this limited run.",
    unavailable: "The browser check did not complete.",
    busy: "The browser is busy. Check again in a minute.",
    scope: "Checks one public page without URL parameters. Link results are shown separately.",
    notRun: "The browser check runs after a successful response for a URL without parameters.",
  },
} as const;

export function PublicBrowserPreview({ url, lang }: { url: string | null; lang: AuditorLang }) {
  const t = copy[lang];
  const [response, setResponse] = useState<PublicBrowserResponse | null>(null);

  useEffect(() => {
    if (!url) return;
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
        if (!controller.signal.aborted) setResponse(data);
      } catch {
        if (!controller.signal.aborted) setResponse({ ok: false, error: "browser_unavailable" });
      }
    })();
    return () => controller.abort();
  }, [url]);

  return (
    <section className="space-y-2 rounded-xl border border-[#F4F0E8]/20 bg-[#0D1321] p-4 text-sm" data-testid="public-browser-preview">
      <h3 className="text-lg font-bold">{t.heading}</h3>
      {!url ? <p className="text-[#B5B1A7]">{t.notRun}</p>
        : !response ? <p role="status">{t.loading}</p>
        : !response.ok ? <p role="status">{response.error === "busy" ? t.busy : t.unavailable}</p>
        : (
          <>
            <p className="break-all font-mono text-xs text-[#D8D3C9]">{response.page.finalAddress}</p>
            {(response.page.limited || response.page.skippedRequests > 0) && (
              <p className="text-xs text-[#FFB45B]">{t.incomplete}</p>
            )}
            <BrowserCoverage page={response.page} lang={lang} />
            {!!response.page.loadedTrustedAssets?.length && (
              <details className="rounded-lg border border-[#F4F0E8]/20 p-3 text-xs" data-testid="browser-trusted-assets">
                <summary className="cursor-pointer font-semibold">
                  {lang === "ru" ? "Загружены проверенные файлы CDN" : "Verified CDN files loaded"} · {response.page.loadedTrustedAssets.length}
                </summary>
                {response.page.loadedTrustedAssets.map((address) => <p key={address} className="mt-1 break-all font-mono">{address}</p>)}
              </details>
            )}
            <BrowserMetrics metrics={response.page.metrics} lang={lang} />
            {(response.page.screenshots?.desktop || response.page.screenshots?.mobile) && (
              <details className="rounded-lg border border-[#F4F0E8]/20 p-3 text-xs" data-testid="browser-screenshots">
                <summary className="cursor-pointer font-semibold">{lang === "ru" ? "Скриншоты страницы" : "Page screenshots"}</summary>
                <p className="mt-2 text-[#B5B1A7]">{lang === "ru"
                  ? "Мобильный кадр показывает ту же загрузку в узком окне браузера."
                  : "The mobile screenshot shows the same page load in a narrower browser viewport."}</p>
                {(["desktop", "mobile"] as const).map((device) => {
                  const shot = response.page.screenshots?.[device];
                  if (!shot) return null;
                  const label = lang === "ru" ? (device === "desktop" ? "Компьютер" : "Телефон") : (device === "desktop" ? "Desktop" : "Mobile");
                  return <figure key={device} className="mt-3">
                    <figcaption>{label} · {shot.width}×{shot.height}</figcaption>
                    <BrowserScreenshotImage image={shot} alt={label} />
                  </figure>;
                })}
              </details>
            )}
            {response.page.issues.length
              ? <BrowserIssueList issues={response.page.issues} lang={lang} />
              : <p>{response.page.status ? t.noIssues : t.unavailable}</p>}
          </>
        )}
      <p className="text-xs leading-relaxed text-[#B5B1A7]">{t.scope}</p>
    </section>
  );
}
