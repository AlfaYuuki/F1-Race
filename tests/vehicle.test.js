import test from 'node:test';
import assert from 'node:assert/strict';
import { createVehicle, stageFor, STAGE, gearForSpeed, rpmForSpeed } from '../js/vehicle.js';
import { createPhysics } from '../js/physics.js';
import { createOpponents } from '../js/opponents.js';
import { createRaceEngineer } from '../js/race-engineer.js';
import { evaluatePitStrategy } from '../js/pit-strategy.js';
import { LAP_DISTANCE, curveAt } from '../js/track.js';

const frame = (v, o) => v.step({ dt: 1 / 60, speed: 0, throttle: false, braking: false, rpm: 850, gear: 1, longG: 0, lateralG: 0, ...o });
const run = (v, seconds, o) => { let fx; for (let t = 0; t < seconds; t += 1 / 60) fx = frame(v, o); return fx; };

test('stages are ordered and thresholds are progressive', () => {
  assert.equal(stageFor(10), STAGE.OK);
  assert.equal(stageFor(70), STAGE.WARNING);
  assert.equal(stageFor(90), STAGE.CRITICAL);
  assert.equal(stageFor(100), STAGE.FAILED);
  assert.equal(gearForSpeed(0), 1);
  assert.ok(rpmForSpeed(300, true) <= 12000);
});

test('engine runs hotter standing still at full throttle than at speed, and overheating costs power and life', () => {
  const cool = createVehicle(), hot = createVehicle();
  run(cool, 60, { speed: 250, throttle: true, rpm: 9500 });
  run(hot, 60, { speed: 20, throttle: true, rpm: 11000 });
  assert.ok(hot.state.engineTemp > cool.state.engineTemp + 15);
  assert.ok(hot.state.engineTemp > 118);
  assert.ok(hot.state.engineWear > cool.state.engineWear);
  assert.ok(hot.effects().enginePower < cool.effects().enginePower);
  // Lifting off cools it again.
  const before = hot.state.engineTemp;
  run(hot, 40, { speed: 200, throttle: false, rpm: 6000 });
  assert.ok(hot.state.engineTemp < before - 10);
});

test('dirty air raises engine temperature', () => {
  const clean = createVehicle(), dirty = createVehicle();
  run(clean, 40, { speed: 250, throttle: true, rpm: 9500, draft: 0 });
  run(dirty, 40, { speed: 250, throttle: true, rpm: 9500, draft: 1 });
  assert.ok(dirty.state.engineTemp > clean.state.engineTemp);
});

test('brake pads wear with braking and weaken braking force; hot brakes wear faster', () => {
  const a = createVehicle(), b = createVehicle();
  run(a, 20, { speed: 250, braking: true, brakeTemp: 400 });
  run(b, 20, { speed: 250, braking: true, brakeTemp: 900 });
  assert.ok(a.state.brakeWear > 3);
  assert.ok(b.state.brakeWear > a.state.brakeWear * 1.8);
  assert.ok(a.effects().brake < 1);
  const worn = createVehicle(); worn.state.brakeWear = 95;
  assert.ok(worn.effects().brake < .65);
});

test('gearbox wears with shifts, slows shifting and eventually limits top speed', () => {
  const v = createVehicle();
  const base = v.effects();
  for (let i = 0; i < 40; i++) run(v, .8, { speed: 100, throttle: true, rpm: 11000, gear: (i % 2) + 3 });
  assert.ok(v.state.gearboxWear > 5);
  v.state.gearboxWear = 90;
  assert.equal(v.effects().topSpeedCap, 255);
  v.state.gearboxWear = 100;
  assert.equal(v.effects().topSpeedCap, 90);
  assert.equal(base.topSpeedCap, null);
});

