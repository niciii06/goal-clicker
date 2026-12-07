// Position labels for display only (docs/i18n-plan.md): German keeps the canonical codes (TW, IV, ZOM, ...), English
// shows the usual English codes (GK, CB, CAM, ...). The canonical codes stay everywhere else: saves, line-ups,
// formations, filter values, card data and every comparison. Only text a player reads or hears goes through here.
import type { StarPosition } from "./fc26-player-pool";
import type { MessageKey } from "./i18n/messages/de";
import { t } from "./i18n/runtime";

/** One catalogue entry per canonical position, in the canonical order of STAR_POSITIONS. */
const POSITION_LABEL_KEYS: Record<StarPosition, MessageKey> = {
  TW: "pos.TW", LV: "pos.LV", LAV: "pos.LAV", IV: "pos.IV", RV: "pos.RV", RAV: "pos.RAV", ZDM: "pos.ZDM", ZM: "pos.ZM",
  ZOM: "pos.ZOM", LM: "pos.LM", RM: "pos.RM", LF: "pos.LF", RF: "pos.RF", MS: "pos.MS", ST: "pos.ST",
};

/** The label of one position in the current language; anything that is not a known code is shown as it is. */
export function formatPosition<T extends string | null | undefined>(position: T): T | string {
  const key = typeof position === "string" && Object.prototype.hasOwnProperty.call(POSITION_LABEL_KEYS, position) ? POSITION_LABEL_KEYS[position as StarPosition] : null;
  return key ? t(key) : position;
}

/** Several positions joined for display, e.g. "CAM / ST" in English and "ZOM / ST" in German. */
export function formatPositions(positions: readonly string[], separator = " / ") {
  return positions.map((position) => formatPosition(position)).join(separator);
}

/**
 * Extra text a search may match: the labels shown in the current language, appended after the existing search text.
 * Empty when every label equals its canonical code (German), so the search stays exactly as before. The line break
 * keeps the old text untouched: a search typed in one field never contains it, so partial matches across the name,
 * the codes, the rating or the country work exactly as before and the labels only add hits.
 */
export function positionLabelSearchText(positions: readonly string[]) {
  const shown = positions.map((position) => formatPosition(position));
  return shown.some((label, index) => label !== positions[index]) ? `\n${shown.join(" ")}` : "";
}
