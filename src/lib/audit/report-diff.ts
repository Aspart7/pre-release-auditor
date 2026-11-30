import type { ExportFinding } from "./report-export";

function key(finding: ExportFinding) {
  const detail = finding.kind === "javascript" ? finding.detail : undefined;
  return JSON.stringify([finding.evidence, finding.kind, finding.address, detail]);
}

export function diffFindings(previous: ExportFinding[], latest: ExportFinding[]) {
  const old = new Set(previous.map(key));
  const current = new Set(latest.map(key));
  return {
    new: latest.filter((row) => !old.has(key(row))),
    stillPresent: latest.filter((row) => old.has(key(row))),
    notReobserved: previous.filter((row) => !current.has(key(row))),
  };
}
