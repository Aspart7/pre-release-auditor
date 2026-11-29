import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import type { BrowserLoadMetrics } from "./browser-types";

type BrowserObservations = {
  metrics: BrowserLoadMetrics;
  policy: { directive: string; disposition: string; blocked: string }[];
};

export async function observeBrowserLoad(page: Page): Promise<() => Promise<BrowserObservations | null>> {
  const key = "__pr_audit_" + randomUUID().replace(/-/g, "");
  await page.addInitScript((key) => {
    const supported = new Set(PerformanceObserver.supportedEntryTypes);
    const metrics = {
      lcpMs: null as number | null,
      cls: supported.has("layout-shift") ? 0 : null,
      longTasks: supported.has("longtask") ? 0 : null,
    };
    const policy: { directive: string; disposition: string; blocked: string }[] = [];
    const observe = (type: string, update: (entry: PerformanceEntry) => void) => {
      if (!supported.has(type)) return;
      new PerformanceObserver((list) => list.getEntries().forEach(update)).observe({ type, buffered: true });
    };
    observe("largest-contentful-paint", (entry) => { metrics.lcpMs = Math.round(entry.startTime); });
    observe("longtask", () => { if (metrics.longTasks !== null) metrics.longTasks++; });
    let windowStart = -Infinity;
    let lastShift = -Infinity;
    let windowScore = 0;
    observe("layout-shift", (entry) => {
      const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
      if (shift.hadRecentInput) return;
      if (shift.startTime - lastShift >= 1000 || shift.startTime - windowStart >= 5000) {
        windowScore = 0;
        windowStart = shift.startTime;
      }
      lastShift = shift.startTime;
      windowScore += shift.value;
      metrics.cls = Math.max(metrics.cls ?? 0, windowScore);
    });
    addEventListener("securitypolicyviolation", (event) => {
      if (!event.isTrusted || policy.length >= 12) return;
      policy.push({ directive: event.effectiveDirective, disposition: event.disposition, blocked: event.blockedURI });
    });
    Object.defineProperty(window, key, {
      get: () => ({
        metrics: { ...metrics, cls: metrics.cls === null ? null : Math.round(metrics.cls * 1000) / 1000, sampleMs: Math.round(performance.now()) },
        policy: policy.map((item) => ({ ...item })),
      }),
    });
  }, key);
  return () => page.evaluate((key) => {
    return (window as unknown as Record<string, BrowserObservations | undefined>)[key] ?? null;
  }, key).catch(() => null);
}
