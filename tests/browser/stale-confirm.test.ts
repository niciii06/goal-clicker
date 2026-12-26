// A confirmation dialog belongs to the game it was opened on. These cases open Prestige, "give up the tournament" and
// the best starting XI, change what is on screen behind the open dialog, and confirm if the dialog is still there.
//   STALE_CONFIRM_DISPOSABLE_DB=1 TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/scratch node --import tsx --test --test-concurrency=1 tests/browser/stale-confirm.test.ts
// This suite migrates and TRUNCATES every table of the database it is given. It therefore refuses anything but a loopback
// host and needs the separate opt-in STALE_CONFIRM_DISPOSABLE_DB=1. Synthetic accounts and saves only; the login is the
// local stand-in for Neon Auth. It builds its own copy into .next-account.
// HOME_ALERT_ENGINE=webkit runs Linux WebKit (not Safari) over a local HTTPS front with a throw-away certificate.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:https';
import type { Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium, webkit } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';
import { STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { MULTIPLAYER_PROTOCOL_VERSION } from '../../app/multiplayer-protocol.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
// Returns why the database must not be touched, or null. Pure string checks: no connection, no DNS.
function disposableDatabaseProblem(url: string, optIn: string | undefined): string | null {
  if (optIn !== '1') return 'STALE_CONFIRM_DISPOSABLE_DB=1 is not set: this suite truncates the whole database';
  let parsed: URL;
  try { parsed = new URL(url); } catch { return 'TEST_DATABASE_URL is not a valid URL'; }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') return 'TEST_DATABASE_URL must be a postgres:// URL';
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return `TEST_DATABASE_URL host "${parsed.hostname}" is not loopback`;
  if (['host', 'hostaddr', 'port'].some((key) => parsed.searchParams.has(key))) return 'TEST_DATABASE_URL must not override the host or port with query parameters';
  return null;
}
const ENGINE = process.env.HOME_ALERT_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const AUTH_PORT = 54395, PORT = Number(process.env.STALE_CONFIRM_PORT ?? 8792), TLS_PORT = PORT + 1;
const APP = `http://127.0.0.1:${PORT}`, BASE = ENGINE === 'webkit' ? `https://localhost:${TLS_PORT}` : APP;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const note = (what: string, data: unknown) => { if (process.env.STALE_CONFIRM_OUT) appendFileSync(process.env.STALE_CONFIRM_OUT, JSON.stringify({ engine: ENGINE, what, data }) + '\n'); };
const env = {
  ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl,
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser, front: Server | undefined;
const problems: string[] = [];
const contexts: BrowserContext[] = [];

before(async () => {
  if (!databaseUrl) return;
  const refusal = disposableDatabaseProblem(databaseUrl, process.env.STALE_CONFIRM_DISPOSABLE_DB);
  if (refusal) throw new Error(`Refusing to run: ${refusal}`);
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1' && !existsSync('.next-account/BUILD_ID')) {
    const build = spawnSync('node_modules/.bin/next', ['build'], { env, stdio: 'inherit' });
    assert.equal(build.status, 0, 'next build with the test login settings failed');
  }
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(APP)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  if (ENGINE === 'webkit') {
    // WebKit keeps the Secure session cookie only on HTTPS.
    const dir = mkdtempSync(join(tmpdir(), 'stale-confirm-tls-'));
    assert.equal(spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' }).status, 0);
    front = createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (req, res) => {
      const upstream = request({ host: '127.0.0.1', port: PORT, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': `localhost:${TLS_PORT}` } }, (answer) => { res.writeHead(answer.statusCode!, answer.headers); answer.pipe(res); });
      upstream.on('error', () => res.destroy()); req.pipe(upstream);
    });
    await new Promise<void>((r) => front!.listen(TLS_PORT, '127.0.0.1', r));
  }
  browser = ENGINE === 'webkit' ? await webkit.launch() : await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close(); front?.closeAllConnections(); front?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGKILL'); } catch { /* gone */ } }
  await auth?.close(); await admin?.end();
});

type Who = { page: Page; context: BrowserContext };
function watch(page: Page) {
  // Linux WebKit reports a fetch that a reload cut off as "due to access control checks"; that is not a page error of the game.
  page.on('pageerror', (error) => { if (!(ENGINE === 'webkit' && /due to access control checks/.test(error.message))) problems.push(error.message); });
  page.on('dialog', (dialog) => void dialog.accept());
}
async function device(options: Parameters<Browser['newContext']>[0] = {}): Promise<Who> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block', viewport: { width: 1280, height: 800 }, locale: 'de-CH', ...options });
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  // Playwright's Linux WebKit loses a tab on the second full load after history.pushState (also on an empty page).
  if (ENGINE === 'webkit') await page.addInitScript('history.pushState = history.replaceState;');
  watch(page);
  return { page, context };
}
async function closeWelcome(page: Page) {
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const skipButton = page.getByRole('dialog').getByRole('button', { name: 'Überspringen' });
  try { await skipButton.waitFor({ timeout: 6000 }); await skipButton.click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click(); } catch { /* no tutorial */ }
}
async function register(page: Page, username: string, displayName: string) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(displayName);
  await page.getByLabel(/^Passwort \(mindestens/).fill('sicheres-passwort-9');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('sicheres-passwort-9');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcome(page);
}
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click();

// ---- synthetic game situations ----
type Kind = 'prestige' | 'abandon' | 'bestXI';
const PRESTIGE_READY = { hallOfFame: true, division: 15, highestDivision: 15 };
const BETWEEN_ROUNDS = { pendingNextRound: true, round: 1 };
const everyone = STAR_XI_PLAYERS.map((player) => player.id);
const SITUATION: Record<Kind, { season?: object; cup?: object; ownedIds?: string[] }> = {
  prestige: { season: PRESTIGE_READY }, abandon: { cup: BETWEEN_ROUNDS }, bestXI: { ownedIds: everyone },
};
const ACTION: Record<Kind, string> = { prestige: 'season-prestige', abandon: 'cup-abandon', bestXI: 'star-best-lineup' };

/** Puts a synthetic situation into the solo club of this page: before the game reads its save, on the next load only. */
async function seedSolo(page: Page, kind: Kind, waitUntil: 'networkidle' | 'load' = 'networkidle') {
  await page.addInitScript((key) => {
    const raw = sessionStorage.getItem('seed'); if (!raw) return; sessionStorage.removeItem('seed');
    const seed = JSON.parse(raw), save = JSON.parse(localStorage.getItem(key)!);
    Object.assign(save.features.seasonMode, seed.season ?? {}); Object.assign(save.features.cup, seed.cup ?? {}); if (seed.ownedIds) save.features.starXI.ownedIds = seed.ownedIds;
    save.goals = 123456; save.totalGoals = 123456; localStorage.setItem(key, JSON.stringify(save));
  }, SAVE_KEY);
  await page.evaluate((seed) => sessionStorage.setItem('seed', seed), JSON.stringify(SITUATION[kind]));
  await page.goto(BASE, { waitUntil }); await closeWelcome(page);
}
async function seedWorld(code: string, kind: Kind) {
  const [row] = await admin`select shared_features_json as f from coop_rooms where code = ${code}`;
  const features = JSON.parse(String(row.f)), seed = SITUATION[kind];
  features.seasonMode = { ...features.seasonMode, ...seed.season }; features.cup = { ...features.cup, ...seed.cup };
  if (seed.ownedIds) features.starXI = { ...features.starXI, ownedIds: seed.ownedIds };
  await admin`update coop_rooms set shared_features_json = ${JSON.stringify(features)}, shared_state_version = shared_state_version + 10 where code = ${code}`;
}
// A new world holds the column defaults and the clients still normalise and save it; wait until two reads agree.
async function stable(code: string) {
  let last = '';
  for (let i = 0; i < 30; i++) {
    const [raw] = await admin`select shared_features_json as f, shared_state_backup_json as b from coop_rooms where code = ${code}`;
    const now = String(raw.f) + String(raw.b).replace(/"lastSaved":\d+/, '');
    if (String(raw.f) !== '{}' && now === last) return;
    last = now; await new Promise((r) => setTimeout(r, 2000));
  }
}
async function createWorld(host: Who, hostName: string) {
  await host.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
  await host.page.getByRole('button', { name: 'Welt erstellen' }).click(); await host.page.waitForTimeout(2500);
  const [room] = await admin`select code from coop_rooms where host_name = ${hostName} limit 1`; assert.ok(room?.code);
  return String(room.code);
}
async function joinWorld(who: Who, code: string) {
  await who.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
  await who.page.getByPlaceholder('ABC123').fill(code); await who.page.getByPlaceholder('ABC123').press('Enter');
  await who.page.waitForFunction(() => !!document.querySelector('.coop-inline-room-bar'), null, { timeout: 15000 });
  await who.page.waitForTimeout(1500);
}
/** Host and guest in one live world, both with the situation in the solo club of the host and in the shared world. */
async function liveWorld(kind: Kind, tag: string) {
  const host = await device(), guest = await device();
  await register(host.page, `Host${tag}`, `Host ${tag}`); await register(guest.page, `Gast${tag}`, `Gast ${tag}`);
  await seedSolo(host.page, kind);
  const code = await createWorld(host, `Host ${tag}`); await joinWorld(guest, code); await stable(code);
  await seedWorld(code, kind);
  await host.page.waitForTimeout(3500);
  return { host, guest, code };
}
/**
 * The guest gives the seat up with the server's own request, from the guest's signed-in tab. On main a219ca7 the button
 * for it is hidden (app/styles/coop.css hides .coop-world-tools outside Home, known from #75), so no click can do it.
 */
async function guestLeaves(guest: Who, code: string) {
  await nav(guest.page, 'Club & Mehr');
  const buttonShown = await guest.page.getByRole('button', { name: 'Platz freigeben', exact: true }).first().isVisible();
  const status = await guest.page.evaluate(async (body) => {
    const playerId = localStorage.getItem('goalClickerPlayerIdV3');
    const response = await fetch('/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, playerId }) });
    return response.status;
  }, { action: 'leave-seat', code, protocol: MULTIPLAYER_PROTOCOL_VERSION });
  note('seat released', { buttonShown, status });
  assert.equal(status, 200, 'the server released the guest seat');
}
const hostIsWaiting = async (host: Who) => { await host.page.locator('.coop-mode-page h2').waitFor({ timeout: 45000 }); await host.page.waitForTimeout(1000); };

const dialogs = (page: Page) => page.locator('.prestige-dialog, [role="alertdialog"]');
async function open(page: Page, kind: Kind) {
  if (kind === 'prestige') {
    await page.getByText(/Prestige bereit/).first().waitFor({ state: 'attached', timeout: 20000 });
    await nav(page, 'Spiele'); await page.getByRole('button', { name: 'Prestige starten' }).first().click(); await page.locator('.prestige-dialog').waitFor();
  } else if (kind === 'abandon') {
    await nav(page, 'Spiele'); await page.getByRole('button', { name: 'Turnier aufgeben' }).first().click(); await page.getByRole('alertdialog').waitFor();
  } else {
    await nav(page, 'Kader'); await page.locator('.starxi-best-button').first().click(); await page.getByRole('alertdialog').waitFor();
  }
}
/** The player's next move: the dialog's own confirm button, if the dialog is still there. */
async function confirmIfStillAsked(page: Page, kind: Kind) {
  if (!(await dialogs(page).count())) return false;
  const name = kind === 'prestige' ? /Abstimmung starten|Prestige \d+ starten/ : kind === 'abandon' ? 'Turnier aufgeben' : /^Übernehmen/;
  // A label that does not match is a broken test, not a closed dialog: the click then fails.
  const button = dialogs(page).getByRole('button', { name });
  await button.click();
  return true;
}
/** Everything a confirmation could change in the solo club, as stored on this device. */
const solo = (page: Page) => page.evaluate((key) => {
  const s = JSON.parse(localStorage.getItem(key)!), f = s.features;
  return { goals: s.goals, totalGoals: s.totalGoals, upgrades: s.upgrades, prestigeCount: f.seasonMode.prestigeCount, division: f.seasonMode.division, hallOfFame: f.seasonMode.hallOfFame,
    cup: { active: f.cup.active, pendingNextRound: f.cup.pendingNextRound, round: f.cup.round }, owned: f.starXI.ownedIds.length, lineup: f.starXI.lineupIds.join(), bench: f.starXI.benchIds.join() };
}, SAVE_KEY);
async function world(code: string) {
  const [row] = await admin`select shared_coins::text as coins, shared_features_json as f, click_state_json as click from coop_rooms where code = ${code}`;
  const f = JSON.parse(String(row.f));
  return { coins: row.coins, prestigeCount: f.seasonMode?.prestigeCount, division: f.seasonMode?.division, vote: Boolean(JSON.parse(String(row.click) || '{}')._prestigeVote),
    cup: { active: f.cup?.active, pendingNextRound: f.cup?.pendingNextRound, round: f.cup?.round }, hallOfFame: f.seasonMode?.hallOfFame, lineup: (f.starXI?.lineupIds ?? []).join() };
}
function sentActions(page: Page, action: string) {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/multiplayer') && r.postDataJSON()?.action === action) sent.push(r.postData() ?? ''); });
  return sent;
}
const closeAll = async () => { while (contexts.length) await contexts.pop()!.close(); };

// ---- 1. opened in a live world, the world stops being live ----
for (const [kind, tag] of [['prestige', 'lp'], ['abandon', 'la'], ['bestXI', 'lx']] as const) {
  test(`${kind}: asked in the live world, the last other member leaves; the solo club stays as it is`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      const before = await solo(host.page), sent = sentActions(host.page, ACTION[kind]);
      await open(host.page, kind);
      await guestLeaves(guest, code); await hostIsWaiting(host);
      const confirmed = await confirmIfStillAsked(host.page, kind);
      await host.page.waitForTimeout(7000);
      const after = await solo(host.page);
      note(`live-to-waiting ${kind}`, { confirmed, sent: sent.length, before: { ...before, upgrades: undefined }, after: { ...after, upgrades: undefined } });
      assert.deepEqual(after, before, 'the solo club is unchanged');
      assert.equal(confirmed, false, 'the question about the world is closed');
      assert.equal(sent.length, 0);
    } finally { await closeAll(); }
  });
}

// A confirmation that is still unanswered when the world stops being live must not be repeatable on the solo club.
test('prestige: confirmed in the live world, unanswered while the last other member leaves; it cannot be repeated on the solo club', { skip }, async () => {
  try {
    const { host, guest, code } = await liveWorld('prestige', 'lh');
    const before = await solo(host.page), shared = await world(code), sent = sentActions(host.page, 'season-prestige');
    let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
    await host.page.route('**/api/multiplayer', async (route) => { if (route.request().postDataJSON()?.action !== 'season-prestige') return route.fallback(); await held; await route.abort('failed'); });
    await open(host.page, 'prestige');
    assert.equal(await confirmIfStillAsked(host.page, 'prestige'), true);
    // While the request is unanswered the host's page sends no tick; it learns of the departure once the request has failed.
    await guestLeaves(guest, code);
    release();
    await hostIsWaiting(host); await host.page.waitForTimeout(3000);
    const again = await confirmIfStillAsked(host.page, 'prestige');
    await host.page.waitForTimeout(7000);
    note('live-to-waiting unanswered prestige', { again, sent: sent.length });
    assert.deepEqual(await solo(host.page), before, 'the solo club is unchanged');
    assert.equal(again, false, 'the question about the world is closed');
    // The client resends an unanswered action by itself; every attempt is the same request.
    assert.equal(new Set(sent.map((body) => JSON.parse(body).requestId)).size, 1, 'one request id');
    assert.equal((await world(code)).prestigeCount, shared.prestigeCount);
  } finally { await closeAll(); }
});

// ---- 2. opened on the solo club, the stored world is restored behind the open dialog ----
for (const [kind, tag, partnerAway] of [['prestige', 'rp', false], ['prestige', 'ro', true], ['abandon', 'ra', false], ['bestXI', 'rx', false]] as const) {
  test(`${kind}: asked on the solo club, the co-op world is restored meanwhile${partnerAway ? ', partner offline' : ''}; the world stays as it is`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      if (partnerAway) {
        // The partner closed the game a while ago: a world Prestige then needs no vote and starts at once.
        await guest.context.close();
        await admin`update coop_rooms set guest_last_seen_at = ${new Date(Date.now() - 3_600_000).toISOString()} where code = ${code}`;
      }
      // A slow network on the next start: the question whether the stored world still has this seat is unanswered.
      let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
      await host.page.route('**/api/multiplayer?**', async (route) => { if (route.request().method() === 'GET') await held; await route.fallback(); });
      await host.page.goto(BASE, { waitUntil: 'domcontentloaded' }); await host.page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
      await host.page.waitForTimeout(1500);
      await open(host.page, kind);
      const before = await solo(host.page), shared = await world(code), sent = sentActions(host.page, ACTION[kind]);
      release();
      await host.page.locator('.coop-inline-room-bar').first().waitFor({ state: 'attached', timeout: 30000 }); await host.page.waitForTimeout(2500);
      const confirmed = await confirmIfStillAsked(host.page, kind);
      await host.page.waitForTimeout(7000);
      const after = await solo(host.page), sharedAfter = await world(code);
      note(`solo-to-world ${kind}${partnerAway ? ' partner offline' : ''}`, { confirmed, sent: sent.length, shared, sharedAfter });
      assert.equal(sent.length, 0, 'nothing is sent to the shared world');
      assert.deepEqual(sharedAfter, shared, 'the shared world is unchanged');
      assert.deepEqual(after, before, 'the solo club is unchanged');
      assert.equal(confirmed, false, 'the question about the solo club is closed');
    } finally { await closeAll(); }
  });
}

