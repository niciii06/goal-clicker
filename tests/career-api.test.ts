import { createJourney, fixtureFor } from '../app/travel-data.ts';
import { SEASON_CLUBS } from '../app/travel-geography.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { getTableColumns } from 'drizzle-orm';
import { coopRooms } from '../db/schema.ts';
import { initialGameFeatures, normalizeGameFeatures, resolveTransferInsiderEvent, setBestStarXI, STAR_PACKS, STAR_XI_PLAYERS, TRANSFER_DEADLINE_LOAN_CHANCE, TRANSFER_OFFER_DURATION_MS, TRANSFER_PAID_SALE_CHANCE, TRANSFER_SALE_CHANCE } from '../app/feature-data.ts';
const SCRAP_PRICE = STAR_PACKS.find(p => p.id === 'scrap')!.price;
import { beginSeasonCupMatch, getStarXISelection, getStarXIPlayer } from '../app/feature-data';
import { draftMatch } from '../app/match-commands';
import { prepareCareerMatch } from '../app/career-data';
import { getReachedLeague } from '../app/season-progression.ts';
import { emptyPlayerStats, getAlbumGroups, getCareerCard, hasPotential } from '../app/career-data.ts';
import { MULTIPLAYER_PROTOCOL_VERSION } from '../app/multiplayer-protocol.ts';
import type { GameFeatures } from '../app/feature-data.ts';
type TestResponse = { room: { game: { features: GameFeatures } }; error?: string };
import type { RoomRow, RoomUpdate } from '../db/index.ts';
import { installLightRoomMocks } from './helpers/light-room-mock.ts';

