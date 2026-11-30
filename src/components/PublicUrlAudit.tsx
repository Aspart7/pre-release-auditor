"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Globe, LoaderCircle } from "lucide-react";
import { BrowserSiteAudit } from "@/components/BrowserSiteAudit";
import { PublicUrlReport } from "@/components/PublicUrlReport";
import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicAuditErrorCode, PublicAuditResponse } from "@/lib/audit/public-page-types";
import { reportTarget, type ReportRun } from "@/lib/audit/report-url";

const copy = {
  ru: {
    heading: "Проверьте сайт перед релизом",
    intro: "Отчёт по одной странице покажет битые ссылки, ошибки загрузки и настройки, которые стоит проверить.",
    label: "Адрес страницы",
    submit: "Проверить страницу",
    preparing: "Загружаем форму…",
    checking: "Проверяем ответ сервера, ссылки и файлы…",
    examples: "Попробовать",
    demoBefore: "Демо с ошибками",
    demoAfter: "Демо после правок",
    scopeTitle: "Что входит в проверку",
    scopeBody: "Проверяем ответ страницы, часть ссылок и файлов с того же сайта, настройки ответа и загрузку страницы в браузере. Вход в аккаунт и отправка форм доступны для демонстрации на тестовом стенде.",
    hint: "Публичный HTTP или HTTPS. Параметры адреса и фрагмент исключаются из проверки и ссылки на отчёт.",
    errors: {
      invalid_url: "Введите корректный адрес, например example.com.",
      restricted_url: "Введите публичный адрес HTTP или HTTPS на стандартном порту.",
      dns_error: "Не удалось найти сайт. Проверьте адрес и повторите проверку.",
      timeout: "Сайт долго отвечает. Попробуйте повторить проверку.",
      connection_error: "Сайт не ответил на запрос. Проверьте адрес и попробуйте снова.",
      redirect_error: "Страница перенаправляет слишком много раз или по кругу.",
      busy: "Слишком много проверок. Повторите через минуту.",
    },
  },
  en: {
    heading: "Check your website before launch",
    intro: "A one-page report shows broken links, loading errors, and settings worth reviewing.",
    label: "Page URL",
    submit: "Check page",
    preparing: "Loading the form…",
    checking: "Checking the server response, links, and files…",
    examples: "Try an example",
    demoBefore: "Demo with bugs",
    demoAfter: "Demo after fixes",
    scopeTitle: "What the audit covers",
    scopeBody: "We check the page response, a sample of links and files from its site, response settings, and browser loading. Sign-in and form submission are outside the public check. The demo shows controlled form testing.",
    hint: "Use a public HTTP or HTTPS URL. Query parameters and the fragment are left out of the run and report link.",
    errors: {
      invalid_url: "Enter a valid address, such as example.com.",
      restricted_url: "Enter a public HTTP or HTTPS address on the default port.",
      dns_error: "The domain could not be resolved. Check the address and try again.",
      timeout: "The site took too long to respond. Try checking again.",
      connection_error: "The site did not respond. Check the address and try again.",
      redirect_error: "The page redirects too many times or loops.",
      busy: "Too many checks. Try again in a minute.",
    },
  },
} as const;

