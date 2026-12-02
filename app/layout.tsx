import type { Metadata, Viewport } from "next";
import "./globals.css";
// The styles by area (audit P14), split from globals.css. This order is the cascade order: a rule that overrides a
// rule of another file only moved into an area file when the original order between the two stayed the same.
import "./styles/base.css";
import "./styles/match.css";
import "./styles/walkout.css";
import "./styles/album.css";
import "./styles/travel.css";
import "./styles/season.css";
import "./styles/coop.css";
import "./qol/qol.css";
import { headers } from "next/headers";
import { INFO_LANG_HEADER } from "./info/info-lang";
import { PwaRegister } from "./pwa-register";
import { THEME_BOOT_SCRIPT, THEME_COLORS } from "./theme";

export const dynamic = 'force-dynamic';

// The public description of the game (Notion SEO ticket): the same sentence the start page shows to visitors.
const SITE_DESCRIPTION = "Goal Clicker ist ein kostenloses Fussball-Idle-Spiel mit Sammelkarten, Packs, Ligaaufstieg, Karriere und Koop-Multiplayer. Spiele direkt im Browser.";

export const metadata: Metadata = {
  // Link previews need absolute image URLs; the preview image itself is app/opengraph-image.jpg.
  metadataBase: new URL("https://goalclicker.ch"),
  // Every host and tab address serves this page; search engines are told the one public address (app/site-url.ts).
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  title: "Goal Clicker | Football Idle Club",
  description: SITE_DESCRIPTION,
  openGraph: {
    title: "Goal Clicker | Football Idle Club",
    description: SITE_DESCRIPTION,
    url: "/",
    siteName: "Goal Clicker",
    locale: "de_CH",
    type: "website",
  },
  twitter: { card: "summary_large_image", description: SITE_DESCRIPTION },
  other: { "google-adsense-account": "ca-pub-8639135654787161" },
  appleWebApp: { capable: true, title: "Goal Clicker", statusBarStyle: "black-translucent" },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    shortcut: "/favicon.svg",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  // Content runs under the notch and home indicator; the CSS keeps controls inside the safe area.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The English information pages (/en/...) are marked by the proxy; the game and every German page stay lang="de".
  const lang = (await headers()).get(INFO_LANG_HEADER) === "en" ? "en" : "de";
  return (
    // The boot script sets data-theme before React hydrates, so the attribute differs from the server HTML on purpose.
    <html lang={lang} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