const { GoalClickerDatabase }=await import('../db/index.ts');
const { POST,GET }=await import('../app/api/multiplayer/route.ts');
let row: RoomRow;
GoalClickerDatabase.prototype.getRoom=async code=>code===row.code?structuredClone(row):null;
GoalClickerDatabase.prototype.updateRoom=async(code,values:RoomUpdate,conditions={})=>{
  if(code!==row.code||conditions.sharedStateVersion!==undefined&&conditions.sharedStateVersion!==row.sharedStateVersion||conditions.lastPassiveAt!==undefined&&conditions.lastPassiveAt!==row.lastPassiveAt)return null;
  row={...row,...values};return structuredClone(row);
};
installLightRoomMocks(GoalClickerDatabase);
function setup(features=initialGameFeatures()) {
 const now=new Date().toISOString();
 const defaults=Object.fromEntries(Object.entries(getTableColumns(coopRooms)).map(([key,col])=>[key,col.default??null]));
 row={...defaults,code:'CAREER',hostPlayerId:'host-player-123',hostName:'Nicolas',guestPlayerId:'guest-player-123',guestName:'Silvan',hostLastSeenAt:now,guestLastSeenAt:now,lastPassiveAt:now,updatedAt:now,sharedFeaturesJson:JSON.stringify(features)} as RoomRow;
}
async function action(action:string,extra:Record<string,unknown>={},playerId='host-player-123') {
 const response=await POST(new Request('http://localhost/api/multiplayer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,code:'CAREER',playerId,protocol:MULTIPLAYER_PROTOCOL_VERSION,...extra})}));
 return {status:response.status,data:await response.json() as TestResponse};
}
test('API protects career state from obsolete clients and unknown players',async()=>{
 setup();const previous=row.sharedFeaturesJson;
 const old=await action('album-claim',{groupId:'custom',protocol:2});assert.equal(old.status,426);assert.equal(row.sharedFeaturesJson,previous);
 const unauthorized=await action('album-claim',{groupId:'custom'},'not-a-member-123');assert.equal(unauthorized.status,403);assert.equal(row.sharedFeaturesJson,previous);
});
test('API album reward is persisted once and visible to both room members',async()=>{
 const f=initialGameFeatures(),nation=getAlbumGroups(f.career).find(g=>g.id.startsWith('nation-')&&g.total===1)!;
 f.starXI.ownedIds=[STAR_XI_PLAYERS.find(p=>p.countryCode===nation.id.slice(7))!.id];setup(f);
 const claimed=await action('album-claim',{groupId:nation.id});assert.equal(claimed.status,200);assert.equal(claimed.data.room.game.features.starXI.fragments,500);
 const again=await action('album-claim',{groupId:nation.id},'guest-player-123');assert.equal(again.status,409);assert.equal(JSON.parse(row.sharedFeaturesJson).starXI.fragments,500);
 const response=await GET(new Request(`http://localhost/api/multiplayer?code=CAREER&playerId=guest-player-123&protocol=${MULTIPLAYER_PROTOCOL_VERSION}`));assert.equal(response.status,200);
 const viewed=await response.json() as TestResponse;assert.equal(viewed.room.game.features.starXI.fragments,500);assert.ok(viewed.room.game.features.career.claimedAlbumRewards.includes(nation.id));
});
test('API kickoff snapshots form and special bonuses, tick finishes with awards and derby reward only once',async()=>{
 let f=initialGameFeatures();f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.map(p=>p.id)});f=normalizeGameFeatures(f);
 const player=f.starXI.lineupIds[1];f.career.players[player]={...emptyPlayerStats(),recent:[8,8,8,8,8],appearances:25};f.career.milestoneCards[player]=['loyal'];f.seasonMode.matchday=9;f.career.seasonMatches=9;if(fixtureFor(f,'season').away)f.travel.journey=createJourney(fixtureFor(f,'season'),Date.now()-180000,()=>.9);setup(f);
 const started=await action('cup-start',{mode:'season'});assert.equal(started.status,200,JSON.stringify(started.data));
 let current=started.data.room.game.features;assert.ok(current.cup.careerMatchId);assert.ok((current.cup.careerBonuses?.[player] ?? 0)>0);
 delete current.cup.simulation; // Legacy save: isolate existing reward/progression checks.
 current.cup.homeScore=2;current.cup.awayScore=0;current.cup.lastTickAt=current.cup.matchEndsAt;current.cup.matchStartedAt=Date.now()-180001;current.cup.matchEndsAt=Date.now()-1;
 current.career.rivals[`rival:${current.cup.opponent.toLocaleLowerCase('de-CH')}`]={opponent:current.cup.opponent,played:3,wins:2,draws:0,losses:1,goalsFor:3,goalsAgainst:2,closeGames:3,active:true,lastResults:['1:0'],lastPlayedAt:1};
 row.sharedFeaturesJson=JSON.stringify(current);
 const finished=await action('cup-tick');assert.equal(finished.status,200,JSON.stringify(finished.data));current=finished.data.room.game.features;
 assert.equal(current.cup.active,false);assert.equal(current.career.reports.length,1);assert.equal(current.career.awards.length,1);assert.equal(current.career.awards[0].matchesTracked,10);assert.equal(current.starXI.fragments,400);
 const after=await action('cup-tick');assert.equal(after.status,200);assert.equal(after.data.room.game.features.career.reports.length,1);assert.equal(after.data.room.game.features.starXI.fragments,400);
});
test('API concurrent collection claims cannot pay twice',async()=>{
 const f=initialGameFeatures(),nation=getAlbumGroups(f.career).find(g=>g.id.startsWith('nation-')&&g.total===1)!;f.starXI.ownedIds=[STAR_XI_PLAYERS.find(p=>p.countryCode===nation.id.slice(7))!.id];setup(f);
 const results=await Promise.all([action('album-claim',{groupId:nation.id}),action('album-claim',{groupId:nation.id},'guest-player-123')]);
 assert.ok(results.some(r=>r.status===200));assert.equal(JSON.parse(row.sharedFeaturesJson).starXI.fragments,500);assert.equal(JSON.parse(row.sharedFeaturesJson).career.claimedAlbumRewards.filter((id:string)=>id===nation.id).length,1);
});
test('API bulk claim collects all complete groups once, including concurrent individual claims',async()=>{
 const f=initialGameFeatures();f.starXI.ownedIds=STAR_XI_PLAYERS.filter(p=>p.countryCode==='CH'||p.isCustom).map(p=>p.id);setup(f);
 const normalized=normalizeGameFeatures(f),groups=getAlbumGroups(normalized.career).filter(g=>!g.claimed&&g.collected===g.total);
 assert.ok(groups.length>1);const expected=groups.reduce((sum,g)=>sum+g.reward,0);
 const results=await Promise.all([action('album-claim',{groupId:'all'}),action('album-claim',{groupId:groups[0].id},'guest-player-123')]);
 assert.ok(results.some(r=>r.status===200));
 const saved=JSON.parse(row.sharedFeaturesJson);assert.equal(saved.starXI.fragments,expected);
 assert.equal(saved.career.claimedAlbumRewards.length,groups.length);
 const again=await action('album-claim',{groupId:'all'});assert.equal(again.status,409);assert.equal(JSON.parse(row.sharedFeaturesJson).starXI.fragments,expected);
});

