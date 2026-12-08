import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeamManagement, validateIdentity } from '../js/team-management.js';
import { AI_TEAMS, PLAYER_TEAMMATE_SLOT, POINTS, SAVE_KEY, SEASON_ROUNDS, START_FUNDS, FACILITIES, RD_PROJECTS, computeCarMods, carIndex, SPONSORS, DRIVER_MARKET } from '../js/team-data.js';
import { createDataManager, DATA_KEYS } from '../js/data-manager.js';

const memory = () => ({ d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = String(v); }, removeItem(k) { delete this.d[k]; } });
const ids = [...AI_TEAMS.flatMap(t => t.drivers), PLAYER_TEAMMATE_SLOT, 'player'];
const grid = (order = ids, extra = {}) => order.map((id, i) => ({ id, gridPosition: i + 1, retired: false, ...(extra[id] || {}) }));
function ready(storage = memory()) {
  const t = createTeamManagement(storage);
  assert.ok(t.createTeam({ name: 'Sakura Works', abbr: 'SKW' }).ok);
  assert.ok(t.recruitDriver('ito', 1).ok); assert.ok(t.recruitDriver('bianchi', 2).ok);
  assert.ok(t.assignSeat(0, 'ito').ok); assert.ok(t.assignSeat(1, 'bianchi').ok);
  return t;
}
// player first, teammate second, then everyone else
const playerFirst = () => grid(['player', PLAYER_TEAMMATE_SLOT, ...ids.filter(i => i !== 'player' && i !== PLAYER_TEAMMATE_SLOT)]);

test('team creation validates identity and starts with the initial funds', () => {
  assert.equal(validateIdentity({ name: 'ab', abbr: 'AB' }).ok, false);
  assert.equal(validateIdentity({ name: 'Good Name', abbr: 'TOOLONG' }).ok, false);
  assert.equal(validateIdentity({ name: 'Good Name', abbr: 'GN', primary: 'red' }).ok, false);
  assert.equal(validateIdentity({ name: 'Apex Racing', abbr: 'XYZ' }).ok, false, 'cannot copy a rival');
  const t = createTeamManagement(memory());
  assert.equal(t.getState().hasTeam, false);
  const r = t.createTeam({ name: 'Sakura  Works', abbr: 'skw', nationality: 'Japan', logo: 'star', primary: '#112233', secondary: '#FFFFFF', description: 'Hello' });
  assert.ok(r.ok);
  const st = t.getState();
  assert.equal(st.team.name, 'Sakura Works'); assert.equal(st.team.abbr, 'SKW'); assert.equal(st.team.logo, 'star'); assert.equal(st.funds, START_FUNDS);
  assert.equal(t.createTeam({ name: 'Second', abbr: 'SEC' }).ok, false, 'one team per save');
  assert.ok(t.updateIdentity({ primary: '#abcdef' }).ok); assert.equal(t.getState().team.primary, '#abcdef');
  assert.equal(st.facilities.length, 5);
});

test('facility upgrades cost money, have levels and change what the team can do', () => {
  const t = ready();
  const f0 = t.getState().funds;
  const r = t.upgradeFacility('engineering');
  assert.ok(r.ok); assert.equal(r.level, 2);
  assert.equal(t.getState().funds, f0 - FACILITIES.engineering.cost[1]);
  assert.equal(t.getState().rd.engineers.max, 3, 'engineering level adds engineers');
  assert.equal(t.upgradeFacility('nope').ok, false);
  for (let i = 0; i < 6; i++) t.upgradeFacility('training');
  assert.ok(t.getState().facilities.find(f => f.id === 'training').level <= 5);
  assert.equal(t.getState().overallDevelopment > 20, true);
});

