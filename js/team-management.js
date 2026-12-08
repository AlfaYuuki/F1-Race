// Team Career engine (Milestone 32): team, facilities, drivers, R&D, finance, sponsors, objectives, constructors' championship,
// AI constructors, season flow and a versioned save. Pure logic (no DOM). All amounts are integer $ thousands.
import {
  SAVE_KEY, SAVE_VERSION, SEASON_ROUNDS, CALENDAR, SEASON_LAPS, START_FUNDS, LEDGER_LIMIT, ATTRIBUTES, POINTS, ECONOMY, TEAM_NATIONALITIES, TEAM_LOGOS,
  FACILITIES, FACILITY_IDS, MAX_FACILITY_LEVEL, pitServiceMult, sponsorSlots, RD_PROJECTS, RD_MAX_TIER, RD_BUDGETS, projectById, computeCarMods, carIndex,
  DRIVER_MARKET, marketDriver, overallOf, salaryFor, slotAttributes, AI_TEAMS, PLAYER_TEAM_ID, PLAYER_TEAMMATE_SLOT, aiBaseLevels, SPONSORS, sponsorById, OBJECTIVE_TYPES
} from './team-data.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const copy = v => JSON.parse(JSON.stringify(v));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isInteger(v);
const HEX = /^#[0-9a-f]{6}$/i;
const fail = error => ({ ok: false, error });
const MAX_MONEY = 1e8;
export const MAX_ROSTER = 4;
const AI_START_FUNDS = 20000;

function safeStorage() { try { return globalThis.localStorage || null; } catch { return null; } }
const emptyCounts = () => Array(20).fill(0);

