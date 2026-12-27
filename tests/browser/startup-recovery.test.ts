// Startup recovery (Notion: Startbildschirm mit springendem Fussball): a session, profile or save check that never answers must end in the retry view, never in the bouncing ball for ever, and never open the game without a verified sign in.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/startup-recovery.test.ts
// It uses the stand-in for Neon Auth and an empty scratch database like tests/browser/account.test.ts, and builds its own copy into
// .next-account. Every answer is simulated in the browser (route mocks and a fake clock), no real account or network is involved.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54396, PORT = Number(process.env.STARTUP_PORT ?? 8795), BASE = `http://127.0.0.1:${PORT}`;
const env = {
  ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl,
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;
const problems: string[] = [];

before(async () => {
  if (!databaseUrl) return;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1') {
    const build = spawnSync('node_modules/.bin/next', ['build'], { env, stdio: 'inherit' });
    assert.equal(build.status, 0, 'next build with the test login settings failed');
  }
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid); } catch { /* gone */ } }
  await auth?.close(); await admin?.end();
});

const PHONE = { name: 'phone 390', width: 390, height: 844, touch: true };
async function device(viewport: typeof PHONE, scheme: 'light' | 'dark'): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: 'de-CH', colorScheme: scheme, ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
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
const SAVE = 'goalClickerSiteSaveV3';
/** The save without its time stamp, which the running game rewrites when its page closes. */
const content = (raw: string | null) => { const save = JSON.parse(raw ?? '{}'); delete save.lastSaved; return save; };
const hang = (page: Page, pattern: string | RegExp) => page.route(pattern, () => { /* never answered */ });
const retryView = (page: Page) => page.getByRole('button', { name: 'Erneut versuchen' });
/** Runs the page's timers forward in steps so a 20 to 45 second timeout passes in a moment. */
async function pass(page: Page, ms: number) { for (let done = 0; done < ms; done += 1000) { await page.clock.runFor(Math.min(1000, ms - done)); await page.waitForTimeout(120); } }

// ---- measurement helpers: every request of the page is counted with method, path, start, end and outcome (no headers, cookies or bodies) ----
type Hit = { method: string; path: string; t0: number; t1: number | null; outcome: string };
const TRACK = `(() => { const real = window.fetch.bind(window); window.__hits = [];
  window.fetch = (input, init) => { const url = new URL(typeof input === 'string' ? input : input instanceof Request ? input.url : String(input), location.href);
    const method = String((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const hit = { method, path: url.pathname, t0: Date.now(), t1: null, outcome: 'pending' }; window.__hits.push(hit);
    return real(input, init).then((r) => { hit.t1 = Date.now(); hit.outcome = String(r.status); return r; }, (e) => { hit.t1 = Date.now(); hit.outcome = e && e.name === 'AbortError' ? 'abort' : 'error'; throw e; }); }; })();`;
const hitsOf = (page: Page) => page.evaluate(() => (window as unknown as { __hits: Hit[] }).__hits);
const countOf = async (page: Page, method: string, path: string) => (await hitsOf(page)).filter((hit) => hit.method === method && hit.path === path).length;
const lastHit = async (page: Page, method: string, path: string) => (await hitsOf(page)).filter((hit) => hit.method === method && hit.path === path).at(-1)!;
const fakeNow = (page: Page) => page.evaluate(() => Date.now());
/** A signed in page with fake timers and the request counter; the running game of the registering page is closed first. */
async function trackedPage(context: BrowserContext, fakeClock = true) {
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
  if (fakeClock) await page.clock.install();
  await page.addInitScript(TRACK);
  return page;
}
/** Runs the fake clock in one second steps until the target shows; returns how long (fake time) after the given request started. */
async function stepUntil(page: Page, target: ReturnType<Page['locator']>, since: Hit, limitMs: number) {
  for (let done = 0; done < limitMs; done += 1000) {
    await page.clock.runFor(1000); await page.waitForTimeout(120);
    if (await target.count()) return (await fakeNow(page)) - since.t0;
  }
  throw new Error(`the view did not show within ${limitMs} ms of fake time`);
}
const CHAIN = [['POST', '/api/account'], ['GET', '/api/profile'], ['GET', '/api/save']] as const;
async function registered(username: string, displayName: string) {
  const { page, context } = await device(PHONE, 'light');
  await register(page, username, displayName);
  await page.getByRole('button', { name: 'Fussball anklicken' }).click();
  await page.waitForTimeout(3500);
  const saved = await page.evaluate((key) => localStorage.getItem(key), SAVE);
  assert.ok(saved, 'the player has a local save');
  await page.close(); // the running game would keep saving; the start under test must be the only writer
  return { context, saved: saved! };
}
const LOGIN_TAB = (page: Page) => page.getByRole('tab', { name: 'Konto erstellen' });

