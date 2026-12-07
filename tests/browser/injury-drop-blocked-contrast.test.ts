// Injury editor, blocked drop targets (Notion 42faff63-6658-8146-9242-fb5bdc6629d8, WCAG 1.4.3 and 1.4.1, Apple HIG Accessibility on contrast and not relying on colour alone).
// In the paused live match with an injured player the pitch spots that cannot take the injured player's place get `.squad-drop-blocked`. They stay enabled and focusable (a tap or Enter still
// picks them), so they must stay readable: text at least 4.5 to 1 against what is really painted behind it (measured on a screenshot, the pitch is a gradient), the whole card not dimmed,
// the blocked state also told by a dashed border and a not-allowed cursor (not by colour alone), the keyboard ring visible. Measured colours in Chromium only; no claim about native Safari or VoiceOver.
//   node --import tsx --test --test-concurrency=1 tests/browser/injury-drop-blocked-contrast.test.ts   (needs a build in .next)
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
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.DROP_BLOCKED_PORT ?? 8872), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3', VIEW_KEY = 'goal-clicker-interactive-view';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

/** The warm-up of the fixture runs with a constant random value, so no extra injury, card or other chance event can come from Math.random (a free random run once injured a second player). */
const FIXED_RANDOM = () => 0.6;
/** Name of the one intended injured player, set by injuryPause(). */
let INJURED_NAME = '';

/** A paused second-half season match with the injured player in place 6 (a central midfielder), the state the game leaves when an own player is injured. */
function injuryPause(): GameFeatures {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the synthetic save is built field by field
  const f: any = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const start = Date.now() - 30000;
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  let now = start;
  for (let i = 0; i < 60 && f.cup.active && f.cup.simulation.time < 600; i++) { if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt); now = Math.max(now, f.cup.lastTickAt) + 3000; f.cup = advanceCupMatch(f.cup, 85, now, FIXED_RANDOM, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup; }
  if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
  f.cup.matchPaused = true; f.cup.simulation.status = 'editing'; f.cup.simulation.buffer = []; f.cup.simulation.pauseRequested = false;
  const id = f.starXI.lineupIds[5]!, player = STAR_XI_PLAYERS.find((p) => p.id === id)!;
  const injury = { id: 'drop-blocked-injury', playerId: id, player: player.name, team: 'home', reason: 'Zerrung', matches: 1, minute: Math.max(1, Math.ceil(f.cup.simulation.time / 60)), createdAt: f.cup.lastTickAt, homeScore: f.cup.homeScore, awayScore: f.cup.awayScore };
  // Exactly one injury: whatever the warm-up left is removed first, the explicit event is the only one.
  f.cup.injuredPlayerIds = {}; f.cup.injuryEvents = [injury]; f.cup.lastInjury = injury; INJURED_NAME = player.name;
  assert.equal(f.cup.injuryEvents.length, 1, 'the fixture has exactly one injury event');
  return f;
}

