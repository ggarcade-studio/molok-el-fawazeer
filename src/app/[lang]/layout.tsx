import type { Metadata, Viewport } from "next";
import { Alexandria, Lalezar, Rakkas } from "next/font/google";
import { notFound } from "next/navigation";
import { Providers } from "@/components/Providers";
import { STRINGS } from "@/lib/strings";
import { THEME_COLOR, THEME_SCRIPT } from "@/lib/theme";
import { isLang, LANGS } from "@/lib/types";
import "../globals.css";

// Two looks (src/lib/theme.ts). Titles: Lalezar, poster lettering, in Classic (the default);
// Rakkas in Molok, the look every ملوك game shares, so only Lalezar is preloaded.
// Alexandria: everything you read or tap, in both. All three cover Arabic and Latin.
const lalezar = Lalezar({ weight: "400", subsets: ["arabic", "latin"], variable: "--font-lalezar", display: "swap" });
const rakkas = Rakkas({ weight: "400", subsets: ["arabic", "latin"], variable: "--font-rakkas", display: "swap", preload: false });
const alexandria = Alexandria({ subsets: ["arabic", "latin"], variable: "--font-alexandria", display: "swap" });

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const t = STRINGS[isLang(lang) ? lang : "ar"];
  return {
    title: `${t.title}: ${t.tagline}`,
    description: t.heroIntro,
    icons: { icon: "/icon.svg" },
  };
}

export const viewport: Viewport = {
  themeColor: THEME_COLOR.classic,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    // The saved look goes on <html> before the first paint; React leaves that attribute alone.
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className={`${lalezar.variable} ${rakkas.variable} ${alexandria.variable} antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers lang={lang}>{children}</Providers>
      </body>
    </html>
  );
}
