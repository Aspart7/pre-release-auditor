import { describe, expect, it, vi } from "vitest";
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
});
