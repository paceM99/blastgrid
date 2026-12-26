import type { Island, SeaMapPreset } from './types';

export const SHIP_FIXED_DT = 1 / 60;

// Ocean arena size
export const ARENA_RADIUS = 44;

// Ship physical dimensions & sailing feel
export const SHIP_HALF_LENGTH = 2.95;
export const SHIP_HALF_WIDTH = 1.45;
export const SHIP_COLLISION_RADIUS = 2.25;
export const SHIP_MAX_HP = 100;

export const SHIP_MAX_SPEED = 11.2;
export const SHIP_MAX_REVERSE = -4.6;
export const SHIP_ACCEL = 11.5;
export const SHIP_DRAG = 1.95;
export const SHIP_TURN_RATE = 1.55; // rad/s

// Cannon turret & basketball-arc physics
export const TURRET_TURN_SPEED = 1.85; // rad/s
export const LOFT_MIN_RAD = (48 * Math.PI) / 180; // Always a distinct high basketball curve!
export const LOFT_MAX_RAD = (72 * Math.PI) / 180; // Rainbow skyhook arc!
export const LOFT_DEFAULT_RAD = (61 * Math.PI) / 180;
export const LOFT_ADJUST_SPEED = 0.65; // rad/s

// Gravity & launch speed curve (tuned for juicy ~1.8s–3.1s basketball hang-time)
export const BALL_GRAVITY = 24.5;
export const BALL_MIN_SPEED = 14.5;
export const BALL_MAX_SPEED = 36.5;
export const CANNON_MUZZLE_Y = 2.35;

// Golf-style oscillating power meter
export const GOLF_POWER_MIN = 0.12;
export const GOLF_POWER_MAX = 1.0;
export const GOLF_SWEEP_RATE = 0.92; // Full bar sweep in ~0.95s, then smooth bounce back!
export const CANNON_RELOAD_TIME = 1.15;

// Damage values (3 direct hits or 2 bullseyes sink a ship!)
export const DMG_BULLSEYE = 50;
export const DMG_DIRECT = 34;
export const DMG_SPLASH = 14;
export const SPLASH_DAMAGE_RADIUS = 4.6;
export const NEAR_MISS_RADIUS = 6.5;

// Timers
export const SHIP_COUNTDOWN_DURATION = 2.4;
export const SHIP_ROUND_OVER_DURATION = 3.2;
export const SHIP_DOUBLE_SINK_GRACE = 0.35;

export interface SeaMapConfig {
  label: string;
  desc: string;
  roundDuration: number;
  windMin: number;
  windMax: number;
  waveAmp: number;
  skyTheme: 'day' | 'reef' | 'sunset';
  islands: Island[];
}

export const SEA_MAPS: Record<SeaMapPreset, SeaMapConfig> = {
  cove: {
    label: 'Azure Cove',
    desc: 'Calm turquoise water, gentle breeze & open sightlines',
    roundDuration: 150,
    windMin: 0.4,
    windMax: 1.4,
    waveAmp: 0.36,
    skyTheme: 'day',
    islands: [
      { x: -13, z: -10, radius: 4.5, height: 5.5, seed: 11 },
      { x: 13, z: 10, radius: 4.5, height: 5.5, seed: 23 },
    ],
  },
  reefs: {
    label: 'Twin Reefs',
    desc: 'Central sea-stacks — arc high basketball lobs over the rocks!',
    roundDuration: 165,
    windMin: 0.8,
    windMax: 2.2,
    waveAmp: 0.44,
    skyTheme: 'reef',
    islands: [
      { x: 0, z: -9.5, radius: 5.4, height: 8.6, seed: 31 },
      { x: 0, z: 9.5, radius: 5.4, height: 8.6, seed: 47 },
      { x: -18, z: 14, radius: 3.8, height: 4.8, seed: 53 },
      { x: 18, z: -14, radius: 3.8, height: 4.8, seed: 67 },
    ],
  },
  squall: {
    label: 'Sunset Squall',
    desc: 'Golden storm swells & brisk crosswinds that bend high arcs',
    roundDuration: 150,
    windMin: 2.0,
    windMax: 3.6,
    waveAmp: 0.62,
    skyTheme: 'sunset',
    islands: [
      { x: 0, z: 0, radius: 5.0, height: 9.2, seed: 79 },
      { x: -16, z: -14, radius: 3.4, height: 4.5, seed: 83 },
      { x: 16, z: 14, radius: 3.4, height: 4.5, seed: 97 },
    ],
  },
};

/**
 * Shared ocean wave height formula used by BOTH CPU ship buoyancy AND
 * the Three.js GLSL ocean vertex shader so ships float accurately on the water!
 */
export function sampleOceanHeight(x: number, z: number, time: number, amp = 0.42): number {
  const w1 = Math.sin(x * 0.16 + time * 1.35) * 0.48;
  const w2 = Math.cos(z * 0.19 - time * 1.12) * 0.34;
  const w3 = Math.sin((x * 0.11 + z * 0.13) + time * 1.85) * 0.22;
  return (w1 + w2 + w3) * amp;
}