async function open(width: number, height: number, scheme: 'light' | 'dark') {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'de-CH', hasTouch: true, isMobile: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  // Seed before the first navigation, once per context (same bootstrap as the scroll region test).
  const seed = [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(injuryPause()), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, VIEW_KEY, 'pitch'];
  await page.addInitScript(([k, v, seen, id, tut, vk, vv]) => { if (sessionStorage.getItem('__seeded')) return; sessionStorage.setItem('__seeded', '1'); localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(vk, vv); },
    seed as [string, string, string, string, string, string, string]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' });
  await page.getByRole('region', { name: 'Verletzung: Wechsel' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  // The loaded save still has exactly the one intended injury, and the editor names that player.
  const stored = await page.evaluate((k) => { const c = JSON.parse(localStorage.getItem(k) ?? '{}').features?.cup ?? {}; return { events: (c.injuryEvents ?? []).map((e: { playerId: string }) => e.playerId), ids: Object.keys(c.injuredPlayerIds ?? {}) }; }, SAVE_KEY);
  assert.deepEqual(stored.events, [stored.events[0]], 'one injury event in the loaded save'); assert.equal(stored.events.length, 1); assert.deepEqual(stored.ids, [], 'no other injured player');
  assert.ok((await page.getByRole('region', { name: 'Verletzung: Wechsel' }).textContent() ?? '').includes(INJURED_NAME), `the editor names the intended player (${INJURED_NAME})`);
  return { page, context };
}

/** Text contrast of one element's text against the pixels really painted behind it: the most frequent colour inside its box on a screenshot is the background; the text colour is composited with the element's own opacity. */
async function textContrasts(page: Page, selector: string) {
  const items = await page.evaluate((sel) => {
    const out: { text: string; color: string; op: number; x: number; y: number; w: number; h: number; size: string }[] = [];
    for (const el of document.querySelectorAll(sel)) {
      for (const t of el.querySelectorAll('*')) {
        if (![...t.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent || ''))) continue;
        const r = t.getBoundingClientRect(); if (r.width < 2 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
        let op = 1; for (let n: Element | null = t; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
        out.push({ text: (t.textContent || '').trim().slice(0, 16), color: getComputedStyle(t).color, op, x: r.left, y: r.top, w: r.width, h: r.height, size: getComputedStyle(t).fontSize });
      }
    }
    return out;
  }, selector);
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(async ([b64, list]) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0);
    const k = img.width / innerWidth, probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const lum = (r: number, gg: number, b: number) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(gg) + .0722 * f(b); };
    return (list as typeof items).map((it) => {
      const d = g.getImageData(Math.floor(it.x * k), Math.floor(it.y * k), Math.max(1, Math.floor(it.w * k)), Math.max(1, Math.floor(it.h * k))).data; const hist = new Map<string, number>();
      for (let i = 0; i < d.length; i += 4) { const key = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`; hist.set(key, (hist.get(key) || 0) + 1); }
      const bg = [...hist.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map((v) => (+v << 3) + 4);
      probe.clearRect(0, 0, 1, 1); probe.fillStyle = it.color; probe.fillRect(0, 0, 1, 1); const f = probe.getImageData(0, 0, 1, 1).data; const a = (f[3] / 255) * it.op;
      const fg = [0, 1, 2].map((j) => f[j] * a + bg[j] * (1 - a)), L1 = lum(fg[0], fg[1], fg[2]), L2 = lum(bg[0], bg[1], bg[2]);
      return { text: it.text, size: it.size, ratio: +((Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05)).toFixed(2) };
    });
  }, [shot, items] as const);
}

for (const [label, w, h] of [['320', 320, 640], ['390', 390, 844]] as const) for (const scheme of ['light', 'dark'] as const) {
  test(`blocked drop targets stay readable and are marked beyond colour (${label} ${scheme})`, async () => {
    const { page, context } = await open(w, h, scheme);
    try {
      const blocked = page.locator('.starxi-pitch-slot.squad-drop-blocked');
      const count = await blocked.count();
      assert.ok(count >= 8, `the fixture has blocked pitch spots (${count})`);
      // Controls that are blocked for dropping stay operable: enabled, focusable, named.
      const states = await blocked.evaluateAll((all) => all.map((e) => { const b = e as HTMLButtonElement, cs = getComputedStyle(b); return { disabled: b.disabled, ariaDisabled: b.getAttribute('aria-disabled'), tab: b.tabIndex, label: b.getAttribute('aria-label') ?? '', opacity: cs.opacity, border: cs.borderTopStyle, cursor: cs.cursor, mark: getComputedStyle(b, '::after').content }; }));
      for (const s of states) {
        assert.equal(s.disabled, false, 'still enabled'); assert.equal(s.ariaDisabled, null, 'not made disabled'); assert.equal(s.tab, 0, 'still in the tab order');
        assert.match(s.label, /zum Wechseln ziehen/, `the accessible label is kept (${s.label})`);
        assert.equal(s.opacity, '1', 'the whole focusable card is not dimmed');
        assert.equal(s.border, 'dashed', 'the blocked state is also shown by a dashed border, not by colour alone');
        assert.equal(s.cursor, 'not-allowed', 'the pointer says not allowed');
        assert.notEqual(s.mark, 'none', 'a small blocked mark is drawn');
      }
      // Control: a compatible spot (the other central midfielders) has no blocked cue and keeps a solid border.
      const open = await page.locator('.starxi-pitch-slot:not(.squad-drop-blocked)').evaluateAll((all) => all.map((e) => getComputedStyle(e).borderTopStyle));
      assert.ok(open.length >= 2 && open.every((b) => b === 'solid'), `compatible spots keep their solid border (${open.join(',')})`);
      // Small text: every label inside every blocked spot reaches 4.5 to 1 on what is painted behind it. Each spot is centred first, so the sticky header and the tab bar never cover what is measured.
      const low: { spot: string; text: string; size: string; ratio: number }[] = []; let measured = 0;
      for (let i = 0; i < count; i++) {
        const spot = blocked.nth(i);
        await spot.evaluate((e) => { e.scrollIntoView({ block: 'center' }); e.setAttribute('data-measure', '1'); }); await page.waitForTimeout(250);
        const visible = await spot.evaluate((e) => { const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return Boolean(top && e.contains(top)); });
        assert.equal(visible, true, `spot ${i} is not covered while measured`);
        for (const r of await textContrasts(page, '[data-measure]')) { measured++; if (r.ratio < 4.5) low.push({ spot: await spot.getAttribute('aria-label') ?? `#${i}`, ...r }); }
        await spot.evaluate((e) => e.removeAttribute('data-measure'));
      }
      assert.ok(measured >= count * 3, `measured the labels of the blocked spots (${measured})`);
      if (process.env.DROP_BLOCKED_SHOTS) await page.screenshot({ path: `${process.env.DROP_BLOCKED_SHOTS}/blocked-${label}-${scheme}.png` });
      assert.deepEqual(low, [], `labels under 4.5:1: ${JSON.stringify(low.slice(0, 6))}`);
    } finally { await context.close(); }
  });
}

test('keyboard: a blocked spot shows the app focus ring, keeps its name, and Escape hands the focus back to Wechsel (390 light)', async () => {
  const { page, context } = await open(390, 844, 'light');
  try {
    // Open through Wechsel (as a keyboard user does) so that Escape has a button to return to.
    const trigger = page.getByRole('button', { name: 'Wechsel', exact: true }); await trigger.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
    let reached: { label: string; outline: string } | null = null;
    for (let i = 0; i < 30 && !reached; i++) {
      await page.keyboard.press('Tab'); await page.waitForTimeout(150);
      reached = await page.evaluate(() => { const e = document.activeElement as HTMLElement; if (!e?.classList.contains('squad-drop-blocked') || !e.classList.contains('starxi-pitch-slot')) return null; const cs = getComputedStyle(e); return { label: e.getAttribute('aria-label') ?? '', outline: `${cs.outlineStyle} ${cs.outlineWidth}` }; });
    }
    assert.ok(reached, 'Tab reaches a blocked pitch spot');
    assert.equal(reached!.outline, 'solid 3px', 'the visible app ring');
    assert.match(reached!.label, /zum Wechseln ziehen/);
    await page.keyboard.press('Escape'); await page.waitForTimeout(600); // the focus is inside the editor, where Escape is handled
    assert.equal(await page.locator('.gc-squad-substitutions').count(), 0, 'Escape closes the editor');
    assert.equal(await page.evaluate(() => (document.activeElement?.textContent ?? '').trim()), 'Wechsel', 'the focus is back on Wechsel');
  } finally { await context.close(); }
});
