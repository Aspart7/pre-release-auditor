import type { StandVersion } from "../public-contract";
import type { AuditCheckItem, AuditReasonCode, AuditReasonParams } from "./types";

export interface HttpHeaderSnapshot {
  route: string;
  setCookie?: string | null;
  setCookies?: string[];
  csp: string | null;
  xContentTypeOptions: string | null;
  checkedAt?: string;
}

function redactCookieHeader(rawCookie: string): string {
  const idx = rawCookie.indexOf("=");
  const semi = rawCookie.indexOf(";");
  if (idx === -1) return rawCookie;
  const name = rawCookie.slice(0, idx).trim();
  const rest = semi === -1 ? "" : rawCookie.slice(semi);
  return `${name}=***${rest}`;
}

interface ParsedCspResult {
  unsupportedMultiPolicy: boolean;
  directives: Map<string, string[]>;
  duplicateDirectives: Set<string>;
}

/**
 * Parse Content-Security-Policy according to W3C CSP Level 3:
 * - Comma-separated multiple policies in a single header are treated as ambiguous/unsupported.
 * - Within one policy, first-directive-wins (§2.2.1), while duplicate checked directives are recorded.
 */
function parseCspHeader(cspRaw: string): ParsedCspResult {
  const directives = new Map<string, string[]>();
  const duplicateDirectives = new Set<string>();
  if (cspRaw.includes(",")) {
    return { unsupportedMultiPolicy: true, directives, duplicateDirectives };
  }
  const parts = cspRaw
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const tokens = part.split(/\s+/).filter(Boolean);
    const name = tokens[0]?.toLowerCase();
    if (!name) continue;
    const values = tokens.slice(1).map((t) => t.toLowerCase());
    if (directives.has(name)) {
      duplicateDirectives.add(name);
    } else {
      directives.set(name, values);
    }
  }
  return { unsupportedMultiPolicy: false, directives, duplicateDirectives };
}