test('each stalled start request ends in the retry view after ITS OWN time limit, measured from that request; retry hits it again, the local save never changes', { skip }, async () => {
  const { context, saved: first } = await registered('StartR1', 'Start R1');
  let saved = first; // the baseline of the next case: a case that ends in an open game lets that game save once more
  for (const [k, label, limit] of [[0, 'account', 20000], [1, 'profile', 20000], [2, 'save', 45000]] as const) {
    const [method, path] = CHAIN[k];
    const fresh = await trackedPage(context);
    const pattern = `**${path}`;
    await fresh.route(pattern, (route) => route.request().method() === method ? undefined : route.continue()); // this method never answers, the rest does
    await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
    await fresh.waitForSelector('.account-boot-ball');
    // Attempts 1 and 2 stall (the route still hangs), attempt 3 is answered.
    for (const attempt of [1, 2]) {
      await fresh.waitForFunction(([m, p, n]) => (window as unknown as { __hits: Hit[] }).__hits.filter((hit) => hit.method === m && hit.path === p).length === n, [method, path, attempt] as const);
      const stalled = await lastHit(fresh, method, path);
      assert.equal(stalled.outcome, 'pending', `${label} attempt ${attempt}: the stalled request is in flight`);
      if (attempt === 1) {
        const status = fresh.locator('.account-boot-status');
        await pass(fresh, 9000);
        assert.match(await status.innerText(), /dauert länger/, `${label}: the page says it is slow`);
        assert.equal(await status.evaluate((el) => el.getAttribute('role') === 'status' && el.closest('[aria-busy="true"]') === null), true, `${label}: polite live region without a busy ancestor`);
      }
      const elapsed = await stepUntil(fresh, retryView(fresh), stalled, limit + 3000);
      const ended = await lastHit(fresh, method, path);
      assert.equal(ended.outcome, 'abort', `${label} attempt ${attempt}: this very request was aborted`);
      assert.ok(ended.t1! - ended.t0 >= limit - 100 && ended.t1! - ended.t0 < limit + 1000, `${label} attempt ${attempt}: aborted ${ended.t1! - ended.t0} ms after it started (limit ${limit})`);
      assert.ok(elapsed >= limit - 100 && elapsed <= limit + 2000, `${label} attempt ${attempt}: the retry view showed ${elapsed} ms after that request started (limit ${limit})`);
      assert.equal(await fresh.getByRole('heading', { name: 'Keine Verbindung' }).count(), 1);
      assert.equal(await fresh.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${label}: the game never opens by itself`);
      // Hit counts per method and path: everything before the stalled request was reached each time, nothing behind it.
      for (const [i, [m, p]] of CHAIN.entries()) assert.equal(await countOf(fresh, m, p), i <= k ? attempt : 0, `${label} attempt ${attempt}: ${m} ${p} hit count`);
      for (const hit of (await hitsOf(fresh)).filter((h) => !(h.method === method && h.path === path))) assert.ok(/^2/.test(hit.outcome), `${label}: earlier requests answered (${hit.method} ${hit.path} ${hit.outcome})`);
      assert.deepEqual(content(await fresh.evaluate((key) => localStorage.getItem(key), SAVE)), content(saved), `${label} attempt ${attempt}: the local save is unchanged`);
      if (attempt === 2) { await fresh.unroute(pattern); await fresh.clock.resume(); }
      await retryView(fresh).click();
      // The retry reaches the very same method and path again: a new request, not just a changed view.
      await fresh.waitForFunction(([m, p, n]) => (window as unknown as { __hits: Hit[] }).__hits.filter((hit) => hit.method === m && hit.path === p).length === n, [method, path, attempt + 1] as const);
    }
    await fresh.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 30000 });
    assert.equal((await lastHit(fresh, method, path)).outcome, '200', `${label}: the third request was answered and the game opened`);
    assert.ok(await countOf(fresh, method, path) >= 3);
    assert.ok(await fresh.evaluate(([key, before]) => JSON.parse(localStorage.getItem(key)!).clicks >= (before as number), [SAVE, JSON.parse(saved).clicks as number] as const), `${label}: the save did not go back`);
    await fresh.waitForTimeout(2500);
    saved = (await fresh.evaluate((key) => localStorage.getItem(key), SAVE))!;
    await fresh.close();
  }
  await context.close();
});

test('retry after a slow start: the same account opens its own save, nothing overwritten', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'StartR2', 'Start R2');
  await page.getByRole('button', { name: 'Fussball anklicken' }).click();
  await page.waitForTimeout(4000);
  const savedBefore = await page.evaluate((key) => localStorage.getItem(key), SAVE);
  assert.ok(savedBefore, 'the player has a local save');
  await page.close();
  const fresh = await context.newPage();
  await fresh.addInitScript('globalThis.__name = (fn) => fn;');
  await fresh.clock.install();
  await fresh.route('**/api/profile', () => { /* hangs until unrouted */ });
  await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
  await fresh.waitForSelector('.account-boot-ball');
  await pass(fresh, 60000);
  await retryView(fresh).waitFor({ timeout: 5000 });
  await fresh.unroute('**/api/profile');
  await fresh.clock.resume();
  await retryView(fresh).click();
  await fresh.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 30000 });
  const clicksBefore = JSON.parse(savedBefore!).clicks as number;
  assert.equal(await fresh.evaluate(([key, before]) => JSON.parse(localStorage.getItem(key)!).clicks >= (before as number), [SAVE, clicksBefore] as const), true, 'the save did not go back');
  await context.close();
});

test('without a sign in: a hanging session check never opens the game or offers offline play', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await page.clock.install();
  await hang(page, '**/api/account');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.account-boot-ball');
  await pass(page, 60000);
  await retryView(page).waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole('button', { name: 'Offline weiterspielen' }).count(), 0, 'no offline play without a verified earlier sign in');
  assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0);
  await context.close();
});

test('an invalid but successful profile answer is a failed check, not the user name chooser of a new player', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'StartR3', 'Start R3');
  const fresh = await context.newPage();
  await fresh.addInitScript('globalThis.__name = (fn) => fn;');
  await fresh.route('**/api/profile', (route) => route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'text/html', body: '<html>maintenance</html>' }) : route.continue());
  await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
  await retryView(fresh).waitFor({ timeout: 15000 });
  assert.equal(await fresh.getByLabel('Benutzername').count(), 0, 'no user name form for an existing account');
  await context.close();
});

const PROFILE_CACHE = 'goalClickerProfileCacheV1';
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('syntactically valid but invalid profile answers (false, {}) are a failed check: no profile creation, no cache or save write, no save fetch; null and a valid profile are the controls', { skip }, async () => {
  const { context, saved } = await registered('StartR4', 'Start R4');
  const seeded = await context.newPage();
  await seeded.goto(BASE, { waitUntil: 'domcontentloaded' });
  await seeded.evaluate((key) => localStorage.removeItem(key), PROFILE_CACHE); // so that a cache write by the start would be visible
  await seeded.close();
  const run = async (answer: unknown | 'real') => {
    const page = await trackedPage(context, false);
    await page.route('**/api/profile', (route) => route.request().method() === 'GET' && answer !== 'real' ? route.fulfill(json({ profile: answer })) : route.continue());
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    return page;
  };
  const untouched = async (page: Page, label: string) => {
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), PROFILE_CACHE), null, `${label}: the profile cache was not written`);
    assert.deepEqual(content(await page.evaluate((key) => localStorage.getItem(key), SAVE)), content(saved), `${label}: the local save is unchanged`);
    assert.equal(await countOf(page, 'POST', '/api/profile'), 0, `${label}: no profile was created`);
    assert.equal(await countOf(page, 'GET', '/api/save'), 0, `${label}: the cloud save was not fetched`);
  };
  for (const [label, answer] of [['false', false], ['{}', {}]] as const) {
    const page = await run(answer);
    await retryView(page).waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('heading', { name: 'Keine Verbindung' }).count(), 1, `${label}: the no connection view`);
    assert.equal(await page.getByLabel('Benutzername').count(), 0, `${label}: no user name form`);
    assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${label}: the game is closed`);
    assert.equal(await countOf(page, 'GET', '/api/profile'), 1, `${label}: the profile was asked once`);
    await untouched(page, label);
    await retryView(page).click();
    await page.waitForFunction(() => (window as unknown as { __hits: Hit[] }).__hits.filter((hit) => hit.path === '/api/profile' && hit.method === 'GET').length === 2);
    await retryView(page).waitFor({ timeout: 15000 });
    assert.equal(await countOf(page, 'GET', '/api/profile'), 2, `${label}: the retry asked again and failed again`);
    await untouched(page, `${label} after retry`);
    await page.close();
  }
  // Control 1: an explicit null is the server's word for a new account without a profile: the user name form, still no write.
  const fresh = await run(null);
  await fresh.getByLabel('Benutzername').waitFor({ timeout: 15000 });
  assert.equal(await retryView(fresh).count(), 0, 'null: no retry view');
  await untouched(fresh, 'null');
  await fresh.close();
  // Control 2: the real, valid profile opens the game, writes the cache and fetches the cloud save.
  const real = await run('real');
  await real.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 30000 });
  assert.ok(await real.evaluate((key) => localStorage.getItem(key), PROFILE_CACHE), 'a valid profile fills the cache');
  assert.ok(await countOf(real, 'GET', '/api/save') >= 1, 'a valid profile continues to the cloud save');
  await context.close();
});

