// Runs against a real PostgreSQL database (a local Supabase stack or plain PostgreSQL 15+).
// Set TEST_DATABASE_URL to an empty scratch database; the test applies the migrations and truncates the tables.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'TEST_DATABASE_URL is not set';
let admin: postgres.Sql;
let db: Awaited<typeof import('../db/index.ts')>['getDb'] extends () => infer T ? T : never;
let closeDb: () => Promise<void>;

before(async () => {
  if (!url) return;
  admin = postgres(url, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  process.env.DATABASE_URL = url;
  process.env.DATABASE_POOL_MAX = '10';
  const dbModule = await import('../db/index.ts');
  db = dbModule.getDb();
  closeDb = dbModule.closeDb;
});

after(async () => {
  await closeDb?.();
  await admin?.end();
});

const iso = () => new Date().toISOString();
function room(code: string) {
  return { code, hostPlayerId: `host-${code}`, hostName: 'Host', hostLastSeenAt: iso(), lastPassiveAt: '2026-01-01T00:00:00.000Z', updatedAt: iso() };
}

test('rooms round trip with numbers, defaults and ISO timestamps', { skip }, async () => {
  const created = (await db.insertRoom({ ...room('RT01'), sharedCoins: 1.5e15, hostClicks: 2 ** 40 }))!;
  assert.equal(created.sharedCoins, 1.5e15);
  assert.equal(created.hostClicks, 2 ** 40);
  assert.equal(created.sharedStateVersion, 0);
  assert.equal(created.roomName, 'Meine Welt');
  assert.equal(created.guestPlayerId, null);
  const [{ updated_at }] = await admin`insert into coop_rooms (code, host_player_id, host_name) values ('RT02', 'h', 'H') returning updated_at`;
  assert.match(updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual(await db.getRoom('nope'), null);
});

test('the light reads (short column aliases) return exactly the columns and values of the full world', { skip }, async () => {
  const features = JSON.stringify({ alias: true, n: 1 });
  await db.insertRoom({ ...room('ALI1'), roomName: 'Alias', sharedCoins: 1.5e15, hostClicks: 2 ** 40, sharedTrophies: 3, sharedBestLeague: 7, pendingCost: 12.5, sharedFeaturesJson: features });
  const full = (await db.getRoom('ALI1'))!;
  const light = (await db.getLightRoom('ALI1'))!;
  const { sharedFeaturesJson: _features, sharedStateBackupJson: _backup, ...columns } = full;
  void _features; void _backup;
  assert.deepEqual({ ...light, featuresKey: undefined }, { ...columns, featuresKey: undefined });
  assert.match(light.featuresKey, /^[0-9a-f]{32}$/);
  assert.equal(typeof light.sharedCoins, 'number');
  assert.equal(light.hostClicks, 2 ** 40);
  // A write returns the same light columns, and a click booking too.
  const written = (await db.updateRoom('ALI1', { roomName: 'Alias 2' }))!;
  assert.equal(written.roomName, 'Alias 2');
  assert.equal(written.sharedCoins, 1.5e15);
  assert.equal(written.sharedFeaturesJson, features);
  const clicked = (await db.applyClick('ALI1', 'host', 2, 1, iso()))!;
  assert.equal(clicked.sharedCoins, 1.5e15 + 2);
  assert.equal(clicked.hostClicks, 2 ** 40 + 1);
  assert.equal(clicked.featuresKey, light.featuresKey);
  assert.deepEqual(Object.keys(clicked).sort(), Object.keys(light).sort());
  await db.deleteRoom('ALI1'); // keeps the leaderboard test free of this world
});

test('only one of many writers with the same state version wins', { skip }, async () => {
  await db.insertRoom(room('VER1'));
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => db.updateRoom('VER1', { sharedStateVersion: 1, sharedFeaturesJson: JSON.stringify({ writer: i }) }, { sharedStateVersion: 0 })));
  assert.equal(results.filter(Boolean).length, 1);
  const stored = await db.getRoom('VER1');
  assert.equal(stored!.sharedStateVersion, 1);
  assert.equal(stored!.sharedFeaturesJson, results.find(Boolean)!.sharedFeaturesJson);
});

test('an empty seat is claimed exactly once and a taken seat only by its owner', { skip }, async () => {
  await db.insertRoom(room('SEAT'));
  const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => db.updateRoom('SEAT', { guestPlayerId: `guest-${i}`, guestName: `Gast ${i}` }, { seat: { role: 'guest', playerId: null } })));
  const winners = claims.filter(Boolean);
  assert.equal(winners.length, 1);
  const owner = winners[0]!.guestPlayerId!;
  assert.equal(await db.updateRoom('SEAT', { guestName: 'Fremd' }, { seat: { role: 'guest', playerId: 'someone-else' } }), null);
  assert.equal((await db.updateRoom('SEAT', { guestName: 'Neu' }, { seat: { role: 'guest', playerId: owner } }))!.guestName, 'Neu');
});

