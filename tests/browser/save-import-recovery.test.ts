// Browser proof for "Spielstand aus Datei laden" (Chromium; the same file runs in Linux WebKit when the harness swaps the browser): the game on screen stays
// recoverable without any file download, cancel and invalid files change nothing, a full storage aborts cleanly, an import reloads exactly once, a second tab
// cannot bring the old game back, a failed restore keeps the copy of the previous game. Guest contexts with synthetic saves only (an older Prestige 1 game and a Prestige 2 file). Run by hand after npm run build:
//   node --import tsx --test --test-concurrency=1 tests/browser/save-import-recovery.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { normalizeGameFeatures } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { buildSaveFile } from '../../app/game/save-export.ts';
import { ALBUM_MILESTONES_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, LAYOUT_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.SAVE_IMPORT_PORT ?? 8941), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
type Save = Record<string, unknown> & { features: GameFeatures; clicks: number; totalGoals: number };
let server: ChildProcess | undefined, browser: Browser, base: Save;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  base = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

/** Synthetic Prestige saves: an older Prestige 1 game (no runHighestDivision) and a Prestige 2 game tracked from Liga 15. */
function prestige(count: 1 | 2, goals: number, clicks: number): Save {
  const features = normalizeGameFeatures(structuredClone(base.features)) as GameFeatures;
  features.seasonMode = { ...features.seasonMode, prestigeCount: count };
  if (count === 1) delete (features.seasonMode as { runHighestDivision?: number }).runHighestDivision; else features.seasonMode.runHighestDivision = 1;
  return { ...base, goals, totalGoals: goals, seasonGoals: goals, clicks, seasons: 14, features, lastSaved: Date.now() } as Save;
}
const A = () => prestige(1, 2e6, 300);
const C = () => prestige(2, 6e5, 90);
const COMPANIONS_A = { [LAYOUT_STORAGE_KEY]: '["shop","club"]', [ALBUM_MILESTONES_STORAGE_KEY]: '{"claimed":["from-a"]}', [TUTORIAL_STORAGE_KEY]: '{"status":"done"}', [WHATS_NEW_STORAGE_KEY]: WHATS_NEW[0].id };
// Like a real export: the game plus the synced keys of the browser it came from (What's new seen, tutorial done).
const fileOf = (save: Save, extra: Record<string, string> = {}) => JSON.stringify(buildSaveFile({ [SAVE_KEY]: JSON.stringify(save), [WHATS_NEW_STORAGE_KEY]: WHATS_NEW[0].id, [TUTORIAL_STORAGE_KEY]: '{"status":"done"}', ...extra }));

/** A fresh isolated guest context seeded once before the first navigation. `__rule` makes localStorage writes fail the way a full storage does. */
async function open(save: Save, companions: Record<string, string> = COMPANIONS_A) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.addInitScript(([key, value, others]) => {
    try { if (sessionStorage.getItem('import-seeded')) return; sessionStorage.setItem('import-seeded', '1'); localStorage.clear(); localStorage.setItem(key, value); for (const [k, v] of Object.entries(others)) localStorage.setItem(k, v); } catch { /* storage unavailable */ }
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) { const rules = (window as unknown as { __rule?: { key: string; contains?: string }[] | null }).__rule; if (rules && this === localStorage && rules.some((rule) => k === rule.key && (!rule.contains || String(v).includes(rule.contains)))) throw new DOMException('Quota exceeded', 'QuotaExceededError'); return original.call(this, k, v); };
  }, [SAVE_KEY, JSON.stringify(save), companions] as const);
  const problems: string[] = [], notices: string[] = []; let loads = 0, downloads = 0;
  page.on('dialog', (d) => { notices.push(d.message()); void d.accept(); });
  page.on('pageerror', (e) => problems.push(e.message)); page.on('load', () => { loads += 1; }); page.on('download', () => { downloads += 1; });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.ball-button').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(800);
  return { context, page, problems, notices, counts: () => ({ loads, downloads }) };
}
const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as { clicks: number; totalGoals: number; features: { seasonMode: { prestigeCount: number } } } | null, SAVE_KEY);
const dump = (page: Page) => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
const rule = (page: Page, value: { key: string; contains?: string } | { key: string; contains?: string }[] | null) => page.evaluate((v) => { (window as unknown as { __rule: unknown }).__rule = v === null ? null : Array.isArray(v) ? v : [v]; }, value);
const clubTab = async (page: Page) => { if (!(await page.locator('.save-file-controls').isVisible())) await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click({ timeout: 10000 }); await page.locator('.save-file-controls').waitFor({ state: 'visible' }); };
const pick = (page: Page, text: string) => page.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'spielstand.json', mimeType: 'application/json', buffer: Buffer.from(text) });
const dialog = (page: Page, name: string) => page.getByRole('alertdialog', { name });
const toast = (page: Page, text: RegExp) => page.getByText(text).first().waitFor({ state: 'visible', timeout: 8000 });