export function evaluateHttpParameters(snapshot: HttpHeaderSnapshot): AuditCheckItem[] {
  const checkedAt = snapshot.checkedAt ?? new Date().toISOString();
  const rawCookies =
    snapshot.setCookies && snapshot.setCookies.length > 0
      ? snapshot.setCookies
      : snapshot.setCookie
        ? [snapshot.setCookie]
        : [];

  // Locate specifically stand_session cookie across all Set-Cookie headers
  const targetCookie =
    rawCookies.find((entry) => /^stand_session\s*=/i.test(entry.trim())) ?? null;

  let cookieStatus: AuditCheckItem["status"] = "confirmed_issue";
  let cookieReasonCode: AuditReasonCode = "cookie_missing";
  let cookieReasonParams: AuditReasonParams = {};
  let cookieActual = "Заголовок Set-Cookie для stand_session отсутствует";

  if (targetCookie) {
    const hasHttpOnly = /(^|;\s*)httponly(\s*;|\s*$)/i.test(targetCookie);
    const hasSecure = /(^|;\s*)secure(\s*;|\s*$)/i.test(targetCookie);
    const sameSiteMatch = targetCookie.match(/(?:^|;\s*)samesite=([a-z]+)/i);
    const actualSameSite = sameSiteMatch?.[1] ?? null;
    const sameSiteValid =
      actualSameSite !== null &&
      (actualSameSite.toLowerCase() === "lax" || actualSameSite.toLowerCase() === "strict");

    const missingFlags = [
      !hasHttpOnly ? "HttpOnly" : null,
      !hasSecure ? "Secure" : null,
      !actualSameSite ? "SameSite" : !sameSiteValid ? `SameSite=${actualSameSite}` : null,
    ].filter(Boolean);

    if (hasHttpOnly && hasSecure && sameSiteValid) {
      cookieStatus = "passed";
      cookieReasonCode = "cookie_ok";
      const canonicalSameSite =
        actualSameSite.toLowerCase() === "strict" ? "Strict" : "Lax";
      cookieReasonParams = { sameSite: canonicalSameSite };
      cookieActual = `Установлены HttpOnly; Secure; SameSite=${canonicalSameSite}`;
    } else {
      cookieReasonCode = "cookie_missing_flags";
      cookieReasonParams = { missing: missingFlags.join(", ") };
      cookieActual = `stand_session найдена, не выполнены требования: ${missingFlags.join(", ")}`;
    }
  } else if (rawCookies.length > 0) {
    cookieReasonCode = "cookie_other_only";
    cookieActual =
      "Set-Cookie присутствует только для других cookie, но отсутствует для целевой stand_session";
  }

  const redactedCookies =
    rawCookies.length > 0
      ? rawCookies.map((c) => `Set-Cookie: ${redactCookieHeader(c)}`).join("\n")
      : "Set-Cookie: <missing>";

  const cookieCheck: AuditCheckItem = {
    id: "param-cookie-flags",
    category: "params",
    title: "Атрибуты сессионной cookie (stand_session)",
    status: cookieStatus,
    reasonCode: cookieReasonCode,
    reasonParams: cookieReasonParams,
    dataSource: "live_stand_request",
    checkedAt,
    expected: "Set-Cookie для stand_session содержит HttpOnly, Secure и SameSite=Lax/Strict",
    actual: cookieActual,
    impact:
      "Без HttpOnly, Secure и SameSite клиентский скрипт или сторонний сайт может перехватить сессию или выполнить CSRF-запрос.",
    suggestedFix:
      "Добавить ; HttpOnly; Secure; SameSite=Lax к cookie stand_session в middleware.",
    evidence: {
      route: snapshot.route,
      headerSnippet: redactedCookies,
    },
  };

  // Strict W3C CSP3 verification
  const cspRaw = (snapshot.csp || "").trim();
  let cspStatus: AuditCheckItem["status"] = "confirmed_issue";
  let cspReasonCode: AuditReasonCode = "csp_missing";
  let cspReasonParams: AuditReasonParams = {};
  let cspActual = "Нарушение CSP: заголовок Content-Security-Policy отсутствует";

  if (cspRaw) {
    const parsed = parseCspHeader(cspRaw);
    if (parsed.unsupportedMultiPolicy) {
      cspStatus = "inconclusive";
      cspReasonCode = "csp_multi_policy";
      cspActual =
        "Проверка не завершилась: обнаружено несколько CSP-политик через запятую (неподдерживаемый неоднозначный формат)";
    } else {
      const defaultTokens = parsed.directives.get("default-src");
      const frameTokens = parsed.directives.get("frame-ancestors");
      const defaultHasNoneWithOthers = Boolean(
        defaultTokens && defaultTokens.includes("'none'") && defaultTokens.length > 1
      );
      const frameHasNoneWithOthers = Boolean(
        frameTokens && frameTokens.includes("'none'") && frameTokens.length > 1
      );
      const defaultValid = Boolean(
        defaultTokens &&
          defaultTokens.includes("'self'") &&
          !defaultTokens.includes("*") &&
          !defaultTokens.includes("'none'")
      );
      const frameValid = Boolean(
        frameTokens && frameTokens.length === 1 && frameTokens[0] === "'none'"
      );
      const dupChecked = ["default-src", "frame-ancestors"].filter((d) =>
        parsed.duplicateDirectives.has(d)
      );

      if (frameHasNoneWithOthers) {
        const val = frameTokens!.join(" ");
        cspStatus = "confirmed_issue";
        cspReasonCode = "csp_frame_ancestors_conflicting";
        cspReasonParams = { value: val };
        cspActual = `Конфликтующие источники в frame-ancestors (${val}): при 'none' допустим только одиночный токен 'none'`;
      } else if (defaultHasNoneWithOthers) {
        const val = defaultTokens!.join(" ");
        cspStatus = "inconclusive";
        cspReasonCode = "csp_ambiguous_sources";
        cspReasonParams = { directive: "default-src", value: val };
        cspActual = `Проверка не завершилась: неоднозначные источники в default-src (${val})`;
      } else if (dupChecked.length > 0) {
        if (!frameValid || !defaultValid) {
          const failedDir = !frameValid ? "frame-ancestors" : "default-src";
          const failedTokens = !frameValid ? frameTokens : defaultTokens;
          const effVal = failedTokens ? failedTokens.join(" ") || "<empty>" : "<missing>";
          cspStatus = "confirmed_issue";
          cspReasonCode = "csp_duplicate_effective_fail";
          cspReasonParams = {
            directive: failedDir,
            effectiveValue: effVal,
            duplicates: dupChecked.join(", "),
          };
          cspActual = `Повторяющаяся директива (${dupChecked.join(", ")}): действующая по CSP3 первая ${failedDir} = ${effVal} нарушает требование`;
        } else {
          cspStatus = "inconclusive";
          cspReasonCode = "csp_duplicate_directive";
          cspReasonParams = { directives: dupChecked.join(", ") };
          cspActual = `Проверка не завершилась: повторяющаяся директива CSP (${dupChecked.join(", ")}) делает политику неоднозначной`;
        }
      } else if (!defaultValid || !frameValid) {
        const problems: string[] = [];
        const dStr = defaultTokens ? defaultTokens.join(" ") || "<empty>" : "<missing>";
        const fStr = frameTokens ? frameTokens.join(" ") || "<empty>" : "<missing>";
        if (!defaultTokens) problems.push("отсутствует default-src");
        else if (!defaultValid) problems.push(`default-src не равен 'self' (${dStr})`);
        if (!frameTokens) problems.push("отсутствует frame-ancestors");
        else if (!frameValid) problems.push(`frame-ancestors не равен 'none' (${fStr})`);

        cspStatus = "confirmed_issue";
        cspReasonCode = "csp_invalid_directives";
        cspReasonParams = { defaultSrc: dStr, frameAncestors: fStr };
        cspActual = `Нарушение CSP: ${problems.join("; ")}`;
      } else {
        cspStatus = "passed";
        cspReasonCode = "csp_ok";
        cspActual = "Проверены директивы: default-src 'self' и frame-ancestors 'none'";
      }
    }
  }

  const cspCheck: AuditCheckItem = {
    id: "param-csp",
    category: "params",
    title: "Заголовок Content-Security-Policy (CSP)",
    status: cspStatus,
    reasonCode: cspReasonCode,
    reasonParams: cspReasonParams,
    dataSource: "live_stand_request",
    checkedAt,
    expected: "Content-Security-Policy включает default-src 'self' и строго одиночный frame-ancestors 'none'",
    actual: cspActual,
    impact:
      "При отсутствии default-src 'self' или строгой директивы frame-ancestors 'none' снижается защита от XSS и кликджекинга через iframe.",
    suggestedFix:
      "Установить одну Content-Security-Policy без дубликатов директив: default-src 'self' и строго frame-ancestors 'none'.",
    evidence: {
      route: snapshot.route,
      headerSnippet: cspRaw
        ? `Content-Security-Policy: ${cspRaw}`
        : "Content-Security-Policy: <missing>",
    },
  };

  const xcto = (snapshot.xContentTypeOptions || "").trim();
  const xctoOk = xcto.toLowerCase() === "nosniff";
  const xctoReasonCode: AuditReasonCode = xctoOk
    ? "nosniff_ok"
    : xcto
      ? "nosniff_mismatch"
      : "nosniff_missing";
  const xctoCheck: AuditCheckItem = {
    id: "param-nosniff",
    category: "params",
    title: "Защита от MIME-sniffing (X-Content-Type-Options)",
    status: xctoOk ? "passed" : "confirmed_issue",
    reasonCode: xctoReasonCode,
    reasonParams: xcto ? { value: xcto } : {},
    dataSource: "live_stand_request",
    checkedAt,
    expected: "X-Content-Type-Options: nosniff",
    actual: xcto ? `X-Content-Type-Options: ${xcto}` : "Заголовок X-Content-Type-Options отсутствует",
    impact: "Браузер может ошибочно интерпретировать текстовый ответ как исполняемый скрипт.",
    suggestedFix: "Отдавать заголовок X-Content-Type-Options: nosniff на всех маршрутах стенда.",
    evidence: {
      route: snapshot.route,
      headerSnippet: xcto
        ? `X-Content-Type-Options: ${xcto}`
        : "X-Content-Type-Options: <missing>",
    },
  };

  return [cookieCheck, cspCheck, xctoCheck];
}

