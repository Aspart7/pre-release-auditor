import fs from "node:fs";
import path from "node:path";
import type { StandVersion } from "@/lib/public-contract";
import originalReportJson from "../../../public/reports/original-report.json";
import fixedReportJson from "../../../public/reports/fixed-report.json";
import { validateAuditReport } from "./schema";
import type { AuditRunReport } from "./types";

const BUNDLED_REPORTS: Record<StandVersion, unknown> = {
  original: originalReportJson,
  fixed: fixedReportJson,
};

export type LoadReportResult =
  | { ok: true; report: AuditRunReport }
  | { ok: false; error: string };

export function loadRecordedReport(
  version: StandVersion,
  rootDir?: string
): LoadReportResult {
  const effectiveRoot = rootDir ?? process.cwd();
  const reportPath = path.join(effectiveRoot, "public", "reports", `${version}-report.json`);
  if (!fs.existsSync(reportPath)) {
    // Only fall back to build-bundled JSON when caller did not explicitly target a custom directory
    if (rootDir === undefined) {
      return validateAuditReport(BUNDLED_REPORTS[version]);
    }
    return { ok: false, error: `Файл отчёта ${version}-report.json не найден` };
  }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    return validateAuditReport(parsed);
  } catch (err) {
    return {
      ok: false,
      error: `Ошибка чтения отчёта ${version}-report.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
