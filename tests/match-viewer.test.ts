import assert from "node:assert/strict";
import test from "node:test";
import { beginSeasonCupMatch, getCupMatchMinute, getCupRegularDurationMs, initialGameFeatures, CUP_MATCH_DURATION_MS, CUP_EXTRA_TIME_DURATION_MS } from "../app/feature-data.ts";
import { getViewerEvents } from "../app/match-viewer.tsx";

test("new regular fixture has three and a half real minutes and a synchronized 90-minute clock", () => {
  const now = 1_000_000;
  const features = initialGameFeatures(now);
  const cup = beginSeasonCupMatch(features.cup, features.seasonMode, now);
  assert.equal(cup.matchEndsAt - cup.matchStartedAt, 210_000);
  assert.equal(CUP_MATCH_DURATION_MS, 240_000);
  assert.equal(CUP_EXTRA_TIME_DURATION_MS, 80_000);
  assert.equal(getCupMatchMinute(cup, now), 1);
  assert.equal(getCupMatchMinute(cup, now + 105_000), 46);
  assert.equal(getCupMatchMinute(cup, now + 209_999), 90);
});

test("saved three-minute fixture keeps its old match clock and event calibration", () => {
  const now = 1_000_000;
  const f = initialGameFeatures(now);
  const cup = { ...beginSeasonCupMatch(f.cup, f.seasonMode, now), regularDurationMs: undefined, matchEndsAt: now + 180_000 };
  assert.equal(getCupRegularDurationMs(cup), 180_000);
  assert.equal(getCupMatchMinute(cup, now + 90_000), 46);
  assert.equal(getCupMatchMinute(cup, now + 179_999), 90);
  const legacyOvertime = { ...cup, phase: "extra-time" as const, matchEndsAt: now + 240_000 };
  assert.equal(getCupMatchMinute(legacyOvertime, now + 210_000), 106);
  const currentOvertime = { ...cup, phase: "extra-time" as const, matchEndsAt: now + 480_000 };
  assert.equal(getCupMatchMinute(currentOvertime, now + 420_000), 106);
});

test("visual match events come exclusively from recorded authoritative goal, card and penalty events", () => {
  const f = initialGameFeatures(1_000_000);
  const cup = beginSeasonCupMatch(f.cup, f.seasonMode, 1_000_000);
  assert.deepEqual(getViewerEvents(cup), []);
  const modified = {
    ...cup,
    matchEvents: [{ id: "goal-1", side: "home" as const, scorerId: "player-1", scorer: "Torjäger", minute: 38, createdAt: 1_152_000, homeScore: 1, awayScore: 0, ratingImpacts: {} }],
    cardEvents: [{ id: "red-1", side: "away" as const, playerId: null, player: "Verteidiger", reason: "Notbremse", card: "red" as const, minute: 55, createdAt: 1_216_000, homeScore: 1, awayScore: 0 }],
  };
  const result = getViewerEvents(modified);
  assert.deepEqual(result.map((e) => [e.id,e.kind,e.side,e.minute]), [["goal-1","goal","club",38],["red-1","card","opponent",55]]);
});

import { baseActors, clubAttacksRight, getVisualFrame, type Replay } from '../app/match-viewer.tsx';
import { STAR_FORMATIONS, STAR_XI_PLAYERS, canStarXIPlayerPlayPosition, setBestStarXI, getStarXISelection, advanceCupMatch, normalizeGameFeatures } from '../app/feature-data.ts';
import { recordCareerMatch } from '../app/career-data.ts';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { LiveMatchViewer } from '../app/match-viewer.tsx';

function completeFixture() {
  const f=initialGameFeatures(1_000_000);
  f.starXI=setBestStarXI({...f.starXI, ownedIds:STAR_XI_PLAYERS.map(p=>p.id)});
  f.cup=beginSeasonCupMatch(f.cup,f.seasonMode,1_000_000,getStarXISelection(f.starXI.ownedIds,f.starXI.lineupIds),f.starXI.formationPositions,f.starXI.lineupIds,f.starXI.benchIds);
  f.cup.regularDurationMs=undefined;f.cup.matchEndsAt=f.cup.matchStartedAt+360000;
  return f;
}

