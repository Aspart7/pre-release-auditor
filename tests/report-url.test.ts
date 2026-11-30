import { describe, expect, it } from "vitest";
import { readReportRun, reportTarget } from "../src/lib/audit/report-url";
import { separateFindings } from "../src/lib/audit/report-findings";

describe("shareable public reports", () => {
  it("normalizes the address and excludes query parameters and fragments", () => {
    expect(reportTarget("example.com/guide?token=private#section")).toBe("https://example.com/guide");
    expect(readReportRun("https://example.com/guide", "a1234567")).toEqual({
      url: "https://example.com/guide", id: "a1234567",
    });
    for (const url of ["javascript:alert(1)", "https://user:pass@example.com", "https://example.com:8080"]) {
      expect(reportTarget(url)).toBeNull();
    }
    expect(readReportRun("https://example.com/", "no")).toBeNull();
  });

  it("separates an HTTP error from HTML-only suggestions", () => {
    const missing = { kind: "missing_submit", address: "https://example.com/", count: 1 } as const;
    const broken = { kind: "broken_link", address: "https://example.com/lost", status: 404 } as const;
    expect(separateFindings([missing, broken])).toEqual({ confirmed: [broken], suggestions: [missing] });
  });
});
