import type { AuditorLang } from "@/lib/audit/i18n";
import type { BrowserIssue } from "@/lib/audit/browser-types";
import type { PublicPageFinding, SecurityCheck } from "@/lib/audit/public-page-types";
import { BrowserIssueList } from "@/components/BrowserSiteAudit";

type Explanation = [title: string, fix: string];
const findingsCopy: Record<AuditorLang, Record<PublicPageFinding["kind"], Explanation>> = {
  ru: {
    page_error: ["Страница вернула ошибку", "Проверьте адрес и маршрут. При ответе 5xx найдите этот запрос в логах сервера."],
    broken_link: ["Ссылка ведёт на страницу с ошибкой", "Замените адрес ссылки. Если страница нужна, восстановите её или настройте редирект."],
    broken_asset: ["Файл не найден или не загрузился", "Проверьте путь к файлу и убедитесь, что он опубликован."],
    bad_asset_type: ["По адресу файла сервер отдаёт HTML", "Проверьте путь и правило маршрутизации для этого файла."],
    missing_anchor: ["Не найден раздел по ссылке с #", "Проверьте часть адреса после #. Она должна совпадать с id раздела."],
    empty_link: ["Ссылка с пустым адресом", "Укажите адрес назначения или проверьте, что скрипт обрабатывает нажатие."],
    missing_submit: ["В форме не видно кнопки отправки", "Откройте форму и проверьте, понятно ли, как её отправить."],
  },
  en: {
    page_error: ["The page returned an error", "Verify the URL and route. For a 5xx status, locate this request in the server logs."],
    broken_link: ["The link leads to an error", "Update the link. Restore the destination or add a redirect if it is still needed."],
    broken_asset: ["A file request failed", "Check the file path and confirm the file was deployed."],
    bad_asset_type: ["A file URL returns HTML", "Check the file path and the routing rule that serves it."],
    missing_anchor: ["The linked section was not found", "Check the part after #. It should match the section ID."],
    empty_link: ["A link has an empty address", "Give it a destination or verify that JavaScript handles the click."],
    missing_submit: ["No submission control was found in the form", "Open the form and check whether visitors can tell how to submit it."],
  },
};

const securityCopy: Record<AuditorLang, Record<SecurityCheck["id"], Explanation>> = {
  ru: {
    https: ["HTTPS", "Включите HTTPS и перенаправляйте на него посетителей."],
    hsts: ["Запоминание HTTPS (HSTS)", "После настройки HTTPS добавьте Strict-Transport-Security с положительным max-age."],
    csp: ["Правила загрузки ресурсов (CSP)", "Добавьте Content-Security-Policy с источниками, которые нужны странице."],
    nosniff: ["Проверка типа файла", "Добавьте X-Content-Type-Options: nosniff и выставьте верный Content-Type."],
    framing: ["Размещение страницы во фрейме", "Перечислите разрешённые сайты в frame-ancestors или запретите встраивание."],
    referrer: ["Передача адреса другим сайтам", "Настройте Referrer-Policy, например strict-origin-when-cross-origin."],
    cookie_secure: ["Передача cookie по HTTPS", "Проверьте атрибут Secure у сессионных cookie."],
    cookie_http_only: ["Доступ скриптов к cookie", "Добавьте HttpOnly для сессионных cookie, которые не нужны скриптам."],
    cookie_same_site: ["Передача cookie между сайтами", "Проверьте SameSite. При SameSite=None понадобится Secure."],
    mixed_content: ["HTTP-ресурсы на HTTPS-странице", "Используйте HTTPS-адреса ресурсов."],
    form_transport: ["Защищённый адрес формы", "Настройте отправку формы на HTTPS."],
    password_method: ["Отправка пароля в форме", "Настройте отправку пароля методом POST по HTTPS."],
  },
  en: {
    https: ["HTTPS", "Set up HTTPS and redirect visitors to it."],
    hsts: ["Remembering HTTPS (HSTS)", "After configuring HTTPS, add Strict-Transport-Security with a positive max-age."],
    csp: ["Resource loading policy (CSP)", "Add Content-Security-Policy with the sources the page needs."],
    nosniff: ["File type protection", "Set X-Content-Type-Options: nosniff and the correct Content-Type."],
    framing: ["Page embedding", "Set allowed origins in frame-ancestors or block embedding."],
    referrer: ["Sharing the page URL with other sites", "Set Referrer-Policy, for example strict-origin-when-cross-origin."],
    cookie_secure: ["Cookies over HTTPS", "Check the Secure attribute on session cookies."],
    cookie_http_only: ["Script access to cookies", "Use HttpOnly where scripts do not need a session cookie."],
    cookie_same_site: ["Cookies across sites", "Check SameSite. SameSite=None requires Secure."],
    mixed_content: ["HTTP resources on an HTTPS page", "Use HTTPS resource URLs."],
    form_transport: ["Secure form destination", "Send the form to an HTTPS address."],
    password_method: ["Password form method", "Submit the password using POST over HTTPS."],
  },
};

