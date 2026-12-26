import { createRng } from '../game/maps';
import {
  ARENA_RADIUS,
  BALL_GRAVITY,
  BALL_MAX_SPEED,
  BALL_MIN_SPEED,
  CANNON_MUZZLE_Y,
  CANNON_RELOAD_TIME,
  DMG_BULLSEYE,
  DMG_DIRECT,
  DMG_SPLASH,
  GOLF_POWER_MAX,
  GOLF_POWER_MIN,
  GOLF_SWEEP_RATE,
  LOFT_ADJUST_SPEED,
  LOFT_DEFAULT_RAD,
  LOFT_MAX_RAD,
  LOFT_MIN_RAD,
  NEAR_MISS_RADIUS,
  SEA_MAPS,
  SHIP_ACCEL,
  SHIP_COLLISION_RADIUS,
  SHIP_COUNTDOWN_DURATION,
  SHIP_DOUBLE_SINK_GRACE,
  SHIP_DRAG,
  SHIP_HALF_LENGTH,
  SHIP_HALF_WIDTH,
  SHIP_MAX_HP,
  SHIP_MAX_REVERSE,
  SHIP_MAX_SPEED,
  SHIP_ROUND_OVER_DURATION,
  SHIP_TURN_RATE,
  SPLASH_DAMAGE_RADIUS,
  TURRET_TURN_SPEED,
  sampleOceanHeight,
} from './constants';
import type {
  Cannonball,
  Ship,
  ShipEvent,
  ShipGameState,
  ShipInput,
  ShipMatchConfig,
  ShipWireSnapshot,
  WindState,
} from './types';

export function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function launchSpeedFromPower(power: number): number {
  const clamped = Math.max(GOLF_POWER_MIN, Math.min(GOLF_POWER_MAX, power));
  return BALL_MIN_SPEED + clamped * (BALL_MAX_SPEED - BALL_MIN_SPEED);
}

export interface ArcSampleResult {
  points: Array<{ x: number; y: number; z: number }>;
  landX: number;
  landZ: number;
  flightTime: number;
  apexY: number;
}

/**
 * Computes exact basketball-curve parabolic trajectory points & landing position
 * from a ship's cannon given aimYaw, loftAngle, golf power, and current wind.
 */
export function computeBallisticArc(
  originX: number,
  originZ: number,
  aimYaw: number,
  loftAngle: number,
  power: number,
  wind: WindState,
  segments = 24,
  originY = CANNON_MUZZLE_Y,
): ArcSampleResult {
  const speed = launchSpeedFromPower(power);
  const vHoriz = speed * Math.cos(loftAngle);
  const vx = Math.sin(aimYaw) * vHoriz;
  const vz = Math.cos(aimYaw) * vHoriz;
  const vy = speed * Math.sin(loftAngle);

  const windAx = wind.dirX * wind.strength;
  const windAz = wind.dirZ * wind.strength;

  const flightTime = (vy + Math.sqrt(vy * vy + 2 * BALL_GRAVITY * originY)) / BALL_GRAVITY;
  const apexY = originY + (vy * vy) / (2 * BALL_GRAVITY);

  const points: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * flightTime;
    points.push({
      x: originX + vx * t + 0.5 * windAx * t * t,
      y: Math.max(0, originY + vy * t - 0.5 * BALL_GRAVITY * t * t),
      z: originZ + vz * t + 0.5 * windAz * t * t,
    });
  }

  const landX = originX + vx * flightTime + 0.5 * windAx * flightTime * flightTime;
  const landZ = originZ + vz * flightTime + 0.5 * windAz * flightTime * flightTime;

  return { points, landX, landZ, flightTime, apexY };
}

function createWind(mapKey: ShipMatchConfig['map'], seed: number): WindState {
  const rng = createRng(seed ^ 0x51f15);
  const cfg = SEA_MAPS[mapKey];
  const angle = rng() * Math.PI * 2;
  const strength = cfg.windMin + rng() * (cfg.windMax - cfg.windMin);
  return {
    dirX: Math.sin(angle),
    dirZ: Math.cos(angle),
    strength: Math.round(strength * 100) / 100,
    angle,
  };
}

