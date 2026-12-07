// Album texts for display only (docs/i18n-plan.md): page counter, collection summary and country names in the current
// language. German reads exactly as before. Sorting, search, filter values (country codes), group ids and saves never
// pass through here: the album still sorts nations by their German names and matches the country code.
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