/** An import or restore that could not be undone right away: its recovery record stays and a dialog says so (Playwright closes it). */
const RECORD_KEY = 'goalClickerCloudReplacePendingV1';
async function waitForNotice(notices: string[], count: number) {
  for (let i = 0; i < 80 && notices.length < count; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(notices.length, count, 'the player is told'); assert.match(notices[count - 1], /Es wird nichts mehr gespeichert oder hochgeladen/);
}

/** B: more clicks on screen than the stored game A, because writes of the main save fail meanwhile (full storage). */
async function playOnScreenOnly(page: Page, clicks: number) {
  await rule(page, { key: SAVE_KEY });
  const ball = page.locator('.ball-button').first();
  for (let i = 0; i < clicks; i++) await ball.click({ delay: 5 });
  await page.waitForTimeout(3500); // several autosave attempts, all refused
  await rule(page, null);
}

test('1: B (on screen, not stored) survives an import without any file download and is restored with its companion keys', async () => {
  const { context, page, problems, counts } = await open(A());
  try {
    const before = await stored(page); assert.equal(before!.clicks, 300);
    const companionsA = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, localStorage.getItem(n)])), [LAYOUT_STORAGE_KEY, ALBUM_MILESTONES_STORAGE_KEY, TUTORIAL_STORAGE_KEY]) as Record<string, string | null>;
    assert.ok(companionsA[LAYOUT_STORAGE_KEY] && companionsA[ALBUM_MILESTONES_STORAGE_KEY], 'companion keys exist before the import');
    await playOnScreenOnly(page, 12);
    assert.equal((await stored(page))!.clicks, 300, 'the stored game is still A; B only exists on screen');
    await clubTab(page);
    // The download is unavailable on this page: even trying one fails.
    await page.evaluate(() => { URL.createObjectURL = () => { throw new Error('downloads unavailable'); }; });
    await pick(page, fileOf(C(), { [LAYOUT_STORAGE_KEY]: '["c-layout"]' }));
    const confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(6500);
    assert.equal(counts().loads, 2, 'the initial load plus exactly one reload'); assert.equal(counts().downloads, 0, 'no file download is involved');
    const afterImport = await stored(page);
    assert.equal(afterImport!.features.seasonMode.prestigeCount, 2); assert.ok(afterImport!.clicks < 300);
    const copy = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { keys: Record<string, string>; owner: unknown }, IMPORT_RECOVERY_STORAGE_KEY);
    assert.equal(copy.owner, null, 'a guest copy');
    assert.equal(JSON.parse(copy.keys[SAVE_KEY]).clicks, 300 + 12, 'the copy is B (300 + 12 clicks), not the stored A');
    assert.equal(copy.keys[ALBUM_MILESTONES_STORAGE_KEY], companionsA[ALBUM_MILESTONES_STORAGE_KEY]); assert.equal(copy.keys[LAYOUT_STORAGE_KEY], companionsA[LAYOUT_STORAGE_KEY]);
    // The ordinary rotating backup is deliberately not asserted: autosave may legitimately put B there before the
    // injected write failure is lifted. The recovery guarantee rests on the dedicated copy above, and the rotating
    // backup is checked deterministically in tests/save-import-recovery.test.ts (A is not mistaken for B).
    // Restore B after the reload.
    await clubTab(page);
    await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
    const restore = dialog(page, 'Vorherigen Stand wiederherstellen?'); await restore.waitFor();
    await restore.getByRole('button', { name: 'Wiederherstellen' }).click();
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(6500);
    assert.equal(counts().loads, 3, 'one more reload for the restore');
    const restored = await stored(page);
    assert.ok(restored!.clicks >= 312, `B is back (clicks ${restored!.clicks})`); assert.equal(restored!.features.seasonMode.prestigeCount, 1, 'the older Prestige state of B');
    const keys = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, localStorage.getItem(n)])), [LAYOUT_STORAGE_KEY, ALBUM_MILESTONES_STORAGE_KEY, TUTORIAL_STORAGE_KEY]);
    assert.equal(keys[LAYOUT_STORAGE_KEY], companionsA[LAYOUT_STORAGE_KEY]); assert.equal(keys[ALBUM_MILESTONES_STORAGE_KEY], companionsA[ALBUM_MILESTONES_STORAGE_KEY]); assert.notEqual(keys[LAYOUT_STORAGE_KEY], '["c-layout"]', 'the layout of file C is gone again');
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('2: cancel, an invalid file, a zero progress file and a two seasons file without goals or clicks change nothing and do not reload', async () => {
  const { context, page, problems, counts } = await open(A());
  try {
    await clubTab(page);
    const before = await dump(page);
    await pick(page, fileOf(C())); const confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Abbrechen' }).click(); await confirm.waitFor({ state: 'detached' });
    await pick(page, '{"not":"a save"}'); await toast(page, /kein Goal Clicker Spielstand/);
    const zero = prestige(1, 0, 0); zero.seasons = 0; await pick(page, fileOf(zero)); await toast(page, /keinen Fortschritt/);
    const twoSeasons = prestige(1, 0, 0); twoSeasons.seasons = 2; await pick(page, fileOf(twoSeasons)); await toast(page, /weder Tore noch Klicks/);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[role=alertdialog]').count(), 0);
    assert.equal(counts().loads, 1, 'no reload'); assert.equal(counts().downloads, 0);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), IMPORT_RECOVERY_STORAGE_KEY), null, 'no copy was written for a refused file');
    const afterKeys = JSON.parse(await dump(page)) as [string, string][], beforeKeys = JSON.parse(before) as [string, string][];
    const NOISE = /Revision|Writer|SaveTicket|PendingV1|BackupV3|RecoveryV3/; // written by the running autosave, not by an import
    assert.deepEqual(afterKeys.map(([k]) => k).filter((k) => !NOISE.test(k)), beforeKeys.map(([k]) => k).filter((k) => !NOISE.test(k)), 'the same keys');
    assert.deepEqual(afterKeys.filter(([k]) => /Layout|Album|Tutorial|WhatsNew|CloudMeta/.test(k)), beforeKeys.filter(([k]) => /Layout|Album|Tutorial|WhatsNew|CloudMeta/.test(k)), 'companion keys untouched');
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 1, 'still the old game');
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('3: full storage: when the copy cannot be stored, or the game itself cannot be written, nothing is replaced, nothing reloads, and the game goes on', async () => {
  const { context, page, counts } = await open(A());
  try {
    await clubTab(page);
    const stableKeys = async () => JSON.parse(await dump(page)).filter(([k]: [string]) => !/Writer|Revision|SaveTicket|PendingV1:|goalClickerSiteSaveV3$|BackupV3|RecoveryV3/.test(k));
    const beforeKeys = await stableKeys();
    await rule(page, { key: IMPORT_RECOVERY_STORAGE_KEY });
    await pick(page, fileOf(C())); let confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await toast(page, /nicht im Browser gesichert werden/);
    assert.equal(counts().loads, 1, 'no reload'); assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 1, 'still the old game');
    await rule(page, { key: SAVE_KEY, contains: '"prestigeCount":2' });
    await pick(page, fileOf(C())); confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await toast(page, /Browser Speicher ist voll/);
    await rule(page, null);
    assert.equal(counts().loads, 1, 'no reload after the undone replacement');
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), IMPORT_RECOVERY_STORAGE_KEY), null, 'the copy was put back (it did not exist)');
    assert.deepEqual(await stableKeys(), beforeKeys, 'every other key as before');
    // The game goes on and autosaves again.
    const ball = page.locator('.ball-button').first(); await page.getByRole('button', { name: 'Home', exact: true }).first().click().catch(() => undefined);
    for (let i = 0; i < 5; i++) await ball.click({ delay: 5, timeout: 3000 }).catch(() => undefined);
    await page.waitForFunction((key) => (JSON.parse(localStorage.getItem(key)!) as { clicks: number }).clicks > 300, SAVE_KEY, { timeout: 15000 });
  } finally { await context.close(); }
});

