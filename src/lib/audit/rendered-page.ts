import type { Page } from "playwright-core";
import type { RenderedPageChecks } from "./browser-types";

export function inspectRenderedPage(page: Page): Promise<RenderedPageChecks> {
  return page.evaluate(() => {
    const forms = Array.from(document.forms);
    const withControls = new Set<Element>();
    const formIds = new Map(forms.filter((form) => form.id).map((form) => [form.id, form]));
    for (const control of document.querySelectorAll('button, [type="submit" i], [role="button"]')) {
      const target = control.getAttribute("form");
      const form = target === null ? control.closest("form") : formIds.get(target);
      if (form && !control.matches(":disabled, [aria-disabled=true], [hidden], [inert] *")) withControls.add(form);
    }
    const current = new URL(location.href);
    const missingAnchors = new Set<string>();
    for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]")).slice(0, 1000)) {
      const target = new URL(link.href, current);
      if (target.origin !== current.origin || target.pathname !== current.pathname || target.search !== current.search) continue;
      const fragment = target.hash.slice(1);
      if (!fragment || /^(?:top$|[/!])|:~:text/i.test(fragment)) continue;
      let id = fragment;
      try { id = decodeURIComponent(fragment); } catch {}
      if (!document.getElementById(id) && !document.querySelector("a[name=" + CSS.escape(id) + "]")) {
        missingAnchors.add(current.origin + current.pathname + target.hash);
      }
      if (missingAnchors.size >= 40) break;
    }
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return {
      formsWithoutControls: forms.filter((form) => form.method !== "dialog" && !withControls.has(form)).length,
      missingAnchors: [...missingAnchors],
      domReadyMs: navigation?.domContentLoadedEventEnd ? Math.round(navigation.domContentLoadedEventEnd) : null,
      loadMs: navigation?.loadEventEnd ? Math.round(navigation.loadEventEnd) : null,
    };
  });
}
