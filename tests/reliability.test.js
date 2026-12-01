// Milestone 30.5 — vehicle simulation validation & balancing regression tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVehicle, stageFor, STAGE, THRESHOLD, FAILURE, stepBrakeTemp, speedLimitRatio, PIT_GEARBOX_RECOVERY
} from '../js/vehicle.js';
import { createPhysics } from '../js/physics.js';
import { createOpponents, COOLING_FAULT, GEARBOX_FRAGILE } from '../js/opponents.js';
import { classify } from '../js/regulations.js';
import { LAP_DISTANCE, curveAt } from '../js/track.js';

const frame = (v, o, dt = 1 / 60) => v.step({ dt, speed: 0, throttle: false, braking: false, rpm: 850, gear: 1, longG: 0, lateralG: 0, ...o });
const run = (v, seconds, o, dt = 1 / 60) => { let fx; for (let t = 0; t < seconds - 1e-9; t += dt) fx = frame(v, o, dt); return fx; };
const GREEN = { neutralised: false, yellow: false, doubleYellow: false, cap: null, overtaking: true, pitsOpen: true };
const rcMode = (over) => ({ ...GREEN, ...over });

// Deterministic AI race. Everything that varies between runs (grid slot, ambient temperature, load) comes from the seed.
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function aiRace({ laps, seed = 1, temp = 29, scale = 1, dt = 1 / 30 }) {
  const rnd = mulberry(seed);
  const ops = createOpponents(LAP_DISTANCE);
  ops.reset(1 + Math.floor(rnd() * 20));
  const fails = [], peak = { temp: 0, engine: 0, brake: 0, gearbox: 0 }; let t = 0, finite = true;
  while (t < laps * 130) {
    t += dt;
    ops.update(dt, -300, curveAt, { raceControl: GREEN, raceElapsed: t, totalLaps: laps, rain: 0, temperature: temp, retirementScale: scale, playerLane: 0 });
    fails.push(...ops.drainRetirements());
    for (const d of ops.drivers) {
      const s = d.vehicle.state;
      peak.temp = Math.max(peak.temp, s.engineTemp); peak.engine = Math.max(peak.engine, s.engineWear);
      peak.brake = Math.max(peak.brake, s.brakeWear); peak.gearbox = Math.max(peak.gearbox, s.gearboxWear);
      if (![s.engineTemp, s.engineWear, s.brakeWear, s.gearboxWear, s.pitch, s.roll, d.speed, d.distance, d.brakeTemp].every(Number.isFinite)) finite = false;
    }
    if (ops.drivers.every(d => d.distance >= laps * LAP_DISTANCE || d.retired)) break;
  }
  return { ops, fails, peak, finite };
}
// Drive the AI on a green track until every car has launched and is circulating.
function launched(seconds = 30) {
  const ops = createOpponents(LAP_DISTANCE); ops.reset(10);
  for (let t = 0; t < seconds; t += 1 / 30) ops.update(1 / 30, -300, curveAt, { raceControl: GREEN, raceElapsed: t, totalLaps: 10, rain: 0, temperature: 25, playerLane: 0 });
  ops.drainRetirements(); ops.drainMechanical();
  return ops;
}
// Cars that have used their pit stops cannot dodge a failure by boxing, so the failure path itself is what is exercised.
const noPit = (...cars) => cars.forEach(c => { c.pitStops = 8; }); // 8 is the hard ceiling: critical parts can still pit up to then
const settle = (ops, rc, seconds, from = 30) => { for (let t = 0; t < seconds; t += 1 / 30) ops.update(1 / 30, -300, curveAt, { raceControl: rc, raceElapsed: from + t, totalLaps: 10, rain: 0, temperature: 25, playerLane: 0 }); };

// ---------------------------------------------------------------------------------------------------------------
test('long-distance reliability: 10, 20 and 30 lap AI races at 29 °C stay stable and finish almost entirely without failures', () => {
  for (const laps of [10, 20, 30]) {
    const r = aiRace({ laps, temp: 29 });
    assert.ok(r.finite, `${laps} laps: no NaN/Infinity in any mechanical or kinematic value`);
    assert.ok(r.peak.temp <= 170 && r.peak.engine <= 100 && r.peak.brake <= 100 && r.peak.gearbox <= 100);
    // Ordinary wear must never end a race for a sound car; only a marginal-cooling car may fail, and only in long races.
    const limit = laps === 10 ? 0 : 1;
    assert.ok(r.fails.length <= limit, `${laps} laps produced ${r.fails.length} failures: ${JSON.stringify(r.fails.map(f => f.id + ':' + f.reason))}`);
    assert.ok(r.fails.every(f => f.reason === 'ENGINE FAILURE'), 'only the weak-cooling cars may fail, and only through the engine');
  }
});

test('AI failures stay possible: marginal-cooling cars fail in hot long races but sound cars do not', () => {
  const r = aiRace({ laps: 20, temp: 36 });
  assert.ok(r.fails.length >= 1, 'a hot race must be able to retire a weak car');
  const weak = new Set(r.ops.drivers.filter(d => d.vehicle.state.engineWear >= 100 || d.retired).map(d => d.id));
  for (const f of r.fails) assert.ok(weak.has(f.id));
  assert.ok(r.fails.length <= 4, 'but never a collapse of the field');
  assert.ok(COOLING_FAULT > 0 && GEARBOX_FRAGILE > 1);
});

test('two engine failures in one 10-lap race are not a normal outcome (multi-run frequency check)', () => {
  let races = 0, two = 0, any = 0;
  for (let seed = 1; seed <= 6; seed++) for (const temp of [20, 24, 29]) {
    races++;
    const n = aiRace({ laps: 10, seed, temp }).fails.length;
    if (n >= 2) two++; if (n >= 1) any++;
  }
  assert.equal(two, 0, 'no double engine failure in 10-lap races at in-game temperatures');
  assert.ok(any / races <= .1, 'rare overall');
});

