"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { BrowserApiResponse, BrowserAuditError, BrowserIssue, BrowserIssueKind, BrowserLoadMetrics, BrowserPageResult, BrowserProof, BrowserScreenshot, BrowserSkipReason } from "@/lib/audit/browser-types";

const copy = {
  ru: {
    heading: "Проверка сайта в браузере",
    intro: "Браузер открывает страницы сайта и ищет ошибки JavaScript, загрузки и внутренних переходов.",
    address: "Стартовая страница сайта",
    prepare: "Подготовить проверку",
    scope: "Можно запустить для сайта, которым вы управляете. Покрытие строится по внутренним ссылкам на подтверждённом домене.",
    download: "Скачать файл подтверждения",
    publish: "Разместите файл по этому адресу на своём сайте, затем запустите проверку.",
    start: "Подтвердить и запустить",
    wait: "Проверяем страницы…",
    resume: "Продолжить обход",
    pause: "Приостановить после текущих страниц",
    reset: "Сбросить отчёт",
    results: "Браузерный отчёт",
    scanned: "Открыто страниц",
    queued: "В очереди",
    found: "Найдено проблем",
    done: "Доступные внутренние переходы в очереди закончились.",
    more: "Можно продолжить с оставшихся страниц.",
    hint: "Открываем публичные страницы без входа. Внешние ресурсы, параметры ссылок и отправка форм пропускаются.",
    from: "Переход со страницы",
    direct: "Стартовая страница",
    review: "Требуют подтверждения",
    limited: "Сработал лимит загрузки. Часть ресурсов осталась за пределами проверки.",
    noFindings: "В этом прогоне сбои не зафиксированы.",
    noResponse: "Ответ страницы не получен",
    errors: {
      invalid_url: "Проверьте адрес и попробуйте снова.",
      restricted_url: "Для браузерной проверки нужна публичная HTTPS-страница без параметров в адресе.",
      proof_missing: "Файл подтверждения недоступен или изменён. Проверьте адрес файла и повторите.",
      busy: "Браузер занят. Очередь сохранена, можно продолжить через минуту.",
      browser_unavailable: "Браузерный запуск не завершился. Попробуйте продолжить.",
    },
  },
  en: {
    heading: "Check a site in a browser",
    intro: "Open pages in a browser to find JavaScript errors, failed resources, and broken internal navigation.",
    address: "Starting page",
    prepare: "Set up a browser check",
    scope: "Use a site you control. Coverage follows internal links on the verified domain.",
    download: "Download verification file",
    publish: "Publish the file at this address on your site, then start the check.",
    start: "Verify and start",
    wait: "Opening pages…",
    resume: "Continue checking",
    pause: "Pause after the current pages",
    reset: "Reset report",
    results: "Browser report",
    scanned: "Pages opened",
    queued: "Queued",
    found: "Issues found",
    done: "The queue of reachable internal links is empty.",
    more: "You can continue from the remaining pages.",
    hint: "Checks public pages without a login. External resources, link parameters, and form submissions are skipped.",
    from: "Linked from",
    direct: "Starting page",
    review: "Need confirmation",
    limited: "The load limit was reached. Some resources were outside the check.",
    noFindings: "No failures were recorded in this run.",
    noResponse: "No page response received",
    errors: {
      invalid_url: "Check the address and try again.",
      restricted_url: "Enter a public HTTPS page without query parameters for a browser check.",
      proof_missing: "The verification file is missing or has changed. Check its address and try again.",
      busy: "The browser is busy. Your queue is saved. Try continuing in a minute.",
      browser_unavailable: "The browser run did not complete. Try continuing.",
    },
  },
} satisfies Record<AuditorLang, { [key: string]: unknown; errors: Record<BrowserAuditError, string> }>;