test('4: manual save: the download is requested and its file holds the game on screen; a cancelled download is not reported as saved', async () => {
  const { context, page } = await open(A());
  try {
    await clubTab(page);
    const first = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Spielstand als Datei sichern', exact: true }).click();
    const download = await first; const path = await download.path();
    const text = readFileSync(path!, 'utf8'); const file = JSON.parse(text) as { keys: Record<string, string> };
    assert.equal(JSON.parse(file.keys[SAVE_KEY]).clicks >= 300, true); assert.equal(JSON.parse(file.keys[SAVE_KEY]).features.seasonMode.prestigeCount, 1);
    await toast(page, /Download der Sicherungsdatei gestartet/);
    // A cancelled download: the page cannot know; the message must not say "gesichert".
    await page.waitForTimeout(500);
    const second = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Spielstand als Datei sichern', exact: true }).click();
    const cancelled = await second; await cancelled.cancel();
    // Chromium may already have finished a small file; the point is that the page never claimed more than a request.
    assert.equal(await page.getByText(/Spielstand als Datei gesichert/).count(), 0, 'no claim that a file was saved');
  } finally { await context.close(); }
});

test('5: a second tab that loaded the old game cannot bring it back after an import', async () => {
  const { context, page } = await open(A());
  try {
    const second = await context.newPage(); await second.addInitScript('globalThis.__name = (fn) => fn;');
    await second.goto(BASE, { waitUntil: 'networkidle' }); await second.locator('.ball-button').first().waitFor({ state: 'visible', timeout: 30000 });
    await page.bringToFront(); await clubTab(page);
    await pick(page, fileOf(C())); const confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(3000);
    await second.bringToFront();
    for (let i = 0; i < 6; i++) await second.locator('.ball-button').first().click({ delay: 20, timeout: 3000 }).catch(() => undefined);
    await second.waitForTimeout(7000);
    const now = await stored(page);
    assert.equal(now!.features.seasonMode.prestigeCount, 2, 'the imported game is still the stored game after the old tab played');
  } finally { await context.close(); }
});

