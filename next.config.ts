import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/api/audit/live": [
      "./src/app/api/stand/*/profile/route.ts",
      "./fixtures/*.json",
    ],
  },
};

export default nextConfig;