function createShip(
  id: 0 | 1,
  name: string,
  wins = 0,
  prevStats?: Ship['stats'],
): Ship {
  const spawnX = id === 0 ? -24 : 24;
  const spawnZ = id === 0 ? 12 : -12;
  // Face generally across the arena toward the rival ship
  const towardAngle = Math.atan2(-spawnX, -spawnZ);
  return {
    id,
    name,
    x: spawnX,
    z: spawnZ,
    heading: towardAngle,
    speed: 0,
    angularVel: 0,
    rollImpulse: 0,
    aimYaw: towardAngle,
    loftAngle: LOFT_DEFAULT_RAD,
    hp: SHIP_MAX_HP,
    maxHp: SHIP_MAX_HP,
    alive: true,
    sinkProgress: 0,
    reloadTimer: 0,
    recoil: 0,
    charging: false,
    chargePower: GOLF_POWER_MIN,
    chargeDir: 1,
    lastShotPower: 0.58,
    wins,
    stats: prevStats ?? {
      shotsFired: 0,
      directHits: 0,
      bullseyes: 0,
      splashHits: 0,
      damageDealt: 0,
    },
  };
}

export function createShipMatchState(config: ShipMatchConfig, seed = Date.now()): ShipGameState {
  const mapCfg = SEA_MAPS[config.map];
  return {
    tick: 0,
    time: 0,
    round: 1,
    phase: 'countdown',
    phaseTimer: SHIP_COUNTDOWN_DURATION,
    roundTimer: mapCfg.roundDuration,
    roundDuration: mapCfg.roundDuration,
    lastRoundWinner: -1,
    matchWinner: -1,
    config: { ...config },
    arenaRadius: ARENA_RADIUS,
    islands: mapCfg.islands.map((isl) => ({ ...isl })),
    wind: createWind(config.map, seed),
    ships: [
      createShip(0, config.p1Name || 'CAPTAIN 1'),
      createShip(1, config.p2Name || 'CAPTAIN 2'),
    ],
    balls: [],
    nextEntityId: 1,
    pendingSinkTimer: -1,
    countdownLastStep: 4,
  };
}

export function startNextShipRound(state: ShipGameState, seed = Date.now() ^ (state.round * 4999)): void {
  const mapCfg = SEA_MAPS[state.config.map];
  const s0 = state.ships[0];
  const s1 = state.ships[1];

  state.round += 1;
  state.phase = 'countdown';
  state.phaseTimer = SHIP_COUNTDOWN_DURATION;
  state.roundTimer = mapCfg.roundDuration;
  state.roundDuration = mapCfg.roundDuration;
  state.lastRoundWinner = -1;
  state.wind = createWind(state.config.map, seed);
  state.ships = [
    createShip(0, s0.name, s0.wins, s0.stats),
    createShip(1, s1.name, s1.wins, s1.stats),
  ];
  state.balls = [];
  state.pendingSinkTimer = -1;
  state.countdownLastStep = 4;
}

