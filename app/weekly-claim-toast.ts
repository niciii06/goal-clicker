// Weekly goals, single player: the message after collecting a goal (audit of the claim toast, December 2026).
// React may call a state updater more than once (StrictMode) or in a render that never commits, so the updater that
// collects the goal stays pure. The click only notes which goal this player asked for; the message follows once that
// goal is collected in the committed state, exactly once. A goal that was already collected when the page loaded
// (hydration, reload, a cloud save) was never asked for here and shows nothing; so does a refused claim.
// A request lives only for the task of its tap: the claim is a discrete update, which React commits, effects included,
// before that task ends. One still open afterwards was refused or never committed, so a later state that holds the goal
// as collected (a loaded or replaced save) cannot pick it up.
import { useEffect, useRef } from "react";
import type { GameFeatures } from "./feature-data";
import { getWeeklyGoalViews } from "./weekly-goals";
import type { WeeklyGoalView } from "./weekly-goals";

export function useWeeklyClaimToast(features: GameFeatures, minigameWins: number, announce: (goal: WeeklyGoalView) => void) {
  const requested = useRef(new Set<string>());
  const committed = useRef<readonly string[]>([]);
  const latest = useRef({ features, minigameWins, announce });
  useEffect(() => { latest.current = { features, minigameWins, announce }; });
  const claimedKey = (features.weekly?.claimed ?? []).join("\n");
  useEffect(() => {
    const { features: current, minigameWins: wins, announce: show } = latest.current;
    const now = current.weekly?.claimed ?? [];
    committed.current = now;
    for (const id of [...requested.current]) {
      if (!now.includes(id)) continue;
      requested.current.delete(id);
      const goal = getWeeklyGoalViews(current, wins).find((view) => view.id === id);
      if (goal) show(goal);
    }
  }, [claimedKey]);
  /** In the tap, before dispatching the claim: remembers the goal for this tap, unless it is already collected. */
  return (goalId: string) => {
    if (committed.current.includes(goalId)) return;
    requested.current.add(goalId);
    window.setTimeout(() => requested.current.delete(goalId), 0);
  };
}