test('the passive income timestamp guards a single refresh', { skip }, async () => {
  await db.insertRoom(room('PASS'));
  const before = (await db.getRoom('PASS'))!.lastPassiveAt;
  const refreshes = await Promise.all(Array.from({ length: 15 }, (_, i) => db.updateRoom('PASS', { lastPassiveAt: `2026-02-01T00:00:${String(i).padStart(2, '0')}.000Z`, sharedCoins: i }, { lastPassiveAt: before })));
  assert.equal(refreshes.filter(Boolean).length, 1);
});

test('concurrent clicks add up exactly and bump the version each time', { skip }, async () => {
  await db.insertRoom(room('CLIK'));
  await Promise.all(Array.from({ length: 40 }, () => db.applyClick('CLIK', 'host', 1.5, 3, iso())));
  await Promise.all(Array.from({ length: 10 }, () => db.applyClick('CLIK', 'player4', 2, 1, iso())));
  const stored = (await db.getRoom('CLIK'))!;
  assert.equal(stored.sharedCoins, 80);
  assert.equal(stored.sharedTotalGoals, 80);
  assert.equal(stored.hostGoals, 60);
  assert.equal(stored.hostClicks, 120);
  assert.equal(stored.player4Clicks, 10);
  assert.equal(stored.sharedStateVersion, 50);
  // Non finite amounts never reach the SQL text; they add nothing.
  await db.applyClick('CLIK', 'host', Number.NaN, Number.POSITIVE_INFINITY, iso());
  assert.equal((await db.getRoom('CLIK'))!.sharedCoins, 80);
});

test('a click batch counts only on the click state it was computed from, per seat', { skip }, async () => {
  await db.insertRoom(room('CAS1'));
  const first = { at: 1, count: 1, streak: 1, budgetAt: 50 };
  // Many batches of one seat computed from the same state: exactly one is booked.
  const results = await Promise.all(Array.from({ length: 8 }, () => db.applyClick('CAS1', 'host', 1, 1, iso(), null, first)));
  assert.equal(results.filter(Boolean).length, 1);
  // Another seat has its own state and is not blocked by the host's.
  assert.ok(await db.applyClick('CAS1', 'guest', 2, 1, iso(), null, { ...first, at: 2 }));
  assert.ok(await db.applyClick('CAS1', 'host', 1, 1, iso(), first, { ...first, at: 3, count: 2 }));
  const stored = (await db.getRoom('CAS1'))!;
  assert.equal(stored.sharedCoins, 4);
  assert.deepEqual(JSON.parse(stored.clickStateJson), { host: { ...first, at: 3, count: 2 }, guest: { ...first, at: 2 } });
});

test('the world list finds a player in any seat, newest first', { skip }, async () => {
  await db.insertRoom({ ...room('LST1'), guestPlayerId: 'lister', updatedAt: '2026-01-01T00:00:00.000Z' });
  await db.insertRoom({ ...room('LST2'), player3PlayerId: 'lister', updatedAt: '2026-02-01T00:00:00.000Z' });
  await db.insertRoom({ ...room('LST3'), hostPlayerId: 'lister', updatedAt: '2026-03-01T00:00:00.000Z' });
  assert.deepEqual((await db.listRoomsForPlayer('lister')).map((r) => r.code), ['LST3', 'LST2', 'LST1']);
  await db.deleteRoom('LST3');
  assert.deepEqual((await db.listRoomsForPlayer('lister')).map((r) => r.code), ['LST2', 'LST1']);
});

test('a solo journey receipt is created once and consumed once', { skip }, async () => {
  const first = await db.putSoloJourney('owner-1', 'fixture-1', { id: 'a', consumed: false, nested: { km: 12.5 } });
  const second = await db.putSoloJourney('owner-1', 'fixture-1', { id: 'b', consumed: false });
  assert.deepEqual(first, { id: 'a', consumed: false, nested: { km: 12.5 } });
  assert.deepEqual(second, first);
  const consumed = await Promise.all(Array.from({ length: 10 }, (_, i) => db.consumeSoloJourney('owner-1', 'fixture-1', { id: 'a', consumed: true, by: i })));
  assert.equal(consumed.filter(Boolean).length, 1);
  assert.equal((await db.getSoloJourney('owner-1', 'fixture-1')).consumed, true);
  assert.equal(await db.consumeSoloJourney('owner-1', 'fixture-1', { consumed: true }), false);
  // Receipts without the flag (reward receipts) or with a legacy 0 still count as not consumed.
  await db.putSoloJourney('owner-1', 'reward-1', { opening: { id: 'x' } });
  assert.equal(await db.consumeSoloJourney('owner-1', 'reward-1', { opening: { id: 'x' }, consumed: true }), true);
  await admin`insert into solo_travel values ('owner-1', 'legacy-0', '{"consumed":0}')`;
  assert.equal(await db.consumeSoloJourney('owner-1', 'legacy-0', { consumed: true }), true);
  assert.equal(await db.getSoloJourney('owner-2', 'fixture-1'), null);
});

