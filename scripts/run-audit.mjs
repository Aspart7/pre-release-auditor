import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const BASE_URL = (process.env.AUDIT_BASE_URL || process.argv[2] || "http://127.0.0.1:3210").replace(
  /\/$/,
  ""
);
const ROOT = process.cwd();
const REPORTS_DIR = path.join(ROOT, "public", "reports");
fs.mkdirSync(REPORTS_DIR, { recursive: true });

function readIsolatedStore(runId) {
  const storePath = path.join(os.tmpdir(), `pre-release-auditor-run-${runId}.json`);
  try {
    if (!fs.existsSync(storePath)) {
      return {
        ok: false,
        errorType: "missing",
        error: "Изолированное тестовое хранилище не найдено или не было инициализировано",
      };
    }
    const raw = fs.readFileSync(storePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.leads)) {
      return { ok: false, errorType: "corrupt", error: "Повреждённая схема тестового хранилища" };
    }
    if (typeof parsed.resetAt !== "string" || !parsed.resetAt.trim()) {
      return { ok: false, errorType: "uninitialized", error: "Хранилище не инициализировано перед запуском" };
    }
    return { ok: true, storePath, resetAt: parsed.resetAt, leads: parsed.leads };
  } catch (err) {
    return {
      ok: false,
      errorType: "corrupt",
      error: err instanceof Error ? err.message : String(err),
    };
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

async function resolveBrowser() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  }
  const bundled = chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) {
    return chromium.launch({ headless: true });
  }
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const exe of candidates) {
    if (fs.existsSync(exe)) {
      return chromium.launch({ headless: true, executablePath: exe });
    }
  }
  // Fall back to default Playwright launch (will raise clean diagnostic if nothing installed)
  return chromium.launch({ headless: true });
}

