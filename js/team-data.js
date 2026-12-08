// Team Career data (Milestone 32). Everything the management engine needs is plain data here: facilities, R&D projects,
// the driver market, AI constructors, sponsors, objectives and the economy. Money is in $ thousands (integers).
import { DRIVER_DATA } from './opponents.js';

export const SAVE_KEY = 'the-f1-race-team-v1';
export const SAVE_VERSION = 1;
export const SEASON_ROUNDS = 5;                       // one event on each of the five circuits
export const CALENDAR = Object.freeze(['fuji', 'monaco', 'silverstone', 'spa', 'suzuka']);
export const SEASON_LAPS = 5;
export const START_FUNDS = 40000;
export const LEDGER_LIMIT = 240;
export const ATTRIBUTES = Object.freeze(['pace', 'consistency', 'racecraft', 'overtaking', 'defense', 'wet', 'technical', 'experience', 'potential']);

// Same constructors' points table as the existing championship (top six score).
export const POINTS = Object.freeze([25, 18, 15, 12, 10, 8]);

export const ECONOMY = Object.freeze({
  baseIncome: 3000,            // headquarters grant per race
  hqIncomePerLevel: 450,
  prizeByRank: [2400, 2000, 1700, 1400, 1100, 900, 700, 500, 300, 200],   // per race, by constructors' position after the race
  seasonRewardByRank: [12000, 9000, 7000, 5500, 4200, 3200, 2400, 1700, 1100, 600],
  operationsBase: 450, operationsPerLevel: 120,
  signingFeeFactor: 0.35,      // of one season's salary
  releaseFactor: 0.5,          // of the remaining contract
  cancelRefund: 0
});

export const TEAM_NATIONALITIES = Object.freeze(['Japan', 'Italy', 'Britain', 'Germany', 'France', 'USA', 'Brazil', 'Australia', 'Monaco', 'Belgium']);
export const TEAM_LOGOS = Object.freeze(['bolt', 'chevron', 'ring', 'wing', 'diamond', 'star']);

// ---- Facilities -------------------------------------------------------------------------------
// Each facility has 5 levels. `effect` text is shown in the UI; the numbers are consumed by the engine and the race.
export const FACILITIES = Object.freeze({
  hq: { name: 'HEADQUARTERS', blurb: 'More sponsor slots and a bigger grant each race.', cost: [0, 6000, 9000, 13000, 18000], upkeep: 150,
    effect: lv => `Sponsor slots ${1 + Math.ceil(lv / 2)} · grant +$${lv * 450}K/race` },
  engineering: { name: 'ENGINEERING DEPARTMENT', blurb: 'Engineers working at once and research speed.', cost: [0, 7000, 10000, 14000, 19000], upkeep: 180,
    effect: lv => `${1 + lv} engineers · research speed x${(1 + lv * .08).toFixed(2)}` },
  vehicle: { name: 'VEHICLE DEVELOPMENT FACILITY', blurb: 'Manufacturing: cheaper and quicker parts, and more refined (smaller trade-off) upgrades.', cost: [0, 7000, 10000, 14000, 19000], upkeep: 180,
    effect: lv => `Part cost -${lv * 3}% · trade-offs -${lv * 6}%` },
  training: { name: 'DRIVER TRAINING FACILITY', blurb: 'Drivers keep improving toward their potential after each race.', cost: [0, 5000, 8000, 11000, 15000], upkeep: 120,
    effect: lv => `Driver growth x${(1 + lv * .25).toFixed(2)} per race` },
  operations: { name: 'RACE OPERATIONS', blurb: 'Pit crew and race-weekend running costs.', cost: [0, 5000, 8000, 12000, 16000], upkeep: 140,
    effect: lv => `Pit stop -${Math.round((1 - pitServiceMult(lv)) * 100)}% stationary time` }
});
export const FACILITY_IDS = Object.freeze(Object.keys(FACILITIES));
export const MAX_FACILITY_LEVEL = 5;
export const pitServiceMult = level => 1 - Math.max(0, Math.min(5, level) - 1) * .035;     // level 1: 1.00, level 5: 0.86
export const sponsorSlots = level => 1 + Math.ceil(Math.max(1, level) / 2);

