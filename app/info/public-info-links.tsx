"use client";

import { t } from "../i18n/runtime";
import { useLocale } from "../i18n/use-locale";
import { INFO_PATHS } from "./info-content";

/** Links to the public information pages, readable without a login. Server rendered in German, English for an English player. */
export function PublicInfoLinks() {
  const locale = useLocale();
  const paths = INFO_PATHS[locale === "en" ? "en" : "de"];
  return <nav className="account-info-links" aria-label={t("gate.infoNav")}>
    <a href={paths.overview}>{t("gate.infoGame")}</a>
    <a href={paths.guide}>{t("gate.infoGuide")}</a>
    <a href={paths.faq}>{t("gate.infoFaq")}</a>
    <a href={paths.about}>{t("gate.infoAbout")}</a>
  </nav>;
}
