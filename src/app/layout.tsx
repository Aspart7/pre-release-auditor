import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

const display = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin", "cyrillic"],
  variable: "--font-mono",
  display: "swap",
});

const PUBLIC_ORIGIN = "https://pre-release-auditor.vercel.app";

export async function generateMetadata(): Promise<Metadata> {
  const hdrs = await headers();
  const isEn = hdrs.get("x-auditor-lang") === "en";
  const title = isEn
    ? "Pre-Release Site Auditor — Chromium UX, OWASP Security & E2E Studio"
    : "Проверка сайта перед релизом — Chromium UX, OWASP и E2E-аудитор";
  const description = isEn
    ? "One-click pre-release web diagnostic studio: headless Chromium 1280×800 first-screen UX pins, live OWASP security headers grade (A+..F), and interactive E2E regression stand."
    : "Единая диагностическая студия проверки сайта перед релизом: рендер первого экрана 1280×800 в Chromium, живой OWASP-рейтинг безопасности (A+..F) и интерактивный E2E-стенд.";
  return {
    metadataBase: new URL(PUBLIC_ORIGIN),
    title,
    description,
    openGraph: {
      title,
      description,
      url: PUBLIC_ORIGIN,
      siteName: "Pre-Release Site Auditor",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const hdrs = await headers();
  const lang = hdrs.get("x-auditor-lang") === "en" ? "en" : "ru";

  return (
    <html lang={lang} className={`${inter.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#0D1321] font-sans text-[#F4F0E8] antialiased selection:bg-[#FFB45B]/25">
        {children}
      </body>
    </html>
  );
}
