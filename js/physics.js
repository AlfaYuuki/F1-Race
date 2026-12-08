import { SLOPE_GAIN } from './circuits.js';
import { createVehicle, stepBrakeTemp, PIT_GEARBOX_RECOVERY, FUEL_BURN, COMPOUND_WEAR } from './vehicle.js';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const RD_NEUTRAL = Object.freeze({ weight: 1, drag: 1, fuelBurn: 1, brakeHeat: 1, downforce: 1, hsStability: 0, tyreWear: 1, kerb: 1, handling: 1, engineHeat: 1, brakeWear: 1, damageTaken: 1, pitService: 1 });
// Calibrated against the sampled Fuji layout: a full tank supports one 12.5-lap stint.
const FUEL_BURN_BASE = FUEL_BURN.base;
const FUEL_BURN_SPEED = FUEL_BURN.speed;
const COMPOUNDS = {
  SOFT: { grip: 1.08, wear: COMPOUND_WEAR.SOFT },
  MEDIUM: { grip: 1, wear: COMPOUND_WEAR.MEDIUM },
  HARD: { grip: 0.94, wear: COMPOUND_WEAR.HARD },
  INTER: { grip: 0.86, wear: COMPOUND_WEAR.INTER }
};
// Tyre operating windows (°C): grip peaks inside the window, falls off when
// cold, and overheating also accelerates wear.
const TYRE_WINDOW = {
  SOFT: { low: 88, high: 108 },
  MEDIUM: { low: 80, high: 102 },
  HARD: { low: 74, high: 98 },
  INTER: { low: 55, high: 85 }
};
const AMBIENT_TEMP = 30;
const START_TYRE_TEMP = 62;
const START_BRAKE_TEMP = 180;
// Pure helper so the thermal grip model can be tested in isolation.
export function tyreTempEffects(compound, temp) {
  const w = TYRE_WINDOW[compound] || TYRE_WINDOW.MEDIUM;
  if (temp < w.low) {
    const cold = clamp((w.low - temp) / 45, 0, 1);
    return { grip: 1 - cold * .11, wear: 1 + cold * .08 };
  }
  if (temp > w.high) {
    const hot = clamp((temp - w.high) / 40, 0, 1);
    return { grip: 1 - hot * .14, wear: 1 + hot * .45 };
  }
  return { grip: 1, wear: 1 };
}
export function brakeFade(temp) {
  if (temp < 250) return .9 + temp / 250 * .1;      // cold brakes bite less
  if (temp > 700) return 1 - clamp((temp - 700) / 300, 0, 1) * .3; // fade
  return 1;
}
// Drift model: when the cornering demand exceeds what the tyres can hold the rear steps out
// and the car slides at a slip angle (radians). Counter-steering recovers it; holding it earns points.
export const DRIFT = { minSpeed: 90, enter: .11, spin: .5, spinTime: .7, bankDelay: .45, maxAngle: .55 };
export function driftTarget({ steer, speed, grip, braking, accelerating, diffSetup = 50, offRoad = false }) {
  if (offRoad || speed < DRIFT.minSpeed) return 0;
  const vr = speed / 330;
  const demand = Math.abs(steer) * vr * 1.4 * (1 + (braking ? .35 : 0) + (accelerating && vr < .75 ? .15 : 0));
  // A looser differential (low setting) lets the rear break away earlier.
  const limit = Math.max(.2, grip) * (.8 + diffSetup / 400);
  const excess = demand - limit;
  return excess > 0 ? Math.sign(steer) * clamp(excess * 1.9, 0, DRIFT.maxAngle) : 0;
}
export function createPhysics() {
  return {
    speed: 0, playerX: 0, distance: 0, offRoad: false, lateralVelocity: 0, rpm: 850, gear: 1,
    fuel: 100, tireWear: 0, compound: 'MEDIUM', damage: 0, pitStops: 0,
    vehicle: createVehicle(), vehicleEffects: null,
    tyreTemp: START_TYRE_TEMP, brakeTemp: START_BRAKE_TEMP, downforce: 0, draft: 0, wheelspin: 0,
    driftAngle: 0, driftTime: 0, driftScore: 0, driftChain: 0, driftTotal: 0, driftBest: 0, driftIdle: 0, spinTimer: 0, driftBanked: 0, spinEvent: 0,
    telemetry: { throttle:0, brake:0, steering:0, lateralG:0, longitudinalG:0, grip:100, fuelFlow:0 },
    carConfig: { stats: { power:1, grip:1, braking:1, durability:1 }, setup: { aero:50, suspension:50, brakeBias:56, differential:50 } },
    setCarConfig(config) { if (config?.stats) this.carConfig = config.rd ? { ...config, rd: { ...RD_NEUTRAL, ...config.rd } } : config; },
    update(dt, input, curve, steerAxis = 0, options = {}) {
      const previousSpeed = this.speed;
      const previousFuel = this.fuel;
      const accelerating = input.has('accelerate'), braking = input.has('brake');
      const stats = this.carConfig.stats;
      // Team R&D (M32): per-car modifiers, each wired to a distinct part of the simulation. Absent => neutral (Quick Race unchanged).
      const rd = this.carConfig.rd || RD_NEUTRAL;
      // Mechanical condition (engine heat/wear, brake pads, gearbox, weight transfer, aero damage) shapes the drive.
      const fx = this.vehicleEffects || this.vehicle.effects(this.damage, this.carConfig.setup?.aero ?? 50);
      const weatherGrip = clamp(Number(options.weatherGrip) || 1, .5, 1.05);
      const trackGrip = clamp(Number(options.trackGrip) || 1, .5, 1.08);
      const weatherWear = clamp(Number(options.weatherWear) || 1, .8, 1.5);
      const regulationCap = Number.isFinite(Number(options.speedCap)) && options.speedCap != null ? Math.max(0, Number(options.speedCap)) : null;
      const mechanicalCap = fx.topSpeedCap == null ? Infinity : fx.topSpeedCap;
      const rawMaxSpeed = options.pitLimiter ? 80 : regulationCap != null ? Math.min(regulationCap, this.fuel <= 0 ? 95 : 330 * stats.power) : options.safetyCar ? 125 : options.yellowFlag ? 170 : (this.fuel <= 0 ? 95 : 330 * stats.power);
      const maxSpeed = Math.min(rawMaxSpeed, mechanicalCap);
      const speedFactor = 1 - this.speed / (maxSpeed + 30);
      const aeroSetup = this.carConfig.setup?.aero ?? 50;
      const draft = clamp(Number(options.draft) || 0, 0, 1);
      // Circuit properties (M31). With no circuit, or Fuji's reference values, every term below is neutral.
      const circ = options.circuit || null;
      const cnum = (v, d) => Number.isFinite(Number(v)) && v != null ? Number(v) : d;
      const circuitGrip = clamp(cnum(circ?.grip, 1), .85, 1.15);
      const roughExcess = clamp(cnum(circ?.roughness, .25) - .25, -.25, .75);           // 0 at Fuji's .25
      const widthScale = clamp(cnum(circ?.widthScale, 1), .7, 1.8);                        // >1: narrow road, lanes are tighter
      const runoffDrag = clamp(cnum(circ?.runoffDrag, 1), .8, 2.5);
      const kerbLoss = Math.max(0, cnum(circ?.kerbHeight, .5) - .5) * .12 * rd.kerb;               // 0 at Fuji's .5
      const walled = circ?.boundary === 'wall';
      const offAt = walled ? .985 : .88;
      const slopeAccel = clamp(cnum(circ?.slope, 0), -.2, .2) * 9.81 * 3.6 * SLOPE_GAIN; // km/h per second along the gradient
      this.draft = draft;
      // A lighter car (fuel burnt off) accelerates and stops harder; 1.0 at a full tank.
      const lightness = (1 + (100 - this.fuel) / 100 * .05) * rd.weight;
      // Traction: at low speed a car on cold/worn tyres or grass cannot put all its power down.
      const tractionGrip = clamp(this.lastGrip ?? 1, 0, 1.2);
      const tractionLimit = clamp(tractionGrip * fx.rearGrip / .95, .55, 1);
      const launchZone = clamp(1 - this.speed / 150, 0, 1);
      this.wheelspin = accelerating ? (1 - tractionLimit) * launchZone : 0;
      const throttle = accelerating ? (this.fuel > 0 ? 118 * stats.power : 24) * Math.max(.18, speedFactor) * lightness * (1 - this.wheelspin) * fx.power : 0;
      // Higher wing settings add drag, slipstream removes up to 18% of it.
      const aeroDrag = (1 + (aeroSetup - 50) / 50 * .12) * fx.dragMult;
      const drag = (7 + this.speed * .105) * aeroDrag * rd.drag * (1 - .18 * draft);
      const suspended = !!options.mechanicalFrozen; // red flag / restart: the race clock, consumables and thermals are frozen
      const brakeForce = braking ? 245 * stats.braking * brakeFade(this.brakeTemp) * lightness * fx.brake : 0;
      this.speed = clamp(this.speed + (throttle - drag - brakeForce - slopeAccel) * dt, 0, maxSpeed);
      const airflow = clamp(this.speed / 330, 0, 1);
      if (!suspended) this.brakeTemp = stepBrakeTemp(this.brakeTemp, previousSpeed, this.speed, braking, dt, fx.brakeHeatMult * rd.brakeHeat);
      if (!suspended && this.fuel > 0 && this.speed > 2) {
        this.fuel = Math.max(0, this.fuel - (FUEL_BURN_BASE + this.speed / 330 * FUEL_BURN_SPEED) * rd.fuelBurn * dt);
      }
      const thermal = tyreTempEffects(this.compound, this.tyreTemp);
      if (!suspended && this.speed > 35) this.tireWear = Math.min(100, this.tireWear + COMPOUNDS[this.compound].wear * dt * weatherWear * thermal.wear * rd.tyreWear * (1 + Math.abs(this.driftAngle) * 1.6) * (this.offRoad ? 1.8 : 1));
      const digital = (input.has('right') ? 1 : 0) - (input.has('left') ? 1 : 0);
      const steer = clamp(digital + (Number.isFinite(steerAxis) ? steerAxis : 0), -1, 1);
      const velocityRatio = this.speed / 330;
      const setupGrip = .92 + (this.carConfig.setup?.aero ?? 50) / 625;
      const suspensionGrip = .94 + (this.carConfig.setup?.suspension ?? 50) / 800;
      // Downforce rises with the square of speed (scaled by wing setup) and is lost in dirty air.
      this.downforce = clamp((aeroSetup / 50) * airflow * airflow * (1 - .6 * draft) * fx.downforceMult, 0, 1.6);
      const downforceGrip = 1 + this.downforce * .10 * rd.downforce + rd.hsStability * clamp((this.speed - 180) / 150, 0, 1);
      const tyreGrip = thermal.grip * downforceGrip * COMPOUNDS[this.compound].grip * (1 - this.tireWear / 100 * .62) * stats.grip * setupGrip * suspensionGrip * weatherGrip * trackGrip * circuitGrip * (1 - Math.max(0, roughExcess) * .05);
      const damageGrip = 1 - this.damage / 100 * .42;
      const onKerb = Math.abs(this.playerX) > .8 && Math.abs(this.playerX) < offAt;
      const grip = (this.offRoad ? .42 / (1 + (runoffDrag - 1) * .3) : 1) * tyreGrip * damageGrip * (onKerb ? 1 - kerbLoss : 1);
      this.lastGrip = grip;
      // Heavy braking while turning loads the front axle and unloads the rear: less bite on turn-in.
      const turnInPenalty = braking ? 1 - .15 * Math.abs(steer) : 1;
      const steeringResponse = (1.15 + velocityRatio * 1.5) * grip * turnInPenalty * fx.frontGrip * (1 - fx.rollLoss);
      this.lateralVelocity += steer * steeringResponse * dt;
      const diffStability = .9 + (this.carConfig.setup?.differential ?? 50) / 500;
      this.lateralVelocity *= Math.max(0, 1 - dt * (3.2 + velocityRatio * 1.2) * diffStability);
      this.lateralVelocity -= curve * velocityRatio * .28 * dt;
      this.updateDrift(dt, steer, grip, braking, accelerating, curve, velocityRatio);
      // Surface roughness shakes the car sideways a little (deterministic, speed dependent); neutral at Fuji's roughness.
      if (roughExcess > 0 && this.speed > 20) this.lateralVelocity += (Math.sin(this.distance * .53) + Math.sin(this.distance * 1.31)) * roughExcess * .05 * velocityRatio * dt * 10 * rd.handling;
      this.playerX += this.lateralVelocity * dt * (1.4 + velocityRatio * 1.2) * widthScale;
      this.offRoad = Math.abs(this.playerX) > offAt;
      if (walled) {
        // Street circuit: the barrier is a wall, not run-off. Contact costs speed and damage and throws the car back.
        this.wallCooldown = Math.max(0, (this.wallCooldown || 0) - dt);
        if (Math.abs(this.playerX) > 1) {
          const side = Math.sign(this.playerX);
          if (!this.wallCooldown && !suspended && this.speed > 15) {
            this.impact(-side, clamp(this.speed / 260 + Math.abs(this.lateralVelocity) * .4, .2, 1));
            this.wallHits = (this.wallHits || 0) + 1;
            this.wallCooldown = .45;
          }
          this.playerX = side * 1;
          this.lateralVelocity = -side * Math.abs(this.lateralVelocity) * .25;
        }
      } else if (this.offRoad) {
        this.speed = Math.max(0, this.speed - (48 + this.speed * .38) * runoffDrag * dt);
        this.lateralVelocity *= .94;
      }
      this.playerX = clamp(this.playerX, -1.35, 1.35);
      // Tyre temperature: heated by speed, cornering load, braking and sliding; cooled by airflow.
      const lateralLoad = Math.min(1, Math.abs(this.lateralVelocity) * 1.2 + Math.abs(steer) * velocityRatio * .6);
      const tyreTarget = AMBIENT_TEMP + velocityRatio * 68 + lateralLoad * 46 + (braking ? 22 * velocityRatio : 0) + (this.offRoad ? 18 : 0) + (accelerating && this.wheelspin > 0 ? 14 : 0) + Math.abs(this.driftAngle) * 55;
      if (!suspended) this.tyreTemp += (tyreTarget - this.tyreTemp) / 7 * Math.min(dt, .1) * (this.speed > 2 ? 1 : .15);
      const longitudinalG = dt > 0 ? ((this.speed - previousSpeed) / 3.6) / dt / 9.81 : 0;
      const lateralG = clamp((steer * .85 - curve * .7 + this.lateralVelocity * .45) * velocityRatio, -3.5, 3.5);
      this.telemetry = {
        throttle: accelerating ? 100 : 0,
        brake: braking ? 100 : 0,
        steering: Math.round(steer * 100),
        lateralG,
        longitudinalG,
        grip: clamp(grip * 100, 0, 100),
        fuelFlow: dt > 0 ? Math.max(0, (previousFuel - this.fuel) / dt * 60) : 0
      };
      this.distance += this.speed / 3.6 * dt;
      this.gear = this.speed < 8 ? 1 : Math.min(8, Math.max(1, Math.floor(this.speed / 42) + 1));
      const gearProgress = (this.speed - (this.gear - 1) * 42) / 42;
      this.rpm = Math.round(Math.max(850, Math.min(12000, 900 + gearProgress * 9300 + (accelerating ? 650 : 0))));
      // A suspended race (red flag / restart) freezes mechanical wear and failure progression.
      const vs0 = this.vehicle.state, temp0 = vs0.engineTemp, brakeWear0 = vs0.brakeWear;
      if (!options.mechanicalFrozen) this.vehicleEffects = this.vehicle.step({
        dt, speed: this.speed, throttle: accelerating, braking, rpm: this.rpm, gear: this.gear,
        longG: longitudinalG, lateralG, steer, offRoad: this.offRoad, draft,
        damage: this.damage, suspension: this.carConfig.setup?.suspension ?? 50, brakeTemp: this.brakeTemp,
        ambient: rd.engineHeat !== 1 && Number.isFinite(Number(options.ambient)) ? Number(options.ambient) + (rd.engineHeat - 1) * 60 : options.ambient, scale: options.vehicleWearScale
      });
      if (this.carConfig.rd && !options.mechanicalFrozen) {
        // Cooling and brake-reliability development scale the thermal rise / pad wear the vehicle model just produced.
        const vs1 = this.vehicle.state;
        if (rd.brakeWear !== 1 && vs1.brakeWear > brakeWear0) vs1.brakeWear = brakeWear0 + (vs1.brakeWear - brakeWear0) * rd.brakeWear;
      }
    },
    updateDrift(dt, steer, grip, braking, accelerating, curve, velocityRatio) {
      const diff = this.carConfig.setup?.differential ?? 50;
      const target = driftTarget({ steer, speed: this.speed, grip, braking, accelerating, diffSetup: diff, offRoad: this.offRoad });
      const counter = this.driftAngle !== 0 && Math.sign(steer) === -Math.sign(this.driftAngle) && Math.abs(steer) > .2;
      const rate = target !== 0 ? 5 : counter ? 7 : 2.4;
      this.driftAngle += (target - this.driftAngle) * (1 - Math.exp(-rate * dt));
      if (Math.abs(this.driftAngle) < .004 && target === 0) this.driftAngle = 0;
      const angle = Math.abs(this.driftAngle);
      if (angle > DRIFT.enter && this.speed > DRIFT.minSpeed * .8) {
        // Sliding scrubs speed and pushes the car wide of the line.
        this.speed = Math.max(0, this.speed - this.speed * .4 * Math.sin(angle) * dt);
        this.lateralVelocity -= this.driftAngle * velocityRatio * 1.1 * dt;
        this.driftTime += dt;
        const multiplier = 1 + Math.min(4, this.driftTime * .5);
        this.driftChain = multiplier;
        this.driftScore += angle * this.speed * dt * 4 * multiplier;
        this.driftIdle = 0;
        // Overcooking it (too much angle for too long) ends in a spin.
        this.spinTimer = angle > DRIFT.spin ? this.spinTimer + dt : Math.max(0, this.spinTimer - dt);
        if (this.spinTimer > DRIFT.spinTime) {
          this.speed = Math.max(35, this.speed * .45);
          this.driftAngle = 0; this.lateralVelocity = 0; this.spinTimer = 0;
          this.driftScore = 0; this.driftTime = 0; this.driftChain = 0; this.spinEvent = 1;
        }
      } else if (this.driftScore > 0) {
        this.driftIdle += dt;
        if (this.driftIdle >= DRIFT.bankDelay) this.bankDrift();
      }
    },
    bankDrift() {
      const points = Math.round(this.driftScore);
      if (points >= 100) {
        this.driftTotal += points;
        this.driftBest = Math.max(this.driftBest, points);
        this.driftBanked = points;
      }
      this.driftScore = 0; this.driftTime = 0; this.driftChain = 0; this.driftIdle = 0;
    },
    consumeDriftEvents() {
      const events = { banked: this.driftBanked, spin: this.spinEvent };
      this.driftBanked = 0; this.spinEvent = 0;
      return events;
    },
    getTelemetry() { return { ...this.telemetry }; },
    // Mechanical condition for the HUD, race engineer and failure handling.
    getVehicle() {
      const c = this.vehicle.condition(this.damage);
      return { engineTemp: c.engineTemp, engineWear: c.engineWear, brakeWear: c.brakeWear, gearboxWear: c.gearboxWear, pitch: c.pitch, roll: c.roll, stages: c.stages, failure: c.failure, vehicleWorst: c.worst };
    },
    getDynamics() {
      return { tyreTemp: this.tyreTemp, brakeTemp: this.brakeTemp, downforce: this.downforce, draft: this.draft, wheelspin: this.wheelspin, driftAngle: this.driftAngle, driftScore: Math.round(this.driftScore), driftChain: this.driftChain, driftTotal: this.driftTotal, ...this.getVehicle() };
    },
    impact(direction = 1, severity = 1) {
      const force = clamp(Number.isFinite(severity) ? severity : 1, .15, 1);
      this.speed = Math.max(35, this.speed - 48 * force);
      this.lateralVelocity += direction * .7 * force;
      this.playerX = clamp(this.playerX + direction * .09 * force, -1.25, 1.25);
      this.damage = Math.min(100, this.damage + 8 * force * (this.carConfig.rd?.damageTaken ?? 1) / Math.max(.5, this.carConfig.stats.durability));
      this.rpm = Math.max(900, this.rpm - 1800 * force);
    },
    applyPitService(compound, fuelTarget, repair = true) {
      const selected = Object.prototype.hasOwnProperty.call(COMPOUNDS, compound) ? compound : 'MEDIUM';
      this.compound = selected;
      this.tireWear = 0;
      this.tyreTemp = START_TYRE_TEMP + 8; // fresh tyres leave the box pre-warmed
      this.brakeTemp = Math.min(this.brakeTemp, 260); // brakes cool during the stop
      this.vehicle.service({ brakes: true, cool: true, gearbox: repair ? PIT_GEARBOX_RECOVERY : 0 });
      this.vehicleEffects = null;
      this.fuel = clamp(Number(fuelTarget) || this.fuel, this.fuel, 100);
      if (repair) this.damage = 0;
      this.pitStops += 1;
    },
    // Tyre-only service (the free change allowed under a red flag): nothing else on the car is touched and no pit stop is counted.
    applyTyreService(compound) {
      const selected = Object.prototype.hasOwnProperty.call(COMPOUNDS, compound) ? compound : this.compound;
      this.compound = selected; this.tireWear = 0; this.tyreTemp = START_TYRE_TEMP + 8;
    },
    reset() {
      this.speed = 0; this.playerX = 0; this.distance = 0; this.offRoad = false;
      this.vehicle.reset(); this.vehicleEffects = null;
      this.lateralVelocity = 0; this.rpm = 850; this.gear = 1;
      this.fuel = 100; this.tireWear = 0; this.compound = 'MEDIUM'; this.damage = 0; this.pitStops = 0;
      this.tyreTemp = START_TYRE_TEMP; this.brakeTemp = START_BRAKE_TEMP; this.downforce = 0; this.draft = 0; this.wheelspin = 0; this.lastGrip = 1;
      this.driftAngle = 0; this.driftTime = 0; this.driftScore = 0; this.driftChain = 0; this.driftTotal = 0; this.driftBest = 0; this.driftIdle = 0; this.spinTimer = 0; this.driftBanked = 0; this.spinEvent = 0;
      this.telemetry = { throttle:0, brake:0, steering:0, lateralG:0, longitudinalG:0, grip:100, fuelFlow:0 };
    }
  };
}
