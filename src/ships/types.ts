export type SeaMapPreset = 'cove' | 'reefs' | 'squall';

export type ShipAiDifficulty = 'chill' | 'sharp' | 'ruthless';

export type ShipPhase = 'countdown' | 'playing' | 'round_over' | 'match_over';

export interface Island {
  x: number;
  z: number;
  radius: number;
  height: number;
  seed: number;
}

export interface ShipInput {
  throttle: number; // -1..1 (S / W)
  steer: number;    // -1..1 (A / D)
  aimTurn: number;  // -1..1 (rotate turret left / right)
  loftAdj: number;  // -1..1 (lower / raise basketball arc angle)
  chargeHeld: boolean; // Hold Space/Enter to sweep golf power gauge; release to fire!
  seq?: number;
}

export interface ShipStats {
  shotsFired: number;
  directHits: number;
  bullseyes: number;
  splashHits: number;
  damageDealt: number;
}

export interface Ship {
  id: 0 | 1;
  name: string;
  x: number;
  z: number;
  heading: number; // radians; 0 = +Z, Math.PI/2 = +X
  speed: number;
  angularVel: number;
  rollImpulse: number; // extra rock angle from nearby splashes/hits
  aimYaw: number;      // world-space turret yaw radians (independent of hull or relative? World-space makes aiming super steady while turning!)
  loftAngle: number;   // radians: 0.84 rad (~48°) to 1.24 rad (~71°), default 1.06 rad (~61°) basketball rainbow!
  hp: number;
  maxHp: number;
  alive: boolean;
  sinkProgress: number; // 0 = floating, 0..1 = tilting & sinking into water
  reloadTimer: number;
  recoil: number; // 0..1 visual cannon barrel kickback
  // Golf-style oscillating power meter state
  charging: boolean;
  chargePower: number; // 0.15 .. 1.0
  chargeDir: 1 | -1;
  lastShotPower: number;
  wins: number;
  stats: ShipStats;
}

export interface Cannonball {
  id: number;
  ownerId: 0 | 1;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  power: number;
  loft: number;
  predictedX: number;
  predictedZ: number;
}

export interface WindState {
  dirX: number; // unit vector X
  dirZ: number; // unit vector Z
  strength: number; // horizontal accel units/s^2
  angle: number;
}

export interface ShipMatchConfig {
  map: SeaMapPreset;
  winsToTake: number;
  aiDifficulty: ShipAiDifficulty;
  p1Name: string;
  p2Name: string;
}

export type ShipEvent =
  | { type: 'fire'; ownerId: 0 | 1; x: number; y: number; z: number; yaw: number; power: number }
  | { type: 'splash'; x: number; z: number; strength: number; nearMiss: boolean }
  | { type: 'island_hit'; x: number; y: number; z: number }
  | { type: 'ship_hit'; targetId: 0 | 1; attackerId: 0 | 1; x: number; y: number; z: number; damage: number; kind: 'bullseye' | 'direct' | 'splash' }
  | { type: 'ship_sink'; targetId: 0 | 1; x: number; z: number }
  | { type: 'countdown'; step: number }
  | { type: 'round_end'; winnerId: 0 | 1 | -1 }
  | { type: 'match_end'; winnerId: 0 | 1 };

export interface ShipGameState {
  tick: number;
  time: number;
  round: number;
  phase: ShipPhase;
  phaseTimer: number;
  roundTimer: number;
  roundDuration: number;
  lastRoundWinner: 0 | 1 | -1;
  matchWinner: 0 | 1 | -1;
  config: ShipMatchConfig;
  arenaRadius: number;
  islands: Island[];
  wind: WindState;
  ships: [Ship, Ship];
  balls: Cannonball[];
  nextEntityId: number;
  pendingSinkTimer: number;
  countdownLastStep: number;
}

export interface ShipWireSnapshot {
  t: number;
  tm: number;
  rd: number;
  ph: ShipPhase;
  pt: number;
  rt: number;
  rdur: number;
  lrw: 0 | 1 | -1;
  mw: 0 | 1 | -1;
  ar: number;
  isl: Island[];
  w: WindState;
  s: [
    {
      n: string;
      x: number;
      z: number;
      h: number;
      sp: number;
      av: number;
      ri: number;
      ay: number;
      la: number;
      hp: number;
      mhp: number;
      a: boolean;
      sk: number;
      rl: number;
      rc: number;
      ch: boolean;
      cp: number;
      cd: 1 | -1;
      lp: number;
      w: number;
      st: ShipStats;
    },
    {
      n: string;
      x: number;
      z: number;
      h: number;
      sp: number;
      av: number;
      ri: number;
      ay: number;
      la: number;
      hp: number;
      mhp: number;
      a: boolean;
      sk: number;
      rl: number;
      rc: number;
      ch: boolean;
      cp: number;
      cd: 1 | -1;
      lp: number;
      w: number;
      st: ShipStats;
    },
  ];
  b: Array<{
    id: number;
    o: 0 | 1;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    ag: number;
    pw: number;
    lf: number;
    px: number;
    pz: number;
  }>;
}