export function PublicUrlAudit({ lang, run, onStart }: {
  lang: AuditorLang;
  run: ReportRun | null;
  onStart: (run: ReportRun) => void;
}) {
  const t = copy[lang];
  const [draft, setDraft] = useState<string | null>(null);
  const [reply, setReply] = useState<(PublicAuditResponse & { id: string }) | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [ready, setReady] = useState(false);
  const runId = run?.id;
  const target = run?.url;
  const result = reply?.id === runId ? reply : null;
  const pending = Boolean(runId && !result);
  const value = draft ?? target ?? "";
  const error = invalid ? "invalid_url" : result?.ok === false ? result.error : null;

  useEffect(() => setReady(true), []);

  useEffect(() => {
    if (!runId || !target) return;
    const controller = new AbortController();
    void (async () => {
      let data: PublicAuditResponse;
      try {
        const response = await fetch("/api/audit/url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: target }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(17_000)]),
        });
        data = await response.json() as PublicAuditResponse;
        if (data.ok && (!Array.isArray(data.report?.findings) || !Array.isArray(data.report.securityChecks) || !data.report.coverage)) {
          data = { ok: false, error: "connection_error" };
        }
      } catch (cause) {
        const code: PublicAuditErrorCode = cause instanceof Error && cause.name === "TimeoutError" ? "timeout" : "connection_error";
        data = { ok: false, error: code };
      }
      if (!controller.signal.aborted) setReply({ ...data, id: runId });
    })();
    return () => controller.abort();
  }, [runId, target]);

  function start(input: string) {
    if (!ready || pending) return;
    const url = reportTarget(input);
    setInvalid(!url);
    if (!url) return;
    onStart({ id: crypto.randomUUID(), url });
    setDraft(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    start(value);
  }

  function openVerifiedAudit() {
    const panel = document.querySelector<HTMLDetailsElement>('[data-testid="browser-audit"]');
    if (!panel) return;
    panel.open = true;
    panel.querySelector("summary")?.focus();
    panel.scrollIntoView({ block: "start" });
  }

  return (
    <section className="min-w-0">
      <div className="rounded-2xl border border-[#F4F0E8]/15 bg-[#151D30] p-4 sm:p-8">
        <Globe className="mb-3 h-6 w-6 text-[#FFB45B]" aria-hidden="true" />
        <h1 className="font-display text-3xl font-bold sm:text-4xl">{t.heading}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#E3DFD6] sm:text-base">{t.intro}</p>
        <form onSubmit={submit} aria-busy={!ready || pending} className="mt-5 space-y-2">
          <label htmlFor="public-page-url" className="block text-sm font-semibold">{t.label}</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input id="public-page-url" name="url" inputMode="url" autoComplete="url" spellCheck={false}
              maxLength={2048} disabled={!ready} aria-describedby="public-page-hint"
              aria-invalid={error === "invalid_url" || error === "restricted_url"}
              value={value} onChange={(event) => { setInvalid(false); setDraft(event.target.value); }}
              placeholder="https://example.com"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-[#F4F0E8]/25 bg-[#0D1321] px-3 text-base outline-none focus:border-[#FFB45B]" />
            <button type="submit" disabled={!ready || pending}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#FFB45B] px-5 text-sm font-bold text-[#101625] focus-visible:outline focus-visible:outline-offset-2 disabled:opacity-70">
              {!ready || pending ? <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              {!ready ? t.preparing : t.submit}
            </button>
          </div>
          <p id="public-page-hint" className="text-xs leading-relaxed text-[#B5B1A7]">{t.hint}</p>
          {pending && <p role="status" className="text-sm text-[#D8D3C9]">{t.checking}</p>}
          {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{t.errors[error] ?? t.errors.connection_error}</p>}
        </form>
        <nav aria-label={t.examples} className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="self-center text-[#B5B1A7]">{t.examples}</span>
          <button type="button" disabled={!ready || pending} onClick={() => start("https://kz.globbing.com/ru")}
            className="min-h-9 rounded-lg border border-white/20 px-3 font-semibold hover:border-[#FFB45B] disabled:opacity-60">Globbing</button>
          {([["original", t.demoBefore], ["fixed", t.demoAfter]] as const).map(([version, label]) =>
            <a key={version} href={"/?lang=" + lang + "&demo=1&version=" + version}
              className="inline-flex min-h-9 items-center rounded-lg border border-white/20 px-3 font-semibold hover:border-[#FFB45B]">{label}</a>
          )}
        </nav>
        <details className="mt-3 text-xs leading-relaxed text-[#B5B1A7]">
          <summary className="cursor-pointer font-semibold text-[#D8D3C9]">{t.scopeTitle}</summary>
          <p className="mt-2">{t.scopeBody}</p>
        </details>
      </div>
      {result?.ok && <PublicUrlReport key={result.id} runId={result.id} report={result.report}
        lang={lang} onDeepAudit={openVerifiedAudit} />}
      <div className="mt-6">
        <BrowserSiteAudit lang={lang} initialUrl={target ?? value} />
      </div>
    </section>
  );
}