// ---- identity ---------------------------------------------------------------------------------------------------------
export function validateIdentity(input) {
  const i = isObj(input) ? input : {};
  const name = String(i.name ?? '').trim().replace(/\s+/g, ' ');
  const abbr = String(i.abbr ?? '').trim().toUpperCase();
  if (name.length < 3 || name.length > 24) return fail('TEAM NAME MUST BE 3–24 CHARACTERS');
  if (!/^[A-Za-z0-9 .&'-]+$/.test(name)) return fail('TEAM NAME HAS INVALID CHARACTERS');
  if (!/^[A-Z0-9&]{2,4}$/.test(abbr)) return fail('ABBREVIATION MUST BE 2–4 LETTERS OR DIGITS');
  const nationality = i.nationality ?? 'Japan', logo = i.logo ?? 'bolt';
  if (!TEAM_NATIONALITIES.includes(nationality)) return fail('UNKNOWN NATIONALITY');
  if (!TEAM_LOGOS.includes(logo)) return fail('UNKNOWN LOGO');
  const primary = i.primary ?? '#ed3548', secondary = i.secondary ?? '#f2f4f8';
  if (!HEX.test(primary) || !HEX.test(secondary)) return fail('COLOURS MUST BE #RRGGBB');
  const description = String(i.description ?? '').trim().slice(0, 140);
  if (AI_TEAMS.some(t => t.name === name.toUpperCase() || t.abbr === abbr)) return fail('THAT NAME IS TAKEN BY A RIVAL CONSTRUCTOR');
  return { ok: true, identity: { name, abbr, nationality, logo, primary: primary.toLowerCase(), secondary: secondary.toLowerCase(), description } };
}

// ---- the engine -------------------------------------------------------------------------------------------------------
export function createTeamManagement(storage = safeStorage()) {
  let s = null;           // null until a team exists
  let loadNote = null;    // set when saved data was invalid/newer so the UI can say so

  const blankAi = () => Object.fromEntries(AI_TEAMS.map(t => [t.id, { levels: aiBaseLevels(t), progress: 0, funds: AI_START_FUNDS, spent: 0, completed: [] }]));
  const freshState = identity => ({
    version: SAVE_VERSION, team: identity, funds: 0, txSeq: 0, ledger: [], refs: {}, totals: {},
    facilities: Object.fromEntries(FACILITY_IDS.map(id => [id, 1])),
    drivers: { contracts: {}, attrs: {}, seats: [null, null], stats: {} },
    rd: { levels: {}, active: [], nextId: 1, log: [] },
    sponsors: { active: [], completed: [] }, objectives: [],
    season: null, seasonsCompleted: 0, summaries: [], ai: blankAi()
  });

  // -- persistence
  function save() { try { storage?.setItem(SAVE_KEY, JSON.stringify(s)); return true; } catch { return false; } }
  function validate(v) {
    if (!isObj(v) || !isObj(v.team) || !validateIdentityShape(v.team)) return false;
    if (!Number.isFinite(v.funds) || Math.abs(v.funds) > MAX_MONEY || !isInt(v.txSeq) || v.txSeq < 0) return false;
    if (!Array.isArray(v.ledger) || v.ledger.length > LEDGER_LIMIT || !v.ledger.every(e => isObj(e) && Number.isFinite(e.amount) && Number.isFinite(e.balance) && typeof e.note === 'string')) return false;
    if (!isObj(v.refs) || !isObj(v.totals)) return false;
    if (!isObj(v.facilities) || !FACILITY_IDS.every(id => isInt(v.facilities[id]) && v.facilities[id] >= 1 && v.facilities[id] <= MAX_FACILITY_LEVEL)) return false;
    const d = v.drivers;
    if (!isObj(d) || !isObj(d.contracts) || !isObj(d.attrs) || !isObj(d.stats) || !Array.isArray(d.seats) || d.seats.length !== 2) return false;
    for (const [id, c] of Object.entries(d.contracts)) {
      if (!marketDriver(id) || !isObj(c) || !isInt(c.salary) || c.salary < 0 || !isInt(c.seasons) || c.seasons < 1 || c.seasons > 4) return false;
      if (!isObj(d.attrs[id]) || !ATTRIBUTES.every(k => Number.isFinite(d.attrs[id][k]) && d.attrs[id][k] >= 0 && d.attrs[id][k] <= 100)) return false;
    }
    if (!d.seats.every(x => x === null || typeof x === 'string' && x in d.contracts) || (d.seats[0] && d.seats[0] === d.seats[1])) return false;
    if (!isObj(v.rd) || !isObj(v.rd.levels) || !Array.isArray(v.rd.active) || !Array.isArray(v.rd.log) || !isInt(v.rd.nextId)) return false;
    for (const [id, t] of Object.entries(v.rd.levels)) if (!projectById(id) || !isInt(t) || t < 0 || t > RD_MAX_TIER) return false;
    for (const a of v.rd.active) if (!isObj(a) || !projectById(a.project) || !isInt(a.tier) || a.tier < 1 || a.tier > RD_MAX_TIER || !RD_BUDGETS[a.budget] ||
      !isInt(a.engineers) || a.engineers < 1 || !Number.isFinite(a.progress) || a.progress < 0 || !Number.isFinite(a.work) || a.work <= 0) return false;
    if (!isObj(v.sponsors) || !Array.isArray(v.sponsors.active) || !Array.isArray(v.sponsors.completed)) return false;
    for (const a of v.sponsors.active) if (!isObj(a) || !sponsorById(a.sponsor) || !isInt(a.left) || a.left < 0 || !isInt(a.met) || a.met < 0) return false;
    if (!Array.isArray(v.objectives) || !v.objectives.every(o => isObj(o) && OBJECTIVE_TYPES[o.type] && ['active', 'done', 'failed'].includes(o.status))) return false;
    if (!isObj(v.ai) || !AI_TEAMS.every(t => isObj(v.ai[t.id]) && isObj(v.ai[t.id].levels) && Number.isFinite(v.ai[t.id].progress) && Number.isFinite(v.ai[t.id].funds))) return false;
    if (v.season !== null) {
      const z = v.season;
      if (!isObj(z) || !isInt(z.year) || !isInt(z.round) || z.round < 0 || z.round > SEASON_ROUNDS || typeof z.completed !== 'boolean' || z.completed !== (z.round >= SEASON_ROUNDS)) return false;
      if (!Array.isArray(z.calendar) || z.calendar.length !== SEASON_ROUNDS || !z.calendar.every((e, i) => e.round === i + 1 && CALENDAR.includes(e.circuit))) return false;
      if (!Array.isArray(z.results) || z.results.length !== z.round || !isObj(z.teamPoints) || !isObj(z.driverPoints) || !isObj(z.processed)) return false;
      if (!Object.values(z.teamPoints).every(p => Number.isFinite(p) && p >= 0)) return false;
    }
    return isInt(v.seasonsCompleted) && Array.isArray(v.summaries);
  }
  function validateIdentityShape(t) {
    return typeof t.name === 'string' && t.name.length >= 3 && t.name.length <= 24 && /^[A-Z0-9&]{2,4}$/.test(t.abbr) && TEAM_NATIONALITIES.includes(t.nationality) &&
      TEAM_LOGOS.includes(t.logo) && HEX.test(t.primary) && HEX.test(t.secondary) && typeof t.description === 'string';
  }
  // Earlier saves (no `version`, or version 0) are upgraded in place: missing sections get defaults, nothing is dropped.
  function migrate(raw) {
    const v = isObj(raw) ? raw : {};
    const version = Number.isInteger(v.version) ? v.version : 0;
    if (version > SAVE_VERSION) return { newer: true };
    if (version === SAVE_VERSION) return { data: v };
    const base = freshState(isObj(v.team) ? v.team : { name: 'TEAM', abbr: 'TEAM', nationality: 'Japan', logo: 'bolt', primary: '#ed3548', secondary: '#f2f4f8', description: '' });
    const merged = { ...base, ...v, version: SAVE_VERSION };
    for (const k of ['facilities', 'drivers', 'rd', 'sponsors', 'ai', 'totals', 'refs']) merged[k] = { ...base[k], ...(isObj(v[k]) ? v[k] : {}) };
    return { data: merged };
  }
  function load() {
    let rawText = null;
    try { rawText = storage?.getItem(SAVE_KEY); } catch { return; }
    if (!rawText) return;
    let parsed;
    try { parsed = JSON.parse(rawText); } catch { parsed = undefined; }
    const m = parsed === undefined ? null : migrate(parsed);
    if (m?.newer) { loadNote = 'SAVE IS FROM A NEWER VERSION — LEFT UNTOUCHED'; s = null; lockWrites = true; return; }
    if (m && validate(m.data)) { s = m.data; if (parsed.version !== SAVE_VERSION) save(); return; }
    // Invalid or corrupted: keep the bad data for recovery under a separate key instead of silently deleting it.
    try { storage?.setItem(SAVE_KEY + '-invalid', rawText); storage?.removeItem(SAVE_KEY); } catch { /* ignore */ }
    loadNote = 'SAVED TEAM DATA WAS INVALID — A BACKUP WAS KEPT AND A NEW TEAM CAN BE CREATED';
    s = null;
  }
  let lockWrites = false;
  const persist = () => (lockWrites ? false : save());

  // -- finances
  function tx(category, amount, note, ref, { mandatory = false } = {}) {
    if (!s) return fail('NO TEAM');
    const n = Number(amount);
    if (!Number.isFinite(n) || n === 0 || Math.abs(n) > MAX_MONEY) return fail('INVALID AMOUNT');
    const value = Math.round(n);
    if (ref && s.refs[ref]) return fail('DUPLICATE TRANSACTION');
    if (value < 0 && !mandatory && s.funds + value < 0) return fail('INSUFFICIENT FUNDS');
    if (value < 0 && !mandatory && s.funds < 0) return fail('TEAM IS IN DEBT');
    s.funds += value;
    s.txSeq += 1;
    if (ref) s.refs[ref] = s.txSeq;
    const bucket = (s.totals[category] ||= { income: 0, expense: 0 });
    if (value > 0) bucket.income += value; else bucket.expense += -value;
    s.ledger.push({ id: s.txSeq, season: s.season?.year ?? 0, round: s.season?.round ?? 0, category, amount: value, balance: s.funds, note: String(note).slice(0, 80) });
    if (s.ledger.length > LEDGER_LIMIT) s.ledger.splice(0, s.ledger.length - LEDGER_LIMIT);
    return { ok: true, balance: s.funds };
  }
  const canAfford = amount => !!s && Number.isFinite(amount) && amount >= 0 && s.funds >= 0 && s.funds >= amount;

  // -- derived values
  const level = id => s?.facilities[id] ?? 1;
  const playerMods = () => computeCarMods(s.rd.levels, level('vehicle'));
  const playerIndex = () => carIndex(playerMods());
  function aiMods(id) { return computeCarMods(s.ai[id].levels, aiTeamById(id).facility); }
  const aiTeamById = id => AI_TEAMS.find(t => t.id === id);
  const aiIndex = id => carIndex(aiMods(id));
  const salaryPerRace = id => Math.round((s.drivers.contracts[id]?.salary ?? 0) / SEASON_ROUNDS);
  const maxEngineers = () => 1 + level('engineering');
  const engineersInUse = () => s.rd.active.reduce((n, a) => n + a.engineers, 0);
  const opsCost = () => ECONOMY.operationsBase + level('operations') * ECONOMY.operationsPerLevel;
  const upkeepPerRace = () => FACILITY_IDS.reduce((n, id) => n + FACILITIES[id].upkeep * level(id) / 1, 0) | 0;
  const projectCost = (p, tier, budget) => Math.round(p.cost * (1 + (tier - 1) * .5) * RD_BUDGETS[budget].cost * (1 - (level('vehicle') - 1) * .03));
  const projectWork = (p, tier) => p.rounds * 2 * (1 + (tier - 1) * .5);

  // ---- team ----------------------------------------------------------------------------------------------------------
  function createTeam(input) {
    if (s) return fail('A TEAM ALREADY EXISTS');
    if (lockWrites) return fail('A SAVE FROM A NEWER VERSION IS PRESENT — IT WILL NOT BE OVERWRITTEN');
    const v = validateIdentity(input);
    if (!v.ok) return v;
    s = freshState(v.identity);
    tx('funding', START_FUNDS, 'Initial team funds', 'init');
    persist();
    return { ok: true };
  }
  function updateIdentity(input) {
    if (!s) return fail('NO TEAM');
    const v = validateIdentity({ ...s.team, ...input });
    if (!v.ok) return v;
    s.team = v.identity; persist(); return { ok: true };
  }
  function upgradeFacility(id) {
    if (!s) return fail('NO TEAM');
    if (!FACILITIES[id]) return fail('UNKNOWN FACILITY');
    const lv = level(id);
    if (lv >= MAX_FACILITY_LEVEL) return fail('ALREADY AT MAX LEVEL');
    const cost = FACILITIES[id].cost[lv];
    const r = tx('facility', -cost, `${FACILITIES[id].name} to level ${lv + 1}`, `facility:${id}:${lv + 1}`);
    if (!r.ok) return r;
    s.facilities[id] = lv + 1; persist();
    return { ok: true, level: lv + 1 };
  }

  // ---- drivers -------------------------------------------------------------------------------------------------------
  function driverView(id) {
    const base = marketDriver(id); if (!base) return null;
    const a = s?.drivers.attrs[id] ?? base.attributes;
    const attrs = Object.fromEntries(ATTRIBUTES.map(k => [k, Math.round(a[k])]));
    const st = s?.drivers.stats[id] ?? { races: 0, points: 0, wins: 0, podiums: 0, best: null, dnf: 0, finishSum: 0, finished: 0 };
    const c = s?.drivers.contracts[id] ?? null;
    return { id, name: base.name, nationality: base.nationality, age: base.age, attributes: attrs, overall: overallOf(attrs),
      salary: c?.salary ?? salaryFor(overallOf(attrs)), contract: c ? { salary: c.salary, seasons: c.seasons } : null,
      seat: s ? s.drivers.seats.indexOf(id) : -1,
      stats: { races: st.races, points: st.points, wins: st.wins, podiums: st.podiums, best: st.best, dnf: st.dnf, avgFinish: st.finished ? Number((st.finishSum / st.finished).toFixed(1)) : null } };
  }
  function market() { return DRIVER_MARKET.filter(d => !s?.drivers.contracts[d.id]).map(d => driverView(d.id)); }
  function roster() { return Object.keys(s?.drivers.contracts ?? {}).map(driverView); }
  function recruitDriver(id, seasons = 1) {
    if (!s) return fail('NO TEAM');
    const base = marketDriver(id); if (!base) return fail('UNKNOWN DRIVER');
    if (s.drivers.contracts[id]) return fail('DRIVER ALREADY SIGNED');
    if (!isInt(seasons) || seasons < 1 || seasons > 3) return fail('CONTRACT MUST BE 1–3 SEASONS');
    if (Object.keys(s.drivers.contracts).length >= MAX_ROSTER) return fail('ROSTER FULL (4)');
    const overall = overallOf(base.attributes), salary = salaryFor(overall);
    const fee = Math.round(salary * ECONOMY.signingFeeFactor);
    const r = tx('signing', -fee, `Signing fee — ${base.name}`, `sign:${id}:${s.season?.year ?? 0}:${s.seasonsCompleted}`);
    if (!r.ok) return r;
    s.drivers.contracts[id] = { salary, seasons };
    s.drivers.attrs[id] = s.drivers.attrs[id] ?? { ...base.attributes };
    s.drivers.stats[id] ||= { races: 0, points: 0, wins: 0, podiums: 0, best: null, dnf: 0, finishSum: 0, finished: 0 };
    persist(); return { ok: true, fee, salary };
  }
  function assignSeat(seat, id) {
    if (!s) return fail('NO TEAM');
    if (seat !== 0 && seat !== 1) return fail('SEAT MUST BE 0 OR 1');
    if (id !== null && !s.drivers.contracts[id]) return fail('DRIVER IS NOT UNDER CONTRACT');
    if (s.season && s.season.round > 0 && !s.season.completed) return fail('SEATS ARE LOCKED DURING A SEASON');
    const other = 1 - seat;
    if (id !== null && s.drivers.seats[other] === id) s.drivers.seats[other] = s.drivers.seats[seat];   // swap
    s.drivers.seats[seat] = id; persist(); return { ok: true };
  }
  function releaseDriver(id) {
    if (!s) return fail('NO TEAM');
    const c = s.drivers.contracts[id]; if (!c) return fail('DRIVER IS NOT UNDER CONTRACT');
    if (s.season && !s.season.completed && s.season.round > 0 && s.drivers.seats.includes(id)) return fail('CANNOT RELEASE A RACE-SEAT DRIVER MID-SEASON');
    const buyout = Math.round(c.salary * c.seasons * ECONOMY.releaseFactor);
    if (buyout > 0) { const r = tx('release', -buyout, `Contract release — ${marketDriver(id).name}`, `release:${id}:${s.txSeq}`); if (!r.ok) return r; }
    delete s.drivers.contracts[id];
    s.drivers.seats = s.drivers.seats.map(x => (x === id ? null : x));
    // Released drivers return to the market with the attributes they had.
    persist(); return { ok: true, buyout };
  }
  function renewContract(id, seasons = 1) {
    if (!s) return fail('NO TEAM');
    const c = s.drivers.contracts[id]; if (!c) return fail('DRIVER IS NOT UNDER CONTRACT');
    if (!isInt(seasons) || seasons < 1 || seasons > 3) return fail('CONTRACT MUST BE 1–3 SEASONS');
    if (c.seasons > 1) return fail('ONLY CONTRACTS IN THEIR FINAL SEASON CAN BE RENEWED');
    const a = s.drivers.attrs[id];
    const salary = salaryFor(overallOf(a));
    const fee = Math.round(salary * ECONOMY.signingFeeFactor * .5);
    const r = tx('signing', -fee, `Renewal — ${marketDriver(id).name}`, `renew:${id}:${s.seasonsCompleted}:${s.season?.year ?? 0}`);
    if (!r.ok) return r;
    c.salary = salary; c.seasons = clamp(c.seasons + seasons, 1, 4);
    persist(); return { ok: true, salary, seasons: c.seasons };
  }
  function compareDrivers(a, b) {
    const x = driverView(a), y = driverView(b);
    if (!x || !y) return null;
    return { a: x, b: y, diff: Object.fromEntries([...ATTRIBUTES, 'overall'].map(k => [k, (k === 'overall' ? x.overall - y.overall : x.attributes[k] - y.attributes[k])])) };
  }

  // ---- R&D -----------------------------------------------------------------------------------------------------------
  function startProject({ project, budget = 'standard', engineers = 1 } = {}) {
    if (!s) return fail('NO TEAM');
    const p = projectById(project); if (!p) return fail('UNKNOWN PROJECT');
    if (!RD_BUDGETS[budget]) return fail('UNKNOWN BUDGET LEVEL');
    if (!isInt(engineers) || engineers < 1) return fail('ASSIGN AT LEAST ONE ENGINEER');
    if (engineers > maxEngineers() - engineersInUse()) return fail('NOT ENOUGH FREE ENGINEERS');
    if (s.rd.active.some(a => a.project === project)) return fail('PROJECT ALREADY IN PROGRESS');
    const tier = (s.rd.levels[project] ?? 0) + 1;
    if (tier > RD_MAX_TIER) return fail('PROJECT FULLY DEVELOPED');
    const cost = projectCost(p, tier, budget);
    const id = s.rd.nextId;
    const r = tx('rd', -cost, `R&D — ${p.name} T${tier}`, `rd:${id}`);
    if (!r.ok) return r;
    s.rd.nextId += 1;
    s.rd.active.push({ id, project, tier, budget, engineers, progress: 0, work: projectWork(p, tier), started: s.season?.round ?? 0, cost });
    persist(); return { ok: true, id, cost, tier };
  }
  function researchRate(a) {
    const tech = s.drivers.seats.map(id => (id ? s.drivers.attrs[id]?.technical ?? 50 : 50));
    const feedback = 1 + (tech[0] + tech[1] - 100) / 200 * .12;                // technical feedback: up to about ±6% at 40/99
    return a.engineers * (1 + level('engineering') * .08) * RD_BUDGETS[a.budget].speed * feedback;
  }
  function advanceResearch(round) {
    const done = [];
    for (const a of [...s.rd.active]) {
      a.progress = Number((a.progress + researchRate(a)).toFixed(3));
      if (a.progress >= a.work) {
        s.rd.levels[a.project] = a.tier;
        s.rd.active.splice(s.rd.active.indexOf(a), 1);
        const before = s.rd.log.at(-1)?.indexAfter ?? carIndex(computeCarMods({ ...s.rd.levels, [a.project]: a.tier - 1 }, level('vehicle')));
        const after = playerIndex();
        s.rd.log.push({ round, season: s.season?.year ?? 0, project: a.project, tier: a.tier, indexBefore: Number(before.toFixed(4)), indexAfter: Number(after.toFixed(4)) });
        if (s.rd.log.length > 60) s.rd.log.shift();
        done.push(a.project);
      }
    }
    return done;
  }

  // ---- sponsors ---------------------------------------------------------------------------------------------------
  function availableSponsors() { return SPONSORS.filter(sp => sp.minHq <= level('hq') && !s?.sponsors.active.some(a => a.sponsor === sp.id)); }
  function signSponsor(id) {
    if (!s) return fail('NO TEAM');
    const sp = sponsorById(id); if (!sp) return fail('UNKNOWN SPONSOR');
    if (sp.minHq > level('hq')) return fail(`REQUIRES HEADQUARTERS LEVEL ${sp.minHq}`);
    if (s.sponsors.active.some(a => a.sponsor === id)) return fail('CONTRACT ALREADY ACTIVE');
    if (s.sponsors.active.length >= sponsorSlots(level('hq'))) return fail('NO FREE SPONSOR SLOT — UPGRADE HEADQUARTERS');
    s.sponsors.active.push({ sponsor: id, left: sp.races, met: 0, signedSeason: s.season?.year ?? 0, paid: 0 });
    persist(); return { ok: true };
  }
  function renewSponsor(id) {
    if (!s) return fail('NO TEAM');
    if (!s.sponsors.completed.includes(id)) return fail('ONLY COMPLETED CONTRACTS CAN BE RENEWED');
    s.sponsors.completed = s.sponsors.completed.filter(x => x !== id);
    const r = signSponsor(id);
    if (!r.ok) s.sponsors.completed.push(id);
    return r;
  }
  function conditionMet(cond, race) {
    const mine = race.player;                                              // results of the team's two cars, best first
    switch (cond.type) {
      case 'points': return mine.some(r => r.points > 0);
      case 'finishBoth': return mine.length === 2 && mine.every(r => r.status === 'FIN');
      case 'top10': return mine.some(r => r.status === 'FIN' && r.position <= 10);
      case 'podium': return mine.some(r => r.status === 'FIN' && r.position <= 3);
      case 'beatTeam': { const rival = race.teamBest[cond.rival]; const best = mine.filter(r => r.status === 'FIN').map(r => r.position); return best.length > 0 && (rival == null || Math.min(...best) < rival); }
      default: return false;
    }
  }

  // ---- objectives -------------------------------------------------------------------------------------------------
  function strengthRank() {
    const list = [{ id: PLAYER_TEAM_ID, v: playerIndex() }, ...AI_TEAMS.map(t => ({ id: t.id, v: aiIndex(t.id) }))].sort((a, b) => b.v - a.v || a.id.localeCompare(b.id));
    return { rank: list.findIndex(x => x.id === PLAYER_TEAM_ID) + 1, list };
  }
  function generateObjectives() {
    const { rank, list } = strengthRank();
    const rivalEntry = list[Math.max(0, rank - 2)].id === PLAYER_TEAM_ID ? list[1] : list[Math.max(0, rank - 2)];
    const rival = AI_TEAMS.find(t => t.id === rivalEntry.id)?.id ?? 'kuro';
    const types = rank <= 3 ? ['podium', 'points', 'clean', 'development'] : rank <= 7 ? ['points', 'top10', 'beatRival', 'development'] : ['top10', 'gainPlaces', 'clean', 'development'];
    return types.map((type, i) => ({ id: `${s.season.year}-${i + 1}`, type, rival: type === 'beatRival' ? rival : null, status: 'active', reward: OBJECTIVE_TYPES[type].reward, round: null }));
  }
  function evaluateObjectives(race, devDone) {
    const events = [];
    for (const o of s.objectives) {
      if (o.status !== 'active') continue;
      const mine = race.player;
      let ok = false;
      switch (o.type) {
        case 'top10': ok = mine.some(r => r.status === 'FIN' && r.position <= 10); break;
        case 'podium': ok = mine.some(r => r.status === 'FIN' && r.position <= 3); break;
        case 'points': ok = mine.some(r => r.points > 0); break;
        case 'beatRival': { const rv = race.teamBest[o.rival]; const best = mine.filter(r => r.status === 'FIN').map(r => r.position); ok = best.length > 0 && (rv == null || Math.min(...best) < rv); break; }
        case 'gainPlaces': ok = mine.some(r => r.status === 'FIN' && r.grid != null && r.position < r.grid); break;
        case 'clean': ok = mine.length === 2 && mine.every(r => !r.mechanical); break;
        case 'development': ok = devDone.length > 0; break;
        default: break;
      }
      if (ok) {
        const paid = tx('objective', o.reward, `Objective — ${OBJECTIVE_TYPES[o.type].text}`, `objective:${o.id}`);
        o.status = 'done'; o.round = race.round;
        events.push({ type: 'objective', text: `OBJECTIVE COMPLETE: ${OBJECTIVE_TYPES[o.type].text.toUpperCase()} (+$${o.reward}K)`, paid: paid.ok });
      }
    }
    return events;
  }

  // ---- AI constructors -----------------------------------------------------------------------------------------------
  // Deterministic and bounded: research progress is a function of budget, engineers and facility; spending is limited by their funds.
  function advanceAiTeams(rankByTeam) {
    for (const t of AI_TEAMS) {
      const st = s.ai[t.id];
      st.funds += Math.round(t.budget * 1.2) + (ECONOMY.prizeByRank[(rankByTeam[t.id] ?? 10) - 1] ?? 0);
      const cap = Math.min(RD_MAX_TIER, 1 + Math.floor(t.facility / 2));
      const target = t.priority.find(id => (st.levels[id] ?? 0) < Math.min(cap, RD_MAX_TIER));
      if (!target) continue;
      const p = projectById(target), tier = (st.levels[target] ?? 0) + 1;
      const cost = Math.round(p.cost * (1 + (tier - 1) * .5) * (1 - (t.facility - 1) * .03));
      const rate = t.engineers * (1 + t.facility * .08) * Math.min(1.35, Math.max(.6, t.budget / 2400));
      if (st.funds >= cost || st.progress > 0) {
        if (st.progress === 0) { st.funds -= cost; st.spent += cost; }
        st.progress = Number((st.progress + rate).toFixed(3));
        if (st.progress >= projectWork(p, tier)) { st.levels[target] = tier; st.progress = 0; st.completed.push(target); }
      }
    }
  }

  // ---- season ---------------------------------------------------------------------------------------------------------
  function startSeason() {
    if (!s) return fail('NO TEAM');
    if (s.season && !s.season.completed) return fail('A SEASON IS ALREADY IN PROGRESS');
    if (!s.drivers.seats[0] || !s.drivers.seats[1]) return fail('ASSIGN BOTH RACE SEATS FIRST');
    const year = (s.season?.year ?? 0) + 1;
    const rotated = CALENDAR.map((_, i) => CALENDAR[(i + (year - 1)) % CALENDAR.length]);
    s.season = { year, round: 0, completed: false, calendar: rotated.map((circuit, i) => ({ round: i + 1, circuit, laps: SEASON_LAPS })), results: [],
      teamPoints: Object.fromEntries([PLAYER_TEAM_ID, ...AI_TEAMS.map(t => t.id)].map(id => [id, 0])), driverPoints: {}, driverNames: {},
      finishCounts: Object.fromEntries([PLAYER_TEAM_ID, ...AI_TEAMS.map(t => t.id)].map(id => [id, emptyCounts()])), history: [], processed: {} };
    s.objectives = generateObjectives();
    persist(); return { ok: true, season: copy(s.season) };
  }
  function nextEvent() { return s?.season && !s.season.completed ? copy(s.season.calendar[s.season.round]) : null; }
  // AI slots -> real teams, drivers and car-derived pace. The teammate slot takes the player's second driver.
  function rosterForRace() {
    if (!s?.season) return null;
    const out = {};
    const paceFor = (attrs, idx) => 232 + (attrs.pace - 50) * .32 + (idx - 1) * 240;
    const entry = (slot, attrs, idx, teamId, teamName, color, name, driverRef) => ({
      teamId, teamName, driverRef,
      data: { name, color, pace: Number(paceFor(attrs, idx).toFixed(2)), skill: Number((.7 + attrs.racecraft / 100 * .29).toFixed(3)), aggression: Number((.5 + attrs.overtaking / 100 * .42).toFixed(3)) },
      personality: { overtaking: attrs.overtaking / 100, defense: attrs.defense / 100, consistency: attrs.consistency / 100, wetSkill: attrs.wet / 100, risk: Number((.45 + attrs.overtaking / 100 * .5).toFixed(3)), tyreCare: Number((.55 + attrs.consistency / 100 * .4).toFixed(3)) }
    });
    for (const t of AI_TEAMS) for (const slot of t.drivers) {
      const base = slotAttributes(slot);
      out[slot] = entry(slot, base, aiIndex(t.id), t.id, t.name, t.color, baselineName(slot), slot);
    }
    const mate = s.drivers.seats[1];
    const a = s.drivers.attrs[mate];
    out[PLAYER_TEAMMATE_SLOT] = entry(PLAYER_TEAMMATE_SLOT, a, playerIndex(), PLAYER_TEAM_ID, s.team.name.toUpperCase(), s.team.primary, marketDriver(mate).name, mate);
    return out;
  }
  const baselineNames = Object.freeze({ sato: 'K. SATO', tanaka: 'M. TANAKA', mori: 'L. MORI', kobayashi: 'A. KOBAYASHI', nakamura: 'R. NAKAMURA', rossi: 'G. ROSSI', muller: 'F. MULLER', silva: 'D. SILVA', petrov: 'I. PETROV', martin: 'J. MARTIN', kim: 'H. KIM', dubois: 'P. DUBOIS', brown: 'T. BROWN', alvarez: 'C. ALVAREZ', andersson: 'O. ANDERSSON', fernandez: 'M. FERNANDEZ', williams: 'A. WILLIAMS', garcia: 'E. GARCIA', smith: 'N. SMITH' });
  const baselineName = slot => baselineNames[slot] ?? slot.toUpperCase();
  function carConfig(baseCar = {}) {
    if (!s) return null;
    const m = playerMods();
    return { ...baseCar, color: s.team.primary, stats: { power: m.power, grip: m.grip, braking: m.braking, durability: m.durability },
      rd: { weight: m.weight, drag: m.drag, fuelBurn: m.fuelBurn, brakeHeat: m.brakeHeat, downforce: m.downforce, hsStability: m.hsStability, tyreWear: m.tyreWear, kerb: m.kerb,
        handling: m.handling, engineHeat: m.engineHeat, brakeWear: m.brakeWear, damageTaken: m.damageTaken, pitService: Number((m.pitService * pitServiceMult(level('operations'))).toFixed(4)) } };
  }

  // Classified standings (from the game) -> points, finances, research, sponsors, objectives, AI development. Once per round.
  function recordRaceResult(round, standings) {
    if (!s?.season) return fail('NO ACTIVE SEASON');
    const z = s.season;
    if (z.completed) return fail('SEASON ALREADY COMPLETE');
    if (!isInt(round) || round < 1 || round > SEASON_ROUNDS) return fail('INVALID ROUND');
    if (z.processed[round]) return fail('RESULT ALREADY RECORDED FOR THIS ROUND');
    if (round !== z.round + 1) return fail('ROUND OUT OF ORDER');
    if (!Array.isArray(standings) || standings.length !== 20) return fail('A FULL 20-CAR CLASSIFICATION IS REQUIRED');
    const slots = new Set([...AI_TEAMS.flatMap(t => t.drivers), PLAYER_TEAMMATE_SLOT, 'player']);
    if (new Set(standings.map(d => d?.id)).size !== 20 || !standings.every(d => slots.has(d?.id))) return fail('CLASSIFICATION DOES NOT MATCH THE GRID');
    z.processed[round] = true;                                                     // set first: a repeated call can never pay twice
    const teamOf = id => (id === 'player' || id === PLAYER_TEAMMATE_SLOT ? PLAYER_TEAM_ID : AI_TEAMS.find(t => t.drivers.includes(id)).id);
    const refOf = id => (id === 'player' ? s.drivers.seats[0] : id === PLAYER_TEAMMATE_SLOT ? s.drivers.seats[1] : id);
    const nameOf = d => (d.id === 'player' ? marketDriver(s.drivers.seats[0]).name : d.id === PLAYER_TEAMMATE_SLOT ? marketDriver(s.drivers.seats[1]).name : baselineName(d.id));
    let scored = 0;
    const rows = standings.map((d, i) => {
      const retired = !!d.retired, dsq = !!d.disqualified;
      const status = dsq ? 'DSQ' : retired ? 'DNF' : 'FIN';
      let points = 0;
      if (status === 'FIN') { points = POINTS[scored] ?? 0; scored += 1; }
      return { id: d.id, ref: refOf(d.id), name: nameOf(d), teamId: teamOf(d.id), position: i + 1, grid: Number.isFinite(d.gridPosition) ? d.gridPosition : null, status, points,
        penalty: Math.round(Number(d.timePenalty) || 0), reason: retired ? String(d.retiredReason || '') : '', mechanical: retired && /FAIL|ENGINE|GEARBOX|BRAKE|SUSPENSION|OVERHEAT|COOL/i.test(String(d.retiredReason || '')) };
    });
    z.results.push({ round, circuit: z.calendar[round - 1].circuit, order: rows.map(r => ({ id: r.id, ref: r.ref, name: r.name, teamId: r.teamId, position: r.position, status: r.status, points: r.points, penalty: r.penalty })) });
    z.round = round; z.completed = round >= SEASON_ROUNDS; z.calendar[round - 1].done = true;
    const mod = (fn, key) => { fn[key] = fn[key] ?? 0; };
    for (const r of rows) {
      z.teamPoints[r.teamId] += r.points;
      mod(z.driverPoints, r.ref); z.driverPoints[r.ref] += r.points; z.driverNames[r.ref] = r.name;
      if (r.status === 'FIN') z.finishCounts[r.teamId][r.position - 1] = (z.finishCounts[r.teamId][r.position - 1] || 0) + 1;
      if (r.teamId === PLAYER_TEAM_ID && s.drivers.stats[r.ref]) {
        const st = s.drivers.stats[r.ref];
        st.races += 1; st.points += r.points;
        if (r.status === 'FIN') { st.finished += 1; st.finishSum += r.position; st.best = st.best == null ? r.position : Math.min(st.best, r.position); if (r.position === 1) st.wins += 1; if (r.position <= 3) st.podiums += 1; } else st.dnf += 1;
      }
    }
    const ranking = teamStandings();
    z.history.push({ round, points: Object.fromEntries(ranking.map(t => [t.id, t.points])), order: ranking.map(t => t.id) });
    const rankByTeam = Object.fromEntries(ranking.map((t, i) => [t.id, i + 1]));
    const race = { round, player: rows.filter(r => r.teamId === PLAYER_TEAM_ID), teamBest: {} };
    for (const r of rows) if (r.status === 'FIN' && (race.teamBest[r.teamId] == null || r.position < race.teamBest[r.teamId])) race.teamBest[r.teamId] = r.position;
    const events = [];
    const startBalance = s.funds;
    // finances: income first, then mandatory running costs (which may overdraw; discretionary spending is then blocked)
    const key = `${z.year}:${round}`;
    tx('funding', ECONOMY.baseIncome + level('hq') * ECONOMY.hqIncomePerLevel, `Headquarters grant — round ${round}`, `grant:${key}`);
    tx('prize', Math.max(1, ECONOMY.prizeByRank[rankByTeam[PLAYER_TEAM_ID] - 1] ?? 1), `Prize money — P${rankByTeam[PLAYER_TEAM_ID]} constructors`, `prize:${key}`);
    for (const id of s.drivers.seats) tx('salary', -salaryPerRace(id), `Salary — ${marketDriver(id).name}`, `salary:${key}:${id}`, { mandatory: true });
    for (const id of Object.keys(s.drivers.contracts)) if (!s.drivers.seats.includes(id) && salaryPerRace(id) > 0) tx('salary', -salaryPerRace(id), `Reserve salary — ${marketDriver(id).name}`, `salary:${key}:${id}`, { mandatory: true });
    tx('facility', -upkeepPerRace(), 'Facility upkeep', `upkeep:${key}`, { mandatory: true });
    tx('operations', -opsCost(), 'Race operations', `ops:${key}`, { mandatory: true });
    // sponsors
    for (const a of [...s.sponsors.active]) {
      const sp = sponsorById(a.sponsor);
      tx('sponsor', sp.perRace, `Sponsor — ${sp.name}`, `sponsor:${key}:${sp.id}`);
      a.paid += sp.perRace; a.left -= 1;
      if (conditionMet(sp.condition, race)) a.met += 1;
      if (a.left <= 0) {
        if (a.met >= sp.need) { tx('sponsor', sp.bonus, `Sponsor bonus — ${sp.name}`, `sponsorbonus:${key}:${sp.id}`); events.push({ type: 'sponsor', text: `${sp.name} CONTRACT COMPLETE — BONUS $${sp.bonus}K` }); }
        else events.push({ type: 'sponsor', text: `${sp.name} CONTRACT ENDED — CONDITION NOT MET (${a.met}/${sp.need})` });
        s.sponsors.active.splice(s.sponsors.active.indexOf(a), 1);
        s.sponsors.completed.push(sp.id);
      }
    }
    const devDone = advanceResearch(round);
    for (const p of devDone) events.push({ type: 'rd', text: `R&D COMPLETE: ${projectById(p).name}` });
    events.push(...evaluateObjectives(race, devDone));
    advanceAiTeams(rankByTeam);
    developDrivers();
    if (z.completed) events.push(...completeSeason(ranking));
    persist();
    return { ok: true, round, rows, standings: ranking, events, completed: z.completed,
      finance: { start: startBalance, end: s.funds, net: s.funds - startBalance }, carIndex: Number(playerIndex().toFixed(4)) };
  }
  function developDrivers() {
    const training = 1 + level('training') * .25;
    for (const [id, a] of Object.entries(s.drivers.attrs)) {
      if (!s.drivers.contracts[id]) continue;
      const racing = s.drivers.seats.includes(id), age = marketDriver(id).age;
      const rate = (racing ? .35 : .18) * training * (age < 27 ? 1 : age < 32 ? .55 : .2);
      for (const k of ATTRIBUTES) {
        if (k === 'potential') continue;
        const target = k === 'experience' ? 99 : a.potential;
        const delta = Math.max(0, (target - a[k]) / 100 * rate * (k === 'experience' ? .5 : 1) * 1.2);
        a[k] = Number(Math.min(100, a[k] + delta).toFixed(2));
      }
    }
  }
  function completeSeason(ranking) {
    const z = s.season, events = [];
    const rank = ranking.findIndex(t => t.id === PLAYER_TEAM_ID) + 1;
    const reward = ECONOMY.seasonRewardByRank[rank - 1] ?? 0;
    if (reward > 0) tx('reward', reward, `Championship reward — P${rank}`, `season:${z.year}`);
    for (const o of s.objectives) if (o.status === 'active') o.status = 'failed';
    // contracts run down; expired ones end (the driver leaves unless renewed beforehand)
    for (const [id, c] of Object.entries(s.drivers.contracts)) {
      c.seasons -= 1;
      if (c.seasons <= 0) {
        delete s.drivers.contracts[id];
        s.drivers.seats = s.drivers.seats.map(x => (x === id ? null : x));
        events.push({ type: 'contract', text: `${marketDriver(id).name} CONTRACT EXPIRED` });
      }
    }
    s.seasonsCompleted += 1;
    const summary = { year: z.year, champion: ranking[0].name, playerRank: rank, playerPoints: ranking[rank - 1].points, reward, funds: s.funds, completedProjects: s.rd.log.filter(l => l.season === z.year).length,
      topDriver: Object.entries(z.driverPoints).sort((a, b) => b[1] - a[1])[0]?.[0] ? z.driverNames[Object.entries(z.driverPoints).sort((a, b) => b[1] - a[1])[0][0]] : null };
    s.summaries.push(summary); if (s.summaries.length > 8) s.summaries.shift();
    events.push({ type: 'season', text: `SEASON ${z.year} COMPLETE — ${rank === 1 ? 'CONSTRUCTORS CHAMPIONS' : 'FINISHED P' + rank}` });
    return events;
  }

  // ---- standings ------------------------------------------------------------------------------------------------------
  function teamStandings() {
    const z = s?.season; if (!z) return [];
    const info = id => (id === PLAYER_TEAM_ID ? { name: s.team.name.toUpperCase(), abbr: s.team.abbr, color: s.team.primary } : AI_TEAMS.find(t => t.id === id));
    const list = Object.keys(z.teamPoints).map(id => ({ id, name: info(id).name, abbr: info(id).abbr, color: info(id).color, points: z.teamPoints[id], counts: z.finishCounts[id], isPlayer: id === PLAYER_TEAM_ID,
      drivers: z.results.length ? driverContribution(id) : [] }));
    list.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      for (let i = 0; i < 20; i++) if (b.counts[i] !== a.counts[i]) return b.counts[i] - a.counts[i];      // countback: most wins, then seconds, ...
      return a.name.localeCompare(b.name);
    });
    return list.map((t, i) => ({ ...t, position: i + 1 }));
  }
  function driverContribution(teamId) {
    const z = s.season, acc = {};
    for (const res of z.results) for (const o of res.order) if (o.teamId === teamId) { acc[o.ref] ??= { ref: o.ref, name: o.name, points: 0 }; acc[o.ref].points += o.points; }
    return Object.values(acc).sort((a, b) => b.points - a.points);
  }
  function driverStandings() {
    const z = s?.season; if (!z) return [];
    const teamOfRef = {};
    for (const res of z.results) for (const o of res.order) teamOfRef[o.ref] = o.teamId;
    return Object.entries(z.driverPoints).map(([ref, points]) => ({ ref, name: z.driverNames[ref], points, teamId: teamOfRef[ref] }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).map((d, i) => ({ ...d, position: i + 1 }));
  }

  // ---- views ----------------------------------------------------------------------------------------------------------
  function getState() {
    if (!s) return { hasTeam: false, note: loadNote };
    const mods = playerMods();
    return {
      hasTeam: true, note: loadNote, team: copy(s.team), funds: s.funds, version: s.version,
      facilities: FACILITY_IDS.map(id => ({ id, name: FACILITIES[id].name, blurb: FACILITIES[id].blurb, level: level(id), max: MAX_FACILITY_LEVEL,
        nextCost: level(id) < MAX_FACILITY_LEVEL ? FACILITIES[id].cost[level(id)] : null, upkeep: FACILITIES[id].upkeep * level(id), effect: FACILITIES[id].effect(level(id)) })),
      overallDevelopment: Math.round(FACILITY_IDS.reduce((n, id) => n + level(id), 0) / (FACILITY_IDS.length * MAX_FACILITY_LEVEL) * 100),
      roster: roster(), market: market(), seats: [...s.drivers.seats],
      rd: { engineers: { max: maxEngineers(), used: engineersInUse() }, levels: copy(s.rd.levels), log: copy(s.rd.log),
        active: s.rd.active.map(a => ({ ...a, percent: Math.min(100, Math.round(a.progress / a.work * 100)), eta: Math.max(0, Math.ceil((a.work - a.progress) / researchRate(a))) })),
        projects: RD_PROJECTS.map(p => ({ ...p, tier: s.rd.levels[p.id] ?? 0, nextCost: (s.rd.levels[p.id] ?? 0) < RD_MAX_TIER ? projectCost(p, (s.rd.levels[p.id] ?? 0) + 1, 'standard') : null,
          busy: s.rd.active.some(a => a.project === p.id) })) },
      car: { mods, index: Number(playerIndex().toFixed(4)), rank: strengthRank().rank },
      finance: { funds: s.funds, ledger: copy(s.ledger).reverse().slice(0, 60), totals: copy(s.totals), perRace: { salaries: s.drivers.seats.reduce((n, id) => n + (id ? salaryPerRace(id) : 0), 0), upkeep: upkeepPerRace(), operations: opsCost() } },
      sponsors: { active: s.sponsors.active.map(a => ({ ...a, ...sponsorById(a.sponsor) })), available: availableSponsors(), completed: [...s.sponsors.completed], slots: sponsorSlots(level('hq')) },
      objectives: copy(s.objectives).map(o => ({ ...o, text: OBJECTIVE_TYPES[o.type].text })),
      season: s.season ? copy(s.season) : null, standings: teamStandings(), driverStandings: driverStandings(), summaries: copy(s.summaries),
      aiTeams: AI_TEAMS.map(t => ({ id: t.id, name: t.name, strategy: t.strategy, index: Number(aiIndex(t.id).toFixed(4)), funds: s.ai[t.id].funds, completed: [...s.ai[t.id].completed], progress: s.ai[t.id].progress }))
    };
  }
  function reset({ confirm } = {}) {
    if (confirm !== true) return fail('RESET MUST BE CONFIRMED');
    try { if (s) storage?.setItem(SAVE_KEY + '-previous', JSON.stringify(s)); storage?.removeItem(SAVE_KEY); } catch { /* ignore */ }
    s = null; lockWrites = false; return { ok: true };
  }

  load();
  return {
    createTeam, updateIdentity, upgradeFacility, recruitDriver, assignSeat, releaseDriver, renewContract, compareDrivers, driverView,
    startProject, signSponsor, renewSponsor, startSeason, nextEvent, rosterForRace, carConfig, recordRaceResult,
    teamStandings, driverStandings, getState, reset, save: persist, hasTeam: () => !!s,
    // test/diagnostic access to the model (read-only values)
    carIndex: () => (s ? playerIndex() : 1), aiCarIndex: id => (s ? aiIndex(id) : 1), carMods: () => (s ? playerMods() : null)
  };
}
