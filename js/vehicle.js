// Advanced vehicle simulation (Milestone 30). One pure model shared by the player's physics and every
// AI car, so both obey the same mechanical rules:
//   * suspension / weight transfer (pitch + roll) that shifts grip between axles
//   * engine temperature, engine wear and power loss when overheated or over-revved
//   * brake pad wear that reduces braking force
//   * gearbox wear from shifts and abuse, which slows shifts and limits top speed
//   * aero damage that removes downforce and adds drag
//   * progressive mechanical failures: warning -> critical -> failed, each with a driving effect
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export const STAGE = Object.freeze({ OK: 'ok', WARNING: 'warning', CRITICAL: 'critical', FAILED: 'failed' });
export const THRESHOLD = Object.freeze({ warning: 70, critical: 88, failed: 100 });
export const ENGINE = Object.freeze({ ambient: 25, hot: 118, over: 132, overRev: 11600 });
// Failure severity matches RETIREMENT_REASONS in regulations.js (2 = stops on track, 3 = crash risk).
export const FAILURE = Object.freeze({
  engine:     { reason: 'ENGINE FAILURE',    severity: 2, label: 'ENGINE' },
  gearbox:    { reason: 'GEARBOX FAILURE',   severity: 2, label: 'GEARBOX' },
  brakes:     { reason: 'BRAKE FAILURE',     severity: 3, label: 'BRAKES' },
  suspension: { reason: 'SUSPENSION DAMAGE', severity: 2, label: 'SUSPENSION' }
});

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
  function effects(damage = 0, aeroSetup = 50) {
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
    const dt = clamp(Number(i.dt) || 0, 0, .1);
    if (!dt) return effects(i.damage);
    const scale = Math.max(0, Number(i.scale ?? wearScale) || 0) / Math.max(.5, durability);
    const speed = Math.max(0, Number(i.speed) || 0);
    const airflow = clamp(speed / 330, 0, 1);
    const rpm = Number(i.rpm) || 850;
    const ambient = Number(i.ambient) || ENGINE.ambient;

    // --- engine temperature: heated by load, cooled by airflow (less in dirty air) ---
    const load = i.throttle ? clamp(rpm / 12000, 0, 1) : .07;
    const target = ambient + coolingFault + 62 + load * 58 - airflow * 34 + clamp(Number(i.draft) || 0, 0, 1) * 10;
    s.engineTemp += (target - s.engineTemp) / 12 * dt;
    if (s.engineTemp > ENGINE.hot) s.engineWear += (s.engineTemp - ENGINE.hot) * .05 * dt * scale;
    if (rpm > ENGINE.overRev && i.throttle) s.engineWear += .2 * dt * scale;
    if (s.engineTemp >= ENGINE.over) s.engineWear += .35 * dt * scale;
    s.engineWear += .0012 * dt * scale; // ordinary ageing

    // --- gearbox: every shift costs wear, more when over-revving; time since last shift drives the dip ---
    s.shiftClock += dt;
    const gear = Number(i.gear) || 1;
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
      const hot = (Number(i.brakeTemp) || 0) > 700 ? 2.2 : 1;
      s.brakeWear += .26 * (speed / 330) * hot * dt * scale * (Number(i.brakeIntensity) || 1);
    }

    // --- suspension / weight transfer: spring-damper on pitch (braking nose-dive, squat under power) and roll ---
    const susp = clamp(Number(i.suspension ?? 50), 0, 100);
    const amplitude = 1.2 - susp / 100 * .6;         // stiff = less body movement
    const response = 1 - Math.exp(-dt * (6 + susp / 100 * 8));
    const pitchTarget = clamp((Number(i.longG) || 0) / 1.5, -1, 1) * amplitude;
    const rollTarget = clamp((Number(i.lateralG) || 0) / 3, -1, 1) * amplitude;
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
    for (const key of Object.keys(s.announced)) {
      const [part] = key.split(':');
      if (part === 'brakes' && brakes) delete s.announced[key];
    }
    if (s.failure?.part === 'brakes' && s.failure.stage !== STAGE.FAILED) s.failure = null;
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
