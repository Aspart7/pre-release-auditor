import { describe, expect, it } from "vitest";
import { buildSecurityFixSnippets, computeSecurityGrade } from "../src/lib/audit/security-score";
import { evaluateFirstScreenUx, type DomViewportSnapshot } from "../src/lib/audit/first-screen-ux";
import type { SecurityCheck } from "../src/lib/audit/public-page-types";

describe("Unified OWASP security grade & fix snippets", () => {
  it("awards Grade A+ when all applicable OWASP checks pass", () => {
    const checks: SecurityCheck[] = [
      { id: "https", status: "ok" },
      { id: "hsts", status: "ok" },
      { id: "csp", status: "ok" },
      { id: "nosniff", status: "ok" },
      { id: "framing", status: "ok" },
      { id: "referrer", status: "ok" },
      { id: "cookie_secure", status: "not_applicable" },
      { id: "cookie_http_only", status: "not_applicable" },
      { id: "cookie_same_site", status: "not_applicable" },
      { id: "mixed_content", status: "ok" },
      { id: "form_transport", status: "not_applicable" },
      { id: "password_method", status: "not_applicable" },
    ];
    const summary = computeSecurityGrade(checks);
    expect(summary).toEqual({
      score: 100,
      grade: "A+",
      passed: 7,
      review: 0,
      applicable: 7,
    });

    const snippets = buildSecurityFixSnippets(checks);
    expect(snippets.missingIds).toEqual([]);
    expect(snippets.nextConfig).toContain("Grade A+");
  });

  it("deducts score accurately and generates snippets only for failing headers", () => {
    const checks: SecurityCheck[] = [
      { id: "https", status: "ok" },
      { id: "hsts", status: "ok" },
      { id: "csp", status: "review" },
      { id: "nosniff", status: "review" },
      { id: "framing", status: "review" },
      { id: "referrer", status: "review" },
    ];
    const summary = computeSecurityGrade(checks);
    expect(summary.score).toBe(56);
    expect(summary.grade).toBe("C");
    expect(summary.review).toBe(4);

    // Extra CSP weakness deduction when wildcard * and unsafe-eval are present
    const weakCspSummary = computeSecurityGrade(checks, ["wildcard_*", "unsafe-eval"]);
    expect(weakCspSummary.score).toBe(46);
    expect(weakCspSummary.grade).toBe("D");

    const snippets = buildSecurityFixSnippets(checks);
    expect(snippets.missingIds).toEqual(["csp", "nosniff", "framing", "referrer"]);
    expect(snippets.nextConfig).toContain("Content-Security-Policy");
    expect(snippets.nextConfig).toContain("X-Content-Type-Options");
    expect(snippets.nextConfig).toContain("X-Frame-Options");
    expect(snippets.nextConfig).toContain("Referrer-Policy");
    expect(snippets.nextConfig).not.toContain("Strict-Transport-Security");
    expect(snippets.nginx).toContain("add_header X-Content-Type-Options");
  });
});

describe("First-Screen 1280x800 UX pin evaluator", () => {
  const healthySnapshot: DomViewportSnapshot = {
    pageTitle: "Temirlan Rakhym",
    langAttr: "ru",
    hasMetaDescription: true,
    hasOgImage: true,
    horizontalOverflowPx: 0,
    brokenImageCount: 0,
    h1: { tag: "h1", text: "Темирлан Рахым", x: 64, y: 180, w: 480, h: 68 },
    ctas: [
      { tag: "button", text: "Посмотреть кейс", x: 64, y: 340, w: 220, h: 46 },
      { tag: "button", text: "Для рекрутера", x: 300, y: 340, w: 170, h: 46 },
    ],
    formFields: [],
  };

  it("scores a clean landing page at 100/100 with verification DOM pins", () => {
    const res = evaluateFirstScreenUx(healthySnapshot, "data:image/jpeg;base64,abc");
    expect(res.score).toBe(100);
    expect(res.pins.map((p) => p.id)).toEqual(["ux-h1-verified", "ux-cta-verified"]);
    expect(res.pins[0]?.xPct).toBeCloseTo(5, 1);
    expect(res.pins[0]?.yPct).toBeCloseTo(22.5, 1);
  });

  it("flags missing H1, competing CTAs, phone friction, overflow, and broken images", () => {
    const noisy: DomViewportSnapshot = {
      pageTitle: "Noisy",
      langAttr: "",
      hasMetaDescription: false,
      hasOgImage: false,
      horizontalOverflowPx: 42,
      brokenImageCount: 2,
      h1: null,
      ctas: Array.from({ length: 7 }, (_, i) => ({
        tag: "button",
        text: `Btn ${i}`,
        x: 60 + i * 100,
        y: 300,
        w: 90,
        h: 40,
      })),
      formFields: [
        { tag: "input", text: "Work phone", x: 400, y: 360, w: 280, h: 44, type: "tel" },
      ],
    };
    const res = evaluateFirstScreenUx(noisy, "data:image/jpeg;base64,xyz");
    expect(res.score).toBeLessThan(50);
    const ids = res.pins.map((p) => p.id);
    expect(ids).toContain("ux-missing-h1");
    expect(ids).toContain("ux-competing-ctas");
    expect(ids).toContain("ux-phone-friction");
    expect(ids).toContain("ux-horizontal-overflow");
    expect(ids).toContain("ux-broken-images");
    expect(ids).toContain("ux-meta-tags");
  });
});
