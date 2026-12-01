import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import serverlessChromium from "@sparticuz/chromium";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { browserDisplayAddress, browserNavigationPath } from "./browser-scope";
import type { BrowserIssue, BrowserPageResult } from "./browser-types";
import type { BrowserHttpResponse } from "./browser-http";
import { evaluateFirstScreenUx, type DomViewportSnapshot } from "./first-screen-ux";
import { isStatefulPublicPath } from "./public-markup";

export type BrowserTransport = (
  url: URL,
  signal: AbortSignal,
  method: "GET" | "HEAD",
  limit: number
) => Promise<BrowserHttpResponse>;

const RESOURCE_LIMIT = 2 * 1024 * 1024;
const PAGE_BYTES = 12 * 1024 * 1024;
const REQUEST_LIMIT = 48;
const OBSERVED_RESOURCES = new Set(["script", "stylesheet", "image", "font", "document", "fetch", "xhr", "media"]);
const PUBLIC_SAME_ORIGIN_ASSETS = new Set(["script", "stylesheet", "image", "font"]);
const PUBLIC_EXTERNAL_ASSETS = new Set(["stylesheet", "image", "font"]);

async function denyProxy(): Promise<{ server: Server; address: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(403, { Connection: "close" }).end();
  });
  // Chromium uses HTTP CONNECT for HTTPS origins before Playwright's route handler can fulfill them;
  // reply with explicit HTTP 403 on CONNECT instead of dropping raw TCP frames.
  server.on("connect", (_request, socket) => {
    socket.on("error", () => undefined);
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  });
  server.on("clientError", (_err, socket) => {
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address();
  if (!port || typeof port === "string") {
    server.close();
    throw new Error("proxy_unavailable");
  }
  return { server, address: `http://127.0.0.1:${port.port}` };
}

function browserEnv() {
  const env: Record<string, string> = {};
  for (const key of ["FONTCONFIG_PATH", "HOME", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

async function launchBrowser(proxy: string): Promise<Browser> {
  const serverless = Boolean(process.env.VERCEL);
  // Use Chromium's fast Skia 2D CPU software rasterizer (--disable-gpu) on Lambda to avoid SwiftShader slowdown and GPU-thread crashes.
  serverlessChromium.setGraphicsMode = false;
  const chromePath = process.env.CHROME_PATH || (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : "/usr/bin/chromium");
  const executablePath = serverless ? await serverlessChromium.executablePath() :
    existsSync(chromePath) ? chromePath : chromium.executablePath();
  const baseArgs = serverless
    ? serverlessChromium.args.filter((arg) => arg !== "--in-process-gpu" && arg !== "--ignore-gpu-blocklist")
    : [];
  const extraFeatures = ["PreconnectToSearch", "NetworkPrediction", "OptimizationHints", "MediaRouter"];
  const disableFeaturesIdx = baseArgs.findIndex((arg) => arg.startsWith("--disable-features="));
  if (disableFeaturesIdx >= 0) {
    baseArgs[disableFeaturesIdx] = `${baseArgs[disableFeaturesIdx]},${extraFeatures.join(",")}`;
  } else {
    baseArgs.push(`--disable-features=${extraFeatures.join(",")}`);
  }
  return chromium.launch({
    executablePath,
    headless: true,
    timeout: 12_000,
    env: browserEnv(),
    proxy: { server: proxy, bypass: "<-loopback>" },
    args: [
      ...baseArgs,
      ...(serverless ? ["--disable-gpu"] : []),
      "--disable-dev-shm-usage",
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--dns-prefetch-disable",
      "--no-pings",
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

async function inspectPage(
  browser: Browser,
  origin: URL,
  path: string,
  transport: BrowserTransport,
  publicPreview: boolean,
  externalTransport?: BrowserTransport
): Promise<BrowserPageResult> {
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
  const sandboxAbortedUrls = new Set<string>();
  const requestLimit = publicPreview ? REQUEST_LIMIT : REQUEST_LIMIT;
  const pageBytes = publicPreview ? PAGE_BYTES : PAGE_BYTES;
  const resourceLimit = RESOURCE_LIMIT;
  const deadline = AbortSignal.timeout(publicPreview ? 12_000 : 10_000);

  try {
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      reducedMotion: publicPreview ? "reduce" : "no-preference",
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
      if (url.protocol === "data:" || url.protocol === "blob:") {
        await route.continue().catch(() => undefined);
        return;
      }
      const method = request.method();
      const resType = request.resourceType();
      let navigation = request.isNavigationRequest();
      if (navigation) {
        try { navigation = request.frame() === page.mainFrame(); } catch {}
      }

      const isSameOrigin = url.origin === origin.origin;
      const cleanProtocol = url.protocol === "http:" || url.protocol === "https:";
      const cleanAuthority = !url.username && !url.password && !url.port;
      const safePath = !isStatefulPublicPath(url.pathname);

      let activeTransport: BrowserTransport | null = null;
      let countsTowardLimit = false;

      if (isSameOrigin && cleanAuthority && (method === "GET" || method === "HEAD")) {
        const pathInScope = navigation ? navigationPaths.has(url.pathname) : PUBLIC_SAME_ORIGIN_ASSETS.has(resType);
        const navOk = !navigation || browserNavigationPath(url.href, origin) !== null;
        if (navOk && (!publicPreview || (pathInScope && safePath))) {
          activeTransport = transport;
          countsTowardLimit = true;
        }
      } else if (
        publicPreview &&
        externalTransport &&
        !navigation &&
        cleanProtocol &&
        cleanAuthority &&
        (method === "GET" || method === "HEAD") &&
        PUBLIC_EXTERNAL_ASSETS.has(resType) &&
        safePath
      ) {
        activeTransport = externalTransport;
        countsTowardLimit = true;
      }

      if (!activeTransport || requested >= requestLimit || transferred >= pageBytes || deadline.aborted) {
        result.skippedRequests++;
        result.limited ||= Boolean(activeTransport);
        skippedNavigation ||= navigation;
        sandboxAbortedUrls.add(url.href);
        await route.abort().catch(() => undefined);
        return;
      }

      if (countsTowardLimit) requested++;
      const address = browserDisplayAddress(url.href);
      try {
        const response = await activeTransport(
          url,
          AbortSignal.any([deadline, AbortSignal.timeout(2400)]),
          method as "GET" | "HEAD",
          resourceLimit
        );
        if (response.body.length + transferred > pageBytes) {
          result.limited = true;
          result.skippedRequests++;
          sandboxAbortedUrls.add(url.href);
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
            sandboxAbortedUrls.add(url.href);
            await route.abort().catch(() => undefined);
            return;
          }
        }
        if (response.status >= 400 && (navigation || OBSERVED_RESOURCES.has(resType))) {
          add({ kind: navigation ? "navigation_http" : "resource_http", address, status: response.status });
        }
        if (response.status >= 300 && response.status < 400 && response.headers.location) {
          const next = new URL(response.headers.location, url);
          const sameOriginRedirectBlocked =
            isSameOrigin &&
            (next.origin !== origin.origin ||
              next.username ||
              next.password ||
              (navigation && browserNavigationPath(next.href, origin) === null) ||
              (publicPreview && isStatefulPublicPath(next.pathname)));

          if (sameOriginRedirectBlocked) {
            result.skippedRequests++;
            skippedNavigation ||= navigation;
            sandboxAbortedUrls.add(url.href);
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
          sandboxAbortedUrls.add(url.href);
        } else if (!navigation && isSameOrigin && OBSERVED_RESOURCES.has(resType) && !page.isClosed()) {
          add({ kind: "resource_failed", address });
        } else {
          sandboxAbortedUrls.add(url.href);
        }
        await route.abort().catch(() => undefined);
      }
    });

    let navigationErr: unknown = null;
    try {
      const response = await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 8000 });
      if (response) result.status = response.status();
    } catch (cause) {
      navigationErr = cause;
    }

    const currentPageUrl = page.isClosed() ? "" : page.url();
    const committedOk =
      !page.isClosed() &&
      Boolean(result.status && result.status >= 200 && result.status < 300) &&
      (!navigationErr || (publicPreview && /^https?:\/\//i.test(currentPageUrl)));

    if (committedOk) {
      try {
        await page.waitForLoadState("load", { timeout: 1400 }).catch(() => undefined);
        await page.waitForLoadState("networkidle", { timeout: 1200 }).catch(() => undefined);
        await Promise.race([
          page.evaluate(() => document.fonts?.ready).catch(() => undefined),
          page.waitForTimeout(800),
        ]);
        await page.waitForTimeout(200);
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
          const abortedList = Array.from(sandboxAbortedUrls);
          const snapshot = await page.evaluate((abortedUrls: string[]): DomViewportSnapshot => {
              const abortedSet = new Set(abortedUrls);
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

              const h1El =
                Array.from(document.querySelectorAll("h1")).find(
                  (el) => isVisible(el) && inFirstScreen(el.getBoundingClientRect())
                ) ??
                Array.from(document.querySelectorAll('[role="heading"][aria-level="1"]')).find(
                  (el) => isVisible(el) && inFirstScreen(el.getBoundingClientRect())
                );
              const h1Rect = h1El?.getBoundingClientRect();

              const isStyledButtonOrCta = (el: Element): boolean => {
                const r = el.getBoundingClientRect();
                const inTopHeader = Boolean(el.closest("header")) && r.top < 64;
                if (inTopHeader || r.top < 44 || r.top >= 785 || r.width < 64 || r.height < 28) {
                  return false;
                }
                const tag = el.tagName.toLowerCase();
                if (tag === "button" || el.getAttribute("role") === "button") return true;
                if (tag === "input") {
                  const tp = (el as HTMLInputElement).type;
                  return tp === "submit" || tp === "button";
                }
                if (tag === "a") {
                  const st = window.getComputedStyle(el);
                  const bg = st.backgroundColor;
                  const hasBg = bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
                  const hasBorder = parseFloat(st.borderTopWidth || "0") >= 1 && st.borderTopColor !== "rgba(0, 0, 0, 0)";
                  return hasBg || hasBorder;
                }
                return false;
              };

              let ctaCandidates = Array.from(
                document.querySelectorAll('main button, main a[href], main [role="button"], section button, section a[href], button, a[href], [role="button"], input[type="submit"]')
              ).filter((el) => isVisible(el) && isStyledButtonOrCta(el));

              // Fallback for compact action pills or minimal typography pages (e.g. nextjs.org copy button or example.com link)
              if (ctaCandidates.length === 0) {
                ctaCandidates = Array.from(
                  document.querySelectorAll('main button, main [role="button"], main a[href], body a[href]')
                ).filter((el) => {
                  if (!isVisible(el)) return false;
                  const r = el.getBoundingClientRect();
                  const inTopHeader = Boolean(el.closest("header")) && r.top < 64;
                  return !inTopHeader && r.top >= 44 && r.top < 785 && r.width >= 32 && r.height >= 14;
                });
              }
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
                const r = img.getBoundingClientRect();
                if (!inFirstScreen(r)) return false;
                if (img.getAttribute("loading") === "lazy") return false;
                const rawSrc = (img.currentSrc || img.src || img.getAttribute("src") || "").trim();
                if (!rawSrc || rawSrc.startsWith("data:") || abortedSet.has(rawSrc) || abortedSet.has(img.src)) {
                  return false;
                }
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
            }, abortedList);

          let shotBuf: Buffer;
          try {
            shotBuf = await page.screenshot({
              type: "jpeg",
              quality: 76,
              fullPage: false,
              animations: "disabled",
              timeout: 9000,
            });
          } catch {
            const cdp = await context.newCDPSession(page);
            const captured = (await cdp.send("Page.captureScreenshot", {
              format: "jpeg",
              quality: 76,
            })) as { data: string };
            await cdp.detach().catch(() => undefined);
            shotBuf = Buffer.from(captured.data, "base64");
          }
          const dataUrl = `data:image/jpeg;base64,${shotBuf.toString("base64")}`;
          result.firstScreen = evaluateFirstScreenUx(snapshot, dataUrl, {
            skippedRequests: result.skippedRequests,
            limited: result.limited,
          });
        } catch {
          // Keep runtime browser audit intact even if visual snapshot fails
        }
      }
      } catch (postErr) {
        if (!navigationErr) navigationErr = postErr;
      }
    }

    if (navigationErr && !(publicPreview && result.firstScreen)) {
      if (!skippedNavigation && !result.limited && ![...issues.values()].some((issue) => issue.kind === "navigation_http")) {
        add({
          kind: "navigation_failed",
          address: result.finalAddress,
          detail: displayError(navigationErr instanceof Error ? navigationErr.message : String(navigationErr)),
        });
      }
    }
  } finally {
    await context?.close().catch(() => undefined);
  }
  result.issues = [...issues.values()];
  return result;
}

async function runBrowser(
  origin: URL,
  paths: string[],
  transport: BrowserTransport,
  publicPreview: boolean,
  externalTransport?: BrowserTransport
) {
  const { server, address } = await denyProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(address);
    const results: BrowserPageResult[] = [];
    for (const path of paths) {
      results.push(await inspectPage(browser, origin, path, transport, publicPreview, externalTransport));
    }
    return results;
  } finally {
    await browser?.close().catch(() => undefined);
    server.closeAllConnections();
    server.close();
  }
}

export function auditBrowserPages(origin: URL, paths: string[], transport: BrowserTransport): Promise<BrowserPageResult[]> {
  return runBrowser(origin, paths, transport, false);
}

export async function auditPublicBrowserPage(
  origin: URL,
  path: string,
  transport: BrowserTransport,
  externalTransport?: BrowserTransport
): Promise<BrowserPageResult> {
  const [page] = await runBrowser(origin, [path], transport, true, externalTransport);
  if (!page) throw new Error("browser_unavailable");
  return page;
}