const issueCopy: Record<AuditorLang, Record<BrowserIssueKind, [string, string]>> = {
  ru: {
    navigation_http: ["Переход вернул ошибку", "Исправьте адрес ссылки или восстановите страницу. При ошибке 5xx проверьте логи этого маршрута."],
    navigation_failed: ["Браузер не смог открыть страницу", "Откройте этот адрес в обычном браузере и проверьте, успевает ли сервер вернуть страницу."],
    resource_http: ["Файл или запрос вернул ошибку", "Проверьте путь и публикацию файла или ответ API по этому адресу."],
    resource_failed: ["Ресурс не загрузился", "Проверьте, откуда запрашивается ресурс и отвечает ли его сервер вовремя."],
    javascript: ["Ошибка JavaScript", "Откройте консоль на этой странице. Найдите указанную ошибку и проверьте скрипт и его зависимости."],
    console: ["Сообщение об ошибке в консоли", "Сверьте сообщение с разработчиком страницы и проверьте указанный участок кода."],
    csp: ["Сообщение политики загрузки (CSP)", "Сверьте указанную директиву и адрес ресурса с политикой страницы."],
    mixed_content: ["Сообщение о смешанном содержимом", "Проверьте адрес HTTP-ресурса и укажите HTTPS, если ресурс поддерживает его."],
  },
  en: {
    navigation_http: ["Navigation returned an error", "Update the link or restore its destination. For a 5xx response, check that route’s server logs."],
    navigation_failed: ["The browser could not open the page", "Open the URL in your browser and check whether the server responds in time."],
    resource_http: ["A file or request returned an error", "Check the file path and deployment, or inspect the API response at this address."],
    resource_failed: ["A resource did not load", "Check where the resource is requested and whether its server responds in time."],
    javascript: ["JavaScript error", "Open this page’s console, find the error, and inspect the script and its dependencies."],
    console: ["Console error message", "Review the message and the indicated script."],
    csp: ["Content Security Policy event", "Review the indicated directive and resource against the page’s policy."],
    mixed_content: ["Mixed content message", "Check the HTTP resource URL and use HTTPS where it is available."],
  },
};

export function BrowserScreenshotImage({ image, alt }: { image: BrowserScreenshot; alt: string }) {
  return <Image className="mt-2 h-auto max-w-full rounded border border-white/15"
    src={"data:image/webp;base64," + image.data} width={image.width} height={image.height} alt={alt} />;
}

export function BrowserIssueList({ issues, lang }: { issues: BrowserIssue[]; lang: AuditorLang }) {
  return issues.map((issue, index) => {
    const [title, fix] = issueCopy[lang][issue.kind];
    return (
      <div key={index} className="space-y-1 rounded-lg border border-amber-300/30 p-2">
        <p className="font-bold text-[#FFB45B]">{title}{issue.status ? " · HTTP " + issue.status : ""}</p>
        <p className="break-all font-mono text-xs">{issue.address}{issue.detail ? " · " + issue.detail : ""}</p>
        <p>{issue.unavailableDependency
          ? lang === "ru"
            ? "Требует подтверждения. В сообщении указан пропущенный скрипт или его зависимость."
            : "Needs confirmation. The message refers to a skipped script or its dependency."
          : issue.requiresConfirmation
          ? lang === "ru"
            ? "Требует подтверждения. Часть запросов была пропущена. Сначала проверьте, повторяется ли сообщение при обычной загрузке."
            : "Needs confirmation. Some requests were skipped. Check whether the message repeats in a normal browser load."
          : issue.observedInPartialLoad
          ? lang === "ru"
            ? "Наблюдение при неполной загрузке. Связь с пропущенными запросами пока не установлена."
            : "Observed during partial loading. No connection to a skipped request was established."
          : fix}</p>
        {issue.unavailableDependency && <p className="break-all font-mono text-xs">{issue.unavailableDependency}</p>}
        {issue.screenshot && (
          <details className="pt-1">
            <summary className="cursor-pointer">{lang === "ru" ? "Кадр при ошибке" : "Screenshot at the error"}</summary>
            <BrowserScreenshotImage image={issue.screenshot} alt={title} />
          </details>
        )}
      </div>
    );
  });
}

const skipLabels: Record<AuditorLang, Record<BrowserSkipReason, string>> = {
  ru: {
    outside_origin: "Другой домен или протокол",
    credentials: "Учётные данные в адресе",
    method: "Запрос вне режима чтения",
    navigation_scope: "Переход вне области проверки",
    request_type: "Тип запроса не входит в этот режим",
    action_path: "Адрес действия исключён",
    request_budget: "Лимит числа запросов",
    byte_budget: "Лимит объёма загрузки",
    deadline: "Лимит времени",
    resource_size: "Лимит размера ответа",
    redirect_scope: "Перенаправление вне области проверки",
    download: "Скачивание файла",
    websocket: "Соединение WebSocket",
    address_unavailable: "Не удалось подтвердить публичный адрес",
    asset_integrity: "Содержимое CDN не совпало с проверенной версией",
  },
  en: {
    outside_origin: "Different origin",
    credentials: "Credentials in the URL",
    method: "Outside read-only scope",
    navigation_scope: "Navigation outside scope",
    request_type: "Request type outside this mode",
    action_path: "Action URL excluded",
    request_budget: "Request count limit",
    byte_budget: "Download size limit",
    deadline: "Time limit",
    resource_size: "Response size limit",
    redirect_scope: "Redirect outside scope",
    download: "File download",
    websocket: "WebSocket connection",
    address_unavailable: "Could not verify the public address",
    asset_integrity: "The CDN content did not match the verified version",
  },
};

