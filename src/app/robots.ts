import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/stand/"],
    },
    sitemap: "https://pre-release-auditor.vercel.app/sitemap.xml",
  };
}