function fireShipCannon(state: ShipGameState, ship: Ship, events: ShipEvent[]): void {
  const power = Math.max(GOLF_POWER_MIN, Math.min(GOLF_POWER_MAX, ship.chargePower));
  const speed = launchSpeedFromPower(power);
  const vHoriz = speed * Math.cos(ship.loftAngle);
  const vx = Math.sin(ship.aimYaw) * vHoriz;
  const vz = Math.cos(ship.aimYaw) * vHoriz;
  const vy = speed * Math.sin(ship.loftAngle);

  // Offset slightly out along turret barrel tip
  const muzzleOffset = 1.4;
  const sx = ship.x + Math.sin(ship.aimYaw) * muzzleOffset;
  const sz = ship.z + Math.cos(ship.aimYaw) * muzzleOffset;
  const sy = CANNON_MUZZLE_Y;

  const arc = computeBallisticArc(sx, sz, ship.aimYaw, ship.loftAngle, power, state.wind, 4, sy);

  const ball: Cannonball = {
    id: state.nextEntityId++,
    ownerId: ship.id,
    x: sx,
    y: sy,
    z: sz,
    vx,
    vy,
    vz,
    age: 0,
    power,
    loft: ship.loftAngle,
    predictedX: arc.landX,
    predictedZ: arc.landZ,
  };
  state.balls.push(ball);

  ship.lastShotPower = power;
  ship.charging = false;
  ship.chargePower = GOLF_POWER_MIN;
  ship.chargeDir = 1;
  ship.reloadTimer = CANNON_RELOAD_TIME;
  ship.recoil = 1.0;
  ship.rollImpulse += (Math.sin(ship.aimYaw - ship.heading) >= 0 ? -1 : 1) * (0.08 + power * 0.12);
  ship.stats.shotsFired += 1;

  events.push({
    type: 'fire',
    ownerId: ship.id,
    x: sx,
    y: sy,
    z: sz,
    yaw: ship.aimYaw,
    power,
  });
}

export function stepShipMotion(
  state: ShipGameState,
  ship: Ship,
  input: ShipInput,
  dt: number,
): void {
  if (!ship.alive) {
    ship.speed *= Math.exp(-2.8 * dt);
    ship.angularVel *= Math.exp(-3.0 * dt);
    ship.sinkProgress = Math.min(1, ship.sinkProgress + dt * 0.42);
    return;
  }

  const throttle = Math.max(-1, Math.min(1, input.throttle));
  const steer = Math.max(-1, Math.min(1, input.steer));

  // Smooth naval throttle & water drag
  if (throttle > 0.05) {
    ship.speed += throttle * SHIP_ACCEL * dt;
  } else if (throttle < -0.05) {
    ship.speed += throttle * (SHIP_ACCEL * 0.72) * dt;
  } else {
    ship.speed *= Math.exp(-SHIP_DRAG * dt);
  }
  ship.speed = Math.max(SHIP_MAX_REVERSE, Math.min(SHIP_MAX_SPEED, ship.speed));

  // Rudder steering (responsive even at low speed so dodging arcs feels snappy!)
  const steerFactor = 0.55 + 0.45 * Math.min(1, Math.abs(ship.speed) / (SHIP_MAX_SPEED * 0.65));
  const reverseSign = ship.speed < -0.6 ? -1 : 1;
  const targetAngVel = -steer * SHIP_TURN_RATE * steerFactor * reverseSign;
  ship.angularVel += (targetAngVel - ship.angularVel) * Math.min(1, dt * 8.5);
  ship.heading = wrapAngle(ship.heading + ship.angularVel * dt);

  // Move ship across water
  ship.x += Math.sin(ship.heading) * ship.speed * dt;
  ship.z += Math.cos(ship.heading) * ship.speed * dt;

  // Collide cleanly against islands
  for (const isl of state.islands) {
    const dx = ship.x - isl.x;
    const dz = ship.z - isl.z;
    const dist = Math.hypot(dx, dz);
    const minDist = isl.radius + SHIP_COLLISION_RADIUS;
    if (dist < minDist && dist > 1e-4) {
      const nx = dx / dist;
      const nz = dz / dist;
      ship.x = isl.x + nx * minDist;
      ship.z = isl.z + nz * minDist;
      ship.speed *= 0.65;
    }
  }

  // Keep cleanly inside buoy perimeter
  const rDist = Math.hypot(ship.x, ship.z);
  const maxR = state.arenaRadius - SHIP_COLLISION_RADIUS;
  if (rDist > maxR && rDist > 1e-4) {
    const scale = maxR / rDist;
    ship.x *= scale;
    ship.z *= scale;
    ship.speed *= 0.7;
  }

  // Aim cannon turret (world-space yaw makes holding aim steady while evading feel incredible!)
  const aimTurn = Math.max(-1, Math.min(1, input.aimTurn));
  ship.aimYaw = wrapAngle(ship.aimYaw - aimTurn * TURRET_TURN_SPEED * dt);

  // Adjust basketball loft angle (48°..72°)
  const loftAdj = Math.max(-1, Math.min(1, input.loftAdj));
  if (loftAdj !== 0) {
    ship.loftAngle = Math.max(
      LOFT_MIN_RAD,
      Math.min(LOFT_MAX_RAD, ship.loftAngle + loftAdj * LOFT_ADJUST_SPEED * dt),
    );
  }

  // Damp recoil & wave roll impulse
  ship.recoil = Math.max(0, ship.recoil - dt * 3.8);
  ship.rollImpulse *= Math.exp(-3.4 * dt);
  ship.reloadTimer = Math.max(0, ship.reloadTimer - dt);
}

