import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import serverlessChromium from "@sparticuz/chromium";
import { chromium, type Browser, type BrowserContext, type Request } from "playwright-core";
import { browserDisplayAddress, browserNavigationPath } from "./browser-scope";
import type { BrowserIssue, BrowserPageResult, BrowserScreenshot, BrowserSkippedRequest, BrowserSkipReason } from "./browser-types";
import type { BrowserHttpResponse } from "./browser-http";
import { isStatefulPublicPath } from "./public-markup";
import { observeBrowserLoad } from "./browser-observations";
import { allowedBrowserAsset, classifyExternalRequest, createBrowserNetworkGuard, findBlockedDependency, GuardedAssetError } from "./network-guard";
import { createScreenshotCapture, DESKTOP_VIEWPORT, MOBILE_VIEWPORT } from "./browser-screenshots";

type Transport = (url: URL, signal: AbortSignal, method: "GET" | "HEAD", limit: number) => Promise<BrowserHttpResponse>;
const RESOURCE_LIMIT = 2 * 1024 * 1024;
const PAGE_BYTES = 12 * 1024 * 1024;
const REQUEST_LIMIT = 65;
const MAX_SKIP_DETAILS = 80;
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

async function inspectPage(browser: Browser, origin: URL, path: string, transport: Transport, publicPreview: boolean, withScreenshots: boolean): Promise<BrowserPageResult> {
  const target = new URL(path, origin);
  let context: BrowserContext | null = null;
  const issues = new Map<string, BrowserIssue>();
  const eventImages = new Map<BrowserIssue, Promise<BrowserScreenshot | undefined>>();
  const skippedDetails: BrowserSkippedRequest[] = [];
  const skippedByReason: Partial<Record<BrowserSkipReason, number>> = {};
  const loadTrustedAsset = createBrowserNetworkGuard();
  const loadedTrustedAssets = new Set<string>();
  const add = (issue: BrowserIssue) => {
    const key = JSON.stringify(issue);
    if (issues.size >= 20 || issues.has(key)) return false;
    issues.set(key, issue);
    return true;
  };
  const result: BrowserPageResult = {
    path, finalAddress: browserDisplayAddress(target.href), status: null,
    links: [], issues: [], skippedRequests: 0, skippedDetails, skippedByReason, limited: false,
  };
  const skip = (reason: BrowserSkipReason, url: string, method: string, type: string) => {
    result.skippedRequests++;
    skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1;
    if (skippedDetails.length < MAX_SKIP_DETAILS) {
      skippedDetails.push({
        reason,
        address: browserDisplayAddress(url).replace(/[A-Za-z0-9_-]{56,}/g, "[id]").slice(0, 512),
        method,
        type,
      });
    }
  };
  let requested = 0;
  let trustedRequests = 0;
  let transferred = 0;
  let skippedNavigation = false;
  const navigationPaths = new Set([path]);
  const requestLimit = publicPreview ? 24 : REQUEST_LIMIT;
  const pageBytes = publicPreview ? 5 * 1024 * 1024 : PAGE_BYTES;
  const resourceLimit = publicPreview ? 1024 * 1024 : RESOURCE_LIMIT;
  const deadline = AbortSignal.timeout(10_000);

  try {
    context = await browser.newContext({
      serviceWorkers: "block", acceptDownloads: false,
      viewport: withScreenshots ? DESKTOP_VIEWPORT : undefined,
    });
    await context.routeWebSocket("**/*", async (socket) => {
      skip("websocket", socket.url(), "GET", "websocket");
      await socket.close();
    });
    const page = await context.newPage();
    const capture = withScreenshots ? await createScreenshotCapture(page) : undefined;
    const readObservations = await observeBrowserLoad(page);
    const attempted = new WeakSet<Request>();
    const stoppedByAuditor = new WeakSet<Request>();
    page.on("requestfailed", (request) => {
      if (request.isNavigationRequest() || !attempted.has(request) || stoppedByAuditor.has(request)) return;
      const address = browserDisplayAddress(request.url());
      if (address && OBSERVED_RESOURCES.has(request.resourceType())) {
        add({ kind: "resource_failed", address, detail: displayError(request.failure()?.errorText ?? "") });
      }
    });
    context.on("page", (popup) => { if (popup !== page) void popup.close().catch(() => undefined); });
    page.on("pageerror", (error) => {
      const issue: BrowserIssue = {
        kind: "javascript", address: publicPreview ? result.finalAddress : browserDisplayAddress(page.url()) || result.finalAddress,
        detail: displayError(error.message || error.name) + errorLocation(error, origin),
      };
      if (add(issue) && capture) eventImages.set(issue, capture(120_000));
    });
    page.on("console", (entry) => {
      const content = entry.text();
      const mixedContent = /^Mixed Content:/i.test(content);
      if ((!mixedContent && entry.type() !== "error") || /^Failed to load resource\b/i.test(content)) return;
      const { url, lineNumber, columnNumber } = entry.location();
      const address = browserDisplayAddress(url);
      if (!mixedContent && (!address || new URL(address).origin !== origin.origin)) return;
      add({
        kind: mixedContent ? "mixed_content" : "console",
        address: address || result.finalAddress,
        detail: displayError(content) + (address ? " · " + (lineNumber + 1) + ":" + (columnNumber + 1) : ""),
      });
    });
    page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => undefined); });

    await context.route("**/*", async (route) => {
      const request = route.request();
      const stopRequest = () => {
        stoppedByAuditor.add(request);
        return route.abort().catch(() => undefined);
      };
      const url = new URL(request.url());
      const method = request.method();
      const readMethod = method === "GET" || method === "HEAD" ? method : null;
      let navigation = request.isNavigationRequest();
      if (navigation) {
        try { navigation = request.frame() === page.mainFrame(); } catch {}
      }
      const type = request.resourceType();
      const trustedAsset = publicPreview && url.origin !== origin.origin && allowedBrowserAsset(url, method, type);
      const reason: BrowserSkipReason | null =
        url.origin !== origin.origin && !trustedAsset ? classifyExternalRequest(url) :
          url.username || url.password ? "credentials" :
          !readMethod ? "method" :
          navigation && (!browserNavigationPath(url.href, origin) || (publicPreview && !navigationPaths.has(url.pathname))) ? "navigation_scope" :
          publicPreview && !navigation && !PUBLIC_PAGE_ASSETS.has(type) ? "request_type" :
          publicPreview && isStatefulPublicPath(url.pathname) ? "action_path" : null;
      const budgetReason: BrowserSkipReason | null = deadline.aborted ? "deadline" :
        (trustedAsset ? trustedRequests >= 4 : requested >= requestLimit) ? "request_budget" :
          !trustedAsset && transferred >= pageBytes ? "byte_budget" : null;
      const skipped = reason ?? budgetReason;
      if (skipped || !readMethod) {
        skip(skipped ?? "method", url.href, method, type);
        result.limited ||= reason === null;
        skippedNavigation ||= navigation;
        await stopRequest();
        return;
      }
      if (trustedAsset) trustedRequests++;
      else requested++;
      attempted.add(request);
      const address = browserDisplayAddress(url.href);
      try {
        const requestSignal = AbortSignal.any([deadline, AbortSignal.timeout(3600)]);
        const response = trustedAsset
          ? await loadTrustedAsset(url, type, requestSignal)
          : await transport(url, requestSignal, readMethod, resourceLimit);
        if (!trustedAsset && response.body.length + transferred > pageBytes) {
          result.limited = true;
          skip("byte_budget", url.href, method, type);
          await stopRequest();
          return;
        }
        if (!trustedAsset) transferred += response.body.length;
        if (navigation) {
          result.status = response.status;
          result.finalAddress = address;
          if (/^attachment(?:;|$)/i.test(response.headers["content-disposition"] ?? "")) {
            skippedNavigation = true;
            skip("download", url.href, method, type);
            await stopRequest();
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
            const redirectReason = next.origin !== origin.origin && classifyExternalRequest(next) === "address_unavailable"
              ? "address_unavailable" : "redirect_scope";
            skip(redirectReason, next.href, method, type);
            skippedNavigation ||= navigation;
            await stopRequest();
            return;
          }
          if (publicPreview && navigation) navigationPaths.add(next.pathname);
        }
        await route.fulfill(response);
        if (trustedAsset && response.status === 200) loadedTrustedAssets.add(address);
      } catch (cause) {
        if (cause instanceof GuardedAssetError) {
          skip(cause.reason, url.href, method, type);
        } else if (cause instanceof Error && cause.message === "response_limit") {
          result.limited = true;
          skip("resource_size", url.href, method, type);
        } else if (!navigation && OBSERVED_RESOURCES.has(request.resourceType()) && !page.isClosed()) {
          add({ kind: "resource_failed", address });
        }
        await stopRequest();
      }
    });

    try {
      const response = await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 8000 });
      if (response) result.status = response.status();
      if (result.status && result.status >= 200 && result.status < 300) {
        await page.waitForLoadState("load", { timeout: 1500 }).catch(() => undefined);
        await page.waitForTimeout(450);
        const observed = await readObservations();
        if (observed) {
          result.metrics = observed.metrics;
          for (const item of observed.policy) {
            const blocked = browserDisplayAddress(item.blocked);
            add({
              kind: "csp",
              address: blocked || result.finalAddress,
              detail: item.directive + " · " + item.disposition,
              requiresConfirmation: item.disposition !== "enforce" || undefined,
            });
          }
        }
        const rendered = new URL(page.url());
        if (!publicPreview && rendered.origin === origin.origin) {
          result.finalAddress = browserDisplayAddress(rendered.href);
          const hrefs = await page.locator("a[href]").evaluateAll((elements) =>
            elements.slice(0, 1000).flatMap((element) =>
              element instanceof HTMLAnchorElement && !element.hasAttribute("download") ? [element.href] : []));
          result.links = [...new Set(hrefs.map((link) => browserNavigationPath(link, rendered))
            .filter((link): link is string => link !== null && link !== rendered.pathname))];
        }
        if (capture) {
          await Promise.all(eventImages.values());
          const desktop = await capture();
          await page.setViewportSize(MOBILE_VIEWPORT);
          await page.waitForTimeout(100);
          result.screenshots = { desktop, mobile: await capture() };
        }
      }
    } catch {
      if (!skippedNavigation && !result.limited && ![...issues.values()].some((issue) => issue.kind === "navigation_http")) {
        add({ kind: "navigation_failed", address: result.finalAddress });
      }
    }
  } finally {
    await Promise.all(eventImages.values());
    await context?.close().catch(() => undefined);
  }
  result.loadedTrustedAssets = [...loadedTrustedAssets];
  result.issues = await Promise.all([...issues.values()].map(async (issue) => {
    if (issue.kind !== "javascript" && issue.kind !== "console") return issue;
    const dependency = findBlockedDependency(issue, skippedDetails);
    if (dependency) return { ...issue, requiresConfirmation: true, unavailableDependency: dependency };
    if (result.limited || result.skippedRequests > 0) return { ...issue, observedInPartialLoad: true };
    const screenshot = await eventImages.get(issue);
    return screenshot ? { ...issue, screenshot } : issue;
  }));
  return result;
}

async function runBrowser(origin: URL, paths: string[], transport: Transport, publicPreview: boolean, withScreenshots = false) {
  const { server, address } = await denyProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(address);
    const results: BrowserPageResult[] = [];
    for (const path of paths) results.push(await inspectPage(browser, origin, path, transport, publicPreview, withScreenshots));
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

export async function auditPublicBrowserPage(origin: URL, path: string, transport: Transport, withScreenshots = false): Promise<BrowserPageResult> {
  const [page] = await runBrowser(origin, [path], transport, true, withScreenshots);
  if (!page) throw new Error("browser_unavailable");
  return page;
}
