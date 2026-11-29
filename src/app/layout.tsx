import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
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

export const metadata: Metadata = {
  title: "Проверка сайта перед релизом — Веб-аудитор",
  description:
    "Автоматическая проверка сайта перед релизом по трём направлениям: уязвимости кода и зависимостей, логика форм в браузере и серверные HTTP-параметры.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" className={`${inter.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#0D1321] font-sans text-[#F4F0E8] antialiased selection:bg-[#FFB45B]/25">
        {children}
      </body>
    </html>
  );
}