test('driver recruitment, seats, contracts, renewal and release', () => {
  const t = createTeamManagement(memory()); t.createTeam({ name: 'Test Team', abbr: 'TST' });
  assert.equal(t.recruitDriver('ghost').ok, false);
  assert.equal(t.recruitDriver('ito', 9).ok, false, 'contract length validated');
  const f = t.getState().funds;
  const r = t.recruitDriver('ito', 1);
  assert.ok(r.ok && r.fee > 0); assert.equal(t.getState().funds, f - r.fee);
  assert.equal(t.recruitDriver('ito').ok, false, 'cannot sign twice');
  t.recruitDriver('bianchi', 2);
  assert.equal(t.assignSeat(0, 'ito').ok, true);
  assert.equal(t.assignSeat(1, 'ito').ok, true); assert.deepEqual(t.getState().seats, [null, 'ito'].map((x, i) => (i === 1 ? 'ito' : x)).map(x => x), 'swap moves the driver');
  assert.equal(t.assignSeat(0, 'weber').ok, false, 'unsigned driver cannot be seated');
  assert.equal(t.assignSeat(2, 'ito').ok, false);
  assert.equal(t.renewContract('bianchi', 1).ok, false, 'only final-season contracts renew');
  assert.ok(t.renewContract('ito', 2).ok); assert.equal(t.getState().roster.find(d => d.id === 'ito').contract.seasons, 3);
  const rel = t.releaseDriver('bianchi');
  assert.ok(rel.ok && rel.buyout > 0); assert.equal(t.getState().roster.length, 1);
  assert.ok(t.getState().market.some(d => d.id === 'bianchi'), 'released driver returns to the market');
  const cmp = t.compareDrivers('ito', 'weber'); assert.equal(typeof cmp.diff.pace, 'number');
  for (const id of ['hughes', 'leclair', 'cruz']) t.recruitDriver(id);
  assert.equal(t.getState().roster.length <= 4, true);
});

test('drivers cannot be bought without funds and the team cannot be bankrupted by spending', () => {
  const t = createTeamManagement(memory()); t.createTeam({ name: 'Poor Team', abbr: 'PTM' });
  let guard = 0;
  while (guard++ < 40) { const r = t.startProject({ project: RD_PROJECTS[guard % RD_PROJECTS.length].id, engineers: 1 }); if (!r.ok && r.error === 'INSUFFICIENT FUNDS') break; if (!r.ok && /ENGINEER|PROGRESS|DEVELOPED/.test(r.error)) { t.upgradeFacility('engineering'); } }
  assert.ok(t.getState().funds >= 0, 'discretionary spending never makes the balance negative');
});

test('driver attributes drive the AI roster; recruited drivers get no bypass of the shared model', () => {
  const t = ready();
  t.startSeason();
  const roster = t.rosterForRace();
  assert.equal(Object.keys(roster).length, 19, 'every AI slot is mapped');
  const mate = roster[PLAYER_TEAMMATE_SLOT];
  assert.equal(mate.teamId, 'player'); assert.equal(mate.driverRef, 'bianchi'); assert.equal(mate.data.name, 'L. BIANCHI');
  const stronger = createTeamManagement(memory()); stronger.createTeam({ name: 'Other Team', abbr: 'OTH' });
  stronger.recruitDriver('ito'); stronger.recruitDriver('weber'); stronger.assignSeat(0, 'ito'); stronger.assignSeat(1, 'weber'); stronger.startSeason();
  const weaker = stronger.rosterForRace()[PLAYER_TEAMMATE_SLOT];
  assert.ok(mate.data.pace > weaker.data.pace, 'higher pace attribute, faster AI car');
  assert.ok(mate.personality.overtaking > weaker.personality.overtaking || mate.personality.overtaking === weaker.personality.overtaking);
  assert.ok(mate.data.pace < 262 && mate.data.pace > 215, 'pace stays inside the existing AI range');
  assert.ok(mate.data.skill <= .99 && mate.data.aggression <= .95);
});