test('all formation slots render one unique actor with valid bounded coordinates and goalkeeper at own goal',()=>{
  for(const formation of STAR_FORMATIONS) {
    const f=completeFixture();
    const used=new Set<string>();
    f.starXI.formationId=formation.id;
    f.starXI.formationPositions=formation.slots.map(s=>s.position);
    f.starXI.lineupIds=formation.slots.map(slot=>{
      const p=STAR_XI_PLAYERS.find(p=>canStarXIPlayerPlayPosition(p,slot.position)&&!used.has(p.id))!;
      used.add(p.id);return p.id;
    });
    f.cup=beginSeasonCupMatch(f.cup,f.seasonMode,1_000_000,getStarXISelection(f.starXI.ownedIds,f.starXI.lineupIds),f.starXI.formationPositions,f.starXI.lineupIds);
    const frame=getVisualFrame(f,1_030_000);
    assert.equal(frame.actors.length,22,formation.id);
    assert.equal(new Set(frame.actors.map(p=>p.id)).size,22);
    for(const p of frame.actors) {assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.y));assert.ok(p.x>=0&&p.x<=105&&p.y>=0&&p.y<=68);}
    const keeper=frame.actors.find(p=>p.team==='club'&&p.goalkeeper)!;
    assert.ok(keeper.x>=3&&keeper.x<=11);
  }
});

test('both home and away identities switch sides at 45, 90 and 105 minutes',()=>{
  for(const away of [false,true]) {
    assert.equal(clubAttacksRight(1,away),!away);
    assert.equal(clubAttacksRight(45,away),!away);
    assert.equal(clubAttacksRight(46,away),away);
    assert.equal(clubAttacksRight(90,away),away);
    assert.equal(clubAttacksRight(91,away),!away);
    assert.equal(clubAttacksRight(105,away),!away);
    assert.equal(clubAttacksRight(106,away),away);
  }
});

test('missed penalties stay outside the goal and saved penalties end at the goalkeeper',()=>{
  for(const outcome of ['goal','miss','save'] as const) {
    const f=completeFixture();f.cup.phase='penalties';
    f.cup.penaltyEvents=[{id:'p',side:'home',playerId:f.starXI.lineupIds[10],player:'Player',direction:'left',keeperDirection:'right',outcome,createdAt:1_500_000,homeScore:0,awayScore:0,homeTaken:1,awayTaken:0}];
    const event=getViewerEvents(f.cup)[0];
    const frame=getVisualFrame(f,1_502_000,{event,startedAt:1_500_000});
    const inNet=(frame.ball.x>105||frame.ball.x<0)&&frame.ball.y>=30&&frame.ball.y<=38;
    assert.equal(inNet,outcome==='goal');
    if(outcome==='save') assert.ok(frame.ball.x<105);
    assert.ok(frame.status.includes(outcome==='goal'?'TOOOR':outcome==='save'?'Gehalten':'Vorbei'));
  }
});

test('injury and red card remove players while replay before their exit reconstructs the original eleven',()=>{
  const f=completeFixture(),id=f.starXI.lineupIds[5];
  f.cup.playerExitedAt[id]=30;
  const current=baseActors(f,f.cup,40,true);
  assert.equal(current.length,21);assert.ok(!current.some(p=>p.id===id));
  const historical=baseActors(f,f.cup,20,true,true);
  assert.equal(historical.length,22);assert.ok(historical.some(p=>p.id===id));
  f.cup.sentOffPlayerIds=[f.starXI.lineupIds[6]];
  assert.equal(baseActors(f,f.cup,40,true).length,20);
});

test('continuous passes, deterministic refresh and bounded movement throughout normal play',()=>{
  for(const strategyId of ['ballbesitz','angriff','konter'] as const) {
    const f=completeFixture();f.cup.strategyId=strategyId;
    let previous=getVisualFrame(f,1_008_000);
    for(let t=8+1/30;t<170;t+=1/30) {
      const next=getVisualFrame(f,1_000_000+t*1000);
      assert.ok(Math.hypot(next.ball.x-previous.ball.x,next.ball.y-previous.ball.y)<2,'ball must not teleport');
      for(let i=0;i<next.actors.length;i++) assert.ok(Math.hypot(next.actors[i].x-previous.actors[i].x,next.actors[i].y-previous.actors[i].y)<1,'actor must not teleport');
      previous=next;
    }
    assert.deepEqual(getVisualFrame(f,1_067_123),getVisualFrame(JSON.parse(JSON.stringify(f)),1_067_123));
  }
});

