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

export async function generateMetadata(): Promise<Metadata> {
  const hdrs = await headers();
  const isEn = hdrs.get("x-auditor-lang") === "en";
  return {
    title: isEn
      ? "Pre-Release Site Auditor — Controlled Kaspian Flow Stand"
      : "Проверка сайта перед релизом — Веб-аудитор",
    description: isEn
      ? "Shows on the controlled Kaspian Flow test stand whether a submitted lead is actually saved, whether public API fields match the contract, and whether HTTP security headers are set."
      : "На контролируемом стенде Kaspian Flow показывает, сохранилась ли заявка после отправки формы, совпадает ли API с контрактом и выставлены ли защитные HTTP-настройки.",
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
