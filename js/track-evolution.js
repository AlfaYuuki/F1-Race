const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const lerp=(a,b,t)=>a+(b-a)*t;
const BINS=256;                        // the lap is divided into fixed bins: O(1) per car per frame, no allocation
export const MAX_RUBBER=1;             // rubber per bin and in total is bounded to 0..1; grip bonus is therefore bounded too
export const RUBBER_GRIP_BONUS=.045;   // grip gained at full rubber (unchanged from V1.30.6)
export const GREEN_START=.25;          // rubber level below which the surface still counts as "green"

// A compact, deterministic surface model. Water accumulates across the circuit; rubber builds on the racing line
// where cars actually drive (more in braking zones and corners, more with traffic) and rain washes it away.
// Each createTrackEvolution() instance belongs to one circuit; reset(temp, circuit) re-initialises it for that circuit.
export function createTrackEvolution() {
  let wetness=0,baseRubber=.08,elapsed=0,trackTemperature=27;
  const local=new Float32Array(BINS);      // rubber laid down by cars at a given lap position
  const weight=new Float32Array(BINS).fill(1);
  let rate=1,greenPenalty=0,circuitId='fuji',laid=0;
  function reset(airTemperature=24,circuit=null) {
    wetness=0;elapsed=0;laid=0;local.fill(0);
    const ev=circuit?.evolution||{};
    baseRubber=Number.isFinite(ev.rubberStart)?clamp(ev.rubberStart,0,.5):.08;
    rate=clamp(Number(ev.rubberRate)||1,.3,3);
    greenPenalty=clamp(Number(ev.greenPenalty)||0,0,.08);
    circuitId=circuit?.id||'fuji';
    trackTemperature=Number(airTemperature)+(Number.isFinite(circuit?.track?.trackTempOffset)?circuit.track.trackTempOffset:5);
    for(let i=0;i<BINS;i++){
      const p=i/BINS;
      // Braking zones lay down the most rubber, corners next, straights least.
      const zone=circuit?.inBrakingZone?.(p)?.severity||0;
      const bend=circuit?Math.min(.9,Math.abs(circuit.curveAt(p))):0;
      weight[i]=.55+zone*1.1+bend*.9;
    }
    return getState();
  }
  function update(dt,weather={},traffic=20,options={}) {
    // A suspended race (red flag / restart) does not evolve at all: same inputs, same state.
    if(options.frozen)return getState();
    const step=clamp(Number(dt)||0,0,.1),rain=clamp(Number(weather.rain)||0,0,1);
    elapsed+=step;
    const rainGain=rain*(.012+rain*.018);
    const drying=(1-rain)*(.0018+Math.max(0,trackTemperature-18)*.00012);
    wetness=clamp(wetness+(rainGain-drying)*step,0,1);
    const rubberGain=clamp(Number(traffic)||0,0,40)*.0000025*step*(1-rain*.8);
    baseRubber=clamp(baseRubber+rubberGain-rain*.0008*step,0,MAX_RUBBER);
    if(rain>.05){const wash=1-clamp(rain*.01*step,0,.05);for(let i=0;i<BINS;i++)local[i]*=wash;}
    const air=Number(weather.temperature)||24;
    const targetTemp=air+7-rain*5;
    trackTemperature=lerp(trackTemperature,targetTemp,Math.min(1,step*.018));
    return getState();
  }
  // A car at lap position `progress` (0..1), `lane` offset from the racing line, travelling at `speed` km/h for `dt` seconds.
  function record(progress,lane,speed,dt,rain=0) {
    const step=clamp(Number(dt)||0,0,.1),v=clamp(Number(speed)||0,0,350);
    if(step<=0||v<5)return;
    const i=Math.floor(((Number(progress)%1)+1)%1*BINS)%BINS;
    const line=clamp(1-Math.abs(Number(lane)||0)*1.1,0,1);       // rubber is laid on the line, little off it
    const add=step*.006*rate*weight[i]*(v/250)*line*(1-clamp(Number(rain)||0,0,1)*.8);
    const before=local[i];
    local[i]=clamp(before+add*(1-before),0,MAX_RUBBER);           // saturating: it can never exceed MAX_RUBBER
    laid+=local[i]-before;
  }
  function rubberAt(progress,lane=0) {
    const i=Math.floor(((Number(progress)%1)+1)%1*BINS)%BINS;
    const lineFactor=clamp(1-Math.abs(Number(lane)||0)*.72,0,1);
    return clamp((baseRubber+local[i])*lineFactor,0,MAX_RUBBER);
  }
  function sample(progress=0,lane=0) {
    const localRubber=rubberAt(progress,lane);
    const wetGrip=1-wetness*.34;
    const rubberGrip=1+localRubber*RUBBER_GRIP_BONUS;
    const offLinePenalty=Math.abs(lane)>.62?.035:0;
    const green=greenPenalty*(1-clamp(localRubber/GREEN_START,0,1));
    return {grip:clamp(wetGrip*rubberGrip-offLinePenalty-green,.55,1.06),
      wetness,rubber:localRubber,trackTemperature:Math.round(trackTemperature),
      progress:((Number(progress)||0)%1+1)%1};
  }
  function meanLocal(){let s=0;for(let i=0;i<BINS;i++)s+=local[i];return s/BINS;}
  function getState(){
    const rubber=clamp(baseRubber+meanLocal(),0,MAX_RUBBER);
    const grip=clamp((1-wetness*.34)*(1+rubber*RUBBER_GRIP_BONUS)-greenPenalty*(1-clamp(rubber/GREEN_START,0,1)),.55,1.06);
    return {wetness:Number(wetness.toFixed(3)),rubber:Number(rubber.toFixed(3)),
      grip:Number(grip.toFixed(3)),trackTemperature:Math.round(trackTemperature),
      condition:wetness>.68?'WET':wetness>.28?'DAMP':'DRY',
      rubbering:rubber>.62?'HIGH':rubber>.25?'BUILDING':'LOW',
      surface:rubber<.12?'GREEN':rubber<GREEN_START*1.4?'DEVELOPING':'RUBBERED-IN',circuit:circuitId,elapsed};
  }
  reset();
  return {reset,update,record,sample,rubberAt,getState,bins:BINS};
}
