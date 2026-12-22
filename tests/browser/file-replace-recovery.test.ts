// Import and restore under the recovery record in the real production build (React, Next, Chromium): an attempt the storage stops half way
// enters the lock, the next start puts the previous save back, and a newer save found meanwhile leaves the locked screen with the export only.
// Isolated contexts with synthetic saves; no account, no database. After npm run build:
//   node --import tsx --test tests/browser/file-replace-recovery.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { buildSaveFile } from '../../app/game/save-export.ts';
import { BACKUP_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, LAYOUT_STORAGE_KEY, RECOVERY_STORAGE_KEY, STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.FILE_REPLACE_PORT ?? 8942), BASE = `http://127.0.0.1:${PORT}`;
const RECORD = 'goalClickerCloudReplacePendingV1', REVISION = 'goalClickerSaveRevisionV1';
const SEEN = { [WHATS_NEW_STORAGE_KEY]: WHATS_NEW[0].id, [TUTORIAL_STORAGE_KEY]: '{"status":"done"}' };
type Save = Record<string, unknown> & { clicks: number; totalGoals: number };
type Snapshot = Record<string, string>;
let server: ChildProcess | undefined, browser: Browser, base: Save;

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), STORAGE_KEY, { timeout: 30000 });
  base = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!) as Save; await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

const save = (goals: number, clicks: number) => JSON.stringify({ ...base, goals, totalGoals: goals, seasonGoals: goals, clicks, seasons: 3, lastSaved: Date.now() });
const OLD = 300, FILE = 90, NEWER = 7000;   // the clicks tell the games apart

async function open() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH', acceptDownloads: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.addInitScript((values) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1'); localStorage.clear(); for (const [k, v] of Object.entries(values)) localStorage.setItem(k, v);
  }, { ...SEEN, [STORAGE_KEY]: save(2e6, OLD), [BACKUP_STORAGE_KEY]: save(1.9e6, OLD - 10), [RECOVERY_STORAGE_KEY]: save(1.8e6, OLD - 20) } as Snapshot);
  const problems: string[] = [], notices: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message)); page.on('dialog', (d) => { notices.push(d.message()); void d.accept(); });
  await page.goto(BASE, { waitUntil: 'networkidle' }); await gameShown(page);
  return { context, page, problems, notices };
}
const ball = (page: Page) => page.locator('.ball-button').first();
/** The page loads again on the tab it was on; the ball is on Home. Right after an import the click can still meet the old page, so it is repeated. */
async function gameShown(page: Page) {
  for (let i = 0; i < 20; i++) { await page.getByRole('button', { name: 'Home', exact: true }).first().click({ timeout: 30000 }); if (await ball(page).waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) return; }
  assert.fail('the ball is not shown on Home');
}
const snapshot = (page: Page) => page.evaluate(() => ({ ...localStorage }) as Record<string, string>);
const clicksOf = (raw: string | undefined) => (JSON.parse(raw ?? 'null') as Save | null)?.clicks ?? null;
/** The save as a whole, without the bookkeeping of open tabs. */
const saved = (state: Snapshot) => Object.fromEntries(Object.entries(state).filter(([k]) => !/SaveTicket|SaveWriter/.test(k)));
/** From now on the storage takes `writes` changes after the recovery record and refuses every further one, the undo included. A reload ends it. */
const refuseAfterRecord = (page: Page, writes: number) => page.evaluate(([record, allowed]) => {
  const proto = Storage.prototype, set = proto.setItem, remove = proto.removeItem;
  let left = -1;
  const change = (storage: Storage, key: string) => { if (storage !== localStorage || left < 0 || key === record) return; if (left === 0) throw new DOMException('refused', 'QuotaExceededError'); left -= 1; };
  proto.setItem = function (k: string, v: string) { change(this, k); set.call(this, k, v); if (this === localStorage && k === record && left < 0) left = allowed; };
  proto.removeItem = function (k: string) { change(this, k); remove.call(this, k); };
}, [RECORD, writes] as const);