test('row level security keeps the tables closed to the Supabase browser roles', { skip }, async () => {
  const rows = await admin`select relname, relrowsecurity from pg_class where relname in ('coop_rooms', 'solo_travel') order by relname`;
  assert.deepEqual(rows.map((r) => [r.relname, r.relrowsecurity]), [['coop_rooms', true], ['solo_travel', true]]);
  const accountTables = await admin`select relname, relrowsecurity from pg_class where relname in ('player_accounts', 'profiles', 'cloud_saves') order by relname`;
  assert.deepEqual(accountTables.map((r) => [r.relname, r.relrowsecurity]), [['cloud_saves', true], ['player_accounts', true], ['profiles', true]]);
  const policies = await admin`select count(*)::int as n from pg_policies where tablename in ('coop_rooms', 'solo_travel')`;
  assert.equal(policies[0].n, 0);
  // The login mapping, the imported old logins and the recovery state are never reachable without the server.
  const authTables = await admin`select relname, relrowsecurity from pg_class where relname in ('auth_identities', 'legacy_identities', 'account_recovery', 'recovery_codes', 'rate_limits') and relkind = 'r' order by relname`;
  assert.deepEqual(authTables.map((r) => [r.relname, r.relrowsecurity]), [['account_recovery', true], ['auth_identities', true], ['legacy_identities', true], ['rate_limits', true], ['recovery_codes', true]]);
});