test('6: a partly failed undo (the game and a companion key refuse) stays pending, says so, does not reload, and the next start brings B and its layout back', async () => {
  const { context, page, notices, counts } = await open(A());
  try {
    const layoutA = await page.evaluate((key) => localStorage.getItem(key)!, LAYOUT_STORAGE_KEY);
    await playOnScreenOnly(page, 8);
    await clubTab(page);
    // The game of file C cannot be written, and putting the old layout back is refused as well: the undo is incomplete.
    await rule(page, [{ key: SAVE_KEY, contains: '"prestigeCount":2' }, { key: LAYOUT_STORAGE_KEY, contains: layoutA }]);
    await pick(page, fileOf(C(), { [LAYOUT_STORAGE_KEY]: '["c-layout"]' }));
    const confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await waitForNotice(notices, 1);
    await rule(page, null);
    assert.equal(counts().loads, 1, 'no reload');
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { previous: Record<string, string> }, RECORD_KEY);
    // The autosave may store B just before the import starts; a B that was never stored is checked in tests/file-replace-journal.ts.
    assert.ok([300, 308].includes(JSON.parse(record.previous[SAVE_KEY]).clicks), 'the recovery record holds the stored game'); assert.equal(record.previous[LAYOUT_STORAGE_KEY], layoutA);
    // The next start settles it: B (300 + 8 clicks) is back, from the stored game or from this tab's own slot.
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(([record, save]) => localStorage.getItem(record) === null && JSON.parse(localStorage.getItem(save)!).clicks >= 308, [RECORD_KEY, SAVE_KEY] as const, { timeout: 20000 });
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 1, 'B is back'); assert.equal(await page.evaluate((key) => localStorage.getItem(key), LAYOUT_STORAGE_KEY), layoutA);
  } finally { await context.close(); }
});

