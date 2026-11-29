import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import serverlessChromium from "@sparticuz/chromium";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { browserDisplayAddress, browserNavigationPath } from "./browser-scope";
import type { BrowserIssue, BrowserPageResult } from "./browser-types";
import type { BrowserHttpResponse } from "./browser-http";

type Transport = (url: URL, signal: AbortSignal, method: "GET" | "HEAD", limit: number) => Promise<BrowserHttpResponse>;
const RESOURCE_LIMIT = 2 * 1024 * 1024;
const PAGE_BYTES = 12 * 1024 * 1024;
const REQUEST_LIMIT = 65;
const OBSERVED_RESOURCES = new Set(["script", "stylesheet", "image", "font", "document", "fetch", "xhr", "media"]);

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

async function inspectPage(browser: Browser, origin: URL, path: string, transport: Transport): Promise<BrowserPageResult> {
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
  const deadline = AbortSignal.timeout(10_000);

  try {
    context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    await context.routeWebSocket("**/*", async (socket) => {
      result.skippedRequests++;
      await socket.close();
    });
    const page = await context.newPage();
    context.on("page", (popup) => { if (popup !== page) void popup.close().catch(() => undefined); });
    page.on("pageerror", (error) => add({
      kind: "javascript", address: browserDisplayAddress(page.url()) || result.finalAddress,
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
      const permitted = url.origin === origin.origin && !url.username && !url.password &&
        (method === "GET" || method === "HEAD") &&
        (!navigation || browserNavigationPath(url.href, origin) !== null);
      if (!permitted || requested >= REQUEST_LIMIT || transferred >= PAGE_BYTES || deadline.aborted) {
        result.skippedRequests++;
        result.limited ||= permitted;
        skippedNavigation ||= navigation;
        await route.abort().catch(() => undefined);
        return;
      }
      requested++;
      const address = browserDisplayAddress(url.href);
      try {
        const response = await transport(url, AbortSignal.any([deadline, AbortSignal.timeout(3600)]), method, RESOURCE_LIMIT);
        if (response.body.length + transferred > PAGE_BYTES) {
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
              (navigation && browserNavigationPath(next.href, origin) === null)) {
            result.skippedRequests++;
            skippedNavigation ||= navigation;
            await route.abort().catch(() => undefined);
            return;
          }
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
      if (result.status && result.status >= 200 && result.status < 300) {
        await page.waitForLoadState("load", { timeout: 1500 }).catch(() => undefined);
        await page.waitForTimeout(450);
        const rendered = new URL(page.url());
        if (rendered.origin === origin.origin) {
          result.finalAddress = browserDisplayAddress(rendered.href);
          const hrefs = await page.locator("a[href]").evaluateAll((elements) =>
            elements.slice(0, 1000).flatMap((element) =>
              element instanceof HTMLAnchorElement && !element.hasAttribute("download") ? [element.href] : []));
          result.links = [...new Set(hrefs.map((link) => browserNavigationPath(link, rendered))
            .filter((link): link is string => link !== null && link !== rendered.pathname))];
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

export async function auditBrowserPages(origin: URL, paths: string[], transport: Transport): Promise<BrowserPageResult[]> {
  const { server, address } = await denyProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(address);
    const results: BrowserPageResult[] = [];
    for (const path of paths) results.push(await inspectPage(browser, origin, path, transport));
    return results;
  } finally {
    await browser?.close().catch(() => undefined);
    server.closeAllConnections();
    server.close();
  }
}
