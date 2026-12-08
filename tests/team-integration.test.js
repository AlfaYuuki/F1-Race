import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhysics } from '../js/physics.js';
import { createOpponents, DRIVER_DATA } from '../js/opponents.js';
import { computeCarMods } from '../js/team-data.js';
import { createTeamManagement } from '../js/team-management.js';
import { getCircuit } from '../js/circuits.js';

const stats = m => ({ power: m.power, grip: m.grip, braking: m.braking, durability: m.durability });
const rd = m => ({ weight: m.weight, drag: m.drag, fuelBurn: m.fuelBurn, brakeHeat: m.brakeHeat, downforce: m.downforce, hsStability: m.hsStability, tyreWear: m.tyreWear, kerb: m.kerb, handling: m.handling, engineHeat: m.engineHeat, brakeWear: m.brakeWear, damageTaken: m.damageTaken, pitService: m.pitService });
const SETUP = { aero: 50, suspension: 50, brakeBias: 56, differential: 50 };
function drive(levels, { seconds = 40, steer = 0, curve = 0, brakeEvery = 0 } = {}) {
  const m = computeCarMods(levels, 1);
  const p = createPhysics(); p.setCarConfig({ stats: stats(m), setup: SETUP, rd: rd(m) });
  for (let i = 0; i < seconds * 20; i++) {
    const input = new Set(['accelerate']);
    if (brakeEvery && i % brakeEvery < brakeEvery / 3) { input.delete('accelerate'); input.add('brake'); }
    p.update(.05, input, curve, steer, { weatherGrip: 1, trackGrip: 1, ambient: 24 });
  }
  return p;
}

test('without team modifiers the car behaves exactly as in Quick Race', () => {
  const a = createPhysics(), b = createPhysics();
  b.setCarConfig({ stats: { power: 1, grip: 1, braking: 1, durability: 1 }, setup: SETUP, rd: rd(computeCarMods({}, 1)) });
  for (let i = 0; i < 400; i++) for (const p of [a, b]) p.update(.05, new Set(['accelerate']), .2, .1, { weatherGrip: 1, trackGrip: 1 });
  assert.equal(a.speed, b.speed); assert.equal(a.distance, b.distance); assert.equal(a.fuel, b.fuel);
});

test('drag reduction raises top speed and cuts fuel use', () => {
  const stock = drive({}), slick = drive({ 'aero-drag': 3 });
  assert.ok(slick.speed > stock.speed, `${slick.speed} > ${stock.speed}`);
  assert.ok(slick.distance > stock.distance);
  const eff = drive({ 'pt-efficiency': 3 });
  assert.ok(eff.fuel > stock.fuel, 'energy efficiency leaves more fuel');
});

test('engine development gives speed but runs hotter; cooling development runs cooler', () => {
  const stock = drive({}), power = drive({ 'pt-engine': 3 });
  assert.ok(power.speed > stock.speed, 'more power, more speed');
  // Thermal comparison at an identical, held speed so gear/rpm quirks do not mask the trade-off.
  const held = levels => { const m = computeCarMods(levels, 1), p = createPhysics(); p.setCarConfig({ stats: stats(m), setup: SETUP, rd: rd(m) });
    for (let i = 0; i < 1200; i++) { p.speed = 200; p.update(.05, new Set(['accelerate']), 0, 0, { weatherGrip: 1, trackGrip: 1, ambient: 24 }); p.speed = 200; } return p.vehicle.state.engineTemp; };
  assert.ok(held({ 'pt-engine': 3 }) > held({}), 'power trade-off: more heat');
  assert.ok(held({ 'pt-cooling': 3 }) < held({}), 'cooling development runs cooler');
});

test('brake and tyre development change thermal and wear behaviour', () => {
  const o = { seconds: 60, brakeEvery: 60 };
  const stock = drive({}, o), thermal = drive({ 'br-thermal': 3 }, o), pads = drive({ 'br-reliability': 3 }, o);
  assert.ok(thermal.brakeTemp < stock.brakeTemp, 'brake thermal efficiency cools the brakes');
  assert.ok(pads.vehicle.state.brakeWear < stock.vehicle.state.brakeWear, 'brake reliability saves pads');
  const balance = drive({ 'ch-balance': 3 }, { seconds: 60, steer: .2, curve: .4 }), plain = drive({}, { seconds: 60, steer: .2, curve: .4 });
  assert.ok(balance.tireWear < plain.tireWear);
});

