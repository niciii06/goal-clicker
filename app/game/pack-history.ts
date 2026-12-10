// The history entry of a bought Star XI pack (Notion P1 413aff63, follow up to #74). Entries are saved in the German
// source text with the canonical position codes, whatever language is chosen, so a save reads the same after a reload
// or a language switch. The history list translates them for display (localizeHistoryDetail, localizeText).
import { getStarXIPositions, type MatchHistoryEntry, type StarPackOpening } from "../feature-data";
import { formatNumber } from "./format";

/** The positions as saved: canonical codes, or the German texts for bench only cards and for Nicu (all positions). */
export function starXIPositionsSourceText(player: Parameters<typeof getStarXIPositions>[0]) {
  return player.benchOnly ? `${player.symbol} Nur Bank` : player.id === "star-goat-nicu" ? "Alle Positionen" : getStarXIPositions(player).join(" / ");
}

/** Title, detail and tone of the entry for one opened pack; addHistory adds id and timestamp. */
export function starPackHistoryEntry(opening: Pick<StarPackOpening, "player" | "duplicate" | "fragmentCompensation">): Omit<MatchHistoryEntry, "id" | "timestamp"> {
  return opening.duplicate
    ? { title: `Doppelter Star: ${opening.player.name}`, detail: `+${formatNumber(opening.fragmentCompensation)} Fragmente · nur für Custom-Karten.`, tone: "neutral" }
    : { title: `${opening.player.name} in die Star XI gezogen`, detail: `${starXIPositionsSourceText(opening.player)} · Rating ${opening.player.rating}`, tone: "positive" };
}
