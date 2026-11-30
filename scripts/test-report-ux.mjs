import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const target = "https://example.com/release";
const htmlResponse = {
  ok: true,
  report: {
    requestedUrl: target, finalUrl: target, urlParametersStripped: false,
    status: 200, contentType: "text/html", checkedAt: "2026-11-30T10:00:00.000Z",
    durationMs: 100, https: true, redirects: [], headers: {},
    findings: [{ kind: "missing_submit", address: target, count: 1 }],
    securityChecks: [{ id: "hsts", status: "ok", evidence: "max-age=31536000, includeSubDomains" }],
    coverage: { markup: "complete", linksFound: 15, linksProbed: 6, assetsFound: 100, assetsProbed: 6, unverified: 0 },
  },
};
const browserEvents = [
  ...["opening", "resources", "errors", "screenshots"].map((stage) => ({ stage })),
  { result: { ok: true, page: {
    path: "/release", finalAddress: target, status: 200, links: [], issues: [],
    skippedRequests: 0, limited: false,
    renderedChecks: { formsWithoutControls: 0, missingAnchors: [], domReadyMs: 50, loadMs: 100 },
  } } },
].map((event) => JSON.stringify(event)).join("\n") + "\n";

async function serve() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start",
    "-p", String(port), "-H", "127.0.0.1"], { windowsHide: true, stdio: "ignore" });
  for (let i = 0; i < 45; i++) {
    if (await fetch(origin).then((reply) => reply.ok, () => false)) return { origin, server };
    if (server.exitCode !== null) break;
    await delay(250);
  }
  server.kill();
  throw new Error("Run npm run build before npm run test:report.");
}

const app = process.env.REPORT_TEST_ORIGIN ? { origin: process.env.REPORT_TEST_ORIGIN } : await serve();
const systemChrome = process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/chromium";
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(systemChrome) ? systemChrome : chromium.executablePath()),
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 360, height: 844 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let quickCalls = 0;
  let browserCalls = 0;
  await context.route("**/api/audit/url", (route) => {
    assert.deepEqual(route.request().postDataJSON(), { url: target });
    quickCalls++;
    return route.fulfill({ json: htmlResponse });
  });
  let allowFirstResponse;
  const holdFirstResponse = new Promise((resolve) => { allowFirstResponse = resolve; });
  await context.route("**/api/audit/browser-preview", async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { url: target });
    assert.equal(route.request().headers().accept, "application/x-ndjson");
    if (++browserCalls === 1) {
      await holdFirstResponse;
      return route.fulfill({ status: 503, json: { ok: false, error: "browser_unavailable" } });
    }
    return route.fulfill({ contentType: "application/x-ndjson", body: browserEvents });
  });

  const page = await context.newPage();
  await page.goto(app.origin + "/?lang=ru&tab=params&version=fixed");
  await page.getByLabel("Адрес страницы").fill(target + "?ignored=secret#fragment");
  await page.getByRole("button", { name: "Проверить страницу" }).click();
  const report = page.getByTestId("public-url-report");
  await report.getByText("Итог появится после проверки в браузере.").waitFor();
  assert.equal(await report.getByTestId("report-severity").count(), 0);
  const share = new URL(page.url());
  assert.equal(share.searchParams.get("url"), target);
  assert.match(share.searchParams.get("run") ?? "", /^[a-z0-9-]{36}$/);
  for (const param of ["demo", "tab", "version", "ignored"]) assert.equal(share.searchParams.has(param), false);
  allowFirstResponse();
  await report.getByRole("button", { name: "Повторить" }).click();
  await report.getByTestId("report-severity").getByText("Требует подтверждения 0").waitFor();
  assert.equal(await report.getByTestId("report-hypotheses").count(), 0);
  assert.equal(await report.getByTestId("public-browser-preview").getAttribute("open"), null);
  await report.getByRole("button", { name: "Скопировать ссылку на отчёт" }).click();
  await report.getByText("Ссылка скопирована").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), share.href);
  await report.getByRole("button", { name: "Проверить всё" }).click();
  assert.notEqual(await page.getByTestId("browser-audit").getAttribute("open"), null);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

  await page.reload();
  await report.getByTestId("report-severity").waitFor();
  assert.equal(page.url(), share.href);
  const newTab = await context.newPage();
  await newTab.goto(share.href.replace("lang=ru", "lang=en"));
  await newTab.getByRole("heading", { name: "Page report" }).waitFor();
  await newTab.getByTestId("report-severity").getByText("Needs confirmation 0").waitFor();
  assert.equal(quickCalls, 3);
  assert.equal(browserCalls, 4);

  await report.getByText("Экспорт отчёта", { exact: true }).click();
  for (const type of ["JSON", "CSV"]) {
    const download = page.waitForEvent("download");
    await report.getByRole("button", { name: type, exact: true }).click();
    assert.equal((await download).suggestedFilename(), "site-audit." + type.toLowerCase());
  }
  await report.getByRole("button", { name: "Скопировать как GitHub Issue" }).click();
  await report.getByText("Markdown скопирован").waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^## Проверка страницы/);

  await page.getByRole("button", { name: "Проверить страницу" }).click();
  await report.getByTestId("report-comparison").waitFor();
  assert.notEqual(page.url(), share.href);
  await report.getByText("Сравнение с прошлым запуском", { exact: true }).click();
  await report.getByText("Не повторились · 0").waitFor();
  if (process.env.REPORT_TEST_CAPTURE) {
    await report.getByText("Экспорт отчёта", { exact: true }).click();
    await report.getByText("Экспорт отчёта", { exact: true }).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: process.env.REPORT_TEST_CAPTURE });
  }
  console.log("Report E2E passed: progress, retry, share link, both languages, 360 px, exports and run comparison.");
} finally {
  await browser?.close();
  app.server?.kill();
}
