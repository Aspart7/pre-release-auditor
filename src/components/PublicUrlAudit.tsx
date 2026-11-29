"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Globe, LoaderCircle } from "lucide-react";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { HeaderObservation, PublicAuditErrorCode, PublicAuditResponse, PublicPageReport } from "@/lib/audit/public-page-types";

const copy = {
  ru: {
    heading: "Проверьте свой сайт перед релизом",
    intro: "Вставьте ссылку на страницу. Покажем, какой ответ она отдаёт, куда перенаправляет и какие настройки защиты видны в ответе.",
    label: "Адрес страницы",
    submit: "Проверить страницу",
    checking: "Проверяем страницу…",
    hint: "Подходит для публичных страниц HTTP и HTTPS.",
    result: "Отчёт по странице",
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
    observed: "Настройки в ответе сервера",
    formCheck: "Сохранение заявки",
    formHint: "Нужен доступ к системе, куда должна попасть тестовая заявка.",
    status: { present: "Есть в ответе", missing: "Не обнаружено", not_applicable: "Не применимо" },
    notChecked: "Не проверено",
    headers: {
      csp: ["Политика загрузки ресурсов (CSP)", "Проверьте, нужна ли странице политика для скриптов и других ресурсов."],
      hsts: ["Переход на HTTPS (HSTS)", "Добавьте HSTS после проверки, что сайт стабильно работает по HTTPS."],
      nosniff: ["Проверка типа ресурса (nosniff)", "Задайте X-Content-Type-Options: nosniff и проверьте правильность Content-Type."],
    },
    errors: {
      invalid_url: "Введите корректный адрес, например example.com.",
      restricted_url: "Доступны публичные адреса HTTP и HTTPS на стандартных портах.",
      dns_error: "Не удалось найти адрес сайта. Проверьте домен и попробуйте снова.",
      timeout: "Сайт не ответил за отведённое время. Попробуйте повторить проверку.",
      connection_error: "Не удалось получить ответ. Сайт мог отклонить запрос или его сертификат недоступен для проверки.",
      redirect_error: "Страница зацикливает запрос или отдаёт слишком много перенаправлений.",
      busy: "Слишком много проверок. Повторите через минуту.",
    },
  },
  en: {
    heading: "Check your website before launch",
    intro: "Enter a page URL to see its response, redirects, and the protection settings visible in that response.",
    label: "Page URL",
    submit: "Check page",
    checking: "Checking the page…",
    hint: "Works with public HTTP and HTTPS pages.",
    result: "Page report",
    requested: "Entered address",
    final: "Final address",
    response: "Server response",
    responseOk: "The page responded",
    responseIssue: "Review this response status",
    connection: "Connection",
    insecure: "Unencrypted HTTP",
    redirects: "Redirects",
    noRedirects: "No redirects",
    type: "Response type",
    unknown: "Not specified",
    timing: "Check time",
    milliseconds: "ms",
    observed: "Protection settings in the response",
    formCheck: "Form submission saved",
    formHint: "This needs access to the system that receives the test submission.",
    status: { present: "Present", missing: "Not found", not_applicable: "Not applicable" },
    notChecked: "Not checked",
    headers: {
      csp: ["Content Security Policy (CSP)", "Review whether this page needs a policy for scripts and other resources."],
      hsts: ["Force HTTPS (HSTS)", "Enable HSTS once you confirm the site works reliably over HTTPS."],
      nosniff: ["Content type protection (nosniff)", "Set X-Content-Type-Options: nosniff and verify the response Content-Type."],
    },
    errors: {
      invalid_url: "Enter a valid address, such as example.com.",
      restricted_url: "Enter a public HTTP or HTTPS address using the standard port.",
      dns_error: "The domain could not be resolved. Check the address and try again.",
      timeout: "The site took too long to respond. Try checking again.",
      connection_error: "The request did not receive a response. The site may block the request or have a certificate issue.",
      redirect_error: "The page loops or returns too many redirects.",
      busy: "Too many checks. Try again in a minute.",
    },
  },
} satisfies Record<AuditorLang, {
  [key: string]: unknown;
  errors: Record<PublicAuditErrorCode, string>;
  headers: Record<keyof PublicPageReport["headers"], [string, string]>;
  status: Record<HeaderObservation, string>;
}>;

const headerIds = ["csp", "hsts", "nosniff"] as const;

