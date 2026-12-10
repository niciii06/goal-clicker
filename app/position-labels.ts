// Position labels for display only (docs/i18n-plan.md): German keeps the canonical codes (TW, IV, ZOM, ...), English
// shows the usual English codes (GK, CB, CAM, ...). The canonical codes stay everywhere else: saves, line-ups,
// formations, filter values, card data and every comparison. Only text a player reads or hears goes through here.
import type { StarPosition } from "./fc26-player-pool";
import { de, type MessageKey } from "./i18n/messages/de";
import { localizeText, t } from "./i18n/runtime";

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

const CANONICAL_POSITIONS = new Set<string>(Object.keys(POSITION_LABEL_KEYS));

/**
 * Positions as a history entry saved them (canonical codes joined by " / ", or the German texts for bench only and all
 * positions) in the current language. Anything else returns null and stays as it was saved, for example older entries
 * that were written with English codes: they are never guessed back or rewritten.
 */
export function historyPositionsLabel(text: string): string | null {
  if (text === "Alle Positionen") return t("board.allPositions");
  const bench = /^(?:(.+) )?Nur Bank$/.exec(text);
  if (bench) return bench[1] ? t("board.benchOnly", { symbol: bench[1] }) : t("ui.benchOnly");
  const parts = text.split(" / ");
  return parts.every((part) => CANONICAL_POSITIONS.has(part)) ? formatPositions(parts) : null;
}

/** A duplicate from an earned pack (openEarnedPack): only a bare "+" and digits, nothing before or after. */
const EARNED_FRAGMENTS = /^\+(\d+) Fragmente$/;

const POSITIONS_RATING = /^(Willkommen im Club! )?(.+) · Rating (\d+)$/;

/**
 * The detail line of a history entry for display. "{positions} · Rating {rating}", also with the greeting of the welcome
 * pack in front, shows its positions in the current language, and the bare "+{digits} Fragmente" of a duplicate from an
 * earned pack its word (the number exactly as saved); every other detail goes through localizeText as before.
 * The saved entry itself is never changed.
 */
export function localizeHistoryDetail(detail: string | null | undefined): string {
  const fragments = detail ? EARNED_FRAGMENTS.exec(detail) : null;
  if (fragments) return t("packs.historyFragments", { fragments: fragments[1] });
  const match = detail ? POSITIONS_RATING.exec(detail) : null;
  const positions = match ? historyPositionsLabel(match[2]) : null;
  if (!match || positions === null) return localizeText(detail);
  return t(match[1] ? "history.welcomePackDetail" : "history.positionsRating", { positions, rating: match[3] });
}

/** The labels of the earned packs (tournament reward tiers and the special card pack), exactly as openEarnedPack writes them. */
const EARNED_PACK_KEYS = ["data.pack.reward1", "data.pack.reward2", "data.pack.reward3", "data.pack.reward4", "data.pack.reward5", "data.pack.reward6", "data.pack.special"] as const;
const EARNED_PACK_TITLES = EARNED_PACK_KEYS.map((key) => ({ key, prefix: `${de[key]}: ` }));

/** The fixed headlines the transfer code writes after "Fabrizio Romario · " (app/feature-data.ts); HERE WE GOAL stays. */
const FABRIZIO_HEADLINE_KEYS = ["fabrizio.historyHeadline.loanConfirmed", "fabrizio.historyHeadline.return", "fabrizio.historyHeadline.offerOnTable", "fabrizio.historyHeadline.contractEnd", "fabrizio.historyHeadline.offerDeclined", "fabrizio.historyHeadline.offerExpired", "fabrizio.historyHeadline.dealCollapsed"] as const;
const FABRIZIO_PREFIX = de["history.fabrizio"].replace("{headline}", "");
const FABRIZIO_HEADLINES = new Map<string, MessageKey>(FABRIZIO_HEADLINE_KEYS.map((key) => [de[key], key]));

/**
 * The title of a history entry for display. A whole title "Fabrizio Romario · {known headline}" shows the headline in
 * the current language; any other Fabrizio title stays as saved. "{earned pack label}: {player name}" shows the label
 * in the current language and the name exactly as saved, even when a name happens to equal a catalogue text; every other title goes through
 * localizeText as before. The saved entry itself is never changed.
 */
export function localizeHistoryTitle(title: string | null | undefined): string {
  const fabrizio = title?.startsWith(FABRIZIO_PREFIX) ? FABRIZIO_HEADLINES.get(title.slice(FABRIZIO_PREFIX.length)) : undefined;
  if (fabrizio) return t("history.fabrizio", { headline: t(fabrizio) });
  const earned = title ? EARNED_PACK_TITLES.find(({ prefix }) => title.startsWith(prefix) && title.length > prefix.length) : undefined;
  return earned && title ? `${t(earned.key)}: ${title.slice(earned.prefix.length)}` : localizeText(title);
}
