# Pre-Release Site Auditor (`pre-release-auditor`)

Единая **3-в-1** диагностическая студия проверки веб-приложений перед релизом ([pre-release-auditor.vercel.app](https://pre-release-auditor.vercel.app)), построенная на **Next.js 15**, **TypeScript**, **Tailwind CSS** и **Playwright / `@sparticuz/chromium`**.

## Три модуля в одном прогоне

1. **Первый экран 1280×800 и UX-пины (`src/lib/audit/first-screen-ux.ts`)**
   - Живой рендер целевой страницы в headless Chromium (`1280×800`) с расчётом UX-оценки и интерактивными пинами по реальным координатам DOM (CTA, заголовки, навигация, перекрытия).
2. **OWASP Security & HTTP-аудит (`src/lib/audit/public-page.ts`, `src/lib/audit/security-score.ts`)**
   - Проверка HSTS, CSP (с разбором `unsafe-eval` / `*`), `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, флагов cookie (`HttpOnly`, `Secure`, `SameSite`), mixed content и небезопасных форм.
   - Детерминированный рейтинг **Grade A+..F** (`0–100`) и готовые фрагменты исправлений для Next.js и Nginx.
3. **E2E-стенд и многостраничный обход (`/?demo=1`, `src/lib/audit/browser-runner.ts`)**
   - Контролируемый стенд `/stand/original` vs `/stand/fixed`: silent lead drop (`0` vs `1` запись), контракт публичного API (`src/lib/public-contract.ts`) и проверка зависимостей по lockfile.
   - Для владельцев домена — подтверждение через проверочный файл и обход публичных страниц с фиксацией JS-ошибок, битых ссылок и сетевых сбоев.

## Локальный запуск и проверка

```bash
npm install
npm test
npm run typecheck
npm run lint
npm run build

# Запуск и локальная регенерация отчётов E2E-стенда:
npm run start -- -p 3210 -H 127.0.0.1
npm run audit:run http://127.0.0.1:3210
```
