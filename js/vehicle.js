// Advanced vehicle simulation (Milestone 30). One pure model shared by the player's physics and every
// AI car, so both obey the same mechanical rules:
//   * suspension / weight transfer (pitch + roll) that shifts grip between axles
//   * engine temperature, engine wear and power loss when overheated or over-revved
//   * brake pad wear that reduces braking force
//   * gearbox wear from shifts and abuse, which slows shifts and limits top speed
//   * aero damage that removes downforce and adds drag
//   * progressive mechanical failures: warning -> critical -> failed, each with a driving effect
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const num = (n, fallback = 0) => { const x = Number(n); return Number.isFinite(x) ? x : fallback; };
// Engine temperature is physically bounded: it cannot fall below ambient or run away past this ceiling.
const ENGINE_TEMP_MAX = 170;

export const STAGE = Object.freeze({ OK: 'ok', WARNING: 'warning', CRITICAL: 'critical', FAILED: 'failed' });
export const THRESHOLD = Object.freeze({ warning: 70, critical: 88, failed: 100 });
// Pad wear (% per second of braking from top speed). Calibrated so a normal lap costs ~2% and a 30-lap race needs one stop.
const BRAKE_WEAR_RATE = .42;
export const PIT_GEARBOX_RECOVERY = .25;
// Consumption constants shared by the player's physics and every AI car (fuel % per second, tyre wear % per second per compound).
export const FUEL_BURN = Object.freeze({ base: 0.06, speed: 0.06 });
export const COMPOUND_WEAR = Object.freeze({ SOFT: 0.18, MEDIUM: 0.115, HARD: 0.07, INTER: 0.13 });
export const fuelBurnRate = speed => FUEL_BURN.base + clamp((Number(speed) || 0) / 330, 0, 1) * FUEL_BURN.speed;
export const ENGINE = Object.freeze({ ambient: 25, hot: 118, over: 132, overRev: 11600 });
// Failure severity matches RETIREMENT_REASONS in regulations.js (2 = stops on track, 3 = crash risk).
export const FAILURE = Object.freeze({
  engine:     { reason: 'ENGINE FAILURE',    severity: 2, label: 'ENGINE' },
  gearbox:    { reason: 'GEARBOX FAILURE',   severity: 2, label: 'GEARBOX' },
  brakes:     { reason: 'BRAKE FAILURE',     severity: 3, label: 'BRAKES' },
  suspension: { reason: 'SUSPENSION DAMAGE', severity: 2, label: 'SUSPENSION' }
});

// Shared brake thermal model (player and AI): heated by braking from speed, cooled by airflow.
export const BRAKE_THERMAL = Object.freeze({ ambient: 30, max: 1100, heat: 800 });
export function stepBrakeTemp(temp, previousSpeed, speed, braking, dt, heatMult = 1) {
  const t = Number.isFinite(Number(temp)) ? Number(temp) : BRAKE_THERMAL.ambient;
  const step = clamp(Number(dt) || 0, 0, .1);
  const mult = clamp(num(heatMult, 1) || 1, 0, 3);
  const heat = braking ? clamp(num(previousSpeed) / 330, 0, 1) * BRAKE_THERMAL.heat * mult : 0;
  const airflow = clamp(num(speed) / 330, 0, 1);
  return clamp(t + (heat - (t - BRAKE_THERMAL.ambient) * (.25 + airflow * .6)) * step, BRAKE_THERMAL.ambient, BRAKE_THERMAL.max);
}
// A gearbox speed cap is expressed against the player's 330 km/h physics limit. The AI cruises well below that, so it applies the
// same *relative* loss (the player's cap of 255 km/h costs ~17% of top speed in testing; ratio 255 -> .835).
export function speedLimitRatio(topSpeedCap) {
  return topSpeedCap == null ? 1 : clamp(num(topSpeedCap, 330) / 330 * 1.08, .2, 1);
}
export function stageFor(condition) {
  const c = Number(condition) || 0;
  return c >= THRESHOLD.failed ? STAGE.FAILED : c >= THRESHOLD.critical ? STAGE.CRITICAL : c >= THRESHOLD.warning ? STAGE.WARNING : STAGE.OK;
}
// Shared gear / rpm model so the player and AI agree.
export function gearForSpeed(speed) { return speed < 8 ? 1 : Math.min(8, Math.max(1, Math.floor(speed / 42) + 1)); }
export function rpmForSpeed(speed, throttle = false) {
  const gear = gearForSpeed(speed);
  const progress = (speed - (gear - 1) * 42) / 42;
  return Math.round(clamp(900 + progress * 9300 + (throttle ? 650 : 0), 850, 12000));
}

