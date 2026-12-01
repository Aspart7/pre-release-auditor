import { gzipSync, deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { decodeHttpEncoding } from "../src/lib/audit/browser-http";
import { auditPublicPage, isPublicAddress, parsePublicTarget } from "../src/lib/audit/public-page";

const publicDns = [{ address: "93.184.216.34", family: 4 }];

describe("public page audit", () => {
  it("accepts a public domain with or without a scheme and removes fragments", () => {
    expect(parsePublicTarget("www.example.com/page?q=a#section").href).toBe("https://www.example.com/page?q=a");
    expect(parsePublicTarget("http://example.com:80/").href).toBe("http://example.com/");
  });

  it("restricts URL targets, credentials, ports, and non-public addresses", () => {
    for (const input of ["http://localhost/", "http://127.0.0.1/", "http://[::1]/", "https://user@example.com/", "https://example.com:8443/", "file:///index.html"]) {
      expect(() => parsePublicTarget(input)).toThrow("restricted_url");
    }
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicAddress("fe80::1")).toBe(false);
    expect(isPublicAddress("198.18.0.1")).toBe(false);
  });

  it("does not connect when DNS returns a mix of public and private addresses", async () => {
    const request = vi.fn();
    await expect(auditPublicPage(parsePublicTarget("example.com"), {
      resolve: async () => [...publicDns, { address: "10.0.0.1", family: 4 }],
      request,
    })).rejects.toThrow("restricted_url");
    expect(request).not.toHaveBeenCalled();
  });

  it("re-checks the destination of each redirect before requesting it", async () => {
    const resolve = vi.fn(async (host: string) =>
      host === "example.com" ? publicDns : [{ address: "10.0.0.1", family: 4 }],
    );
    const request = vi.fn(async () => ({ status: 302, headers: { location: "https://destination.example.com/" } }));
    await expect(auditPublicPage(parsePublicTarget("https://example.com"), { resolve, request }))
      .rejects.toThrow("restricted_url");
    expect(resolve.mock.calls).toEqual([["example.com"], ["destination.example.com"]]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("reports a redirect and final HTTP failure without echoing query values", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ status: 301, headers: { location: "https://example.com/missing?session=another-value" } })
      .mockResolvedValueOnce({ status: 404, headers: { "content-type": "text/html", "strict-transport-security": "max-age=60", "x-content-type-options": "nosniff" } });
    const report = await auditPublicPage(parsePublicTarget("http://example.com/?session=sample-value"), {
      resolve: async () => publicDns,
      request,
    });
    expect(report).toMatchObject({
      requestedUrl: "http://example.com/",
      finalUrl: "https://example.com/missing",
      status: 404,
      https: true,
      redirects: [{ status: 301, from: "http://example.com/", to: "https://example.com/missing" }],
      headers: { csp: "missing", hsts: "present", nosniff: "present" },
    });
    expect(JSON.stringify(report)).not.toContain("session=");
    expect(request.mock.calls[1]?.[1]).toEqual(publicDns[0]);
  });

  it("stops redirect loops", async () => {
    const request = vi.fn(async () => ({ status: 302, headers: { location: "/" } }));
    await expect(auditPublicPage(parsePublicTarget("example.com"), {
      resolve: async () => publicDns,
      request,
    })).rejects.toThrow("redirect_error");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("reports failed links and resources, respects the HTTP-only coverage, and suggests markup fixes", async () => {
    const request = vi.fn(async (url: URL, _endpoint: unknown, _signal: AbortSignal, method: string) => {
      if (method === "GET") {
        return {
          status: 200,
          headers: {
            "content-type": "text/html",
            "content-security-policy": "frame-ancestors https:",
            "x-frame-options": "DENY",
            "set-cookie": ["session=sample-value; Path=/", "skin=sample-value; Secure; HttpOnly; SameSite=Lax"],
          },
          markup: {
            complete: true,
            text: '<a href="/missing">Missing</a><a href="/unsupported">Protected</a>' +
              '<a href="https://example.org/">External</a><a href="/logout">Leave</a><a href="/list?next=1">List</a>' +
              '<a href="#missing">Missing section</a><a href="">Empty</a>' +
              '<img src="/missing.png"><script src="/app.js"></script><img src="http://example.com/icon.png">' +
              '<form method="get" action="http://example.com/login"><input type="password" name="test"></form>',
          },
        };
      }
      if (url.pathname === "/app.js") return { status: 200, headers: { "content-type": "text/html" } };
      if (url.pathname === "/unsupported") return { status: 405, headers: {} };
      return { status: 404, headers: {} };
    });
    const report = await auditPublicPage(parsePublicTarget("example.com"), {
      resolve: async () => publicDns,
      request,
    });

    expect(report.findings.map((issue) => issue.kind)).toEqual([
      "missing_anchor", "empty_link", "missing_submit", "broken_link", "broken_asset", "bad_asset_type",
    ]);
    expect(report.findings).toContainEqual({ kind: "broken_link", address: "https://example.com/missing", status: 404 });
    expect(report.coverage).toMatchObject({ linksFound: 2, assetsFound: 2, linksProbed: 2, assetsProbed: 2, unverified: 1 });
    expect(request.mock.calls.slice(1).map(([url, , , method]) => [url.pathname, method]))
      .toEqual([["/missing", "HEAD"], ["/unsupported", "HEAD"], ["/missing.png", "HEAD"], ["/app.js", "HEAD"]]);
    expect(report.securityChecks).toHaveLength(12);
    expect(report.securityChecks).toContainEqual({ id: "framing", status: "review" });
    for (const id of ["mixed_content", "cookie_secure", "cookie_http_only", "cookie_same_site", "form_transport", "password_method"]) {
      expect(report.securityChecks).toContainEqual(expect.objectContaining({ id, status: "review", count: 1 }));
    }
    expect(JSON.stringify(report)).not.toContain("sample-value");
  });

  it("limits secondary requests and does not claim full markup coverage when the page is truncated", async () => {
    const request = vi.fn(async (_url: URL, _endpoint: unknown, _signal: AbortSignal, method: string) => {
      const headers = { "content-type": "text/html" };
      if (method === "HEAD") return { status: 200, headers };
      return { status: 200, headers, markup: { complete: false, text:
        '<a href="#not-in-this-part">Section</a>' +
        Array.from({ length: 20 }, (_, index) => '<a href="/item-' + index + '">item</a>').join(""),
      } };
    });
    const report = await auditPublicPage(parsePublicTarget("example.com"), {
      resolve: async () => publicDns, request,
    });
    expect(report.coverage).toMatchObject({ markup: "partial", linksFound: 20, linksProbed: 6 });
    expect(report.securityChecks).toContainEqual({ id: "mixed_content", status: "not_checked" });
    expect(report.findings).toEqual([]);
  });

  it("decompresses gzip and deflate payloads cleanly up to the byte limit", () => {
    const sample = Buffer.from("<html><body><h1>Hello</h1></body></html>", "utf8");
    expect(decodeHttpEncoding(gzipSync(sample), "gzip", 4096).toString("utf8")).toBe(sample.toString("utf8"));
    expect(decodeHttpEncoding(deflateSync(sample), "deflate", 4096).toString("utf8")).toBe(sample.toString("utf8"));
  });
});
