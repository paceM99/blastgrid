export const enum TileType {
  Empty = 0,
  Wall = 1,
  Crate = 2,
  Armored = 3,
  ArmoredCracked = 4,
  SuddenWall = 5,
}

export type PowerUpType = 'bomb' | 'range' | 'power' | 'fuse' | 'speed' | 'kick';

export type ArenaPreset = 'classic' | 'fortress' | 'blitz';

export type AiDifficulty = 'chill' | 'sharp' | 'ruthless';

export type GameMode = 'demo' | 'online' | 'local' | 'bot';

export type FacingDir = 'down' | 'up' | 'left' | 'right';

export type MatchPhase =
  | 'countdown'
  | 'playing'
  | 'round_over'
  | 'match_over';

export interface PlayerInput {
  dx: number; // -1, 0, 1
  dy: number; // -1, 0, 1
  placeBomb: boolean;
  seq?: number;
}

export interface PlayerStats {
  bombsLaid: number;
  cratesBroken: number;
  powerUpsCollected: number;
  maxChain: number;
}

export interface Player {
  id: 0 | 1;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: FacingDir;
  walkPhase: number;
  alive: boolean;
  deathTimer: number;
  maxBombs: number;
  blastRange: number;
  blastPower: number; // 0 = normal, 1+ = stronger (crushes armor in 1 hit + pierces crates)
  fuseLevel: number;  // 0..4 = faster explosions
  speedLevel: number; // 0..4 = faster movement
  hasKick: boolean;
  wins: number;
  stats: PlayerStats;
}

export interface Bomb {
  id: number;
  ownerId: 0 | 1;
  col: number;
  row: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fuse: number;
  maxFuse: number;
  range: number;
  power: number;
  fastLevel: number;
  passableBy: number[];
  chainDepth: number;
}

export type BlastAxis = 'center' | 'horiz' | 'vert';

export interface BlastCell {
  col: number;
  row: number;
  axis: BlastAxis;
  endDir: FacingDir | null;
  dist: number;
}

export interface Blast {
  id: number;
  ownerId: 0 | 1;
  originCol: number;
  originRow: number;
  cells: BlastCell[];
  power: number;
  fastLevel: number;
  timer: number;
  duration: number;
  chainDepth: number;
}

export interface PowerUpItem {
  id: number;
  type: PowerUpType;
  col: number;
  row: number;
  age: number;
  immuneTimer: number;
}

export interface SuddenDeathState {
  active: boolean;
  index: number;
  nextTimer: number;
  warningCol: number;
  warningRow: number;
}

export interface MatchConfig {
  arena: ArenaPreset;
  winsToTake: number;
  aiDifficulty: AiDifficulty;
  p1Name: string;
  p2Name: string;
}

export type GameEvent =
  | { type: 'bomb_place'; x: number; y: number; ownerId: 0 | 1; power: number; fastLevel: number }
  | { type: 'bomb_kick'; x: number; y: number }
  | { type: 'explosion'; col: number; row: number; range: number; power: number; fastLevel: number; chainDepth: number; cells: { col: number; row: number }[] }
  | { type: 'crate_break'; col: number; row: number; armored: boolean; powerUp?: PowerUpType }
  | { type: 'armor_crack'; col: number; row: number }
  | { type: 'pickup'; playerId: 0 | 1; powerUp: PowerUpType; col: number; row: number }
  | { type: 'powerup_burn'; col: number; row: number }
  | { type: 'player_ko'; playerId: 0 | 1; x: number; y: number }
  | { type: 'sudden_start' }
  | { type: 'sudden_block'; col: number; row: number }
  | { type: 'countdown'; step: number } // 3, 2, 1, 0(GO)
  | { type: 'round_end'; winnerId: 0 | 1 | -1 }
  | { type: 'match_end'; winnerId: 0 | 1 };

export interface GameState {
  tick: number;
  time: number;
  round: number;
  phase: MatchPhase;
  phaseTimer: number;
  roundTimer: number;
  roundDuration: number;
  lastRoundWinner: 0 | 1 | -1; // -1 = draw
  matchWinner: 0 | 1 | -1;
  config: MatchConfig;
  cols: number;
  rows: number;
  tiles: number[]; // length cols * rows
  hiddenPowerUps: Record<number, PowerUpType>;
  players: [Player, Player];
  bombs: Bomb[];
  blasts: Blast[];
  powerUps: PowerUpItem[];
  suddenDeath: SuddenDeathState;
  nextEntityId: number;
  pendingDeathTimer: number;
  countdownLastStep: number;
}

/** Compact wire snapshot sent from host -> guest over WebRTC */
export interface WireSnapshot {
  t: number; // tick
  tm: number; // time
  rd: number; // round
  ph: MatchPhase;
  pt: number; // phaseTimer
  rt: number; // roundTimer
  rdur: number; // roundDuration
  lrw: 0 | 1 | -1;
  mw: 0 | 1 | -1;
  tiles: number[];
  p: [
    {
      n: string;
      x: number;
      y: number;
      vx: number;
      vy: number;
      f: FacingDir;
      wp: number;
      a: boolean;
      dt: number;
      mb: number;
      br: number;
      bp: number;
      fl: number;
      sl: number;
      hk: boolean;
      w: number;
      st: PlayerStats;
    },
    {
      n: string;
      x: number;
      y: number;
      vx: number;
      vy: number;
      f: FacingDir;
      wp: number;
      a: boolean;
      dt: number;
      mb: number;
      br: number;
      bp: number;
      fl: number;
      sl: number;
      hk: boolean;
      w: number;
      st: PlayerStats;
    },
  ];
  b: Array<{
    id: number;
    o: 0 | 1;
    c: number;
    r: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    f: number;
    mf: number;
    rg: number;
    pw: number;
    fl: number;
    pb: number[];
    cd: number;
  }>;
  bl: Array<{
    id: number;
    o: 0 | 1;
    oc: number;
    or: number;
    cs: BlastCell[];
    pw: number;
    fl: number;
    t: number;
    d: number;
    cd: number;
  }>;
  pu: Array<{
    id: number;
    tp: PowerUpType;
    c: number;
    r: number;
    ag: number;
    im: number;
  }>;
  sd: SuddenDeathState;
  ackSeq?: number;
}
