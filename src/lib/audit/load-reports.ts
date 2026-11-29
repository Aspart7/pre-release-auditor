import fs from "node:fs";
import path from "node:path";
import type { StandVersion } from "@/lib/public-contract";
import type { AuditRunReport } from "./types";

export function loadRecordedReport(version: StandVersion): AuditRunReport | null {
  const reportPath = path.join(process.cwd(), "public", "reports", `${version}-report.json`);
  if (!fs.existsSync(reportPath)) return null;
  return JSON.parse(fs.readFileSync(reportPath, "utf8")) as AuditRunReport;
}
