import type { StandVersion } from "../public-contract";
import type { ReadLeadStoreResult } from "../stand-storage";
import type { AuditBoxPct, AuditCheckItem } from "./types";

export interface LogicCheckInput {
  version: StandVersion;
  runId?: string;
  checkedAt?: string;
  uiBannerSeen: boolean;
  uiBannerText: string;
  storageRead: ReadLeadStoreResult;
  screenshotSrc?: string;
  pinBoxPct?: AuditBoxPct;
}

export function evaluateLeadLogicCheck(input: LogicCheckInput): AuditCheckItem {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const route = `/stand/${input.version}`;
  const baseSteps = [
    "Форма отправлена на тестовом стенде Kaspian Flow (Playwright)",
    input.uiBannerSeen
      ? `Сайт показал успех («${input.uiBannerText}»)`
      : "Баннер подтверждения на экране не появился",
  ];

  // Missing, uninitialized, corrupt or unreadable storage NEVER yields 0 saved leads.
  if (!input.storageRead.ok) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Проверка сохранения заявки в изолированном хранилище",
      status: "inconclusive",
      reasonCode: "logic_storage_error",
      reasonParams: {
        errorType: input.storageRead.errorType,
        error: input.storageRead.error,
        bannerSeen: input.uiBannerSeen,
        bannerText: input.uiBannerText,
      },
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "1 новая запись в изолированном тестовом хранилище после отправки формы",
      actual: `Проверка не завершилась: ${input.storageRead.error}`,
      impact: "Нельзя отличить сохранение от потери заявки при недоступном или неинициализированном хранилище.",
      suggestedFix: "Инициализировать изолированное тестовое хранилище (reset) и перезапустить прогон.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, `Чтение хранилища не удалось: ${input.storageRead.error}`],
        storageResult: {
          ok: false,
          errorType: input.storageRead.errorType,
          expectedCount: 1,
          actualCount: null,
          error: input.storageRead.error,
        },
      },
    };
  }

  const scopedLeads = input.runId
    ? input.storageRead.leads.filter((l) => l.runId === input.runId)
    : input.storageRead.leads;
  const count = scopedLeads.length;

  if (!input.uiBannerSeen) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Отсутствует подтверждение отправки в интерфейсе",
      status: "confirmed_issue",
      reasonCode: "logic_missing_ui_banner",
      reasonParams: { count },
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "UI показывает баннер «Заявка отправлена» и в хранилище ровно 1 запись",
      actual: `Подтверждение в UI не появилось · В хранилище записей: ${count}`,
      impact: "Пользователь не видит результата отправки и отправляет форму повторно или уходит.",
      suggestedFix: "Показывать явное подтверждение только после ответа 201 от сервера.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, `В хранилище обнаружено записей: ${count}`],
        storageResult: { ok: true, expectedCount: 1, actualCount: count },
      },
    };
  }

  if (count === 0) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Ложное подтверждение отправки заявки («тихая потеря лида»)",
      status: "confirmed_issue",
      reasonCode: "logic_silent_loss",
      reasonParams: { count: 0, bannerText: input.uiBannerText },
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "Ожидали 1 заявку в хранилище после баннера «Заявка отправлена»",
      actual: "Ожидали 1 заявку · Сохранено 0",
      impact:
        "Посетитель видит «Заявка отправлена» и закрывает сайт, а менеджер никогда не получит контакт — прямая потеря обращений.",
      suggestedFix:
        "Вызывать appendLead() в обработчике формы и возвращать 201 только после успешной записи.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, "Серверная запись проверена: сохранено 0 записей"],
        storageResult: { ok: true, expectedCount: 1, actualCount: 0 },
      },
    };
  }

  if (count > 1) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Дубликат записи при однократной отправке формы",
      status: "confirmed_issue",
      reasonCode: "logic_duplicates",
      reasonParams: { count, bannerText: input.uiBannerText },
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "Ровно 1 запись после однократной отправки формы",
      actual: `Найдены дубликаты · Сохранено ${count} записей вместо 1`,
      impact: "Повторные записи искажают CRM-воронку и триггерят лишние уведомления.",
      suggestedFix: "Проверить идемпотентность отправки и блокировку повторного клика на время запроса.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, `Серверная запись проверена: обнаружено ${count} дубликатов`],
        storageResult: { ok: true, expectedCount: 1, actualCount: count },
      },
    };
  }

  return {
    id: "logic-lead-persistence",
    category: "logic",
    title: "Сохранение заявки в серверном хранилище после UI-подтверждения",
    status: "passed",
    reasonCode: "logic_ok",
    reasonParams: { count: 1, bannerText: input.uiBannerText },
    dataSource: "recorded_playwright",
    checkedAt,
    expected: "Ожидали 1 заявку · UI показывает «Заявка отправлена»",
    actual: "Ожидали 1 заявку · Сохранено 1",
    impact: "Интерфейсный статус совпадает с фактической записью на сервере.",
    suggestedFix: "Не требуется: заявка гарантированно сохраняется ровно в 1 экземпляре.",
    evidence: {
      route,
      screenshotSrc: input.screenshotSrc,
      pinBoxPct: input.pinBoxPct,
      traceSteps: [...baseSteps, "Серверная запись проверена: сохранена ровно 1 запись"],
      storageResult: { ok: true, expectedCount: 1, actualCount: 1 },
    },
  };
}
