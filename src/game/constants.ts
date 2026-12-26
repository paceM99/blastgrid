import type { ArenaPreset, PowerUpType } from './types';

export const GRID_COLS = 13;
export const GRID_ROWS = 11;

export const FIXED_DT = 1 / 60;

// Player physics tuning
export const PLAYER_HALF = 0.35;
export const PLAYER_HURT_RADIUS = 0.29;
export const CORNER_ASSIST_THRESHOLD = 0.42;

// Stat progression curves
export const MAX_BOMBS_CAP = 8;
export const MAX_RANGE_CAP = 9;
export const MAX_POWER_CAP = 3;
export const MAX_FUSE_LEVEL = 4;
export const MAX_SPEED_LEVEL = 4;

// Movement speed (tiles/sec) indexed by speedLevel (0..4)
export const SPEED_CURVE = [4.35, 4.95, 5.55, 6.15, 6.75] as const;

// Bomb fuse duration (seconds) indexed by fuseLevel (0..4) — "faster explosions"
export const FUSE_CURVE = [2.35, 1.85, 1.45, 1.15, 0.90] as const;

// Blast active visual duration (seconds) indexed by fuseLevel (0..4) — snappier blasts!
export const BLAST_DURATION_CURVE = [0.52, 0.48, 0.44, 0.40, 0.36] as const;

// Bomb kick slide speed (tiles/sec)
export const BOMB_KICK_SPEED = 10.5;

// Chain reaction cascade delay (seconds)
export const CHAIN_TRIGGER_DELAY = 0.055;

// Sudden Death timing
export const HURRY_UP_THRESHOLD = 30;
export const SUDDEN_BLOCK_INTERVAL = 0.50;

// Phase timers
export const COUNTDOWN_DURATION = 2.4;
export const ROUND_OVER_DURATION = 2.5;
export const DOUBLE_KO_GRACE = 0.14;

export interface ArenaPresetConfig {
  label: string;
  roundDuration: number;
  crateDensity: number;
  armoredRatio: number;
  dropChance: number;
  armoredDropChance: number;
  startingBombs: number;
  startingRange: number;
}

export const ARENA_PRESETS: Record<ArenaPreset, ArenaPresetConfig> = {
  classic: {
    label: 'Classic Grid',
    roundDuration: 120,
    crateDensity: 0.78,
    armoredRatio: 0.15,
    dropChance: 0.46,
    armoredDropChance: 0.78,
    startingBombs: 1,
    startingRange: 2,
  },
  fortress: {
    label: 'Iron Fortress',
    roundDuration: 135,
    crateDensity: 0.84,
    armoredRatio: 0.42,
    dropChance: 0.50,
    armoredDropChance: 0.82,
    startingBombs: 2,
    startingRange: 2,
  },
  blitz: {
    label: 'Hyper Blitz',
    roundDuration: 90,
    crateDensity: 0.66,
    armoredRatio: 0.12,
    dropChance: 0.64,
    armoredDropChance: 0.90,
    startingBombs: 2,
    startingRange: 3,
  },
};

export interface PowerUpMeta {
  type: PowerUpType;
  label: string;
  shortLabel: string;
  desc: string;
  color: string;
  weight: number;
}

export const POWERUP_META: Record<PowerUpType, PowerUpMeta> = {
  bomb: {
    type: 'bomb',
    label: '+1 BOMB',
    shortLabel: 'BOMB',
    desc: 'Lay more bombs at once',
    color: '#38bdf8',
    weight: 26,
  },
  range: {
    type: 'range',
    label: 'LARGER BLAST',
    shortLabel: 'RANGE',
    desc: 'Extends explosion reach',
    color: '#f97316',
    weight: 26,
  },
  power: {
    type: 'power',
    label: 'POWER FLAME',
    shortLabel: 'POWER',
    desc: 'Pierces crates & one-shots armor',
    color: '#d946ef',
    weight: 16,
  },
  fuse: {
    type: 'fuse',
    label: 'TURBO FUSE',
    shortLabel: 'FAST',
    desc: 'Faster bomb detonation',
    color: '#facc15',
    weight: 16,
  },
  speed: {
    type: 'speed',
    label: 'SWIFT BOOTS',
    shortLabel: 'SPEED',
    desc: 'Run faster across tiles',
    color: '#34d399',
    weight: 12,
  },
  kick: {
    type: 'kick',
    label: 'BOMB KICK',
    shortLabel: 'KICK',
    desc: 'Slide bombs down corridors',
    color: '#60a5fa',
    weight: 8,
  },
};

export const POWERUP_LIST: PowerUpType[] = ['bomb', 'range', 'power', 'fuse', 'speed', 'kick'];
