import fs from "node:fs";
import path from "node:path";
import type { StandVersion } from "@/lib/public-contract";
import { validateAuditReport } from "./schema";
import type { AuditRunReport } from "./types";

export type LoadReportResult =
  | { ok: true; report: AuditRunReport }
  | { ok: false; error: string };

export function loadRecordedReport(
  version: StandVersion,
  rootDir: string = process.cwd()
): LoadReportResult {
  const reportPath = path.join(rootDir, "public", "reports", `${version}-report.json`);
  if (!fs.existsSync(reportPath)) {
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
