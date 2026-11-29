import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const BASE_URL = (process.env.AUDIT_BASE_URL || process.argv[2] || "http://127.0.0.1:3210").replace(/\/$/, "");
const STORE_PATH =
  process.env.AUDIT_STORE_PATH || path.join(os.tmpdir(), "pre-release-auditor-leads.json");
const ROOT = process.cwd();
const REPORTS_DIR = path.join(ROOT, "public", "reports");
fs.mkdirSync(REPORTS_DIR, { recursive: true });

function readIsolatedStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { ok: true, leads: [] };
    }
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.leads)) {
      return { ok: false, error: "Malformed isolated store schema" };
    }
    return { ok: true, leads: parsed.leads };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function summarize(checks) {
  return checks.reduce(
    (acc, c) => {
      acc.total += 1;
      acc[c.status] += 1;
      return acc;
    },
    { total: 0, passed: 0, confirmed_issue: 0, needs_review: 0, inconclusive: 0 }
  );
}

async function runForVersion(browser, version) {
  // Always start from clean isolated storage
  const resetRes = await fetch(`${BASE_URL}/api/stand/reset`, { method: "POST" });
  if (!resetRes.ok) {
    throw new Error(`Failed to reset stand storage for ${version}: HTTP ${resetRes.status}`);
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const route = `/stand/${version}`;

  await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);

  await page.locator("#stand-name").fill("Алия Серикова");
  await page.locator("#stand-email").fill("demo@kaspianflow.example");
  await page.locator("#stand-company").fill("Kaspian Flow");
  await page.getByRole("button", { name: "Отправить заявку" }).click();

  const banner = page.locator("[data-stand-banner='submitted']");
  await banner.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(200);

  const bannerText = (await banner.innerText()).trim();
  const rect = await banner.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      leftPct: Number(((r.left / 1280) * 100).toFixed(2)),
      topPct: Number(((r.top / 800) * 100).toFixed(2)),
      widthPct: Number(((r.width / 1280) * 100).toFixed(2)),
      heightPct: Number(((r.height / 800) * 100).toFixed(2)),
    };
  });

  const screenshotFile = `${version}-stand.png`;
  await page.screenshot({ path: path.join(REPORTS_DIR, screenshotFile) });
  await context.close();

  // Check isolated storage outside browser
  const storeRead = readIsolatedStore();
  let logicCheck;
  if (!storeRead.ok) {
    logicCheck = {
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
        screenshotSrc: `/reports/${screenshotFile}`,
        pinBoxPct: rect,
        traceSteps: [
          "Форма отправлена (Playwright заполнил поля и нажал «Отправить заявку»)",
          `Сайт показал успех («${bannerText}»)`,
          `Чтение хранилища не удалось: ${storeRead.error}`,
        ],
        storageResult: { ok: false, expectedCount: 1, actualCount: null, error: storeRead.error },
      },
    };
  } else {
    const actualCount = storeRead.leads.length;
    const isOk = actualCount === 1;
    logicCheck = {
      id: "logic-lead-persistence",
      category: "logic",
      title: isOk
        ? "Сохранение заявки в серверном хранилище после UI-подтверждения"
        : "Ложное подтверждение отправки заявки («тихая потеря лида»)",
      status: isOk ? "passed" : "confirmed_issue",
      expected: "Ожидали 1 заявку в хранилище после баннера «Заявка отправлена»",
      actual: `Ожидали 1 заявку · Сохранено ${actualCount}`,
      impact: isOk
        ? "Интерфейсный статус совпадает с фактической записью на сервере."
        : "Посетитель видит «Заявка отправлена» и закрывает сайт, а менеджер никогда не получит контакт — прямая потеря обращений.",
      suggestedFix: isOk
        ? "Не требуется: заявка гарантированно сохраняется в хранилище."
        : "Вызывать appendLead() в /api/stand/original/leads и возвращать 201 только после записи в хранилище.",
      evidence: {
        route,
        screenshotSrc: `/reports/${screenshotFile}`,
        pinBoxPct: rect,
        traceSteps: [
          `Форма отправлена (${route})`,
          `Сайт показал успех («${bannerText}»)`,
          `Серверная запись проверена: сохранено ${actualCount}`,
        ],
        storageResult: { ok: true, expectedCount: 1, actualCount },
      },
    };
  }

  // Pull Security (source API + lockfile) & Live HTTP Params from running Next app checks
  const liveRes = await fetch(`${BASE_URL}/api/audit/live?version=${version}`);
  if (!liveRes.ok) {
    throw new Error(`Live audit endpoint failed for ${version}: HTTP ${liveRes.status}`);
  }
  const liveJson = await liveRes.json();

  const checks = [logicCheck, ...liveJson.checks];
  const report = {
    version,
    runLabel: version === "original" ? "Исходная версия (до правок)" : "Исправленная версия (после фиксов)",
    generatedAt: new Date().toISOString(),
    targetUrl: `${BASE_URL}${route}`,
    executionMode: "playwright_live_run",
    summary: summarize(checks),
    checks,
  };

  fs.writeFileSync(
    path.join(REPORTS_DIR, `${version}-report.json`),
    JSON.stringify(report, null, 2),
    "utf8"
  );
  console.log(
    `AUDIT_RUN_${version.toUpperCase()}:`,
    JSON.stringify({
      version,
      leadCount: storeRead.ok ? storeRead.leads.length : "READ_ERR",
      summary: report.summary,
      pinBoxPct: rect,
    })
  );
  return report;
}

const chromePath =
  process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await chromium.launch({
  headless: true,
  ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
});

try {
  await runForVersion(browser, "original");
  await runForVersion(browser, "fixed");
} finally {
  await browser.close();
}
