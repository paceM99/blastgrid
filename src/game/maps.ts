import {
  ARENA_PRESETS,
  GRID_COLS,
  GRID_ROWS,
  POWERUP_LIST,
  POWERUP_META,
} from './constants';
import { TileType, type ArenaPreset, type PowerUpType } from './types';

/** Deterministic Mulberry32 PRNG so seeded rounds are reproducible */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function tileIndex(col: number, row: number, cols = GRID_COLS): number {
  return row * cols + col;
}

export function isSpawnSafeZone(col: number, row: number): boolean {
  // P1 top-left corner L-shape + extra breathing tile
  if (
    (col === 1 && row === 1) ||
    (col === 2 && row === 1) ||
    (col === 1 && row === 2)
  ) {
    return true;
  }
  // P2 bottom-right corner L-shape
  const maxC = GRID_COLS - 2;
  const maxR = GRID_ROWS - 2;
  if (
    (col === maxC && row === maxR) ||
    (col === maxC - 1 && row === maxR) ||
    (col === maxC && row === maxR - 1)
  ) {
    return true;
  }
  return false;
}

function rollPowerUp(rng: () => number, armored: boolean, arena: ArenaPreset): PowerUpType {
  // Armored crates bias slightly toward Power Flame & Turbo Fuse for high reward
  let total = 0;
  const weights: number[] = POWERUP_LIST.map((tp) => {
    let w = POWERUP_META[tp].weight;
    if (armored && (tp === 'power' || tp === 'fuse')) {
      w *= 1.65;
    }
    if (arena === 'fortress' && tp === 'power') {
      w *= 1.4;
    }
    if (arena === 'blitz' && (tp === 'fuse' || tp === 'speed')) {
      w *= 1.35;
    }
    total += w;
    return w;
  });

  let roll = rng() * total;
  for (let i = 0; i < POWERUP_LIST.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return POWERUP_LIST[i];
  }
  return 'bomb';
}

export interface GeneratedArena {
  tiles: number[];
  hiddenPowerUps: Record<number, PowerUpType>;
}

/**
 * Generates a symmetric 13x11 Bomberman tile map so both players have
 * fair, mirrored access to crates and upgrade opportunities!
 */
export function generateArena(arena: ArenaPreset, seed: number): GeneratedArena {
  const rng = createRng(seed);
  const preset = ARENA_PRESETS[arena];
  const tiles = new Array<number>(GRID_COLS * GRID_ROWS).fill(TileType.Empty);
  const hiddenPowerUps: Record<number, PowerUpType> = {};

  // 1. Place outer walls & checkerboard interior pillars
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const idx = tileIndex(c, r);
      const isBorder = r === 0 || r === GRID_ROWS - 1 || c === 0 || c === GRID_COLS - 1;
      const isPillar = r % 2 === 0 && c % 2 === 0;
      if (isBorder || isPillar) {
        tiles[idx] = TileType.Wall;
      }
    }
  }

  // 2. Place symmetric destructible crates (point-symmetric around arena center)
  // Iterate over upper-left half including center tile
  const centerIdx = tileIndex((GRID_COLS - 1) / 2, (GRID_ROWS - 1) / 2);
  for (let r = 1; r < GRID_ROWS - 1; r++) {
    for (let c = 1; c < GRID_COLS - 1; c++) {
      const idx = tileIndex(c, r);
      if (tiles[idx] !== TileType.Empty) continue;
      if (isSpawnSafeZone(c, r)) continue;

      const mc = GRID_COLS - 1 - c;
      const mr = GRID_ROWS - 1 - r;
      const mirrorIdx = tileIndex(mc, mr);

      // Process each symmetric pair once
      if (idx > mirrorIdx) continue;

      // Guarantee near-spawn starter crates right adjacent to each player's safe zone
      // so both players immediately have something rewarding to blow up on turn 1!
      const isStarterCrate =
        (c === 3 && r === 1) || (c === 1 && r === 3);

      const shouldPlace = isStarterCrate || rng() < preset.crateDensity;
      if (!shouldPlace) continue;

      // Starter crates are always soft crates so players can open up fast
      const isArmored = !isStarterCrate && rng() < preset.armoredRatio;
      const tileType = isArmored ? TileType.Armored : TileType.Crate;

      tiles[idx] = tileType;
      tiles[mirrorIdx] = tileType;

      const dropRate = isStarterCrate
        ? 0.85
        : isArmored
          ? preset.armoredDropChance
          : preset.dropChance;

      if (rng() < dropRate) {
        const pu = rollPowerUp(rng, isArmored, arena);
        hiddenPowerUps[idx] = pu;
        if (mirrorIdx !== idx) {
          // Mirror the same power-up class for competitive fairness!
          hiddenPowerUps[mirrorIdx] = pu;
        }
      }
    }
  }

  // Center tile in Fortress or Classic gets a guaranteed juicy crate with Power/Range/Fuse
  if (tiles[centerIdx] === TileType.Empty) {
    tiles[centerIdx] = arena === 'blitz' ? TileType.Crate : TileType.Armored;
    hiddenPowerUps[centerIdx] = rng() < 0.5 ? 'power' : 'fuse';
  }

  return { tiles, hiddenPowerUps };
}

/** Precomputes clockwise inward spiral coordinates for Sudden Death steel blocks */
export function buildSuddenDeathSpiral(cols = GRID_COLS, rows = GRID_ROWS): Array<[number, number]> {
  const order: Array<[number, number]> = [];
  let left = 1;
  let right = cols - 2;
  let top = 1;
  let bottom = rows - 2;

  // Leave a tiny 3x1 center strip open at the very end until final ticks
  while (left <= right && top <= bottom) {
    for (let c = left; c <= right; c++) order.push([c, top]);
    top++;
    for (let r = top; r <= bottom; r++) order.push([right, r]);
    right--;
    if (top <= bottom) {
      for (let c = right; c >= left; c--) order.push([c, bottom]);
      bottom--;
    }
    if (left <= right) {
      for (let r = bottom; r >= top; r--) order.push([left, r]);
      left++;
    }
  }
  return order;
}

export const SUDDEN_DEATH_SPIRAL = buildSuddenDeathSpiral(GRID_COLS, GRID_ROWS);
