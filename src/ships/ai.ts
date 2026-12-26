import {
  BALL_GRAVITY,
  BALL_MAX_SPEED,
  BALL_MIN_SPEED,
  CANNON_MUZZLE_Y,
  GOLF_POWER_MAX,
  GOLF_POWER_MIN,
} from './constants';
import { computeBallisticArc, wrapAngle } from './engine';
import type { ShipAiDifficulty, ShipGameState, ShipInput } from './types';

export class ShipBotController {
  private orbitSign = 1;
  private orbitSwitchTimer = 4.5;
  private desiredPower = 0.6;
  private desiredYaw = 0;
  private aimingNoise = 0;
  private shotPause = 0.6;

  reset(): void {
    this.orbitSign = Math.random() < 0.5 ? 1 : -1;
    this.orbitSwitchTimer = 3.5 + Math.random() * 3.0;
    this.desiredPower = 0.55;
    this.aimingNoise = 0;
    this.shotPause = 0.5;
  }

  computeInput(
    state: ShipGameState,
    shipId: 0 | 1,
    difficulty: ShipAiDifficulty,
    dt: number,
  ): ShipInput {
    const me = state.ships[shipId];
    const enemy = state.ships[shipId === 0 ? 1 : 0];
    if (!me.alive || state.phase !== 'playing') {
      return { throttle: 0, steer: 0, aimTurn: 0, loftAdj: 0, chargeHeld: false };
    }

    this.orbitSwitchTimer -= dt;
    if (this.orbitSwitchTimer <= 0) {
      this.orbitSign *= -1;
      this.orbitSwitchTimer = 3.5 + Math.random() * 4.5;
    }
    this.shotPause = Math.max(0, this.shotPause - dt);

    // 1. Compute desired sailing vector: orbit enemy at comfortable broadside range (~22..32u)
    //    while avoiding islands, arena edge, and incoming enemy cannonballs!
    let goalX = enemy.x;
    let goalZ = enemy.z;
    const toEnemyX = enemy.x - me.x;
    const toEnemyZ = enemy.z - me.z;
    const distEnemy = Math.max(1, Math.hypot(toEnemyX, toEnemyZ));
    const ux = toEnemyX / distEnemy;
    const uz = toEnemyZ / distEnemy;

    // Tangential orbit + gentle range maintenance
    const tangentX = -uz * this.orbitSign;
    const tangentZ = ux * this.orbitSign;
    const rangePush = distEnemy < 18 ? -0.75 : distEnemy > 35 ? 0.65 : 0.05;
    let steerVecX = tangentX + ux * rangePush;
    let steerVecZ = tangentZ + uz * rangePush;

    // Dodge incoming enemy cannonballs!
    for (const ball of state.balls) {
      if (ball.ownerId === shipId) continue;
      const dLand = Math.hypot(me.x - ball.predictedX, me.z - ball.predictedZ);
      if (dLand < 9.0) {
        const awayX = me.x - ball.predictedX;
        const awayZ = me.z - ball.predictedZ;
        const inv = 1 / Math.max(0.5, dLand);
        steerVecX += awayX * inv * 3.8;
        steerVecZ += awayZ * inv * 3.8;
      }
    }

    // Repel from islands
    for (const isl of state.islands) {
      const dx = me.x - isl.x;
      const dz = me.z - isl.z;
      const d = Math.hypot(dx, dz);
      const safeD = isl.radius + 7.5;
      if (d < safeD && d > 0.1) {
        const f = ((safeD - d) / safeD) * 4.2;
        steerVecX += (dx / d) * f;
        steerVecZ += (dz / d) * f;
      }
    }

    // Keep well inside arena perimeter
    const rCenter = Math.hypot(me.x, me.z);
    if (rCenter > state.arenaRadius - 11) {
      const pull = ((rCenter - (state.arenaRadius - 11)) / 9) * 3.5;
      steerVecX -= (me.x / rCenter) * pull;
      steerVecZ -= (me.z / rCenter) * pull;
    }

    goalX = steerVecX;
    goalZ = steerVecZ;
    const targetHeading = Math.atan2(goalX, goalZ);
    const headingErr = wrapAngle(targetHeading - me.heading);
    const steer = Math.max(-1, Math.min(1, -headingErr * 1.9));
    const throttle = Math.abs(headingErr) > 2.2 ? 0.35 : 0.92;

    // 2. Solve basketball-arc ballistic shot solution (with lead & wind compensation!)
    const leadWeight = difficulty === 'chill' ? 0.25 : difficulty === 'sharp' ? 0.65 : 0.92;
    const windWeight = difficulty === 'chill' ? 0.2 : difficulty === 'sharp' ? 0.7 : 0.98;

    // Estimate rough hang time (~2.1s), refine once
    let estTime = 2.0;
    let aimTargetX = enemy.x;
    let aimTargetZ = enemy.z;
    for (let iter = 0; iter < 2; iter++) {
      const leadX = enemy.x + Math.sin(enemy.heading) * enemy.speed * estTime * leadWeight;
      const leadZ = enemy.z + Math.cos(enemy.heading) * enemy.speed * estTime * leadWeight;
      const windCompX = -0.5 * state.wind.dirX * state.wind.strength * estTime * estTime * windWeight;
      const windCompZ = -0.5 * state.wind.dirZ * state.wind.strength * estTime * estTime * windWeight;
      aimTargetX = leadX + windCompX;
      aimTargetZ = leadZ + windCompZ;

      const d = Math.hypot(aimTargetX - me.x, aimTargetZ - me.z);
      const sin2 = Math.sin(2 * me.loftAngle);
      const reqSpeed = Math.sqrt(Math.max(50, (d * BALL_GRAVITY) / Math.max(0.2, sin2)));
      const p = Math.max(
        GOLF_POWER_MIN,
        Math.min(GOLF_POWER_MAX, (reqSpeed - BALL_MIN_SPEED) / (BALL_MAX_SPEED - BALL_MIN_SPEED)),
      );
      const arc = computeBallisticArc(
        me.x,
        me.z,
        Math.atan2(aimTargetX - me.x, aimTargetZ - me.z),
        me.loftAngle,
        p,
        state.wind,
        2,
        CANNON_MUZZLE_Y,
      );
      estTime = arc.flightTime;
      if (!me.charging) {
        const errSpread = difficulty === 'chill' ? 0.14 : difficulty === 'sharp' ? 0.06 : 0.018;
        this.desiredPower = Math.max(
          GOLF_POWER_MIN + 0.04,
          Math.min(GOLF_POWER_MAX - 0.02, p + this.aimingNoise * errSpread),
        );
      }
    }

    const yawSpread = difficulty === 'chill' ? 0.16 : difficulty === 'sharp' ? 0.07 : 0.02;
    this.desiredYaw = wrapAngle(
      Math.atan2(aimTargetX - me.x, aimTargetZ - me.z) + this.aimingNoise * yawSpread,
    );

    const yawErr = wrapAngle(this.desiredYaw - me.aimYaw);
    const aimTurn = Math.abs(yawErr) > 0.025 ? Math.max(-1, Math.min(1, -yawErr * 3.5)) : 0;

    // 3. Golf power bar hold & release timing!
    let chargeHeld = false;
    if (enemy.alive && me.reloadTimer <= 0 && this.shotPause <= 0) {
      if (!me.charging) {
        // Start swinging golf power meter once cannon is lined up cleanly
        if (Math.abs(yawErr) < 0.14) {
          this.aimingNoise = Math.random() * 2 - 1;
          chargeHeld = true;
        }
      } else {
        // Keep holding until golf meter hits desiredPower, then release to launch!
        const reached =
          (me.chargeDir === 1 && me.chargePower >= this.desiredPower) ||
          (me.chargeDir === -1 && me.chargePower <= this.desiredPower);
        if (reached) {
          chargeHeld = false;
          this.shotPause = difficulty === 'chill' ? 1.2 : difficulty === 'sharp' ? 0.45 : 0.12;
        } else {
          chargeHeld = true;
        }
      }
    }

    return {
      throttle,
      steer,
      aimTurn,
      loftAdj: 0,
      chargeHeld,
    };
  }
}
