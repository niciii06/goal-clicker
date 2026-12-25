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
async function device(): Promise<Who> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block', viewport: { width: 1280, height: 800 }, locale: 'de-CH' });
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
async function seedSolo(page: Page, kind: Kind) {
  await page.addInitScript((key) => {
    const raw = sessionStorage.getItem('seed'); if (!raw) return; sessionStorage.removeItem('seed');
    const seed = JSON.parse(raw), save = JSON.parse(localStorage.getItem(key)!);
    Object.assign(save.features.seasonMode, seed.season ?? {}); Object.assign(save.features.cup, seed.cup ?? {}); if (seed.ownedIds) save.features.starXI.ownedIds = seed.ownedIds;
    save.goals = 123456; save.totalGoals = 123456; localStorage.setItem(key, JSON.stringify(save));
  }, SAVE_KEY);
  await page.evaluate((seed) => sessionStorage.setItem('seed', seed), JSON.stringify(SITUATION[kind]));
  await page.goto(BASE, { waitUntil: 'networkidle' }); await closeWelcome(page);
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

test('no page errors during the dialog cases', { skip }, () => { assert.deepEqual(problems, []); });
