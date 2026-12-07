// Archived match events (career.reports[].events) are saved as finished German strings, for example "🟥 Jon Weber · Notbremse" or
// "🩹 Lea Graf · die Wade zugemacht" (app/career-data.ts). The archive shows them in the current language: only a reason that is one of the exact
// texts the game writes is translated, matched as the end of the label after the card or injury mark. Mark, name (also with " · " inside), clock
// and every other label stay exactly as saved; German shows the label unchanged. The save is never rewritten. The catalogue entries carry the
// name as {player}, so these texts never become a general translation of the bare word (a club called "Notbremse" stays "Notbremse").
import { SOURCE_LOCALE } from "./i18n/locales";
import type { MessageKey } from "./i18n/messages/de";
import { currentLocale, t } from "./i18n/runtime";

/** Red card reasons: getRedCardReason, the second yellow and the interactive match (app/feature-data.ts, app/interactive-match.ts). */
export const ARCHIVE_RED_CARD_REASONS: Readonly<Record<string, MessageKey>> = {
  "Handspiel ausserhalb des Strafraums": "career.cardReason.handballOutside",
  "Notbremse": "career.cardReason.lastMan",
  "grobes Foulspiel": "career.cardReason.seriousFoul",
  "Grobes Foulspiel": "career.cardReason.seriousFoulStart",
  "Tätlichkeit": "career.cardReason.violentConduct",
  "Handspiel auf der Linie": "career.cardReason.handballLine",
  "zweites verwarnungswürdiges Foul": "career.cardReason.secondBooking",
  "Gelb-Rote Karte": "career.cardReason.secondYellow",
};

/** Injury reasons: getInjuryReason, the interactive match and the fallback of older saves (app/feature-data.ts, app/interactive-match.ts). */
export const ARCHIVE_INJURY_REASONS: Readonly<Record<string, MessageKey>> = {
  "bei einer Parade umgeknickt": "career.injuryReason.saveAnkle",
  "mit dem Pfosten diskutiert und verloren": "career.injuryReason.post",
  "nach einer spektakulären Landung liegen geblieben": "career.injuryReason.landing",
  "nach einem Zweikampf am Boden geblieben": "career.injuryReason.challenge",
  "die Wade zugemacht": "career.injuryReason.calf",
  "beim Klärungsversuch falsch aufgetreten": "career.injuryReason.clearance",
  "einen Sprint etwas zu ernst genommen": "career.injuryReason.sprint",
  "beim Pressing die Muskulatur überredet": "career.injuryReason.pressing",
  "nach einem Dribbling medizinische Hilfe angefordert": "career.injuryReason.dribble",
  "Muskelverletzung": "career.injuryReason.muscle",
  "musste verletzt vom Platz": "career.injuryReason.offInjured",
};

const byLength = (reasons: Readonly<Record<string, MessageKey>>) => Object.entries(reasons).sort((a, b) => b[0].length - a[0].length);
const KINDS = [{ mark: "🟥 ", reasons: byLength(ARCHIVE_RED_CARD_REASONS) }, { mark: "🩹 ", reasons: byLength(ARCHIVE_INJURY_REASONS) }];

/** One archived event label in the current language; see the note at the top of the file. */
export function archiveEventLabel(label: string): string {
  if (currentLocale() === SOURCE_LOCALE) return label;
  for (const { mark, reasons } of KINDS) {
    if (!label.startsWith(mark)) continue;
    for (const [reason, key] of reasons) {
      const suffix = ` · ${reason}`;
      if (label.endsWith(suffix) && label.length > mark.length + suffix.length) return `${mark}${t(key, { player: label.slice(mark.length, label.length - suffix.length) })}`;
    }
  }
  return label;
}
