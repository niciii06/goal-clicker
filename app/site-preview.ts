// Search and link preview of the public start page (Notion SEO ticket, preview image): one description and real game
// screenshots instead of the wide logo banner. The wide crop is app/opengraph-image.jpg and app/twitter-image.jpg
// (1200 x 630, Next.js adds og:image and twitter:image); the square crop below is the preferred image for search
// (schema.org primaryImageOfPage). Both come from the Home screen of a synthetic guest save, without account data
// or added text (scripts/seo/capture-preview-images.mts). Only metadata points to them: the game never loads them.
import { SITE_URL } from "./site-url";

/** The hook of the public page: the climb is the point, «Schweizer Quartier» is on purpose not a league name. */
export const SITE_DESCRIPTION = "Vom Schweizer Quartier bis in die Weltliga: Baue deinen Verein auf und spiele kostenlos im Browser, solo oder im Koop.";
export const SITE_TITLE = "Goal Clicker | Football Idle Club";
/** The site name: the same in og:site_name, the start of the title and the WebSite node below. */
export const SITE_NAME = "Goal Clicker";
/** Set by the proxy (proxy.ts) only for the start page "/", whose response alone carries the WebSite node. */
export const HOME_PAGE_HEADER = "x-goal-clicker-home";

/** Square crop: goal counter and ball in the Goal Clicker Arena, legible as a small search thumbnail. */
export const PREVIEW_SQUARE = {
  path: "/preview/goal-clicker-arena-square.jpg",
  width: 1200,
  height: 1200,
  alt: "Spielszene aus Goal Clicker: Torzähler über dem Fussball in der Goal Clicker Arena",
} as const;

/** schema.org WebPage of the canonical address with its preferred image (Google: image metadata). */
export function sitePageJsonLd() {
  const image = `${SITE_URL}${PREVIEW_SQUARE.path}`;
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    url: SITE_URL,
    name: SITE_TITLE,
    description: SITE_DESCRIPTION,
    inLanguage: "de-CH",
    primaryImageOfPage: { "@type": "ImageObject", url: image, contentUrl: image, caption: PREVIEW_SQUARE.alt },
  };
}

/** The JSON-LD as script text; "<" is escaped so no text in it can close the script element. */
export function sitePageJsonLdText() {
  return JSON.stringify(sitePageJsonLd()).replace(/</g, "\\u003c");
}

/**
 * schema.org WebSite for the preferred site name in search (Google Search Central: site names). Only on the start
 * page, with the canonical start address; a hint for search engines, no guarantee that they show this name.
 */
export function siteWebSiteJsonLd() {
  return { "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, url: `${SITE_URL}/` };
}

export function siteWebSiteJsonLdText() {
  return JSON.stringify(siteWebSiteJsonLd()).replace(/</g, "\\u003c");
}