function resolveShipVsShip(state: ShipGameState): void {
  const a = state.ships[0];
  const b = state.ships[1];
  if (!a.alive || !b.alive) return;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  const minDist = SHIP_COLLISION_RADIUS * 2.05;
  if (dist < minDist && dist > 1e-4) {
    const overlap = (minDist - dist) * 0.5;
    const nx = dx / dist;
    const nz = dz / dist;
    a.x -= nx * overlap;
    a.z -= nz * overlap;
    b.x += nx * overlap;
    b.z += nz * overlap;
  }
}

function applyDamage(
  state: ShipGameState,
  target: Ship,
  attacker: Ship,
  damage: number,
  kind: 'bullseye' | 'direct' | 'splash',
  hitX: number,
  hitY: number,
  hitZ: number,
  events: ShipEvent[],
): void {
  if (!target.alive) return;
  target.hp = Math.max(0, target.hp - damage);
  target.rollImpulse += (Math.random() < 0.5 ? -1 : 1) * (kind === 'splash' ? 0.24 : 0.45);

  if (attacker.id !== target.id) {
    attacker.stats.damageDealt += damage;
    if (kind === 'bullseye') {
      attacker.stats.bullseyes += 1;
      attacker.stats.directHits += 1;
    } else if (kind === 'direct') {
      attacker.stats.directHits += 1;
    } else {
      attacker.stats.splashHits += 1;
    }
  }

  events.push({
    type: 'ship_hit',
    targetId: target.id,
    attackerId: attacker.id,
    x: hitX,
    y: hitY,
    z: hitZ,
    damage,
    kind,
  });

  if (target.hp <= 0) {
    target.alive = false;
    target.charging = false;
    target.sinkProgress = 0.01;
    events.push({ type: 'ship_sink', targetId: target.id, x: target.x, z: target.z });
    if (state.pendingSinkTimer < 0) {
      state.pendingSinkTimer = SHIP_DOUBLE_SINK_GRACE;
    }
  }
}