test('the multiplayer API creates, joins and plays a world on PostgreSQL', { skip }, async () => {
  const { POST, GET } = await import('../app/api/multiplayer/route.ts');
  const { MULTIPLAYER_PROTOCOL_VERSION: protocol } = await import('../app/multiplayer-protocol.ts');
  const post = async (body: Record<string, unknown>) => { const r = await POST(new Request('http://localhost/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ protocol, ...body }) })); return { status: r.status, data: await r.json() as { room?: { code: string; playerCount: number; sharedCoins: number }; role?: string; error?: string } }; };
  const created = await post({ action: 'create', playerId: 'e2e-host-player', nickname: 'Nicolas' });
  assert.equal(created.status, 201, created.data.error);
  const code = created.data.room!.code;
  const joins = await Promise.all(['e2e-guest-a', 'e2e-guest-b', 'e2e-guest-c', 'e2e-guest-d'].map((playerId, i) => post({ action: 'join', code, playerId, nickname: `Gast${i}` })));
  assert.deepEqual(joins.map((j) => j.status).sort(), [200, 200, 200, 409]);
  assert.deepEqual(joins.filter((j) => j.status === 200).map((j) => j.data.role).sort(), ['guest', 'player3', 'player4']);
  const clicks = await Promise.all(Array.from({ length: 8 }, () => post({ action: 'click', code, playerId: 'e2e-host-player', amount: 1, clickCount: 1 })));
  assert.ok(clicks.every((c) => c.status === 200));
  const list = await GET(new Request(`http://localhost/api/multiplayer?protocol=${protocol}&playerId=e2e-host-player&list=1`));
  const rooms = (await list.json() as { rooms: { code: string; playerCount: number }[] }).rooms;
  assert.equal(rooms.find((r) => r.code === code)?.playerCount, 4);
  const stored = (await db.getRoom(code))!;
  assert.equal(stored.hostClicks, 8);
  assert.ok(stored.sharedStateVersion >= 8);
});

test('a login links one player ID, once, even when two devices log in at the same time', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000001', other = '00000000-0000-4000-8000-000000000002';
  const links = await Promise.all(['device-a-player', 'device-b-player', 'device-c-player'].map((id) => db.linkAccount(user, id, 'a@example.com')));
  assert.equal(new Set(links.map((l) => l!.playerId)).size, 1);
  const owned = links[0]!.playerId;
  // Another account can neither take that player ID nor link a second one for the same user.
  assert.equal(await db.linkAccount(other, owned, null), null);
  assert.equal((await db.linkAccount(user, 'yet-another-id', null))!.playerId, owned);
});

test('of many accounts claiming one username in any case, exactly one gets it', { skip }, async () => {
  const now = iso();
  const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => db.createProfile(`00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, i % 2 ? 'Striker' : 'STRIKER', `Spieler ${i}`, now)));
  assert.equal(claims.filter((c) => c.profile).length, 1);
  assert.equal(claims.filter((c) => c.reason === 'taken').length, 11);
  const owner = claims.find((c) => c.profile)!.profile!.userId;
  assert.equal((await db.createProfile(owner, 'another', 'Zwei', now)).reason, 'exists');
  assert.equal(await db.isUsernameTaken('striker'), true);
  assert.equal(await db.isUsernameTaken('striker', owner), false);
});

test('a username changes once per period, the own name may change its case any time', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000201';
  await db.createProfile(user, 'Keeper', 'Torwart', '2026-10-01T10:00:00.000Z');
  assert.equal((await db.changeUsername(user, 'KEEPER', '2026-10-02T10:00:00.000Z', '2026-09-02T10:00:00.000Z')).profile!.username, 'KEEPER');
  assert.equal((await db.changeUsername(user, 'Goalie', '2026-10-02T10:00:00.000Z', '2026-09-02T10:00:00.000Z')).reason, 'too-soon');
  assert.equal((await db.changeUsername(user, 'striker', '2026-11-02T10:00:00.000Z', '2026-10-03T10:00:00.000Z')).reason, 'taken');
  const changed = await db.changeUsername(user, 'Goalie', '2026-11-02T10:00:00.000Z', '2026-10-03T10:00:00.000Z');
  assert.equal(changed.profile!.usernameKey, 'goalie');
  assert.equal(changed.profile!.usernameChangedAt, '2026-11-02T10:00:00.000Z');
  // The old name is free again.
  assert.equal(await db.isUsernameTaken('keeper'), false);
  assert.equal((await db.changeUsername('00000000-0000-4000-8000-000000000299', 'Nobody', iso(), iso())).reason, 'missing');
});

test('two devices saving on the same cloud version: one wins, the other gets the newer save', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000301';
  const first = await Promise.all(Array.from({ length: 6 }, (_, i) => db.putCloudSave(user, `{"device":${i}}`, 0, iso())));
  assert.equal(first.filter((r) => r.save).length, 1);
  const winner = first.find((r) => r.save)!.save!;
  assert.equal(winner.version, 1);
  const next = await Promise.all(Array.from({ length: 6 }, (_, i) => db.putCloudSave(user, `{"round":2,"device":${i}}`, 1, iso())));
  assert.equal(next.filter((r) => r.save).length, 1);
  const losers = next.filter((r) => r.conflict);
  assert.equal(losers.length, 5);
  assert.equal(losers[0].conflict!.version, 2);
  assert.equal((await db.getCloudSave(user))!.saveJson, next.find((r) => r.save)!.save!.saveJson);
});

test('a cloud save that went through is not sent back from the database', { skip }, async () => {
  const { GoalClickerDatabase } = await import('../db/index.ts');
  const schema = await import('../db/schema.ts');
  const queries: string[] = [];
  const watched = postgres(url!, { max: 1, prepare: false, fetch_types: false, onnotice: () => {}, debug: (_c, query) => { queries.push(query); } });
  const spy = new GoalClickerDatabase(() => drizzle(watched, { schema }));
  const user = '00000000-0000-4000-8000-000000000302';
  const big = JSON.stringify({ save: 'x'.repeat(50_000) });
  try {
    const created = await spy.putCloudSave(user, big, 0, iso());
    const updated = await spy.putCloudSave(user, `${big} `, 1, iso());
    assert.equal(created.save!.version, 1);
    assert.equal(updated.save!.version, 2);
    assert.equal(updated.save!.saveJson, `${big} `, 'the caller still gets the save it wrote');
    assert.equal((await db.getCloudSave(user))!.saveJson, `${big} `);
    const writes = queries.filter((q) => /^(insert|update)/.test(q));
    assert.equal(writes.length, 2);
    for (const q of writes) assert.doesNotMatch(q.slice(q.indexOf('returning')), /save_json/);
  } finally {
    await watched.end();
  }
});

test('deleting an account removes profile, cloud save, link and login mapping but keeps shared worlds', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000401';
  await db.linkAccount(user, 'deleted-player-id', 'gone@example.com');
  await db.createProfile(user, 'Leaving', 'Weg', iso());
  await db.putCloudSave(user, '{}', 0, iso());
  await db.bindIdentity({ issuer: 'https://auth.test', subject: 'neon-leaving', accountId: user, method: 'google', createdAt: iso() });
  await admin`insert into legacy_identities (provider, provider_subject, account_id) values ('google', 'sub-leaving', ${user})`;
  await db.insertRoom({ ...room('KEEP'), hostPlayerId: 'deleted-player-id' });
  await db.deleteAccountData(user, iso());
  // Until the login is gone the mapping stays, marked: nothing can use or recreate the account.
  assert.ok((await db.getIdentity('https://auth.test', 'neon-leaving'))!.deletedAt);
  await db.finishAccountDeletion(user);
  assert.equal(await db.getIdentity('https://auth.test', 'neon-leaving'), null);
  assert.equal(await db.findLegacyIdentity('google', 'sub-leaving'), null);
  assert.equal(await db.getProfile(user), null);
  assert.equal(await db.getCloudSave(user), null);
  assert.equal(await db.getAccount(user), null);
  assert.ok(await db.getRoom('KEEP'));
});

test('a half made registration login is locked and can never open an account', { skip }, async () => {
  const issuer = 'https://auth.test/lock';
  const account = '00000000-0000-4000-8000-000000000651';
  await db.lockFailedLogin({ issuer, subject: 'neon-half', accountId: account, loginEmail: 'p-half@players.test', now: iso() });
  assert.ok((await db.getIdentity(issuer, 'neon-half'))!.deletedAt);
  // Binding the same login afterwards is refused; locking twice is fine.
  assert.deepEqual(await db.bindIdentity({ issuer, subject: 'neon-half', accountId: account, method: 'password', createdAt: iso() }), { ok: false, reason: 'subject-bound' });
  await db.lockFailedLogin({ issuer, subject: 'neon-half', accountId: account, loginEmail: 'p-half@players.test', now: iso() });
  await db.finishAccountDeletion(account);
  assert.equal(await db.getIdentity(issuer, 'neon-half'), null);
});

test('a login binds to one account once, also under concurrency', { skip }, async () => {
  const issuer = 'https://auth.test/bind';
  const account = '00000000-0000-4000-8000-000000000601';
  // 20 different logins race for one account: exactly one wins.
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => db.bindIdentity({ issuer, subject: `neon-${i}`, accountId: account, method: 'legacy-google', createdAt: iso() })));
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'account-bound'));
  const winner = results.find((r) => r.ok)!;
  // The same pair again is a success (retry), the winner cannot move to another account.
  assert.equal((await db.bindIdentity({ issuer, subject: winner.ok ? winner.identity.subject : '', accountId: account, method: 'legacy-google', createdAt: iso() })).ok, true);
  assert.deepEqual(await db.bindIdentity({ issuer, subject: winner.ok ? winner.identity.subject : '', accountId: '00000000-0000-4000-8000-000000000602', method: 'google', createdAt: iso() }), { ok: false, reason: 'subject-bound' });
  // Another issuer (staging) is a different login.
  assert.equal((await db.bindIdentity({ issuer: 'https://staging.test', subject: 'neon-0', accountId: account, method: 'legacy-google', createdAt: iso() })).ok, true);
});

test('concurrent recoveries of one account consume its claim exactly once', { skip }, async () => {
  const issuer = 'https://auth.test/recovery';
  const account = '00000000-0000-4000-8000-000000000701';
  const now = '2026-11-02T10:00:00.000Z';
  const claims = await Promise.all(Array.from({ length: 10 }, (_, i) => db.openRecoveryClaim({ accountId: account, issuer, method: 'legacy-password', destinationEmail: `p-${i}@players.test`, claimExpiresAt: '2026-11-02T10:10:00.000Z', now })));
  // Every attempt gets the same destination address.
  assert.equal(new Set(claims.map((c) => c.destinationEmail)).size, 1);
  const destination = claims[0].destinationEmail;
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => db.completeRecovery({ accountId: account, issuer, subject: i < 5 ? 'neon-same' : `neon-other-${i}`, loginEmail: destination, method: 'legacy-password', now })));
  const bound = await db.getIdentityForAccount(issuer, account);
  assert.ok(bound);
  assert.equal(results.filter((r) => r.ok && !r.already).length, 1);
  // Only the winning login (and its retries) succeeds; other logins are refused.
  for (const [i, result] of results.entries()) {
    const subject = i < 5 ? 'neon-same' : `neon-other-${i}`;
    assert.equal(result.ok, subject === bound.subject, `${subject}: ${JSON.stringify(result)}`);
  }
  // The claim stays consumed: reopening does not reset it.
  const reopened = await db.openRecoveryClaim({ accountId: account, issuer, method: 'owner-code', destinationEmail: 'p-new@players.test', claimExpiresAt: '2026-11-02T11:00:00.000Z', now });
  assert.ok(reopened.consumedAt);
  assert.equal(reopened.destinationEmail, destination);
});

test('an expired claim and a used or foreign recovery code bind nothing', { skip }, async () => {
  const issuer = 'https://auth.test/codes';
  const account = '00000000-0000-4000-8000-000000000801';
  const other = '00000000-0000-4000-8000-000000000802';
  await db.openRecoveryClaim({ accountId: account, issuer, method: 'owner-code', destinationEmail: 'p-code@players.test', claimExpiresAt: '2026-11-02T10:10:00.000Z', now: '2026-11-02T10:00:00.000Z' });
  assert.deepEqual(await db.completeRecovery({ accountId: account, issuer, subject: 'neon-late', loginEmail: 'p-code@players.test', method: 'owner-code', now: '2026-11-02T10:11:00.000Z' }), { ok: false, reason: 'expired' });
  await db.openRecoveryClaim({ accountId: account, issuer, method: 'owner-code', destinationEmail: 'unused', claimExpiresAt: '2026-11-02T12:00:00.000Z', now: '2026-11-02T11:00:00.000Z' });
  await db.insertRecoveryCode({ codeHash: 'hash-of-other', accountId: other, issuer, expiresAt: '2026-11-03T00:00:00.000Z', createdAt: iso() });
  assert.deepEqual(await db.completeRecovery({ accountId: account, issuer, subject: 'neon-x', loginEmail: 'p-code@players.test', method: 'owner-code', now: '2026-11-02T11:00:00.000Z', codeHash: 'hash-of-other' }), { ok: false, reason: 'code-used' });
  await db.insertRecoveryCode({ codeHash: 'hash-good', accountId: account, issuer, expiresAt: '2026-11-03T00:00:00.000Z', createdAt: iso() });
  assert.ok(await db.findRecoveryCode('hash-good', issuer, '2026-11-02T11:00:00.000Z'));
  const done = await db.completeRecovery({ accountId: account, issuer, subject: 'neon-x', loginEmail: 'p-code@players.test', method: 'owner-code', now: '2026-11-02T11:00:00.000Z', codeHash: 'hash-good' });
  assert.equal(done.ok, true);
  assert.equal(await db.findRecoveryCode('hash-good', issuer, '2026-11-02T11:00:00.000Z'), null);
  assert.equal(await db.findRecoveryCode('hash-of-other', issuer, '2026-11-04T00:00:00.000Z'), null, 'expired');
});

test('an unchanged cloud save is answered from its version without reading the save', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000901';
  await db.putCloudSave(user, JSON.stringify({ big: 'x'.repeat(50_000) }), 0, iso());
  assert.equal((await db.getCloudSaveSince(user, 1))!.saveJson, null);
  assert.equal((await db.getCloudSaveSince(user, 0))!.saveJson!.length > 50_000, true);
  assert.equal(await db.getCloudSaveSince('00000000-0000-4000-8000-000000000999', 0), null);
});

test('the shared rate limit counts in one window for every instance', { skip }, async () => {
  const hits = await Promise.all(Array.from({ length: 30 }, () => db.hitRateLimit('login:ip:203.0.113.1', 1000)));
  assert.deepEqual([...hits].sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.equal(await db.hitRateLimit('login:ip:203.0.113.1', 2000), 1, 'a new window starts at one');
  await db.pruneRateLimits(5000);
  assert.equal(await db.hitRateLimit('login:ip:203.0.113.1', 6000), 1);
});

test('a new display name renames the account\'s seats in every world', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000021';
  await db.linkAccount(user, 'renamed-player-id', null);
  await db.createProfile(user, 'Renamer', 'Alter Name', iso());
  await db.insertRoom({ ...room('NAM1'), hostPlayerId: 'renamed-player-id', hostName: 'Alter Name' });
  await db.insertRoom({ ...room('NAM2'), guestPlayerId: 'renamed-player-id', guestName: 'Alter Name' });
  await db.updateDisplayName(user, 'Neuer Name', iso());
  assert.equal((await db.getRoom('NAM1'))!.hostName, 'Neuer Name');
  assert.equal((await db.getRoom('NAM2'))!.guestName, 'Neuer Name');
  assert.equal((await db.getRoom('NAM2'))!.hostName, 'Host', 'other players keep their names');
});

test('world reads leave the backup copy out and features only where needed', { skip }, async () => {
  const features = JSON.stringify({ big: 'x'.repeat(200_000) });
  await db.insertRoom({ ...room('EGR1'), sharedFeaturesJson: features, sharedStateBackupJson: JSON.stringify({ features: JSON.parse(features) }) });
  const full = (await db.getRoom('EGR1'))!;
  assert.equal(full.sharedFeaturesJson, features);
  assert.equal(full.sharedStateBackupJson, '', 'no backup while the features are there');
  const light = (await db.getLightRoom('EGR1'))!;
  assert.equal('sharedFeaturesJson' in light, false);
  assert.match(light.featuresKey, /^[0-9a-f]{32}$/);
  const { createHash } = await import('node:crypto');
  assert.equal(light.featuresKey, createHash('md5').update(features, 'utf8').digest('hex'), 'Postgres and Node agree on the md5');
  const seats = (await db.touchRoom('EGR1', { hostLastSeenAt: iso() }))!;
  assert.deepEqual(Object.keys(seats).sort().slice(0, 3), ['guestLastSeenAt', 'guestName', 'guestPlayerId']);
  const [listed] = await db.listRoomsForPlayer('host-EGR1');
  assert.equal('sharedFeaturesJson' in listed, false);
  // Old rooms without features still get their backup to recover from.
  await db.insertRoom({ ...room('EGR2'), sharedFeaturesJson: '{}', sharedStateBackupJson: '{"features":{"club":{}}}' });
  assert.equal((await db.getRoom('EGR2'))!.sharedStateBackupJson, '{"features":{"club":{}}}');
  // A write with the features does not read them back; one without reads them once.
  const written = (await db.updateRoom('EGR1', { sharedFeaturesJson: '{"a":1}' }))!;
  assert.equal(written.sharedFeaturesJson, '{"a":1}');
  assert.equal((await db.updateRoom('EGR1', { roomName: 'Neu' }))!.sharedFeaturesJson, '{"a":1}');
});

test('the leaderboard sorts worlds by goals, league and trophies and skips empty worlds', { skip }, async () => {
  await db.insertRoom({ ...room('LB01'), roomName: 'Torfabrik', sharedTotalGoals: 9e9, sharedBestLeague: 8, sharedTrophies: 1 });
  await db.insertRoom({ ...room('LB02'), roomName: 'Ligaspitze', sharedTotalGoals: 5e6, sharedBestLeague: 1, sharedTrophies: 2 });
  await db.insertRoom({ ...room('LB03'), roomName: 'Pokalsammler', sharedTotalGoals: 7e6, sharedBestLeague: 1, sharedTrophies: 9, guestPlayerId: 'guest-LB03', guestName: 'Gast' });
  await db.insertRoom({ ...room('LB04'), roomName: 'Leer', sharedTotalGoals: 0, sharedBestLeague: 1, sharedTrophies: 99 });
  const names = async (sort: 'goals' | 'league' | 'trophies') => (await db.getLeaderboard(sort, 25)).filter((row) => row.roomName !== 'Meine Welt').map((row) => row.roomName);
  assert.deepEqual((await names('goals')).slice(0, 3), ['Torfabrik', 'Pokalsammler', 'Ligaspitze']);
  // Same league: more goals first.
  assert.deepEqual((await names('league')).slice(0, 3), ['Pokalsammler', 'Ligaspitze', 'Torfabrik']);
  assert.deepEqual((await names('trophies')).slice(0, 3), ['Pokalsammler', 'Ligaspitze', 'Torfabrik']);
  assert.ok(!(await names('goals')).includes('Leer'));
  const row = (await db.getLeaderboard('trophies', 1))[0];
  assert.equal(row.guestName, 'Gast');
  assert.equal('sharedFeaturesJson' in row, false);
});

test('a passive cloud save keeps the version of the last played one', { skip }, async () => {
  const user = '00000000-0000-4000-8000-000000000303';
  assert.equal((await db.putCloudSave(user, '{"a":1}', 0, iso(), true)).save!.activeVersion, 1);
  assert.equal((await db.putCloudSave(user, '{"a":2}', 1, iso(), false)).save!.activeVersion, 1);
  assert.equal((await db.putCloudSave(user, '{"a":3}', 2, iso(), true)).save!.activeVersion, 3);
  assert.equal((await db.getCloudSave(user))!.activeVersion, 3);
});

test('worlds with the AZB test code stay out of the leaderboard', { skip }, async () => {
  await db.insertRoom({ ...room('LB05'), roomName: 'Testwelt', sharedTotalGoals: 9e15, redeemedBonusCodesJson: '["AZB"]' });
  await db.insertRoom({ ...room('LB06'), roomName: 'Silvanwelt', sharedTotalGoals: 9e14, redeemedBonusCodesJson: '["SILVAN"]' });
  const names = (await db.getLeaderboard('goals', 100)).map((row) => row.roomName);
  assert.ok(!names.includes('Testwelt'));
  assert.ok(names.includes('Silvanwelt'));
});

test('the migration fills best league and trophies of worlds saved before those columns existed', { skip }, async () => {
  const { readFileSync } = await import('node:fs');
  const backfill = readFileSync('drizzle/0005_active_version_and_leaderboard_backfill.sql', 'utf8').split('--> statement-breakpoint').at(-1)!;
  await db.insertRoom({ ...room('OLD1'), sharedSeasons: 3, sharedFeaturesJson: JSON.stringify({ seasonMode: { highestDivision: 9 }, cup: { trophies: { stadium: 2, champions: 1, world: 0 } } }) });
  await db.insertRoom({ ...room('OLD2'), sharedFeaturesJson: '{broken' });
  await admin.unsafe(backfill);
  const old = await db.getRoom('OLD1');
  assert.equal(old!.sharedTrophies, 3);
  const { getReachedLeague } = await import('../app/season-progression.ts');
  assert.equal(old!.sharedBestLeague, getReachedLeague(3, 9));
  assert.equal(old!.sharedBestLeague, 7);
  assert.equal((await db.getRoom('OLD2'))!.sharedBestLeague, 15);
});

test('removing a member and leaving a seat work on PostgreSQL: empty seats hold the column default, the world save and the permissions stay as they are', { skip }, async () => {
  const { POST } = await import('../app/api/multiplayer/route.ts');
  const { MULTIPLAYER_PROTOCOL_VERSION: protocol } = await import('../app/multiplayer-protocol.ts');
  const post = async (body: Record<string, unknown>) => { const r = await POST(new Request('http://localhost/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ protocol, ...body }) })); return { status: r.status, data: await r.json() as { error?: string; left?: string; room?: { code: string } } }; };
  // The columns the fix is about: every seat's last seen column is NOT NULL and defaults to the empty string (no schema change).
  const columns = await admin`select column_name, is_nullable, column_default from information_schema.columns where table_name = 'coop_rooms' and column_name in ('guest_last_seen_at', 'player3_last_seen_at', 'player4_last_seen_at') order by column_name`;
  assert.deepEqual(columns.map((c) => [c.column_name, c.is_nullable, c.column_default]), [['guest_last_seen_at', 'NO', "''::text"], ['player3_last_seen_at', 'NO', "''::text"], ['player4_last_seen_at', 'NO', "''::text"]]);

  const created = await post({ action: 'create', playerId: 'seat-host', nickname: 'Hosta' });
  assert.equal(created.status, 201, created.data.error);
  const code = created.data.room!.code;
  for (const [playerId, nickname] of [['seat-guest', 'Gasta'], ['seat-third', 'Dritta'], ['seat-fourth', 'Vierta']]) assert.equal((await post({ action: 'join', code, playerId, nickname })).status, 200);
  for (const playerId of ['seat-host', 'seat-guest', 'seat-third', 'seat-fourth']) assert.equal((await post({ action: 'click', code, playerId, amount: 5, clickCount: 3 })).status, 200);

  // A world that has a saved game (a new world starts with an empty one): the seat changes must leave it as it is.
  const { initialGameFeatures, normalizeGameFeatures } = await import('../app/feature-data.ts');
  const saved = normalizeGameFeatures(initialGameFeatures(1_000_000));
  await admin`update coop_rooms set shared_features_json = ${JSON.stringify(saved)} where code = ${code}`;
  const totals = async () => (await admin`select shared_coins, shared_total_goals, shared_season_goals, shared_upgrades_json, host_player_id, host_name, host_last_seen_at, shared_features_json from coop_rooms where code = ${code}`)[0];
  const seats = async () => (await admin`select guest_player_id, guest_name, guest_last_seen_at, guest_goals, guest_clicks, player3_player_id, player3_name, player3_last_seen_at, player3_goals, player3_clicks, player4_player_id, player4_last_seen_at from coop_rooms where code = ${code}`)[0];
  // Every part of the saved game stays as it was; the server only adds its own bookkeeping next to it and one history entry per seat change.
  const before = await totals();
  const clicksBefore = Number((await admin`select host_clicks + guest_clicks + player3_clicks + player4_clicks as clicks from coop_rooms where code = ${code}`)[0].clicks);

  // Permissions: a member cannot remove anybody, nobody removes the host, an active member needs the explicit confirmation.
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-guest', targetRole: 'player3' })).status, 403);
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'host' })).status, 400);
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'guest' })).status, 409);
  assert.equal((await seats()).guest_player_id, 'seat-guest', 'nothing changed without the confirmation');

  // The host removes the guest (confirmed): the seat is empty, with the column default, not null.
  const kicked = await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'guest', force: true, actionId: 'k1' });
  assert.equal(kicked.status, 200, kicked.data.error);
  let seat = await seats();
  assert.deepEqual([seat.guest_player_id, seat.guest_name, seat.guest_last_seen_at, Number(seat.guest_goals), Number(seat.guest_clicks)], [null, null, '', 0, 0]);
  // The removed member can no longer act in this world.
  assert.equal((await post({ action: 'click', code, playerId: 'seat-guest', amount: 1, clickCount: 1 })).status, 403);
  // A resend of the same request is answered from its receipt and removes nobody else.
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'guest', force: true, actionId: 'k1' })).status, 200);
  assert.equal((await seats()).player3_player_id, 'seat-third');

  // A member leaves voluntarily.
  const left = await post({ action: 'leave-seat', code, playerId: 'seat-third', actionId: 'l1' });
  assert.equal(left.status, 200, left.data.error);
  assert.equal(left.data.left, 'player3');
  seat = await seats();
  assert.deepEqual([seat.player3_player_id, seat.player3_name, seat.player3_last_seen_at, Number(seat.player3_goals), Number(seat.player3_clicks)], [null, null, '', 0, 0]);
  assert.equal(seat.player4_player_id, 'seat-fourth', 'the other seats stay');

  // The world's save, totals and the host seat are as before; the departed members' clicks stay in the world's counters.
  const after = await totals();
  for (const key of ['shared_coins', 'shared_total_goals', 'shared_season_goals', 'shared_upgrades_json', 'host_player_id', 'host_name'] as const) assert.equal(String(after[key]), String(before[key]), key);
  const savedBefore = JSON.parse(before.shared_features_json) as Record<string, unknown>, savedAfter = JSON.parse(after.shared_features_json) as Record<string, unknown>;
  for (const key of Object.keys(savedBefore).filter((name) => name !== 'history')) assert.deepEqual(savedAfter[key], savedBefore[key], `the saved game part ${key} is unchanged`);
  const click = (await admin`select click_state_json from coop_rooms where code = ${code}`)[0];
  const departed = (JSON.parse(click.click_state_json)._departed ?? { clicks: 0 }) as { clicks: number };
  const clicksAfter = Number((await admin`select host_clicks + guest_clicks + player3_clicks + player4_clicks as clicks from coop_rooms where code = ${code}`)[0].clicks);
  assert.equal(clicksAfter + departed.clicks, clicksBefore, 'the clicks of the departed members still count');
  // The seats can be taken again, the same way as a seat that was never taken.
  assert.equal((await post({ action: 'join', code, playerId: 'seat-new', nickname: 'Neu' })).status, 200);
  // The last member keeps the world.
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'player4', force: true })).status, 200);
  assert.equal((await post({ action: 'kick', code, playerId: 'seat-host', targetRole: 'guest', force: true })).status, 200);
  assert.equal((await post({ action: 'leave-seat', code, playerId: 'seat-host' })).status, 409);
});
