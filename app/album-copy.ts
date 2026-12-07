// Album texts for display only (docs/i18n-plan.md): page counter, collection summary and country names in the current
// language. German reads exactly as before. Sorting, search, filter values (country codes), group ids and saves never
// pass through here: the album still sorts nations by their German names and matches the country code.
import type { AlbumGroup, NationScopePart } from "./career-data";
import { currentIntlTag, t } from "./i18n/runtime";

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** The name of a country (ISO code) in the current language; the code itself when the browser has no name for it. */
export function nationDisplayName(code: string) {
  const tag = currentIntlTag();
  if (!displayNames.has(tag)) {
    try { displayNames.set(tag, new Intl.DisplayNames([tag], { type: "region" })); } catch { displayNames.set(tag, null); }
  }
  try { return displayNames.get(tag)?.of(code) || code; } catch { return code; }
}

/** A number as the current language writes it (German 8'182, English 8,182). */
export function formatAlbumNumber(value: number) {
  return value.toLocaleString(currentIntlTag());
}

/** Income duration of the collection rewards; same rounding as formatIncomeDuration, German identical to it. */
export function formatAlbumDuration(seconds: number) {
  if (seconds < 90) return t("career.durationSeconds", { count: Math.max(1, Math.round(seconds)) });
  return t("career.durationMinutes", { count: Math.round(seconds / 30) / 2 });
}

const GROUP_TITLE_KEYS = { base: "career.albumGroupBase", scrap: "career.albumGroupScrap", icons: "career.albumGroupIcons", legendary: "career.albumGroupLegendary" } as const;

/**
 * Title of a collection reward card in the current language. Display only: the group id and its German `label`
 * (written into the history when a reward is claimed) stay as they are. Nation groups use nationDisplayName.
 */
export function albumGroupTitle(group: Pick<AlbumGroup, "id" | "label" | "total">) {
  const key = Object.hasOwn(GROUP_TITLE_KEYS, group.id) ? GROUP_TITLE_KEYS[group.id as keyof typeof GROUP_TITLE_KEYS] : null;
  if (key) return t(key);
  if (group.id.startsWith("collect-")) return t("career.albumGroupCollect", { count: String(group.total) });
  return group.label;
}

/** What a nation group holds ("Frauen und Icons", "nur Icons"), in the current language; empty when men are in it. */
export function albumNationScope(parts: readonly NationScopePart[]) {
  const words = parts.map((part) => t(part === "women" ? "career.albumScopeWomen" : part === "icons" ? "career.albumScopeIcons" : "career.albumScopeSpecial"));
  if (!words.length) return "";
  if (words.length === 1) return t("career.albumScopeOnly", { part: words[0] });
  return t("career.albumScopeAnd", { list: words.slice(0, -1).join(", "), last: words[words.length - 1] });
}

/** Progress line of a collection card: cards, fragments and the income duration of its reward. */
export function albumGroupMeta(group: Pick<AlbumGroup, "collected" | "total" | "reward" | "rewardSeconds">) {
  return t("career.albumGroupMeta", { collected: String(group.collected), total: String(group.total), reward: formatAlbumNumber(group.reward), duration: formatAlbumDuration(group.rewardSeconds) });
}