// ---- 3. the same game is still on screen: confirm and cancel keep working ----
for (const [kind, tag] of [['prestige', 'vp'], ['abandon', 'va'], ['bestXI', 'vx']] as const) {
  test(`${kind}: valid confirmation and cancellation in the same live world`, { skip }, async () => {
    try {
      const { host, code } = await liveWorld(kind, tag);
      const own = await solo(host.page), shared = await world(code), sent = sentActions(host.page, ACTION[kind]);
      await open(host.page, kind);
      await dialogs(host.page).getByRole('button', { name: 'Abbrechen' }).click();
      await host.page.waitForTimeout(2000);
      assert.equal(await dialogs(host.page).count(), 0); assert.equal(sent.length, 0); assert.deepEqual(await world(code), shared);
      await open(host.page, kind);
      // Several ticks arrive behind the open dialog: it stays open.
      await host.page.waitForTimeout(5000);
      assert.equal(await confirmIfStillAsked(host.page, kind), true, 'the dialog is still open');
      await host.page.waitForTimeout(5000);
      assert.equal(sent.length, 1, 'sent once to the world');
      if (kind === 'prestige') assert.equal((await world(code)).vote, true, 'the partner is online, so a vote opens');
      if (kind === 'abandon') assert.equal((await world(code)).cup.pendingNextRound, false);
      if (kind === 'bestXI') assert.notEqual((await world(code)).lineup, shared.lineup);
      assert.deepEqual(await solo(host.page), own, 'the solo club is unchanged');
    } finally { await closeAll(); }
  });
  test(`${kind}: valid confirmation and cancellation on the solo club`, { skip }, async () => {
    try {
      const host = await device();
      await register(host.page, `Solo${tag}`, `Solo ${tag}`); await seedSolo(host.page, kind);
      const before = await solo(host.page);
      await open(host.page, kind);
      await dialogs(host.page).getByRole('button', { name: 'Abbrechen' }).click();
      await host.page.waitForTimeout(7000);
      assert.deepEqual(await solo(host.page), before, 'cancelling changes nothing');
      await open(host.page, kind);
      assert.equal(await confirmIfStillAsked(host.page, kind), true);
      await host.page.waitForTimeout(7000);
      const after = await solo(host.page);
      if (kind === 'prestige') assert.equal(after.prestigeCount, before.prestigeCount + 1);
      if (kind === 'abandon') assert.equal(after.cup.pendingNextRound, false);
      if (kind === 'bestXI') assert.notEqual(after.lineup, before.lineup);
    } finally { await closeAll(); }
  });
}