// ---- R&D projects ----------------------------------------------------------------------------
// A project has three tiers. Every tier applies `gain` (what it improves) and `cost` (what it gives up).
// Keys are the modifier fields consumed by physics.js (see RD_NEUTRAL) and by computeCarMods().
export const RD_CATEGORIES = Object.freeze({
  aero: 'AERODYNAMICS', powertrain: 'POWERTRAIN', chassis: 'CHASSIS', brakes: 'BRAKES', suspension: 'SUSPENSION'
});
const P = (id, category, name, desc, cost, rounds, gain, trade, tip) => ({ id, category, name, desc, cost, rounds, gain, trade, tip });
export const RD_PROJECTS = Object.freeze([
  P('aero-downforce', 'aero', 'DOWNFORCE EFFICIENCY', 'More grip from the wings in corners.', 2600, 2, { downforce: .06 }, { drag: .012 }, 'Cornering grip, costs top speed'),
  P('aero-drag', 'aero', 'DRAG REDUCTION', 'Slipperier body: higher top speed and better fuel use.', 2800, 2, { drag: -.025, fuelBurn: -.012 }, { downforce: -.015 }, 'Straight-line speed, loses some corner grip'),
  P('aero-stability', 'aero', 'HIGH-SPEED STABILITY', 'A calmer car through fast corners.', 2400, 2, { hsStability: .014 }, { drag: .008 }, 'Fast-corner grip above ~180 km/h'),
  P('pt-engine', 'powertrain', 'ENGINE PERFORMANCE', 'More power from the same unit.', 3400, 3, { power: .012 }, { engineHeat: .035 }, 'Acceleration and top speed, runs hotter'),
  P('pt-efficiency', 'powertrain', 'ENERGY EFFICIENCY', 'Burns less fuel per kilometre.', 2500, 2, { fuelBurn: -.04 }, { power: -.002 }, 'Fewer or later fuel stops'),
  P('pt-cooling', 'powertrain', 'COOLING EFFICIENCY', 'Engine stays cooler under load.', 2400, 2, { engineHeat: -.07 }, { drag: .006 }, 'Lower engine temperature, a little drag'),
  P('ch-weight', 'chassis', 'WEIGHT OPTIMISATION', 'A lighter chassis accelerates and stops harder.', 3000, 3, { weight: .008 }, { damageTaken: .035 }, 'Acceleration and braking, more fragile in contact'),
  P('ch-balance', 'chassis', 'VEHICLE BALANCE', 'Even weight distribution protects the tyres.', 2500, 2, { tyreWear: -.035 }, { weight: -.003 }, 'Gentler tyre wear'),
  P('ch-stability', 'chassis', 'MECHANICAL STABILITY', 'A stiffer tub absorbs impacts.', 2300, 2, { damageTaken: -.05 }, { weight: -.004 }, 'Less damage from contact'),
  P('br-thermal', 'brakes', 'BRAKE THERMAL EFFICIENCY', 'Brakes stay in their working window.', 2400, 2, { brakeHeat: -.06, braking: .006 }, { weight: -.002 }, 'Cooler brakes, less fade'),
  P('br-reliability', 'brakes', 'BRAKE RELIABILITY', 'Pads last longer.', 2200, 2, { brakeWear: -.07 }, { brakeHeat: .015 }, 'Longer pad life'),
  P('su-handling', 'suspension', 'HANDLING STABILITY', 'Calmer on bumpy surfaces.', 2400, 2, { handling: -.12 }, { grip: -.002 }, 'Steadier on rough circuits (Monaco, Spa)'),
  P('su-kerb', 'suspension', 'KERB BEHAVIOUR', 'Rides kerbs without losing grip.', 2200, 2, { kerb: -.16 }, { tyreWear: .012 }, 'Less grip lost on tall kerbs'),
  P('su-grip', 'suspension', 'MECHANICAL GRIP', 'More traction from the suspension geometry.', 3000, 3, { grip: .009 }, { tyreWear: .014 }, 'Overall grip, wears tyres a little faster'),
  P('crew-pit', 'chassis', 'PIT EQUIPMENT', 'Quick-release hubs and jacks.', 2000, 2, { pitService: -.03 }, { damageTaken: .01 }, 'Shorter pit stops')
]);
export const RD_PROJECT_IDS = Object.freeze(RD_PROJECTS.map(p => p.id));
export const RD_MAX_TIER = 3;
export const RD_BUDGETS = Object.freeze({
  economy: { label: 'ECONOMY', cost: .8, speed: .8 },
  standard: { label: 'STANDARD', cost: 1, speed: 1 },
  accelerated: { label: 'ACCELERATED', cost: 1.4, speed: 1.35 }
});
export const projectById = id => RD_PROJECTS.find(p => p.id === id) || null;

