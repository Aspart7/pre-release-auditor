import type { StandVersion } from "../public-contract";
import type { AuditCheckItem } from "./types";

export interface HttpHeaderSnapshot {
  route: string;
  setCookie: string | null;
  csp: string | null;
  xContentTypeOptions: string | null;
}

export function evaluateHttpParameters(snapshot: HttpHeaderSnapshot): AuditCheckItem[] {
  const cookie = snapshot.setCookie || "";
  const hasHttpOnly = /;\s*HttpOnly/i.test(cookie);
  const hasSecure = /;\s*Secure/i.test(cookie);
  const hasSameSite = /;\s*SameSite=(Strict|Lax)/i.test(cookie);
  const cookieOk = Boolean(cookie) && hasHttpOnly && hasSecure && hasSameSite;

  const missingFlags = [
    !hasHttpOnly ? "HttpOnly" : null,
    !hasSecure ? "Secure" : null,
    !hasSameSite ? "SameSite" : null,
  ].filter(Boolean);

  const cookieCheck: AuditCheckItem = {
    id: "param-cookie-flags",
    category: "params",
    title: "Атрибуты сессионной cookie (stand_session)",
    status: cookieOk ? "passed" : "confirmed_issue",
    expected: "Set-Cookie содержит HttpOnly, Secure и SameSite=Lax/Strict",
    actual: cookie
      ? missingFlags.length > 0
        ? `Cookie найдена, отсутствуют флаги: ${missingFlags.join(", ")}`
        : "Установлены HttpOnly; Secure; SameSite=Lax"
      : "Заголовок Set-Cookie отсутствует",
    impact:
      "Без HttpOnly и SameSite клиентский скрипт может прочитать cookie или отправить запрос с чужого сайта (XSS/CSRF).",
    suggestedFix:
      "Добавить ; HttpOnly; Secure; SameSite=Lax к сессионной cookie в middleware / Set-Cookie.",
    evidence: {
      route: snapshot.route,
      headerSnippet: cookie ? `Set-Cookie: ${cookie.replace(/=[^;]+/, "=***")}` : "Set-Cookie: <missing>",
    },
  };

  const csp = snapshot.csp || "";
  const cspOk = Boolean(csp) && /frame-ancestors\s+'none'/i.test(csp);
  const cspCheck: AuditCheckItem = {
    id: "param-csp",
    category: "params",
    title: "Заголовок Content-Security-Policy (CSP)",
    status: cspOk ? "passed" : "confirmed_issue",
    expected: "Задан Content-Security-Policy с default-src 'self' и frame-ancestors 'none'",
    actual: csp ? `Установлен: ${csp.slice(0, 88)}...` : "Заголовок Content-Security-Policy отсутствует",
    impact:
      "Браузер не ограничивает загрузку посторонних скриптов и позволяет встраивать страницу в скрытый iframe (кликджекинг).",
    suggestedFix:
      "Включить Content-Security-Policy с default-src 'self' и frame-ancestors 'none'.",
    evidence: {
      route: snapshot.route,
      headerSnippet: csp ? `Content-Security-Policy: ${csp}` : "Content-Security-Policy: <missing>",
    },
  };

  const xcto = snapshot.xContentTypeOptions || "";
  const xctoOk = xcto.trim().toLowerCase() === "nosniff";
  const xctoCheck: AuditCheckItem = {
    id: "param-nosniff",
    category: "params",
    title: "Защита от MIME-sniffing (X-Content-Type-Options)",
    status: xctoOk ? "passed" : "confirmed_issue",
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
  version: StandVersion
): Promise<AuditCheckItem[]> {
  const route = `/stand/${version}`;
  const url = `${baseUrl.replace(/\/$/, "")}${route}`;
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual" });
    return evaluateHttpParameters({
      route,
      setCookie: res.headers.get("set-cookie"),
      csp: res.headers.get("content-security-policy"),
      xContentTypeOptions: res.headers.get("x-content-type-options"),
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Network request failed";
    return [
      {
        id: "param-http-unreachable",
        category: "params",
        title: `HTTP-проверка маршрута ${route}`,
        status: "inconclusive",
        expected: "HTTP 200 со стенда и разбор защитных заголовков",
        actual: `Запрос завершился ошибкой: ${errMsg}`,
        impact: "Не удалось получить заголовки ответа от сервера.",
        suggestedFix: "Проверить доступность сервера и повторить HTTP-проверку.",
        evidence: { route },
      },
    ];
  }
}