test('7: a restore that fails and cannot be fully undone keeps the copy of the previous game, says so truthfully, does not reload, and a retry restores it', async () => {
  const { context, page, notices, counts } = await open(A());
  try {
    const layoutA = await page.evaluate((key) => localStorage.getItem(key)!, LAYOUT_STORAGE_KEY);
    await clubTab(page);
    await pick(page, fileOf(C(), { [LAYOUT_STORAGE_KEY]: '["c-layout"]' }));
    const confirm = dialog(page, 'Spielstand aus Datei laden?'); await confirm.waitFor();
    await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await page.waitForFunction(() => document.readyState === 'complete'); await page.waitForLoadState('networkidle'); await page.waitForTimeout(1500);
    assert.equal(counts().loads, 2, 'the import reloaded once');
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 2, 'C is the game');
    await clubTab(page);
    // Restoring: the previous game cannot be written, and putting back the layout stored now is refused as well.
    const before = await page.evaluate(([importKey, layoutKey]) => ({ copy: JSON.parse(localStorage.getItem(importKey)!) as { keys: Record<string, string> }, layout: localStorage.getItem(layoutKey) }), [IMPORT_RECOVERY_STORAGE_KEY, LAYOUT_STORAGE_KEY] as const);
    // The restore writes the previous game re-serialized; its save time identifies it.
    const previousGame = `"lastSaved":${(JSON.parse(before.copy.keys[SAVE_KEY]) as { lastSaved: number }).lastSaved}`;
    assert.ok(before.layout && before.layout !== layoutA, `the layout stored now is not the previous one (${before.layout})`);
    // The seeding script returns early after the first load, so the full storage rule is installed again in this document.
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) { const rules = (window as unknown as { __rule?: { key: string; contains?: string }[] | null }).__rule; if (rules && this === localStorage && rules.some((rule) => k === rule.key && (!rule.contains || String(v).includes(rule.contains)))) throw new DOMException('Quota exceeded', 'QuotaExceededError'); return original.call(this, k, v); };
    });
    await rule(page, [{ key: SAVE_KEY, contains: previousGame }, { key: LAYOUT_STORAGE_KEY, contains: before.layout! }]);
    await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
    const restore = dialog(page, 'Vorherigen Stand wiederherstellen?'); await restore.waitFor();
    await restore.getByRole('button', { name: 'Wiederherstellen' }).click();
    await waitForNotice(notices, 1);
    await rule(page, null);
    assert.equal(counts().loads, 2, 'no reload');
    const copy = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { keys: Record<string, string> }, IMPORT_RECOVERY_STORAGE_KEY);
    assert.equal(JSON.parse(copy.keys[SAVE_KEY]).features.seasonMode.prestigeCount, 1, 'the copy is still the previous game');
    assert.equal(copy.keys[LAYOUT_STORAGE_KEY], layoutA, 'with its layout');
    // The retry brings the previous game and its layout back.
    await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
    const again = dialog(page, 'Vorherigen Stand wiederherstellen?'); await again.waitFor();
    await again.getByRole('button', { name: 'Wiederherstellen' }).click();
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(4000);
    assert.equal(counts().loads, 3, 'one reload for the successful restore');
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 1, 'the previous game is back');
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), LAYOUT_STORAGE_KEY), layoutA);
  } finally { await context.close(); }
});

