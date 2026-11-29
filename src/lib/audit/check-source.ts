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

export function parseSourceJsonObjectKeys(source: string): SourceContractParseResult {
  if (!source.trim()) {
    return { ok: false, reason: "исходник обработчика пуст" };
  }

  const lines = source.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes("NextResponse.json({"));
  if (startIdx === -1) {
    return {
      ok: false,
      reason: "неподерживаемый или динамический формат ответа (не найден объектный литерал NextResponse.json({ ... }))",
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

  return {
    ok: true,
    keys,
    snippet: collected.join("\n"),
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
}): AuditCheckItem {
  const { version, payload, sourceMatch } = opts;
  const route = `/api/stand/${version}/profile`;
  const expectedText = `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`;

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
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
    Object.fromEntries(keys.map((k) => [k, allowSet.has(k) ? "<public>" : "<EXTRA_FIELD>"])),
    null,
    2
  );

  if (leakedFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile): лишние внутренние поля",
      status: "confirmed_issue",
      expected: expectedText,
      actual: `Найдены лишние поля в JSON-ответе: ${leakedFields.join(", ")}`,
      impact:
        "Любой анонимный клиент или парсер получает внутренние служебные заметки и закрытые токены прямо в публичном JSON.",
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

function tryReadSourceMatch(
  version: StandVersion,
  rootDir: string
): SourceMatchInfo | undefined {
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
  rootDir: string = process.cwd()
): Promise<AuditCheckItem> {
  const relPath = `src/app/api/stand/${version}/profile/route.ts`;
  const route = `/api/stand/${version}/profile`;
  const sourceMatch = tryReadSourceMatch(version, rootDir);

  try {
    const res = await fetch(`${origin}${route}`, { cache: "no-store" });
    if (!res.ok) {
      return {
        id: "sec-api-contract",
        category: "security",
        title: "Контракт публичного API (/profile)",
        status: "inconclusive",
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
    return evaluateApiContractPayload({ version, payload, sourceMatch });
  } catch (err) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      expected: `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
      actual: `Проверка не завершилась: ошибка запроса/разбора JSON (${err instanceof Error ? err.message : String(err)})`,
      impact: "Не удалось прочитать фактический JSON-ответ публичного API.",
      suggestedFix: "Проверить доступность маршрута /api/stand/[version]/profile и формат ответа.",
      evidence: {
        filePath: relPath,
        lineRange: sourceMatch?.lineRange,
        codeSnippet: sourceMatch?.snippet,
        route,
      },
    };
  }
}

export function checkSourceApiContract(
  version: StandVersion,
  rootDir: string = process.cwd()
): AuditCheckItem {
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
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      expected: expectedText,
      actual: `Проверка не завершилась: ошибка чтения файла (${err instanceof Error ? err.message : String(err)})`,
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
      expected: expectedText,
      actual: `Найдены лишние поля в ответе: ${leakedFields.join(", ")}`,
      impact:
        "Любой анонимный клиент или парсер получает внутренние служебные заметки и закрытые токены прямо в публичном JSON.",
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
  const relPath = `fixtures/${version}-lockfile.json`;
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "inconclusive",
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
    return {
      id: "sec-lockfile-minimist",
      category: "security",
      title: "Проверка lockfile-фида зависимостей (minimist)",
      status: "inconclusive",
      expected: "minimist >= 1.2.6",
      actual: `Проверка не завершилась: повреждённый JSON в lockfile (${err instanceof Error ? err.message : String(err)})`,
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