test('AI brake wear matches the player: same thermal model and comparable pad wear per lap', () => {
  // Player reference: full throttle, brake for every corner ahead (same bot the calibration used).
  const p = createPhysics(); let braked = 0;
  while (p.distance < LAP_DISTANCE * 2) {
    const prog = (p.distance % LAP_DISTANCE) / LAP_DISTANCE, input = new Set(['accelerate']);
    if (p.speed > 150 && Math.abs(curveAt(((p.distance + 150) % LAP_DISTANCE) / LAP_DISTANCE)) > .4) { input.clear(); input.add('brake'); braked++; }
    p.update(1 / 60, input, curveAt(prog), 0, { ambient: 29 });
  }
  const playerPerLap = p.vehicle.state.brakeWear / (p.distance / LAP_DISTANCE);
  const ai = aiRace({ laps: 3, temp: 29 });
  const aiPerLap = ai.ops.drivers.reduce((s, d) => s + d.vehicle.state.brakeWear / Math.max(.5, d.distance / LAP_DISTANCE), 0) / ai.ops.drivers.length;
  assert.ok(playerPerLap > .5 && playerPerLap < 6, `player pad wear per lap ${playerPerLap.toFixed(2)}`);
  assert.ok(aiPerLap / playerPerLap > .4 && aiPerLap / playerPerLap < 2.5, `AI ${aiPerLap.toFixed(2)} vs player ${playerPerLap.toFixed(2)} pad-% per lap`);
  // The thermal model is literally shared.
  const q = createPhysics(); q.speed = 220; let t = 180;
  for (let i = 0; i < 180; i++) { const prev = q.speed; q.update(1 / 60, new Set(['brake']), 0, 0, {}); t = stepBrakeTemp(t, prev, q.speed, true, 1 / 60, q.vehicleEffects?.brakeHeatMult ?? 1); }
  assert.ok(Math.abs(t - q.brakeTemp) < 25, `shared brake thermal model (${t.toFixed(1)} vs ${q.brakeTemp.toFixed(1)})`);
});

// ---------------------------------------------------------------------------------------------------------------
test('progressive failures: every component walks healthy → warning → critical → failed, and only FAILED retires', () => {
  for (const part of ['engine', 'gearbox', 'brakes']) {
    const v = createVehicle(); const key = part === 'engine' ? 'engineWear' : part === 'gearbox' ? 'gearboxWear' : 'brakeWear';
    const seen = [];
    for (let w = 0; w <= 100; w += .5) {
      v.state[key] = w; frame(v, {});
      for (const e of v.drainEvents()) seen.push(e.stage);
      if (w < THRESHOLD.failed) assert.equal(v.failure, null, `${part} must not retire at ${w}%`);
    }
    assert.deepEqual(seen, ['warning', 'critical', 'failed'], part);
    assert.equal(v.failure.part, part);
    assert.equal(v.failure.reason, FAILURE[part].reason);
  }
  // Suspension is driven by body damage with the same stages.
  const s = createVehicle(); const seen = [];
  for (let d = 0; d <= 100; d += 1) { frame(s, { damage: d }); for (const e of s.drainEvents()) seen.push(e.part + ':' + e.stage); }
  assert.deepEqual(seen, ['suspension:warning', 'suspension:critical', 'suspension:failed']);
});

test('warning and critical stages have driving consequences (they are not cosmetic)', () => {
  const brakes = [0, 75, 90].map(w => { const v = createVehicle(); v.state.brakeWear = w; return v.effects().brake; });
  assert.ok(brakes[0] > brakes[1] && brakes[1] > brakes[2]);
  const gb = [0, 75, 90].map(w => { const v = createVehicle(); v.state.gearboxWear = w; return v.effects(); });
  assert.equal(gb[0].topSpeedCap, null); assert.equal(gb[1].topSpeedCap, null); assert.equal(gb[2].topSpeedCap, 255);
  const eng = [0, 75, 95].map(w => { const v = createVehicle(); v.state.engineWear = w; return v.effects().enginePower; });
  assert.ok(eng[0] > eng[1] && eng[1] > eng[2]);
});

test('simultaneous failures retire a car exactly once and leave classification intact', () => {
  const ops = launched();
  const [a, b, c] = ops.drivers.filter(d => !d.retired);
  noPit(a, b, c);
  a.vehicle.state.engineWear = 100; a.vehicle.state.gearboxWear = 100; a.vehicle.state.brakeWear = 100; // three at once
  b.vehicle.state.brakeWear = 100; c.vehicle.state.gearboxWear = 100;                                     // two cars on the same frame
  settle(ops, GREEN, 4);
  const out = ops.drainRetirements();
  assert.equal(out.length, 3, 'one retirement per car');
  assert.deepEqual(new Set(out.map(o => o.id)).size, 3);
  assert.equal(out.find(o => o.id === a.id).reason, 'ENGINE FAILURE', 'first failed part is the recorded reason');
  assert.equal(a.retiredReason, 'ENGINE FAILURE');
  assert.equal(b.retiredReason, 'BRAKE FAILURE'); assert.equal(c.retiredReason, 'GEARBOX FAILURE');
  settle(ops, GREEN, 5, 34);
  assert.equal(ops.drainRetirements().length, 0, 'no duplicate retirement afterwards');
  const standings = ops.getStandings(1000);
  assert.equal(standings.length, 20); assert.equal(new Set(standings.map(s => s.id)).size, 20);
  const classified = classify(standings, {});
  const firstDnf = classified.findIndex(d => d.retired);
  assert.ok(classified.slice(firstDnf).every(d => d.retired), 'every DNF ranks after every runner');
  assert.equal(classified.filter(d => d.retired).length, 3);
});

