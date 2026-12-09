// Dated titles in the club chronicle (Karriere, Club history, Titles). The chronicle stores the German label once and keeps it as written
// (app/club-chronicle.ts): a league title is saved as "Meister {league}", where {league} is "Liga 15" in the game or a league name such as
// "Chaosliga". Only that known league-champion title is shown in the current language: "Liga N" through dataText, a league name exactly as
// stored. Hall of Fame, tournament, custom and unknown titles stay as they are; German shows every label unchanged. Nothing saved changes.
import type { ChronicleTitle } from "./club-chronicle";
import { dataText } from "./i18n/data-text";
import { SOURCE_LOCALE } from "./i18n/locales";
import { currentLocale, t } from "./i18n/runtime";

const CHAMPION_PREFIX = "Meister ";

/** The label of one chronicle title for display; see the note at the top of the file. */
export function chronicleTitleLabel(title: Pick<ChronicleTitle, "id" | "kind" | "label">): string {
  if (currentLocale() === SOURCE_LOCALE) return title.label;
  if (title.kind !== "league" || !title.id.startsWith("league:") || !title.label.startsWith(CHAMPION_PREFIX)) return title.label;
  const league = title.label.slice(CHAMPION_PREFIX.length);
  if (!league.trim()) return title.label;
  return t("career.leagueChampion", { league: /^Liga \d+$/.test(league) ? dataText(league) : league });
}
