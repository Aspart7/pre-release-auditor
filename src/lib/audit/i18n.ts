import type { AuditCheckItem, AuditDataSource, AuditStatus } from "./types";

export type AuditorLang = "ru" | "en";

export const AUDITOR_STATUS_LABELS: Record<AuditorLang, Record<AuditStatus, string>> = {
  ru: {
    passed: "Прошло",
    confirmed_issue: "Подтверждена проблема",
    needs_review: "Требует уточнения",
    inconclusive: "Проверка не завершилась",
  },
  en: {
    passed: "Passed",
    confirmed_issue: "Confirmed issue",
    needs_review: "Needs review",
    inconclusive: "Check did not complete",
  },
};

export const DATA_SOURCE_LABELS: Record<AuditorLang, Record<AuditDataSource, string>> = {
  ru: {
    recorded_playwright: "Запись Playwright-прогона",
    live_stand_request: "Текущий запрос к стенду",
    fixture_lockfile: "Тестовый lockfile",
  },
  en: {
    recorded_playwright: "Recorded Playwright run",
    live_stand_request: "Live request to stand",
    fixture_lockfile: "Test lockfile fixture",
  },
};

const EN_CHECK_TRANSLATIONS: Record<
  string,
  Partial<Record<"passed" | "confirmed_issue" | "inconclusive", { title: string; expected: string; impact: string; fix: string }>>
> = {
  "logic-lead-persistence": {
    confirmed_issue: {
      title: "False submit confirmation (silent lead loss)",
      expected: "Expected 1 lead saved in isolated storage after “Заявка отправлена” banner",
      impact:
        "Visitors see a green confirmation and close the tab while zero records reach storage — direct lead loss.",
      fix: "Persist via appendLead() in the leads handler and return 201 only after storage write succeeds.",
    },
    passed: {
      title: "Lead persisted in storage after UI confirmation",
      expected: "Expected 1 lead saved in isolated storage after “Заявка отправлена” banner",
      impact: "The UI confirmation matches the stored record count on the server.",
      fix: "No fix needed: lead submission is persisted cleanly.",
    },
    inconclusive: {
      title: "Isolated lead storage persistence check",
      expected: "1 new lead record in isolated storage after form submission",
      impact: "Storage could not be read reliably, so lead persistence cannot be confirmed.",
      fix: "Initialize/reset isolated storage and re-run Playwright verification.",
    },
  },
  "sec-api-contract": {
    confirmed_issue: {
      title: "Public API contract (/profile): extra internal fields leaked",
      expected: "Strictly PUBLIC_PROFILE_CONTRACT keys: id, companyName, plan, contactEmail, createdAt",
      impact:
        "Any unauthenticated caller inspecting /profile receives internal notes and tokens in public JSON.",
      fix: "Explicitly project allowed fields from PUBLIC_PROFILE_CONTRACT and strip internal keys.",
    },
    passed: {
      title: "Public API contract (/profile): matches allowlist",
      expected: "Strictly PUBLIC_PROFILE_CONTRACT keys: id, companyName, plan, contactEmail, createdAt",
      impact: "No internal fields leak from the public profile endpoint.",
      fix: "No fix needed: live response strictly matches contract keys.",
    },
  },
  "sec-lockfile-minimist": {
    confirmed_issue: {
      title: "Dependency lockfile feed check (minimist)",
      expected: "minimist >= 1.2.6 (free of GHSA-xvch-5gv4-984h)",
      impact: "Prototype Pollution vulnerability (GHSA-xvch-5gv4-984h / CVE-2021-44906) in test fixture lockfile.",
      fix: "Upgrade minimist in fixture lockfile to >= 1.2.6 (e.g., 1.2.8).",
    },
    passed: {
      title: "Dependency lockfile feed check (minimist)",
      expected: "minimist >= 1.2.6",
      impact: "Known advisory GHSA-xvch-5gv4-984h is patched in test fixture.",
      fix: "No fix needed: dependency version in lockfile is up to date.",
    },
  },
  "param-cookie-flags": {
    confirmed_issue: {
      title: "Session cookie attributes (stand_session)",
      expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
      impact: "Without HttpOnly, Secure, and SameSite, session cookies are exposed to XSS or CSRF attacks.",
      fix: "Add ; HttpOnly; Secure; SameSite=Lax on stand_session in middleware.",
    },
    passed: {
      title: "Session cookie attributes (stand_session)",
      expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
      impact: "Session cookie is hardened against JS access and cross-site leakage.",
      fix: "No fix needed: cookie flags are set on stand_session.",
    },
  },
  "param-csp": {
    confirmed_issue: {
      title: "Content-Security-Policy (CSP) header",
      expected: "Content-Security-Policy includes default-src 'self' and frame-ancestors 'none'",
      impact: "Missing default-src 'self' or frame-ancestors 'none' leaves pages exposed to injection/clickjacking.",
      fix: "Serve Content-Security-Policy with default-src 'self' and frame-ancestors 'none'.",
    },
    passed: {
      title: "Content-Security-Policy (CSP) header",
      expected: "Content-Security-Policy includes default-src 'self' and frame-ancestors 'none'",
      impact: "Active CSP restricts script sources and prevents iframe clickjacking.",
      fix: "No fix needed: required CSP directives verified.",
    },
  },
  "param-nosniff": {
    confirmed_issue: {
      title: "MIME-sniffing protection (X-Content-Type-Options)",
      expected: "X-Content-Type-Options: nosniff",
      impact: "Browsers may sniff plain responses as executable content.",
      fix: "Send X-Content-Type-Options: nosniff on stand routes.",
    },
    passed: {
      title: "MIME-sniffing protection (X-Content-Type-Options)",
      expected: "X-Content-Type-Options: nosniff",
      impact: "Strict nosniff header blocks MIME type confusion.",
      fix: "No fix needed.",
    },
  },
};

