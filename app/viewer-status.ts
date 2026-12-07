// The status in the pitch header of the live 2D viewer (Notion P1 413aff63). The match code keeps writing the German status into the frame
// (app/match-visual-frame.ts getVisualFrame, app/interactive-frame-data.ts playLabel, eventLabel), and other code compares it (app/match-motion.ts
// restart detection). Only the header shows it in the current language: a known static status gets its catalogue text, an event name goes
// through eventText, anything else (unknown text, names) stays exactly as written. German shows the status unchanged.
import { eventText } from "./i18n/data-text";
import { SOURCE_LOCALE } from "./i18n/locales";
import type { MessageKey } from "./i18n/messages/de";
import { currentLocale, t } from "./i18n/runtime";

/** Every static status the frame producers write that eventText does not already cover. The keys are left out of the reverse catalogue lookup. */
export const VIEWER_STATUS_KEYS: Readonly<Record<string, MessageKey>> = {
  // getVisualFrame (app/match-visual-frame.ts)
  "Anpfiff": "viewer.status.kickOff",
  "Wiederanpfiff": "viewer.status.restart",
  "Seitenwechsel": "viewer.status.changeOfEnds",
  "Pausiert": "viewer.status.paused",
  "Verletzungspause": "viewer.status.injuryBreak",
  "Torjubel": "viewer.status.celebration",
  "TOOOR!": "viewer.status.goalShout",
  "Gehalten!": "viewer.status.savedShout",
  "Parade!": "viewer.status.saveShout",
  "Geblockt!": "viewer.status.blockedShout",
  "Vorbei!": "viewer.status.wideShout",
  "Angriff · Zuspiel": "viewer.status.attackPass",
  "Schneller Konter": "viewer.status.fastCounter",
  "Passkombination": "viewer.status.passingMove",
  "Ballzirkulation": "viewer.status.circulation",
  "Spielunterbruch": "viewer.status.stoppage",
  "Elfmeterschiessen": "viewer.status.shootout",
  // playLabel and its set pieces (app/interactive-frame-data.ts)
  "Anstoss": "viewer.status.kickOffRestart",
  "Abstoss": "viewer.status.goalKick",
  "Eckball": "viewer.status.cornerKick",
  "Parade": "viewer.status.save",
  "Abschluss": "viewer.status.attempt",
  "Flanke": "viewer.status.cross",
  "Ballgewinn": "viewer.status.ballWon",
  "Zweikampf": "viewer.status.duel",
  "Foulspiel": "viewer.status.foul",
  "Ballsicherung": "viewer.status.shielding",
  "Dribbling": "viewer.status.dribbling",
  "Steilpass": "viewer.status.throughBall",
  "Langer Ball": "viewer.status.longBall",
  "Vertikalpass": "viewer.status.forwardPass",
  "Passspiel": "viewer.status.passing",
};

/** The pitch header text for a frame status; see the note at the top of the file. */
export function viewerStatusText(status: string): string {
  if (currentLocale() === SOURCE_LOCALE) return status;
  const key = Object.prototype.hasOwnProperty.call(VIEWER_STATUS_KEYS, status) ? VIEWER_STATUS_KEYS[status] : undefined;
  return key ? t(key) : eventText(status);
}