// ---- 4. another tab signs out and into another account behind the open dialog ----
for (const [kind, tag] of [['prestige', 'ap'], ['abandon', 'aa'], ['bestXI', 'ax']] as const) {
  test(`${kind}: asked by one account, another account signs in in a second tab; nothing of the first reaches it`, { skip }, async () => {
    try {
      const first = await device();
      await register(first.page, `Alt${tag}`, `Alt ${tag}`); await seedSolo(first.page, kind);
      await open(first.page, kind);
      const second = await first.context.newPage();
      await second.addInitScript('globalThis.__name = (fn) => fn;'); watch(second);
      await second.goto(BASE, { waitUntil: 'networkidle' });
      await second.getByRole('button', { name: /^Konto von / }).click();
      await second.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: 'Abmelden' }).click();
      await second.getByRole('tab', { name: 'Konto erstellen' }).waitFor();
      await register(second, `Neu${tag}`, `Neu ${tag}`);
      await second.waitForTimeout(7000);
      const theirs = await solo(second);
      assert.notEqual(theirs.goals, 123456);
      await first.page.bringToFront();
      // The first tab may have reloaded or signed out by itself; if it still asks, the player confirms.
      let confirmed = false;
      try { confirmed = await confirmIfStillAsked(first.page, kind); } catch { /* the tab reloaded under the click */ }
      await first.page.waitForTimeout(8000);
      const after = await solo(second);
      const rows = await admin`select p.username_key, c.save_json from cloud_saves c join profiles p on p.user_id = c.user_id where p.username_key = ${`neu${tag}`}`;
      const cloud = rows[0] ? String(rows[0].save_json) : '';
      note(`account-switch ${kind}`, { confirmed, theirs: { ...theirs, upgrades: undefined }, after: { ...after, upgrades: undefined }, cloudBytes: cloud.length });
      assert.equal(after.goals === 123456 || after.totalGoals === 123456, false, 'the other account does not hold the first club');
      assert.equal(after.prestigeCount, theirs.prestigeCount); assert.equal(after.lineup, theirs.lineup); assert.deepEqual(after.cup, theirs.cup);
      assert.ok(!cloud.includes('"totalGoals":123456'), 'the cloud save of the other account does not hold the first club');
    } finally { await closeAll(); }
  });
}