// coolingFault (°C) and gearboxFactor model a weak individual car: a marginal radiator or a fragile gearbox.
export function createVehicle({ durability = 1, wearScale = 1, coolingFault = 0, gearboxFactor = 1 } = {}) {
  const s = {};
  function reset() {
    Object.assign(s, {
      engineTemp: 72, engineWear: 0, brakeWear: 0, gearboxWear: 0, pitch: 0, roll: 0,
      gear: 1, shiftClock: 9, shifts: 0, failure: null, announced: {}, events: []
    });
  }
  reset();
  const conditions = extra => ({ engine: s.engineWear, gearbox: s.gearboxWear, brakes: s.brakeWear, suspension: Number(extra) || 0 });

  // Effects the physics engine / AI apply this frame (derived from the *current* condition).
  function effects(damage = 0) {
    damage = clamp(num(damage), 0, 100);
    const hotPenalty = clamp((s.engineTemp - ENGINE.hot) / 40, 0, 1) * .5;
    const enginePower = (1 - hotPenalty) * (1 - clamp(s.engineWear / 100, 0, 1) * .38) * (s.failure?.part === 'engine' && s.failure.stage === STAGE.FAILED ? 0 : 1);
    // Right after a shift the drive is interrupted; worn gearboxes take longer.
    const shiftTime = .06 + clamp(s.gearboxWear / 100, 0, 1) * .5;
    const shiftDip = s.shiftClock < shiftTime ? .5 : 1;
    const gbStage = stageFor(s.gearboxWear);
    const brakeCond = clamp(s.brakeWear / 100, 0, 1);
    const brakeStage = stageFor(s.brakeWear);
    const aeroDamage = clamp(damage / 100, 0, 1);
    return {
      power: clamp(enginePower * shiftDip, 0, 1),
      enginePower,
      brake: brakeStage === STAGE.FAILED ? .15 : (1 - brakeCond * .4) * (brakeStage === STAGE.CRITICAL ? .8 : 1),
      topSpeedCap: gbStage === STAGE.FAILED ? 90 : gbStage === STAGE.CRITICAL ? 255 : null,
      frontGrip: clamp(1 - s.pitch * .07, .88, 1.12),
      rearGrip: clamp(1 + s.pitch * .08 - Math.abs(s.roll) * .03, .85, 1.12),
      rollLoss: Math.abs(s.roll) * .05,
      downforceMult: 1 - aeroDamage * .5,
      dragMult: 1 + aeroDamage * .15,
      brakeHeatMult: 1 + brakeCond * .25
    };
  }

  function raise(part, stage, detail) {
    const key = part + ':' + stage;
    if (s.announced[key]) return;
    s.announced[key] = true;
    s.events.push({ type: 'component', part, stage, label: FAILURE[part].label, reason: FAILURE[part].reason, detail });
    if (stage === STAGE.FAILED && !s.failure) s.failure = { part, stage, ...FAILURE[part] };
  }

  /**
   * @param {object} i  { dt, speed, throttle, braking, rpm, gear, longG, lateralG, steer, offRoad, draft, damage,
   *                      suspension (setup 0-100), brakeTemp, ambient, scale }
   */
  function step(i) {
    const dt = clamp(num(i.dt), 0, .1);
    if (!dt) return effects(i.damage);
    const scale = Math.max(0, num(i.scale ?? wearScale, wearScale)) / Math.max(.5, durability);
    const speed = Math.max(0, num(i.speed));
    const airflow = clamp(speed / 330, 0, 1);
    const rpm = clamp(num(i.rpm, 850), 0, 20000);
    const ambient = clamp(num(i.ambient, ENGINE.ambient) || ENGINE.ambient, -10, 55);

    // --- engine temperature: heated by load, cooled by airflow (less in dirty air) ---
    const load = i.throttle ? clamp(rpm / 12000, 0, 1) : .07;
    const target = ambient + coolingFault + 62 + load * 58 - airflow * 34 + clamp(num(i.draft), 0, 1) * 10;
    // Exact first-order response, so the result does not depend on the frame rate.
    s.engineTemp = clamp(s.engineTemp + (target - s.engineTemp) * (1 - Math.exp(-dt / 12)), ambient, ENGINE_TEMP_MAX);
    if (s.engineTemp > ENGINE.hot) s.engineWear += (s.engineTemp - ENGINE.hot) * .05 * dt * scale;
    if (rpm > ENGINE.overRev && i.throttle) s.engineWear += .2 * dt * scale;
    if (s.engineTemp >= ENGINE.over) s.engineWear += .35 * dt * scale;
    s.engineWear += .0012 * dt * scale; // ordinary ageing

    // --- gearbox: every shift costs wear, more when over-revving; time since last shift drives the dip ---
    s.shiftClock += dt;
    const gear = clamp(Math.round(num(i.gear, 1)), 1, 8);
    // A minimum interval between shifts stops a car hovering on a gear boundary from chattering (and wearing the box).
    if (gear !== s.gear && s.shiftClock > .6) {
      s.shifts += 1; s.shiftClock = 0;
      s.gearboxWear += (.12 + (rpm > 10800 ? .14 : 0) + (i.braking && gear < s.gear ? .1 : 0)) * scale * gearboxFactor;
      s.gear = gear;
    }
    if (i.throttle && rpm > ENGINE.overRev) s.gearboxWear += .03 * dt * scale;
    if (i.offRoad) s.gearboxWear += .02 * dt * scale;

    // --- brake pads: wear with every braking second, faster from high speed and when already overheated ---
    if (i.braking) {
      const hot = num(i.brakeTemp) > 700 ? 2.2 : 1;
      s.brakeWear += BRAKE_WEAR_RATE * (speed / 330) * hot * dt * scale * clamp(num(i.brakeIntensity, 1), 0, 5);
    }

    // --- suspension / weight transfer: spring-damper on pitch (braking nose-dive, squat under power) and roll ---
    const susp = clamp(num(i.suspension, 50), 0, 100);
    const amplitude = 1.2 - susp / 100 * .6;         // stiff = less body movement
    const response = 1 - Math.exp(-dt * (6 + susp / 100 * 8));
    const pitchTarget = clamp(num(i.longG) / 1.5, -1, 1) * amplitude;
    const rollTarget = clamp(num(i.lateralG) / 3, -1, 1) * amplitude;
    s.pitch += (pitchTarget - s.pitch) * response;
    s.roll += (rollTarget - s.roll) * response;

    // --- limits & progressive failure stages ---
    const c = conditions(i.damage);
    s.engineWear = clamp(s.engineWear, 0, 100); s.gearboxWear = clamp(s.gearboxWear, 0, 100); s.brakeWear = clamp(s.brakeWear, 0, 100);
    for (const part of Object.keys(c)) {
      const cond = part === 'engine' ? s.engineWear : part === 'gearbox' ? s.gearboxWear : part === 'brakes' ? s.brakeWear : clamp(c.suspension, 0, 100);
      const stage = stageFor(cond);
      if (stage !== STAGE.OK) raise(part, STAGE.WARNING, cond);
      if (stage === STAGE.CRITICAL || stage === STAGE.FAILED) raise(part, STAGE.CRITICAL, cond);
      if (stage === STAGE.FAILED) raise(part, STAGE.FAILED, cond);
    }
    return effects(i.damage);
  }

  // Pit-stop servicing: brakes are replaced, the engine cools; a repair also refreshes part of the gearbox.
  function service({ brakes = true, cool = true, gearbox = 0 } = {}) {
    if (brakes) s.brakeWear = Math.min(s.brakeWear, 4);
    if (cool) s.engineTemp = Math.min(s.engineTemp, 88);
    if (gearbox) s.gearboxWear = Math.max(0, s.gearboxWear * (1 - clamp(gearbox, 0, 1)));
    // Re-arm warnings for any component that dropped back below a stage, so a later relapse is announced again.
    const now = { brakes: stageFor(s.brakeWear), gearbox: stageFor(s.gearboxWear) };
    const rank = { warning: 1, critical: 2, failed: 3 }, have = { ok: 0, warning: 1, critical: 2, failed: 3 };
    for (const key of Object.keys(s.announced)) {
      const [part, stage] = key.split(':');
      if (now[part] && rank[stage] > have[now[part]] && stage !== STAGE.FAILED) delete s.announced[key];
    }
    
  }
  function drainEvents() { const out = s.events; s.events = []; return out; }
  function condition(damage = 0) {
    return {
      engineTemp: s.engineTemp, engineWear: s.engineWear, brakeWear: s.brakeWear, gearboxWear: s.gearboxWear,
      pitch: s.pitch, roll: s.roll, shifts: s.shifts, failure: s.failure ? { ...s.failure } : null,
      stages: { engine: stageFor(s.engineWear), gearbox: stageFor(s.gearboxWear), brakes: stageFor(s.brakeWear), suspension: stageFor(damage) },
      worst: Math.max(s.engineWear, s.gearboxWear, s.brakeWear, Number(damage) || 0)
    };
  }
  return { reset, step, effects, service, drainEvents, condition, get state() { return s; }, get failure() { return s.failure; } };
}

// Suspension damage is driven by the car's body damage (impacts, kerbs): same stage rules.
export function suspensionFailure(damage) {
  return stageFor(damage) === STAGE.FAILED ? { part: 'suspension', stage: STAGE.FAILED, ...FAILURE.suspension } : null;
}
