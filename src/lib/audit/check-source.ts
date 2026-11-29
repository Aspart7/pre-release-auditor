import fs from "node:fs";
import path from "node:path";
import { PUBLIC_PROFILE_CONTRACT, type StandVersion } from "../public-contract";
import type { AuditCheckItem } from "./types";

export type SourceContractParseResult =
  | {
      ok: true;
      keys: string[];
      snippet: string;
      lineRange: string;
    }
  | {
      ok: false;
      reason: string;
    };

function redactSnippetValues(snippet: string, allowSet: Set<string>): string {
  return snippet
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^(\s*\d+:\s*)([a-zA-Z0-9_]+)\s*:\s*["'`].*["'`](\s*,?)$/);
      if (m && m[2] && !allowSet.has(m[2])) {
        return `${m[1]}${m[2]}: "<redacted>"${m[3] ?? ""}`;
      }
      return line;
    })
    .join("\n");
}

export function parseSourceJsonObjectKeys(source: string): SourceContractParseResult {
  if (!source.trim()) {
    return { ok: false, reason: "исходник обработчика пуст" };
  }

  const lines = source.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes("NextResponse.json({"));
  if (startIdx === -1) {
    return {
      ok: false,
      reason: "неподдерживаемый или динамический формат ответа (не найден объектный литерал NextResponse.json({ ... }))",
    };
  }

  const collected: string[] = [];
  let endIdx = -1;
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 30); i++) {
    const line = lines[i] ?? "";
    collected.push(`${i + 1}: ${line}`);
    if (line.includes("});")) {
      endIdx = i;
      break;
    }
  }

  if (endIdx === -1) {
    return {
      ok: false,
      reason: "не удалось определить границы объекта NextResponse.json({ ... });",
    };
  }

  const innerLines = lines.slice(startIdx + 1, endIdx).join("\n");
  if (/\.\.\./.test(innerLines)) {
    return {
      ok: false,
      reason: "обнаружен spread-оператор (...) в объекте ответа — статический список ключей неполный",
    };
  }
  if (/^\s*\[[^\]]+\]\s*:/m.test(innerLines)) {
    return {
      ok: false,
      reason: "обнаружены вычисляемые ключи ([expr]: ...) в объекте ответа",
    };
  }

  const block = lines.slice(startIdx, endIdx + 1).join("\n");
  const keys: string[] = [];
  const keyRegex = /^\s*([a-zA-Z0-9_]+)\s*:/gm;
  let match: RegExpExecArray | null;
  while ((match = keyRegex.exec(block)) !== null) {
    if (match[1]) keys.push(match[1]);
  }

  if (keys.length === 0) {
    return {
      ok: false,
      reason: "в теле NextResponse.json({ ... }) не распознано ни одного статического поля",
    };
  }

  const allowSet = new Set<string>(PUBLIC_PROFILE_CONTRACT);
  return {
    ok: true,
    keys,
    snippet: redactSnippetValues(collected.join("\n"), allowSet),
    lineRange: `${startIdx + 1}-${endIdx + 1}`,
  };
}

export interface SourceMatchInfo {
  filePath: string;
  lineRange: string;
  snippet: string;
}