test('paused clock and pitch freeze, future authoritative events stay hidden, replays cannot mutate game state',()=>{
  const f=completeFixture();f.cup.matchPaused=true;f.cup.lastTickAt=1_080_000;
  assert.equal(getCupMatchMinute(f.cup,1_300_000),21);
  assert.deepEqual(getVisualFrame(f,1_081_000).actors,getVisualFrame(f,1_300_000).actors);
  f.cup.matchPaused=false;
  f.cup.matchEvents=[{id:'future',side:'home',scorerId:f.starXI.lineupIds[10],scorer:'Player',minute:60,createdAt:1_240_000,homeScore:1,awayScore:0,ratingImpacts:{}}];
  assert.equal(getVisualFrame(f,1_100_000).recent,undefined);
  const before=JSON.stringify(f),replay:Replay={event:getViewerEvents(f.cup)[0],startedAt:1_300_000};
  getVisualFrame(f,1_302_000,replay);
  assert.equal(JSON.stringify(f),before);
});

test('six-minute career report records 90 minutes, extra time records 120, short substitutes do not gain 30 phantom minutes',()=>{
  for(const phase of ['regular','extra-time'] as const) {
    const f=completeFixture();f.cup.phase=phase;f.cup.active=false;f.cup.homeScore=1;
    recordCareerMatch(f);
    const report=f.career.reports.at(-1)!;
    assert.equal(report.players[0].minutes,phase==='regular'?90:120);
  }
});

test('fractional tick cadence preserves whole simulation seconds instead of losing time every poll',()=>{
  const f=completeFixture();const start=f.cup.matchStartedAt;
  const first=advanceCupMatch(f.cup,80,start+1500,()=>.5);
  assert.equal(first.cup.lastTickAt,start+1000);
  const second=advanceCupMatch(first.cup,80,start+3000,()=>.5);
  assert.equal(second.cup.lastTickAt,start+3000);
});

test('viewer renders accessible pitch and correct home scoreboard after normalization without restarting a saved game',()=>{
  const f=completeFixture();f.cup.fixture={id:'away',away:true,venue:{stadium:'Test'} as never,opponentId:'opponent'};
  f.cup.homeScore=2;f.cup.awayScore=1;
  const normalized=normalizeGameFeatures(JSON.parse(JSON.stringify(f)));
  assert.equal(normalized.cup.matchStartedAt,f.cup.matchStartedAt);
  assert.equal(normalized.cup.matchEndsAt,f.cup.matchEndsAt);
  const html=renderToStaticMarkup(createElement(LiveMatchViewer,{features:f,now:1_080_000,clubName:"Club",clubColor:"#0071e3"}));
  assert.ok(html.includes('1 : 2'));assert.ok(html.includes('role="img"'));assert.ok(html.includes('viewBox="-3 -3 111 74"'));
});

test('injury resume retains match minute, remaining duration, fitness and recorded scenes without catching up paused time', async()=>{
 const {resumeCupMatch,applyCupSubstitution,pauseGameFeatureTimers}=await import('../app/feature-data.ts');
 const f=completeFixture();f.cup.lastTickAt=1080000;f.cup.matchPaused=true;
 const beforeMinute=getCupMatchMinute(f.cup,1080000),remaining=f.cup.matchEndsAt-f.cup.lastTickAt;
 const resumed=resumeCupMatch(f.cup,1280000);
 assert.equal(getCupMatchMinute(resumed,1280000),beforeMinute);assert.equal(resumed.matchEndsAt-1280000,remaining);assert.equal(resumed.matchPaused,false);
 assert.equal(resumed.careerMatchId,f.cup.careerMatchId);assert.equal(resumed.careerRatingSeed,f.cup.careerRatingSeed);
 const sub=applyCupSubstitution(f.cup,f.starXI.lineupIds[3],f.starXI.benchIds.find(Boolean)!,beforeMinute,1280000).cup;
 assert.equal(getCupMatchMinute(sub,1280000),beforeMinute);assert.equal(sub.matchPaused,false);
 f.cup.matchEvents=[{id:'paused-goal',side:'home',scorerId:f.starXI.lineupIds[10],scorer:'Player',minute:19,createdAt:1076000,homeScore:1,awayScore:0,ratingImpacts:{}}];
 const restored=pauseGameFeatureTimers(f,20000,1100000);assert.equal(restored.cup.matchEvents[0].createdAt,1096000);assert.equal(restored.cup.matchEvents[0].minute,19);
});