const SIGNOUT = '/auth/signout';
const REFUSED = { status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Dieses Konto ist schon verknüpft.', errorCode: 'ACCOUNT_ALREADY_CLAIMED' }) };
const EXPIRED = { status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'expired' }) };

for (const [label, firstPath, firstMethod, answer] of [['a profile answer 401', '**/api/profile', 'GET', EXPIRED], ['a refused account', '**/api/account', 'POST', REFUSED]] as const) {
  test(`a rejected session (${label}): a sign out that is answered with success or the real redirect is confirmed; an HTTP error, a rejection or no answer is not; the login stays available and the gate closed`, { skip }, async () => {
    const user = label === 'a refused account' ? 'StartR6' : 'StartR5';
    const { context, saved: first } = await registered(user, 'Start R5');
    let saved = first; // the baseline moves on once the player's own game ran again (after the sign in below)
    type Mode = 'ok' | 'http500' | 'http403' | 'reject' | 'hang' | 'real';
    const setup = async (page: Page, mode: Mode) => {
      await page.route(firstPath, (r) => r.request().method() === firstMethod ? r.fulfill(answer) : r.continue());
      await page.route(`**${SIGNOUT}`, (r) => {
        if (mode === 'ok') return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        if (mode === 'http500') return r.fulfill({ status: 500, contentType: 'text/plain', body: 'synthetic server error' });
        if (mode === 'http403') return r.fulfill({ status: 403, contentType: 'text/plain', body: 'synthetic refusal' });
        if (mode === 'reject') return r.abort('connectionreset');
        if (mode === 'real') return r.continue();
        return undefined; // never answered
      });
    };
    const profileHits = label === 'a refused account' ? 0 : 1;
    const guarded = async (page: Page, what: string) => {
      assert.equal(await countOf(page, 'POST', SIGNOUT), 1, `${what}: one sign out request`);
      assert.equal(await countOf(page, 'GET', '/api/save'), 0, `${what}: no save fetch for a rejected session`);
      assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${what}: the gate stays closed`);
      assert.deepEqual(content(await page.evaluate((key) => localStorage.getItem(key), SAVE)), content(saved), `${what}: the local save is unchanged`);
    };
    // Controls: a normal 200 and the real route (an observable opaque redirect that clears the cookies) are confirmed sign outs.
    const quick = await trackedPage(context, false);
    await setup(quick, 'ok');
    await quick.goto(BASE, { waitUntil: 'domcontentloaded' });
    await LOGIN_TAB(quick).waitFor({ timeout: 15000 });
    assert.equal((await lastHit(quick, 'POST', SIGNOUT)).outcome, '200');
    assert.doesNotMatch(await quick.locator('.account-card').innerText(), /nicht bestätigt/, '200: not reported as unconfirmed');
    await guarded(quick, '200');
    await quick.close();
    // Fast HTTP errors and a rejected request: the existing notice appears at once (no waiting for the deadline), login stays available.
    for (const [mode, outcome] of [['http500', '500'], ['http403', '403'], ['reject', 'error']] as const) {
      const page = await trackedPage(context, false);
      await setup(page, mode);
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await LOGIN_TAB(page).waitFor({ timeout: 15000 });
      assert.equal((await lastHit(page, 'POST', SIGNOUT)).outcome, outcome, `${mode}: the request itself failed with ${outcome}`);
      assert.ok((await lastHit(page, 'POST', SIGNOUT)).t1! - (await lastHit(page, 'POST', SIGNOUT)).t0 < 5000, `${mode}: answered fast, not by the deadline`);
      assert.match(await page.locator('.account-card').innerText(), /Abmeldung wurde nicht bestätigt/, `${mode}: the unconfirmed notice is shown`);
      assert.doesNotMatch(await page.locator('.account-card').innerText(), /Du wurdest abgemeldet|erfolgreich abgemeldet|Abmeldung erfolgreich/, `${mode}: no success claim`);
      assert.equal(await page.getByRole('textbox', { name: 'Benutzername' }).isEnabled(), true, `${mode}: the login form is available`);
      await guarded(page, mode);
      await page.close();
    }
    // The sign out never answers.
    const slow = await trackedPage(context);
    await setup(slow, 'hang');
    await slow.goto(BASE, { waitUntil: 'domcontentloaded' });
    await slow.waitForFunction((p) => (window as unknown as { __hits: Hit[] }).__hits.some((hit) => hit.method === 'POST' && hit.path === p && hit.outcome === 'pending'), SIGNOUT);
    const pending = await lastHit(slow, 'POST', SIGNOUT);
    assert.equal(await countOf(slow, 'GET', '/api/profile'), profileHits, 'the earlier request was a fast answer, not a wait');
    assert.equal(await LOGIN_TAB(slow).count(), 0, 'while the sign out is pending the page still waits');
    const elapsed = await stepUntil(slow, LOGIN_TAB(slow), pending, 11000);
    const ended = await lastHit(slow, 'POST', SIGNOUT);
    assert.equal(ended.outcome, 'abort', 'the sign out request itself was given up');
    assert.ok(ended.t1! - ended.t0 >= 7900 && ended.t1! - ended.t0 < 9000, `given up ${ended.t1! - ended.t0} ms after it started (limit 8000)`);
    assert.ok(elapsed >= 7900 && elapsed <= 10000, `the sign in view showed ${elapsed} ms after the sign out request started`);
    assert.match(await slow.locator('.account-card').innerText(), /Abmeldung wurde nicht bestätigt/);
    assert.equal(await slow.getByRole('textbox', { name: 'Benutzername' }).isEnabled(), true, 'the sign in form is reachable');
    await guarded(slow, 'timeout');
    // The way back works: once the answers are real again the same account signs in.
    await slow.unroute(firstPath); await slow.unroute(`**${SIGNOUT}`); await slow.clock.resume();
    await slow.getByRole('textbox', { name: 'Benutzername' }).fill(user);
    await slow.getByLabel('Passwort', { exact: true }).fill('sicheres-passwort-9');
    await slow.getByRole('button', { name: 'Anmelden', exact: true }).last().click();
    await slow.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 30000 });
    await slow.waitForTimeout(2500);
    saved = (await slow.evaluate((key) => localStorage.getItem(key), SAVE))!;
    await slow.close();
    // The real sign out route (mock auth behind it): an opaque redirect, no notice, and the auth cookies are gone afterwards.
    const real = await trackedPage(context, false);
    const authCookies = (await context.cookies()).map((cookie) => cookie.name);
    assert.ok(authCookies.length > 0, 'the signed in context holds cookies before the real sign out');
    await setup(real, 'real');
    await real.goto(BASE, { waitUntil: 'domcontentloaded' });
    await LOGIN_TAB(real).waitFor({ timeout: 15000 });
    assert.equal((await lastHit(real, 'POST', SIGNOUT)).outcome, '0', 'a manual fetch of the real route is an opaque redirect (status 0), not an error');
    assert.doesNotMatch(await real.locator('.account-card').innerText(), /nicht bestätigt/, 'real redirect: confirmed, no notice');
    assert.deepEqual((await context.cookies()).filter((cookie) => cookie.name.includes('neon') || authCookies.includes(cookie.name)).map((cookie) => cookie.name), [], 'the auth cookies were removed by the real route');
    await guarded(real, 'real redirect');
    await context.close();
  });
}

test('before the app script runs there is no in-app limit: the static start page stays, no request is made, no retry view', { skip }, async () => {
  const { context } = await device(PHONE, 'light');
  const page = await context.newPage();
  const api: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.route(/\/_next\/static\/.*\.js/, () => { /* the script never arrives */ });
  await page.goto(BASE, { waitUntil: 'commit' });
  await page.waitForSelector('.account-boot-ball');
  await page.waitForTimeout(4000);
  assert.deepEqual(api, [], 'no account, profile or save request without the app script');
  assert.equal(await retryView(page).count(), 0, 'no retry view: the time limits start only after the script ran');
  assert.match(await page.locator('.account-boot-status').innerText(), /Anmeldung wird geprüft|Spiel wird geladen/, 'the static page shows its server rendered status');
  await context.close();
});
