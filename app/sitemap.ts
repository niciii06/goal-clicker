import type { MetadataRoute } from "next";
import { INFO_PAGE_KEYS, INFO_PATHS } from "./info/info-content";
import { SITE_URL } from "./site-url";

// The public pages: the start page and the information pages in German and English (each names its other language as an
// alternate). The tab addresses (/kader, /spiele, ...) show the same game page and name the start page as canonical.
export default function sitemap(): MetadataRoute.Sitemap {
  const info = INFO_PAGE_KEYS.flatMap((key) => (["de", "en"] as const).map((lang) => ({
    url: `${SITE_URL}${INFO_PATHS[lang][key]}`,
    alternates: { languages: { de: `${SITE_URL}${INFO_PATHS.de[key]}`, en: `${SITE_URL}${INFO_PATHS.en[key]}` } },
  })));
  return [{ url: `${SITE_URL}/` }, ...info];
}
