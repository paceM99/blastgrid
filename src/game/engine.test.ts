import { describe, expect, it } from 'vitest';
import { BotController } from './ai';
import { FIXED_DT, GRID_COLS, GRID_ROWS } from './constants';
import {
  createMatchState,
  detonateBomb,
  encodeSnapshot,
  applySnapshot,
  getPlayerFuse,
  getPlayerSpeed,
  stepGame,
  tryPlaceBomb,
} from './engine';
import { tileIndex } from './maps';
import { TileType, type GameEvent, type MatchConfig, type PlayerInput } from './types';

const IDLE: PlayerInput = { dx: 0, dy: 0, placeBomb: false };

const BASE_CONFIG: MatchConfig = {
  arena: 'classic',
  winsToTake: 2,
  aiDifficulty: 'sharp',
  p1Name: 'Alpha',
  p2Name: 'Bravo',
};

function advanceToPlaying(state: ReturnType<typeof createMatchState>) {
  while (state.phase === 'countdown') {
    stepGame(state, [IDLE, IDLE], FIXED_DT);
  }
}

describe('BlastGrid Core Simulation Engine', () => {
  it('generates a symmetric 13x11 grid with open spawn corners', () => {
    const state = createMatchState(BASE_CONFIG, 42);
    expect(state.cols).toBe(GRID_COLS);
    expect(state.rows).toBe(GRID_ROWS);

    // P1 & P2 L-shaped safe spawn zones must always be empty
    expect(state.tiles[tileIndex(1, 1)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(2, 1)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(1, 2)]).toBe(TileType.Empty);

    expect(state.tiles[tileIndex(GRID_COLS - 2, GRID_ROWS - 2)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(GRID_COLS - 3, GRID_ROWS - 2)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(GRID_COLS - 2, GRID_ROWS - 3)]).toBe(TileType.Empty);

    // Checkerboard interior pillars must be solid walls
    expect(state.tiles[tileIndex(2, 2)]).toBe(TileType.Wall);
    expect(state.tiles[tileIndex(4, 4)]).toBe(TileType.Wall);
  });

  it('supports bomb placement, pass-through grace, and solid blocking after exiting', () => {
    const state = createMatchState(BASE_CONFIG, 100);
    advanceToPlaying(state);
    const p1 = state.players[0];

    // Drop bomb on (1,1)
    stepGame(state, [{ dx: 0, dy: 0, placeBomb: true }, IDLE], FIXED_DT);
    expect(state.bombs.length).toBe(1);
    expect(state.bombs[0].passableBy).toContain(0);

    // Walk right smoothly off the bomb into (2,1)
    for (let i = 0; i < 22; i++) {
      stepGame(state, [{ dx: 1, dy: 0, placeBomb: false }, IDLE], FIXED_DT);
    }
    expect(p1.x).toBeGreaterThan(2.0);
    expect(state.bombs[0].passableBy).not.toContain(0);

    // Walking back left should be blocked by the bomb on (1,1)
    for (let i = 0; i < 20; i++) {
      stepGame(state, [{ dx: -1, dy: 0, placeBomb: false }, IDLE], FIXED_DT);
    }
    expect(p1.x).toBeGreaterThanOrEqual(2.3);
  });

  it('applies all power-ups: more bombs, larger range, stronger pierce, faster fuse, speed, kick', () => {
    const state = createMatchState(BASE_CONFIG, 123);
    advanceToPlaying(state);
    const p1 = state.players[0];

    const initialFuse = getPlayerFuse(p1);
    const initialSpeed = getPlayerSpeed(p1);

    // Place one of each powerup right at P1's feet
    state.powerUps.push(
      { id: 901, type: 'bomb', col: 1, row: 1, age: 0, immuneTimer: 0 },
      { id: 902, type: 'range', col: 1, row: 1, age: 0, immuneTimer: 0 },
      { id: 903, type: 'power', col: 1, row: 1, age: 0, immuneTimer: 0 },
      { id: 904, type: 'fuse', col: 1, row: 1, age: 0, immuneTimer: 0 },
      { id: 905, type: 'speed', col: 1, row: 1, age: 0, immuneTimer: 0 },
      { id: 906, type: 'kick', col: 1, row: 1, age: 0, immuneTimer: 0 },
    );

    const events = stepGame(state, [IDLE, IDLE], FIXED_DT);
    const pickups = events.filter((e) => e.type === 'pickup');
    expect(pickups.length).toBe(6);

    expect(p1.maxBombs).toBe(2);
    expect(p1.blastRange).toBe(3);
    expect(p1.blastPower).toBe(1);
    expect(p1.fuseLevel).toBe(1);
    expect(p1.speedLevel).toBe(1);
    expect(p1.hasKick).toBe(true);
    expect(getPlayerFuse(p1)).toBeLessThan(initialFuse);
    expect(getPlayerSpeed(p1)).toBeGreaterThan(initialSpeed);
  });

  it('stronger Power Flame crushes armored crates in 1 hit and pierces soft crates', () => {
    const state = createMatchState(BASE_CONFIG, 7);
    advanceToPlaying(state);
    const p1 = state.players[0];

    // Clear row 1 and place: bomb at (1,1), soft crate at (2,1), soft crate at (3,1), armored at (4,1)
    state.tiles[tileIndex(2, 1)] = TileType.Crate;
    state.tiles[tileIndex(3, 1)] = TileType.Crate;
    state.tiles[tileIndex(4, 1)] = TileType.Armored;
    p1.blastRange = 4;

    // Test normal power = 0: stops at first soft crate (2,1)
    p1.blastPower = 0;
    const evNormal: GameEvent[] = [];
    tryPlaceBomb(state, p1, evNormal);
    detonateBomb(state, state.bombs.pop()!, evNormal);
    expect(state.tiles[tileIndex(2, 1)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(3, 1)]).toBe(TileType.Crate);

    // Reset row: soft at (2,1), armored at (3,1) and test Power = 1!
    state.tiles[tileIndex(2, 1)] = TileType.Crate;
    state.tiles[tileIndex(3, 1)] = TileType.Armored;
    p1.blastPower = 1;
    const evPower: GameEvent[] = [];
    tryPlaceBomb(state, p1, evPower);
    detonateBomb(state, state.bombs.pop()!, evPower);
    // Power 1 pierces soft crate at (2,1) AND shatters armored crate at (3,1) in one blast!
    expect(state.tiles[tileIndex(2, 1)]).toBe(TileType.Empty);
    expect(state.tiles[tileIndex(3, 1)]).toBe(TileType.Empty);
  });

  it('triggers chain reaction detonations across neighboring bombs', () => {
    const state = createMatchState(BASE_CONFIG, 9);
    advanceToPlaying(state);
    const p1 = state.players[0];
    p1.maxBombs = 3;
    p1.blastRange = 3;

    // Clear row 1
    state.tiles[tileIndex(2, 1)] = TileType.Empty;
    state.tiles[tileIndex(3, 1)] = TileType.Empty;

    const ev: GameEvent[] = [];
    tryPlaceBomb(state, p1, ev);
    p1.x = 3.5;
    tryPlaceBomb(state, p1, ev);
    expect(state.bombs.length).toBe(2);

    // Detonate first bomb -> second bomb's fuse drops to chain cascade delay
    const first = state.bombs.shift()!;
    detonateBomb(state, first, ev);
    expect(state.bombs[0].fuse).toBeLessThanOrEqual(0.06);
    expect(state.bombs[0].chainDepth).toBe(1);
  });

  it('activates Sudden Death spiral walls when round timer drops below 30s', () => {
    const state = createMatchState(BASE_CONFIG, 15);
    advanceToPlaying(state);
    state.roundTimer = 30.01;

    const events = stepGame(state, [IDLE, IDLE], FIXED_DT);
    expect(state.suddenDeath.active).toBe(true);
    expect(events.some((e) => e.type === 'sudden_start')).toBe(true);

    // Advance 1.5 seconds so first spiral steel block drops onto (1,1)
    let dropped = false;
    for (let i = 0; i < 90; i++) {
      const ev = stepGame(state, [IDLE, IDLE], FIXED_DT);
      if (ev.some((e) => e.type === 'sudden_block')) {
        dropped = true;
        break;
      }
    }
    expect(dropped).toBe(true);
    expect(state.tiles[tileIndex(1, 1)]).toBe(TileType.SuddenWall);
  });

  it('encodes and applies wire snapshots accurately for P2P multiplayer', () => {
    const hostState = createMatchState(BASE_CONFIG, 77);
    const guestState = createMatchState(BASE_CONFIG, 999);
    advanceToPlaying(hostState);

    stepGame(hostState, [{ dx: 1, dy: 0, placeBomb: true }, IDLE], FIXED_DT);
    const snap = encodeSnapshot(hostState, 12);
    applySnapshot(guestState, snap);

    expect(guestState.tick).toBe(hostState.tick);
    expect(guestState.bombs.length).toBe(1);
    expect(guestState.players[0].x).toBeCloseTo(hostState.players[0].x, 2);
    expect(guestState.tiles).toEqual(hostState.tiles);
  });

  it('kicks stationary bombs smoothly down open corridors when player has Kick upgrade', () => {
    const state = createMatchState(BASE_CONFIG, 21);
    advanceToPlaying(state);
    const p1 = state.players[0];
    p1.hasKick = true;

    // Clear row 1 from col 1 to 6
    for (let c = 1; c <= 6; c++) state.tiles[tileIndex(c, 1)] = TileType.Empty;

    // Place a stationary bomb at (3, 1) and stand left of it at (2.15, 1.5)
    state.bombs.push({
      id: 500,
      ownerId: 0,
      col: 3,
      row: 1,
      x: 3.5,
      y: 1.5,
      vx: 0,
      vy: 0,
      fuse: 2.3,
      maxFuse: 2.3,
      range: 2,
      power: 0,
      fastLevel: 0,
      passableBy: [],
      chainDepth: 0,
    });
    p1.x = 2.6;
    p1.y = 1.5;

    let kicked = false;
    for (let i = 0; i < 30; i++) {
      const ev = stepGame(state, [{ dx: 1, dy: 0, placeBomb: false }, IDLE], FIXED_DT);
      if (ev.some((e) => e.type === 'bomb_kick')) kicked = true;
    }
    expect(kicked).toBe(true);
    expect(state.bombs[0].col).toBeGreaterThanOrEqual(5);
  });

  it('assists players smoothly around pillar corners instead of snagging', () => {
    const state = createMatchState(BASE_CONFIG, 33);
    advanceToPlaying(state);
    const p1 = state.players[0];
    // Stand slightly misaligned horizontally in lane x=1 while trying to walk down past pillar (2,2)
    p1.x = 1.72;
    p1.y = 1.65;
    state.tiles[tileIndex(1, 2)] = TileType.Empty;
    state.tiles[tileIndex(1, 3)] = TileType.Empty;

    for (let i = 0; i < 30; i++) {
      stepGame(state, [{ dx: 0, dy: 1, placeBomb: false }, IDLE], FIXED_DT);
    }
    expect(p1.y).toBeGreaterThan(2.4);
  });

  it('AI bot proactively escapes corner, bombs starter crates, and survives its own blast', () => {
    const state = createMatchState(BASE_CONFIG, 42);
    advanceToPlaying(state);
    const bot = new BotController();

    // Run 4.5 seconds of bot play
    for (let i = 0; i < 270; i++) {
      const botInput = bot.computeInput(state, 1, 'sharp', FIXED_DT);
      stepGame(state, [IDLE, botInput], FIXED_DT);
    }

    const p2 = state.players[1];
    expect(p2.alive).toBe(true);
    expect(p2.stats.bombsLaid).toBeGreaterThanOrEqual(1);
    expect(p2.stats.cratesBroken).toBeGreaterThanOrEqual(1);
  });
});
