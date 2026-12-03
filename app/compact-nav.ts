// Phone tab bar (Notion: Mobile Navigation, fünf Hauptbereiche): below the existing 780 px breakpoint the bottom bar
// shows five sections. Saison lives under Spiele and Karriere under Club, one more tap away as a link in a labelled
// sub navigation (game-app.tsx, `compactSubnav`); their addresses (/saison, /karriere) stay, and the parent shows as the
// current section there. Wide screens keep all seven.
import { useSyncExternalStore } from "react";

/** The same width as the phone tab bar in app/styles/base.css (`@media (max-width: 780px)`). */
export const COMPACT_NAV_QUERY = "(max-width: 780px)";

/** Sections that the phone tab bar shows inside another section. */
export const COMPACT_NAV_PARENT = { season: "cup", career: "club" } as const;
type CompactChild = keyof typeof COMPACT_NAV_PARENT;

export function isCompactNavChild(section: string): section is CompactChild {
  return Object.prototype.hasOwnProperty.call(COMPACT_NAV_PARENT, section);
}

/** The section of the phone tab bar that is current for a main section (Saison belongs to Spiele, Karriere to Club). */
export function compactSectionOf(section: string): string {
  return isCompactNavChild(section) ? COMPACT_NAV_PARENT[section] : section;
}

/** The sections a phone tab bar entry stands for: Spiele also for Saison, Club also for Karriere. */
export function compactChildrenOf(section: string): CompactChild[] {
  return (Object.keys(COMPACT_NAV_PARENT) as CompactChild[]).filter((child) => COMPACT_NAV_PARENT[child] === section);
}

function subscribe(onChange: () => void) {
  let query: MediaQueryList;
  try { query = window.matchMedia(COMPACT_NAV_QUERY); } catch { return () => undefined; }
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function snapshot() {
  try { return window.matchMedia(COMPACT_NAV_QUERY).matches; } catch { return false; }
}

/**
 * Whether the phone tab bar is shown. Only aria-current and tooltips depend on it: what is visible switches in CSS
 * at the same width, so the server HTML and the first frame already look right and nothing flickers.
 */
export function useCompactNav() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