export function PublicUrlAudit({ lang }: { lang: AuditorLang }) {
  const t = copy[lang];
  const [url, setUrl] = useState("");
  const [report, setReport] = useState<PublicPageReport | null>(null);
  const [error, setError] = useState<PublicAuditErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const reportHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (report) reportHeading.current?.focus();
  }, [report]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!url.trim()) {
      setReport(null);
      setError("invalid_url");
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    setReport(null);
    try {
      const response = await fetch("/api/audit/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(17_000),
      });
      const data = (await response.json()) as PublicAuditResponse;
      if (data.ok) {
        setReport(data.report);
      } else {
        setError(Object.hasOwn(t.errors, data.error) ? data.error : "connection_error");
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "TimeoutError" ? "timeout" : "connection_error");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <section className="rounded-3xl border border-[#F4F0E8]/14 bg-[#151D30] p-6 shadow-xl sm:p-10">
      <div className="max-w-3xl space-y-4">
        <Globe className="h-6 w-6 text-[#FFB45B]" aria-hidden="true" />
        <h1 className="font-display text-3xl font-bold text-[#F4F0E8] sm:text-5xl">{t.heading}</h1>
        <p className="text-base leading-relaxed text-[#E3DFD6] sm:text-lg">{t.intro}</p>
        <form onSubmit={handleSubmit} aria-busy={pending} className="space-y-2">
          <label htmlFor="public-page-url" className="block text-sm font-semibold text-[#F4F0E8]">{t.label}</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="public-page-url"
              name="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              maxLength={2048}
              aria-describedby="public-page-hint"
              aria-invalid={error === "invalid_url" || error === "restricted_url" ? true : undefined}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-[#F4F0E8]/25 bg-[#0D1321] px-4 text-base text-[#F4F0E8] outline-none placeholder:text-[#B5B1A7]/80 focus:border-[#FFB45B]"
            />
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#FFB45B] px-5 text-sm font-bold text-[#101625] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB45B] disabled:cursor-wait disabled:opacity-70"
            >
              {pending ? <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              {pending ? t.checking : t.submit}
            </button>
          </div>
          <p id="public-page-hint" className="text-sm text-[#B5B1A7]">{t.hint}</p>
          {error && <p role="alert" className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200">{t.errors[error]}</p>}
        </form>
      </div>
      {report && (
        <div className="mt-8 space-y-5 border-t border-[#F4F0E8]/14 pt-6" data-testid="public-url-report">
          <header>
            <h2 ref={reportHeading} tabIndex={-1} className="font-display text-2xl font-bold text-[#F4F0E8]">{t.result}</h2>
            <time dateTime={report.checkedAt} className="text-xs text-[#B5B1A7]">
              {new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(report.checkedAt))}
            </time>
          </header>
          <dl className="grid gap-3 rounded-xl bg-[#0D1321] p-4 text-sm sm:grid-cols-2">
            <div><dt className="text-[#B5B1A7]">{t.requested}</dt><dd className="break-all">{report.requestedUrl}</dd></div>
            <div><dt className="text-[#B5B1A7]">{t.final}</dt><dd className="break-all">{report.finalUrl}</dd></div>
            <div>
              <dt className="text-[#B5B1A7]">{t.response}</dt>
              <dd className={report.status >= 200 && report.status < 300 ? "font-semibold text-emerald-300" : "font-semibold text-amber-300"}>
                HTTP {report.status} · {report.status >= 200 && report.status < 300 ? t.responseOk : t.responseIssue}
              </dd>
            </div>
            <div><dt className="text-[#B5B1A7]">{t.connection}</dt><dd>{report.https ? "HTTPS" : t.insecure}</dd></div>
            <div><dt className="text-[#B5B1A7]">{t.type}</dt><dd className="break-all">{report.contentType ?? t.unknown}</dd></div>
            <div><dt className="text-[#B5B1A7]">{t.timing}</dt><dd>{report.durationMs} {t.milliseconds}</dd></div>
          </dl>
          <div className="space-y-2">
            <h3 className="font-bold">{t.redirects}</h3>
            {report.redirects.length ? (
              <ol className="space-y-2">
                {report.redirects.map((redirect, index) => (
                  <li key={index} className="break-all rounded-lg bg-[#0D1321] p-3 text-sm">HTTP {redirect.status} · {redirect.from} → {redirect.to}</li>
                ))}
              </ol>
            ) : <p className="text-sm text-[#B5B1A7]">{t.noRedirects}</p>}
          </div>
          <div className="space-y-2">
            <h3 className="font-bold">{t.observed}</h3>
            <ul className="grid gap-2 sm:grid-cols-3">
              {headerIds.map((id) => {
                const status = report.headers[id];
                const [label, hint] = t.headers[id];
                return (
                  <li key={id} className="space-y-1 rounded-xl border border-[#F4F0E8]/14 bg-[#0D1321] p-3 text-sm">
                    <p className="font-semibold">{label}</p>
                    <p className={status === "missing" ? "text-amber-300" : "text-[#B5B1A7]"}>{t.status[status]}</p>
                    {status === "missing" && <p className="text-xs leading-relaxed text-[#B5B1A7]">{hint}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="rounded-xl border border-[#F4F0E8]/14 p-3 text-sm">
            <p className="font-semibold">{t.formCheck} · {t.notChecked}</p>
            <p className="mt-1 text-[#B5B1A7]">{t.formHint}</p>
          </div>
        </div>
      )}
    </section>
  );
}