export function evaluateApiContractPayload(opts: {
  version: StandVersion;
  payload: unknown;
  sourceMatch?: SourceMatchInfo;
  checkedAt?: string;
}): AuditCheckItem {
  const { version, payload, sourceMatch } = opts;
  const checkedAt = opts.checkedAt ?? new Date().toISOString();
  const route = `/api/stand/${version}/profile`;
  const expectedText = `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`;

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_invalid_json",
      reasonParams: { route },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: "Проверка не завершилась: ответ API не является JSON-объектом",
      impact: "Невозможно подтвердить отсутствие утечки лишних полей при некорректном формате ответа.",
      suggestedFix: "Проверить, что маршрут возвращает JSON-объект в формате PUBLIC_PROFILE_CONTRACT.",
      evidence: {
        route,
        ...(sourceMatch
          ? {
              filePath: sourceMatch.filePath,
              lineRange: sourceMatch.lineRange,
              codeSnippet: sourceMatch.snippet,
            }
          : {}),
      },
    };
  }

  const keys = Object.keys(payload as Record<string, unknown>);
  if (keys.length === 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_empty_object",
      reasonParams: { route },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: "Проверка не завершилась: API вернул пустой JSON-объект без полей контракта",
      impact: "Пустой ответ не может считаться успешным прохождением проверки публичного контракта.",
      suggestedFix: "Проверить обработчик /profile на корректную сериализацию полей контракта.",
      evidence: {
        route,
        ...(sourceMatch
          ? {
              filePath: sourceMatch.filePath,
              lineRange: sourceMatch.lineRange,
              codeSnippet: sourceMatch.snippet,
            }
          : {}),
      },
    };
  }

  const allowSet = new Set<string>(PUBLIC_PROFILE_CONTRACT);
  const leakedFields = keys.filter((k) => !allowSet.has(k));
  const missingFields = PUBLIC_PROFILE_CONTRACT.filter((k) => !keys.includes(k));

  const safeResponsePreview = JSON.stringify(
    Object.fromEntries(keys.map((k) => [k, allowSet.has(k) ? "<allowed>" : "<EXTRA_REDACTED>"])),
    null,
    2
  );

  if (leakedFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile): лишние внутренние поля",
      status: "confirmed_issue",
      reasonCode: "api_extra_fields",
      reasonParams: { route, fields: leakedFields.join(", ") },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Найдены лишние поля в JSON-ответе: ${leakedFields.join(", ")}`,
      impact:
        "Любой анонимный клиент или парсер получает внутренние служебные заметки и закрытые поля прямо в публичном JSON.",
      suggestedFix:
        "Явно маппить ответ на белый список PUBLIC_PROFILE_CONTRACT и убрать лишние поля из публичного обработчика.",
      evidence: {
        filePath: sourceMatch?.filePath ?? `src/app/api/stand/${version}/profile/route.ts`,
        lineRange: sourceMatch?.lineRange,
        codeSnippet: sourceMatch?.snippet ?? safeResponsePreview,
        extraFields: leakedFields,
        route,
      },
    };
  }

  if (missingFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_missing_fields",
      reasonParams: { route, fields: missingFields.join(", ") },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Проверка не завершилась: отсутствуют ожидаемые поля контракта (${missingFields.join(", ")})`,
      impact: "Ответ API не соответствует полному контракту — нельзя подтвердить корректность отдачи.",
      suggestedFix: "Восстановить обязательные поля PUBLIC_PROFILE_CONTRACT в ответе обработчика.",
      evidence: {
        filePath: sourceMatch?.filePath ?? `src/app/api/stand/${version}/profile/route.ts`,
        lineRange: sourceMatch?.lineRange,
        codeSnippet: sourceMatch?.snippet ?? safeResponsePreview,
        extraFields: [],
        route,
      },
    };
  }

  return {
    id: "sec-api-contract",
    category: "security",
    title: "Контракт публичного API (/profile): соответствие белому списку",
    status: "passed",
    reasonCode: "api_contract_ok",
    reasonParams: { route, fields: keys.join(", ") },
    dataSource: "live_stand_request",
    checkedAt,
    expected: expectedText,
    actual: `JSON-ответ содержит строго разрешённые поля: ${keys.join(", ")}`,
    impact: "Утечка внутренних полей через публичный API исключена.",
    suggestedFix: "Не требуется: структура фактического ответа и исходника совпадает с контрактом.",
    evidence: {
      filePath: sourceMatch?.filePath ?? `src/app/api/stand/${version}/profile/route.ts`,
      lineRange: sourceMatch?.lineRange,
      codeSnippet: sourceMatch?.snippet ?? safeResponsePreview,
      extraFields: [],
      route,
    },
  };
}

