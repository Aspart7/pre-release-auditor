import { describe, expect, it } from "vitest";
import { createReportExport, reportCsv, reportIssueMarkdown, type ExportFinding } from "../src/lib/audit/report-export";
import { diffFindings } from "../src/lib/audit/report-diff";
import type { BrowserPageResult } from "../src/lib/audit/browser-types";
import type { PublicPageReport } from "../src/lib/audit/public-page-types";

const url = "https://example.com/";
const page: PublicPageReport = {
  requestedUrl: url, finalUrl: url, urlParametersStripped: false, status: 200,
  contentType: "text/html", checkedAt: "2026-11-30T10:00:00.000Z", durationMs: 400, https: true,
  redirects: [], headers: { csp: "present", hsts: "present", nosniff: "present" },
  findings: [{ kind: "missing_submit", address: url }, { kind: "broken_link", address: url + "lost", status: 404 }],
  securityChecks: [],
  coverage: { markup: "complete", linksFound: 4, linksProbed: 4, assetsFound: 5, assetsProbed: 5, unverified: 0 },
};
const browser: BrowserPageResult = {
  path: "/", finalAddress: url, status: 200, links: [], skippedRequests: 1, limited: false,
  issues: [{ kind: "javascript", address: url, detail: '=HYPERLINK("bad") @someone <img>' }],
};

describe("report exports and comparison", () => {
  it("keeps real observations and hypotheses distinct in JSON, CSV and Markdown", () => {
    const result = createReportExport(page, browser);
    expect(result.findings.map(({ status }) => status)).toEqual(["observed", "needs_confirmation", "needs_confirmation"]);
    expect(result.browser.status).toBe("partial");
    const csv = reportCsv(result);
    expect(csv).toContain('"needs_confirmation","browser","javascript"');
    expect(csv).toContain("'=HYPERLINK");
    const md = reportIssueMarkdown(result, "en");
    expect(md).toContain("## Needs confirmation");
    expect(md).toContain("＠someone &lt;img&gt;");
    expect(md).not.toContain("@someone");
  });

  it("keeps a changed HTTP status on the same broken link as a recurring finding", () => {
    const broken: ExportFinding = { kind: "broken_link", address: url + "first", httpStatus: 404, status: "observed", evidence: "http" };
    const changed = { ...broken, httpStatus: 500 };
    const added = { ...broken, address: url + "second" };
    const previousOnly = { ...broken, address: url + "third" };
    expect(diffFindings([broken, previousOnly], [changed, added])).toEqual({
      new: [added], stillPresent: [changed], notReobserved: [previousOnly],
    });
  });
});