const MOD_BOUNDS = Object.freeze({ power: [.97, 1.06], grip: [.97, 1.06], braking: [.97, 1.06], durability: [.95, 1.1], drag: [.9, 1.06], downforce: [.9, 1.2],
  hsStability: [0, .08], weight: [.97, 1.04], fuelBurn: [.85, 1.05], brakeHeat: [.8, 1.1], tyreWear: [.85, 1.1], kerb: [.6, 1], handling: [.6, 1],
  engineHeat: [.7, 1.2], brakeWear: [.7, 1.05], damageTaken: [.8, 1.2], pitService: [.85, 1] });
const BASE_MODS = Object.freeze({ power: 1, grip: 1, braking: 1, durability: 1, drag: 1, downforce: 1, hsStability: 0, weight: 1, fuelBurn: 1, brakeHeat: 1,
  tyreWear: 1, kerb: 1, handling: 1, engineHeat: 1, brakeWear: 1, damageTaken: 1, pitService: 1 });
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Completed project tiers + vehicle-facility level -> bounded modifiers. The facility softens trade-offs (a refined part).
export function computeCarMods(levels = {}, vehicleLevel = 1) {
  const mods = { ...BASE_MODS };
  const refine = 1 - Math.max(0, Math.min(5, vehicleLevel) - 1) * .06 / 4 * 4;      // level 5 => trade-offs x0.76
  for (const project of RD_PROJECTS) {
    const tiers = clamp(Math.floor(Number(levels[project.id]) || 0), 0, RD_MAX_TIER);
    if (!tiers) continue;
    for (const [k, v] of Object.entries(project.gain)) mods[k] += v * tiers;
    for (const [k, v] of Object.entries(project.trade)) mods[k] += v * tiers * refine;
  }
  for (const [k, [lo, hi]] of Object.entries(MOD_BOUNDS)) mods[k] = Number(clamp(mods[k], lo, hi).toFixed(4));
  return mods;
}
// One number describing how fast a car is. Used to place the AI constructors with the same model the player's car is built from.
export function carIndex(mods) {
  const m = { ...BASE_MODS, ...mods };
  return 1 + (m.power - 1) * .9 + (m.grip - 1) * .55 + (m.braking - 1) * .3 + (1 - m.drag) * .5 + (m.downforce - 1) * .22 + m.hsStability * .8 +
    (m.weight - 1) * .45 + (1 - m.fuelBurn) * .08 + (1 - m.engineHeat) * .05 - (m.tyreWear - 1) * .1 - (m.damageTaken - 1) * .03;
}

// ---- Drivers ---------------------------------------------------------------------------------
const clampStat = n => Math.round(clamp(n, 20, 99));
export function overallOf(a) {
  return Math.round((a.pace * .26 + a.consistency * .14 + a.racecraft * .14 + a.overtaking * .1 + a.defense * .08 + a.wet * .1 + a.technical * .08 + a.experience * .1));
}
const D = (id, name, nat, age, pace, consistency, racecraft, overtaking, defense, wet, technical, experience, potential) =>
  ({ id, name, nationality: nat, age, attributes: { pace, consistency, racecraft, overtaking, defense, wet, technical, experience, potential } });