function updateCannonballs(state: ShipGameState, dt: number, events: ShipEvent[]): void {
  const windAx = state.wind.dirX * state.wind.strength;
  const windAz = state.wind.dirZ * state.wind.strength;
  const waveAmp = SEA_MAPS[state.config.map].waveAmp;

  for (let i = state.balls.length - 1; i >= 0; i--) {
    const b = state.balls[i];
    b.age += dt;
    b.vx += windAx * dt;
    b.vz += windAz * dt;
    b.vy -= BALL_GRAVITY * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;

    // 1. Check direct hit on enemy ship (or self only if falling after >0.8s)
    let impacted = false;
    for (const target of state.ships) {
      if (!target.alive) continue;
      if (target.id === b.ownerId && b.age < 0.85) continue;

      if (b.y <= 4.1 && b.y >= -0.4) {
        // Transform into target ship local frame
        const dx = b.x - target.x;
        const dz = b.z - target.z;
        const sinH = Math.sin(target.heading);
        const cosH = Math.cos(target.heading);
        const localFwd = dx * sinH + dz * cosH;
        const localRight = dx * cosH - dz * sinH;

        if (
          Math.abs(localFwd) <= SHIP_HALF_LENGTH + 0.6 &&
          Math.abs(localRight) <= SHIP_HALF_WIDTH + 0.6
        ) {
          const isBullseye = Math.abs(localFwd) <= 1.25 && Math.abs(localRight) <= 0.9;
          const dmg = isBullseye ? DMG_BULLSEYE : DMG_DIRECT;
          const attacker = state.ships[b.ownerId];
          applyDamage(
            state,
            target,
            attacker,
            dmg,
            isBullseye ? 'bullseye' : 'direct',
            b.x,
            Math.max(1.2, b.y),
            b.z,
            events,
          );
          state.balls.splice(i, 1);
          impacted = true;
          break;
        }
      }
    }
    if (impacted) continue;

    // 2. Check island rock collision (tapered cone approximation)
    for (const isl of state.islands) {
      if (b.y <= isl.height) {
        const hRatio = Math.max(0, Math.min(1, b.y / isl.height));
        const effRadius = isl.radius * (1.02 - hRatio * 0.52);
        if (Math.hypot(b.x - isl.x, b.z - isl.z) <= effRadius) {
          events.push({ type: 'island_hit', x: b.x, y: Math.max(0.5, b.y), z: b.z });
          state.balls.splice(i, 1);
          impacted = true;
          break;
        }
      }
    }
    if (impacted) continue;

    // 3. Check ocean water splashdown
    const waterY = sampleOceanHeight(b.x, b.z, state.time, waveAmp);
    if (b.y <= waterY) {
      let nearMiss = false;
      const attacker = state.ships[b.ownerId];

      for (const target of state.ships) {
        if (!target.alive) continue;
        const dist = Math.hypot(b.x - target.x, b.z - target.z);
        if (dist <= SPLASH_DAMAGE_RADIUS && target.id !== b.ownerId) {
          nearMiss = true;
          applyDamage(state, target, attacker, DMG_SPLASH, 'splash', b.x, waterY + 0.8, b.z, events);
        } else if (dist <= NEAR_MISS_RADIUS) {
          nearMiss = true;
          target.rollImpulse += (Math.random() < 0.5 ? -1 : 1) * 0.16;
        }
      }

      events.push({
        type: 'splash',
        x: b.x,
        z: b.z,
        strength: 0.75 + b.power * 0.65,
        nearMiss,
      });
      state.balls.splice(i, 1);
    }
  }
}

function finalizeShipRound(state: ShipGameState, events: ShipEvent[]): void {
  const s0 = state.ships[0];
  const s1 = state.ships[1];

  let winnerId: 0 | 1 | -1 = -1;
  if (s0.alive && !s1.alive) {
    winnerId = 0;
  } else if (s1.alive && !s0.alive) {
    winnerId = 1;
  } else if (s0.alive && s1.alive) {
    // Round timer expired: higher remaining hull HP wins!
    if (s0.hp > s1.hp) winnerId = 0;
    else if (s1.hp > s0.hp) winnerId = 1;
  }

  if (winnerId !== -1) {
    state.ships[winnerId].wins += 1;
  }
  state.lastRoundWinner = winnerId;

  if (winnerId !== -1 && state.ships[winnerId].wins >= state.config.winsToTake) {
    state.phase = 'match_over';
    state.matchWinner = winnerId;
    state.phaseTimer = 0;
    events.push({ type: 'round_end', winnerId });
    events.push({ type: 'match_end', winnerId });
  } else {
    state.phase = 'round_over';
    state.phaseTimer = SHIP_ROUND_OVER_DURATION;
    events.push({ type: 'round_end', winnerId });
  }
}