export function FindingRows({ findings, lang }: { findings: PublicPageFinding[]; lang: AuditorLang }) {
  const ru = lang === "ru";
  return <ul className="divide-y divide-white/10" data-testid="public-url-findings">
    {findings.map((item, index) => {
      const [title, fix] = findingsCopy[lang][item.kind];
      return <li className="space-y-1 py-3 text-sm" key={item.kind + item.address + index}>
        <p className="font-semibold text-[#FFB45B]">{title}{item.count ? " · " + item.count : ""}</p>
        <p className="break-all font-mono text-xs text-[#B5B1A7]">{item.address}{item.status ? " · HTTP " + item.status : ""}{item.contentType ? " · " + item.contentType : ""}</p>
        <p><strong>{ru ? "Как исправить" : "How to fix"}</strong> · {fix}</p>
      </li>;
    })}
  </ul>;
}

export function LinksAndFiles({ findings, issues, lang }: { findings: PublicPageFinding[]; issues: BrowserIssue[]; lang: AuditorLang }) {
  const ru = lang === "ru";
  return <details open={findings.length + issues.length > 0} className="border-b border-white/15 py-3">
    <summary className="cursor-pointer font-semibold">{ru ? "Ссылки и файлы" : "Links and files"}{findings.length + issues.length ? " · " + (findings.length + issues.length) : ""}</summary>
    <div className="mt-2 space-y-2">
      {findings.length > 0 && <FindingRows findings={findings} lang={lang} />}
      {issues.length > 0 && <div className="space-y-2"><BrowserIssueList issues={issues} lang={lang} /></div>}
      {!findings.length && !issues.length && <p className="text-sm text-[#B5B1A7]">
        {ru ? "У проверенных ссылок и файлов ошибок не обнаружено." : "No errors were detected in the checked links and files."}
      </p>}
    </div>
  </details>;
}

export function SecurityFindings({ checks, lang }: { checks: SecurityCheck[]; lang: AuditorLang }) {
  const ru = lang === "ru";
  const count = checks.filter((check) => check.status === "review").length;
  const states = ru
    ? { ok: "OK", review: "Требует внимания", not_applicable: "Не применимо", not_checked: "Не проверено" }
    : { ok: "OK", review: "Needs attention", not_applicable: "Not applicable", not_checked: "Not checked" };
  const okEvidence: Partial<Record<SecurityCheck["id"], string>> = ru ? {
    csp: "Сервер прислал Content-Security-Policy.",
    framing: "Политика ограничивает, кто может встроить страницу.",
    cookie_secure: "У всех полученных cookie есть Secure.",
    cookie_http_only: "У всех полученных cookie есть HttpOnly.",
    cookie_same_site: "У полученных cookie задан SameSite.",
    mixed_content: "В проверенной разметке нет HTTP-ресурсов.",
    form_transport: "Адреса отправки форм в проверенной разметке используют HTTPS.",
    password_method: "Формы с паролем в проверенной разметке используют POST.",
  } : {
    csp: "The response included Content-Security-Policy.",
    framing: "The policy restricts who can embed the page.",
    cookie_secure: "All observed cookies have Secure.",
    cookie_http_only: "All observed cookies have HttpOnly.",
    cookie_same_site: "The observed cookies specify SameSite.",
    mixed_content: "The inspected markup contained no HTTP resources.",
    form_transport: "The form destinations in the inspected markup use HTTPS.",
    password_method: "Password forms in the inspected markup use POST.",
  };
  return <details open={count > 0} className="border-b border-white/15 py-3">
    <summary className="cursor-pointer font-semibold" data-testid="public-url-security">
      {ru ? "Безопасность" : "Security"}
      {count > 0 && <span className="ml-2 text-xs text-[#FFB45B]">{states.review}: {count}</span>}
    </summary>
    <ul className="mt-2 divide-y divide-white/10">
      {checks.map((check) => {
        const [name, fix] = securityCopy[lang][check.id];
        return <li key={check.id} className="min-w-0 py-3 text-sm">
          <p className="flex flex-wrap items-center gap-2 font-semibold">{name}
            <span className={"rounded-full px-2 py-0.5 text-[11px] " + (check.status === "ok" ? "bg-emerald-500/15 text-emerald-200" : "bg-white/10 text-[#D8D3C9]")}>
              {states[check.status]}{check.count ? " · " + check.count : ""}
            </span>
          </p>
          {(check.evidence || (check.status === "ok" && okEvidence[check.id])) && (
            <p className="mt-1 break-all text-xs text-[#B5B1A7]">{check.evidence ?? okEvidence[check.id]}</p>
          )}
          {check.status === "review" && <p className="mt-1 text-[#D8D3C9]">{fix}</p>}
          {check.addresses?.map((address) => <p key={address} className="mt-1 break-all font-mono text-xs text-[#B5B1A7]">{address}</p>)}
        </li>;
      })}
    </ul>
  </details>;
}
