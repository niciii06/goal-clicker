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
import { PwaRegister } from "./pwa-register";
import { THEME_BOOT_SCRIPT, THEME_COLORS } from "./theme";
import { HOME_PAGE_HEADER, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, sitePageJsonLdText, siteWebSiteJsonLdText } from "./site-preview";

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  // Link previews need absolute image URLs; the preview images are app/opengraph-image.jpg, app/twitter-image.jpg and
  // the square search image in app/site-preview.ts.
  metadataBase: new URL("https://goalclicker.ch"),
  // Every host and tab address serves this page; search engines are told the one public address (app/site-url.ts).
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
    siteName: SITE_NAME,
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
  // The tab addresses (/kader, ...) render this same page; only the start page "/" names the site (proxy.ts marks it).
  const homePage = (await headers()).get(HOME_PAGE_HEADER) === "1";
  return (
    // The boot script sets data-theme before React hydrates, so the attribute differs from the server HTML on purpose.
    <html lang="de" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* The page and its preferred image for search (schema.org primaryImageOfPage); only text, no image request. */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: sitePageJsonLdText() }} />
        {/* The preferred site name for search (schema.org WebSite), only on the start page. */}
        {homePage && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: siteWebSiteJsonLdText() }} />}
      </head>
      <body className="antialiased">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