export async function checkLiveHttpParameters(
  baseUrl: string,
  version: StandVersion,
  options?: { timeoutMs?: number; fetcher?: typeof fetch }
): Promise<AuditCheckItem[]> {
  const checkedAt = new Date().toISOString();
  const route = version === "fixed" ? "/stand/fixed" : "/stand/original";
  const url = `${baseUrl.replace(/\/$/, "")}${route}`;
  const fetcher = options?.fetcher ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetcher(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: controller.signal,
    });

    if (res.status < 200 || res.status >= 300) {
      const location = res.headers.get("location") ?? undefined;
      const isRedirect = res.status >= 300 && res.status < 400;
      const reasonCode: AuditReasonCode = isRedirect ? "http_redirect" : "http_non_2xx";
      const reason = isRedirect
        ? `Неожиданный редирект HTTP ${res.status}${location ? ` -> ${location}` : ""}`
        : `Ошибочный HTTP статус ${res.status}`;
      return [
        {
          id: "param-http-status",
          category: "params",
          title: `HTTP-проверка маршрута ${route}`,
          status: "inconclusive",
          reasonCode,
          reasonParams: { route, status: res.status, location },
          dataSource: "live_stand_request",
          checkedAt,
          expected: "HTTP 200 OK с целевого маршрута стенда для проверки заголовков",
          actual: `Проверка не завершилась: ${reason}`,
          impact: "Невозможно достоверно оценить защитные заголовки при не-2xx ответе или редиректе.",
          suggestedFix: "Проверить доступность маршрута без редиректов и повторить проверку.",
          evidence: {
            route,
            headerSnippet: `HTTP ${res.status}${location ? `\nLocation: ${location}` : ""}`,
          },
        },
      ];
    }

    const headersExt = res.headers as Headers & { getSetCookie?: () => string[] };
    const multiCookies =
      typeof headersExt.getSetCookie === "function" ? headersExt.getSetCookie() : [];
    const fallbackCookie = res.headers.get("set-cookie");
    const setCookies =
      multiCookies.length > 0 ? multiCookies : fallbackCookie ? [fallbackCookie] : [];

    return evaluateHttpParameters({
      route,
      setCookies,
      csp: res.headers.get("content-security-policy"),
      xContentTypeOptions: res.headers.get("x-content-type-options"),
      checkedAt,
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const rawErr = err instanceof Error ? err.message : String(err);
    const errMsg = isTimeout ? `Таймаут запроса (${timeoutMs} мс)` : rawErr || "Сетевая ошибка";
    return [
      {
        id: "param-http-unreachable",
        category: "params",
        title: `HTTP-проверка маршрута ${route}`,
        status: "inconclusive",
        reasonCode: isTimeout ? "http_timeout" : "http_unreachable",
        reasonParams: isTimeout ? { route, timeoutMs } : { route, error: rawErr },
        dataSource: "live_stand_request",
        checkedAt,
        expected: "HTTP 200 со стенда и разбор защитных заголовков",
        actual: `Проверка не завершилась: ${errMsg}`,
        impact: "Не удалось получить заголовки ответа от сервера.",
        suggestedFix: "Проверить доступность сервера и повторить HTTP-проверку.",
        evidence: { route },
      },
    ];
  } finally {
    clearTimeout(timer);
  }
}
