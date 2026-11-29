import type { StandVersion } from "../public-contract";
import type { ReadLeadStoreResult } from "../stand-storage";
import type { AuditBoxPct, AuditCheckItem } from "./types";

export interface LogicCheckInput {
  version: StandVersion;
  uiBannerSeen: boolean;
  uiBannerText: string;
  storageRead: ReadLeadStoreResult;
  screenshotSrc?: string;
  pinBoxPct?: AuditBoxPct;
}

export function evaluateLeadLogicCheck(input: LogicCheckInput): AuditCheckItem {
  const route = `/stand/${input.version}`;
  const baseSteps = [
    "Форма отправлена (Playwright заполнил имя, email, компанию и нажал «Отправить заявку»)",
    input.uiBannerSeen
      ? `Сайт показал успех («${input.uiBannerText}»)`
      : "Баннер подтверждения на экране не появился",
  ];

  // Crucial guard: never claim "0 saved leads" if reading isolated storage failed.
  if (!input.storageRead.ok) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Проверка сохранения заявки в изолированном хранилище",
      status: "inconclusive",
      expected: "1 новая запись в тестовом хранилище после сообщения «Заявка отправлена»",
      actual: "Проверка не завершилась: ошибка чтения тестового хранилища",
      impact: "Нельзя подтвердить, сохранилась заявка или потерялась.",
      suggestedFix: "Восстановить доступ к изолированному хранилищу и перезапустить прогон.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, `Чтение хранилища не удалось: ${input.storageRead.error}`],
        storageResult: {
          ok: false,
          expectedCount: 1,
          actualCount: null,
          error: input.storageRead.error,
        },
      },
    };
  }

  const count = input.storageRead.leads.length;
  if (!input.uiBannerSeen || count !== 1) {
    return {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Ложное подтверждение отправки заявки («тихая потеря лида»)",
      status: "confirmed_issue",
      expected: "Ожидали 1 заявку в хранилище после баннера «Заявка отправлена»",
      actual: `Ожидали 1 заявку · Сохранено ${count}`,
      impact:
        "Посетитель видит «Заявка отправлена» и закрывает сайт, а менеджер никогда не получит контакт — прямая потеря обращений.",
      suggestedFix:
        "Вызывать appendLead() в /api/stand/.../leads и возвращать 201 только после успешной записи на диск/в БД.",
      evidence: {
        route,
        screenshotSrc: input.screenshotSrc,
        pinBoxPct: input.pinBoxPct,
        traceSteps: [...baseSteps, `Серверная запись проверена: сохранено ${count} записей`],
        storageResult: {
          ok: true,
          expectedCount: 1,
          actualCount: count,
        },
      },
    };
  }

  return {
    id: "logic-lead-persistence",
    category: "logic",
    title: "Сохранение заявки в серверном хранилище после UI-подтверждения",
    status: "passed",
    expected: "Ожидали 1 заявку · UI показывает «Заявка отправлена»",
    actual: `Ожидали 1 заявку · Сохранено ${count}`,
    impact: "Интерфейсный статус совпадает с фактической записью на сервере.",
    suggestedFix: "Не требуется: заявка гарантированно сохраняется в хранилище.",
    evidence: {
      route,
      screenshotSrc: input.screenshotSrc,
      pinBoxPct: input.pinBoxPct,
      traceSteps: [...baseSteps, `Серверная запись проверена: сохранено ${count} запись`],
      storageResult: {
        ok: true,
        expectedCount: 1,
        actualCount: count,
      },
    },
  };
}
