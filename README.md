# Проверка сайта перед релизом (`pre-release-auditor`)

Интерактивный веб-аудитор, который за 30 секунд показывает три вида проверок на двух версиях тестового стенда **Kaspian Flow** (`/stand/original` и `/stand/fixed`) в едином формате отчёта со статусами **«Прошло»**, **«Подтверждена проблема»**, **«Требует проверки»** и **«Проверка не завершилась»**.

## Три типа проверок

1. **Уязвимости (`src/lib/audit/check-source.ts`)**
   - **Контракт публичного API**: разбирает исходный код `/api/stand/*/profile/route.ts` и сверяет возвращаемые поля с белым списком `PUBLIC_PROFILE_CONTRACT` (`src/lib/public-contract.ts`). В `original` находит внутренние поля `internalRiskNotes` и `adminWebhookToken`, в `fixed` — подтверждает соответствие контракту.
   - **Проверка зависимостей по lockfile-фиду**: проверяет изолированный `fixtures/*-lockfile.json` (без уязвимых пакетов в самом рабочем приложении) — в `original` находит `minimist@1.2.5` (`GHSA-xvch-5gv4-984h` / `CVE-2021-44906`), в `fixed` (`1.2.8`) — статус «Прошло».

2. **Логика сайта (`scripts/run-audit.mjs` + `src/lib/audit/check-logic.ts`)**
   - Playwright сбрасывает изолированное хранилище (`AUDIT_STORE_PATH`), открывает `/stand/original` и `/stand/fixed`, заполняет форму заявки и нажимает «Отправить заявку».
   - На обоих стендах интерфейс выводит баннер **«Заявка отправлена»** (`[data-stand-banner='submitted']`), снимается скриншот `1280×800` и измеряются координаты баннера.
   - Независимая проверка читает изолированное хранилище: в `original` подтверждается **0 записей** (тихая потеря лида), в `fixed` — **ровно 1 запись**. При сбое чтения хранилища результат честно помечается как **«Проверка не завершилась»** (никогда не подменяется на «0 заявок»).

3. **Параметры сайта (`src/lib/audit/check-http.ts`)**
   - Живой HTTP-запрос к `/stand/original` и `/stand/fixed` оценивает 3 правила:
     - `Set-Cookie` (`stand_session`): наличие `HttpOnly`, `Secure`, `SameSite=Lax/Strict`;
     - `Content-Security-Policy`: наличие политики и `frame-ancestors 'none'`;
     - `X-Content-Type-Options: nosniff`.

## Живой запуск vs запись на публичном хостинге

- На Vercel **HTTP-проверки параметров** и **проверки исходного кода API / lockfile** выполняются на сервере вживую через `/api/audit/live?version=...`.
- Вкладка **«Логика»** в публичной веб-версии воспроизводит фактически записанные Playwright-прогоны (**«Запись тестового прогона»** из `public/reports/original-report.json` и `fixed-report.json`), так как serverless-окружение не запускает полный Chromium в анонимном запросе без регистрации.

## Как воспроизвести тесты и перегенерировать отчёты локально

```bash
npm install
npm test
npm run typecheck
npm run lint
npm run build

# Запустить Next.js (например, на 127.0.0.1:3210) и перегенерировать отчёты Playwright:
npm run start -- -p 3210 -H 127.0.0.1
npm run audit:run http://127.0.0.1:3210
```