export function localizeCheckForDisplay(item: AuditCheckItem, lang: AuditorLang): AuditCheckItem {
  if (lang === "ru") return item;
  const entry = EN_CHECK_TRANSLATIONS[item.id];
  const st =
    item.status === "passed" || item.status === "confirmed_issue" || item.status === "inconclusive"
      ? item.status
      : "inconclusive";
  const tr = entry?.[st];

  let actualEn = item.actual
    .replace("Ожидали 1 заявку · Сохранено 0", "Expected 1 lead · Saved 0")
    .replace("Ожидали 1 заявку · Сохранено 1", "Expected 1 lead · Saved 1")
    .replace("Найдены лишние поля в JSON-ответе:", "Extra fields returned in JSON response:")
    .replace("Найдены лишние поля в ответе:", "Extra fields found:")
    .replace("JSON-ответ содержит строго разрешённые поля:", "JSON response strictly matches allowed fields:")
    .replace("Возвращаются строго", "Returns strictly")
    .replace("Зафиксирована уязвимая версия", "Detected vulnerable version")
    .replace("в тестовом lockfile", "in test lockfile")
    .replace("Зафиксирована актуальная версия", "Detected patched version")
    .replace("Заголовок Content-Security-Policy отсутствует", "Content-Security-Policy header is missing")
    .replace("Проверены директивы:", "Verified directives:")
    .replace("Заголовок X-Content-Type-Options отсутствует", "X-Content-Type-Options header is missing")
    .replace("Установлены", "Enabled:")
    .replace("stand_session найдена, не выполнены требования:", "stand_session missing attributes:")
    .replace("Проверка не завершилась:", "Check did not complete:");

  if (!tr) {
    return { ...item, actual: actualEn };
  }
  return {
    ...item,
    title: tr.title,
    expected: tr.expected,
    actual: actualEn,
    impact: tr.impact,
    suggestedFix: tr.fix,
  };
}