// ---- 5. account, membership and seat transitions behind an open dialog ----
const PASSWORD = 'sicheres-passwort-9';
async function signIn(page: Page, username: string) {
  await page.getByRole('tab', { name: 'Konto erstellen' }).waitFor();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  // In a restored live world the ball has another name, so wait for the signed-in account button.
  await page.getByRole('button', { name: /^Konto von / }).waitFor();
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: /^Konto von / }).click();
  await page.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('tab', { name: 'Konto erstellen' }).waitFor();
}
async function secondTab(context: BrowserContext) {
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  if (ENGINE === 'webkit') await page.addInitScript('history.pushState = history.replaceState;');
  watch(page);
  return page;
}
const post = (page: Page, body: Record<string, unknown>) => page.evaluate(async (payload) => {
  const playerId = localStorage.getItem('goalClickerPlayerIdV3');
  const response = await fetch('/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ playerId, ...payload }) });
  return response.status;
}, { protocol: MULTIPLAYER_PROTOCOL_VERSION, ...body });

// A second device of the same account takes over the account's player ID shortly after start. That changes nothing in
// the solo club, so a question asked meanwhile stays open.
for (const [kind, tag] of [['prestige', 'ip'], ['abandon', 'ia'], ['bestXI', 'ix']] as const) {
  test(`${kind}: asked on the solo club before the account's player ID arrives; the question stays`, { skip }, async () => {
    try {
      const first = await device();
      await register(first.page, `Ger${tag}`, `Ger ${tag}`);
      const second = await device();
      let release = () => {}; let held = new Promise<void>((resolve) => { release = resolve; });
      const links: string[] = [];
      // Only the player ID link of this device (the gate's own sign-in request has an empty body).
      await second.page.route('**/api/account', async (route) => { if (route.request().postData()?.includes('playerId')) { links.push(route.request().postData()!); await held; } await route.fallback().catch(() => {}); });
      await second.page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await signIn(second.page, `Ger${tag}`); await closeWelcome(second.page);
      // The held request keeps the network busy, so this load only waits for the page itself.
      await seedSolo(second.page, kind, 'load');
      await open(second.page, kind);
      const before = await solo(second.page), oldId = await second.page.evaluate(() => localStorage.getItem('goalClickerPlayerIdV3'));
      release(); held = Promise.resolve();
      await second.page.waitForFunction((id) => localStorage.getItem('goalClickerPlayerIdV3') !== id, oldId, { timeout: 15000 });
      await second.page.waitForTimeout(1500);
      const stillOpen = await dialogs(second.page).count();
      note(`player-id adoption ${kind}`, { links: links.length, stillOpen });
      assert.deepEqual(await solo(second.page), before);
      assert.equal(stillOpen, 1, 'the question about the solo club is still there');
      await confirmIfStillAsked(second.page, kind);
      await second.page.waitForTimeout(7000);
      const after = await solo(second.page);
      if (kind === 'prestige') assert.equal(after.prestigeCount, before.prestigeCount + 1);
      if (kind === 'abandon') assert.equal(after.cup.pendingNextRound, false);
      if (kind === 'bestXI') assert.notEqual(after.lineup, before.lineup);
    } finally { await closeAll(); }
  });
}

// The dialog is the guest's here; the host removes the seat and the guest joins again with the same code.
for (const [kind, tag] of [['prestige', 'kp'], ['abandon', 'ka'], ['bestXI', 'kx']] as const) {
  test(`${kind}: the seat is removed behind the open dialog; confirming is refused once and nothing changes`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      await guest.page.waitForTimeout(3000);
      const own = await solo(guest.page), sent = sentActions(guest.page, ACTION[kind]);
      await open(guest.page, kind);
      assert.equal(await post(host.page, { action: 'kick', code, targetRole: 'guest', force: true }), 200);
      await guest.page.waitForTimeout(4000);
      const shared = await world(code);
      const confirmed = await confirmIfStillAsked(guest.page, kind);
      await guest.page.waitForTimeout(6000);
      note(`seat removed ${kind}`, { confirmed, sent: sent.length, dialogs: await dialogs(guest.page).count() });
      assert.ok(sent.length <= 1, 'no duplicate request');
      assert.deepEqual(await world(code), shared, 'the world is unchanged');
      assert.deepEqual(await solo(guest.page), own, 'the solo club is unchanged');
    } finally { await closeAll(); }
  });
  test(`${kind}: the seat is removed and taken again with the same code; the dialog then answers that same world`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, `${tag}r`);
      await guest.page.waitForTimeout(3000);
      const own = await solo(guest.page), sent = sentActions(guest.page, ACTION[kind]);
      await open(guest.page, kind);
      assert.equal(await post(host.page, { action: 'kick', code, targetRole: 'guest', force: true }), 200);
      await guest.page.waitForTimeout(2500);
      assert.equal(await post(guest.page, { action: 'join', code, nickname: `Gast ${tag}r` }), 200);
      await guest.page.waitForTimeout(4000);
      const stillOpen = await dialogs(guest.page).count();
      const confirmed = await confirmIfStillAsked(guest.page, kind);
      await guest.page.waitForTimeout(5000);
      note(`seat rejoined ${kind}`, { stillOpen, confirmed, sent: sent.length });
      assert.equal(new Set(sent.map((body) => JSON.parse(body).code)).size <= 1, true);
      assert.ok(sent.length <= 1, 'no duplicate request');
      assert.deepEqual(await solo(guest.page), own, 'the solo club is unchanged');
    } finally { await closeAll(); }
  });
}

