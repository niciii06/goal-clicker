// Record hall in the club chronicle (Karriere, Vereinschronik). A record stores its score as text once, in German: a match decided on
// penalties is saved as "6:6 (5:4 i.E.)" (scoreLabel in app/club-chronicle.ts). Only exactly that generated format shows the shootout
// suffix in the current language, through career.afterPenalties like the match reports. Every other score, German and the save stay as
// they are.
import { SOURCE_LOCALE } from "./i18n/locales";
import { currentLocale, t } from "./i18n/runtime";

const SHOOTOUT_SCORE = /^(\d+:\d+) \((\d+:\d+) i\.E\.\)$/;

/** The stored score of a chronicle record for display; see the note at the top of the file. */
export function chronicleRecordScoreLabel(score: string): string {
  if (currentLocale() === SOURCE_LOCALE) return score;
  const match = SHOOTOUT_SCORE.exec(score);
  return match ? `${match[1]} (${match[2]} ${t("career.afterPenalties")})` : score;
}
