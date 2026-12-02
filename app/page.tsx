"use client";

export const dynamic = "force-dynamic";

// The page shell (audit P13): the game with its logic and all card data (app/game-app.tsx, about 2 MB of
// JavaScript) is its own chunk. The browser starts loading it at once, while the account check runs, and the
// login screen does not wait for it. Server rendering still renders the game for a page without login.
import { lazy, Suspense } from "react";
import { AccountGate } from "./account-gate";
import { GameErrorBoundary } from "./game/error-boundary";
import { t } from "./i18n/runtime";
import { StartBoot } from "./start-boot";

const loadGame = () => import("./game-app").then((module) => ({ default: module.App }));
const GameApp = lazy(loadGame);
if (typeof window !== "undefined") void loadGame();

/** Shown only while the game chunk is still loading: the same bouncing ball as the account check, so the start never changes its look. */
function GameLoading() {
  return <StartBoot status={t("gate.loadingGame")} />;
}

export default function Home() { return <GameErrorBoundary><AccountGate><Suspense fallback={<GameLoading />}><GameApp /></Suspense></AccountGate></GameErrorBoundary>; }