// The last other member leaves and comes back: once the page has shown the waiting room, the old question is gone.
for (const [kind, tag] of [['prestige', 'ab'], ['abandon', 'bb'], ['bestXI', 'xb']] as const) {
  test(`${kind}: live, waiting room, live again; the old question does not come back`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      const own = await solo(host.page), sent = sentActions(host.page, ACTION[kind]);
      await open(host.page, kind);
      await guestLeaves(guest, code); await hostIsWaiting(host);
      assert.equal(await post(guest.page, { action: 'join', code, nickname: `Gast ${tag}` }), 200);
      await host.page.locator('.coop-inline-room-bar').first().waitFor({ state: 'attached', timeout: 30000 }); await host.page.waitForTimeout(2500);
      assert.equal(await dialogs(host.page).count(), 0);
      assert.equal(sent.length, 0); assert.deepEqual(await solo(host.page), own);
    } finally { await closeAll(); }
  });
}

test('prestige: the world starts a new Prestige generation before the open dialog learns it; the server refuses the old one', { skip }, async () => {
  try {
    const { host, code } = await liveWorld('prestige', 'gp');
    const own = await solo(host.page), sent = sentActions(host.page, 'season-prestige');
    await open(host.page, 'prestige');
    // From here on the page hears nothing from ticks, as with a stalled connection.
    await host.page.route('**/api/multiplayer', async (route) => { if (route.request().postDataJSON()?.action === 'tick') return route.abort('failed'); return route.fallback(); });
    await host.page.waitForTimeout(2000);
    const [row] = await admin`select shared_features_json as f from coop_rooms where code = ${code}`;
    const features = JSON.parse(String(row.f)); features.seasonMode.prestigeCount += 1;
    await admin`update coop_rooms set shared_features_json = ${JSON.stringify(features)}, shared_state_version = shared_state_version + 10 where code = ${code}`;
    const shared = await world(code);
    assert.equal(await confirmIfStillAsked(host.page, 'prestige'), true);
    await host.page.waitForTimeout(5000);
    assert.equal(sent.length, 1);
    assert.equal((await world(code)).prestigeCount, shared.prestigeCount); assert.equal((await world(code)).vote, false);
    assert.deepEqual(await solo(host.page), own);
  } finally { await closeAll(); }
});