async function clubTab(page: Page) {
  if (!(await page.locator('.save-file-controls').isVisible())) await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
  await page.locator('.save-file-controls').waitFor({ state: 'visible' });
}
async function importFile(page: Page) {
  await clubTab(page);
  const text = JSON.stringify(buildSaveFile({ ...SEEN, [STORAGE_KEY]: save(6e5, FILE), [LAYOUT_STORAGE_KEY]: '["side","feature","shop","hero"]' }));
  await page.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'spielstand.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByRole('alertdialog', { name: 'Spielstand aus Datei laden?' }).getByRole('button', { name: 'Spielstand ersetzen' }).click();
}
async function restoreCopy(page: Page) {
  await clubTab(page);
  await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Vorherigen Stand wiederherstellen?' }).getByRole('button', { name: 'Wiederherstellen' }).click();
}
const waitForClicks = (page: Page, from: number, to: number) => page.waitForFunction(([record, key, a, b]) => { const raw = localStorage.getItem(key); const clicks = raw ? (JSON.parse(raw) as { clicks: number }).clicks : -1; return localStorage.getItem(record) === null && clicks >= a && clicks < b; }, [RECORD, STORAGE_KEY, from, to] as const, { timeout: 25000 });
/** The attempt is pending: said once, the record is stored, and neither playing nor waiting for the autosave changes anything. */
async function assertLocked(page: Page, notices: string[]) {
  for (let i = 0; i < 100 && !notices.length; i++) await page.waitForTimeout(100);
  assert.equal(notices.length, 1, 'said once'); assert.match(notices[0], /Es wird nichts mehr gespeichert oder hochgeladen/);
  const held = await snapshot(page); assert.ok(held[RECORD], 'the recovery record is stored');
  await page.getByRole('button', { name: 'Home', exact: true }).first().click();
  for (let i = 0; i < 3; i++) await ball(page).click({ delay: 5 });
  await page.waitForTimeout(4000);
  assert.deepEqual(saved(await snapshot(page)), saved(held), 'nothing is saved in the lock');
  return held;
}

test('import: enters the lock, the reload brings the previous game back, and the retry goes through', async () => {
  const { context, page, problems, notices } = await open();
  try {
    await refuseAfterRecord(page, 3); await importFile(page);
    const held = await assertLocked(page, notices);
    const previous = (JSON.parse(held[RECORD]) as { previous: Record<string, string | null> }).previous;
    assert.ok(clicksOf(previous[STORAGE_KEY] ?? undefined)! >= OLD); assert.ok(previous[BACKUP_STORAGE_KEY] && previous[RECOVERY_STORAGE_KEY], 'with both older copies');
    await page.reload({ waitUntil: 'networkidle' }); await waitForClicks(page, OLD, NEWER); await gameShown(page);
    assert.equal((await snapshot(page))[IMPORT_RECOVERY_STORAGE_KEY], undefined, 'no copy: there was none before');
    await importFile(page); await waitForClicks(page, FILE, OLD); await gameShown(page);
    assert.ok(clicksOf((JSON.parse((await snapshot(page))[IMPORT_RECOVERY_STORAGE_KEY]) as { keys: Snapshot }).keys[STORAGE_KEY])! >= OLD, 'the previous game is the copy');
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('restore: enters the lock, the reload keeps the game and the exact copy, and the retry goes through', async () => {
  const { context, page, problems, notices } = await open();
  try {
    await importFile(page); await waitForClicks(page, FILE, OLD); await gameShown(page);
    const copy = (await snapshot(page))[IMPORT_RECOVERY_STORAGE_KEY];
    await refuseAfterRecord(page, 3); await restoreCopy(page); await assertLocked(page, notices);
    await page.reload({ waitUntil: 'networkidle' }); await waitForClicks(page, FILE, OLD); await gameShown(page);
    assert.equal((await snapshot(page))[IMPORT_RECOVERY_STORAGE_KEY], copy, 'the copy is byte for byte the same');
    await restoreCopy(page); await waitForClicks(page, OLD, NEWER);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('a newer save while the attempt is pending: locked screen, export only, nothing is overwritten, also after more reloads', async () => {
  const { context, page, problems, notices } = await open();
  try {
    await refuseAfterRecord(page, 3); await importFile(page); await assertLocked(page, notices);
    // An older version of the game in another tab does not know the record and saves. No game runs on this page.
    await page.goto(`${BASE}/robots.txt`);
    await page.evaluate(([key, value, revision]) => { localStorage.setItem(key, value); localStorage.setItem(revision, String(Number(localStorage.getItem(revision) ?? 0) + 5)); }, [STORAGE_KEY, save(9e6, NEWER), REVISION] as const);
    const newer = saved(await snapshot(page));
    for (let start = 0; start < 2; start++) {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor({ timeout: 30000 });
      assert.equal(await ball(page).count(), 0, 'no game in the lock');
      assert.match(await page.getByRole('alert').first().innerText(), /neuerer Spielstand/);
      assert.deepEqual(await page.locator('.account-actions button').allInnerTexts(), ['Spielstand als Datei sichern'], 'the export is the only action');
      await page.waitForTimeout(4000);
      assert.deepEqual(saved(await snapshot(page)), newer, 'every key is byte for byte as before');
    }
    const requested = page.waitForEvent('download'); await page.getByRole('button', { name: 'Spielstand als Datei sichern', exact: true }).click();
    const file = JSON.parse(readFileSync((await (await requested).path())!, 'utf8')) as { keys: Snapshot };
    const clicks = clicksOf(file.keys[STORAGE_KEY])!;
    assert.ok(clicks >= OLD && clicks < NEWER, 'the file holds the previous game');
    assert.deepEqual(saved(await snapshot(page)), newer, 'the export changes nothing');
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});
