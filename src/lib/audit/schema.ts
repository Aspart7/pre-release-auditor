import type { AuditCheckItem, AuditRunReport } from "./types";

const VALID_CATEGORIES = new Set(["security", "logic", "params"]);
const VALID_STATUSES = new Set(["passed", "confirmed_issue", "needs_review", "inconclusive"]);
const VALID_VERSIONS = new Set(["original", "fixed"]);

function isCheckItemValid(item: unknown): item is AuditCheckItem {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const c = item as Record<string, unknown>;
  return (
    typeof c.id === "string" &&
    c.id.length > 0 &&
    typeof c.title === "string" &&
    typeof c.expected === "string" &&
    typeof c.actual === "string" &&
    typeof c.impact === "string" &&
    typeof c.suggestedFix === "string" &&
    typeof c.category === "string" &&
    VALID_CATEGORIES.has(c.category) &&
    typeof c.status === "string" &&
    VALID_STATUSES.has(c.status) &&
    Boolean(c.evidence && typeof c.evidence === "object" && !Array.isArray(c.evidence))
  );
}

export function validateAuditReport(
  raw: unknown
): { ok: true; report: AuditRunReport } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Отчёт не является JSON-объектом" };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "string" || !VALID_VERSIONS.has(obj.version)) {
    return { ok: false, error: "Некорректная версия стенда в отчёте" };
  }
  if (typeof obj.runLabel !== "string" || typeof obj.generatedAt !== "string") {
    return { ok: false, error: "Отсутствуют метаданные прогона (runLabel/generatedAt)" };
  }
  if (!Array.isArray(obj.checks) || obj.checks.length === 0) {
    return { ok: false, error: "Список проверок в отчёте пуст или повреждён" };
  }
  for (let i = 0; i < obj.checks.length; i++) {
    if (!isCheckItemValid(obj.checks[i])) {
      return { ok: false, error: `Повреждена структура проверки #${i + 1} в отчёте` };
    }
  }
  if (!obj.summary || typeof obj.summary !== "object" || Array.isArray(obj.summary)) {
    return { ok: false, error: "Отсутствует сводка summary в отчёте" };
  }
  return { ok: true, report: raw as AuditRunReport };
}

export function validateLiveApiResponse(
  raw: unknown
):
  | { ok: true; version: "original" | "fixed"; checkedAt: string; checks: AuditCheckItem[] }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Ответ /api/audit/live не является JSON-объектом" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.ok !== true) {
    return {
      ok: false,
      error: typeof obj.error === "string" ? obj.error : "Live-эндпоинт вернул ok: false",
    };
  }
  if (typeof obj.version !== "string" || !VALID_VERSIONS.has(obj.version)) {
    return { ok: false, error: "Некорректная версия стенда в live-ответе" };
  }
  if (typeof obj.checkedAt !== "string" || !Array.isArray(obj.checks) || obj.checks.length === 0) {
    return { ok: false, error: "Некорректный формат проверок в live-ответе" };
  }
  for (let i = 0; i < obj.checks.length; i++) {
    if (!isCheckItemValid(obj.checks[i])) {
      return { ok: false, error: `Повреждённый элемент проверки #${i + 1} в live-ответе` };
    }
  }
  return {
    ok: true,
    version: obj.version as "original" | "fixed",
    checkedAt: obj.checkedAt,
    checks: obj.checks as AuditCheckItem[],
  };
}