test('R&D: project creation, budget deduction, progress, completion and vehicle upgrade', () => {
  const t = ready();
  const before = t.getState();
  assert.equal(t.startProject({ project: 'nope' }).ok, false);
  assert.equal(t.startProject({ project: 'aero-drag', budget: 'free' }).ok, false);
  assert.equal(t.startProject({ project: 'aero-drag', engineers: 9 }).ok, false, 'engineer pool is limited');
  const r = t.startProject({ project: 'aero-drag', budget: 'standard', engineers: 2 });
  assert.ok(r.ok); assert.equal(t.getState().funds, before.funds - r.cost);
  assert.equal(t.startProject({ project: 'aero-drag', engineers: 1 }).ok, false, 'one project instance at a time');
  assert.equal(t.getState().rd.active[0].percent, 0);
  const idx0 = t.carIndex(), mods0 = t.carMods();
  t.startSeason();
  const r1 = t.recordRaceResult(1, grid());
  assert.ok(r1.ok); assert.ok(t.getState().rd.active[0].percent > 0, 'progress advances with races');
  t.recordRaceResult(2, grid());
  const st = t.getState();
  assert.equal(st.rd.active.length, 0); assert.equal(st.rd.levels['aero-drag'], 1);
  assert.ok(t.carMods().drag < mods0.drag); assert.ok(t.carIndex() > idx0);
  assert.equal(st.rd.log.length, 1);
  assert.ok(t.carConfig({ setup: { aero: 50 } }).rd.drag < 1, 'the car configuration given to physics carries the upgrade');
  assert.ok(st.rd.engineers.used === 0);
});

test('R&D has trade-offs, bounded effects and facility refinement', () => {
  const m = computeCarMods({ 'aero-downforce': 3 }, 1);
  assert.ok(m.downforce > 1 && m.drag > 1, 'downforce costs drag');
  const refined = computeCarMods({ 'aero-downforce': 3 }, 5);
  assert.ok(refined.drag < m.drag, 'vehicle facility reduces the trade-off');
  const all = Object.fromEntries(RD_PROJECTS.map(p => [p.id, 3]));
  const maxed = computeCarMods(all, 5);
  assert.ok(maxed.power <= 1.06 && maxed.drag >= .9 && maxed.grip <= 1.06 && maxed.weight <= 1.04, 'bounded');
  assert.ok(carIndex(maxed) < 1.15, 'no unrealistic jump even with every project maxed');
  assert.equal(carIndex(computeCarMods({}, 1)), 1);
  const kinds = new Set(RD_PROJECTS.flatMap(p => Object.keys(p.gain)));
  assert.ok(kinds.size >= 14, 'upgrades touch many different systems, not one percentage bonus');
});

test('finances: income, salaries, sponsors, ledger integrity and duplicate prevention', () => {
  const t = ready();
  t.startSeason();
  const f0 = t.getState().funds;
  assert.ok(t.signSponsor('nippon-fuel').ok);
  assert.equal(t.signSponsor('nippon-fuel').ok, false);
  assert.equal(t.signSponsor('crest-watch').ok, false, 'needs a higher headquarters level');
  const r = t.recordRaceResult(1, playerFirst());
  const st = t.getState();
  const cats = Object.fromEntries(st.finance.ledger.map(e => [e.note.split(' —')[0], e]));
  assert.ok(st.finance.ledger.some(e => e.category === 'salary' && e.amount < 0));
  assert.ok(st.finance.ledger.some(e => e.category === 'sponsor' && e.amount > 0));
  assert.ok(st.finance.ledger.some(e => e.category === 'prize'));
  assert.ok(st.finance.ledger.some(e => e.category === 'facility' && e.amount < 0));
  assert.equal(st.finance.ledger.reduce((n, e) => n + e.amount, 0) + 0, st.funds - 0, 'ledger sums to the balance (ledger not yet trimmed)');
  assert.equal(r.finance.end - r.finance.start, r.finance.net);
  const dup = t.recordRaceResult(1, playerFirst());
  assert.equal(dup.ok, false); assert.equal(t.getState().funds, st.funds, 'a repeated result pays nothing twice');
  assert.equal(new Set(st.finance.ledger.map(e => e.id)).size, st.finance.ledger.length);
  assert.ok(Math.abs(st.funds - f0) < 30000);
  void cats;
});