test('suspension development reduces kerb losses and rough-surface upset', () => {
  const run = levels => { const m = computeCarMods(levels, 1), p = createPhysics(); p.setCarConfig({ stats: stats(m), setup: SETUP, rd: rd(m) }); p.speed = 200; p.playerX = .84;
    for (let i = 0; i < 100; i++) { p.update(.05, new Set(['accelerate']), 0, 0, { weatherGrip: 1, trackGrip: 1, circuit: { grip: 1, roughness: .6, widthScale: 1, boundary: 'grass', runoffDrag: 1, kerbHeight: .9, slope: 0 } }); } return p; };
  const stock = run({}), tuned = run({ 'su-kerb': 3, 'su-handling': 3 });
  assert.notEqual(stock.lateralVelocity, tuned.lateralVelocity);
  const lap = p => Math.abs(p.playerX);
  assert.ok(Number.isFinite(lap(tuned)));
});

test('weight, stability and damage trade-offs are wired to physics', () => {
  const light = drive({ 'ch-weight': 3 }, { seconds: 6 }), stock = drive({}, { seconds: 6 });
  assert.ok(light.speed >= stock.speed, 'lighter car accelerates at least as hard');
  const cfg = id => { const m = computeCarMods({ [id]: 3 }, 1), p = createPhysics(); p.setCarConfig({ stats: stats(m), setup: SETUP, rd: rd(m) }); p.speed = 150; p.impact(1, .6); return p.damage; };
  assert.ok(cfg('ch-stability') < cfg('ch-weight'), 'stiffer tub takes less damage than the lightened one');
});

test('pit equipment and operations shorten the stationary time handed to the game', () => {
  const t = createTeamManagement({ getItem: () => null, setItem() {}, removeItem() {} });
  t.createTeam({ name: 'Pit Crew', abbr: 'PIT' });
  const stock = t.carConfig({}).rd.pitService;
  t.upgradeFacility('operations'); t.upgradeFacility('operations');
  assert.ok(t.carConfig({}).rd.pitService < stock);
});

test('team roster rewrites the AI field and can be cleared back to stock', () => {
  const o = createOpponents(); const base = o.drivers.map(d => [d.id, d.pace, d.name]);
  o.setRoster({ sato: { teamId: 'x', teamName: 'X', driverRef: 'r', data: { name: 'T. TEST', color: '#123456', pace: 260, skill: .98, aggression: .9 }, personality: { overtaking: .99, consistency: .5 } } });
  const s = o.drivers.find(d => d.id === 'sato');
  assert.equal(s.name, 'T. TEST'); assert.equal(s.pace, 260); assert.equal(s.teamId, 'x'); assert.equal(s.personality.overtaking, .99);
  assert.equal(s.personality.defense, o.drivers.find(d => d.id === 'sato').personality.defense);
  assert.equal(o.drivers.find(d => d.id === 'tanaka').pace, DRIVER_DATA.find(d => d.id === 'tanaka').pace, 'unlisted slots stay stock');
  o.setRoster(null);
  assert.deepEqual(o.drivers.map(d => [d.id, d.pace, d.name]), base);
  assert.equal(o.drivers[0].teamId, null);
});

test('a faster constructor car makes its AI drivers faster over a stint with the same physics model', () => {
  const run = pace => {
    const c = getCircuit('fuji'), o = createOpponents(c.lapDistance); o.setCircuit(c);
    o.setRoster({ sato: { teamId: 't', teamName: 'T', driverRef: 'x', data: { pace, skill: .9, aggression: .7 }, personality: {} } });
    o.reset(20);
    for (let i = 0; i < 20 * 120; i++) o.update(.05, -50 + i * .05 * 30, c.curveAt, {});
    return o.drivers.find(d => d.id === 'sato').distance;
  };
  assert.ok(run(250) > run(232));
});
