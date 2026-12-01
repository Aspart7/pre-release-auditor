import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import serverlessChromium from "@sparticuz/chromium";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { browserDisplayAddress, browserNavigationPath } from "./browser-scope";
import type { BrowserIssue, BrowserPageResult } from "./browser-types";
import type { BrowserHttpResponse } from "./browser-http";
import { evaluateFirstScreenUx, type DomViewportSnapshot } from "./first-screen-ux";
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

async function inspectPage(browser: Browser, origin: URL, path: string, transport: Transport, publicPreview: boolean): Promise<BrowserPageResult> {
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
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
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
      if (result.status && result.status >= 200 && result.status < 300) {
        await page.waitForLoadState("load", { timeout: 1500 }).catch(() => undefined);
        await page.waitForTimeout(450);
        const rendered = new URL(page.url());
        if (!publicPreview && rendered.origin === origin.origin) {
          result.finalAddress = browserDisplayAddress(rendered.href);
          const hrefs = await page.locator("a[href]").evaluateAll((elements) =>
            elements.slice(0, 1000).flatMap((element) =>
              element instanceof HTMLAnchorElement && !element.hasAttribute("download") ? [element.href] : []));
          result.links = [...new Set(hrefs.map((link) => browserNavigationPath(link, rendered))
            .filter((link): link is string => link !== null && link !== rendered.pathname))];
        }
        if (publicPreview) {
          try {
            const snapshot = await page.evaluate((): DomViewportSnapshot => {
              const isVisible = (el: Element): boolean => {
                const style = window.getComputedStyle(el);
                if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                  return false;
                }
                const rect = el.getBoundingClientRect();
                return rect.width > 4 && rect.height > 4;
              };
              const inFirstScreen = (rect: DOMRect) =>
                rect.top >= -10 && rect.top < 785 && rect.left < 1275 && rect.right > 5;

              const h1El = Array.from(document.querySelectorAll("h1")).find(
                (el) => isVisible(el) && inFirstScreen(el.getBoundingClientRect())
              );
              const h1Rect = h1El?.getBoundingClientRect();

              const ctaCandidates = Array.from(
                document.querySelectorAll("main button, main a[href], section button, section a[href], button, a[href]")
              ).filter((el) => {
                if (!isVisible(el)) return false;
                const r = el.getBoundingClientRect();
                const inMainHeader = Boolean(el.closest("header")) && r.top < 64;
                return !inMainHeader && r.top >= 40 && r.top < 785 && r.width >= 60 && r.height >= 28;
              });
              const uniqueCtas = Array.from(new Set(ctaCandidates)).slice(0, 10);

              const fields = Array.from(
                document.querySelectorAll("input, textarea, select")
              ).filter((el) => {
                if (!isVisible(el)) return false;
                if (el instanceof HTMLInputElement && el.type === "hidden") return false;
                return inFirstScreen(el.getBoundingClientRect());
              });

              const brokenImages = Array.from(document.querySelectorAll("img")).filter((img) => {
                if (!isVisible(img)) return false;
                return img.complete && img.naturalWidth === 0;
              }).length;

              const toItem = (el: Element) => {
                const r = el.getBoundingClientRect();
                const text =
                  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
                    ? `${el.name} ${el.placeholder} ${el.getAttribute("aria-label") ?? ""}`.trim()
                    : (
                        el.getAttribute("aria-label") ??
                        (el instanceof HTMLElement ? el.innerText : el.textContent) ??
                        ""
                      )
                        .replace(/\s+/g, " ")
                        .trim();
                return {
                  tag: el.tagName.toLowerCase(),
                  text: text.slice(0, 120),
                  x: r.left,
                  y: r.top,
                  w: r.width,
                  h: r.height,
                  type: el instanceof HTMLInputElement ? el.type : undefined,
                  required: el instanceof HTMLInputElement ? el.required : undefined,
                };
              };

              const metaDesc = document
                .querySelector('meta[name="description"]')
                ?.getAttribute("content")
                ?.trim();
              const ogImage = document
                .querySelector('meta[property="og:image"]')
                ?.getAttribute("content")
                ?.trim();

              return {
                pageTitle: (document.title ?? "").trim().slice(0, 120),
                langAttr: (document.documentElement.getAttribute("lang") ?? "").trim(),
                hasMetaDescription: Boolean(metaDesc && metaDesc.length > 0),
                hasOgImage: Boolean(ogImage && ogImage.length > 0),
                horizontalOverflowPx: Math.max(
                  0,
                  document.documentElement.scrollWidth - window.innerWidth
                ),
                brokenImageCount: brokenImages,
                h1: h1El && h1Rect ? toItem(h1El) : null,
                ctas: uniqueCtas.map(toItem),
                formFields: fields.slice(0, 10).map(toItem),
              };
            });

            const shotBuf = await page.screenshot({ type: "jpeg", quality: 72, fullPage: false });
            const dataUrl = `data:image/jpeg;base64,${shotBuf.toString("base64")}`;
            result.firstScreen = evaluateFirstScreenUx(snapshot, dataUrl);
          } catch {
            // Keep runtime browser audit successful even if live screenshot capture fails
          }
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

async function runBrowser(origin: URL, paths: string[], transport: Transport, publicPreview: boolean) {
  const { server, address } = await denyProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(address);
    const results: BrowserPageResult[] = [];
    for (const path of paths) results.push(await inspectPage(browser, origin, path, transport, publicPreview));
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

export async function auditPublicBrowserPage(origin: URL, path: string, transport: Transport): Promise<BrowserPageResult> {
  const [page] = await runBrowser(origin, [path], transport, true);
  if (!page) throw new Error("browser_unavailable");
  return page;
}