test('prestige: the host deletes the world behind the guest\'s open dialog; confirming is refused once and nothing changes', { skip }, async () => {
  try {
    const { host, guest, code } = await liveWorld('prestige', 'dp');
    await guest.page.waitForTimeout(3000);
    const own = await solo(guest.page), sent = sentActions(guest.page, 'season-prestige');
    await open(guest.page, 'prestige');
    assert.equal(await post(host.page, { action: 'delete', code }), 200);
    await guest.page.waitForTimeout(4000);
    const confirmed = await confirmIfStillAsked(guest.page, 'prestige');
    await guest.page.waitForTimeout(6000);
    note('world deleted prestige', { confirmed, sent: sent.length });
    assert.ok(sent.length <= 1, 'no duplicate request');
    assert.deepEqual(await solo(guest.page), own, 'the solo club is unchanged');
  } finally { await closeAll(); }
});

// A guest's dialog, then a login in a second tab takes the guest club into a new account.
for (const [kind, tag] of [['prestige', 'qp'], ['abandon', 'qa'], ['bestXI', 'qx']] as const) {
  test(`${kind}: asked as a guest, the club moves into an account in a second tab; the account's club stays as it is`, { skip }, async () => {
    try {
      const first = await device();
      await first.page.goto(BASE, { waitUntil: 'networkidle' });
      await first.page.getByRole('button', { name: 'Als Gast fortfahren' }).click(); await closeWelcome(first.page);
      await seedSolo(first.page, kind);
      await open(first.page, kind);
      const second = await secondTab(first.context);
      await second.goto(BASE, { waitUntil: 'networkidle' });
      // The second tab is a guest too until its player chooses to sign in.
      await second.evaluate(() => localStorage.removeItem('goalClickerGuestModeV1'));
      await register(second, `Gst${tag}`, `Gst ${tag}`);
      await second.waitForTimeout(7000);
      const theirs = await solo(second);
      await first.page.bringToFront();
      let confirmed = false;
      try { confirmed = await confirmIfStillAsked(first.page, kind); } catch { /* the tab reloaded under the click */ }
      await first.page.waitForTimeout(8000);
      const after = await solo(second);
      note(`guest-to-account ${kind}`, { confirmed, theirs: { ...theirs, upgrades: undefined }, after: { ...after, upgrades: undefined } });
      assert.equal(after.prestigeCount, theirs.prestigeCount); assert.equal(after.goals, theirs.goals); assert.equal(after.lineup, theirs.lineup); assert.deepEqual(after.cup, theirs.cup);
    } finally { await closeAll(); }
  });
}