test('weight transfer: braking loads the front, acceleration loads the rear, stiff suspension moves less', () => {
  const soft = createVehicle(), stiff = createVehicle();
  run(soft, 1, { speed: 200, braking: true, longG: -1.5, suspension: 0 });
  run(stiff, 1, { speed: 200, braking: true, longG: -1.5, suspension: 100 });
  assert.ok(soft.state.pitch < 0 && stiff.state.pitch < 0);
  assert.ok(Math.abs(soft.state.pitch) > Math.abs(stiff.state.pitch));
  assert.ok(soft.effects().frontGrip > 1 && soft.effects().rearGrip < 1);
  const squat = createVehicle(); run(squat, 1, { speed: 80, throttle: true, longG: 1, suspension: 50 });
  assert.ok(squat.effects().rearGrip > 1 && squat.effects().frontGrip < 1);
  const rolling = createVehicle(); run(rolling, 1, { speed: 150, lateralG: 3, suspension: 0 });
  assert.ok(rolling.effects().rollLoss > 0);
});

test('aero damage removes downforce and adds drag', () => {
  const v = createVehicle();
  assert.equal(v.effects(0).downforceMult, 1);
  const hurt = v.effects(80);
  assert.ok(hurt.downforceMult < .65 && hurt.dragMult > 1.1);
});

test('failures are progressive: warning, then critical, then failed, in that order; none in normal driving', () => {
  const v = createVehicle();
  const order = [];
  for (let i = 0; i < 20000 && !v.failure; i++) {
    frame(v, { speed: 40, throttle: true, rpm: 11900, gear: 2 });
    for (const e of v.drainEvents()) if (e.part === 'engine') order.push(e.stage);
  }
  assert.deepEqual(order, ['warning', 'critical', 'failed']);
  assert.equal(v.failure.reason, 'ENGINE FAILURE');
  // A realistic race stint: laps of accelerate / brake / coast never fails.
  const clean = createVehicle();
  for (let lap = 0; lap < 12; lap++) for (let corner = 0; corner < 8; corner++) {
    run(clean, 4.5, { speed: 270, throttle: true, rpm: 9800, gear: 6 });
    run(clean, 1.6, { speed: 150, braking: true, brakeTemp: 520, rpm: 6000, gear: 4, longG: -1.2 });
    run(clean, 2, { speed: 110, throttle: true, rpm: 8000, gear: 3, longG: .6 });
  }
  assert.equal(clean.failure, null);
  assert.ok(clean.state.brakeWear < 88, `brake wear ${clean.state.brakeWear}`);
});

test('brake failure is the final stage of brake wear; service replaces pads', () => {
  const v = createVehicle(); v.state.brakeWear = 99.9;
  run(v, 2, { speed: 250, braking: true, brakeTemp: 800 });
  assert.equal(v.failure?.reason, 'BRAKE FAILURE');
  const ok = createVehicle(); ok.state.brakeWear = 80; ok.state.engineTemp = 130;
  ok.service({ brakes: true, cool: true, gearbox: .25 });
  assert.ok(ok.state.brakeWear <= 4 && ok.state.engineTemp <= 88);
});

test('physics: worn brakes lengthen stopping distance and a hot engine accelerates slower', () => {
  const stop = wear => {
    const p = createPhysics(); p.speed = 280; p.vehicle.state.brakeWear = wear; p.vehicleEffects = null;
    let d = 0; for (let i = 0; i < 1200 && p.speed > 5; i++) { p.update(1 / 60, new Set(['brake']), 0, 0); d += p.speed / 3.6 / 60; }
    return d;
  };
  assert.ok(stop(90) > stop(0) * 1.2);
  const accel = temp => { const p = createPhysics(); p.vehicle.state.engineTemp = temp; for (let i = 0; i < 180; i++) { p.vehicle.state.engineTemp = temp; p.update(1 / 60, new Set(['accelerate']), 0, 0); } return p.speed; };
  assert.ok(accel(150) < accel(90) * .93);
});

