"use client";

import { useEffect, useState } from "react";
import { t } from "./i18n/runtime";
import { useLocale } from "./i18n/use-locale";

/** After this long without an answer the quiet status line says that it takes longer than usual. */
export const START_SLOW_HINT_MS = 8000;

/**
 * The start screen: a bouncing ball while the session, the profile and the save are checked, or the game code loads. The
 * animation is CSS only, so it never waits for the network. The status line is a polite live region; when the start takes
 * longer than usual it says so (no ancestor is aria-busy: assistive technology may hold back the live region of a busy parent), and the account check itself ends in the retry view after its own time limit
 * (app/account-gate.tsx), so the ball never bounces without an answer for ever.
 */
export function StartBoot({ status }: { status: string }) {
  useLocale();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), START_SLOW_HINT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return <main className="account-screen account-boot">
    <div className="account-boot-stage">
      <div className="account-boot-ball-wrap" aria-hidden="true">
        <svg className="account-boot-ball" viewBox="0 0 64 64" width="84" height="84" focusable="false"><circle cx="32" cy="32" r="29" fill="#fff" stroke="#1d1d1f" strokeWidth="2.4" /><g fill="#1d1d1f" stroke="#1d1d1f" strokeWidth="2" strokeLinejoin="round"><polygon points="32 22.5 40.6 28.7 37.3 38.8 26.7 38.8 23.4 28.7" /><polygon points="32 3.4 25.5 8.3 28 15.8 36 15.8 38.5 8.3" /><polygon points="56.3 20.8 58.9 28.8 52.8 34.2 46.6 30.6 48.4 23" /><polygon points="7.7 20.8 15.6 23 17.4 30.6 11.2 34.2 5.1 28.8" /><polygon points="44.5 52.8 38.5 57.6 32 54.3 33.5 47.2 41 46.7" /><polygon points="19.5 52.8 23 46.7 30.5 47.2 32 54.3 25.5 57.6" /></g><g fill="none" stroke="#1d1d1f" strokeWidth="2"><path d="M32 22.5V15.8M40.6 28.7l7.8-5.7M37.3 38.8l3.7 7.9M26.7 38.8l-3.7 7.9M23.4 28.7l-7.8-5.7" /></g></svg>
        <span className="account-boot-shadow" />
      </div>
      <h1 className="account-boot-title">Goal Clicker</h1>
      {/* What the game is, readable before any script runs: the public description of the start page (SEO ticket). */}
      <p className="account-boot-pitch">{t("gate.pitch")}</p>
      <p className="account-boot-status" role="status">{slow ? t("gate.checkingSlow") : status}</p>
    </div>
  </main>;
}