function tryReadSourceMatch(version: StandVersion, rootDir: string): SourceMatchInfo | undefined {
  const relPath = `src/app/api/stand/${version}/profile/route.ts`;
  const absPath = path.join(rootDir, relPath);
  try {
    if (!fs.existsSync(absPath)) return undefined;
    const raw = fs.readFileSync(absPath, "utf8");
    const parsed = parseSourceJsonObjectKeys(raw);
    if (!parsed.ok) return undefined;
    return {
      filePath: relPath,
      lineRange: parsed.lineRange,
      snippet: parsed.snippet,
    };
  } catch {
    return undefined;
  }
}

export async function checkLiveApiContract(
  origin: string,
  version: StandVersion,
  rootDir: string = process.cwd(),
  options?: { timeoutMs?: number; fetcher?: typeof fetch }
): Promise<AuditCheckItem> {
  const checkedAt = new Date().toISOString();
  const relPath = `src/app/api/stand/${version}/profile/route.ts`;
  const route = version === "fixed" ? "/api/stand/fixed/profile" : "/api/stand/original/profile";
  const sourceMatch = tryReadSourceMatch(version, rootDir);
  const fetcher = options?.fetcher ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetcher(`${origin.replace(/\/$/, "")}${route}`, {
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status < 200 || res.status >= 300) {
      return {
        id: "sec-api-contract",
        category: "security",
        title: "Контракт публичного API (/profile)",
        status: "inconclusive",
        reasonCode: "api_http_non_2xx",
        reasonParams: { route, status: res.status },
        dataSource: "live_stand_request",
        checkedAt,
        expected: `HTTP 200 и поля: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
        actual: `Проверка не завершилась: ${route} вернул HTTP ${res.status}`,
        impact: "Не удалось получить фактический ответ публичного API для сверки с контрактом.",
        suggestedFix: "Убедиться, что маршрут отвечает 200 OK с JSON-объектом.",
        evidence: {
          filePath: relPath,
          lineRange: sourceMatch?.lineRange,
          codeSnippet: sourceMatch?.snippet,
          route,
        },
      };
    }

    const payload: unknown = await res.json();
    return evaluateApiContractPayload({ version, payload, sourceMatch, checkedAt });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const rawErr = err instanceof Error ? err.message : String(err);
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: isTimeout ? "api_timeout" : "api_unreachable",
      reasonParams: isTimeout ? { route, timeoutMs } : { route, error: rawErr },
      dataSource: "live_stand_request",
      checkedAt,
      expected: `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
      actual: `Проверка не завершилась: ${isTimeout ? `таймаут (${timeoutMs} мс)` : rawErr}`,
      impact: "Не удалось прочитать фактический JSON-ответ публичного API.",
      suggestedFix: "Проверить доступность маршрута /api/stand/[version]/profile и формат ответа.",
      evidence: {
        filePath: relPath,
        lineRange: sourceMatch?.lineRange,
        codeSnippet: sourceMatch?.snippet,
        route,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export function checkSourceApiContract(
  version: StandVersion,
  rootDir: string = process.cwd()
): AuditCheckItem {
  const checkedAt = new Date().toISOString();
  const relPath = `src/app/api/stand/${version}/profile/route.ts`;
  const absPath = path.join(rootDir, relPath);
  const route = `/api/stand/${version}/profile`;
  const expectedText = `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`;

  if (!fs.existsSync(absPath)) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_source_missing",
      reasonParams: { filePath: relPath, route },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: "Проверка не завершилась: файл обработчика недоступен в серверном бандле",
      impact: "Не удалось прочитать исходник маршрута.",
      suggestedFix: "Передать outputFileTracingIncludes в next.config.ts.",
      evidence: { filePath: relPath, route },
    };
  }

  let raw = "";
  try {
    raw = fs.readFileSync(absPath, "utf8");
  } catch (err) {
    const rawErr = err instanceof Error ? err.message : String(err);
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_source_read_error",
      reasonParams: { filePath: relPath, route, error: rawErr },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Проверка не завершилась: ошибка чтения файла (${rawErr})`,
      impact: "Не удалось прочитать исходник маршрута.",
      suggestedFix: "Проверить права доступа к файлу обработчика.",
      evidence: { filePath: relPath, route },
    };
  }

  const parsed = parseSourceJsonObjectKeys(raw);
  if (!parsed.ok) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_source_unparseable",
      reasonParams: { filePath: relPath, route },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Проверка не завершилась: ${parsed.reason}`,
      impact:
        "Статический анализатор не смог достоверно разобрать возвращаемые поля — отсутствие находок не считается подтверждённым прохождением.",
      suggestedFix: "Проверить фактический JSON-ответ обработчика или привести ответ к явному объекту.",
      evidence: { filePath: relPath, route },
    };
  }

  const allowSet = new Set<string>(PUBLIC_PROFILE_CONTRACT);
  const leakedFields = parsed.keys.filter((k) => !allowSet.has(k));
  const missingFields = PUBLIC_PROFILE_CONTRACT.filter((k) => !parsed.keys.includes(k));

  if (leakedFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile): лишние внутренние поля",
      status: "confirmed_issue",
      reasonCode: "api_extra_fields",
      reasonParams: { route, fields: leakedFields.join(", ") },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Найдены лишние поля в ответе: ${leakedFields.join(", ")}`,
      impact:
        "Любой анонимный клиент или парсер получает внутренние служебные заметки и закрытые поля прямо в публичном JSON.",
      suggestedFix:
        "Явно маппить ответ на белый список PUBLIC_PROFILE_CONTRACT и убрать лишние поля из публичного обработчика.",
      evidence: {
        filePath: relPath,
        lineRange: parsed.lineRange,
        codeSnippet: parsed.snippet,
        extraFields: leakedFields,
        route,
      },
    };
  }

  if (missingFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      reasonCode: "api_missing_fields",
      reasonParams: { route, fields: missingFields.join(", ") },
      dataSource: "live_stand_request",
      checkedAt,
      expected: expectedText,
      actual: `Проверка не завершилась: в ответе отсутствуют ожидаемые поля контракта (${missingFields.join(", ")})`,
      impact: "Неполный набор полей не подтверждает корректную реализацию публичного контракта.",
      suggestedFix: "Проверить, что возвращаются все поля PUBLIC_PROFILE_CONTRACT.",
      evidence: {
        filePath: relPath,
        lineRange: parsed.lineRange,
        codeSnippet: parsed.snippet,
        extraFields: [],
        route,
      },
    };
  }

  return {
    id: "sec-api-contract",
    category: "security",
    title: "Контракт публичного API (/profile): соответствие белому списку",
    status: "passed",
    reasonCode: "api_contract_ok",
    reasonParams: { route, fields: parsed.keys.join(", ") },
    dataSource: "live_stand_request",
    checkedAt,
    expected: expectedText,
    actual: `Возвращаются строго ${parsed.keys.join(", ")}`,
    impact: "Утечка внутренних полей через публичный API исключена.",
    suggestedFix: "Не требуется: структура ответа совпадает с контрактом.",
    evidence: {
      filePath: relPath,
      lineRange: parsed.lineRange,
      codeSnippet: parsed.snippet,
      extraFields: [],
      route,
    },
  };
}

interface LockfileFixture {
  packages?: Record<string, { version?: string; resolved?: string }>;
}

function isVersionBelow(current: string, minSafe: string): boolean {
  const a = current.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const b = minSafe.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av < bv) return true;
    if (av > bv) return false;
  }
  return false;
}

export function checkDependencyLockfile(
  version: StandVersion,
  rootDir: string = process.cwd()
): AuditCheckItem {
  const checkedAt = new Date().toISOString();
  const relPath = `fixtures/${version}-lockfile.json`;
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "inconclusive",
      reasonCode: "lockfile_missing",
      reasonParams: { filePath: relPath },
      dataSource: "fixture_lockfile",
      checkedAt,
      expected: "minimist >= 1.2.6",
      actual: "Проверка не завершилась: фикстура lockfile недоступна в серверном бандле",
      impact: "Не удалось прочитать lockfile-фид.",
      suggestedFix: "Передать fixtures/*.json в outputFileTracingIncludes.",
      evidence: { filePath: relPath },
    };
  }

  let fixture: LockfileFixture;
  try {
    fixture = JSON.parse(fs.readFileSync(absPath, "utf8")) as LockfileFixture;
  } catch (err) {
    const rawErr = err instanceof Error ? err.message : String(err);
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "inconclusive",
      reasonCode: "lockfile_corrupt",
      reasonParams: { filePath: relPath, error: rawErr },
      dataSource: "fixture_lockfile",
      checkedAt,
      expected: "minimist >= 1.2.6",
      actual: `Проверка не завершилась: повреждённый JSON в lockfile (${rawErr})`,
      impact: "Некорректный lockfile не позволяет подтвердить безопасность зависимостей.",
      suggestedFix: "Проверить синтаксис JSON в lockfile-фикстуре.",
      evidence: { filePath: relPath },
    };
  }

  const entry = fixture?.packages?.["node_modules/minimist"];
  const foundVer = entry?.version;
  if (typeof foundVer !== "string" || !/^\d+\.\d+\.\d+/.test(foundVer)) {
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "inconclusive",
      reasonCode: "lockfile_bad_semver",
      reasonParams: { filePath: relPath },
      dataSource: "fixture_lockfile",
      checkedAt,
      expected: "minimist >= 1.2.6",
      actual: "Проверка не завершилась: не удалось распознать semver-версию minimist в lockfile",
      impact: "Отсутствие корректной версии зависимости не может засчитываться как «Прошло».",
      suggestedFix: "Проверить поле packages[\"node_modules/minimist\"].version в lockfile.",
      evidence: { filePath: relPath },
    };
  }

  const vulnerable = isVersionBelow(foundVer, "1.2.6");
  if (vulnerable) {
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "confirmed_issue",
      reasonCode: "lockfile_vulnerable",
      reasonParams: { version: foundVer, advisory: "GHSA-xvch-5gv4-984h" },
      dataSource: "fixture_lockfile",
      checkedAt,
      expected: "minimist >= 1.2.6 (без известных бюллетеней Prototype Pollution)",
      actual: `Зафиксирована уязвимая версия minimist@${foundVer} в тестовом lockfile`,
      impact:
        "Уязвимость Prototype Pollution (GHSA-xvch-5gv4-984h / CVE-2021-44906) при разборе недоверенных аргументов.",
      suggestedFix: "Обновить зависимость в lockfile до minimist >= 1.2.6 (рекомендуемо 1.2.8+).",
      evidence: {
        filePath: relPath,
        packageVersion: `minimist@${foundVer}`,
        advisoryId: "GHSA-xvch-5gv4-984h (CVE-2021-44906)",
        advisoryUrl: "https://github.com/advisories/GHSA-xvch-5gv4-984h",
        codeSnippet: `"node_modules/minimist": {\n  "version": "${foundVer}"\n}`,
      },
    };
  }

  return {
    id: "sec-lockfile-minimist",
    category: "security",
    title: "Проверка lockfile-фида зависимостей (minimist)",
    status: "passed",
    reasonCode: "lockfile_ok",
    reasonParams: { version: foundVer },
    dataSource: "fixture_lockfile",
    checkedAt,
    expected: "minimist >= 1.2.6",
    actual: `Зафиксирована актуальная версия minimist@${foundVer}`,
    impact: "Известный бюллетень GHSA-xvch-5gv4-984h закрыт.",
    suggestedFix: "Не требуется: версия в тестовом lockfile актуальна.",
    evidence: {
      filePath: relPath,
      packageVersion: `minimist@${foundVer}`,
      advisoryId: "GHSA-xvch-5gv4-984h (patched >= 1.2.6)",
      advisoryUrl: "https://github.com/advisories/GHSA-xvch-5gv4-984h",
      codeSnippet: `"node_modules/minimist": {\n  "version": "${foundVer}"\n}`,
    },
  };
}