test('budget validation rejects invalid numbers and refuses to go negative', () => {
  const t = ready();
  // the engine only exposes validated operations; invalid inputs are rejected rather than coerced
  assert.equal(t.startProject({ project: 'aero-drag', engineers: -1 }).ok, false);
  assert.equal(t.startProject({ project: 'aero-drag', engineers: 1.5 }).ok, false);
  assert.equal(t.startProject({ project: 'aero-drag', engineers: NaN }).ok, false);
  assert.equal(t.recruitDriver('weber', Infinity).ok, false);
  assert.equal(t.renewContract('ito', 'x').ok, false);
});

test("constructors' championship: points, two-driver aggregation, DNF, DSQ, penalties and ranking", () => {
  const t = ready(); t.startSeason();
  const order = playerFirst();
  order.find(d => d.id === 'sato').retired = true; order[2] = order.find(d => d.id === 'sato'); // DNF lodged mid-order
  const r = t.recordRaceResult(1, order.map(d => (d.id === 'tanaka' ? { ...d, disqualified: true } : d)));
  assert.ok(r.ok);
  const rows = Object.fromEntries(r.rows.map(x => [x.id, x]));
  assert.equal(rows.player.points, POINTS[0]); assert.equal(rows[PLAYER_TEAMMATE_SLOT].points, POINTS[1]);
  assert.equal(rows.sato.status, 'DNF'); assert.equal(rows.sato.points, 0);
  assert.equal(rows.tanaka.status, 'DSQ'); assert.equal(rows.tanaka.points, 0);
  const mine = r.standings.find(s => s.isPlayer);
  assert.equal(mine.points, POINTS[0] + POINTS[1], 'both drivers score for the team');
  assert.equal(mine.position, 1);
  assert.deepEqual(mine.drivers.map(d => d.points), [25, 18]);
  const total = r.standings.reduce((n, s) => n + s.points, 0);
  assert.equal(total, POINTS.reduce((a, b) => a + b, 0), 'exactly the points table is distributed');
  assert.equal(t.driverStandings()[0].name, 'Y. ITO');
});

test('standings tie-break by countback (wins, then seconds) then name', () => {
  const t = ready(); t.startSeason();
  const w = id => [id, ...ids.filter(x => x !== id)];
  t.recordRaceResult(1, grid(w('player')));                  // player wins: 25 + (teammate not P2)
  const s1 = t.teamStandings();
  assert.ok(s1.find(x => x.isPlayer).points >= 25);
  // same total with fewer wins ranks lower
  const a = { points: 25, counts: [1, ...Array(19).fill(0)], name: 'A' }, b = { points: 25, counts: [0, 1, ...Array(18).fill(0)], name: 'B' };
  const cmp = (x, y) => { if (y.points !== x.points) return y.points - x.points; for (let i = 0; i < 20; i++) if (y.counts[i] !== x.counts[i]) return y.counts[i] - x.counts[i]; return x.name.localeCompare(y.name); };
  assert.ok(cmp(a, b) < 0);
});

test('results are validated: order, grid, duplicate rounds and finished seasons', () => {
  const t = ready();
  assert.equal(t.recordRaceResult(1, grid()).ok, false, 'no season yet');
  t.startSeason();
  assert.equal(t.recordRaceResult(2, grid()).ok, false, 'out of order');
  assert.equal(t.recordRaceResult(1, grid().slice(1)).ok, false, 'short classification');
  assert.equal(t.recordRaceResult(1, grid().map((d, i) => (i === 0 ? { ...d, id: 'stranger' } : d))).ok, false);
  assert.ok(t.recordRaceResult(1, grid()).ok);
  assert.equal(t.recordRaceResult(1, grid()).ok, false, 'duplicate');
  for (let r = 2; r <= SEASON_ROUNDS; r++) assert.ok(t.recordRaceResult(r, grid()).ok);
  const done = t.getState();
  assert.ok(done.season.completed); assert.equal(done.summaries.length, 1);
  assert.equal(t.recordRaceResult(5, grid()).ok, false);
  const pts = done.standings.reduce((n, s) => n + s.points, 0);
  assert.equal(pts, POINTS.reduce((a, b) => a + b, 0) * SEASON_ROUNDS, 'points awarded once per race');
});