test('API scrap purchases charge exactly once under concurrent requests, persist cards and reject outdated clients',async()=>{
 setup();row.sharedCoins=SCRAP_PRICE;
 const old=await action('star-pack',{packId:'scrap',protocol:4});assert.equal(old.status,426);assert.equal(row.sharedCoins,SCRAP_PRICE);
 const results=await Promise.all([action('star-pack',{packId:'scrap'}),action('star-pack',{packId:'scrap'},'guest-player-123')]);
 assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(row.sharedCoins,0);
 const saved=JSON.parse(row.sharedFeaturesJson);assert.equal(saved.starXI.ownedIds.length,1);assert.equal(saved.starPackReveal.packId,'scrap');assert.ok(saved.starPackReveal.player.rating<=69);assert.equal(saved.starPackReveal.player.countryCode,'IN');
 const fail=await action('star-pack',{packId:'scrap'});assert.notEqual(fail.status,200);assert.equal(row.sharedCoins,0);assert.equal(JSON.parse(row.sharedFeaturesJson).starXI.ownedIds.length,1);
});
test('API random scrap purchases allow duplicates and persist a playable team for a season game',async()=>{
 setup();row.sharedCoins=SCRAP_PRICE*500;
 let purchases=0;
 while(purchases<500){
  const result=await action('star-pack',{packId:'scrap'});assert.equal(result.status,200,JSON.stringify(result.data));purchases++;
  assert.equal(row.sharedCoins,SCRAP_PRICE*(500-purchases));
  const saved=result.data.room.game.features;
  assert.ok(saved.starXI.ownedIds.length<=purchases);
  if(saved.starXI.lineupIds.filter(Boolean).length===11)break;
 }
 let f=normalizeGameFeatures(JSON.parse(row.sharedFeaturesJson));assert.equal(f.starXI.lineupIds.filter(Boolean).length,11);
 // Existing away-travel requirement is preserved; complete that same journey.
 if(fixtureFor(f,'season').away)f.travel.journey=createJourney(fixtureFor(f,'season'),Date.now()-180000,()=>.9);row.sharedFeaturesJson=JSON.stringify(f);
 const started=await action('cup-start',{mode:'season'});assert.equal(started.status,200,JSON.stringify(started.data));assert.equal(started.data.room.game.features.cup.active,true);
 f=started.data.room.game.features;delete f.cup.simulation; // Legacy in-progress save compatibility.
 f.cup.homeScore=1;f.cup.awayScore=0;f.cup.lastTickAt=f.cup.matchEndsAt;f.cup.matchStartedAt=Date.now()-180001;f.cup.matchEndsAt=Date.now()-1;row.sharedFeaturesJson=JSON.stringify(f);
 const finished=await action('cup-tick');assert.equal(finished.status,200);assert.equal(finished.data.room.game.features.cup.active,false);assert.equal(finished.data.room.game.features.career.reports.length,1);
 const again=await action('cup-tick');assert.equal(again.data.room.game.features.career.reports.length,1);
});