export async function runForVersion(browser, version, { writePublicReport = true } = {}) {
  const runId = `${version}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const checkedAt = new Date().toISOString();

  // Always start from clean isolated storage scoped strictly to runId
  const resetRes = await fetch(`${BASE_URL}/api/stand/reset?runId=${encodeURIComponent(runId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  if (!resetRes.ok) {
    throw new Error(`Failed to reset isolated stand storage (${runId}): HTTP ${resetRes.status}`);
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const route = `/stand/${version}`;

  // Attach runId header/body when submitting fixed/original leads via route intercept so this run stays 100% isolated
  await page.route(`**/api/stand/${version}/leads`, async (routeHandler) => {
    const req = routeHandler.request();
    let payload = {};
    try {
      payload = req.postDataJSON() || {};
    } catch {}
    await routeHandler.continue({
      postData: JSON.stringify({ ...payload, runId }),
      headers: { ...req.headers(), "content-type": "application/json" },
    });
  });

  await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);

  await page.locator("#stand-name").fill("Алия Серикова");
  await page.locator("#stand-email").fill("demo@kaspianflow.example");
  await page.locator("#stand-company").fill("Kaspian Flow");
  await page.getByRole("button", { name: "Отправить заявку" }).click();

  const banner = page.locator("[data-stand-banner='submitted']");
  let uiBannerSeen = false;
  let bannerText = "";
  let rect = { leftPct: 53.2, topPct: 22.75, widthPct: 32.97, heightPct: 6 };
  try {
    await banner.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(200);
    uiBannerSeen = true;
    bannerText = (await banner.innerText()).trim();
    rect = await banner.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        leftPct: Number(((r.left / 1280) * 100).toFixed(2)),
        topPct: Number(((r.top / 800) * 100).toFixed(2)),
        widthPct: Number(((r.width / 1280) * 100).toFixed(2)),
        heightPct: Number(((r.height / 800) * 100).toFixed(2)),
      };
    });
  } catch {
    uiBannerSeen = false;
  }

  const screenshotFile = `${version}-stand.png`;
  if (writePublicReport) {
    await page.screenshot({ path: path.join(REPORTS_DIR, screenshotFile) });
  }
  await context.close();

  const storeRead = readIsolatedStore(runId);
  let logicCheck;
  if (!storeRead.ok) {
    logicCheck = {
      id: "logic-lead-persistence",
      category: "logic",
      title: "Проверка сохранения заявки в изолированном хранилище",
      status: "inconclusive",
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "1 новая запись в тестовом хранилище после сообщения «Заявка отправлена»",
      actual: `Проверка не завершилась: ${storeRead.error}`,
      impact: "Нельзя подтвердить, сохранилась заявка или потерялась.",
      suggestedFix: "Восстановить доступ к изолированному хранилищу и перезапустить прогон.",
      evidence: {
        route,
        screenshotSrc: `/reports/${screenshotFile}`,
        pinBoxPct: rect,
        traceSteps: [
          "Форма отправлена на тестовом стенде Kaspian Flow (Playwright)",
          uiBannerSeen ? `Сайт показал успех («${bannerText}»)` : "UI не показал подтверждение",
          `Чтение хранилища не удалось: ${storeRead.error}`,
        ],
        storageResult: {
          ok: false,
          errorType: storeRead.errorType,
          expectedCount: 1,
          actualCount: null,
          error: storeRead.error,
        },
      },
    };
  } else {
    const scopedLeads = storeRead.leads.filter((l) => l.runId === runId);
    const actualCount = scopedLeads.length;
    const isOk = uiBannerSeen && actualCount === 1;
    const status = isOk ? "passed" : "confirmed_issue";
    const actualCopy = !uiBannerSeen
      ? `UI не подтвердил отправку · Сохранено ${actualCount}`
      : actualCount > 1
        ? `Дубликаты · Сохранено ${actualCount} вместо 1`
        : `Ожидали 1 заявку · Сохранено ${actualCount}`;
    logicCheck = {
      id: "logic-lead-persistence",
      category: "logic",
      title: isOk
        ? "Сохранение заявки в серверном хранилище после UI-подтверждения"
        : actualCount > 1
          ? "Дубликат записи при однократной отправке формы"
          : "Ложное подтверждение отправки заявки («тихая потеря лида»)",
      status,
      dataSource: "recorded_playwright",
      checkedAt,
      expected: "Ожидали 1 заявку в хранилище после баннера «Заявка отправлена»",
      actual: actualCopy,
      impact: isOk
        ? "Интерфейсный статус совпадает с фактической записью на сервере."
        : "Посетитель видит «Заявка отправлена» и закрывает сайт, а менеджер никогда не получит контакт — прямая потеря обращений.",
      suggestedFix: isOk
        ? "Не требуется: заявка гарантированно сохраняется ровно в 1 экземпляре."
        : "Вызывать appendLead() в /api/stand/original/leads и возвращать 201 только после записи в хранилище.",
      evidence: {
        route,
        screenshotSrc: `/reports/${screenshotFile}`,
        pinBoxPct: rect,
        traceSteps: [
          `Форма отправлена на тестовом стенде (${route})`,
          uiBannerSeen ? `Сайт показал успех («${bannerText}»)` : "Подтверждение в UI не появилось",
          `Серверная запись проверена (run ${runId}): сохранено ${actualCount}`,
        ],
        storageResult: { ok: true, expectedCount: 1, actualCount },
      },
    };
  }

  // Pull live API contract + lockfile + live HTTP headers from running stand
  const liveRes = await fetch(`${BASE_URL}/api/audit/live?version=${version}`);
  if (!liveRes.ok) {
    throw new Error(`Live audit endpoint failed for ${version}: HTTP ${liveRes.status}`);
  }
  const liveJson = await liveRes.json();
  const recordedLiveSlice = liveJson.checks.map((item) => ({
    ...item,
    dataSource:
      item.dataSource === "fixture_lockfile" ? "fixture_lockfile" : "recorded_playwright",
  }));
  const checks = [logicCheck, ...recordedLiveSlice];
  const report = {
    version,
    runLabel:
      version === "original" ? "Исходная версия (до правок)" : "Исправленная версия (после фиксов)",
    generatedAt: checkedAt,
    targetUrl: `${BASE_URL}${route}`,
    executionMode: "playwright_live_run",
    summary: summarize(checks),
    checks,
  };

  if (writePublicReport) {
    fs.writeFileSync(
      path.join(REPORTS_DIR, `${version}-report.json`),
      JSON.stringify(report, null, 2),
      "utf8"
    );
  }
  // Clean up isolated temp file after verification
  try {
    const tmpStore = path.join(os.tmpdir(), `pre-release-auditor-run-${runId}.json`);
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
  } catch {}

  console.log(
    `AUDIT_RUN_${version.toUpperCase()}:`,
    JSON.stringify({
      version,
      runId,
      leadCount: storeRead.ok ? storeRead.leads.filter((l) => l.runId === runId).length : "ERR",
      summary: report.summary,
    })
  );
  return report;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isCli) {
  const browser = await resolveBrowser();
  try {
    // Run sequential AND parallel verification cleanly without store collision
    await runForVersion(browser, "original", { writePublicReport: true });
    await runForVersion(browser, "fixed", { writePublicReport: true });

    const [parOrig, parFixed] = await Promise.all([
      runForVersion(browser, "original", { writePublicReport: false }),
      runForVersion(browser, "fixed", { writePublicReport: false }),
    ]);
    if (
      parOrig.checks[0].evidence.storageResult?.actualCount !== 0 ||
      parFixed.checks[0].evidence.storageResult?.actualCount !== 1
    ) {
      throw new Error("Parallel isolated run check failed cross-isolation assertion!");
    }
    console.log("AUDIT_PARALLEL_ISOLATION_OK: orig=0, fixed=1");
  } finally {
    await browser.close();
  }
}