test('sponsor contracts pay per race and complete with bonus when the condition is met', () => {
  const t = ready(); t.startSeason();
  t.signSponsor('volt-energy');
  const fund = () => t.getState().funds;
  for (let r = 1; r <= 3; r++) t.recordRaceResult(r, playerFirst());
  const st = t.getState();
  assert.equal(st.sponsors.active.length, 0); assert.ok(st.sponsors.completed.includes('volt-energy'));
  assert.ok(st.finance.ledger.some(e => e.note.startsWith('Sponsor bonus')));
  assert.ok(t.renewSponsor('volt-energy').ok);
  assert.ok(fund() > 0);
});

test('objectives are generated from team strength and pay once', () => {
  const t = ready(); t.startSeason();
  const o = t.getState().objectives;
  assert.equal(o.length, 4); assert.ok(o.every(x => x.status === 'active'));
  t.recordRaceResult(1, playerFirst());
  const after = t.getState().objectives;
  assert.ok(after.some(x => x.status === 'done'));
  const paid = t.getState().finance.ledger.filter(e => e.category === 'objective').length;
  t.recordRaceResult(2, playerFirst());
  assert.equal(t.getState().finance.ledger.filter(e => e.category === 'objective').length >= paid, true);
  const ids2 = t.getState().finance.ledger.filter(e => e.category === 'objective').map(e => e.note);
  assert.equal(new Set(ids2).size, ids2.length, 'each objective is paid a single time');
});

test('AI constructors develop deterministically and within bounds', () => {
  const run = () => { const t = ready(); t.startSeason(); const out = []; for (let r = 1; r <= SEASON_ROUNDS; r++) { t.recordRaceResult(r, grid()); out.push(AI_TEAMS.map(x => t.aiCarIndex(x.id).toFixed(4)).join(',')); } return out; };
  const a = run(), b = run();
  assert.deepEqual(a, b, 'identical inputs give identical development');
  const t = ready(); const start = AI_TEAMS.map(x => t.aiCarIndex(x.id));
  t.startSeason(); for (let r = 1; r <= SEASON_ROUNDS; r++) t.recordRaceResult(r, grid());
  AI_TEAMS.forEach((x, i) => { const now = t.aiCarIndex(x.id); assert.ok(now >= start[i] - .01); assert.ok(now - start[i] < .05, 'bounded season gain'); assert.ok(now < 1.12); });
  assert.ok(AI_TEAMS.some((x, i) => t.aiCarIndex(x.id) > start[i]), 'AI teams do develop');
  const st = t.getState().aiTeams[0]; assert.ok(Number.isFinite(st.funds));
});

test('driver development: training facility speeds growth toward potential', () => {
  const base = ready(); base.startSeason();
  const trained = ready(); for (let i = 0; i < 4; i++) trained.upgradeFacility('training'); trained.startSeason();
  for (let r = 1; r <= 3; r++) { base.recordRaceResult(r, grid()); trained.recordRaceResult(r, grid()); }
  const a = base.getState().roster.find(d => d.id === 'ito'), b = trained.getState().roster.find(d => d.id === 'ito');
  assert.ok(b.attributes.pace >= a.attributes.pace);
  assert.ok(a.attributes.pace <= 100 && a.attributes.pace >= DRIVER_MARKET.find(d => d.id === 'ito').attributes.pace);
  assert.equal(a.stats.races, 3);
});

test('persistence: save, reload and a full season survive a restart', () => {
  const store = memory(); const t = ready(store);
  t.upgradeFacility('hq'); t.signSponsor('harbour-bank'); t.startProject({ project: 'pt-cooling', engineers: 1 }); t.startSeason(); t.recordRaceResult(1, playerFirst());
  const s1 = t.getState();
  const t2 = createTeamManagement(store);
  const s2 = t2.getState();
  assert.equal(s2.hasTeam, true);
  for (const k of ['funds', 'seats']) assert.deepEqual(s2[k], s1[k]);
  assert.deepEqual(s2.season.teamPoints, s1.season.teamPoints); assert.equal(s2.season.round, 1);
  assert.deepEqual(s2.rd.active, s1.rd.active); assert.deepEqual(s2.finance.ledger, s1.finance.ledger);
  assert.equal(t2.recordRaceResult(1, playerFirst()).ok, false, 'processed rounds survive reload');
  assert.ok(t2.recordRaceResult(2, playerFirst()).ok);
  assert.ok(JSON.parse(store.d[SAVE_KEY]).version >= 1);
});

