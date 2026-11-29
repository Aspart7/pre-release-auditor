import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core"],
  images: {
    unoptimized: true,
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