export function BrowserCoverage({ page, lang }: { page: BrowserPageResult; lang: AuditorLang }) {
  if (!page.skippedRequests) return null;
  const details = page.skippedDetails ?? [];
  const reasons = Object.entries(page.skippedByReason ?? {}) as [BrowserSkipReason, number][];
  const ru = lang === "ru";
  return (
    <details className="rounded-lg border border-[#F4F0E8]/20 p-3 text-xs text-[#D8D3C9]" data-testid="browser-skip-details">
      <summary className="cursor-pointer font-semibold">
        {ru ? "Пропущенные запросы" : "Skipped requests"} · {page.skippedRequests}
      </summary>
      <ul className="mt-2 space-y-1" aria-label={ru ? "Количество по причинам" : "Count by reason"}>
        {reasons.map(([reason, count]) => <li key={reason}>{skipLabels[lang][reason]} · {count}</li>)}
      </ul>
      {details.length < page.skippedRequests && (
        <p className="mt-2">{ru ? "Показано" : "Shown"} {details.length} / {page.skippedRequests}</p>
      )}
      <ul className="mt-2 divide-y divide-white/10">
        {details.map((item, index) => (
          <li key={index} className="py-2">
            <p className="font-semibold">{skipLabels[lang][item.reason]} · {item.method} · {item.type}</p>
            {item.address && <p className="break-all font-mono">{item.address}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function BrowserMetrics({ metrics, lang }: { metrics?: BrowserLoadMetrics; lang: AuditorLang }) {
  if (!metrics) return null;
  const ru = lang === "ru";
  const units = ru ? " мс" : " ms";
  return (
    <div className="rounded-lg border border-[#F4F0E8]/20 p-3 text-xs text-[#D8D3C9]" data-testid="browser-metrics">
      <p className="font-semibold">{ru ? "Метрики этого прогона" : "Metrics from this run"}</p>
      <p className="mt-1">
        LCP {metrics.lcpMs === null ? "—" : metrics.lcpMs + units} · CLS {metrics.cls ?? "—"} · {ru ? "Долгие задачи" : "Long tasks"} {metrics.longTasks ?? "—"}
      </p>
      <p className="mt-1 text-[#B5B1A7]">{ru ? "Окно наблюдения" : "Observation window"} {metrics.sampleMs}{units}</p>
    </div>
  );
}

type Entry = { path: string; from: string | null };
type Row = BrowserPageResult & { from: string | null };
type Scope = { origin: string; initialPath: string; proof: BrowserProof };
const PAGES_PER_WAVE = 24;
const MAX_QUEUE = 2000;

async function send(payload: Record<string, unknown>): Promise<BrowserApiResponse> {
  try {
    const response = await fetch("/api/audit/browser", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(48_000),
    });
    return await response.json() as BrowserApiResponse;
  } catch {
    return { ok: false, error: "browser_unavailable" };
  }
}

export function BrowserSiteAudit({ lang, initialUrl }: { lang: AuditorLang; initialUrl: string }) {
  const t = copy[lang];
  const [draft, setDraft] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [queued, setQueued] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<BrowserAuditError | null>(null);
  const [overflow, setOverflow] = useState(false);
  const frontier = useRef<Entry[]>([]);
  const known = useRef(new Set<string>());
  const running = useRef(false);
  const pause = useRef(false);

  useEffect(() => () => { pause.current = true; }, []);

  async function prepare() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setOverflow(false);
    const result = await send({ mode: "prepare", url: draft ?? initialUrl });
    if (result.ok && "proof" in result) {
      setScope(result);
      setRows([]);
      frontier.current = [{ path: result.initialPath, from: null }];
      known.current = new Set([result.initialPath]);
      setQueued(1);
    } else {
      setError(result.ok ? "browser_unavailable" : result.error);
    }
    running.current = false;
    setBusy(false);
  }

  async function run() {
    if (!scope || running.current || !frontier.current.length) return;
    running.current = true;
    pause.current = false;
    setBusy(true);
    setError(null);
    for (let processed = 0; processed < PAGES_PER_WAVE && frontier.current.length && !pause.current;) {
      const batch = frontier.current.slice(0, 2);
      const response = await send({
        mode: "run", url: scope.origin, token: scope.proof.token, paths: batch.map((entry) => entry.path),
      });
      if (!response.ok || !("pages" in response) || response.pages.length !== batch.length) {
        setError(response.ok ? "browser_unavailable" : response.error);
        break;
      }
      frontier.current.splice(0, batch.length);
      for (const page of response.pages) {
        for (const next of page.links) {
          if (known.current.has(next)) continue;
          if (frontier.current.length >= MAX_QUEUE) {
            setOverflow(true);
            break;
          }
          known.current.add(next);
          frontier.current.push({ path: next, from: page.path });
        }
      }
      setRows((previous) => [...previous, ...response.pages.map((page) => ({
        ...page, from: batch.find((entry) => entry.path === page.path)?.from ?? null,
      }))]);
      setQueued(frontier.current.length);
      processed += batch.length;
    }
    running.current = false;
    setBusy(false);
  }

  const inputId = "browser-site-url";
  const observed = rows.flatMap((row) => row.issues);
  const reviewCount = observed.filter((issue) => issue.requiresConfirmation || issue.observedInPartialLoad).length;
  const action = "min-h-11 rounded-xl bg-[#FFB45B] px-4 py-2 text-sm font-bold text-[#101625] disabled:opacity-50";
  return (
    <details className="rounded-2xl border border-[#F4F0E8]/20 bg-[#0D1321] p-5" data-testid="browser-audit">
      <summary className="cursor-pointer font-display text-lg font-bold">{t.heading}</summary>
      <div className="mt-4 space-y-3 text-sm">
        <p>{t.intro}</p>
        <p className="text-[#B5B1A7]">{t.scope}</p>
        {!scope ? (
          <div className="flex flex-col gap-2 sm:max-w-xl">
            <label className="font-semibold" htmlFor={inputId}>{t.address}</label>
            <input className="min-h-11 rounded-xl border border-[#F4F0E8]/20 bg-[#151D30] px-3 outline-none focus:border-[#FFB45B]" id={inputId}
              inputMode="url" autoComplete="url" maxLength={2048} placeholder="https://example.com" value={draft ?? initialUrl}
              onChange={(event) => setDraft(event.target.value)} />
            <button className={action} type="button" disabled={busy || !(draft ?? initialUrl).trim()} onClick={prepare}>{busy ? t.wait : t.prepare}</button>
          </div>
        ) : (
          <div className="space-y-3">
            <p>{t.publish}</p>
            <p className="break-all font-mono text-xs text-[#B5B1A7]">{scope.origin + scope.proof.path}</p>
            <a download={scope.proof.name} href={"data:text/plain;charset=utf-8," + encodeURIComponent(scope.proof.content + "\n")}
              className="inline-flex text-sm font-semibold text-[#FFB45B] underline underline-offset-4">{t.download}</a>
            <div className="flex flex-wrap gap-2">
              <button className={action} type="button" disabled={busy || !queued} onClick={run}>{busy ? t.wait : rows.length ? t.resume : t.start}</button>
              {busy ? <button type="button" className="min-h-11 rounded-xl border border-[#F4F0E8]/20 px-3" onClick={() => { pause.current = true; }}>{t.pause}</button>
                : <button type="button" className="min-h-11 rounded-xl border border-[#F4F0E8]/20 px-3" onClick={() => { setScope(null); setRows([]); setError(null); setQueued(0); }}>{t.reset}</button>}
            </div>
          </div>
        )}
        {error && <p role="alert" className="rounded-lg bg-rose-400/10 p-3 text-rose-200">{t.errors[error]}</p>}
        <p className="text-xs leading-relaxed text-[#B5B1A7]">{t.hint}</p>
        {rows.length > 0 && (
          <section className="space-y-3 border-t border-[#F4F0E8]/15 pt-4" data-testid="browser-audit-results">
            <h3 className="text-lg font-bold">{t.results}</h3>
            <p role="status" className="text-sm text-[#D8D3C9]">
              {t.scanned} {rows.length} · {t.queued} {queued} · {t.found} {observed.length - reviewCount}
              {reviewCount > 0 ? " · " + t.review + " " + reviewCount : ""}
            </p>
            {!busy && <p className="text-sm">{queued ? t.more : !overflow && t.done}</p>}
            {overflow && <p className="text-xs text-[#B5B1A7]">{t.limited}</p>}
            {rows.map((row) => (
              <article key={row.path} className="space-y-1 rounded-xl border border-[#F4F0E8]/15 bg-[#151D30] p-3">
                <p className="break-all font-semibold">{row.finalAddress}</p>
                <p className="break-all text-xs text-[#B5B1A7]">{row.from ? t.from + " " + row.from : t.direct} · {row.status ? "HTTP " + row.status : t.noResponse}</p>
                <BrowserCoverage page={row} lang={lang} />
                <BrowserMetrics metrics={row.metrics} lang={lang} />
                {row.limited && <p className="text-xs text-[#B5B1A7]">{t.limited}</p>}
                {!row.issues.length && <p className="text-xs text-[#B5B1A7]">{t.noFindings}</p>}
                <BrowserIssueList issues={row.issues} lang={lang} />
              </article>
            ))}
          </section>
        )}
      </div>
    </details>
  );
}
