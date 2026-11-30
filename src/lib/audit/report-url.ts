export interface ReportRun {
  url: string;
  id: string;
}

export function reportTarget(value: string): string | null {
  try {
    const input = value.trim();
    if (!input || input.length > 2_048 || /[\x00-\x20\x7f\\]/.test(input)) return null;
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : "https://" + input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

export function readReportRun(rawUrl?: string | null, rawId?: string | null): ReportRun | null {
  if (typeof rawUrl !== "string" || typeof rawId !== "string" || !/^[a-z0-9-]{8,64}$/.test(rawId)) return null;
  const url = reportTarget(rawUrl);
  return url ? { url, id: rawId } : null;
}