test('physics: gearbox failure caps speed, damage weakens downforce, pit service resets pads and cools the engine', () => {
  const p = createPhysics(); p.vehicle.state.gearboxWear = 100; p.vehicleEffects = null;
  for (let i = 0; i < 1200; i++) p.update(1 / 60, new Set(['accelerate']), 0, 0);
  assert.ok(p.speed <= 90.5);
  const a = createPhysics(), b = createPhysics();
  a.speed = b.speed = 300; b.damage = 90; b.vehicleEffects = null;
  a.update(1 / 60, new Set(), 0, 0); b.update(1 / 60, new Set(), 0, 0);
  assert.ok(b.downforce < a.downforce * .7);
  const q = createPhysics(); q.vehicle.state.brakeWear = 80; q.vehicle.state.engineTemp = 130;
  q.applyPitService('MEDIUM', 100, true);
  assert.ok(q.vehicle.state.brakeWear <= 4 && q.vehicle.state.engineTemp <= 88);
});

test('AI obey the same mechanical rules: worn brakes slow cornering; failure retires them with a reason', () => {
  const lapPace = wear => {
    const o = createOpponents(LAP_DISTANCE); o.reset(10);
    const car = o.drivers[0]; car.launchTimer = 0; car.vehicle.state.brakeWear = wear;
    let sum = 0, n = 0;
    for (let t = 0; t < 120; t += .05) { o.update(.05, 0, curveAt, { totalLaps: 10, retirements: false }); car.vehicle.state.brakeWear = wear; if (t > 20) { sum += car.speed; n++; } }
    return sum / n;
  };
  assert.ok(lapPace(95) < lapPace(0) - 1);
  const o = createOpponents(LAP_DISTANCE); o.reset(10);
  const car = o.drivers[2]; car.launchTimer = 0; car.vehicle.state.engineWear = 99.99; 
  const rc = { neutralised: false, pitsOpen: true, cap: null, overtaking: true };
  let got = [];
  for (let t = 0; t < 60 && !got.length; t += .05) { car.vehicle.state.engineTemp = 135; o.update(.05, 0, curveAt, { totalLaps: 10, raceControl: rc, raceElapsed: 100, retirements: true }); got = o.drainRetirements(); }
  assert.equal(got[0]?.reason, 'ENGINE FAILURE');
  assert.equal(car.retired, true);
  assert.ok(o.drainMechanical().some(m => m.part === 'engine'));
});

test('AI pit for mechanical reasons and the stop restores them', () => {
  const o = createOpponents(LAP_DISTANCE); o.reset(10);
  const car = o.drivers[1]; car.launchTimer = 0; car.vehicle.state.brakeWear = 90;
  const rc = { neutralised: false, pitsOpen: true, cap: null, overtaking: true };
  let pitted = false;
  for (let t = 0; t < 40 && !(car.pitStops > 0); t += .05) { o.update(.05, 0, curveAt, { totalLaps: 10, raceControl: rc, raceElapsed: 100, retirements: false }); if (car.pitTimer > 0) { pitted = true; assert.equal(car.pitReason, 'mechanical'); } }
  assert.ok(pitted && car.pitStops === 1);
  assert.ok(car.vehicle.state.brakeWear < 20);
});

test('race engineer and pit strategy react to mechanical condition', () => {
  const plan = evaluatePitStrategy({ lap: 3, totalLaps: 10, fuel: 80, tireWear: 20, damage: 0, vehicle: { brakeWear: 80 } });
  assert.equal(plan.requiredStop, true);
  assert.match(plan.reason, /brake/i);
  const engineer = createRaceEngineer();
  const alert = engineer.update({ state: 'running', now: 1e6, lap: 3, totalLaps: 10, fuel: 80, tireWear: 20, damage: 0, vehicle: { brakeWear: 92, engineWear: 0, engineTemp: 95, gearboxWear: 0 }, telemetry: {}, weather: {}, standings: [], position: 5 });
  assert.equal(alert?.key, 'brakes-critical');
});
