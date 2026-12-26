import { describe, expect, it } from 'vitest';
import { ShipBotController } from './ai';
import {
  GOLF_POWER_MIN,
  LOFT_DEFAULT_RAD,
  SHIP_FIXED_DT,
  SHIP_MAX_HP,
} from './constants';
import {
  applyShipSnapshot,
  computeBallisticArc,
  createShipMatchState,
  encodeShipSnapshot,
  stepShipGame,
} from './engine';
import type { ShipInput, ShipMatchConfig } from './types';

const IDLE: ShipInput = {
  throttle: 0,
  steer: 0,
  aimTurn: 0,
  loftAdj: 0,
  chargeHeld: false,
};

const BASE_CONFIG: ShipMatchConfig = {
  map: 'cove',
  winsToTake: 2,
  aiDifficulty: 'sharp',
  p1Name: 'CAPTAIN A',
  p2Name: 'CAPTAIN B',
};

function advanceToPlaying(state: ReturnType<typeof createShipMatchState>) {
  while (state.phase === 'countdown') {
    stepShipGame(state, [IDLE, IDLE], SHIP_FIXED_DT);
  }
}

describe('Broadside Arc 3D Naval Cannon Simulation', () => {
  it('computes a high basketball-style parabolic arc rather than a flat cannon line', () => {
    const arc = computeBallisticArc(
      0,
      0,
      0,
      LOFT_DEFAULT_RAD,
      0.7,
      { dirX: 0, dirZ: 0, strength: 0, angle: 0 },
      20,
    );
    // High basketball apex (> 12 units high) and significant hang time (> 1.6s)
    expect(arc.apexY).toBeGreaterThan(12);
    expect(arc.flightTime).toBeGreaterThan(1.6);
    expect(arc.landZ).toBeGreaterThan(20);
  });

  it('bends basketball-arc trajectories cleanly with crosswind', () => {
    const calm = computeBallisticArc(0, 0, 0, LOFT_DEFAULT_RAD, 0.75, { dirX: 1, dirZ: 0, strength: 0, angle: Math.PI / 2 });
    const windy = computeBallisticArc(0, 0, 0, LOFT_DEFAULT_RAD, 0.75, { dirX: 1, dirZ: 0, strength: 3.0, angle: Math.PI / 2 });
    expect(windy.landX - calm.landX).toBeGreaterThan(4.0);
  });

  it('charges oscillating golf power bar while held and fires on release', () => {
    const state = createShipMatchState(BASE_CONFIG, 42);
    advanceToPlaying(state);

    // Hold Space/charge for 0.65s -> power rises smoothly
    for (let i = 0; i < 40; i++) {
      stepShipGame(state, [{ ...IDLE, chargeHeld: true }, IDLE], SHIP_FIXED_DT);
    }
    expect(state.ships[0].charging).toBe(true);
    expect(state.ships[0].chargePower).toBeGreaterThan(GOLF_POWER_MIN + 0.4);

    // Release -> cannonball launches immediately with upward basketball vy > horizontal vHoriz!
    const events = stepShipGame(state, [{ ...IDLE, chargeHeld: false }, IDLE], SHIP_FIXED_DT);
    expect(events.some((e) => e.type === 'fire')).toBe(true);
    expect(state.balls.length).toBe(1);
    const ball = state.balls[0];
    const vHoriz = Math.hypot(ball.vx, ball.vz);
    expect(ball.vy).toBeGreaterThan(vHoriz); // > 45 deg basketball arc!
  });

  it('damages and sinks the enemy ship after landing direct basketball-arc hits', () => {
    const state = createShipMatchState(BASE_CONFIG, 10);
    advanceToPlaying(state);
    state.wind = { dirX: 0, dirZ: 0, strength: 0, angle: 0 };

    // Position ships facing each other at exact known distance
    const s0 = state.ships[0];
    const s1 = state.ships[1];
    s0.x = 0;
    s0.z = -15;
    s1.x = 0;
    s1.z = 15;
    s0.aimYaw = 0; // straight +Z

    // Drop 3 cannonballs straight onto enemy deck from above (simulating swish hits)
    let hitCount = 0;
    let sunk = false;
    for (let shot = 0; shot < 3; shot++) {
      state.balls.push({
        id: 800 + shot,
        ownerId: 0,
        x: s1.x,
        y: 6.0,
        z: s1.z,
        vx: 0,
        vy: -14,
        vz: 0,
        age: 1.5,
        power: 0.7,
        loft: LOFT_DEFAULT_RAD,
        predictedX: s1.x,
        predictedZ: s1.z,
      });

      for (let t = 0; t < 30; t++) {
        const ev = stepShipGame(state, [IDLE, IDLE], SHIP_FIXED_DT);
        if (ev.some((e) => e.type === 'ship_hit')) hitCount++;
        if (ev.some((e) => e.type === 'ship_sink')) sunk = true;
      }
    }

    expect(hitCount).toBeGreaterThanOrEqual(2);
    expect(s1.hp).toBe(0);
    expect(s1.alive).toBe(false);
    expect(sunk).toBe(true);
    expect(s0.stats.damageDealt).toBeGreaterThanOrEqual(SHIP_MAX_HP);
  });

  it('encodes and applies wire snapshots cleanly for P2P multiplayer', () => {
    const host = createShipMatchState(BASE_CONFIG, 77);
    const guest = createShipMatchState(BASE_CONFIG, 99);
    advanceToPlaying(host);

    stepShipGame(host, [{ throttle: 1, steer: 0.5, aimTurn: 1, loftAdj: 0, chargeHeld: true }, IDLE], SHIP_FIXED_DT);
    const snap = encodeShipSnapshot(host);
    applyShipSnapshot(guest, snap);

    expect(guest.tick).toBe(host.tick);
    expect(guest.ships[0].x).toBeCloseTo(host.ships[0].x, 1);
    expect(guest.ships[0].charging).toBe(true);
    expect(guest.wind.strength).toBeCloseTo(host.wind.strength, 2);
  });

  it('AI captain actively sails, aims, charges golf power, and launches shots', () => {
    const state = createShipMatchState(BASE_CONFIG, 55);
    advanceToPlaying(state);
    const bot = new ShipBotController();

    for (let i = 0; i < 360; i++) {
      const botIn = bot.computeInput(state, 1, 'sharp', SHIP_FIXED_DT);
      stepShipGame(state, [IDLE, botIn], SHIP_FIXED_DT);
    }

    expect(state.ships[1].stats.shotsFired).toBeGreaterThanOrEqual(1);
    expect(Math.hypot(state.ships[1].x - 24, state.ships[1].z + 12)).toBeGreaterThan(2.5);
  });
});