// Free agents the player can recruit.
export const DRIVER_MARKET = Object.freeze([
  D('ito', 'Y. ITO', 'Japan', 24, 74, 70, 72, 74, 62, 66, 70, 58, 86),
  D('bianchi', 'L. BIANCHI', 'Italy', 29, 79, 76, 78, 72, 74, 70, 68, 82, 80),
  D('hughes', 'T. HUGHES', 'Britain', 33, 72, 84, 80, 66, 82, 88, 76, 94, 72),
  D('weber', 'M. WEBER', 'Germany', 22, 68, 62, 64, 66, 58, 62, 60, 40, 92),
  D('leclair', 'A. LECLAIR', 'France', 27, 81, 68, 74, 82, 64, 72, 66, 70, 82),
  D('cruz', 'D. CRUZ', 'Brazil', 25, 76, 72, 70, 78, 66, 82, 72, 62, 85),
  D('walker', 'J. WALKER', 'Australia', 31, 70, 80, 76, 62, 80, 74, 82, 88, 74),
  D('okafor', 'C. OKAFOR', 'Britain', 21, 64, 58, 62, 68, 54, 60, 58, 32, 94),
  D('novak', 'P. NOVAK', 'Czechia', 35, 66, 86, 82, 58, 88, 80, 84, 96, 66),
  D('santos', 'R. SANTOS', 'Brazil', 26, 78, 64, 72, 80, 62, 66, 64, 68, 80),
  D('lund', 'K. LUND', 'Sweden', 28, 73, 78, 74, 68, 72, 86, 74, 76, 78),
  D('tanabe', 'S. TANABE', 'Japan', 23, 71, 66, 66, 70, 60, 64, 62, 50, 90)
].map(d => Object.freeze({ ...d, attributes: Object.freeze({ ...d.attributes }) })));
export const marketDriver = id => DRIVER_MARKET.find(d => d.id === id) || null;
export const salaryFor = overall => Math.round((1200 + (overall - 50) * 90) / 10) * 10;      // per season, $K
// The 19 existing AI slots: attributes derived from their established pace/skill so AI identity is preserved.
const STYLE = {
  sato: [94, 62, 78, 78], tanaka: [58, 96, 90, 86], mori: [84, 78, 96, 99], kobayashi: [96, 54, 68, 72], nakamura: [72, 84, 94, 84]
};
export function slotAttributes(slot) {
  const d = DRIVER_DATA.find(x => x.id === slot);
  if (!d) return null;
  const ov = STYLE[slot];
  const pace = clampStat(40 + (d.pace - 225) * 2.1), cons = clampStat(50 + d.skill * 45), race = clampStat(45 + d.skill * 50);
  return { pace, consistency: ov ? ov[2] : cons, racecraft: race, overtaking: clampStat(ov ? ov[0] : 55 + d.aggression * 40), defense: clampStat(ov ? ov[1] : 85 - d.aggression * 30),
    wet: clampStat(ov ? ov[3] : 60 + d.skill * 30), technical: clampStat(55 + d.skill * 30), experience: clampStat(50 + d.skill * 35), potential: clampStat(60 + (1 - d.skill) * 60) };
}

// ---- AI constructors ----------------------------------------------------------------------------------
// Each uses two existing AI slots as its drivers. `base` is the car they start the season with; `rd` is their research
// programme (priority list, engineers working at once, budget per round in $K and facility level). `strategy` is documented
// for the standings screen. The player's teammate takes the slot `williams`.
export const PLAYER_TEAMMATE_SLOT = 'williams';
export const PLAYER_TEAM_ID = 'player';
export const AI_TEAMS = Object.freeze([
  { id: 'apex', name: 'APEX RACING', abbr: 'APX', color: '#e0242b', drivers: ['sato', 'tanaka'], base: { aero: 2, power: 1, chassis: 1 }, engineers: 4, facility: 4, budget: 3400,
    priority: ['aero-downforce', 'pt-engine', 'aero-stability', 'su-grip'], strategy: 'FRONT-RUNNER · downforce first' },
  { id: 'mori', name: 'MORI-HASEGAWA', abbr: 'MHG', color: '#9b79df', drivers: ['mori', 'dubois'], base: { aero: 1, power: 2, chassis: 1 }, engineers: 4, facility: 4, budget: 3200,
    priority: ['pt-engine', 'pt-cooling', 'aero-drag', 'ch-weight'], strategy: 'FRONT-RUNNER · power and reliability' },
  { id: 'vega', name: 'VEGA MOTORSPORT', abbr: 'VEG', color: '#45a5e8', drivers: ['rossi', 'alvarez'], base: { aero: 1, power: 1, chassis: 2 }, engineers: 3, facility: 3, budget: 2800,
    priority: ['ch-weight', 'su-grip', 'br-thermal', 'aero-downforce'], strategy: 'UPPER MIDFIELD · chassis and grip' },
  { id: 'kuro', name: 'KURO WORKS', abbr: 'KUR', color: '#f1bd4b', drivers: ['nakamura', 'martin'], base: { aero: 1, power: 1, chassis: 1 }, engineers: 3, facility: 3, budget: 2600,
    priority: ['pt-efficiency', 'ch-balance', 'aero-drag', 'br-reliability'], strategy: 'UPPER MIDFIELD · efficiency and tyres' },
  { id: 'silva', name: 'SILVA & SMITH', abbr: 'S&S', color: '#d6a45b', drivers: ['silva', 'smith'], base: { aero: 1, power: 1, chassis: 1 }, engineers: 3, facility: 3, budget: 2400,
    priority: ['aero-drag', 'pt-engine', 'su-kerb', 'ch-stability'], strategy: 'MIDFIELD · straight-line speed' },
  { id: 'kim', name: 'KIM TECHNICS', abbr: 'KIM', color: '#65c6df', drivers: ['kim', 'garcia'], base: { aero: 1, power: 1, chassis: 1 }, engineers: 2, facility: 2, budget: 2200,
    priority: ['su-handling', 'ch-balance', 'br-thermal', 'aero-stability'], strategy: 'MIDFIELD · consistency' },
  { id: 'rhein', name: 'RHEINLAND GP', abbr: 'RHN', color: '#77b7a4', drivers: ['muller', 'andersson'], base: { aero: 0, power: 1, chassis: 1 }, engineers: 2, facility: 2, budget: 2000,
    priority: ['pt-cooling', 'br-reliability', 'ch-stability', 'pt-efficiency'], strategy: 'LOWER MIDFIELD · reliability' },
  { id: 'brawn', name: 'BROWN-PETROV', abbr: 'BPT', color: '#a5bd54', drivers: ['brown', 'petrov'], base: { aero: 0, power: 1, chassis: 0 }, engineers: 2, facility: 2, budget: 1800,
    priority: ['pt-engine', 'aero-downforce', 'su-grip', 'ch-weight'], strategy: 'LOWER MIDFIELD · aggressive development' },
  { id: 'nova', name: 'NOVA ENGINEERING', abbr: 'NVA', color: '#d879c7', drivers: ['kobayashi', 'fernandez'], base: { aero: 0, power: 0, chassis: 0 }, engineers: 2, facility: 1, budget: 1500,
    priority: ['aero-drag', 'ch-balance', 'pt-efficiency', 'su-kerb'], strategy: 'BACK MARKER · low budget, steady gains' }
].map(t => Object.freeze(t)));
export const aiTeamById = id => AI_TEAMS.find(t => t.id === id) || null;
// Starting project tiers for the AI teams (their "base car"), expressed with the same R&D catalogue.
const BASE_BUNDLES = Object.freeze({
  aero: ['aero-downforce', 'aero-drag'], power: ['pt-engine', 'pt-cooling'], chassis: ['ch-weight', 'su-grip']
});
export function aiBaseLevels(team) {
  const levels = {};
  for (const [group, count] of Object.entries(team.base)) {
    const ids = BASE_BUNDLES[group] || [];
    ids.forEach((id, i) => { if (count > i) levels[id] = Math.min(RD_MAX_TIER, (levels[id] || 0) + 1); });
    if (count >= 3 && ids[0]) levels[ids[0]] = 2;
  }
  return levels;
}