export function stepShipGame(
  state: ShipGameState,
  inputs: [ShipInput, ShipInput],
  dt: number,
): ShipEvent[] {
  const events: ShipEvent[] = [];
  state.tick += 1;
  state.time += dt;

  // Keep sunk ships slowly sinking during celebrations
  for (const s of state.ships) {
    if (!s.alive) {
      s.sinkProgress = Math.min(1, s.sinkProgress + dt * 0.42);
    }
  }

  if (state.phase === 'countdown') {
    state.phaseTimer -= dt;
    const step = Math.ceil(state.phaseTimer / 0.72);
    if (step < state.countdownLastStep && step >= 1 && step <= 3) {
      state.countdownLastStep = step;
      events.push({ type: 'countdown', step });
    }
    if (state.phaseTimer <= 0) {
      state.phase = 'playing';
      state.phaseTimer = 0;
      state.countdownLastStep = 0;
      events.push({ type: 'countdown', step: 0 });
    }
    return events;
  }

  if (state.phase === 'round_over') {
    updateCannonballs(state, dt, events);
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) {
      startNextShipRound(state);
    }
    return events;
  }

  if (state.phase === 'match_over') {
    updateCannonballs(state, dt, events);
    return events;
  }

  // === PLAYING PHASE ===
  state.roundTimer = Math.max(0, state.roundTimer - dt);

  for (let i = 0; i < 2; i++) {
    const ship = state.ships[i];
    const input = inputs[i];
    stepShipMotion(state, ship, input, dt);

    // Golf-style oscillating power meter: hold Space/Enter to sweep, release to fire!
    if (ship.alive) {
      if (input.chargeHeld) {
        if (ship.reloadTimer <= 0) {
          if (!ship.charging) {
            ship.charging = true;
            ship.chargePower = GOLF_POWER_MIN;
            ship.chargeDir = 1;
          } else {
            ship.chargePower += ship.chargeDir * GOLF_SWEEP_RATE * dt;
            if (ship.chargePower >= GOLF_POWER_MAX) {
              ship.chargePower = GOLF_POWER_MAX;
              ship.chargeDir = -1;
            } else if (ship.chargePower <= GOLF_POWER_MIN) {
              ship.chargePower = GOLF_POWER_MIN;
              ship.chargeDir = 1;
            }
          }
        }
      } else if (ship.charging) {
        // Released! Launch basketball-arc shot at the exact locked golf power!
        fireShipCannon(state, ship, events);
      }
    }
  }

  resolveShipVsShip(state);
  updateCannonballs(state, dt, events);

  if (state.pendingSinkTimer >= 0) {
    state.pendingSinkTimer -= dt;
    if (state.pendingSinkTimer <= 0 || (!state.ships[0].alive && !state.ships[1].alive)) {
      state.pendingSinkTimer = -1;
      finalizeShipRound(state, events);
    }
  } else if (state.roundTimer <= 0) {
    finalizeShipRound(state, events);
  }

  return events;
}

