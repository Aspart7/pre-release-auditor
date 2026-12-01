import type { SecurityCheck, SecurityCheckId } from "./public-page-types";

export type SecurityGradeLetter = "A+" | "A" | "B" | "C" | "D" | "F";

export interface SecurityGradeSummary {
  score: number;
  grade: SecurityGradeLetter;
  passed: number;
  review: number;
  applicable: number;
}

const CHECK_PENALTIES: Record<SecurityCheckId, number> = {
  https: 28,
  csp: 18,
  hsts: 12,
  framing: 10,
  nosniff: 10,
  referrer: 6,
  cookie_secure: 6,
  cookie_http_only: 6,
  cookie_same_site: 6,
  mixed_content: 12,
  form_transport: 14,
  password_method: 14,
};

/**
 * Compute deterministic 0..100 OWASP security score and Grade A+..F
 * from live HTTP header, cookie, and markup security checks.
 */
export function computeSecurityGrade(
  checks: SecurityCheck[],
  cspWeaknesses: string[] = []
): SecurityGradeSummary {
  let score = 100;
  let passed = 0;
  let review = 0;
  let applicable = 0;

  for (const item of checks) {
    if (item.status === "not_applicable") continue;
    applicable += 1;
    if (item.status === "ok") {
      passed += 1;
    } else if (item.status === "review") {
      review += 1;
      score -= CHECK_PENALTIES[item.id] ?? 6;
    }
  }

  // Transparent minor deductions if CSP header exists but allows unsafe-eval or wildcard *
  if (cspWeaknesses.includes("wildcard_*")) score -= 6;
  if (cspWeaknesses.includes("unsafe-eval")) score -= 4;

  const clamped = Math.max(0, Math.min(100, score));
  let grade: SecurityGradeLetter = "F";
  if (clamped >= 95) grade = "A+";
  else if (clamped >= 85) grade = "A";
  else if (clamped >= 70) grade = "B";
  else if (clamped >= 55) grade = "C";
  else if (clamped >= 40) grade = "D";

  return { score: clamped, grade, passed, review, applicable };
}

export interface SecurityFixSnippets {
  missingIds: SecurityCheckId[];
  nextConfig: string;
  nginx: string;
}

const NEXT_HEADER_MAP: Partial<Record<SecurityCheckId, { key: string; value: string }>> = {
  hsts: {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  csp: {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  },
  nosniff: {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  framing: {
    key: "X-Frame-Options",
    value: "DENY",
  },
  referrer: {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
};

/**
 * Generate ready-to-paste Next.js and Nginx remediation snippets
 * targeting only headers flagged as requiring review.
 */
export function buildSecurityFixSnippets(checks: SecurityCheck[]): SecurityFixSnippets {
  const missingIds = checks
    .filter((c) => c.status === "review")
    .map((c) => c.id);

  const headerEntries = missingIds
    .map((id) => NEXT_HEADER_MAP[id])
    .filter((entry): entry is { key: string; value: string } => Boolean(entry));

  // Deduplicate by header key (e.g. framing already reinforces CSP frame-ancestors)
  const seenKeys = new Set<string>();
  const uniqueHeaders = headerEntries.filter((entry) => {
    if (seenKeys.has(entry.key)) return false;
    seenKeys.add(entry.key);
    return true;
  });

  if (uniqueHeaders.length === 0 && missingIds.length === 0) {
    return {
      missingIds: [],
      nextConfig:
        "// All checked OWASP response headers are already hardened (Grade A+).\nexport default { /* no header changes required */ };",
      nginx:
        "# All checked OWASP response headers are already hardened (Grade A+).",
    };
  }

  const nextHeaderLines = uniqueHeaders
    .map((h) => `          { key: "${h.key}", value: "${h.value}" },`)
    .join("\n");

  const nextCookieNote = missingIds.some((id) => id.startsWith("cookie_"))
    ? "\n// Also set HttpOnly; Secure; SameSite=Lax on session Set-Cookie headers."
    : "";

  const nextConfig =
    uniqueHeaders.length > 0
      ? `// next.config.ts
const nextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
${nextHeaderLines}
        ],
      },
    ];
  },
};${nextCookieNote}`
      : `// Enforce HTTPS transport & cookie flags (HttpOnly; Secure; SameSite=Lax) on your origin routes.`;

  const nginxLines = uniqueHeaders
    .map((h) => `add_header ${h.key} "${h.value}" always;`)
    .join("\n");

  const nginx =
    uniqueHeaders.length > 0
      ? `# nginx server block\n${nginxLines}${missingIds.some((id) => id.startsWith("cookie_")) ? "\n# Add HttpOnly; Secure; SameSite=Lax to Set-Cookie / proxy_cookie_flags." : ""}`
      : `# Configure TLS/HTTPS redirect & HttpOnly; Secure; SameSite=Lax cookie flags.`;

  return { missingIds, nextConfig, nginx };
}