// ---- Sponsors and objectives ----------------------------------------------------------------------------------------
// Conditions are evaluated against real race results of the team's two cars.
export const SPONSORS = Object.freeze([
  { id: 'nippon-fuel', name: 'NIPPON FUEL', races: 5, perRace: 700, bonus: 2500, condition: { type: 'points', min: 1 }, minHq: 1, text: 'Score constructors points in at least 3 races' , need: 3 },
  { id: 'harbour-bank', name: 'HARBOUR BANK', races: 5, perRace: 900, bonus: 3000, condition: { type: 'finishBoth' }, minHq: 1, text: 'Finish with both cars in at least 3 races', need: 3 },
  { id: 'apex-tyres', name: 'GRIPLINE TYRES', races: 5, perRace: 1000, bonus: 3600, condition: { type: 'top10' }, minHq: 2, text: 'A driver in the top ten in at least 4 races', need: 4 },
  { id: 'sky-air', name: 'SKY AIRLINES', races: 5, perRace: 1300, bonus: 5000, condition: { type: 'podium' }, minHq: 3, text: 'A podium finish in at least 2 races', need: 2 },
  { id: 'volt-energy', name: 'VOLT ENERGY', races: 3, perRace: 600, bonus: 1800, condition: { type: 'finishBoth' }, minHq: 1, text: 'Finish with both cars in 2 of 3 races', need: 2 },
  { id: 'crest-watch', name: 'CREST WATCHES', races: 5, perRace: 1700, bonus: 7000, condition: { type: 'beatTeam', rival: 'kuro' }, minHq: 4, text: 'Beat KURO WORKS in at least 3 races', need: 3 }
].map(s => Object.freeze(s)));
export const sponsorById = id => SPONSORS.find(s => s.id === id) || null;

// Objective templates. `target` is picked from the team's strength rank so they stay achievable (see engine.generateObjectives()).
export const OBJECTIVE_TYPES = Object.freeze({
  top10: { text: 'Finish in the top ten', reward: 1200 },
  podium: { text: 'Achieve a podium finish', reward: 3000 },
  points: { text: 'Score constructors points', reward: 1800 },
  beatRival: { text: 'Beat a rival team in a race', reward: 2200 },
  gainPlaces: { text: 'Finish ahead of your grid position', reward: 1500 },
  clean: { text: 'Complete a race without mechanical failures', reward: 1600 },
  development: { text: 'Complete a development project', reward: 2000 }
});