/** The goals a summary line in the restore dialog names ("600’000 Tore insgesamt" gives 600000), per paragraph. */
const dialogGoals = (page: Page) => dialog(page, 'Vorherigen Stand wiederherstellen?').locator('p').evaluateAll((items) => items.map((p) => { const m = /([\d’'.,\s]+) Tore insgesamt/.exec(p.textContent ?? ''); return m ? Number(m[1].replace(/\D/g, '')) : null; }));
const recordOf = (save: Save, extra: Record<string, string> = {}) => JSON.stringify({ version: 1, savedAt: new Date().toISOString(), owner: null, keys: { [SAVE_KEY]: JSON.stringify(save), ...extra } });

test('8: a restore cut off after the game was written: after the reload the button offers the game that was on screen (C), the dialog says so, and it restores', async () => {
  // Left behind by the cut off restore: the restored game A (with its companion keys) is the game, its copy record still names A, and C waits.
  const a = A(), c = C();
  const { context, page, problems, counts } = await open(a, { ...COMPANIONS_A, [IMPORT_RECOVERY_STORAGE_KEY]: recordOf(a, COMPANIONS_A), [IMPORT_RECOVERY_NEXT_STORAGE_KEY]: recordOf(c, { [LAYOUT_STORAGE_KEY]: '["side","feature","shop","hero"]', [WHATS_NEW_STORAGE_KEY]: WHATS_NEW[0].id, [TUTORIAL_STORAGE_KEY]: '{"status":"done"}' }) });
  try {
    const keys = await page.evaluate(([copyKey, nextKey]) => ({ copy: localStorage.getItem(copyKey), next: localStorage.getItem(nextKey) }), [IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY] as const);
    assert.equal(keys.next, null, 'the start settled the waiting copy');
    assert.equal(JSON.parse(JSON.parse(keys.copy!).keys[SAVE_KEY]).features.seasonMode.prestigeCount, 2, 'C is the copy now');
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 1, 'A is the game');
    await clubTab(page);
    await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
    await dialog(page, 'Vorherigen Stand wiederherstellen?').waitFor();
    const [copyGoals, currentGoals] = await dialogGoals(page);
    assert.equal(copyGoals, c.totalGoals, 'the dialog names C as the copy'); assert.ok(currentGoals !== null && currentGoals >= a.totalGoals, `and A as the current save (${currentGoals})`);
    await dialog(page, 'Vorherigen Stand wiederherstellen?').getByRole('button', { name: 'Wiederherstellen' }).click();
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(4000);
    assert.equal(counts().loads, 2, 'one reload for the restore');
    assert.equal((await stored(page))!.features.seasonMode.prestigeCount, 2, 'C is the game');
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), LAYOUT_STORAGE_KEY), '["side","feature","shop","hero"]', 'with its layout (a valid one, so the start keeps it)');
    await clubTab(page);
    await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
    const [backGoals] = await dialogGoals(page);
    assert.ok(backGoals !== null && backGoals >= a.totalGoals, `A is offered back (${backGoals})`);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('9: a copy that is the stored game itself is not offered: no restore button, and a different copy is', async () => {
  const { context, page, problems } = await open(A());
  try {
    // Autosave cannot change the stored game during the check (its writes are refused the way a full storage does).
    await rule(page, { key: SAVE_KEY });
    await page.evaluate(([copyKey, saveKey]) => { localStorage.setItem(copyKey, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), owner: null, keys: { [saveKey]: localStorage.getItem(saveKey) } })); }, [IMPORT_RECOVERY_STORAGE_KEY, SAVE_KEY] as const);
    await clubTab(page);
    const restoreButton = page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true });
    await page.getByRole('button', { name: 'Spielstand als Datei sichern', exact: true }).waitFor();
    assert.equal(await restoreButton.count(), 0, 'no restore of the game onto itself');
    // Control: the same page with a copy of another game offers it.
    await page.evaluate(([copyKey, record]) => { localStorage.setItem(copyKey, record); window.dispatchEvent(new StorageEvent('storage', { key: copyKey })); }, [IMPORT_RECOVERY_STORAGE_KEY, recordOf(C())] as const);
    await restoreButton.waitFor({ state: 'visible', timeout: 5000 });
    await rule(page, null);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});