test('API interactive edits validate atomically and normal completion is persisted once',async()=>{
 const f=initialGameFeatures();f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.map(p=>p.id)});const start=Date.now()-14000;
 f.cup=beginSeasonCupMatch(f.cup,f.seasonMode,start,getStarXISelection(f.starXI.ownedIds,f.starXI.lineupIds),f.starXI.formationPositions,f.starXI.lineupIds,f.starXI.benchIds);prepareCareerMatch(f);setup(f);
 assert.equal((await action('cup-edit')).status,200);let current=JSON.parse(row.sharedFeaturesJson) as GameFeatures;current.cup.matchStartedAt-=4000;current.cup.matchEndsAt-=4000;row.sharedFeaturesJson=JSON.stringify(current);
 assert.equal((await action('cup-tick')).status,200);current=JSON.parse(row.sharedFeaturesJson);assert.ok(current.cup.matchPaused);
 const d=draftMatch(current),bad={...d,lineup:[...d.lineup]};bad.lineup[1]=bad.lineup[0];assert.equal((await action('cup-batch',{draft:bad})).status,409);assert.equal(JSON.parse(row.sharedFeaturesJson).cup.substitutionsUsed,0);
 let count=0;for(let slot=0;slot<11&&count<2;slot++){const id=current.starXI.benchIds.find(id=>id&&!d.lineup.includes(id)&&getStarXIPlayer(id)?.positions.includes(current.starXI.formationPositions[slot]));if(id){d.lineup[slot]=id;count++;}}
 (d as typeof d&{strategy?:string}).strategy='angriff';assert.equal(count,2);const confirmed=await action('cup-batch',{draft:d});assert.equal(confirmed.status,200,JSON.stringify(confirmed.data));assert.equal(confirmed.data.room.game.features.cup.substitutionsUsed,2);assert.equal(confirmed.data.room.game.features.cup.strategyId,current.cup.strategyId,'a legacy strategy field is ignored');
 assert.equal((await action('star-lineup',{lineupIndex:0,starPlayerId:d.lineup[0]})).status,409);
 const removed=await action('cup-quick');assert.notEqual(removed.status,200);assert.ok(JSON.parse(row.sharedFeaturesJson).cup.active);
 let finished=await action('cup-tick');
 for(let i=0;i<20&&finished.data.room.game.features.cup.active;i++){
  if(finished.data.room.game.features.cup.matchPaused)assert.equal((await action('cup-resume')).status,200);
  const saved=JSON.parse(row.sharedFeaturesJson) as GameFeatures;saved.cup.matchStartedAt-=400000;saved.cup.matchEndsAt-=400000;saved.cup.lastTickAt-=400000;row.sharedFeaturesJson=JSON.stringify(saved);
  finished=await action('cup-tick');assert.equal(finished.status,200,JSON.stringify(finished.data));
 }
 assert.equal(finished.data.room.game.features.cup.active,false);assert.equal(finished.data.room.game.features.career.reports.length,1);
 const again=await action('cup-tick');assert.equal(again.status,200);assert.equal(again.data.room.game.features.career.reports.length,1);assert.equal(again.data.room.game.features.cup.homeScore,finished.data.room.game.features.cup.homeScore);
});
test('API season home match pays the ticket income once and records it on the report',async()=>{
 let f=initialGameFeatures();f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.filter(p=>p.rating<90).slice(0,40).map(p=>p.id)});f=normalizeGameFeatures(f);
 assert.equal(fixtureFor(f,'season').away,false);
 setup(f);
 const started=await action('cup-start',{mode:'season'});assert.equal(started.status,200,JSON.stringify(started.data));
 f=started.data.room.game.features;delete f.cup.simulation;
 f.cup.homeScore=2;f.cup.awayScore=1;f.cup.lastTickAt=f.cup.matchEndsAt;f.cup.matchStartedAt=Date.now()-180001;f.cup.matchEndsAt=Date.now()-1;row.sharedFeaturesJson=JSON.stringify(f);
 const before=row.sharedCoins;
 const finished=await action('cup-tick');assert.equal(finished.status,200,JSON.stringify(finished.data));
 const tickets=finished.data.room.game.features.career.reports.at(-1)?.tickets;
 assert.ok(tickets&&tickets.attendance>0&&tickets.income>0,JSON.stringify(tickets));
 // Passive income may add a little between the requests, the takings arrive in full.
 assert.ok(row.sharedCoins-before>=tickets.income,`${row.sharedCoins-before} < ${tickets.income}`);
 assert.ok(finished.data.room.game.features.history.some(e=>e.title==='Ticketeinnahmen'));
 const coins=row.sharedCoins;
 const again=await action('cup-tick');assert.equal(again.status,200);
 assert.ok(row.sharedCoins-coins<tickets.income);
 assert.equal(again.data.room.game.features.history.filter(e=>e.title==='Ticketeinnahmen').length,1);
});
function offerFeatures(now=Date.now()) {
 let f=initialGameFeatures(now);f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.slice(0,60).map(p=>p.id)});f=normalizeGameFeatures(f);
 const values=[0.31,0,0,0,0];let index=0;
 return resolveTransferInsiderEvent(f,()=>values[index++]??0.5,now).features;
}
test('API sale offers are answered once by whoever is first in the world',async()=>{
 const f=offerFeatures();const offer=f.transferSaga.pendingOffer!;assert.ok(offer.fee>0);
 setup(f);const before=row.sharedCoins;
 const sold=await action('transfer-accept');assert.equal(sold.status,200,JSON.stringify(sold.data));
 const saved=sold.data.room.game.features;
 assert.equal(saved.transferSaga.pendingOffer,null);
 assert.equal(saved.starXI.ownedIds.includes(offer.playerId!),false);
 assert.ok(row.sharedCoins-before>=offer.fee);
 const late=await action('transfer-decline',{},'guest-player-123');assert.equal(late.status,409);
 assert.equal(JSON.parse(row.sharedFeaturesJson).transferSaga.unhappy.length,0);
});
test('API keeping the player resets his milestones once for the whole world, an unanswered offer lapses without any',async()=>{
 const withMilestones=(f:GameFeatures)=>{const id=f.transferSaga.pendingOffer!.playerId!;f.career.players[id]={...emptyPlayerStats(),appearances:30,goals:12,minutes:2400};return {f:normalizeGameFeatures(JSON.parse(JSON.stringify(f))),id};};
 const {f,id}=withMilestones(offerFeatures());assert.ok(f.transferSaga.pendingOffer!.fee>0);
 const lost=getCareerCard(f.career,getStarXIPlayer(id)!).bonus;assert.ok(lost>0||hasPotential(getStarXIPlayer(id)!));
 setup(f);
 // Two seats answer at the same time: exactly one answer counts.
 const [a,b]=await Promise.all([action('transfer-decline',{},'guest-player-123'),action('transfer-decline',{},'host-player-123')]);
 assert.deepEqual([a.status,b.status].sort(),[200,409]);
 const saved=JSON.parse(row.sharedFeaturesJson) as GameFeatures;
 assert.equal(saved.transferSaga.unhappy.length,0,'no temporary penalty any more');
 assert.equal(saved.transferSaga.latestEvent?.outcome,'declined');
 assert.equal(saved.transferSaga.archive.filter(e=>e.outcome==='declined').length,1,'answered once');
 assert.ok(saved.starXI.ownedIds.includes(id));
 if(!hasPotential(getStarXIPlayer(id)!)){assert.equal(saved.career.milestoneCards[id],undefined);assert.equal(getCareerCard(normalizeGameFeatures(saved).career,getStarXIPlayer(id)!).bonus,0,'the reset survives the world normalisation');}
 const late=await action('transfer-accept');assert.equal(late.status,409,'nothing left to sell');
 const expiring=withMilestones(offerFeatures(Date.now()-TRANSFER_OFFER_DURATION_MS-1000));setup(expiring.f);
 const expired=await action('transfer-insider-event');assert.equal(expired.status,200);
 const lapsed=expired.data.room.game.features;
 assert.equal(lapsed.transferSaga.pendingOffer,null);
 assert.equal(lapsed.transferSaga.latestEvent?.headline,'Angebot verfallen');
 assert.equal(lapsed.transferSaga.unhappy.length,0);
 assert.deepEqual(lapsed.career.milestoneCards[expiring.id],expiring.f.career.milestoneCards[expiring.id],'no reset when nobody answered');
 setup(offerFeatures());const open=await action('transfer-insider-event');
 assert.ok(open.data.room.game.features.transferSaga.pendingOffer,'an open offer stays open');
});
test('API a fee-free contract end leaves the world automatically and once, pays nothing and keeps the milestones of the others',async()=>{
 // Math.random stays at one value for the whole request, so other draws of the route cannot shift the outcome. On the
 // transfer deadline day this value is a sale (loan chance up to the sale chance) and too high for a paid offer.
 const roll=TRANSFER_DEADLINE_LOAN_CHANCE+TRANSFER_SALE_CHANCE/2;
 assert.ok(roll>=TRANSFER_PAID_SALE_CHANCE,'the roll must mean a contract end, check the transfer chances');
 const now=Date.now();
 let f=initialGameFeatures(now);f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.filter(p=>!hasPotential(p)).slice(0,60).map(p=>p.id)});f=normalizeGameFeatures(f);
 const squad=[...f.starXI.lineupIds,...f.starXI.benchIds].filter(Boolean);
 for(const id of squad)f.career.players[id]={...emptyPlayerStats(),appearances:30,minutes:2400,goals:12,assists:6,motm:2,points:40};
 f.transferSaga={...f.transferSaga,nextAt:1,deadlineDayStartedAt:now-1000,deadlineDayEndsAt:now+3600000};
 f=normalizeGameFeatures(JSON.parse(JSON.stringify(f)));
 const bonuses=(features:GameFeatures)=>Object.fromEntries(squad.map(id=>[id,getCareerCard(normalizeGameFeatures(features).career,getStarXIPlayer(id)!).bonus]));
 const before=bonuses(f);assert.ok(squad.every(id=>before[id]>0),'every squad card has milestones to lose');
 setup(f);const goals=[row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals];
 const contractEnds=(features:GameFeatures)=>features.transferSaga.archive.filter(e=>e.outcome==='sale');
 const random=Math.random;Math.random=()=>roll;
 let results;
 try{
  // Both seats ask for the due rumour at the same time; then one of them asks again.
  results=await Promise.all([action('transfer-insider-event'),action('transfer-insider-event',{},'guest-player-123')]);
  results.push(await action('transfer-insider-event'));
 }finally{Math.random=random;}
 for(const result of results)assert.equal(result.status,200,JSON.stringify(result.data));
 const saved=JSON.parse(row.sharedFeaturesJson) as GameFeatures;
 assert.equal(contractEnds(saved).length,1,'exactly one departure');
 const [event]=contractEnds(saved);const id=event.playerId!;
 assert.ok(squad.includes(id));
 assert.equal(event.fee,0);assert.equal(event.reason,'Vertragsende');
 assert.equal(saved.transferSaga.pendingOffer,null,'nothing to decide');
 assert.deepEqual([row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals],goals,'no proceeds');
 for(const seat of ['host-player-123','guest-player-123']){
  const response=await GET(new Request(`http://localhost/api/multiplayer?code=CAREER&playerId=${seat}&protocol=${MULTIPLAYER_PROTOCOL_VERSION}`));
  const seen=(await response.json() as TestResponse).room.game.features;
  assert.equal(seen.starXI.ownedIds.includes(id),false,`${seat} sees the player gone`);
  assert.deepEqual(contractEnds(seen).map(e=>e.id),[event.id],`${seat} sees one result`);
  assert.equal(seen.transferSaga.latestEvent?.id,event.id);
  assert.equal(seen.transferSaga.pendingOffer,null);
 }
 const after=bonuses(saved);
 for(const other of squad.filter(other=>other!==id))assert.equal(after[other],before[other],`${other} keeps its milestones`);
 for(const other of squad.filter(other=>other!==id))assert.deepEqual(saved.career.milestoneCards[other],f.career.milestoneCards[other]);
 assert.deepEqual(saved.career.players[id],f.career.players[id],'the statistics of the departed card stay');
 assert.ok(saved.career.collectedIds.includes(id),'the album keeps the card');
});
// A full world: four seats (COOP_ROLES) answer one paid offer at the same moment with the same answer. Which seat
// comes first is up to the scheduler, so only the outcome is checked, never the winner. The fee-free contract end is
// covered by the test above.
const FOUR_SEATS=['host-player-123','guest-player-123','player3-player-123','player4-player-123'];
function setupFourSeats(features:GameFeatures){
 setup(features);const now=new Date().toISOString();
 row={...row,player3PlayerId:FOUR_SEATS[2],player3Name:'Lea',player3LastSeenAt:now,player4PlayerId:FOUR_SEATS[3],player4Name:'Timo',player4LastSeenAt:now};
}
function fourSeatOffer(){
 const now=Date.now();
 let f=initialGameFeatures(now);f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.filter(p=>!hasPotential(p)).slice(0,60).map(p=>p.id)});f=normalizeGameFeatures(f);
 const values=[0.31,0,0,0,0];let index=0;
 f=resolveTransferInsiderEvent(f,()=>values[index++]??0.5,now).features;
 const offer=f.transferSaga.pendingOffer!;
 assert.ok(offer&&offer.fee>0&&offer.playerId,'a paid offer');
 const squad=[...f.starXI.lineupIds,...f.starXI.benchIds].filter(Boolean);
 const others=squad.filter(id=>id!==offer.playerId).slice(0,3);
 for(const id of [offer.playerId!,...others])f.career.players[id]={...emptyPlayerStats(),appearances:30,minutes:2400,goals:12,assists:6,motm:2,points:40};
 f=normalizeGameFeatures(JSON.parse(JSON.stringify(f)));
 const bonus=(features:GameFeatures,id:string)=>getCareerCard(normalizeGameFeatures(features).career,getStarXIPlayer(id)!).bonus;
 assert.ok(bonus(f,offer.playerId!)>0&&others.every(id=>bonus(f,id)>0),'the offered card and the others have milestones to lose');
 return {f,offer,id:offer.playerId!,others,bonus};
}
async function answerFromEverySeat(answer:string){
 const results=await Promise.all(FOUR_SEATS.map(seat=>action(answer,{},seat)));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409,409,409],'exactly one answer counts');
}
async function everySeatSees(check:(features:GameFeatures,seat:string)=>void){
 const views=[];
 for(const seat of FOUR_SEATS){
  const response=await GET(new Request(`http://localhost/api/multiplayer?code=CAREER&playerId=${seat}&protocol=${MULTIPLAYER_PROTOCOL_VERSION}`));
  assert.equal(response.status,200,seat);
  const seen=(await response.json() as TestResponse).room.game.features;check(seen,seat);views.push(seen.transferSaga);
 }
 for(const view of views.slice(1))assert.deepEqual(view,views[0],'all four seats read the same result');
}
/** Every seat answers again, keep and sell: nothing is saved and nothing is paid. */
async function lateRepeatIsHarmless(){
 const saved=row.sharedFeaturesJson,goals=[row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals];
 for(const seat of FOUR_SEATS)for(const answer of ['transfer-decline','transfer-accept'])assert.equal((await action(answer,{},seat)).status,409,`${seat} ${answer} late`);
 assert.equal(row.sharedFeaturesJson,saved);assert.deepEqual([row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals],goals);
}
test('API four seats keep the player of a paid offer: one decision, only this card loses its milestones, a late repeat changes nothing',async()=>{
 const {f,id,others,bonus}=fourSeatOffer();
 setupFourSeats(f);const goals=[row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals];
 await answerFromEverySeat('transfer-decline');
 const saved=JSON.parse(row.sharedFeaturesJson) as GameFeatures;
 const decisions=saved.transferSaga.archive.filter(e=>e.playerId===id);
 assert.equal(decisions.length,1,'one decision');assert.equal(decisions[0].outcome,'declined');
 assert.equal(saved.transferSaga.pendingOffer,null);
 assert.ok(saved.starXI.ownedIds.includes(id),'the player stays');
 assert.equal(saved.career.milestoneCards[id],undefined);assert.equal(bonus(saved,id),0,'the offered card starts its milestones again');
 for(const other of others){assert.deepEqual(saved.career.milestoneCards[other],f.career.milestoneCards[other],`${other} keeps its milestones`);assert.equal(bonus(saved,other),bonus(f,other));}
 assert.deepEqual(saved.career.players[id],f.career.players[id],'the statistics stay');
 assert.deepEqual([row.sharedCoins,row.sharedTotalGoals,row.sharedSeasonGoals],goals,'keeping pays nothing');
 await everySeatSees((seen,seat)=>{
  assert.equal(seen.transferSaga.pendingOffer,null,seat);assert.equal(seen.transferSaga.latestEvent?.id,decisions[0].id,seat);
  assert.ok(seen.starXI.ownedIds.includes(id),seat);assert.equal(bonus(seen,id),0,seat);
  for(const other of others)assert.equal(bonus(seen,other),bonus(f,other),`${seat} ${other}`);
 });
 await lateRepeatIsHarmless();
});
test('API four seats sell the player of a paid offer: one sale, one payout, the others keep their milestones, a late repeat changes nothing',async()=>{
 const {f,offer,id,others,bonus}=fourSeatOffer();
 setupFourSeats(f);const totalBefore=row.sharedTotalGoals;
 await answerFromEverySeat('transfer-accept');
 const saved=JSON.parse(row.sharedFeaturesJson) as GameFeatures;
 const sales=saved.transferSaga.archive.filter(e=>e.playerId===id);
 assert.equal(sales.length,1,'one sale');assert.equal(sales[0].outcome,'sale');assert.equal(sales[0].fee,offer.fee);
 assert.equal(row.sharedTotalGoals-totalBefore,offer.fee,'the fee is paid once');
 assert.equal(saved.starXI.ownedIds.includes(id),false,'the player is gone');
 for(const other of others){assert.deepEqual(saved.career.milestoneCards[other],f.career.milestoneCards[other],`${other} keeps its milestones`);assert.equal(bonus(saved,other),bonus(f,other));}
 assert.deepEqual(saved.career.players[id],f.career.players[id],'the statistics of the sold card stay');
 await everySeatSees((seen,seat)=>{
  assert.equal(seen.transferSaga.pendingOffer,null,seat);assert.equal(seen.transferSaga.latestEvent?.id,sales[0].id,seat);
  assert.equal(seen.starXI.ownedIds.includes(id),false,seat);
  for(const other of others)assert.equal(bonus(seen,other),bonus(f,other),`${seat} ${other}`);
 });
 await lateRepeatIsHarmless();
});
test('API saves keep the leaderboard columns of the world up to date',async()=>{
 let f=initialGameFeatures();f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.slice(0,40).map(p=>p.id)});f=normalizeGameFeatures(f);
 f.cup.trophies={stadium:2,champions:1,world:1};f.seasonMode.highestDivision=6;f.transferSaga.nextAt=1;
 setup(f);row.sharedSeasons=5;
 const saved=await action('transfer-insider-event');assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.equal(row.sharedTrophies,4);
 assert.equal(row.sharedBestLeague,getReachedLeague(5,6));
 assert.ok(row.sharedBestLeague<15);
});
test('API charges travel fines once after the team has arrived',async()=>{
 let f=initialGameFeatures();f.starXI=setBestStarXI({...f.starXI,ownedIds:STAR_XI_PLAYERS.slice(0,40).map(p=>p.id)});f=normalizeGameFeatures(f);
 const fixture={...fixtureFor(f,'season'),away:true,venue:SEASON_CLUBS.find(c=>c.name==='BSC Young Boys')!.venue};
 const journey=createJourney(fixture,Date.now()-600000,()=>.99,f);
 // Without the squad lock of the journey, so a Fabrizio rumour saves the world here.
 f.travel.journey={...journey,squadLock:undefined,events:[{id:'speeding',text:'Raser',at:0,delta:0,fine:60}],endsAt:journey.startedAt+journey.baseMs};
 f.transferSaga.nextAt=1;setup(f);row.sharedCoins=1e6;
 const first=await action('transfer-insider-event');assert.equal(first.status,200,JSON.stringify(first.data));
 assert.equal(first.data.room.game.features.travel.journey?.finesPaid,true);
 assert.equal(row.sharedCoins,1e6-300);
 assert.ok(first.data.room.game.features.history.some(e=>e.title==='Reisebusse bezahlt'));
 const coins=row.sharedCoins;row.sharedFeaturesJson=JSON.stringify({...JSON.parse(row.sharedFeaturesJson),transferSaga:{...JSON.parse(row.sharedFeaturesJson).transferSaga,nextAt:1}});
 await action('transfer-insider-event');assert.equal(row.sharedCoins,coins,'paid only once');
});
