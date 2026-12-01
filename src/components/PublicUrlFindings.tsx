import type { AuditorLang } from "@/lib/audit/i18n";
import type { PublicPageFinding, PublicPageReport, SecurityCheck, SecurityCheckId } from "@/lib/audit/public-page-types";

type Explanation = [title: string, meaning: string, fix: string];
const findingCopy: Record<AuditorLang, Record<PublicPageFinding["kind"], Explanation>> = {
  ru: {
    page_error: ["Страница вернула неожиданный ответ", "По этому адресу сервер вернул указанный ниже статус.", "Проверьте адрес и настройки маршрута. При ошибке 5xx откройте серверные логи для этого запроса."],
    broken_link: ["Ссылка ведёт на страницу с ошибкой", "Сервер назначения сообщил, что страница отсутствует или вернул ошибку.", "Обновите адрес ссылки. Если страница нужна, восстановите её или настройте перенаправление на актуальный адрес."],
    broken_asset: ["Запрос к файлу завершился ошибкой", "Сервер вернул ошибку для файла, на который ссылается страница.", "Проверьте путь к файлу и убедитесь, что он опубликован. При 5xx проверьте логи сервера."],
    bad_asset_type: ["Вместо файла пришла HTML-страница", "По адресу скрипта, стилей или изображения сервер отдаёт HTML.", "Исправьте путь к ресурсу и настройку маршрутов, чтобы он отдавал сам файл."],
    missing_anchor: ["Ссылка ведёт к отсутствующему разделу", "В проверенной разметке нет элемента с таким идентификатором.", "Исправьте часть адреса после # или добавьте этот id нужному разделу. Если раздел создаётся скриптом, проверьте переход в браузере."],
    empty_link: ["У ссылки пустой адрес", "Нажатие может просто открыть текущую страницу заново.", "Укажите страницу или раздел назначения. Для действия на странице используйте кнопку."],
    missing_submit: ["В разметке формы не видно кнопки отправки", "Возможно, отправкой управляет скрипт. Стоит проверить, как пользователь завершает действие.", "Пройдите форму в браузере с клавиатуры. Для обычной отправки добавьте кнопку с type=\"submit\"."],
  },
  en: {
    page_error: ["Unexpected page response", "The server returned the status shown below.", "Check the URL and route configuration. For a 5xx response, inspect server logs for the request."],
    broken_link: ["Link leads to an error", "The destination returned a missing-page or server-error response.", "Update the link. If the page is still needed, restore it or redirect to its new address."],
    broken_asset: ["File request returned an error", "The server returned an error for a file referenced by the page.", "Verify the file path and deployment. For a 5xx response, inspect server logs."],
    bad_asset_type: ["A file URL returned HTML", "A script, stylesheet, or image URL returned an HTML page.", "Fix the file URL or routing so it serves the intended file."],
    missing_anchor: ["Link points to a missing section", "No element with that ID was found in the inspected markup.", "Fix the fragment after # or add that ID to the section. If a script creates it, test the link in a browser."],
    empty_link: ["Link has an empty address", "Clicking it may reload the same page.", "Set a destination page or section. Use a button for an action on the page."],
    missing_submit: ["Form markup has no submit control", "A script may handle submission. Check how a visitor completes the form.", "Try completing the form with the keyboard. Add a submit button if it uses standard submission."],
  },
};

type CheckText = [name: string, fix: string];
const securityCopy: Record<AuditorLang, Record<SecurityCheckId, CheckText>> = {
  ru: {
    https: ["Соединение по HTTPS", "Настройте HTTPS и направляйте посетителей с HTTP на HTTPS."],
    hsts: ["Запоминание HTTPS (HSTS)", "После проверки HTTPS настройте Strict-Transport-Security с положительным max-age."],
    csp: ["Правила загрузки ресурсов (CSP)", "Добавьте Content-Security-Policy с разрешёнными источниками для ресурсов страницы."],
    nosniff: ["Запрет угадывания типа файла", "Установите X-Content-Type-Options: nosniff и правильный Content-Type."],
    framing: ["Ограничение встраивания страницы", "Укажите допустимые источники в CSP frame-ancestors. Если встраивание не требуется, запретите его."],
    referrer: ["Передача адреса другой странице", "Задайте Referrer-Policy, например strict-origin-when-cross-origin, если это подходит продукту."],
    cookie_secure: ["Cookie по защищённому соединению", "Для сессионных и других чувствительных cookie проверьте наличие Secure."],
    cookie_http_only: ["Доступ скриптов к cookie", "Добавьте HttpOnly к сессионным cookie, которым доступ из JavaScript не нужен."],
    cookie_same_site: ["Cookie при переходах с других сайтов", "Задайте подходящий SameSite. Для SameSite=None требуется Secure."],
    mixed_content: ["HTTP-ресурсы на HTTPS-странице", "Замените HTTP-адреса ресурсов на доступные HTTPS-адреса."],
    form_transport: ["Защищённый адрес отправки формы", "Укажите HTTPS в адресе отправки формы и открывайте саму форму по HTTPS."],
    password_method: ["Пароль в адресной строке", "Отправляйте форму с паролем методом POST по HTTPS и проверьте настройки кнопки отправки."],
  },
  en: {
    https: ["HTTPS connection", "Enable HTTPS and redirect visitors from HTTP to HTTPS."],
    hsts: ["Remembering HTTPS (HSTS)", "After confirming HTTPS works, configure Strict-Transport-Security with a positive max-age."],
    csp: ["Resource loading policy (CSP)", "Add a Content-Security-Policy header with the resource sources your page needs."],
    nosniff: ["Content type protection", "Set X-Content-Type-Options: nosniff and serve the correct Content-Type."],
    framing: ["Page embedding restrictions", "Set the allowed hosts in CSP frame-ancestors. Disallow embedding if the page does not need it."],
    referrer: ["Address sharing with other pages", "Set a suitable Referrer-Policy, such as strict-origin-when-cross-origin."],
    cookie_secure: ["Cookies over a secure connection", "Review Secure on session cookies and other sensitive cookies."],
    cookie_http_only: ["Script access to cookies", "Add HttpOnly to session cookies that JavaScript does not need to read."],
    cookie_same_site: ["Cookies sent across sites", "Set a suitable SameSite value. SameSite=None requires Secure."],
    mixed_content: ["HTTP resources on an HTTPS page", "Replace HTTP resource URLs with available HTTPS URLs."],
    form_transport: ["Secure form destination", "Open the form over HTTPS and set its submission destination to HTTPS."],
    password_method: ["Password in the address bar", "Submit password forms over HTTPS with POST and check the submit button settings."],
  },
};