// Account A has a live world dialog open; a second tab of the same browser changes the login quickly.
for (const [kind, tag] of [['prestige', 'wp'], ['abandon', 'wa'], ['bestXI', 'wx']] as const) {
  for (const back of [false, true]) {
    test(`${kind}: live world dialog, the login changes ${back ? 'to another account and back' : 'to another account'} in a second tab`, { skip }, async () => {
      const run = `${tag}${back ? 'z' : 'y'}`;
      try {
        const { host, code } = await liveWorld(kind, run);
        await open(host.page, kind);
        const sent = sentActions(host.page, ACTION[kind]), answers: string[] = [];
        const isAsked = (request: import('playwright-core').Request) => !!request.postData()?.includes(`"action":"${ACTION[kind]}"`);
        host.page.on('requestfailed', (request) => { if (isAsked(request)) answers.push(`failed ${request.failure()?.errorText}`); });
        host.page.on('response', (response) => { if (isAsked(response.request())) { answers.push(String(response.status())); void response.json().then((body) => answers.push(String(body.errorCode ?? body.error ?? 'ok'))).catch(() => {}); } });
        const second = await secondTab(host.context);
        await second.goto(BASE, { waitUntil: 'networkidle' });
        await second.getByRole('button', { name: /^Konto von / }).waitFor();
        await signOut(second);
        await register(second, `Zwei${run}`, `Zwei ${run}`);
        await second.waitForTimeout(3000);
        const theirs = await solo(second);
        if (back) { await signOut(second); await signIn(second, `Host${run}`); await second.waitForTimeout(3000); }
        const shared = await world(code), mine = await solo(second);
        await host.page.bringToFront();
        let confirmed = false;
        try { confirmed = await confirmIfStillAsked(host.page, kind); } catch { /* the tab reloaded under the click */ }
        await host.page.waitForTimeout(8000);
        const sharedAfter = await world(code), after = await solo(second);
        note(`live login change ${kind}${back ? ' and back' : ''}`, { confirmed, sent: sent.length, answers, worldChanged: JSON.stringify(shared) !== JSON.stringify(sharedAfter) });
        assert.ok(sent.length <= 1, 'no duplicate request');
        assert.equal(after.prestigeCount, mine.prestigeCount); assert.equal(after.lineup, mine.lineup); assert.deepEqual(after.cup, mine.cup);
        // While another account holds the session nothing may reach the first account's world.
        if (!back) assert.deepEqual(sharedAfter, shared, 'the first account\'s world is unchanged');
        assert.equal(theirs.prestigeCount, 0);
      } finally { await closeAll(); }
    });
  }
}

// ---- 6. where the focus is, keyboard and touch ----
/** Opens the dialog with the keyboard and returns the control that opened it. */
async function openByKeyboard(page: Page, kind: Kind) {
  if (kind === 'prestige') await page.getByText(/Prestige bereit/).first().waitFor({ state: 'attached', timeout: 20000 });
  await nav(page, kind === 'bestXI' ? 'Kader' : 'Spiele');
  const trigger = kind === 'prestige' ? page.getByRole('button', { name: 'Prestige starten' }).first() : kind === 'abandon' ? page.getByRole('button', { name: 'Turnier aufgeben' }).first() : page.locator('.starxi-best-button').first();
  await trigger.focus(); await page.keyboard.press('Enter');
  await dialogs(page).first().waitFor();
  return trigger;
}
const focusInfo = (page: Page) => page.evaluate(() => {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body) return { where: 'body', name: '', visible: false };
  const box = active.getBoundingClientRect();
  return { where: active.tagName.toLowerCase(), name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim().slice(0, 50), visible: box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight };
});
for (const [kind, tag] of [['prestige', 'fp'], ['abandon', 'fa'], ['bestXI', 'fx']] as const) {
  test(`${kind}: focus is on something visible after the dialog closes because the live world ended`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      await openByKeyboard(host.page, kind);
      await guestLeaves(guest, code); await hostIsWaiting(host);
      const focus = await focusInfo(host.page);
      note(`focus live-to-waiting ${kind}`, focus);
      assert.equal(await dialogs(host.page).count(), 0);
      assert.ok(focus.where !== 'body' && focus.visible, `focus after the stale dialog closed: ${JSON.stringify(focus)}`);
    } finally { await closeAll(); }
  });
  test(`${kind}: focus is on something visible after the dialog closes because the world was restored`, { skip }, async () => {
    try {
      const { host } = await liveWorld(kind, `${tag}r`);
      let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
      await host.page.route('**/api/multiplayer?**', async (route) => { if (route.request().method() === 'GET') await held; await route.fallback(); });
      await host.page.goto(BASE, { waitUntil: 'domcontentloaded' }); await host.page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
      await host.page.waitForTimeout(1500);
      await openByKeyboard(host.page, kind);
      release();
      await host.page.locator('.coop-inline-room-bar').first().waitFor({ state: 'attached', timeout: 30000 }); await host.page.waitForTimeout(2500);
      const focus = await focusInfo(host.page);
      note(`focus solo-to-world ${kind}`, focus);
      assert.equal(await dialogs(host.page).count(), 0);
      assert.ok(focus.where !== 'body' && focus.visible, `focus after the stale dialog closed: ${JSON.stringify(focus)}`);
    } finally { await closeAll(); }
  });
}

// The page may be scrolled down to the button that asked; the heading that takes the focus has to come into view.
for (const [kind, tag] of [['prestige', 'sp'], ['abandon', 'sa'], ['bestXI', 'sx']] as const) {
  test(`${kind}: on a small phone the focused heading is on screen after the live world ended`, { skip }, async () => {
    try {
      const { host, guest, code } = await liveWorld(kind, tag);
      await host.page.setViewportSize({ width: 390, height: 500 });
      await openByKeyboard(host.page, kind);
      const scrolled = await host.page.evaluate(() => Math.round(scrollY));
      await guestLeaves(guest, code); await hostIsWaiting(host);
      const focus = await focusInfo(host.page);
      const uncovered = await host.page.evaluate(() => { const active = document.activeElement!, box = active.getBoundingClientRect(); const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2); return !!top && active.contains(top); });
      note(`focus small phone ${kind}`, { ...focus, scrolled, uncovered });
      assert.ok(focus.where === 'h2' && focus.visible && uncovered, `focus after the stale dialog closed: ${JSON.stringify({ ...focus, uncovered })}`);
    } finally { await closeAll(); }
  });
}

