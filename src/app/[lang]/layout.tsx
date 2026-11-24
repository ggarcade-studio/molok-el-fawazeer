import type { Metadata, Viewport } from "next";
import { Alexandria, Lalezar } from "next/font/google";
import { notFound } from "next/navigation";
import { Providers } from "@/components/Providers";
import { STRINGS } from "@/lib/strings";
import { isLang, LANGS } from "@/lib/types";
import "../globals.css";

// Lalezar: poster lettering for names, numbers and titles.
// Alexandria: everything you read or tap. Both cover Arabic and Latin.
const lalezar = Lalezar({ weight: "400", subsets: ["arabic", "latin"], variable: "--font-lalezar", display: "swap" });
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
  themeColor: "#1c0f45",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className={`${lalezar.variable} ${alexandria.variable} antialiased`}>
      <body>
        <Providers lang={lang}>{children}</Providers>
      </body>
    </html>
  );
}