const statusCopy: Record<AuditorLang, Record<SecurityCheck["status"], string>> = {
  ru: { ok: "В норме по этой проверке", review: "Проверьте настройку", not_applicable: "Не применимо", not_checked: "Не проверено" },
  en: { ok: "Meets this check", review: "Review this setting", not_applicable: "Not applicable", not_checked: "Not checked" },
};

function findingEvidence(finding: PublicPageFinding, en: boolean) {
  return [
    finding.address,
    finding.status === undefined ? null : "HTTP " + finding.status,
    finding.contentType ?? null,
    finding.count ? (en ? "Matches: " : "Совпадений: ") + finding.count : null,
  ].filter(Boolean).join(" · ");
}

export function PublicUrlFindings({
  report,
  lang,
  section = "all",
}: {
  report: PublicPageReport;
  lang: AuditorLang;
  section?: "all" | "findings" | "security";
}) {
  const en = lang === "en";
  const { coverage, findings, securityChecks } = report;
  const reviewCount = securityChecks.filter((check) => check.status === "review").length;
  const showFindings = section === "all" || section === "findings";
  const showSecurity = section === "all" || section === "security";
  return (
    <div className="space-y-4">
      {showFindings && (
        <section aria-labelledby="url-audit-findings" className="space-y-3">
          <h3 id="url-audit-findings" className="text-lg font-bold">{en ? "Links & HTML checks" : "Ссылки и HTML-разметка"}</h3>
          {findings.length ? (
            <ul data-testid="public-url-findings" className="space-y-2">
              {findings.map((finding, index) => {
                const [title, meaning, fix] = findingCopy[lang][finding.kind];
                return (
                  <li key={finding.kind + index} className="space-y-1 rounded-xl border border-amber-300/30 bg-[#0D1321] p-4 text-sm">
                    <p className="font-bold text-[#FFB45B]">{title}</p>
                    <p>{meaning}</p>
                    <p className="break-all font-mono text-xs text-[#B5B1A7]">{findingEvidence(finding, en)}</p>
                    <p><strong>{en ? "How to fix: " : "Как исправить: "}</strong>{fix}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-emerald-300">
              {coverage.markup === "unavailable"
                ? (en ? "The page did not provide HTML that could be inspected." : "Страница не отдала HTML, который удалось бы разобрать.")
                : (en ? "No broken links, missing anchors, or broken static files found." : "Битые ссылки, пустые якоря и сломанные файлы не обнаружены.")}
            </p>
          )}
          {coverage.markup !== "unavailable" && (
            <p className="text-xs leading-relaxed text-[#B5B1A7]" data-testid="public-url-coverage">
              {en
                ? `Sampled HTTP probes: ${coverage.linksProbed}/${coverage.linksFound} page links and ${coverage.assetsProbed}/${coverage.assetsFound} static assets verified (HEAD cap: 6 each). Unverified: ${coverage.unverified}.`
                : `Выборочная проверка (лимит до 6 HEAD-запросов на тип): ссылки ${coverage.linksProbed} из ${coverage.linksFound}, файлы ${coverage.assetsProbed} из ${coverage.assetsFound}. Не удалось подтвердить: ${coverage.unverified}.`}
              {coverage.markup === "partial" && (en ? " Only part of the HTML was inspected." : " Проверена часть HTML.")}
            </p>
          )}
        </section>
      )}
      {showSecurity && (
        <details open={reviewCount > 0 || section === "security"} className="rounded-xl border border-[#F4F0E8]/14 bg-[#0D1321] p-4">
          <summary className="cursor-pointer font-bold" data-testid="public-url-security">
            {en ? "OWASP Security settings" : "Настройки безопасности OWASP"} · {securityChecks.length}
            {reviewCount > 0 && <span className="ml-2 text-xs font-semibold text-[#FFB45B]">{en ? "Review: " : "Проверить: "}{reviewCount}</span>}
          </summary>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {securityChecks.map((check) => {
              const [name, fix] = securityCopy[lang][check.id];
              return (
                <li key={check.id} className="rounded-lg border border-[#F4F0E8]/14 p-3 text-sm">
                  <p className="font-semibold">{name}</p>
                  <p className={check.status === "review" ? "text-[#FFB45B]" : check.status === "ok" ? "text-emerald-300" : "text-[#B5B1A7]"}>
                    {statusCopy[lang][check.status]}{check.count ? " · " + check.count : ""}
                  </p>
                  {check.addresses?.map((address) => <p key={address} className="mt-1 break-all font-mono text-xs text-[#B5B1A7]">{address}</p>)}
                  {check.status === "review" && <p className="mt-1 text-xs leading-relaxed text-[#D8D3C9]">{fix}</p>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
