import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { PublicPageFinding } from "./public-page-types";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export interface PageProbe {
  kind: "link" | "asset";
  url: URL;
  assetType?: "script" | "style" | "image";
}

export interface MarkupScan {
  complete: boolean;
  links: PageProbe[];
  assets: PageProbe[];
  findings: PublicPageFinding[];
  mixedContent: string[];
  insecureForms: string[];
  passwordsInUrl: string[];
  formCount: number;
  favicon?: string;
}

const STATEFUL_PATH = /(?:^|[/._;-])(?:log[-_]?out|sign[-_]?out|logoff|unsubscribe|remove|delete|clear|submit|callback|reset|checkout)(?=[/._;-]|$)/i;

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function safeUrl(raw: string, base: URL): URL | null {
  if (!raw.trim() || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim(), base);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && !url.port) return url;
  } catch {}
  return null;
}

export function displayPageAddress(url: URL, withFragment = false): string {
  return url.origin + url.pathname + (withFragment ? url.hash : "");
}

function pathForScreening(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

export function isStatefulPublicPath(path: string): boolean {
  return STATEFUL_PATH.test(pathForScreening(path));
}

function probeKey(url: URL, page: URL): string | null {
  if (url.origin !== page.origin || url.search || isStatefulPublicPath(url.pathname)) return null;
  url.hash = "";
  if (url.href === page.href || (url.pathname === page.pathname && url.origin === page.origin)) return null;
  return url.href;
}

function resourceFrom(element: Element): { value: string; assetType?: PageProbe["assetType"] } | null {
  if (element.tagName === "link" && /(^|\s)stylesheet($|\s)/i.test(attr(element, "rel") ?? "")) {
    return { value: attr(element, "href") ?? "", assetType: "style" };
  }
  const kind = element.tagName;
  if (kind === "script") return { value: attr(element, "src") ?? "", assetType: "script" };
  if (kind === "img") return { value: attr(element, "src") ?? "", assetType: "image" };
  if (kind === "iframe" || kind === "audio" || kind === "video" || kind === "source") {
    return { value: attr(element, "src") ?? "" };
  }
  return null;
}

function ownerForm(element: Element, byId: Map<string, Element>): Element | null {
  const explicit = attr(element, "form");
  if (explicit !== undefined) return byId.get(explicit) ?? null;
  for (let current = element.parentNode; current; current = "parentNode" in current ? current.parentNode : null) {
    if ("tagName" in current && current.tagName === "form") return current;
  }
  return null;
}

export function analyzePageMarkup(html: string, page: URL, complete: boolean): MarkupScan {
  const elements: Element[] = [];
  const list: Node[] = [parse(html)];
  while (list.length) {
    const node = list.pop()!;
    if ("tagName" in node) elements.push(node);
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--) list.push(node.childNodes[index]!);
    }
  }
  const baseAttribute = elements.find((element) => element.tagName === "base" && attr(element, "href") !== undefined);
  const base = (baseAttribute && safeUrl(attr(baseAttribute, "href") ?? "", page)) || page;
  const favicon = elements
    .filter((element) => element.tagName === "link" && /(^|\s)icon($|\s)/i.test(attr(element, "rel") ?? ""))
    .map((element) => safeUrl(attr(element, "href") ?? "", base))
    .find((url) => url && url.origin === page.origin && !isStatefulPublicPath(url.pathname) && /\.(ico|png|svg|webp|gif|jpe?g)$/i.test(url.pathname));
  const anchors = new Set<string>();
  const forms = new Map<Element, { password: boolean; submit: boolean }>();
  const formsById = new Map<string, Element>();
  for (const element of elements) {
    const id = attr(element, "id");
    if (id) anchors.add(id);
    const anchorName = element.tagName === "a" ? attr(element, "name") : undefined;
    if (anchorName) anchors.add(anchorName);
    if (element.tagName === "form") {
      forms.set(element, { password: false, submit: false });
      if (id) formsById.set(id, element);
    }
  }
  const links = new Map<string, PageProbe>();
  const assets = new Map<string, PageProbe>();
  const brokenAnchors = new Set<string>();
  const mixed = new Set<string>();
  let emptyLinks = 0;

  for (const element of elements) {
    const tag = element.tagName;
    if (tag === "a") {
      const href = attr(element, "href");
      if (href !== undefined && !href.trim()) emptyLinks++;
      const url = href && safeUrl(href, base);
      if (url) {
        const fragment = url.hash.slice(1);
        const sameDocument = url.origin === page.origin && url.pathname === page.pathname && url.search === page.search;
        if (complete && sameDocument && fragment && !/^(?:top$|[/!])|:~:text/i.test(fragment) &&
            !anchors.has(pathForScreening(fragment))) {
          brokenAnchors.add(displayPageAddress(url, true));
        }
        const key = probeKey(url, page);
        if (key) links.set(key, { kind: "link", url });
      }
    }

    const resource = resourceFrom(element);
    const resourceUrl = resource && safeUrl(resource.value, base);
    if (resourceUrl) {
      if (page.protocol === "https:" && resourceUrl.protocol === "http:") mixed.add(displayPageAddress(resourceUrl));
      if (resource.assetType) {
        const key = probeKey(resourceUrl, page);
        if (key) assets.set(key, { kind: "asset", url: resourceUrl, assetType: resource.assetType });
      }
    }

    if (tag === "input" || tag === "button") {
      const owner = ownerForm(element, formsById);
      const form = owner && forms.get(owner);
      if (form && attr(element, "disabled") === undefined) {
        const type = attr(element, "type")?.toLowerCase() ?? (tag === "button" ? "submit" : "text");
        if (type === "submit" || (tag === "input" && type === "image")) form.submit = true;
        if (tag === "input" && type === "password" && attr(element, "name")) form.password = true;
      }
    }
  }

  const findings: PublicPageFinding[] = [...brokenAnchors].slice(0, 6)
    .map((address) => ({ kind: "missing_anchor", address }));
  if (emptyLinks) findings.push({ kind: "empty_link", address: displayPageAddress(page), count: emptyLinks });
  const insecureForms: string[] = [];
  const passwordsInUrl: string[] = [];
  let missingSubmit = 0;
  for (const [element, state] of forms) {
    const method = attr(element, "method")?.trim().toLowerCase();
    if (method === "dialog") continue;
    const action = safeUrl(attr(element, "action") ?? "", base) || page;
    if (action.protocol === "http:") insecureForms.push(displayPageAddress(action));
    if (method !== "post" && state.password) passwordsInUrl.push(displayPageAddress(action));
    if (complete && !state.submit) missingSubmit++;
  }
  if (missingSubmit) findings.push({ kind: "missing_submit", address: displayPageAddress(page), count: missingSubmit });
  return {
    complete, links: [...links.values()], assets: [...assets.values()], findings,
    mixedContent: [...mixed], insecureForms, passwordsInUrl, formCount: forms.size,
    ...(favicon ? { favicon: displayPageAddress(favicon) } : {}),
  };
}
