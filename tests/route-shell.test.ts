// The route shell (heading and navigation of the requested tab while the game loads) reads the tab from a request
// header that only the proxy sets; nothing from a save, a seed or an account may reach the server render.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TAB_HEADER, TAB_PATHS, tabForPath, tabFromHeader, type RoutedTab } from "../app/tab-routes.ts";

test("every tab name round trips through the header and anything else is Home", () => {
  for (const tab of Object.keys(TAB_PATHS) as RoutedTab[]) assert.equal(tabFromHeader(tab), tab);
  for (const value of [null, undefined, "", "cup ", "CUP", "kader", "../club", "<script>"]) assert.equal(tabFromHeader(value), "home", String(value));
  assert.equal(tabFromHeader(tabForPath("/club/rangliste")), "leaderboard");
});

test("the proxy overwrites the header on every normal request and the page passes only the tab on", () => {
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /headers\.set\(TAB_HEADER, tabForPath\(request\.nextUrl\.pathname\)\)/);
  assert.equal(TAB_HEADER, "x-goal-clicker-tab");
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<GamePage initialTab=\{tabFromHeader\(/);
  assert.doesNotMatch(page, /cookies\(|Math\.random|Date\.now|localStorage/);
  // The shell component takes the tab and nothing else.
  const shell = readFileSync(new URL("../app/game-page.tsx", import.meta.url), "utf8");
  assert.match(shell, /function GameLoading\(\{ tab \}: \{ tab: RoutedTab \}\)/);
});
