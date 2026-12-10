// Special card growth in a real Coop world with TWO separate browser contexts, host and guest (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765).
// Everything is local and disposable: a scratch Postgres database (TEST_DATABASE_URL), the stand in for the login (mock-neon-auth.ts) and a production build in
// .next-account served on 127.0.0.1. Two new test accounts are registered through the real sign up screen, the host creates a world, the guest joins it with the
// room code. BEFORE the kickoff the room is seeded (Champ Simu in the starting eleven with four points, an ordinary fielded card as control); the season match is
// started with the real "Match starten" button and played by the app's own polling and the real halftime button. Nothing after the final whistle is written
// by the test. A reload of both clients and further ticks must not award a second time.
// Determinism: the server loads tests/browser/helpers/virtual-clock.cjs (test server only). The match is seeded by its kickoff time, so the test first searches (in
// memory, with the same server code) a kickoff time with a draw and then moves the server clock and both page clocks in explicit steps.
// Production data boundary: only 127.0.0.1 is reachable (every other request of both browsers is aborted and fails the test), the database name must start with gc_
// or contain "test", the server gets only local settings, no production variable is passed on.
// Run (long, not part of the smoke suite):
//   TEST_DATABASE_URL=postgres://gc:gc@127.0.0.1:5432/gc_growth_coop node --import tsx --test --test-concurrency=1 tests/browser/special-card-growth-coop.test.ts
// The first run builds .next-account (a few minutes); ACCOUNT_TEST_REUSE_BUILD=1 reuses it.
/* eslint-disable @typescript-eslint/no-explicit-any -- evaluated page results are plain objects */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';
import { isDraw, playRoomMatch, seedWorld, SIMU } from '../helpers/special-growth-world.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54411, PORT = Number(process.env.GROWTH_COOP_PORT ?? 8797), BASE = `http://127.0.0.1:${PORT}`;
const clockFile = join(mkdtempSync(join(tmpdir(), 'growth-clock-')), 'clock.json');
const env = {
  ...process.env,
  NEXT_DIST_DIR: '.next-account',
  NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef',
  LEGACY_PASSWORD_DATABASE_URL: databaseUrl,
  AUTH_SESSION_CACHE_SECONDS: '0',
  DATABASE_URL: databaseUrl,
  VIRTUAL_CLOCK_FILE: clockFile,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${join(process.cwd(), 'tests/browser/helpers/virtual-clock.cjs')}`.trim(),
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;
const blocked: string[] = [], problems: string[] = [];
const setClock = (virtualAt: number, rate = 0) => writeFileSync(clockFile, JSON.stringify({ virtualAt, realAt: Date.now(), rate }));

before(async () => {
  if (!databaseUrl) return;
  // The data boundary: a local scratch database only.
  const url = new URL(databaseUrl);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), `the database must be local, not ${url.hostname}`);
  assert.match(url.pathname.slice(1), /^gc_|test/, 'the database name must be a scratch name (gc_... or ...test...)');
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1') {
    const build = spawnSync('node_modules/.bin/next', ['build'], { env: { ...env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '' }, stdio: 'inherit' });
    assert.equal(build.status, 0, 'next build with the test login settings failed');
  }
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* still starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid); } catch { /* gone */ } }
  await auth?.close(); await admin?.end();
});

async function device(name: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  // Data boundary: nothing but 127.0.0.1 may be reached from the browsers.
  await context.route('**/*', (route) => { const host = new URL(route.request().url()).hostname; if (host === '127.0.0.1' || host === 'localhost') return route.continue(); blocked.push(`${name}: ${route.request().url()}`); return route.abort(); });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.install({ time: Date.now() }); // time still flows; it is paused and stepped only during the match
  return { context, page };
}
async function register(page: Page, username: string, displayName: string, password: string) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(displayName);
  await page.getByLabel(/^Passwort \(mindestens/).fill(password);
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  try {
    await page.getByRole('dialog').getByRole('button', { name: 'Überspringen' }).waitFor({ timeout: 6000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Überspringen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click();
  } catch { /* no tutorial */ }
}
const roomRow = async () => (await admin`select code, shared_features_json from coop_rooms limit 1`)[0] as any;
const roomFeatures = async () => JSON.parse((await roomRow()).shared_features_json) as any;
/** What the selected player's career panel shows right now. */
async function panel(page: Page, playerId: string) {
  await page.getByRole('button', { name: /^Karriere/ }).first().click(); await page.waitForTimeout(600);
  const sel = page.getByRole('combobox', { name: 'Karrierespieler wählen' }).first(); await sel.waitFor({ timeout: 20000 }); await sel.scrollIntoViewIfNeeded(); await sel.selectOption(playerId); await page.waitForTimeout(500);
  return page.evaluate(() => { const g = document.querySelector('.career-growth'); return { growth: Boolean(g), tiles: document.querySelectorAll('.career-milestone-card').length, eyebrow: g?.closest('section')?.querySelector('.eyebrow')?.textContent ?? '', values: g ? [...g.querySelectorAll('.career-growth-values > div')].map((d) => (d.textContent ?? '').replace(/\s+/g, ' ').trim()) : [], status: g?.querySelector('.career-growth-status')?.textContent?.trim() ?? '', levels: g?.querySelector(':scope > small')?.textContent?.trim() ?? '' }; });
}
const numbers = (values: string[]) => values.map((v) => v.replace(/\D+/g, ' ').trim());

test('Coop with two browsers: a real draw takes Champ Simu from 4 to 5 points and OVR 80 to 81; both clients show it, a reload awards nothing twice', { skip, timeout: 1_500_000 }, async () => {
  // 1. A kickoff time with a real draw, found in memory with the same server code (the season match is seeded by its kickoff time).
  const base = Math.floor(Date.now() / 1000) * 1000 + 240_000;
  let kickoff = 0, expected: Awaited<ReturnType<typeof playRoomMatch>> | undefined;
  for (let k = 1; k <= 24 && !expected; k++) { const r = await playRoomMatch(base + k * 100_003, 4); if (isDraw(r)) { kickoff = base + k * 100_003; expected = r; } }
  assert.ok(expected, 'a kickoff time with a draw exists within 24 tries');

  // 2. Two accounts, two browsers, one world.
  const host = await device('host'), guest = await device('guest');
  try {
    await register(host.page, 'GrowthHost', 'Growth Host', 'sicheres-passwort-9');
    await register(guest.page, 'GrowthGuest', 'Growth Guest', 'sicheres-passwort-9');
    await host.page.getByRole('button', { name: /Koop Multiplayer/ }).first().click();
    await host.page.getByLabel('Name der neuen Welt', { exact: false }).fill('Wachstum').catch(async () => host.page.locator('input.mode-input').first().fill('Wachstum'));
    await host.page.getByRole('button', { name: 'Welt erstellen' }).click();
    await host.page.locator('.coop-world-tools.waiting').waitFor({ timeout: 20000 });
    const code = (await roomRow()).code as string;
    await guest.page.getByRole('button', { name: /Koop Multiplayer/ }).first().click();
    await guest.page.getByLabel('Raumcode').fill(code);
    await guest.page.getByRole('button', { name: 'Beitreten' }).click();
    await guest.page.getByText(code, { exact: false }).first().waitFor({ timeout: 20000 });
    const seats = (await admin`select host_player_id, guest_player_id from coop_rooms where code = ${code}`)[0] as any;
    assert.ok(seats.host_player_id && seats.guest_player_id && seats.host_player_id !== seats.guest_player_id, 'two different seats');

    // 3. Seed BEFORE the kickoff, then reload both clients so they show the seeded world.
    const { features, control } = seedWorld(kickoff, 4);
    await admin`update coop_rooms set shared_features_json = ${JSON.stringify(features)}, shared_state_version = shared_state_version + 1 where code = ${code}`;
    for (const d of [host, guest]) { await d.page.reload({ waitUntil: 'networkidle' }); await d.page.getByRole('button', { name: /Koop Multiplayer/ }).first().click().catch(() => undefined); }
    const seeded = await roomFeatures();
    assert.equal(seeded.career.players[SIMU].points, 4); assert.ok(seeded.starXI.lineupIds.includes(SIMU)); assert.equal(seeded.cup.active, false);
    const before = { host: await panel(host.page, SIMU), guest: await panel(guest.page, SIMU) };
    for (const [who, p] of Object.entries(before)) { assert.equal(p.growth, true, `${who}: growth panel before`); assert.deepEqual(numbers(p.values), ['80', '80', '100', '4'], `${who}: 80 OVR and 4 points before the match`); }

    // 4. The kickoff with the real button, at the chosen kickoff time (server clock frozen, page clocks paused at the same time).
    setClock(kickoff);
    for (const d of [host, guest]) await d.page.clock.pauseAt(kickoff);
    await host.page.getByRole('button', { name: /^Spiele/ }).first().click(); await host.page.clock.runFor(1000); await host.page.waitForTimeout(400);
    setClock(kickoff);
    await host.page.locator('.competition-card-action').first().click();
    await host.page.waitForTimeout(1500);
    assert.equal((await roomFeatures()).cup.active, true, 'the host started the match with the real button');
    assert.equal((await roomFeatures()).cup.matchStartedAt, kickoff, 'kicked off at the searched time');
    assert.equal((await roomFeatures()).cup.careerGrowth?.[SIMU], 0, 'played at 80');

    // 5. The app plays the match: the clocks move in steps, the halftime button is pressed as a player would.
    let virtual = kickoff, finished = false;
    for (let i = 0; i < 300 && !finished; i++) {
      virtual += 4000; setClock(virtual);
      await Promise.all([host.page.clock.runFor(4000), guest.page.clock.runFor(4000)]);
      await host.page.waitForTimeout(350);
      finished = !(await roomFeatures()).cup.active;
      if (!finished) { const half = host.page.getByRole('button', { name: /Zweite Halbzeit/ }); if (await half.count()) { await half.first().click().catch(() => undefined); await host.page.waitForTimeout(300); } }
    }
    assert.ok(finished, 'the match finished by the app\'s own actions');
    // Time flows again from here.
    setClock(virtual, 1); for (const d of [host, guest]) await d.page.clock.resume();
    await host.page.waitForTimeout(1500);

    // 6. The result is the app's, the points are 4 + 1.
    const done = await roomFeatures();
    assert.equal(done.cup.homeScore, done.cup.awayScore, `a draw (${done.cup.homeScore}:${done.cup.awayScore})`); assert.equal(done.cup.penaltyEvents.length, 0);
    assert.equal(done.career.players[SIMU].points, 5, '4 + 1'); assert.equal(done.career.players[SIMU].appearances, 5);
    assert.equal(done.career.players[control].points, 5, 'the ordinary card gets the same result points');
    assert.deepEqual(done.career.milestoneCards[SIMU] ?? [], []); assert.deepEqual(done.career.growthBase[SIMU] ?? { points: 0 }, { points: 0 });
    assert.equal(done.career.processedMatchIds.length, 1); assert.equal(done.career.reports.length, 1); assert.equal(done.seasonMode.matchday, 1);
    assert.deepEqual([done.cup.homeScore, done.cup.awayScore], [...expected!.score], 'the browser match equals the in memory match of the same kickoff time');

    // 7. Both clients show the same, before and after a reload; nothing is awarded twice.
    const shown = async (label: string) => {
      const h = await panel(host.page, SIMU), g = await panel(guest.page, SIMU), hc = await panel(host.page, control), gc = await panel(guest.page, control);
      for (const [who, p] of [['host', h], ['guest', g]] as const) { assert.equal(p.growth, true, `${label} ${who}`); assert.equal(p.tiles, 0); assert.match(p.eyebrow, /SPEZIALKARTEN-ENTWICKLUNG/); assert.deepEqual(numbers(p.values), ['81', '80', '100', '5'], `${label} ${who}: OVR 81, start 80, maximum 100, 5 points`); assert.match(p.status, /OVR 81 · Potenzial 100 · noch 5 Punkte bis 82/); assert.equal(p.levels, '1 von 20 Stufen erreicht'); }
      assert.deepEqual(h, g, `${label}: host and guest show exactly the same`);
      for (const p of [hc, gc]) { assert.equal(p.growth, false, `${label}: the ordinary card keeps its milestone view`); assert.ok(p.tiles > 0); }
    };
    await shown('after the match');
    for (const d of [host, guest]) await d.page.reload({ waitUntil: 'networkidle' });
    for (const d of [host, guest]) await d.page.getByRole('button', { name: /Koop Multiplayer/ }).first().click().catch(() => undefined);
    await shown('after reload');
    await host.page.waitForTimeout(6000); // the clients keep polling: still one award
    const later = await roomFeatures();
    assert.equal(later.career.players[SIMU].points, 5, 'no inflation'); assert.equal(later.career.players[SIMU].appearances, 5); assert.equal(later.career.processedMatchIds.length, 1); assert.equal(later.career.reports.length, 1);
    assert.deepEqual(blocked, [], 'no request left 127.0.0.1');
    assert.deepEqual(problems, []);
    console.log(`# coop browsers: kickoff ${kickoff}, score ${done.cup.homeScore}:${done.cup.awayScore}, points 4 -> ${later.career.players[SIMU].points}`);
  } finally { await host.context.close(); await guest.context.close(); }
});