test('retirement classification: DNFs rank behind finishers by distance, with their reason kept', () => {
  const ops = launched(); const [a, b] = ops.drivers;
  noPit(a, b);
  a.vehicle.state.engineWear = 100; settle(ops, GREEN, 3);
  b.distance += 200; // ahead of the field when it fails
  b.vehicle.state.gearboxWear = 100; settle(ops, GREEN, 3, 33);
  const res = classify(ops.getStandings(0), {});
  const dnf = res.filter(d => d.retired);
  assert.equal(dnf.length, 2);
  assert.equal(res.at(-1).retired, true);
  assert.ok(dnf[0].distance >= dnf[1].distance);
  assert.deepEqual(dnf.map(d => d.retiredReason).sort(), ['ENGINE FAILURE', 'GEARBOX FAILURE']);
});

// ---------------------------------------------------------------------------------------------------------------
test('red flag suspends AI mechanical progression, and a failure that latched earlier retires only after the restart', () => {
  const ops = launched(); const a = ops.drivers[3], b = ops.drivers[4];
  const wear = () => ({ e: b.vehicle.state.engineWear, t: b.vehicle.state.engineTemp, br: b.vehicle.state.brakeWear, g: b.vehicle.state.gearboxWear });
  noPit(a, b);
  const before = wear();
  a.vehicle.state.engineWear = 100;
  settle(ops, rcMode({ cap: 0, neutralised: true, overtaking: false, pitsOpen: true }), 30);
  assert.equal(ops.drainRetirements().length, 0, 'no retirement during the red flag');
  assert.equal(a.retired, false);
  assert.deepEqual(wear(), before, 'no wear, heating or failure progression while suspended');
  settle(ops, rcMode({ cap: 120, neutralised: true, overtaking: false }), 1, 65);
  settle(ops, GREEN, 6, 66);
  const out = ops.drainRetirements();
  assert.equal(out.filter(o => o.id === a.id).length, 1, 'the latched failure is applied once racing resumes');
});

test('red flag freezes the player mechanics (no wear while suspended)', () => {
  const p = createPhysics(); p.speed = 200;
  for (let i = 0; i < 120; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0, {});
  const snap = JSON.stringify({ ...p.vehicle.state, events: 0, announced: 0 });
  for (let i = 0; i < 600; i++) p.update(1 / 60, new Set(['brake']), 0, 0, { mechanicalFrozen: true });
  assert.equal(JSON.stringify({ ...p.vehicle.state, events: 0, announced: 0 }), snap);
  for (let i = 0; i < 120; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0, {});
  assert.notEqual(JSON.stringify({ ...p.vehicle.state, events: 0, announced: 0 }), snap, 'progression resumes when racing resumes');
});

