import { describe, expect, it, vi } from "vitest";
import { auditBrowserPages, auditPublicBrowserPage } from "../src/lib/audit/browser-runner";
import { browserNavigationPath, createBrowserProof } from "../src/lib/audit/browser-scope";

describe("browser audit scope", () => {
  it("follows public paths on the verified origin and excludes actions, parameters and downloads", () => {
    const base = new URL("https://example.com/docs");
    expect(browserNavigationPath("guide#step", base)).toBe("/guide");
    for (const candidate of ["https://example.org/", "//example.org/", "/action?item=1", "/logout", "/archive.zip", "mailto:a@example.com"]) {
      expect(browserNavigationPath(candidate, base)).toBeNull();
    }
  });

  it("puts a hash, rather than the private challenge, in the verification file", () => {
    const proof = createBrowserProof();
    expect(proof).not.toBeNull();
    expect(proof?.path).toMatch(/^\/\.well-known\/pre-release-auditor-[a-f0-9]{64}\.txt$/);
    expect(proof?.content).not.toContain(proof?.token);
    expect(createBrowserProof(proof?.token)).toEqual(proof);
    expect(createBrowserProof("invalid")).toBeNull();
  });
});

it.runIf(process.env.RUN_BROWSER_AUDIT_INTEGRATION === "1")(
  "renders an actual Chromium page, discovers client-rendered links and reports browser and network failures",
  async () => {
    const origin = new URL("https://example.com/");
    const fixture = '<html><body><script src="/missing.js"></script><img src="https://example.org/outside.png">' +
      '<script>const a=document.createElement("a");a.href="/broken";a.textContent="Next";document.body.append(a);' +
      'fetch("/submit",{method:"POST"}).catch(()=>{});throw new Error("Fixture browser error");</script></body></html>';
    const transport = vi.fn(async (url: URL) => ({
      status: url.pathname === "/" ? 200 : 404,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: Buffer.from(url.pathname === "/" ? fixture : "Missing"),
    }));
    const result = await auditBrowserPages(origin, ["/", "/broken"], transport);
    expect(result[0]?.links).toContain("/broken");
    expect(result[0]?.issues).toContainEqual(expect.objectContaining({ kind: "javascript", detail: expect.stringContaining("Fixture browser error") }));
    expect(result[0]?.issues).toContainEqual(expect.objectContaining({ kind: "resource_http", address: "https://example.com/missing.js", status: 404 }));
    expect(result[1]?.issues).toContainEqual({ kind: "navigation_http", address: "https://example.com/broken", status: 404 });
    expect(transport.mock.calls.map(([url]) => url.href)).not.toContain("https://example.org/outside.png");
    expect(transport.mock.calls.map(([url]) => url.pathname)).not.toContain("/submit");
  },
  30_000,
);

it.runIf(process.env.RUN_BROWSER_AUDIT_INTEGRATION === "1")(
  "observes one public page without discovering further pages or contacting application endpoints",
  async () => {
    const origin = new URL("https://example.com/");
    const fixture = '<a href="/linked-page">Next</a><script src="/missing.js"></script>' +
      '<iframe src="/extra-page"></iframe><script>fetch("/private-data?session=hidden").catch(()=>{});console.error("Fixture console error");' +
      'throw new Error("Public page fixture error");</script>';
    const transport = vi.fn(async (url: URL) => ({
      status: url.pathname === "/" ? 200 : 404,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: Buffer.from(url.pathname === "/" ? fixture : "Missing"),
    }));

    const result = await auditPublicBrowserPage(origin, "/", transport);

    expect(result.links).toEqual([]);
    expect(result.status).toBe(200);
    expect(result.skippedRequests).toBeGreaterThanOrEqual(2);
    expect(result.issues).toContainEqual(expect.objectContaining({ kind: "javascript", requiresConfirmation: true, detail: expect.stringContaining("Public page fixture error") }));
    expect(result.issues).toContainEqual(expect.objectContaining({ kind: "console", requiresConfirmation: true, detail: expect.stringContaining("Fixture console error") }));
    expect(result.skippedDetails).toContainEqual({ reason: "request_type", address: "https://example.com/private-data", method: "GET", type: "fetch" });
    expect(result.metrics?.sampleMs).toBeGreaterThan(0);
    expect(result.issues).toContainEqual(expect.objectContaining({ kind: "resource_http", address: "https://example.com/missing.js", status: 404 }));
    expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual(["/", "/missing.js"]);
  },
  30_000,
);

it.runIf(process.env.RUN_BROWSER_AUDIT_INTEGRATION === "1")(
  "observes a browser-enforced CSP event without issuing the blocked request",
  async () => {
    const origin = new URL("https://example.com/");
    const transport = vi.fn(async (_url: URL) => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "img-src 'none'" },
      body: Buffer.from('<img src="/blocked.png" alt="Blocked image">'),
    }));
    const result = await auditPublicBrowserPage(origin, "/", transport);
    expect(result.issues).toContainEqual(expect.objectContaining({ kind: "csp", address: "https://example.com/blocked.png", detail: "img-src · enforce" }));
    expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual(["/"]);
  },
  30_000,
);