const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
// 200 % text is a simulation (font size tokens and rules doubled), not iOS Dynamic Type (as in prestige-focus.test.ts).
async function enlargeText(page: Page, factor: number) {
  await page.addStyleTag({ content: `html:root{${Object.entries(TOKENS).map(([name, size]) => `--text-${name}:${size * factor}px !important;`).join('')}}` });
  await page.evaluate((f) => { const walk = (rules: CSSRuleList) => { for (const rule of Array.from(rules)) { const styled = rule as CSSStyleRule & { cssRules?: CSSRuleList }; if (styled.style && /^[\d.]+px$/.test(styled.style.fontSize)) styled.style.fontSize = `${parseFloat(styled.style.fontSize) * f}px`; if (styled.cssRules) walk(styled.cssRules); } }; for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* cross origin */ } } }, factor);
}
/** What of the open dialog is outside the screen, and how large its two actions are once scrolled to. */
async function measureDialog(page: Page, width: number, height: number) {
  const panel = dialogs(page).first();
  const frame = await panel.evaluate((el, screen) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: screen.width, height: screen.height, layoutWidth: innerWidth, pageWidth: document.documentElement.scrollWidth, sideScroll: el.scrollWidth - el.clientWidth }; }, { width, height });
  const actions = [];
  for (const button of await panel.locator('.confirm-dialog-actions button').all()) {
    await button.scrollIntoViewIfNeeded();
    actions.push(await button.evaluate((el, screen) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { name: (el.textContent ?? '').trim(), w: Math.round(r.width), h: Math.round(r.height), onScreen: r.left >= -0.5 && r.right <= screen.width + 0.5 && r.top >= -0.5 && r.bottom <= screen.height + 0.5, uncovered: !!top && el.contains(top) }; }, { width, height }));
  }
  const fits = frame.left >= 0 && frame.right <= frame.width && frame.top >= 0 && frame.bottom <= frame.height && frame.sideScroll <= 1;
  return { fits, frame, actions };
}
for (const [width, height, tag] of [[320, 568, 'va'], [390, 844, 'vb'], [844, 390, 'vc']] as const) {
  test(`dialogs by keyboard and touch at ${width}x${height}`, { skip }, async () => {
    try {
      const who = await device({ viewport: { width, height }, hasTouch: true, ...(ENGINE === 'chromium' ? { isMobile: true } : {}) });
      await register(who.page, `Maske${tag}`, `Maske ${tag}`);
      for (const kind of ['prestige', 'abandon', 'bestXI'] as const) {
        await seedSolo(who.page, kind);
        const before = await solo(who.page), sent = sentActions(who.page, ACTION[kind]);
        // Keyboard: Escape and the focused cancel button close it and give the focus back to the opener.
        for (const close of ['Escape', 'Enter'] as const) {
          const trigger = await openByKeyboard(who.page, kind);
          if (close === 'Enter') await dialogs(who.page).getByRole('button', { name: 'Abbrechen' }).focus();
          await who.page.keyboard.press(close);
          await dialogs(who.page).first().waitFor({ state: 'detached' });
          assert.ok(await trigger.evaluate((el) => document.activeElement === el), `${kind}: focus returns to the opener after ${close}`);
        }
        // Touch: the cancel button and the dimmed area beside the dialog.
        await open(who.page, kind); await dialogs(who.page).getByRole('button', { name: 'Abbrechen' }).tap();
        await dialogs(who.page).first().waitFor({ state: 'detached' });
        await open(who.page, kind); await who.page.touchscreen.tap(6, 6);
        await dialogs(who.page).first().waitFor({ state: 'detached' });
        await open(who.page, kind);
        const normal = await measureDialog(who.page, width, height);
        await enlargeText(who.page, 2); await who.page.waitForTimeout(400);
        const large = await measureDialog(who.page, width, height);
        note(`layout ${width}x${height} ${kind}`, { normal, large });
        await who.page.keyboard.press('Escape'); await dialogs(who.page).first().waitFor({ state: 'detached' });
        assert.equal(sent.length, 0); assert.deepEqual(await solo(who.page), before, 'dismissing changes nothing');
      }
    } finally { await closeAll(); }
  });
}

// ---- 7. which world controls a player can actually reach (recorded, so reports do not call a hidden one reachable) ----
const coopControls = (page: Page) => page.evaluate(() => {
  const shown = new Set<string>(), hidden = new Set<string>();
  for (const button of document.querySelectorAll<HTMLButtonElement>('button')) {
    if (!button.closest('[class*="coop"]')) continue;
    const name = (button.getAttribute('aria-label') ?? button.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!/freigeben|entfernen|verlassen|löschen|einladen|kopieren|verwalten|speichern/i.test(name)) continue;
    (button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden' ? shown : hidden).add(name);
  }
  return { shown: [...shown].sort(), hiddenOnly: [...hidden].filter((name) => !shown.has(name)).sort() };
});
test('world controls: which are shown on which page in a live world', { skip }, async () => {
  try {
    const { host, guest } = await liveWorld('bestXI', 'ctl');
    await guest.page.waitForTimeout(3000);
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      for (const [role, who] of [['host', host], ['guest', guest]] as const) {
        await who.page.setViewportSize({ width, height });
        for (const section of width > 900 ? ['Home', 'Spiele', 'Kader', 'Club & Mehr'] : ['Home', 'Spiele', 'Kader', 'Club']) {
          await who.page.getByRole('button', { name: new RegExp(`^${section}`) }).first().click(); await who.page.waitForTimeout(600);
          note(`controls ${role} ${width} ${section}`, await coopControls(who.page));
        }
        const manage = who.page.getByRole('button', { name: 'Welt verwalten' }).first();
        if (await manage.isVisible()) { await manage.click(); await who.page.waitForTimeout(800); note(`controls ${role} ${width} after manage`, await coopControls(who.page)); }
      }
    }
  } finally { await closeAll(); }
});

test('no page errors during the dialog cases', { skip }, () => { assert.deepEqual(problems, []); });
