import type { BrowserPageResult } from "./browser-types";
import type { PublicPageFinding } from "./public-page-types";

const htmlOnly = new Set<PublicPageFinding["kind"]>(["empty_link", "missing_anchor", "missing_submit"]);

export function separateFindings(findings: PublicPageFinding[], page?: BrowserPageResult) {
  const confirmed: PublicPageFinding[] = [];
  const suggestions: PublicPageFinding[] = [];
  const rendered = page?.renderedChecks;
  const complete = Boolean(page && !page.limited && page.skippedRequests === 0);
  for (const finding of findings) {
    if (!htmlOnly.has(finding.kind)) {
      confirmed.push(finding);
    } else if (finding.kind === "missing_submit" && rendered) {
      if (rendered.formsWithoutControls > 0) suggestions.push({ ...finding, count: rendered.formsWithoutControls });
    } else if (finding.kind === "missing_anchor" && rendered) {
      if (rendered.missingAnchors.includes(finding.address)) (complete ? confirmed : suggestions).push(finding);
    } else {
      suggestions.push(finding);
    }
  }
  return { confirmed, suggestions };
}
