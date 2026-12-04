// Keyboard focus of the live match editor (Notion: Tastaturfokus im Auswechsel Editor und in Kontoeinstellungen), run after npm run build:
//   node --import tsx --test --test-concurrency=1 tests/browser/keyboard-focus.test.ts
// The substitution editor is a non modal region: opening it by keyboard or by click moves the focus onto an action inside it, Escape
// and the close button hand the focus back to the button that opened it, and nothing else on the page takes the focus meanwhile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { advanceCupMatch, beginSeasonCupMatch, getStarXISelection, initialGameFeatures, normalizeGameFeatures, resumeCupMatch, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { emptyPlayerStats, prepareCareerMatch } from '../../app/career-data.ts';
import { WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.FOCUS_PORT ?? 8852), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown> & { features: GameFeatures };
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ } } });

/** A match in its second half: running, or paused for a substitution (nothing moves while the page is measured). */
function match(paused: boolean, until = 1500, agoMs = 120000) {
  const f = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((player) => player.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433' as GameFeatures['starXI']['formationId'], ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const start = Date.now() - agoMs;
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds);
  prepareCareerMatch(f);
  let now = start;
  for (let i = 0; i < 60 && f.cup.active && f.cup.simulation!.time < until; i++) {
    if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
    now = Math.max(now, f.cup.lastTickAt) + 3000;
    f.cup = advanceCupMatch(f.cup, 85, now, Math.random, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup;
  }
  if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
  if (paused) { f.cup.matchPaused = true; f.cup.simulation!.status = 'editing'; f.cup.simulation!.buffer = []; f.cup.simulation!.pauseRequested = false; }
  return f;
}
async function open(width: number, height: number, features: GameFeatures, view: 'pitch' | 'ticker' = 'pitch') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(([key, value, seenKey, seen, viewKey, viewValue]) => { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seen); localStorage.setItem(viewKey, viewValue); }, [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, features: normalizeGameFeatures(features), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, 'goal-clicker-interactive-view', view]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
  return { context, page };
}
const focusInfo = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return { name: el ? (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) : '', tag: el?.tagName.toLowerCase() ?? '', inEditor: Boolean(el?.closest('.gc-squad-substitutions')) }; });

for (const [label, width, height, touch] of [['desktop 1280', 1280, 900, false], ['phone 390', 390, 844, true]] as const) {
  test(`substitution editor: focus moves in on open, Escape and Schliessen give it back to Wechsel (${label})`, async () => {
    const { context, page } = await open(width, height, match(false, 600, 30000));
    const trigger = page.getByRole('button', { name: 'Wechsel' }).first();
    await trigger.waitFor();
    for (const way of ['Escape', 'Schliessen'] as const) {
      // Open with the keyboard (desktop) or a tap (phone); both must put the focus into the editor.
      if (touch) await trigger.tap(); else { await trigger.focus(); await page.keyboard.press('Enter'); }
      await page.getByRole('region', { name: /Wechsel|Auswechs|Aufstellung/ }).first().waitFor();
      await page.waitForTimeout(400);
      const inside = await focusInfo(page);
      assert.equal(inside.inEditor, true, `${label}/${way}: the focus is inside the editor after opening (${JSON.stringify(inside)})`);
      if (way === 'Escape') await page.keyboard.press('Escape');
      else { await page.getByRole('button', { name: 'Schliessen' }).click(); }
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.gc-squad-substitutions').count(), 0, `${label}/${way}: the editor is closed`);
      if (way === 'Escape') { const back = await focusInfo(page); assert.equal(back.name, 'Wechsel', `${label}: Escape gives the focus back to the button that opened the editor (${JSON.stringify(back)})`); }
      else { const back = await focusInfo(page); assert.ok(back.tag === 'button' && back.name === 'Wechsel', `${label}: the close button hands the focus back (${JSON.stringify(back)})`); }
    }
    await context.close();
  });
}

/** The match paused by an own player's injury: the state app/feature-data.ts leaves (matchPaused, status editing, lastInjury). */
function injuryPause() {
  const f = match(true, 600, 30000), id = f.starXI.lineupIds[5]!, player = STAR_XI_PLAYERS.find((p) => p.id === id)!;
  const injury = { id: 'focus-test-injury', playerId: id, player: player.name, team: 'home', reason: 'Zerrung', matches: 1, minute: Math.max(1, Math.ceil(f.cup.simulation!.time / 60)), createdAt: f.cup.lastTickAt, homeScore: f.cup.homeScore, awayScore: f.cup.awayScore };
  f.cup.lastInjury = injury as GameFeatures['cup']['lastInjury']; f.cup.injuryEvents = [...(f.cup.injuryEvents ?? []), injury as NonNullable<GameFeatures['cup']['lastInjury']>];
  return f;
}
const firstEditorAction = (page: Page) => page.evaluate(() => { const first = document.querySelector('.gc-squad-substitutions button'); return Boolean(first) && document.activeElement === first; });

// An injury opens the editor by itself. Using "Wechsel" while it is open (Tab and Enter, or a tap) must bring the focus back
// to the editor's first action, and Escape or Schliessen must then hand it to "Wechsel" (CI run 47243012267).
for (const [label, width, height, touch] of [['desktop 1280', 1280, 900, false], ['phone 390', 390, 844, true]] as const) {
  for (const way of ['Escape', 'Schliessen'] as const) {
    test(`injury editor already open: Wechsel focuses its first action, ${way} gives the focus back to Wechsel (${label})`, async () => {
      const { context, page } = await open(width, height, injuryPause());
      const editor = page.getByRole('region', { name: 'Verletzung: Wechsel' });
      await editor.waitFor();
      const trigger = page.getByRole('button', { name: 'Wechsel', exact: true });
      if (touch) await trigger.tap();
      else {
        // Reach "Wechsel" with the keyboard in the natural order (it comes before the editor), then press Enter.
        for (let i = 0; i < 12 && (await focusInfo(page)).name !== 'Wechsel'; i++) await page.keyboard.press('Shift+Tab');
        const reached = await focusInfo(page);
        assert.ok(reached.name === 'Wechsel' && reached.tag === 'button' && !reached.inEditor, `${label}/${way}: Shift+Tab reaches Wechsel (${JSON.stringify(reached)})`);
        await page.keyboard.press('Enter');
      }
      await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gc-squad-substitutions')), undefined, { timeout: 3000 }).catch(() => undefined);
      const inside = await focusInfo(page);
      assert.equal(inside.inEditor, true, `${label}/${way}: Wechsel puts the focus into the open editor (${JSON.stringify(inside)})`);
      assert.equal(await firstEditorAction(page), true, `${label}/${way}: the focus is on the editor's first action (${JSON.stringify(inside)})`);
      assert.equal(await page.locator('.gc-squad-substitutions').count(), 1, `${label}/${way}: still the one editor`);
      assert.equal(await editor.count(), 1, `${label}/${way}: still the injury editor`);
      if (way === 'Escape') await page.keyboard.press('Escape');
      else if (touch) await page.getByRole('button', { name: 'Schliessen' }).tap();
      else { await page.getByRole('button', { name: 'Schliessen' }).focus(); await page.keyboard.press('Enter'); }
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.gc-squad-substitutions').count(), 0, `${label}/${way}: the editor is closed`);
      const back = await focusInfo(page);
      assert.ok(back.tag === 'button' && back.name === 'Wechsel' && !back.inEditor, `${label}/${way}: the focus is back on Wechsel (${JSON.stringify(back)})`);
      await context.close();
    });
  }
}