export function encodeShipSnapshot(state: ShipGameState): ShipWireSnapshot {
  const mapShip = (s: Ship) => ({
    n: s.name,
    x: Math.round(s.x * 100) / 100,
    z: Math.round(s.z * 100) / 100,
    h: Math.round(s.heading * 1000) / 1000,
    sp: Math.round(s.speed * 100) / 100,
    av: Math.round(s.angularVel * 100) / 100,
    ri: Math.round(s.rollImpulse * 1000) / 1000,
    ay: Math.round(s.aimYaw * 1000) / 1000,
    la: Math.round(s.loftAngle * 1000) / 1000,
    hp: s.hp,
    mhp: s.maxHp,
    a: s.alive,
    sk: Math.round(s.sinkProgress * 1000) / 1000,
    rl: Math.round(s.reloadTimer * 100) / 100,
    rc: Math.round(s.recoil * 100) / 100,
    ch: s.charging,
    cp: Math.round(s.chargePower * 1000) / 1000,
    cd: s.chargeDir,
    lp: Math.round(s.lastShotPower * 1000) / 1000,
    w: s.wins,
    st: { ...s.stats },
  });

  return {
    t: state.tick,
    tm: Math.round(state.time * 1000) / 1000,
    rd: state.round,
    ph: state.phase,
    pt: Math.round(state.phaseTimer * 100) / 100,
    rt: Math.round(state.roundTimer * 100) / 100,
    rdur: state.roundDuration,
    lrw: state.lastRoundWinner,
    mw: state.matchWinner,
    ar: state.arenaRadius,
    isl: state.islands,
    w: state.wind,
    s: [mapShip(state.ships[0]), mapShip(state.ships[1])],
    b: state.balls.map((b) => ({
      id: b.id,
      o: b.ownerId,
      x: Math.round(b.x * 100) / 100,
      y: Math.round(b.y * 100) / 100,
      z: Math.round(b.z * 100) / 100,
      vx: Math.round(b.vx * 100) / 100,
      vy: Math.round(b.vy * 100) / 100,
      vz: Math.round(b.vz * 100) / 100,
      ag: Math.round(b.age * 100) / 100,
      pw: Math.round(b.power * 1000) / 1000,
      lf: Math.round(b.loft * 1000) / 1000,
      px: Math.round(b.predictedX * 100) / 100,
      pz: Math.round(b.predictedZ * 100) / 100,
    })),
  };
}

export function applyShipSnapshot(
  state: ShipGameState,
  snap: ShipWireSnapshot,
  smoothLocalId?: 0 | 1,
): void {
  const roundChanged = state.round !== snap.rd;
  state.tick = snap.t;
  state.time = snap.tm;
  state.round = snap.rd;
  state.phase = snap.ph;
  state.phaseTimer = snap.pt;
  state.roundTimer = snap.rt;
  state.roundDuration = snap.rdur;
  state.lastRoundWinner = snap.lrw;
  state.matchWinner = snap.mw;
  state.arenaRadius = snap.ar;
  state.islands = snap.isl;
  state.wind = snap.w;

  for (let i = 0; i < 2; i++) {
    const src = snap.s[i];
    const dst = state.ships[i];
    dst.name = src.n;

    if (smoothLocalId !== undefined && !roundChanged && dst.alive && src.a) {
      const blend = smoothLocalId === i ? 0.35 : 0.6;
      const err = Math.hypot(src.x - dst.x, src.z - dst.z);
      if (err > 4.0) {
        dst.x = src.x;
        dst.z = src.z;
        dst.heading = src.h;
      } else {
        dst.x += (src.x - dst.x) * blend;
        dst.z += (src.z - dst.z) * blend;
        dst.heading = wrapAngle(dst.heading + wrapAngle(src.h - dst.heading) * blend);
      }
      dst.aimYaw = wrapAngle(dst.aimYaw + wrapAngle(src.ay - dst.aimYaw) * blend);
    } else {
      dst.x = src.x;
      dst.z = src.z;
      dst.heading = src.h;
      dst.aimYaw = src.ay;
    }

    dst.speed = src.sp;
    dst.angularVel = src.av;
    dst.rollImpulse = src.ri;
    dst.loftAngle = src.la;
    dst.hp = src.hp;
    dst.maxHp = src.mhp;
    dst.alive = src.a;
    dst.sinkProgress = src.sk;
    dst.reloadTimer = src.rl;
    dst.recoil = src.rc;
    dst.charging = src.ch;
    dst.chargePower = src.cp;
    dst.chargeDir = src.cd;
    dst.lastShotPower = src.lp;
    dst.wins = src.w;
    dst.stats = { ...src.st };
  }

  state.balls = snap.b.map((b) => ({
    id: b.id,
    ownerId: b.o,
    x: b.x,
    y: b.y,
    z: b.z,
    vx: b.vx,
    vy: b.vy,
    vz: b.vz,
    age: b.ag,
    power: b.pw,
    loft: b.lf,
    predictedX: b.px,
    predictedZ: b.pz,
  }));
}
