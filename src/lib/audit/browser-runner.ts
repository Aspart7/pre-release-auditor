import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import serverlessChromium from "@sparticuz/chromium";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { browserDisplayAddress, browserNavigationPath } from "./browser-scope";
import type { BrowserIssue, BrowserPageResult } from "./browser-types";
import type { BrowserHttpResponse } from "./browser-http";
import type { BrowserAuditStage } from "./browser-types";
import { createScreenshotCapture, DESKTOP_VIEWPORT, MOBILE_VIEWPORT } from "./browser-screenshots";
import { inspectRenderedPage } from "./rendered-page";
import { isStatefulPublicPath } from "./public-markup";

type Transport = (url: URL, signal: AbortSignal, method: "GET" | "HEAD", limit: number) => Promise<BrowserHttpResponse>;
const RESOURCE_LIMIT = 2 * 1024 * 1024;
const PAGE_BYTES = 12 * 1024 * 1024;
const REQUEST_LIMIT = 65;
const OBSERVED_RESOURCES = new Set(["script", "stylesheet", "image", "font", "document", "fetch", "xhr", "media"]);
const PUBLIC_PAGE_ASSETS = new Set(["script", "stylesheet", "image", "font"]);

async function denyProxy(): Promise<{ server: Server; address: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(403, { Connection: "close" }).end();
  });
  server.on("connect", (_request, socket) => socket.destroy());
  server.on("upgrade", (_request, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const binding = server.address();
  if (typeof binding !== "object" || !binding) {
    server.close();
    throw new Error("proxy_unavailable");
  }
  return { server, address: "http://127.0.0.1:" + binding.port };
}

function browserEnv(): Record<string, string> {
  return Object.fromEntries(
    ["PATH", "SystemRoot", "WINDIR", "TMP", "TEMP", "HOME", "TMPDIR", "LD_LIBRARY_PATH", "FONTCONFIG_PATH"]
      .flatMap((key) => process.env[key] ? [[key, process.env[key]!]] : []),
  );
}

async function launchBrowser(proxy: string): Promise<Browser> {
  const serverless = Boolean(process.env.VERCEL);
  serverlessChromium.setGraphicsMode = false;
  const chromePath = process.env.CHROME_PATH || (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : "/usr/bin/chromium");
  const executablePath = serverless ? await serverlessChromium.executablePath() :
    existsSync(chromePath) ? chromePath : chromium.executablePath();
  return chromium.launch({
    executablePath,
    headless: true,
    timeout: 12_000,
    env: browserEnv(),
    proxy: { server: proxy, bypass: "<-loopback>" },
    args: [
      ...(serverless ? serverlessChromium.args : []),
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-background-networking",
    ],
  });
}

function displayError(value: string): string {
  return value.replace(/https?:\/\/[^\s"'<>]+/g, (url) => browserDisplayAddress(url))
    .replace(/\s+/g, " ").slice(0, 200);
}

function errorLocation(error: Error, origin: URL): string {
  for (const line of error.stack?.split("\n").slice(1) ?? []) {
    const location = line.match(/(https?:\/\/[^\s()]+?):(\d+):(\d+)(?:\)?\s*$)/);
    if (!location) continue;
    try {
      const address = new URL(location[1]!);
      if (address.origin === origin.origin) return " · " + address.pathname + ":" + location[2] + ":" + location[3];
    } catch {}
  }
  return "";
}

type Progress = (stage: BrowserAuditStage) => void;

async function inspectPage(browser: Browser, origin: URL, path: string, transport: Transport, publicPreview: boolean, progress?: Progress): Promise<BrowserPageResult> {
  const target = new URL(path, origin);
  let context: BrowserContext | null = null;
  const issues = new Map<string, BrowserIssue>();
  const add = (issue: BrowserIssue) => {
    if (issues.size < 20) issues.set(JSON.stringify(issue), issue);
  };
  const result: BrowserPageResult = {
    path, finalAddress: browserDisplayAddress(target.href), status: null,
    links: [], issues: [], skippedRequests: 0, limited: false,
  };
  let requested = 0;
  let transferred = 0;
  let skippedNavigation = false;
  const navigationPaths = new Set([path]);
  const requestLimit = publicPreview ? 24 : REQUEST_LIMIT;
  const pageBytes = publicPreview ? 5 * 1024 * 1024 : PAGE_BYTES;
  const resourceLimit = publicPreview ? 1024 * 1024 : RESOURCE_LIMIT;
  const deadline = AbortSignal.timeout(10_000);

  try {
    context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, viewport: progress ? DESKTOP_VIEWPORT : undefined });
    await context.routeWebSocket("**/*", async (socket) => {
      result.skippedRequests++;
      await socket.close();
    });
    const page = await context.newPage();
    context.on("page", (popup) => { if (popup !== page) void popup.close().catch(() => undefined); });
    page.on("pageerror", (error) => add({
      kind: "javascript", address: publicPreview ? result.finalAddress : browserDisplayAddress(page.url()) || result.finalAddress,
      detail: displayError(error.message || error.name) + errorLocation(error, origin),
    }));
    page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => undefined); });

    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      let navigation = request.isNavigationRequest();
      if (navigation) {
        try { navigation = request.frame() === page.mainFrame(); } catch {}
      }
      const pathInScope = navigation ? navigationPaths.has(url.pathname) : PUBLIC_PAGE_ASSETS.has(request.resourceType());
      const permitted = url.origin === origin.origin && !url.username && !url.password &&
        (method === "GET" || method === "HEAD") &&
        (!navigation || browserNavigationPath(url.href, origin) !== null) &&
        (!publicPreview || (pathInScope && !isStatefulPublicPath(url.pathname)));
      if (!permitted || requested >= requestLimit || transferred >= pageBytes || deadline.aborted) {
        result.skippedRequests++;
        result.limited ||= permitted;
        skippedNavigation ||= navigation;
        await route.abort().catch(() => undefined);
        return;
      }
      requested++;
      const address = browserDisplayAddress(url.href);
      try {
        const response = await transport(url, AbortSignal.any([deadline, AbortSignal.timeout(3600)]), method, resourceLimit);
        if (response.body.length + transferred > pageBytes) {
          result.limited = true;
          result.skippedRequests++;
          await route.abort().catch(() => undefined);
          return;
        }
        transferred += response.body.length;
        if (navigation) {
          result.status = response.status;
          result.finalAddress = address;
          if (/^attachment(?:;|$)/i.test(response.headers["content-disposition"] ?? "")) {
            skippedNavigation = true;
            result.skippedRequests++;
            await route.abort().catch(() => undefined);
            return;
          }
        }
        if (response.status >= 400 && (navigation || OBSERVED_RESOURCES.has(request.resourceType()))) {
          add({ kind: navigation ? "navigation_http" : "resource_http", address, status: response.status });
        }
        if (response.status >= 300 && response.status < 400 && response.headers.location) {
          const next = new URL(response.headers.location, url);
          if (next.origin !== origin.origin || next.username || next.password ||
              (navigation && browserNavigationPath(next.href, origin) === null) ||
              (publicPreview && isStatefulPublicPath(next.pathname))) {
            result.skippedRequests++;
            skippedNavigation ||= navigation;
            await route.abort().catch(() => undefined);
            return;
          }
          if (publicPreview && navigation) navigationPaths.add(next.pathname);
        }
        await route.fulfill(response);
      } catch (cause) {
        if (cause instanceof Error && cause.message === "response_limit") {
          result.limited = true;
          result.skippedRequests++;
        } else if (!navigation && OBSERVED_RESOURCES.has(request.resourceType()) && !page.isClosed()) {
          add({ kind: "resource_failed", address });
        }
        await route.abort().catch(() => undefined);
      }
    });

    try {
      const response = await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 8000 });
      if (response) result.status = response.status();
      if (response) progress?.("opening");
      if (result.status && result.status >= 200 && result.status < 300) {
        await page.waitForLoadState("load", { timeout: 1500 }).catch(() => undefined);
        progress?.("resources");
        await page.waitForTimeout(450);
        const rendered = new URL(page.url());
        if (publicPreview && rendered.origin === origin.origin) {
          result.renderedChecks = await inspectRenderedPage(page).catch(() => undefined);
        }
        if (!publicPreview && rendered.origin === origin.origin) {
          result.finalAddress = browserDisplayAddress(rendered.href);
          const hrefs = await page.locator("a[href]").evaluateAll((elements) =>
            elements.slice(0, 1000).flatMap((element) =>
              element instanceof HTMLAnchorElement && !element.hasAttribute("download") ? [element.href] : []));
          result.links = [...new Set(hrefs.map((link) => browserNavigationPath(link, rendered))
            .filter((link): link is string => link !== null && link !== rendered.pathname))];
        }
        progress?.("errors");
        if (progress) {
          const capture = await createScreenshotCapture(page);
          const desktop = await capture();
          await page.setViewportSize(MOBILE_VIEWPORT);
          await page.waitForTimeout(100);
          const mobile = await capture();
          result.screenshots = { desktop, mobile };
          if (desktop && mobile) progress("screenshots");
        }
      }
    } catch {
      if (!skippedNavigation && !result.limited && ![...issues.values()].some((issue) => issue.kind === "navigation_http")) {
        add({ kind: "navigation_failed", address: result.finalAddress });
      }
    }
  } finally {
    await context?.close().catch(() => undefined);
  }
  result.issues = [...issues.values()];
  return result;
}

async function runBrowser(origin: URL, paths: string[], transport: Transport, publicPreview: boolean, progress?: Progress) {
  const { server, address } = await denyProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(address);
    const results: BrowserPageResult[] = [];
    for (const path of paths) results.push(await inspectPage(browser, origin, path, transport, publicPreview, progress));
    return results;
  } finally {
    await browser?.close().catch(() => undefined);
    server.closeAllConnections();
    server.close();
  }
}

export function auditBrowserPages(origin: URL, paths: string[], transport: Transport): Promise<BrowserPageResult[]> {
  return runBrowser(origin, paths, transport, false);
}

export async function auditPublicBrowserPage(origin: URL, path: string, transport: Transport, progress?: Progress): Promise<BrowserPageResult> {
  const [page] = await runBrowser(origin, [path], transport, true, progress);
  if (!page) throw new Error("browser_unavailable");
  return page;
}
