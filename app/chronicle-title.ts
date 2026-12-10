// Dated titles in the club chronicle (Karriere, Club history, Titles). The chronicle stores the German label once and keeps it as written
// (app/club-chronicle.ts): a league title is saved as "Meister {league}", where {league} is "Liga 15" in the game or a league name such as
// "Chaosliga". Only that known league-champion title is shown in the current language: "Liga N" through dataText, a league name exactly as
// stored. A tournament title shows the trophy name in the current language only when it is exactly the trophy name of its own tournament
// (recordChronicleTournamentTitle), through dataText like the trophy room. Hall of Fame, custom and unknown titles stay as they are; German
// shows every label unchanged. Nothing saved changes.
import type { ChronicleTitle } from "./club-chronicle";
import { TOURNAMENTS } from "./features/catalog";
import { dataText } from "./i18n/data-text";
import { SOURCE_LOCALE } from "./i18n/locales";
import { currentLocale, t } from "./i18n/runtime";

const CHAMPION_PREFIX = "Meister ";

/** The label of one chronicle title for display; see the note at the top of the file. */
export function chronicleTitleLabel(title: Pick<ChronicleTitle, "id" | "kind" | "label" | "tournamentId">): string {
  if (currentLocale() === SOURCE_LOCALE) return title.label;
  if (title.kind === "tournament") return title.label === trophyNameOf(title.tournamentId) ? dataText(title.label) : title.label;
  if (title.kind !== "league" || !title.id.startsWith("league:") || !title.label.startsWith(CHAMPION_PREFIX)) return title.label;
  const league = title.label.slice(CHAMPION_PREFIX.length);
  if (!league.trim()) return title.label;
  return t("career.leagueChampion", { league: /^Liga \d+$/.test(league) ? dataText(league) : league });
}

/** The German trophy name of a tournament, or null for a missing or unknown tournament. */
function trophyNameOf(tournamentId: string | undefined) {
  return TOURNAMENTS.find((tournament) => tournament.id === tournamentId)?.trophyName ?? null;
}

/** An earlier tournament win without a date names the trophy of its tournament: shown like the dated titles. */
export function trophyNameLabel(trophyName: string) {
  return dataText(trophyName);
}