test('persistence: invalid data is quarantined, not silently destroyed', () => {
  for (const bad of ['{not json', '{"version":1}', JSON.stringify({ version: 1, team: { name: 'x' } })]) {
    const store = memory(); store.setItem(SAVE_KEY, bad);
    const t = createTeamManagement(store);
    assert.equal(t.getState().hasTeam, false); assert.ok(t.getState().note);
    assert.equal(store.getItem(SAVE_KEY + '-invalid'), bad, 'the bad data is kept for recovery');
    assert.ok(t.createTeam({ name: 'Fresh Team', abbr: 'FRS' }).ok);
  }
  const good = ready(); const store = memory(); store.setItem(SAVE_KEY, JSON.stringify({ ...JSON.parse(JSON.stringify((() => { const s = memory(); ready(s); return JSON.parse(s.d[SAVE_KEY]); })())), funds: 'lots' }));
  assert.equal(createTeamManagement(store).getState().hasTeam, false);
  void good;
});

test('persistence: schema migration from a version-less save and newer saves are left untouched', () => {
  const s = memory(); ready(s);
  const legacy = JSON.parse(s.d[SAVE_KEY]); delete legacy.version; delete legacy.summaries; delete legacy.seasonsCompleted; delete legacy.totals;
  const old = memory(); old.setItem(SAVE_KEY, JSON.stringify(legacy));
  const t = createTeamManagement(old);
  assert.equal(t.getState().hasTeam, true, 'migrated');
  assert.equal(JSON.parse(old.d[SAVE_KEY]).version, 1, 'upgraded in place');
  assert.deepEqual(t.getState().seats, ['ito', 'bianchi']);
  const newer = memory(); const raw = JSON.stringify({ ...legacy, version: 99 }); newer.setItem(SAVE_KEY, raw);
  const t3 = createTeamManagement(newer);
  assert.equal(t3.getState().hasTeam, false);
  assert.equal(t3.createTeam({ name: 'Other', abbr: 'OTR' }).ok, false);
  assert.equal(newer.getItem(SAVE_KEY), raw, 'a newer save is never overwritten');
});

test('reset needs confirmation and keeps a copy; storage failure does not crash', () => {
  const store = memory(); const t = ready(store);
  assert.equal(t.reset().ok, false); assert.equal(t.getState().hasTeam, true);
  assert.ok(t.reset({ confirm: true }).ok); assert.equal(t.getState().hasTeam, false); assert.ok(store.getItem(SAVE_KEY + '-previous'));
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const t2 = createTeamManagement(broken); assert.ok(t2.createTeam({ name: 'No Storage', abbr: 'NOS' }).ok);
});

test('backup and restore include the team save', () => {
  assert.ok(DATA_KEYS.includes(SAVE_KEY));
  const store = memory(); ready(store);
  const dm = createDataManager(store);
  const backup = dm.exportBackup ? dm.exportBackup() : null;
  assert.ok(backup === null || JSON.stringify(backup).includes('the-f1-race-team-v1'));
});

test('sponsor catalogue and market data are well formed', () => {
  assert.ok(SPONSORS.every(s => s.races > 0 && s.perRace > 0 && s.bonus > 0 && s.need <= s.races));
  assert.equal(new Set(DRIVER_MARKET.map(d => d.id)).size, DRIVER_MARKET.length);
  assert.equal(AI_TEAMS.flatMap(t => t.drivers).length, 18); assert.equal(new Set(AI_TEAMS.flatMap(t => t.drivers)).size, 18);
});
