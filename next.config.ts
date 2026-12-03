import type { NextConfig } from "next";

const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core"],
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/((?!stand/original|api/stand/original).*)",
        headers: SECURITY_HEADERS,
      },
    ];
  },
  outputFileTracingIncludes: {
    "/": ["./public/reports/*.json"],
    "/api/audit/browser": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/audit/browser-preview": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/audit/live": [
      "./src/app/api/stand/*/profile/route.ts",
      "./fixtures/*.json",
    ],
  },
};

export default nextConfig;
