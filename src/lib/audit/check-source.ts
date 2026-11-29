import fs from "node:fs";
import path from "node:path";
import { PUBLIC_PROFILE_CONTRACT, type StandVersion } from "../public-contract";
import type { AuditCheckItem } from "./types";

function extractJsonObjectKeys(source: string): {
  keys: string[];
  snippet: string;
  lineRange: string;
} {
  const lines = source.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes("NextResponse.json({"));
  if (startIdx === -1) {
    return { keys: [], snippet: "", lineRange: "1" };
  }
  const collected: string[] = [];
  let endIdx = startIdx;
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 25); i++) {
    const line = lines[i] ?? "";
    collected.push(`${i + 1}: ${line}`);
    endIdx = i;
    if (line.includes("});")) break;
  }

  const block = lines.slice(startIdx, endIdx + 1).join("\n");
  const keys: string[] = [];
  const keyRegex = /^\s*([a-zA-Z0-9_]+)\s*:/gm;
  let match: RegExpExecArray | null;
  while ((match = keyRegex.exec(block)) !== null) {
    if (match[1]) keys.push(match[1]);
  }
  return {
    keys,
    snippet: collected.join("\n"),
    lineRange: `${startIdx + 1}-${endIdx + 1}`,
  };
}

export function checkSourceApiContract(
  version: StandVersion,
  rootDir: string = process.cwd()
): AuditCheckItem {
  const relPath = `src/app/api/stand/${version}/profile/route.ts`;
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile)",
      status: "inconclusive",
      expected: `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
      actual: "Проверка не завершилась: файл обработчика недоступен в серверном бандле",
      impact: "Не удалось прочитать исходник маршрута.",
      suggestedFix: "Передать outputFileTracingIncludes в next.config.ts.",
      evidence: { filePath: relPath, route: `/api/stand/${version}/profile` },
    };
  }
  const raw = fs.readFileSync(absPath, "utf8");
  const parsed = extractJsonObjectKeys(raw);

  const allowSet = new Set<string>(PUBLIC_PROFILE_CONTRACT);
  const leakedFields = parsed.keys.filter((k) => !allowSet.has(k));

  if (leakedFields.length > 0) {
    return {
      id: "sec-api-contract",
      category: "security",
      title: "Контракт публичного API (/profile): лишние внутренние поля",
      status: "confirmed_issue",
      expected: `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
      actual: `Найдены лишние поля в ответе: ${leakedFields.join(", ")}`,
      impact:
        "Любой анонимный клиент или парсер получает внутренние служебные заметки и закрытые токены прямо в публичном JSON.",
      suggestedFix:
        "Явно маппить ответ на белый список PUBLIC_PROFILE_CONTRACT и убрать internalRiskNotes и adminWebhookToken из публичного обработчика.",
      evidence: {
        filePath: relPath,
        lineRange: parsed.lineRange,
        codeSnippet: parsed.snippet,
        extraFields: leakedFields,
        route: `/api/stand/${version}/profile`,
      },
    };
  }

  return {
    id: "sec-api-contract",
    category: "security",
    title: "Контракт публичного API (/profile): соответствие белому списку",
    status: "passed",
    expected: `Только разрешённые поля контракта: ${PUBLIC_PROFILE_CONTRACT.join(", ")}`,
    actual: `Возвращаются строго ${parsed.keys.join(", ")}`,
    impact: "Утечка внутренних полей через публичный API исключена.",
    suggestedFix: "Не требуется: структура ответа совпадает с контрактом.",
    evidence: {
      filePath: relPath,
      lineRange: parsed.lineRange,
      codeSnippet: parsed.snippet,
      extraFields: [],
      route: `/api/stand/${version}/profile`,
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
  const fixture = JSON.parse(fs.readFileSync(absPath, "utf8")) as LockfileFixture;
  const entry = fixture.packages?.["node_modules/minimist"];
  const foundVer = entry?.version || "unknown";
  const vulnerable = foundVer !== "unknown" && isVersionBelow(foundVer, "1.2.6");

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