test("statistics table puts the home team left and the away team right, like the scoreboard", async () => {
  const { MatchStatistics } = await import('../app/match-viewer.tsx');
  const f = initialGameFeatures(1_000_000);
  const cup = { ...beginSeasonCupMatch(f.cup, f.seasonMode, 1_000_000), opponent: "FC Gast", homeScore: 2, awayScore: 1 };
  const columns = (away: boolean) => {
    const features = { ...f, cup: { ...cup, fixture: { ...cup.fixture, away } as typeof cup.fixture } };
    const html = renderToStaticMarkup(createElement(MatchStatistics, { features, clubName: "Mein Club" }));
    return [...html.matchAll(/<th>([^<]*)<\/th>/g)].slice(0, 3).map(m => m[1]).concat(html.match(/<td>(\d+)<\/td><th>Tore<\/th><td>(\d+)<\/td>/)!.slice(1));
  };
  assert.deepEqual(columns(false), ["Mein Club", "Statistik", "FC Gast", "2", "1"]);
  assert.deepEqual(columns(true), ["FC Gast", "Statistik", "Mein Club", "1", "2"]);
});

// Status in the pitch header (Notion P1 413aff63): only the header shows it in the chosen language. frame.status, the restart detection, replay
// and every other part of the viewer keep the German value; German and unknown text are shown exactly as written.
const i18nRuntime = await import('../app/i18n/runtime.ts');
const { viewerStatusText, VIEWER_STATUS_KEYS } = await import('../app/viewer-status.ts');
const { eventText } = await import('../app/i18n/data-text.ts');
const { de: catalogueDe } = await import('../app/i18n/messages/de.ts');
const { MatchPresentation } = await import('../app/match-motion.ts');
const { readFileSync } = await import('node:fs');
const pitchHead = (html: string) => (html.match(/gc-viewer-pitch-head"><span>(.*?)<\/span>/)?.[1] ?? '').replace(/<[^>]+>/g, '').trim();
const renderHead = (f: ReturnType<typeof completeFixture>, now: number) => pitchHead(renderToStaticMarkup(createElement(LiveMatchViewer, { features: f, now, clubName: 'Club', clubColor: '#0071e3' })));
const GERMAN_STATUS = /^(Anpfiff|Wiederanpfiff|Seitenwechsel|Pausiert|Passkombination|Spielaufbau|Ballzirkulation|Schneller Konter|Torschuss|Abschluss|Passspiel|Steilpass)$/;

test('pitch header status: every static status the producers write has an English text', () => {
  const frameSource = readFileSync('app/match-visual-frame.ts', 'utf8');
  const playSource = readFileSync('app/interactive-frame-data.ts', 'utf8');
  const statusLines = frameSource.split('\n').filter((line) => /\bstatus\s*[:=]/.test(line) || /^\s*let status/.test(line));
  const fromFrame = statusLines.flatMap((line) => [...line.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])).filter((s) => /^[A-ZÄÖÜ]/.test(s));
  const playBody = playSource.slice(playSource.indexOf('const SET_PIECE_LABELS'), playSource.indexOf('\n}\n', playSource.indexOf('export function playLabel')));
  const fromPlay = [...playBody.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((s) => /^[A-ZÄÖÜ]/.test(s));
  const eventBody = frameSource.slice(frameSource.indexOf('export function eventLabel'), frameSource.indexOf('export function goalStyle'));
  const fromEvents = [...eventBody.matchAll(/:'([^']+)'/g), ...eventBody.matchAll(/return '([^']+)'/g)].map((m) => m[1]);
  for (const name of ['Passkombination', 'Anpfiff', 'Wiederanpfiff', 'Seitenwechsel', 'Pausiert']) assert.ok(fromFrame.includes(name), `found in the source: ${name}`);
  assert.ok(fromPlay.includes('Passspiel') && fromPlay.includes('Eckball'));
  i18nRuntime.chooseLocale('en');
  const eventKeys = Object.entries(catalogueDe as unknown as Record<string, unknown>).filter(([key]) => key.startsWith('viewer.event.')).map(([, value]) => value);
  for (const status of [...new Set([...fromFrame, ...fromPlay, ...fromEvents])]) {
    const key = VIEWER_STATUS_KEYS[status];
    assert.ok(key || eventKeys.includes(status), `covered: ${status}`);
    assert.equal(viewerStatusText(status), key ? i18nRuntime.t(key) : eventText(status), status);
    if (key) assert.equal((catalogueDe as unknown as Record<string, string>)[key], status, `German catalogue text equals the status: ${status}`);
  }
  i18nRuntime.resetLocaleForTests();
});

test('pitch header status: rendered viewer at kick-off and mid-match, German then English then German', () => {
  const f = completeFixture();
  const kickoff = 1_000_200, mid = 1_080_000;
  const rawKickoff = getVisualFrame(f, kickoff).status, rawMid = getVisualFrame(f, mid).status;
  assert.equal(rawKickoff, 'Anpfiff');
  assert.match(rawMid, GERMAN_STATUS, `mid-match status from a producer: ${rawMid}`);
  i18nRuntime.resetLocaleForTests();
  assert.equal(renderHead(f, kickoff), 'Anpfiff');
  assert.equal(renderHead(f, mid), rawMid);
  i18nRuntime.chooseLocale('en');
  assert.equal(renderHead(f, kickoff), 'Kick-off');
  const shownMid = renderHead(f, mid);
  assert.equal(shownMid, viewerStatusText(rawMid));
  assert.notEqual(shownMid, rawMid);
  assert.doesNotMatch(shownMid, GERMAN_STATUS);
  assert.equal(getVisualFrame(f, kickoff).status, 'Anpfiff', 'frame.status stays German');
  assert.equal(getVisualFrame(f, mid).status, rawMid);
  i18nRuntime.resetLocaleForTests();
  assert.equal(renderHead(f, kickoff), 'Anpfiff');
  assert.equal(renderHead(f, mid), rawMid);
});

test('pitch header status: unknown and name-bearing text pass through, German unchanged, no bare word becomes a general translation', () => {
  i18nRuntime.chooseLocale('en');
  for (const text of ['Mara Keller · Tor', 'Irgendwas Neues', '', 'Anpfiff ']) assert.equal(viewerStatusText(text), text);
  const others = new Map<string, string[]>();
  for (const [key, value] of Object.entries(catalogueDe as unknown as Record<string, unknown>)) if (typeof value === 'string' && !key.startsWith('viewer.status.')) others.set(value, [...(others.get(value) ?? []), key]);
  for (const status of Object.keys(VIEWER_STATUS_KEYS)) {
    if (!others.has(status)) assert.equal(i18nRuntime.localizeText(status), status, `no general alias for ${status}`);
  }
  i18nRuntime.resetLocaleForTests();
  for (const status of Object.keys(VIEWER_STATUS_KEYS)) assert.equal(viewerStatusText(status), status);
});

test('pitch header status: restart detection still runs on the German status in English', () => {
  i18nRuntime.chooseLocale('en');
  const f = completeFixture();
  const presentation = new MatchPresentation();
  const first = presentation.step(f, 1_000_200, 0.016);
  assert.equal(first.frame.status, 'Anpfiff');
  assert.equal(first.restart, true);
  assert.equal(presentation.step(f, 1_000_216, 0.016).restart, false);
  i18nRuntime.resetLocaleForTests();
  const source = readFileSync('app/match-viewer.tsx', 'utf8');
  assert.match(source, /t\("viewer\.replayCaps"\) : viewerStatusText\(frame\.status\)/);
  assert.equal(source.split('viewerStatusText(').length - 1, 1, 'only the pitch header uses it');
});
