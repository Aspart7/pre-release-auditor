import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/": ["./public/reports/*.json"],
    "/api/audit/live": [
      "./src/app/api/stand/*/profile/route.ts",
      "./fixtures/*.json",
    ],
  },
};

export default nextConfig;
