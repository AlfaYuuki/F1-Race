// Track facade. The circuit data lives in circuits.js (Milestone 31); these exports keep the V1.30.6 API for Fuji,
// the default circuit, so every existing caller and test keeps working unchanged.
import { getCircuit, DEFAULT_CIRCUIT } from './circuits.js';
export { getCircuit, listCircuits, CIRCUIT_IDS, DEFAULT_CIRCUIT, isCircuitId } from './circuits.js';
const fuji = getCircuit(DEFAULT_CIRCUIT);
export const LAP_DISTANCE = fuji.lapDistance;
export const TOTAL_LAPS = 5;
export const TOTAL_DISTANCE = LAP_DISTANCE * TOTAL_LAPS;

export function normalizeRaceLaps(value, maxLaps = 10) {
  const requested = Number(value);
  if (!Number.isFinite(requested) || requested === 0) return Math.min(TOTAL_LAPS, maxLaps);
  return Math.max(1, Math.min(maxLaps, Math.round(requested)));
}

// Positive values bend the road to the right; values are smoothed between corner landmarks.
export const curveAt = fuji.curveAt;
export const elevationAt = fuji.elevationAt;
export const trackInfo = fuji.trackInfo;
