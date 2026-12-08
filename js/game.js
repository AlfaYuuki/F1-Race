import { createPhysics } from './physics.js';
import { createRenderer } from './renderer.js';
import { TOTAL_LAPS, normalizeRaceLaps, getCircuit, DEFAULT_CIRCUIT } from './track.js';
import { createOpponents } from './opponents.js';
import { createCollisionDetector } from './collision.js';
import { createWeather } from './weather.js';
import { createTrackEvolution } from './track-evolution.js';
import { createRaceStartGate } from './race-start.js';
import { createRaceControl, SEVERITY } from './race-control.js';
import { createRaceLog, createPenaltyLedger, createTrackLimitMonitor, createSpeedingMonitor, detectOvertakes, classify } from './regulations.js';
const weatherSystem=createWeather();
const trackEvolution=createTrackEvolution();
const collisionDetector=createCollisionDetector();
const raceStartGate=createRaceStartGate();
const raceLog=createRaceLog(),raceControl=createRaceControl(),penalties=createPenaltyLedger(),speedingMonitor=createSpeedingMonitor();
const formatTime=ms=>{if(ms==null||!Number.isFinite(ms))return '--:--.---';const m=Math.floor(ms/60000),s=Math.floor(ms/1000)%60,mm=Math.floor(ms%1000);return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')+'.'+String(mm).padStart(3,'0');};
export function createGame(canvas,callbacks={}) {
  let circuit=getCircuit(DEFAULT_CIRCUIT),trackLimits=createTrackLimitMonitor({limit:circuit.track.trackLimit,hold:.3});
  const physics=createPhysics(),renderer=createRenderer(canvas),input=new Set(),opponents=createOpponents(circuit.lapDistance);
  // Load a circuit: every subsystem that depends on the track is re-pointed here, so no stale circuit state survives a switch.
  function circuitPhysics(p){const t=circuit.track;return{grip:t.grip,roughness:t.roughness,widthScale:t.widthScale,boundary:t.boundary,runoffDrag:t.runoffDrag,kerbHeight:t.kerbHeight,slope:circuit.gradientAt(p)};}
function setCircuit(id){circuit=getCircuit(id);opponents.setCircuit(circuit);renderer.setCircuit?.(circuit);trackLimits=createTrackLimitMonitor({limit:circuit.track.trackLimit,hold:.3});collisionDetector.configure?.({widthScale:circuit.track.widthScale});return circuit;}
  let playerColor='#df3039';
  let lapCap=10; // product limit (Quick Race 1-10); only the ?e2e test hook can raise it for long-distance validation
  let state='ready',last=0,elapsed=0,raceDistance=0,lap=1,countdownTimer=null,raf=0,impactPulse=0,hudAccumulator=0,weatherAccumulator=0,finishTimestamp=0;
  let sessionType='race',sessionLaps=TOTAL_LAPS,finishNotified=false;
  let lapElapsed=0,lastLap=null,bestLap=null,sector=1,sectorElapsed=0,playerHasLaunched=false;
  let lastGear=1,shiftAt=-9999,steerAxis=0,pitPhase=null,pitTimer=0,pitPlan=null,currentWeather=weatherSystem.getState(),lastYellow=false,lastSafetyCar=false;
  // Race control & regulations (races only; practice and qualifying keep the simple weather flags).
  let formation=false,regsOn=false,rcSnap=raceControl.snapshot(),overtakeSigns={},overtakeCooldown=0,overtakeWarned=false,collisionCooldown=0,atFaultCollisions=0,speedingOffences=0,neutralAge=0,lastRcMode='green',blockerSeen=false,playerRetired=null,jumpStart=false,startLights=0,raceClock=0,flagFlash=0;
  const notify=message=>callbacks.onMessage?.(message);
  // Race-control event history: every decision is recorded with the lap and race clock, then announced.
  const FORMATION_LENGTH=1400,FORMATION_SPEED=150;
  let formClock=0,formLast=0,armJump=true,formHud=0;
  function rcEvent(type,text,meta={}){raceLog.add(type,text,{lap:Math.max(1,Math.floor(Math.max(0,raceDistance)/circuit.lapDistance)+1),clock:Math.round(raceClock*10)/10,...meta});notify(text);}
  const penalise=(seconds,reason)=>{penalties.addTime(seconds,reason);rcEvent('penalty','+'+seconds+'S PENALTY — '+reason,{seconds,reason});callbacks.onPenalty?.(penalties.summary());flagFlash=1;};
  function retirePlayer(reason){
    if(playerRetired||state!=='running')return;
    playerRetired=reason;state='finished';finishTimestamp=performance.now();physics.speed=0;pitPhase=null;callbacks.onPitService?.(false);
    rcEvent('retirement','RETIRED — '+reason,{id:'player',reason});
    if(!finishNotified){finishNotified=true;callbacks.onFinish?.(finishPayload());}
  }
  function finishPayload(){
    let standings=opponents.getStandings(raceDistance).map(d=>d.isPlayer&&playerRetired?{...d,retired:true,retiredReason:playerRetired}:d);
    if(regsOn){
      for(const d of opponents.drivers)if(d.driveThrough){d.penaltySeconds+=20;d.timePenalty=d.penaltySeconds;d.driveThrough=null;raceLog.add('penalty',d.name.toUpperCase()+' +20S — UNSERVED DRIVE-THROUGH',{id:d.id,seconds:20});}
      penalties.onLapCompleted(1e9);
      const before=standings.map(d=>d.id);
      standings=classify(standings,{penaltySeconds:penalties.seconds,playerSpeedMs:60});
      standings.forEach((d,i)=>{if(d.timePenalty>0&&before.indexOf(d.id)!==i)raceLog.add('decision',(d.isPlayer?'YOU':d.name.toUpperCase())+' +'+d.timePenalty+'S APPLIED — P'+(before.indexOf(d.id)+1)+' → P'+(i+1),{id:d.id});});
      raceLog.add('decision','FINAL CLASSIFICATION ISSUED',{});
    }
    return {sessionType,lap:Math.max(1,Math.min(sessionLaps,Math.floor(raceDistance/circuit.lapDistance)+1)),elapsedMs:elapsed,bestLapMs:bestLap,standings,penalties:penalties.summary(),retired:playerRetired,events:raceLog.entries()};
  }
  const COMPONENT_TEXT={
    engine:{warning:'ENGINE TEMPERATURE HIGH — LIFT AND COAST TO COOL IT',critical:'ENGINE CRITICAL — PIT NOW OR NURSE IT HOME',failed:'ENGINE FAILURE'},
    gearbox:{warning:'GEARBOX WEAR — SHORT-SHIFT AND AVOID OVER-REVVING',critical:'GEARBOX CRITICAL — TOP SPEED LIMITED',failed:'GEARBOX FAILURE'},
    brakes:{warning:'BRAKE WEAR HIGH — BRAKE EARLIER, ALLOW THEM TO COOL',critical:'BRAKES CRITICAL — STOPPING POWER FADING, PIT NOW',failed:'BRAKE FAILURE'},
    suspension:{warning:'SUSPENSION DAMAGE — CAR UNSETTLED',critical:'SUSPENSION CRITICAL — AVOID KERBS AND CONTACT',failed:'SUSPENSION DAMAGE'}
  };
  function announceComponent(e){
    const text=COMPONENT_TEXT[e.part]?.[e.stage];if(!text||e.stage==='failed')return;
    if(regsOn)raceLog.add('mechanical','YOU — '+text,{part:e.part,stage:e.stage,clock:Math.round(raceClock*10)/10});
    notify((e.stage==='critical'?'⚠ ':'')+text);
  }
  function modeMessage(e){
    const m={yellow:'YELLOW FLAG — REDUCE SPEED, NO OVERTAKING',doubleYellow:'DOUBLE YELLOW — BE PREPARED TO STOP',vsc:'VIRTUAL SAFETY CAR — STAY UNDER THE DELTA, NO OVERTAKING',vscEnding:'VSC ENDING — GREEN FLAG AHEAD',safetyCar:'SAFETY CAR DEPLOYED — BUNCH UP, NO OVERTAKING',safetyCarIn:'SAFETY CAR IN THIS LAP — PREPARE TO RACE',red:'RED FLAG — RACE SUSPENDED, STOP THE CAR',restart:'RESTART — CARS RE-FORMED ON THE GRID',green:e.reason==='RESTART'||e.reason==='RACE RESTART'?'GREEN FLAG — RACING RESUMES':'TRACK CLEAR — GREEN FLAG'};
    return m[e.mode]||e.label;
  }
  function handleRaceControl(dt){
    // Incidents from retirements and the stopped-car blocker.
    for(const r of opponents.drainRetirements()){
      rcEvent('retirement',r.name.toUpperCase()+' RETIRES — '+r.reason,{id:r.id,reason:r.reason});
      // Deterministic: a brake failure at racing speed (>=200 km/h) is a heavy accident; slower it is a stopped car, not a red-flag crash.
      const severe=r.severity>=3&&(Number(r.speed)||0)>=200;
      raceControl.reportIncident({severity:severe?SEVERITY.SEVERE:r.severity>=3?SEVERITY.SERIOUS:r.severity===2?SEVERITY.MAJOR:SEVERITY.MINOR,carId:r.id,reason:r.reason,distance:r.distance});
    }
    // AI penalties (track limits, jump starts, drive-throughs) feed the same history.
    for(const pen of opponents.drainPenalties()){
      if(pen.type==='time')rcEvent('penalty',pen.name.toUpperCase()+' +'+pen.seconds+'S — '+pen.reason,{id:pen.id,seconds:pen.seconds,reason:pen.reason});
      else if(pen.type==='driveThrough')rcEvent('penalty',pen.name.toUpperCase()+' DRIVE-THROUGH — '+pen.reason,{id:pen.id,reason:pen.reason});
      else if(pen.type==='served')rcEvent('penalty',pen.name.toUpperCase()+' SERVES DRIVE-THROUGH',{id:pen.id});
    }
    for(const m of opponents.drainMechanical())if(m.stage==='critical')raceLog.add('mechanical',m.name.toUpperCase()+' — '+m.label+' CRITICAL',{id:m.id,part:m.part,stage:m.stage,clock:Math.round(raceClock*10)/10});
    const stopped=opponents.drivers.filter(d=>d.retired&&!d.parked).length;
    if(stopped>=3&&rcSnap.mode!=='red'&&rcSnap.mode!=='restart'&&raceControl.mode!=='red'){raceControl.reportIncident({severity:SEVERITY.SEVERE,reason:'MULTIPLE CARS STOPPED ON TRACK'});}
    const blocker=opponents.blockingCar();
    if(blocker)blockerSeen=true;else if(blockerSeen){blockerSeen=false;raceControl.clearTrack('CAR RECOVERED');}
    for(const e of raceControl.drainEvents()){
      if(e.type==='mode'){
        rcEvent(e.mode==='red'?'redFlag':e.mode==='safetyCar'?'safetyCar':e.mode==='restart'||e.reason==='RESTART'||e.reason==='RACE RESTART'?'restart':'flag',modeMessage(e),{mode:e.mode,reason:e.reason});flagFlash=1;lastRcMode=e.mode;
        if(e.mode==='restart')reformGrid();
      }
    }
  }
  function reformGrid(){
    for(const d of opponents.drivers)if(d.retired){d.parked=true;d.collisionEnabled=false;d.speed=0;}
    const g=opponents.formUpGrid(raceDistance);raceDistance=g.playerDistance;
    physics.speed=0;physics.playerX=g.gridSlot%2?-.42:.42;input.clear();
    // Red-flag rule: tyres may be changed while the race is suspended.
    if(physics.tireWear>35){physics.applyTyreService(physics.compound);notify('FREE TYRE CHANGE UNDER THE RED FLAG');}
    notify('GRID SLOT P'+g.gridSlot+' — STANDING RESTART');
  }
  function setInput(action,active){if(!raceStartGate.acceptsInput()&&active){if(action==='accelerate'&&regsOn&&state==='countdown'&&!formation&&startLights>=1&&armJump&&startLights>=3)jumpStart=true;return;}if(!active&&action==='accelerate'&&state==='countdown')armJump=true;active?input.add(action):input.delete(action);}
  function setSteerAxis(value){if(!raceStartGate.acceptsInput()){steerAxis=0;return;}steerAxis=Number.isFinite(value)?Math.max(-1,Math.min(1,value)):0;}
  function requestPit(compound='MEDIUM',fuelTarget=100,repair=true){
    if(state!=='running'||pitPhase||physics.pitStops>=3)return false;
    if(regsOn&&!rcSnap.pitsOpen){notify('PIT LANE CLOSED — RED FLAG');return false;}
    const allowed=['SOFT','MEDIUM','HARD','INTER'];
    pitPlan={compound:allowed.includes(compound)?compound:'MEDIUM',fuelTarget:Math.max(20,Math.min(100,Number(fuelTarget)||100)),repair:repair!==false};
    pitPhase='entry';pitTimer=circuit.pit.entryTime;input.clear();steerAxis=0;
    notify('PIT ENTRY — SPEED LIMIT 80 KM/H');
    return true;
  }
  // Serve a drive-through penalty: through the pit lane at 80 km/h without stopping.
  function requestDriveThrough(){
    if(state!=='running'||pitPhase||!penalties.pendingDriveThrough)return false;
    if(regsOn&&!rcSnap.pitsOpen){notify('PIT LANE CLOSED — RED FLAG');return false;}
    pitPlan={driveThrough:true};pitPhase='entry';pitTimer=circuit.pit.entryTime;input.clear();steerAxis=0;
    notify('DRIVE-THROUGH — PIT LANE 80 KM/H, DO NOT STOP');
    return true;
  }
  // Slipstream: strongest when 8–35 m behind a car that is in (almost) the same lane.
  function slipstream(){
    let best=0;
    for(const d of opponents.drivers){
      const gap=d.distance-raceDistance;
      if(gap<8||gap>35)continue;
      const lateral=Math.abs((d.currentLane??d.lane)-physics.playerX);
      if(lateral>.4)continue;
      best=Math.max(best,(1-(gap-8)/27)*(1-lateral/.4));
    }
    return physics.speed>60?best:0;
  }
  function updateHud(){
    const standings=opponents.getStandings(raceDistance, state==='countdown'||state==='ready'),position=standings.findIndex(d=>d.isPlayer)+1;
    callbacks.onUpdate?.({speed:physics.speed,rpm:physics.rpm,gear:physics.gear,lap,totalLaps:sessionLaps,sessionType,time:formatTime(elapsed),state,position,standings,offRoad:physics.offRoad,lastLap:formatTime(lastLap),bestLap:formatTime(bestLap),lastLapMs:lastLap,bestLapMs:bestLap,sector:sector===1?'S1':sector===2?'S2':'S3',sectorTime:formatTime(sectorElapsed),fuel:physics.fuel,tireWear:physics.tireWear,compound:physics.compound,damage:physics.damage,pitStops:physics.pitStops,pitPhase,vehicle:physics.getVehicle(),formation,raceControl:regsOn?{...rcSnap,flash:flagFlash,lastMode:lastRcMode}:null,penalties:regsOn?penalties.summary():null,retired:playerRetired,weather:currentWeather,track:trackEvolution.getState(),throttle:input.has('accelerate')?1:0,skid:Math.min(1,Math.abs(physics.lateralVelocity)),telemetry:{...physics.getTelemetry(),...physics.getDynamics()}});
  }
  function start(playerGridPosition=10,options={}){
    if(state==='running'||state==='countdown')return;
    sessionType=['practice','qualifying','race'].includes(options.type)?options.type:'race';
    setCircuit(options.circuit??circuit.id);
    sessionLaps=normalizeRaceLaps(options.laps,sessionType==='race'?lapCap:TOTAL_LAPS);
    finishNotified=false;finishTimestamp=0;
    // A new session must never inherit a held key, touch button or steering axis.
    input.clear();steerAxis=0;
    cancelAnimationFrame(raf);clearInterval(countdownTimer);state='countdown';raceStartGate.begin();physics.reset();renderer.resetEffects?.();weatherSystem.reset();currentWeather=weatherSystem.getState();lastYellow=false;lastSafetyCar=false;regsOn=sessionType==='race';raceControl.reset();penalties.reset();trackLimits.reset();speedingMonitor.reset();rcSnap=raceControl.snapshot();overtakeSigns={};overtakeCooldown=0;overtakeWarned=false;collisionCooldown=0;atFaultCollisions=0;speedingOffences=0;neutralAge=0;lastRcMode='green';blockerSeen=false;playerRetired=null;jumpStart=false;startLights=0;raceClock=0;flagFlash=0;callbacks.onWeather?.(currentWeather);trackEvolution.reset(currentWeather.temperature,circuit);elapsed=0;raceDistance=0;lap=1;hudAccumulator=0;weatherAccumulator=0;collisionDetector.reset();impactPulse=0;opponents.reset(playerGridPosition, options.gridOrder);playerHasLaunched=false;lapElapsed=0;lastLap=null;bestLap=null;sector=1;sectorElapsed=0;pitPhase=null;pitPlan=null;
    callbacks.onPitService?.(false);notify('GET READY');
    const countdown=document.querySelector('#countdown');
    callbacks.onStart?.();callbacks.onWeather?.(currentWeather);
    raceLog.reset();formation=false;armJump=true;
    if(regsOn)beginFormation();else beginLights();updateHud();
  }
  // ---- Formation lap: the field genuinely drives from the pit-exit stretch to its grid slots. ----
  function beginFormation(){
    formation=true;formClock=0;formHud=0;
    opponents.startFormation(FORMATION_LENGTH);raceDistance=-FORMATION_LENGTH;
    raceStartGate.release();input.clear();steerAxis=0;
    rcEvent('formation','FORMATION LAP — FOLLOW THE FIELD, MAX '+FORMATION_SPEED+' KM/H, NO OVERTAKING, STOP ON YOUR GRID SLOT');
    last=performance.now();raf=requestAnimationFrame(formationFrame);
  }
  function formationFrame(now){
    if(!formation||state!=='countdown')return;
    const dt=Math.min(Math.max((now-last)/1000,0),.05);last=now;formClock+=dt;
    const remaining=Math.max(0,-raceDistance);
    const cap=remaining<.4?0:Math.min(FORMATION_SPEED,3.6*Math.sqrt(2*7*remaining));
    const progress=(((circuit.lapDistance+raceDistance)%circuit.lapDistance)+circuit.lapDistance)%circuit.lapDistance/circuit.lapDistance;
    physics.update(dt,input,circuit.curveAt(progress),steerAxis,{speedCap:Math.max(cap,physics.speed-60*dt),weatherGrip:currentWeather.grip,weatherWear:currentWeather.wear,trackGrip:1,draft:0});
    raceDistance=Math.min(0,raceDistance+physics.speed/3.6*dt);
    const form=opponents.formationStep(dt,raceDistance,{speed:FORMATION_SPEED});
    // Formation complete: the player is stopped on the line and every car is on its slot.
    const parked=raceDistance>=-.5&&physics.speed<3&&form.settled;
    formHud-=dt;if(formHud<=0){formHud=.1;updateHud();}
    const rivalCars=opponents.drivers.map(d=>({...d,relativeDistance:d.distance-raceDistance}));
    renderer.render({steer:Math.max(-1,Math.min(1,(input.has('right')?1:0)-(input.has('left')?1:0)+steerAxis)),braking:input.has('brake'),accelerating:input.has('accelerate'),shiftAge:now-shiftAt,driftAngle:physics.driftAngle,position:progress,playerX:physics.playerX,speed:physics.speed,speedDelta:0,lateralVelocity:physics.lateralVelocity,offRoad:physics.offRoad,running:true,opponents:rivalCars,cameraShake:0,playerColor,skid:false,dt,weather:currentWeather,elapsed:0,raceState:'countdown',finishAge:0});
    if(parked||formClock>120){endFormation(parked);return;}
    raf=requestAnimationFrame(formationFrame);
  }
  function endFormation(clean){
    formation=false;raceDistance=0;physics.speed=0;physics.playerX=0;opponents.finishFormation();
    rcEvent('formation',clean?'FORMATION LAP COMPLETE — CARS ON THE GRID':'FORMATION LAP ENDED — CARS RESET TO THE GRID');
    renderer.render({position:0,playerX:0,speed:0,offRoad:false,running:false,opponents:opponents.drivers.map(d=>({...d,relativeDistance:d.distance})),weather:currentWeather,elapsed:0,raceState:'countdown',dt:1/60});
    beginLights();updateHud();
  }
  // ---- Five-light start: random hold, jump-start detection, AI false starts. ----
  function beginLights(){
    const held=input.has('accelerate');raceStartGate.begin();input.clear();steerAxis=0;
    const countdown=document.querySelector('#countdown');countdown.hidden=false;countdown.classList.add('active');countdown.dataset.lit='0';countdown.textContent='';
    let count=5,hold=0;startLights=0;armJump=!held;
    countdownTimer=setInterval(()=>{count--;
      if(count>0){startLights=5-count;countdown.dataset.lit=String(startLights);countdown.setAttribute('aria-label',String(startLights)+' of 5 start lights');}
      else if(count===0){startLights=5;countdown.dataset.lit='5';countdown.setAttribute('aria-label','5 of 5 start lights — wait for lights out');hold=1+Math.floor(Math.random()*3);}
      else if(hold>1&&regsOn){hold--;}
      else{
        clearInterval(countdownTimer);
        countdown.dataset.lit='0';countdown.textContent='GO!';countdown.setAttribute('aria-label','Lights out, go');
        setTimeout(()=>{if(state==='running'){countdown.textContent='';countdown.removeAttribute('aria-label');countdown.classList.remove('active');countdown.hidden=true;}},650);
        input.clear();steerAxis=0;raceStartGate.release();state='running';formation=false;
        if(regsOn){raceLog.add('start','LIGHTS OUT',{});notify('LIGHTS OUT — RACE ON!');
          if(jumpStart)penalise(5,'JUMP START');
          for(const d of opponents.drivers)if(Math.random()<.02)opponents.awardDriveThrough(d.id,'JUMP START',1);}
        else notify('RACE ON — FIND YOUR LINE!');
        last=performance.now();raf=requestAnimationFrame(frame);
      }},650);
  }
  function togglePause(){
    if(state==='running'&&!pitPhase){state='paused';cancelAnimationFrame(raf);input.clear();steerAxis=0;notify('PAUSED — PRESS ESC OR ▶ TO RESUME');updateHud();callbacks.onPause?.(true);}
    else if(state==='paused'){state='running';last=performance.now();notify('RACE RESUMED');raf=requestAnimationFrame(frame);callbacks.onPause?.(false);}
  }
  // Regulation speed ceiling: lowered smoothly, and a little above the limit so over-speeding is a real, penalised choice.
  function effectiveCap(dt){
    if(rcSnap.cap==null)return null;
    const target=rcSnap.cap===0?0:rcSnap.cap+45;
    return Math.max(target,physics.speed-(rcSnap.cap===0?95:70)*dt);
  }
  function frame(now){
    if(state!=='running')return;
    const dt=Math.min((now-last)/1000,.1);last=now;if(!(regsOn&&rcSnap.suspended)){elapsed+=dt*1000;lapElapsed+=dt*1000;sectorElapsed+=dt*1000;}
    currentWeather=weatherSystem.update(dt);
    if(regsOn){raceClock+=dt;flagFlash=Math.max(0,flagFlash-dt*1.5);
      const field=opponents.drivers.filter(d=>!d.retired);
      const leaderDist=Math.max(raceDistance,...field.map(d=>d.distance));
      raceControl.update(dt,{leaderLap:Math.floor(leaderDist/circuit.lapDistance)+1,rain:currentWeather.rain});
      rcSnap=raceControl.snapshot();handleRaceControl(dt);rcSnap=raceControl.snapshot();
      neutralAge=rcSnap.neutralised?neutralAge+dt:0;
      currentWeather={...currentWeather,yellowFlag:rcSnap.yellow||rcSnap.doubleYellow,safetyCar:rcSnap.safetyCar||rcSnap.vsc};lastYellow=currentWeather.yellowFlag;lastSafetyCar=currentWeather.safetyCar;
    }
    if(currentWeather.yellowFlag!==lastYellow){lastYellow=currentWeather.yellowFlag;notify(lastYellow?'YELLOW FLAG — REDUCE SPEED, NO OVERTAKING':'GREEN FLAG — RACING RESUMES');}
    if(currentWeather.safetyCar!==lastSafetyCar){lastSafetyCar=currentWeather.safetyCar;notify(lastSafetyCar?'SAFETY CAR DEPLOYED — HOLD POSITION':'SAFETY CAR IN — RACE RESUMES');}
    const evolutionFrozen=regsOn&&rcSnap.suspended;
    const trackState=trackEvolution.update(dt,currentWeather,1+opponents.drivers.length,{frozen:evolutionFrozen});
    if(!evolutionFrozen&&!formation&&raceDistance>=0){
      // Rubber is laid where the cars actually run: the player and every running AI car on the road (not in the pit lane).
      const L=circuit.lapDistance,rain=currentWeather.rain||0;
      if(!pitPhase)trackEvolution.record((raceDistance%L)/L,physics.playerX,physics.speed,dt,rain);
      for(const d of opponents.drivers)if(!d.retired&&!d.pitTimer&&d.distance>=0)trackEvolution.record((d.distance%L)/L,(d.currentLane??d.lane??0),d.speed,dt,rain);
    }
    currentWeather={...currentWeather,trackEvolution};
    weatherAccumulator+=dt;
    if(weatherAccumulator>=.1){weatherAccumulator%=.1;callbacks.onWeather?.({...currentWeather,track:trackState});}
    const previousLapIndex=Math.floor(raceDistance/circuit.lapDistance),previousSpeed=physics.speed;
    const progress=(raceDistance%circuit.lapDistance)/circuit.lapDistance,curve=circuit.curveAt(progress);
    if(pitPhase==='service'){
      physics.speed=0;physics.rpm=850;physics.update(0,new Set(),0,0);physics.speed=0;physics.rpm=850;pitTimer-=dt;
      if(pitTimer<=0){physics.applyPitService(pitPlan.compound,pitPlan.fuelTarget,pitPlan.repair);pitPhase='exit';pitTimer=circuit.pit.exitTime;callbacks.onPitService?.(false);notify('PIT SERVICE COMPLETE — RELEASED');}
    } else {
      physics.update(dt,pitPhase==='entry'?new Set():input,curve,pitPhase==='entry'?0:steerAxis,{pitLimiter:pitPhase==='entry'||pitPhase==='exit',yellowFlag:currentWeather.yellowFlag,safetyCar:currentWeather.safetyCar,speedCap:regsOn?effectiveCap(dt):null,ambient:currentWeather.temperature,weatherGrip:currentWeather.grip,weatherWear:currentWeather.wear,trackGrip:trackEvolution.sample(progress,physics.playerX).grip,draft:slipstream(),circuit:circuitPhysics(progress),mechanicalFrozen:regsOn&&(rcSnap.mode==='red'||rcSnap.mode==='restart')});
      for(const e of physics.vehicle.drainEvents())announceComponent(e);
      const driftEvents=physics.consumeDriftEvents();if(driftEvents.banked)notify('DRIFT +'+driftEvents.banked+' PTS');if(driftEvents.spin)notify('SPIN — LIFT OFF AND COUNTER-STEER EARLIER');
      if(pitPhase==='entry'){pitTimer-=dt;if(pitTimer<=0&&pitPlan?.driveThrough){penalties.serveDriveThrough();pitPhase='exit';pitTimer=circuit.pit.exitTime;rcEvent('penalty','DRIVE-THROUGH SERVED',{});callbacks.onPenalty?.(penalties.summary());}else if(pitTimer<=0){pitPhase='service';pitTimer=4.2*(physics.carConfig?.rd?.pitService??1);physics.speed=0;callbacks.onPitService?.(true);notify('CAR IN PIT BOX — CREW AT WORK');}}
      else if(pitPhase==='exit'){pitTimer-=dt;if(pitTimer<=0){pitPhase=null;pitPlan=null;notify('PIT EXIT — BACK TO RACING');}}
      // While suspended the car may only roll to a stop: that roll can never complete a lap (no lap or finish progress under a red flag).
      {const next=raceDistance+physics.speed/3.6*dt;raceDistance=regsOn&&(rcSnap.mode==='red'||rcSnap.mode==='restart')&&Math.floor(next/circuit.lapDistance)>Math.floor(raceDistance/circuit.lapDistance)?Math.floor(next/circuit.lapDistance)*circuit.lapDistance-.5:next;}
    }
    opponents.update(dt,raceDistance,circuit.curveAt,{...currentWeather,totalLaps:sessionLaps,playerLane:physics.playerX,raceControl:regsOn?rcSnap:null,raceElapsed:raceClock,retirements:regsOn});
    if(physics.speed>=25)playerHasLaunched=true;
    impactPulse=Math.max(0,impactPulse-dt*3.8);
    // Only genuine vehicle-footprint overlap can trigger a physical impact.
    // The detector ignores ghosts and latches each encounter until separation.
    if(playerHasLaunched&&!pitPhase){
      const rival=collisionDetector.update(raceDistance,physics.playerX,opponents.drivers);
      if(rival){
        const closingSpeed=Math.abs(physics.speed-(Number(rival.speed)||0));
        const severity=Math.min(1,Math.max(.2,.25+closingSpeed/160+Math.abs(physics.lateralVelocity)*.12));
        physics.impact(physics.playerX<=(rival.currentLane??rival.lane)?-1:1,severity);opponents.applyDamage(rival.id,8*severity);
        impactPulse=1;
        renderer.triggerImpact?.();
        notify('CONTACT — MOMENTUM LOST');
        if(regsOn){
          // Only a genuine high-speed crash is a race-control matter; standing-start jostling and nudges are not.
          if(raceClock>4&&closingSpeed>50)raceControl.reportIncident({severity:closingSpeed>140?SEVERITY.SEVERE:closingSpeed>90?SEVERITY.SERIOUS:SEVERITY.MINOR,carId:rival.id,reason:'CONTACT'});
          collisionCooldown=Math.max(0,collisionCooldown);
          if(collisionCooldown===0&&rival.distance>raceDistance&&closingSpeed>30){
            collisionCooldown=20;atFaultCollisions++;
            if(atFaultCollisions>=2){penalties.addDriveThrough('CAUSING A COLLISION',lap);rcEvent('penalty','DRIVE-THROUGH PENALTY — CAUSING A COLLISION',{reason:'CAUSING A COLLISION'});callbacks.onPenalty?.(penalties.summary());flagFlash=1;}
            else penalise(5,'CAUSING A COLLISION');
          }
        }
      }
    } else {
      collisionDetector.update(raceDistance,physics.playerX,opponents.drivers);
    }
    if(regsOn&&playerHasLaunched){
      collisionCooldown=Math.max(0,collisionCooldown-dt);overtakeCooldown=Math.max(0,overtakeCooldown-dt);
      if(!pitPhase&&!rcSnap.suspended){
        const tl=trackLimits.update(dt,physics.playerX);
        if(tl?.type==='warning')rcEvent('trackLimits','TRACK LIMITS — WARNING '+tl.warning+'/3',{warning:tl.warning});
        else if(tl?.type==='penalty')penalise(tl.seconds,'TRACK LIMITS (3 VIOLATIONS)');
        if(rcSnap.neutralised&&neutralAge>4&&rcSnap.cap>0){
          const sp=speedingMonitor.update(dt,physics.speed,rcSnap.cap);
          if(sp){speedingOffences++;if(speedingOffences>=2){penalties.addDriveThrough(sp.reason,lap);rcEvent('penalty','DRIVE-THROUGH PENALTY — '+sp.reason,{reason:sp.reason});callbacks.onPenalty?.(penalties.summary());flagFlash=1;}else penalise(sp.seconds,sp.reason);}
        } else speedingMonitor.update(dt,0,null);
        const ot=detectOvertakes(overtakeSigns,raceDistance,opponents.drivers.filter(d=>!d.retired&&d.pitTimer===0).map(d=>({id:d.id,distance:d.distance})));
        overtakeSigns=ot.signs;
        if(ot.passed.length&&!rcSnap.overtaking&&neutralAge>2&&overtakeCooldown===0){
          overtakeCooldown=6;
          if(rcSnap.mode==='yellow'&&!overtakeWarned){overtakeWarned=true;notify('NO OVERTAKING UNDER YELLOW — WARNING');}
          else penalise(5,'OVERTAKING UNDER '+rcSnap.label);
        }
      }
    }
    // A mechanical failure retires the car wherever it is (on the grid, in the pit lane or racing) — never while the race is suspended.
    if(rcSnap.mode!=='red'&&rcSnap.mode!=='restart'){
      // Failures are progressive (warning -> critical -> failed) and driven by the car's actual condition.
      const failure=physics.vehicle.failure||(physics.damage>=100?{part:'suspension',reason:'SUSPENSION DAMAGE',severity:2}:null);
      if(failure){raceControl.reportIncident({severity:Math.min(3,failure.severity||2),carId:'player',reason:'YOU — '+failure.reason});retirePlayer(failure.reason);}
    }
    const currentLapIndex=Math.floor(raceDistance/circuit.lapDistance),lapProgress=(raceDistance%circuit.lapDistance)/circuit.lapDistance;
    const currentSector=circuit.sectorAt(lapProgress);
    if(currentSector!==sector){notify('SECTOR '+sector+' COMPLETE — '+formatTime(sectorElapsed));callbacks.onSector?.({sector:'S'+sector,time:sectorElapsed});sector=currentSector;sectorElapsed=0;}
    if(currentLapIndex>previousLapIndex){lastLap=lapElapsed;bestLap=bestLap===null?lastLap:Math.min(bestLap,lastLap);if(regsOn)for(const c of penalties.onLapCompleted(currentLapIndex+1)){rcEvent('penalty','DRIVE-THROUGH NOT SERVED — +'+c.seconds+'S',{seconds:c.seconds});callbacks.onPenalty?.(penalties.summary());}lapElapsed=0;sector=1;sectorElapsed=0;notify('LAP '+(currentLapIndex+1)+' — '+formatTime(lastLap));}
    const sessionDistance=circuit.lapDistance*sessionLaps;
    // The race can never be completed while it is suspended (red flag / restart): the car is held on the line until racing resumes.
    if(regsOn&&(rcSnap.mode==='red'||rcSnap.mode==='restart')&&raceDistance>=sessionDistance){raceDistance=sessionDistance-.5;physics.speed=0;}
    if(raceDistance>=sessionDistance){raceDistance=sessionDistance;state='finished';finishTimestamp=performance.now();physics.speed=0;pitPhase=null;callbacks.onPitService?.(false);notify(sessionType==='practice'?'PRACTICE COMPLETE':sessionType==='qualifying'?'QUALIFYING COMPLETE':'CHEQUERED FLAG — RACE COMPLETE!');
      if(!finishNotified){finishNotified=true;callbacks.onFinish?.(finishPayload());}}
    lap=Math.max(1,Math.min(sessionLaps,Math.floor(raceDistance/circuit.lapDistance)+1));  // a car on the grid is still on lap 1
    const rivalCars=opponents.drivers.filter(d=>!d.parked).map(d=>({...d,relativeDistance:d.distance-raceDistance}));
    if(regsOn&&rcSnap.safetyCar){const lead=Math.max(raceDistance,...opponents.drivers.filter(d=>!d.retired).map(d=>d.distance));rivalCars.push({id:'safety-car',name:'SAFETY CAR',color:'#ff9a1f',lane:0,currentLane:0,targetLane:0,speed:Math.min(125,rcSnap.cap||125),distance:lead+34,relativeDistance:lead+34-raceDistance,ghost:true});}
    if(physics.gear!==lastGear){lastGear=physics.gear;shiftAt=now;}
    const steerCommand=Math.max(-1,Math.min(1,(input.has('right')?1:0)-(input.has('left')?1:0)+steerAxis));
    renderer.render({steer:steerCommand,braking:input.has('brake'),accelerating:input.has('accelerate'),shiftAge:now-shiftAt,driftAngle:physics.driftAngle,position:raceDistance/circuit.lapDistance,playerX:physics.playerX,speed:physics.speed,speedDelta:(physics.speed-previousSpeed)/Math.max(dt,.001),lateralVelocity:physics.lateralVelocity,offRoad:physics.offRoad,running:state==='running',opponents:rivalCars,cameraShake:impactPulse>0?Math.sin(now*.05)*impactPulse*3:0,playerColor,skid:Math.abs(physics.lateralVelocity)>.42,dt,weather:currentWeather,elapsed,raceState:state,finishAge:state==='finished'&&finishTimestamp?Math.max(0,(now-finishTimestamp)/1000):0});
    hudAccumulator+=dt;
    if(hudAccumulator>=.05||state!=='running'){hudAccumulator%=.05;updateHud();}
    if(state==='running')raf=requestAnimationFrame(frame);else if(state==='finished')raf=requestAnimationFrame(idleFrame);
  }
  function idleFrame(now){if(state==='running'||state==='countdown')return;const finishAge=state==='finished'&&finishTimestamp?Math.max(0,(now-finishTimestamp)/1000):0;renderer.render({position:state==='finished'?raceDistance/circuit.lapDistance:now/1000*(formation?.045:.012),playerX:state==='finished'?physics.playerX:0,speed:0,offRoad:state==='finished'?physics.offRoad:false,running:false,opponents:[],weather:currentWeather,elapsed,raceState:state,finishAge,dt:1/60});raf=requestAnimationFrame(idleFrame);}
  function init(){opponents.reset(10);renderer.resize();renderer.render({position:0,playerX:0,speed:0,offRoad:false,running:false,opponents:[]});updateHud();raf=requestAnimationFrame(idleFrame);}
  return {init,start,setCircuit,getCircuit:()=>circuit,isRunning:()=>state==="running"||state==="countdown",setInput,setSteerAxis,togglePause,requestPit,requestDriveThrough,getRaceLog:()=>raceLog.entries(),__debug:{setLapCap:n=>{lapCap=Math.max(1,Math.min(40,Math.round(Number(n)||10)));},raceControl,penalties,opponents,physics,reportIncident:i=>raceControl.reportIncident(i),getRaceDistance:()=>raceDistance,setRaceDistance:v=>{raceDistance=v;},isFormation:()=>formation},setRoster:entries=>opponents.setRoster(entries),setCarConfig:config=>{physics.setCarConfig(config);playerColor=config?.color||'#df3039';},getState:()=>state,getPitPhase:()=>pitPhase};
}
