"use client";

export const dynamic = "force-dynamic";

// The page shell (audit P13): the game with its logic and all card data (app/game-app.tsx, about 2 MB of
// JavaScript) is its own chunk. The browser starts loading it at once, while the account check runs, and the
// login screen does not wait for it. Server rendering still renders the game for a page without login.
import { lazy, Suspense } from "react";
import { AccountGate } from "./account-gate";
import { GameErrorBoundary } from "./game/error-boundary";
import { useLocale } from "./i18n/use-locale";
import { t } from "./i18n/runtime";
import { TAB_PATHS, type RoutedTab } from "./tab-routes";

const loadGame = () => import("./game-app").then((module) => ({ default: module.App }));
const GameApp = lazy(loadGame);
if (typeof window !== "undefined") void loadGame();

const SHELL_TABS: { tab: RoutedTab; key: "nav.home" | "nav.games" | "nav.season" | "nav.squad" | "nav.career" | "nav.packsShort" | "nav.clubShort" }[] = [
  { tab: "home", key: "nav.home" }, { tab: "cup", key: "nav.games" }, { tab: "season", key: "nav.season" }, { tab: "squad", key: "nav.squad" },
  { tab: "career", key: "nav.career" }, { tab: "packs", key: "nav.packsShort" }, { tab: "club", key: "nav.clubShort" },
];
/** The main tab an address belongs to (the album is part of Packs, the club sub pages of Club). */
function mainTabOf(tab: RoutedTab): RoutedTab { return tab === "album" ? "packs" : ["fabrizio", "missions", "leaderboard", "history"].includes(tab) ? "club" : tab; }

/**
 * Shown only while the game chunk is still loading: the brand of the account screen and, for a tab address, the static
 * route shell (heading and main navigation of the requested tab). It holds nothing from the save or the account, so the
 * server and the first browser render are identical; the game replaces all of it once it is ready.
 */
function GameLoading({ tab }: { tab: RoutedTab }) {
  useLocale();
  const main = mainTabOf(tab);
  const current = SHELL_TABS.find((entry) => entry.tab === main) ?? SHELL_TABS[0];
  return <main className="account-screen" aria-busy="true" data-route-shell={tab}>
    <section className="account-card">
      <div className="account-brand"><span className="account-brand-ball" aria-hidden="true">⚽</span><div><p className="eyebrow">FOOTBALL IDLE CLUB</p><strong>Goal Clicker</strong></div></div>
      {tab !== "home" && <>
        <h1 className="route-shell-title">{t(current.key)}</h1>
        <nav className="route-shell-nav" aria-label={t("nav.main")}>
          {SHELL_TABS.map((entry) => <a key={entry.tab} href={TAB_PATHS[entry.tab]} aria-current={entry.tab === main ? "page" : undefined}>{t(entry.key)}</a>)}
        </nav>
      </>}
    </section>
  </main>;
}

export default function GamePage({ initialTab = "home" }: { initialTab?: RoutedTab }) { return <GameErrorBoundary><AccountGate><Suspense fallback={<GameLoading tab={initialTab} />}><GameApp /></Suspense></AccountGate></GameErrorBoundary>; }