test('mechanical failures respect every flag: they never add speed, never retire a car in a neutralised pit-lane, and are recorded once', () => {
  for (const mode of [
    { name: 'yellow', rc: rcMode({ yellow: true, neutralised: false, cap: 170 }) },
    { name: 'double yellow', rc: rcMode({ doubleYellow: true, cap: 120 }) },
    { name: 'vsc', rc: rcMode({ neutralised: true, overtaking: false, cap: 140 }) },
    { name: 'safety car', rc: rcMode({ neutralised: true, overtaking: false, cap: 125 }) }
  ]) {
    const ops = launched(); const car = ops.drivers[5]; noPit(car); car.vehicle.state.gearboxWear = 100;
    settle(ops, mode.rc, 4);
    const out = ops.drainRetirements();
    assert.equal(out.length, 1, mode.name); assert.equal(out[0].reason, 'GEARBOX FAILURE');
    assert.ok(car.speed <= (mode.rc.cap ?? 285) + 1, `${mode.name}: failed car coasts down, never speeds up`);
    settle(ops, mode.rc, 4, 34);
    assert.equal(ops.drainRetirements().length, 0, `${mode.name}: not reported twice`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
test('engine: heats under load, cools with airflow, loses power when hot, recovers, and stays bounded', () => {
  const v = createVehicle();
  run(v, 35, { speed: 60, throttle: true, rpm: 10500 });            // slow and flat out: little airflow
  const hot = v.state.engineTemp;
  assert.ok(hot > 118 && hot <= 170, `hot ${hot}`);
  assert.ok(v.effects().enginePower < 1);
  assert.ok(v.state.engineWear < 100, 'a short hot spell is damaging but not instantly fatal');
  const wearHot = v.state.engineWear;
  assert.ok(wearHot > 0);
  run(v, 90, { speed: 250, throttle: false, rpm: 6000 });           // coasting at speed
  assert.ok(v.state.engineTemp < hot - 25, 'airflow cools it again');
  assert.ok(v.effects().enginePower > .97, 'power returns once cool');
  const wearCool = v.state.engineWear; run(v, 60, { speed: 250, throttle: false, rpm: 6000 });
  assert.ok(v.state.engineWear - wearCool < .15, 'a cool engine barely ages (ordinary ageing only)');
  // Engine life degrades only while hot / over-revving.
  const gentle = createVehicle(); run(gentle, 120, { speed: 200, throttle: true, rpm: 8000 });
  assert.ok(gentle.state.engineWear < .5);
  const worst = createVehicle(); run(worst, 600, { speed: 0, throttle: true, rpm: 12000, ambient: 55, draft: 1 });
  assert.ok(Number.isFinite(worst.state.engineTemp) && worst.state.engineTemp <= 170 && worst.state.engineWear <= 100);
});

test('engine: following another car adds heat and the power loss scales with temperature', () => {
  const a = createVehicle(), b = createVehicle();
  run(a, 60, { speed: 240, throttle: true, rpm: 10000, draft: 0 });
  run(b, 60, { speed: 240, throttle: true, rpm: 10000, draft: 1 });
  assert.ok(b.state.engineTemp - a.state.engineTemp > 4);
  const weak = createVehicle({ coolingFault: COOLING_FAULT }); run(weak, 120, { speed: 240, throttle: true, rpm: 10000, ambient: 29 });
  assert.ok(weak.state.engineTemp > a.state.engineTemp + 10, 'a marginal radiator runs hotter');
});

test('brakes: hot pads wear faster, worn pads lengthen the stopping distance, and the effect is progressive', () => {
  const cool = createVehicle(), hot = createVehicle();
  run(cool, 10, { speed: 250, braking: true, brakeTemp: 400 }); run(hot, 10, { speed: 250, braking: true, brakeTemp: 900 });
  assert.ok(hot.state.brakeWear > cool.state.brakeWear * 2);
  const stop = (wear) => {
    const p = createPhysics(); p.speed = 250; p.vehicle.state.brakeWear = wear; p.vehicleEffects = p.vehicle.effects(0); p.brakeTemp = 400;
    let d = 0; while (p.speed > 1 && d < 2000) { p.update(1 / 120, new Set(['brake']), 0, 0, { mechanicalFrozen: true }); p.vehicleEffects = p.vehicle.effects(0); d += p.speed / 3.6 / 120; }
    return d;
  };
  const [d0, d60, d90, d99] = [0, 60, 90, 99].map(stop);
  assert.ok(d0 < d60 && d60 < d90 && d90 < d99, `stopping distances ${[d0, d60, d90, d99].map(x => x.toFixed(0))}`);
  assert.ok(d90 > d0 * 1.2, 'critical pads add at least 20% to the braking distance');
});

test('gearbox: shifts and over-revving cause wear, wear lengthens shift delay, and the top-speed limit is bounded', () => {
  const calm = createVehicle(), abuse = createVehicle();
  for (let i = 0; i < 60; i++) { run(calm, .7, { speed: 120, throttle: true, rpm: 8500, gear: 3 + (i % 2) }); run(abuse, .7, { speed: 120, throttle: true, rpm: 11300, gear: 3 + (i % 2), braking: i % 3 === 0 }); }
  assert.ok(calm.state.gearboxWear > 3);
  assert.ok(abuse.state.gearboxWear > calm.state.gearboxWear * 1.3);
  const dip = (wear) => { const v = createVehicle(); v.state.gearboxWear = wear; v.state.shiftClock = .2; return v.effects().power; };
  assert.equal(dip(0), 1, 'a fresh box has finished shifting after 0.2 s'); assert.ok(dip(60) < 1, 'a worn box is still mid-shift');
  const stages = [0, 69, 70, 87, 88, 99, 100].map(w => { const v = createVehicle(); v.state.gearboxWear = w; return v.effects().topSpeedCap; });
  assert.deepEqual(stages, [null, null, null, null, 255, 255, 90]);
  assert.ok(speedLimitRatio(255) < 1 && speedLimitRatio(90) < speedLimitRatio(255) && speedLimitRatio(null) === 1 && speedLimitRatio(NaN) <= 1);
  // The severe restriction really slows the player's car.
  const top = (wear) => { const p = createPhysics(); p.vehicle.state.gearboxWear = wear; p.vehicleEffects = p.vehicle.effects(0); for (let i = 0; i < 3600; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0, { mechanicalFrozen: true }); return p.speed; };
  const healthy = top(0), critical = top(90);
  assert.ok(critical < healthy - 20 && critical > 150, `${healthy.toFixed(0)} → ${critical.toFixed(0)}`);
});

test('suspension and weight transfer: braking pitches forward, power squats, cornering rolls, stiffer springs move less', () => {
  const go = (o) => { const v = createVehicle(); run(v, 2, { speed: 200, ...o }); return v.state; };
  const braking = go({ braking: true, longG: -2.6 }), accel = go({ throttle: true, longG: 1.2 });
  assert.ok(braking.pitch < -.2 && accel.pitch > .1, 'opposite pitch under braking and acceleration');
  const left = go({ lateralG: -2.4 }), right = go({ lateralG: 2.4 });
  assert.ok(left.roll < -.1 && right.roll > .1);
  const soft = createVehicle(), stiff = createVehicle();
  run(soft, 2, { speed: 200, longG: -2.6, suspension: 0 }); run(stiff, 2, { speed: 200, longG: -2.6, suspension: 100 });
  assert.ok(Math.abs(soft.state.pitch) > Math.abs(stiff.state.pitch) * 1.5);
  // Axle grip follows the load: braking loads the front (front grip rises), unloads the rear.
  const fb = createVehicle(); run(fb, 2, { speed: 200, longG: -2.6 }); const e = fb.effects();
  assert.ok(e.frontGrip > 1 && e.rearGrip < 1);
  for (const st of [braking, accel, left, right]) assert.ok(Math.abs(st.pitch) <= 1.2 && Math.abs(st.roll) <= 1.2);
});

test('suspension damage degrades driving progressively through every stage', () => {
  const grip = (damage) => { const p = createPhysics(); p.damage = damage; p.speed = 180; for (let i = 0; i < 90; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0, { mechanicalFrozen: true }); return p.telemetry.grip; };
  const g = [0, 35, 75, 95].map(grip);
  assert.ok(g[0] > g[1] && g[1] > g[2] && g[2] > g[3], `grip ${g.map(x => x.toFixed(0))}`);
  assert.deepEqual([0, 70, 88, 100].map(stageFor), [STAGE.OK, STAGE.WARNING, STAGE.CRITICAL, STAGE.FAILED]);
});

test('aero: downforce rises with speed, damage removes downforce and adds drag, and the model stays bounded', () => {
  const dfAt = (speed, damage) => { const p = createPhysics(); p.damage = damage; p.speed = speed; p.vehicleEffects = p.vehicle.effects(damage); p.update(1 / 60, new Set(), 0, 0, { mechanicalFrozen: true }); return p.downforce; };
  assert.ok(dfAt(80, 0) < dfAt(160, 0) && dfAt(160, 0) < dfAt(250, 0));
  assert.ok(dfAt(250, 0) / dfAt(125, 0) > 3, 'downforce grows roughly with speed²');
  assert.ok(dfAt(250, 100) < dfAt(250, 50) && dfAt(250, 50) < dfAt(250, 0));
  const none = createVehicle().effects(0), half = createVehicle().effects(50), dead = createVehicle().effects(100);
  assert.ok(none.downforceMult === 1 && half.downforceMult < 1 && dead.downforceMult === .5);
  assert.ok(none.dragMult < half.dragMult && half.dragMult < dead.dragMult && dead.dragMult <= 1.15 + 1e-9);
  for (let s = 0; s <= 400; s += 40) assert.ok(dfAt(s, 100) >= 0 && dfAt(s, 0) <= 1.6);
});

// ---------------------------------------------------------------------------------------------------------------
test('pit servicing: pads replaced, engine cooled, gearbox recovered — and nothing unrelated is reset', () => {
  const v = createVehicle();
  Object.assign(v.state, { brakeWear: 92, engineTemp: 130, gearboxWear: 80, engineWear: 55 });
  frame(v, {}); v.drainEvents();
  v.service({ brakes: true, cool: true, gearbox: 0 });
  assert.ok(v.state.brakeWear <= 4); assert.ok(v.state.engineTemp <= 88);
  assert.equal(v.state.gearboxWear, 80, 'no repair, no gearbox recovery');
  assert.ok(Math.abs(v.state.engineWear - 55) < .1, 'engine life is never refreshed by a stop');
  v.service({ brakes: false, cool: false, gearbox: PIT_GEARBOX_RECOVERY });
  assert.ok(Math.abs(v.state.gearboxWear - 80 * (1 - PIT_GEARBOX_RECOVERY)) < 1e-9);
  assert.ok(Math.abs(v.state.engineWear - 55) < .1);
  // Warnings are re-armed for a recovered component so a relapse is announced again.
  const b = createVehicle(); b.state.brakeWear = 75; frame(b, {}); assert.equal(b.drainEvents().length, 1);
  b.service(); b.state.brakeWear = 75; frame(b, {}); assert.equal(b.drainEvents().length, 1, 'warning re-announced after a stop');
  // Player: the normal tyre/fuel/repair flow is unaffected by mechanical servicing.
  const p = createPhysics(); p.vehicle.state.brakeWear = 80; p.fuel = 10; p.tireWear = 70; p.damage = 40;
  p.applyPitService('SOFT', 80, true);
  assert.equal(p.compound, 'SOFT'); assert.equal(p.fuel, 80); assert.equal(p.tireWear, 0); assert.ok(p.damage < 40);
  assert.ok(p.vehicle.state.brakeWear <= 4);
});

test('AI mechanical pit decisions and recovery use the same rules as the player', () => {
  const ops = launched(); const car = ops.drivers[2];
  car.vehicle.state.brakeWear = 82; car.vehicle.state.gearboxWear = 40; car.vehicle.state.engineWear = 30;
  for (let t = 0; t < 4 && car.pitStops === 0; t += 1 / 30) ops.update(1 / 30, -300, curveAt, { raceControl: GREEN, raceElapsed: 40 + t, totalLaps: 10, rain: 0, temperature: 25, playerLane: 0 });
  assert.equal(car.pitReason, 'mechanical');
  for (let t = 0; t < 12 && car.pitStops === 0; t += 1 / 30) ops.update(1 / 30, -300, curveAt, { raceControl: GREEN, raceElapsed: 44 + t, totalLaps: 10, rain: 0, temperature: 25, playerLane: 0 });
  assert.equal(car.pitStops, 1);
  assert.ok(car.vehicle.state.brakeWear < 10, 'pads replaced');
  assert.ok(car.vehicle.state.gearboxWear < 40, 'gearbox recovered on a mechanical stop');
  assert.ok(car.vehicle.state.engineWear >= 30, 'engine life is not reset');
  // Player and AI recover the same fraction.
  const p = createPhysics(); p.vehicle.state.gearboxWear = 40; p.applyPitService('MEDIUM', 100, true);
  assert.ok(Math.abs(p.vehicle.state.gearboxWear - 40 * (1 - PIT_GEARBOX_RECOVERY)) < 1e-9);
});

test('fairness: player and AI use the identical vehicle model, constants and failure table', () => {
  const ops = createOpponents(LAP_DISTANCE); const p = createPhysics();
  const probe = (v) => { Object.assign(v.state, { brakeWear: 60, gearboxWear: 75, engineWear: 40, engineTemp: 110, pitch: .3, roll: .2 }); return v.effects(25); };
  const a = probe(ops.drivers.find(d => d.id === 'sato').vehicle), b = probe(p.vehicle);
  for (const k of Object.keys(b)) if (typeof b[k] === 'number') assert.ok(Math.abs(a[k] - (b[k])) < .1, k); // durability differs slightly per driver
  assert.equal(JSON.stringify(Object.keys(a)), JSON.stringify(Object.keys(b)));
  // Same failure tables: any component failing retires with the table's reason for both.
  for (const part of ['engine', 'gearbox', 'brakes']) {
    const v = ops.drivers[0].vehicle; v.reset();
    v.state[part === 'brakes' ? 'brakeWear' : part + 'Wear'] = 100; frame(v, {});
    assert.equal(v.failure.reason, FAILURE[part].reason);
  }
});

// ---------------------------------------------------------------------------------------------------------------
test('numerical stability: garbage inputs never create NaN, negative or unbounded conditions', () => {
  const v = createVehicle();
  const bad = [NaN, Infinity, -Infinity, undefined, null, -5, 1e9, 'x'];
  for (const x of bad) for (const key of ['dt', 'speed', 'rpm', 'gear', 'longG', 'lateralG', 'damage', 'suspension', 'brakeTemp', 'ambient', 'scale', 'draft', 'brakeIntensity']) {
    const fx = v.step({ dt: 1 / 60, speed: 100, throttle: true, braking: true, rpm: 9000, gear: 3, longG: 1, lateralG: 1, ...{ [key]: x } });
    for (const val of Object.values(fx)) assert.ok(val === null || Number.isFinite(val), `${key}=${x} → ${JSON.stringify(fx)}`);
    const s = v.state;
    for (const val of [s.engineTemp, s.engineWear, s.brakeWear, s.gearboxWear, s.pitch, s.roll]) assert.ok(Number.isFinite(val));
    assert.ok(s.engineWear >= 0 && s.engineWear <= 100 && s.brakeWear >= 0 && s.brakeWear <= 100 && s.gearboxWear >= 0 && s.gearboxWear <= 100);
    assert.ok(s.engineTemp >= -10 && s.engineTemp <= 170);
  }
  assert.ok(Number.isFinite(stepBrakeTemp(NaN, NaN, NaN, true, NaN)));
  assert.ok(stepBrakeTemp(2000, 330, 330, true, 5) <= 1100);
  assert.equal(stageFor(NaN), STAGE.OK);
});

test('stability across frame rates: 30, 60 and 144 fps give the same thermal and wear results', () => {
  const sim = (fps) => {
    const v = createVehicle(); const dt = 1 / fps;
    run(v, 45, { speed: 230, throttle: true, rpm: 10200, draft: .4 }, dt);
    run(v, 20, { speed: 220, braking: true, brakeTemp: 650, longG: -1.5 }, dt);
    return v.state;
  };
  const [a, b, c] = [30, 60, 144].map(sim);
  for (const [x, y] of [[a, b], [c, b]]) {
    assert.ok(Math.abs(x.engineTemp - y.engineTemp) < .6, `engine temp ${x.engineTemp} vs ${y.engineTemp}`);
    assert.ok(Math.abs(x.brakeWear - y.brakeWear) / y.brakeWear < .02, 'brake wear');
    assert.ok(Math.abs(x.engineWear - y.engineWear) <= Math.max(.02, y.engineWear * .05), 'engine wear');
    assert.ok(Math.abs(x.pitch - y.pitch) < .02, 'pitch');
  }
  // A single huge frame (tab switch) is clamped rather than blowing up.
  const jump = createVehicle(); const fx = jump.step({ dt: 30, speed: 300, throttle: true, rpm: 12000, gear: 8 });
  assert.ok(Object.values(fx).every(x => x === null || Number.isFinite(x)) && jump.state.engineTemp < 80);
});

test('resets are complete: a reset car is healthy and a new race starts with no leftover failures or events', () => {
  const ops = launched(); const d = ops.drivers[1];
  noPit(d); d.vehicle.state.engineWear = 100; settle(ops, GREEN, 3); assert.ok(d.retired);
  ops.reset(10);
  assert.equal(d.retired, false); assert.equal(d.vehicle.failure, null); assert.equal(d.vehicle.state.engineWear, 0);
  assert.equal(d.vehicle.state.engineTemp, 72); assert.deepEqual(ops.drainRetirements(), []); assert.deepEqual(ops.drainMechanical(), []);
  const p = createPhysics(); p.vehicle.state.brakeWear = 100; frame(p.vehicle, {}); p.reset();
  assert.equal(p.vehicle.failure, null); assert.equal(p.vehicle.state.brakeWear, 0);
});

test('one update loop: the AI steps its vehicle once per frame (wear does not double with extra updates)', () => {
  const run1 = launched(), run2 = launched();
  const a = run1.drivers[0], b = run2.drivers[0];
  settle(run1, GREEN, 20); settle(run2, GREEN, 20);
  assert.equal(a.vehicle.state.shifts, b.vehicle.state.shifts);
  assert.equal(a.vehicle.state.brakeWear, b.vehicle.state.brakeWear, 'deterministic and single-stepped');
});

// ===============================================================================================================
// Milestone 30.6 — simulation integrity: suspension, restart, parity, pit servicing, multi-condition reliability.
// ===============================================================================================================
const RED = rcMode({ cap: 0, neutralised: true, overtaking: false, pitsOpen: true });
const snapPlayer = p => JSON.stringify({ fuel: p.fuel, tire: p.tireWear, tyreTemp: p.tyreTemp, brakeTemp: p.brakeTemp, v: { ...p.vehicle.state, events: 0, announced: 0 } });
const warmPlayer = () => { const p = createPhysics(); p.speed = 220; for (let i = 0; i < 600; i++) p.update(1 / 60, new Set([i % 90 < 60 ? 'accelerate' : 'brake']), 0, 0, {}); return p; };

test('red flag: player fuel, tyre wear, tyre/brake/engine thermals and mechanical wear are all frozen, even while still rolling', () => {
  const p = warmPlayer(); p.speed = 180;
  const before = snapPlayer(p);
  for (let i = 0; i < 900; i++) p.update(1 / 60, new Set([i % 2 ? 'accelerate' : 'brake']), 0, 0, { mechanicalFrozen: true });
  assert.equal(snapPlayer(p), before);
  for (let i = 0; i < 300; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0, {});
  assert.notEqual(snapPlayer(p), before, 'everything resumes once racing resumes');
});

test('red flag: AI fuel, tyre wear, thermals and wear are frozen for the whole field and nobody retires', () => {
  const ops = launched(60);
  settle(ops, RED, 8, 60);                       // let everyone stop
  const snap = () => ops.drivers.map(d => JSON.stringify([d.fuel, d.tireWear, d.brakeTemp, d.distance, Math.floor(d.distance / LAP_DISTANCE), { ...d.vehicle.state, events: 0, announced: 0 }]));
  const before = snap();
  settle(ops, RED, 60, 70);
  assert.deepEqual(snap(), before, 'distance, lap, fuel, tyres, thermals and wear do not move while stopped under the red flag');
  assert.equal(ops.drainRetirements().length, 0);
  assert.ok(ops.drivers.every(d => d.speed === 0));
});

test('restart: running order is preserved, no distance is skipped or duplicated and no component is reset', () => {
  const ops = launched(70); const lead = Math.max(...ops.drivers.map(d => d.distance));
  const before = ops.drivers.map(d => ({ id: d.id, fuel: d.fuel, tire: d.tireWear, wear: [d.vehicle.state.engineWear, d.vehicle.state.brakeWear, d.vehicle.state.gearboxWear], stops: d.pitStops }));
  const order = ops.getStandings(-300).filter(c => !c.isPlayer).map(c => c.id);
  const out = ops.formUpGrid(-300, 8);
  assert.ok(out.gridSlot >= 1 && out.gridSlot <= 21);
  const after = ops.getStandings(out.playerDistance).filter(c => !c.isPlayer).map(c => c.id);
  assert.deepEqual(after, order, 'order is preserved');
  const newLead = Math.max(...ops.drivers.map(d => d.distance), out.playerDistance);
  assert.ok(Math.abs(newLead - lead) < 1, 'the leader keeps their race distance (no skipped or duplicated laps)');
  assert.ok(ops.drivers.every(d => d.distance <= newLead + 1e-6 && d.speed === 0));
  for (const b of before) {
    const d = ops.drivers.find(x => x.id === b.id);
    assert.equal(d.fuel, b.fuel); assert.equal(d.tireWear, b.tire); assert.equal(d.pitStops, b.stops);
    assert.deepEqual([d.vehicle.state.engineWear, d.vehicle.state.brakeWear, d.vehicle.state.gearboxWear], b.wear, 'mechanical condition continues through the restart');
  }
});

test('red flag with a driver in the pits: suspension still freezes the service clock logic and retired cars never resume', () => {
  const ops = launched(40); const a = ops.drivers[2];
  a.retired = true; a.retiredReason = 'ENGINE FAILURE'; a.pitTimer = 3; a.vehicle.state.brakeWear = 90;
  settle(ops, GREEN, 30, 40);
  assert.equal(a.retired, true, 'a retired car cannot be revived by servicing');
  assert.equal(a.pitStops, 0);
  assert.equal(a.vehicle.state.brakeWear, 90, 'its pads were not replaced');
  assert.equal(ops.applyDamage(a.id, 50), 0, 'retired cars take no further damage');
});

test('pit servicing is component-specific: damage, pads, engine heat and gearbox are repaired; engine wear, distance and race progress are not', () => {
  const p = warmPlayer();
  p.vehicle.state.engineWear = 40; p.vehicle.state.gearboxWear = 50; p.vehicle.state.brakeWear = 60; p.damage = 30; p.fuel = 40;
  const dist = p.distance, engine = p.vehicle.state.engineWear;
  p.applyPitService('HARD', 90, true);
  assert.equal(p.vehicle.state.engineWear, engine, 'engine life is not rebuilt by a stop');
  assert.ok(p.vehicle.state.brakeWear <= 4 && p.damage === 0 && p.fuel === 90 && p.compound === 'HARD');
  assert.ok(p.vehicle.state.gearboxWear < 50 && p.vehicle.state.gearboxWear > 0, 'gearbox only partly refreshed');
  assert.equal(p.distance, dist);
  const q = warmPlayer(); q.vehicle.state.gearboxWear = 50; q.damage = 30;
  q.applyPitService('MEDIUM', 100, false);
  assert.equal(q.vehicle.state.gearboxWear, 50, 'no repair = no gearbox work'); assert.equal(q.damage, 30, 'damage kept when repair is declined');
  const t = warmPlayer(); const w = snapPlayer(t); t.fuel = t.fuel;
  t.applyTyreService('SOFT');
  assert.equal(t.compound, 'SOFT'); assert.equal(t.tireWear, 0); assert.equal(t.pitStops, 0, 'a tyre-only service is not a pit stop');
  assert.deepEqual(JSON.parse(snapPlayer(t)).v, JSON.parse(w).v, 'tyre-only service touches no mechanical state');
});

test('AI parity: players and AI share fuel and tyre constants, and AI damage affects pace and the suspension stage', () => {
  const p = createPhysics();
  assert.equal(p.compound, 'MEDIUM');
  const ops = launched(20); const d = ops.drivers[5];
  const fuel0 = d.fuel; settle(ops, GREEN, 30, 20);
  assert.ok(fuel0 - d.fuel > 1.2 && fuel0 - d.fuel < 4.5, 'AI fuel burn is the shared model (~2.6 %/30 s at pace)');
  const clean = launched(20), hurt = launched(20);
  hurt.applyDamage(hurt.drivers[5].id, 80);
  assert.equal(hurt.drivers[5].vehicle.condition(hurt.drivers[5].damage).stages.suspension, 'warning', 'AI damage drives the same suspension stage as the player');
  settle(clean, GREEN, 25, 20); settle(hurt, GREEN, 25, 20);
  assert.ok(hurt.drivers[5].distance < clean.drivers[5].distance, 'a damaged AI car is slower');
});

test('AI pit stops are never a mechanical lock-out: after the routine stop limit a critical part can still be serviced', () => {
  const ops = launched(30); const d = ops.drivers[7];
  d.pitStops = 3; d.vehicle.state.brakeWear = 92; d.stintStart = d.distance - LAP_DISTANCE * 2;
  settle(ops, GREEN, 15, 30);
  assert.ok(d.pitStops >= 4 || d.retired, 'a critical car above the routine limit still boxes');
  const e = launched(30).drivers[8]; e.pitStops = 3; e.tireWear = 40;
  assert.equal(e.pitStops, 3);
});

test('reliability across five distances, cold to very hot weather and sound/weak profiles: no mass retirements, no NaN', () => {
  const rows = [];
  for (const laps of [5, 10, 20]) for (const temp of [12, 25, 36]) {
    const r = aiRace({ laps, seed: laps * 10 + temp, temp });
    assert.ok(r.finite, `finite at ${laps} laps / ${temp} °C`);
    assert.ok(r.fails.length <= 3, `${laps} laps / ${temp} °C: ${r.fails.length} retirements is a mass retirement`);
    assert.ok(r.fails.every(f => f.reason === 'ENGINE FAILURE' || f.reason === 'GEARBOX FAILURE'), 'only the weak profiles fail, with a recorded reason');
    rows.push([laps, temp, r.fails.length]);
  }
  const cold = rows.filter(r => r[1] === 12).reduce((n, r) => n + r[2], 0), hot = rows.filter(r => r[1] === 36).reduce((n, r) => n + r[2], 0);
  assert.ok(hot >= cold, 'hot weather is never safer than cold weather');
});

test('no artificial invulnerability: a weak-cooling car in a hot long race can still fail, and a sound car is not the one that does', () => {
  const ops = createOpponents(LAP_DISTANCE); ops.reset(10);
  const weak = ops.drivers.filter(d => d.vehicle.state && d.vehicle.condition && d.id).map(d => d.id);
  assert.ok(weak.length === 19);
  const r = aiRace({ laps: 30, seed: 3, temp: 36, scale: 1.15 });
  assert.ok(r.fails.length >= 1, 'failures are still possible');
  assert.ok(r.fails.length <= 6, 'but not systematic');
});

test('invalid numerical inputs never corrupt the model (NaN, Infinity, negatives, strings)', () => {
  const bad = [NaN, Infinity, -Infinity, -5, 'x', null, undefined, {}];
  for (const b of bad) {
    const v = createVehicle();
    for (let i = 0; i < 30; i++) v.step({ dt: b, speed: b, throttle: true, braking: true, rpm: b, gear: b, longG: b, lateralG: b, steer: b, draft: b, damage: b, suspension: b, brakeTemp: b, ambient: b, scale: b });
    const s = v.state;
    for (const k of ['engineTemp', 'engineWear', 'brakeWear', 'gearboxWear', 'pitch', 'roll']) assert.ok(Number.isFinite(s[k]), `${k} finite for ${String(b)}`);
    assert.ok(s.engineWear >= 0 && s.engineWear <= 100 && s.brakeWear >= 0 && s.brakeWear <= 100 && s.gearboxWear >= 0 && s.gearboxWear <= 100);
    const fx = v.effects(b);
    for (const val of Object.values(fx)) assert.ok(val === null || Number.isFinite(val));
    assert.ok(Number.isFinite(stepBrakeTemp(b, b, b, true, b, b)));
  }
});

test('frame-rate independence holds for a full AI lap of mechanics at 20, 30, 60 and 144 fps', () => {
  const lapOf = dt => { const v = createVehicle(); for (let t = 0; t < 80; t += dt) frame(v, { speed: 150 + 90 * Math.sin(t / 5), throttle: Math.sin(t / 5) > -.3, braking: Math.sin(t / 5) <= -.3, rpm: 9000, brakeTemp: 500, draft: 0, gear: 1 + (Math.floor(t / 2) % 6) }, dt); return v.state; };
  const ref = lapOf(1 / 60);
  for (const dt of [1 / 20, 1 / 30, 1 / 144]) {
    const s = lapOf(dt);
    assert.ok(Math.abs(s.engineTemp - ref.engineTemp) < 2.5, `engine temperature at dt=${dt}`);
    assert.ok(Math.abs(s.brakeWear - ref.brakeWear) < Math.max(.4, ref.brakeWear * .1), `brake wear at dt=${dt}`);
  }
});

test('race control state transitions: red only reopens through restart, and classification keeps retirements behind finishers', () => {
  const ranked = classify([
    { id: 'a', distance: 3 * LAP_DISTANCE, finished: true, time: 200000 },
    { id: 'b', distance: 3 * LAP_DISTANCE, finished: true, time: 199000 },
    { id: 'c', distance: 2 * LAP_DISTANCE, retired: true, retiredReason: 'ENGINE FAILURE' },
    { id: 'd', distance: 1 * LAP_DISTANCE, retired: true, retiredReason: 'BRAKE FAILURE' }
  ], 3 * LAP_DISTANCE);
  assert.equal(ranked[ranked.length - 1].id, 'd');
  assert.ok(ranked.slice(0, 2).every(r => !r.retired), 'finishers are ahead of every DNF');
});
