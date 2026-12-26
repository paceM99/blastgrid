import {
  ARENA_PRESETS,
  BLAST_DURATION_CURVE,
  BOMB_KICK_SPEED,
  CHAIN_TRIGGER_DELAY,
  CORNER_ASSIST_THRESHOLD,
  COUNTDOWN_DURATION,
  DOUBLE_KO_GRACE,
  FUSE_CURVE,
  GRID_COLS,
  GRID_ROWS,
  HURRY_UP_THRESHOLD,
  MAX_BOMBS_CAP,
  MAX_FUSE_LEVEL,
  MAX_POWER_CAP,
  MAX_RANGE_CAP,
  MAX_SPEED_LEVEL,
  PLAYER_HALF,
  PLAYER_HURT_RADIUS,
  ROUND_OVER_DURATION,
  SPEED_CURVE,
  SUDDEN_BLOCK_INTERVAL,
} from './constants';
import { generateArena, SUDDEN_DEATH_SPIRAL, tileIndex } from './maps';
import {
  TileType,
  type Blast,
  type BlastCell,
  type Bomb,
  type FacingDir,
  type GameEvent,
  type GameState,
  type MatchConfig,
  type Player,
  type PlayerInput,
  type PowerUpType,
  type WireSnapshot,
} from './types';

function createPlayer(
  id: 0 | 1,
  name: string,
  config: MatchConfig,
  wins = 0,
  prevStats?: Player['stats'],
): Player {
  const preset = ARENA_PRESETS[config.arena];
  const spawnX = id === 0 ? 1.5 : GRID_COLS - 1.5;
  const spawnY = id === 0 ? 1.5 : GRID_ROWS - 1.5;
  return {
    id,
    name,
    x: spawnX,
    y: spawnY,
    vx: 0,
    vy: 0,
    facing: id === 0 ? 'down' : 'up',
    walkPhase: 0,
    alive: true,
    deathTimer: 0,
    maxBombs: preset.startingBombs,
    blastRange: preset.startingRange,
    blastPower: 0,
    fuseLevel: 0,
    speedLevel: 0,
    hasKick: false,
    wins,
    stats: prevStats ?? {
      bombsLaid: 0,
      cratesBroken: 0,
      powerUpsCollected: 0,
      maxChain: 0,
    },
  };
}

export function createMatchState(config: MatchConfig, seed = Date.now()): GameState {
  const preset = ARENA_PRESETS[config.arena];
  const { tiles, hiddenPowerUps } = generateArena(config.arena, seed);

  return {
    tick: 0,
    time: 0,
    round: 1,
    phase: 'countdown',
    phaseTimer: COUNTDOWN_DURATION,
    roundTimer: preset.roundDuration,
    roundDuration: preset.roundDuration,
    lastRoundWinner: -1,
    matchWinner: -1,
    config: { ...config },
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tiles,
    hiddenPowerUps,
    players: [
      createPlayer(0, config.p1Name || 'P1', config),
      createPlayer(1, config.p2Name || 'P2', config),
    ],
    bombs: [],
    blasts: [],
    powerUps: [],
    suddenDeath: {
      active: false,
      index: 0,
      nextTimer: SUDDEN_BLOCK_INTERVAL,
      warningCol: -1,
      warningRow: -1,
    },
    nextEntityId: 1,
    pendingDeathTimer: -1,
    countdownLastStep: 4,
  };
}

export function startNextRound(state: GameState, seed = Date.now() ^ (state.round * 7919)): void {
  const preset = ARENA_PRESETS[state.config.arena];
  const { tiles, hiddenPowerUps } = generateArena(state.config.arena, seed);
  const p0 = state.players[0];
  const p1 = state.players[1];

  state.round += 1;
  state.phase = 'countdown';
  state.phaseTimer = COUNTDOWN_DURATION;
  state.roundTimer = preset.roundDuration;
  state.roundDuration = preset.roundDuration;
  state.lastRoundWinner = -1;
  state.tiles = tiles;
  state.hiddenPowerUps = hiddenPowerUps;
  state.players = [
    createPlayer(0, p0.name, state.config, p0.wins, p0.stats),
    createPlayer(1, p1.name, state.config, p1.wins, p1.stats),
  ];
  state.bombs = [];
  state.blasts = [];
  state.powerUps = [];
  state.suddenDeath = {
    active: false,
    index: 0,
    nextTimer: SUDDEN_BLOCK_INTERVAL,
    warningCol: -1,
    warningRow: -1,
  };
  state.pendingDeathTimer = -1;
  state.countdownLastStep = 4;
}

export function getTile(state: GameState, col: number, row: number): TileType {
  if (col < 0 || col >= state.cols || row < 0 || row >= state.rows) {
    return TileType.Wall;
  }
  return state.tiles[tileIndex(col, row, state.cols)] as TileType;
}

export function isSolidTile(tile: TileType): boolean {
  return tile !== TileType.Empty;
}

export function getPlayerSpeed(player: Player): number {
  return SPEED_CURVE[Math.min(player.speedLevel, MAX_SPEED_LEVEL)];
}

export function getPlayerFuse(player: Player): number {
  return FUSE_CURVE[Math.min(player.fuseLevel, MAX_FUSE_LEVEL)];
}

export function getBlastDuration(fastLevel: number): number {
  return BLAST_DURATION_CURVE[Math.min(fastLevel, MAX_FUSE_LEVEL)];
}

function bombAtTile(state: GameState, col: number, row: number, excludeId = -1): Bomb | undefined {
  return state.bombs.find((b) => b.id !== excludeId && b.col === col && b.row === row);
}

function isCellBlockedForPlayer(
  state: GameState,
  col: number,
  row: number,
  playerId: 0 | 1,
): boolean {
  if (isSolidTile(getTile(state, col, row))) return true;
  const bomb = bombAtTile(state, col, row);
  if (bomb && !bomb.passableBy.includes(playerId)) {
    return true;
  }
  return false;
}

function boxOverlapsCell(x: number, y: number, half: number, col: number, row: number): boolean {
  return (
    x + half > col &&
    x - half < col + 1 &&
    y + half > row &&
    y - half < row + 1
  );
}

function collidesAt(state: GameState, x: number, y: number, playerId: 0 | 1): boolean {
  const minC = Math.floor(x - PLAYER_HALF + 1e-4);
  const maxC = Math.floor(x + PLAYER_HALF - 1e-4);
  const minR = Math.floor(y - PLAYER_HALF + 1e-4);
  const maxR = Math.floor(y + PLAYER_HALF - 1e-4);

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (isCellBlockedForPlayer(state, c, r, playerId)) {
        return true;
      }
    }
  }
  return false;
}

function tryKickBomb(
  state: GameState,
  player: Player,
  dirX: number,
  dirY: number,
  events: GameEvent[],
): void {
  if (!player.hasKick || (dirX === 0 && dirY === 0)) return;
  const curCol = Math.floor(player.x);
  const curRow = Math.floor(player.y);
  const targetCol = curCol + dirX;
  const targetRow = curRow + dirY;

  const bomb = bombAtTile(state, targetCol, targetRow);
  if (!bomb) return;
  if (bomb.passableBy.includes(player.id)) return;
  if (bomb.vx !== 0 || bomb.vy !== 0) return;

  // Verify the player is actually close to / pushing against this bomb
  const distX = Math.abs(player.x - (targetCol + 0.5));
  const distY = Math.abs(player.y - (targetRow + 0.5));
  if (dirX !== 0 && (distX > 0.92 || distY > 0.45)) return;
  if (dirY !== 0 && (distY > 0.92 || distX > 0.45)) return;

  // Check if next cell in push direction is open
  const nextCol = targetCol + dirX;
  const nextRow = targetRow + dirY;
  if (isSolidTile(getTile(state, nextCol, nextRow))) return;
  if (bombAtTile(state, nextCol, nextRow)) return;
  for (const other of state.players) {
    if (other.alive && boxOverlapsCell(other.x, other.y, PLAYER_HALF * 0.8, nextCol, nextRow)) {
      return;
    }
  }

  bomb.vx = dirX * BOMB_KICK_SPEED;
  bomb.vy = dirY * BOMB_KICK_SPEED;
  bomb.passableBy = [];
  events.push({ type: 'bomb_kick', x: bomb.x, y: bomb.y });
}

export function movePlayerWithAssist(
  state: GameState,
  player: Player,
  input: PlayerInput,
  dt: number,
  events: GameEvent[],
): void {
  if (!player.alive) {
    player.vx = 0;
    player.vy = 0;
    return;
  }

  let ix = Math.sign(input.dx);
  let iy = Math.sign(input.dy);

  // Update facing direction
  if (ix !== 0 || iy !== 0) {
    if (Math.abs(ix) >= Math.abs(iy)) {
      player.facing = ix > 0 ? 'right' : 'left';
    } else {
      player.facing = iy > 0 ? 'down' : 'up';
    }
  }

  const speed = getPlayerSpeed(player);
  const step = speed * dt;
  const oldX = player.x;
  const oldY = player.y;

  // Normalize diagonal intent slightly so diagonal isn't faster than cardinal
  let moveX = ix * step;
  let moveY = iy * step;
  if (ix !== 0 && iy !== 0) {
    moveX *= 0.70710678;
    moveY *= 0.70710678;
  }

  // Horizontal movement + vertical corner-assist sliding
  if (moveX !== 0) {
    const nextX = player.x + moveX;
    if (!collidesAt(state, nextX, player.y, player.id)) {
      player.x = nextX;
    } else {
      // Try kicking a bomb directly ahead
      if (iy === 0) {
        tryKickBomb(state, player, ix, 0, events);
      }

      // Corner-assist: snap along Y toward nearest open row lane
      const curCol = Math.floor(player.x);
      const curRow = Math.floor(player.y);
      const aheadCol = curCol + ix;
      const laneCenterY = curRow + 0.5;
      const offsetY = player.y - laneCenterY;

      let assistDir = 0;
      if (!isCellBlockedForPlayer(state, aheadCol, curRow, player.id)) {
        // Ahead row is open, we're just snagging an upper or lower corner!
        assistDir = offsetY > 0.01 ? -1 : offsetY < -0.01 ? 1 : 0;
      } else if (
        offsetY > 0.04 &&
        offsetY <= CORNER_ASSIST_THRESHOLD + 0.15 &&
        !isCellBlockedForPlayer(state, aheadCol, curRow + 1, player.id) &&
        !isCellBlockedForPlayer(state, curCol, curRow + 1, player.id)
      ) {
        assistDir = 1;
      } else if (
        offsetY < -0.04 &&
        -offsetY <= CORNER_ASSIST_THRESHOLD + 0.15 &&
        !isCellBlockedForPlayer(state, aheadCol, curRow - 1, player.id) &&
        !isCellBlockedForPlayer(state, curCol, curRow - 1, player.id)
      ) {
        assistDir = -1;
      }

      if (assistDir !== 0 && iy === 0) {
        const slideY = player.y + assistDir * Math.abs(moveX);
        if (!collidesAt(state, player.x, slideY, player.id)) {
          player.y = slideY;
        }
      } else {
        // Flush cleanly against the wall edge
        const edgeX =
          ix > 0
            ? Math.floor(player.x + PLAYER_HALF + Math.abs(moveX)) - PLAYER_HALF - 1e-4
            : Math.ceil(player.x - PLAYER_HALF - Math.abs(moveX)) + PLAYER_HALF + 1e-4;
        if (Math.abs(edgeX - player.x) <= Math.abs(moveX) && !collidesAt(state, edgeX, player.y, player.id)) {
          player.x = edgeX;
        }
      }
    }
  }

  // Vertical movement + horizontal corner-assist sliding
  if (moveY !== 0) {
    const nextY = player.y + moveY;
    if (!collidesAt(state, player.x, nextY, player.id)) {
      player.y = nextY;
    } else {
      if (ix === 0) {
        tryKickBomb(state, player, 0, iy, events);
      }

      const curCol = Math.floor(player.x);
      const curRow = Math.floor(player.y);
      const aheadRow = curRow + iy;
      const laneCenterX = curCol + 0.5;
      const offsetX = player.x - laneCenterX;

      let assistDir = 0;
      if (!isCellBlockedForPlayer(state, curCol, aheadRow, player.id)) {
        assistDir = offsetX > 0.01 ? -1 : offsetX < -0.01 ? 1 : 0;
      } else if (
        offsetX > 0.04 &&
        offsetX <= CORNER_ASSIST_THRESHOLD + 0.15 &&
        !isCellBlockedForPlayer(state, curCol + 1, aheadRow, player.id) &&
        !isCellBlockedForPlayer(state, curCol + 1, curRow, player.id)
      ) {
        assistDir = 1;
      } else if (
        offsetX < -0.04 &&
        -offsetX <= CORNER_ASSIST_THRESHOLD + 0.15 &&
        !isCellBlockedForPlayer(state, curCol - 1, aheadRow, player.id) &&
        !isCellBlockedForPlayer(state, curCol - 1, curRow, player.id)
      ) {
        assistDir = -1;
      }

      if (assistDir !== 0 && ix === 0) {
        const slideX = player.x + assistDir * Math.abs(moveY);
        if (!collidesAt(state, slideX, player.y, player.id)) {
          player.x = slideX;
        }
      } else {
        const edgeY =
          iy > 0
            ? Math.floor(player.y + PLAYER_HALF + Math.abs(moveY)) - PLAYER_HALF - 1e-4
            : Math.ceil(player.y - PLAYER_HALF - Math.abs(moveY)) + PLAYER_HALF + 1e-4;
        if (Math.abs(edgeY - player.y) <= Math.abs(moveY) && !collidesAt(state, player.x, edgeY, player.id)) {
          player.y = edgeY;
        }
      }
    }
  }

  player.vx = (player.x - oldX) / Math.max(dt, 1e-5);
  player.vy = (player.y - oldY) / Math.max(dt, 1e-5);

  const movedDist = Math.hypot(player.x - oldX, player.y - oldY);
  if (movedDist > 1e-4) {
    player.walkPhase += movedDist * 4.5;
  } else {
    player.walkPhase = 0;
  }
}

export function tryPlaceBomb(state: GameState, player: Player, events: GameEvent[]): boolean {
  if (!player.alive) return false;

  const activeOwned = state.bombs.filter((b) => b.ownerId === player.id).length;
  if (activeOwned >= player.maxBombs) return false;

  const col = Math.floor(player.x);
  const row = Math.floor(player.y);

  if (isSolidTile(getTile(state, col, row))) return false;
  if (bombAtTile(state, col, row)) return false;

  // Anyone currently overlapping this tile can walk off the newly placed bomb
  const passableBy: number[] = [];
  for (const p of state.players) {
    if (p.alive && boxOverlapsCell(p.x, p.y, PLAYER_HALF, col, row)) {
      passableBy.push(p.id);
    }
  }

  const maxFuse = getPlayerFuse(player);
  const bomb: Bomb = {
    id: state.nextEntityId++,
    ownerId: player.id,
    col,
    row,
    x: col + 0.5,
    y: row + 0.5,
    vx: 0,
    vy: 0,
    fuse: maxFuse,
    maxFuse,
    range: player.blastRange,
    power: player.blastPower,
    fastLevel: player.fuseLevel,
    passableBy,
    chainDepth: 0,
  };

  state.bombs.push(bomb);
  player.stats.bombsLaid += 1;

  events.push({
    type: 'bomb_place',
    x: bomb.x,
    y: bomb.y,
    ownerId: player.id,
    power: bomb.power,
    fastLevel: bomb.fastLevel,
  });

  return true;
}

function updateBombPassThrough(state: GameState): void {
  for (const bomb of state.bombs) {
    if (bomb.passableBy.length === 0) continue;
    bomb.passableBy = bomb.passableBy.filter((pid) => {
      const p = state.players[pid as 0 | 1];
      if (!p || !p.alive) return false;
      return boxOverlapsCell(p.x, p.y, PLAYER_HALF, bomb.col, bomb.row);
    });
  }
}

function updateSlidingBombs(state: GameState, dt: number): void {
  for (const bomb of state.bombs) {
    if (bomb.vx === 0 && bomb.vy === 0) continue;

    const dirX = Math.sign(bomb.vx);
    const dirY = Math.sign(bomb.vy);
    const nextX = bomb.x + bomb.vx * dt;
    const nextY = bomb.y + bomb.vy * dt;

    // Look ahead to the tile the bomb's leading edge is entering
    const leadCol = Math.floor(nextX + dirX * 0.48);
    const leadRow = Math.floor(nextY + dirY * 0.48);

    let blocked = false;
    if (leadCol !== bomb.col || leadRow !== bomb.row) {
      if (isSolidTile(getTile(state, leadCol, leadRow))) {
        blocked = true;
      } else if (bombAtTile(state, leadCol, leadRow, bomb.id)) {
        blocked = true;
      } else {
        for (const p of state.players) {
          if (p.alive && boxOverlapsCell(p.x, p.y, PLAYER_HALF * 0.82, leadCol, leadRow)) {
            blocked = true;
            break;
          }
        }
      }
    }

    if (blocked) {
      bomb.x = bomb.col + 0.5;
      bomb.y = bomb.row + 0.5;
      bomb.vx = 0;
      bomb.vy = 0;
    } else {
      bomb.x = nextX;
      bomb.y = nextY;
      bomb.col = Math.floor(bomb.x);
      bomb.row = Math.floor(bomb.y);

      // If a sliding bomb slides directly into an active blast, detonate immediately!
      for (const blast of state.blasts) {
        if (blast.cells.some((c) => c.col === bomb.col && c.row === bomb.row)) {
          bomb.fuse = Math.min(bomb.fuse, 0.01);
          bomb.vx = 0;
          bomb.vy = 0;
          bomb.x = bomb.col + 0.5;
          bomb.y = bomb.row + 0.5;
          break;
        }
      }
    }
  }
}

function revealPowerUp(state: GameState, col: number, row: number): PowerUpType | undefined {
  const idx = tileIndex(col, row, state.cols);
  const pu = state.hiddenPowerUps[idx];
  if (!pu) return undefined;
  delete state.hiddenPowerUps[idx];
  state.powerUps.push({
    id: state.nextEntityId++,
    type: pu,
    col,
    row,
    age: 0,
    immuneTimer: 0.62, // Safe during the blast that uncovered it!
  });
  return pu;
}

export function detonateBomb(state: GameState, bomb: Bomb, events: GameEvent[]): void {
  const owner = state.players[bomb.ownerId];
  if (owner && bomb.chainDepth + 1 > owner.stats.maxChain) {
    owner.stats.maxChain = bomb.chainDepth + 1;
  }

  const cells: BlastCell[] = [
    { col: bomb.col, row: bomb.row, axis: 'center', endDir: null, dist: 0 },
  ];

  const dirs: Array<{ dx: number; dy: number; axis: 'horiz' | 'vert'; dir: FacingDir }> = [
    { dx: 1, dy: 0, axis: 'horiz', dir: 'right' },
    { dx: -1, dy: 0, axis: 'horiz', dir: 'left' },
    { dx: 0, dy: 1, axis: 'vert', dir: 'down' },
    { dx: 0, dy: -1, axis: 'vert', dir: 'up' },
  ];

  // Power level determines crate piercing:
  // power 0 -> 0 pierce (stops at first crate, 1 dmg)
  // power 1 -> 1 pierce (2 dmg; one-shots armored crate, pierces 1 soft crate!)
  // power 2 -> 2 pierce (pierces 2 crates!)
  // power 3 -> 99 (pierces ALL crates in line!)
  const initialPierce = bomb.power >= MAX_POWER_CAP ? 99 : bomb.power;

  for (const { dx, dy, axis, dir } of dirs) {
    let pierceLeft = initialPierce;
    const armCells: BlastCell[] = [];

    for (let step = 1; step <= bomb.range; step++) {
      const c = bomb.col + dx * step;
      const r = bomb.row + dy * step;
      const tile = getTile(state, c, r);

      if (tile === TileType.Wall || tile === TileType.SuddenWall) {
        break;
      }

      const cell: BlastCell = { col: c, row: r, axis, endDir: null, dist: step };

      if (tile === TileType.Crate) {
        armCells.push(cell);
        state.tiles[tileIndex(c, r, state.cols)] = TileType.Empty;
        if (owner) owner.stats.cratesBroken += 1;
        const revealed = revealPowerUp(state, c, r);
        events.push({ type: 'crate_break', col: c, row: r, armored: false, powerUp: revealed });

        if (pierceLeft > 0) {
          pierceLeft -= 1;
          continue;
        }
        break;
      }

      if (tile === TileType.Armored) {
        armCells.push(cell);
        if (bomb.power >= 1) {
          // Stronger blast shatters armored crate in 1 hit!
          state.tiles[tileIndex(c, r, state.cols)] = TileType.Empty;
          if (owner) owner.stats.cratesBroken += 1;
          const revealed = revealPowerUp(state, c, r);
          events.push({ type: 'crate_break', col: c, row: r, armored: true, powerUp: revealed });

          // Armored takes 2 pierce capacity unless max power
          if (pierceLeft >= 2) {
            pierceLeft -= 2;
            continue;
          }
          break;
        } else {
          // Normal blast cracks the armored crate
          state.tiles[tileIndex(c, r, state.cols)] = TileType.ArmoredCracked;
          events.push({ type: 'armor_crack', col: c, row: r });
          break;
        }
      }

      if (tile === TileType.ArmoredCracked) {
        armCells.push(cell);
        state.tiles[tileIndex(c, r, state.cols)] = TileType.Empty;
        if (owner) owner.stats.cratesBroken += 1;
        const revealed = revealPowerUp(state, c, r);
        events.push({ type: 'crate_break', col: c, row: r, armored: true, powerUp: revealed });

        if (pierceLeft > 0) {
          pierceLeft -= 1;
          continue;
        }
        break;
      }

      // Empty tile
      armCells.push(cell);

      // Trigger chain detonation on another bomb
      const hitBomb = bombAtTile(state, c, r, bomb.id);
      if (hitBomb) {
        if (hitBomb.fuse > CHAIN_TRIGGER_DELAY) {
          hitBomb.fuse = CHAIN_TRIGGER_DELAY;
        }
        hitBomb.chainDepth = Math.max(hitBomb.chainDepth, bomb.chainDepth + 1);
      }

      // Burn uncollected vulnerable powerups
      for (let i = state.powerUps.length - 1; i >= 0; i--) {
        const pu = state.powerUps[i];
        if (pu.col === c && pu.row === r && pu.immuneTimer <= 0) {
          state.powerUps.splice(i, 1);
          events.push({ type: 'powerup_burn', col: c, row: r });
        }
      }
    }

    if (armCells.length > 0) {
      armCells[armCells.length - 1].endDir = dir;
      cells.push(...armCells);
    }
  }

  const duration = getBlastDuration(bomb.fastLevel);
  const blast: Blast = {
    id: state.nextEntityId++,
    ownerId: bomb.ownerId,
    originCol: bomb.col,
    originRow: bomb.row,
    cells,
    power: bomb.power,
    fastLevel: bomb.fastLevel,
    timer: duration,
    duration,
    chainDepth: bomb.chainDepth,
  };
  state.blasts.push(blast);

  events.push({
    type: 'explosion',
    col: bomb.col,
    row: bomb.row,
    range: bomb.range,
    power: bomb.power,
    fastLevel: bomb.fastLevel,
    chainDepth: bomb.chainDepth,
    cells: cells.map((c) => ({ col: c.col, row: c.row })),
  });
}

function applyPowerUp(player: Player, type: PowerUpType): void {
  player.stats.powerUpsCollected += 1;
  switch (type) {
    case 'bomb':
      player.maxBombs = Math.min(player.maxBombs + 1, MAX_BOMBS_CAP);
      break;
    case 'range':
      player.blastRange = Math.min(player.blastRange + 1, MAX_RANGE_CAP);
      break;
    case 'power':
      player.blastPower = Math.min(player.blastPower + 1, MAX_POWER_CAP);
      break;
    case 'fuse':
      player.fuseLevel = Math.min(player.fuseLevel + 1, MAX_FUSE_LEVEL);
      break;
    case 'speed':
      player.speedLevel = Math.min(player.speedLevel + 1, MAX_SPEED_LEVEL);
      break;
    case 'kick':
      player.hasKick = true;
      break;
  }
}

function updatePowerUps(state: GameState, dt: number, events: GameEvent[]): void {
  for (let i = state.powerUps.length - 1; i >= 0; i--) {
    const item = state.powerUps[i];
    item.age += dt;
    if (item.immuneTimer > 0) {
      item.immuneTimer = Math.max(0, item.immuneTimer - dt);
    }

    // Check player pickups
    let collected = false;
    for (const player of state.players) {
      if (!player.alive) continue;
      if (Math.hypot(player.x - (item.col + 0.5), player.y - (item.row + 0.5)) < 0.54) {
        applyPowerUp(player, item.type);
        events.push({
          type: 'pickup',
          playerId: player.id,
          powerUp: item.type,
          col: item.col,
          row: item.row,
        });
        state.powerUps.splice(i, 1);
        collected = true;
        break;
      }
    }
    if (collected) continue;
  }
}

function killPlayer(state: GameState, player: Player, events: GameEvent[]): void {
  if (!player.alive) return;
  player.alive = false;
  player.deathTimer = 0.001;
  player.vx = 0;
  player.vy = 0;
  events.push({ type: 'player_ko', playerId: player.id, x: player.x, y: player.y });

  if (state.pendingDeathTimer < 0) {
    state.pendingDeathTimer = DOUBLE_KO_GRACE;
  }
}

function updateBlastHits(state: GameState, events: GameEvent[]): void {
  for (const blast of state.blasts) {
    // Only lethal during first 82% of blast lifetime (forgiveness during tail smoke)
    const elapsedRatio = 1 - blast.timer / blast.duration;
    if (elapsedRatio > 0.82) continue;

    for (const cell of blast.cells) {
      // Check players
      for (const player of state.players) {
        if (!player.alive) continue;
        if (boxOverlapsCell(player.x, player.y, PLAYER_HURT_RADIUS, cell.col, cell.row)) {
          killPlayer(state, player, events);
        }
      }

      // Check bombs that wandered into an active blast
      const hitBomb = bombAtTile(state, cell.col, cell.row);
      if (hitBomb && hitBomb.fuse > CHAIN_TRIGGER_DELAY) {
        hitBomb.fuse = CHAIN_TRIGGER_DELAY;
        hitBomb.chainDepth = Math.max(hitBomb.chainDepth, blast.chainDepth + 1);
      }
    }
  }
}

function updateSuddenDeath(state: GameState, dt: number, events: GameEvent[]): void {
  const sd = state.suddenDeath;
  if (!sd.active) {
    if (state.roundTimer <= HURRY_UP_THRESHOLD) {
      sd.active = true;
      sd.index = 0;
      sd.nextTimer = 1.2; // Brief warning before first steel block drops
      const first = SUDDEN_DEATH_SPIRAL[0];
      if (first) {
        sd.warningCol = first[0];
        sd.warningRow = first[1];
      }
      events.push({ type: 'sudden_start' });
    }
    return;
  }

  // Advance past any already-solid pillar tiles so spiral only drops on interior cells
  while (
    sd.index < SUDDEN_DEATH_SPIRAL.length - 1 &&
    getTile(state, SUDDEN_DEATH_SPIRAL[sd.index][0], SUDDEN_DEATH_SPIRAL[sd.index][1]) === TileType.Wall
  ) {
    sd.index++;
  }

  if (sd.index >= SUDDEN_DEATH_SPIRAL.length - 1) {
    sd.warningCol = -1;
    sd.warningRow = -1;
    return;
  }

  const [col, row] = SUDDEN_DEATH_SPIRAL[sd.index];
  sd.warningCol = col;
  sd.warningRow = row;

  sd.nextTimer -= dt;
  if (sd.nextTimer <= 0) {
    sd.nextTimer = SUDDEN_BLOCK_INTERVAL;
    sd.index++;

    const idx = tileIndex(col, row, state.cols);
    state.tiles[idx] = TileType.SuddenWall;
    delete state.hiddenPowerUps[idx];

    // Destroy any powerups or bombs on this cell
    state.powerUps = state.powerUps.filter((pu) => !(pu.col === col && pu.row === row));
    state.bombs = state.bombs.filter((b) => !(b.col === col && b.row === row));

    // Crush any player caught on this tile!
    for (const player of state.players) {
      if (player.alive && boxOverlapsCell(player.x, player.y, PLAYER_HURT_RADIUS, col, row)) {
        killPlayer(state, player, events);
      }
    }

    events.push({ type: 'sudden_block', col, row });

    // Set next warning preview
    let look = sd.index;
    while (
      look < SUDDEN_DEATH_SPIRAL.length - 1 &&
      getTile(state, SUDDEN_DEATH_SPIRAL[look][0], SUDDEN_DEATH_SPIRAL[look][1]) === TileType.Wall
    ) {
      look++;
    }
    if (look < SUDDEN_DEATH_SPIRAL.length - 1) {
      sd.warningCol = SUDDEN_DEATH_SPIRAL[look][0];
      sd.warningRow = SUDDEN_DEATH_SPIRAL[look][1];
    } else {
      sd.warningCol = -1;
      sd.warningRow = -1;
    }
  }
}

function finalizeRoundOutcome(state: GameState, events: GameEvent[]): void {
  const p0Alive = state.players[0].alive;
  const p1Alive = state.players[1].alive;

  let winnerId: 0 | 1 | -1 = -1;
  if (p0Alive && !p1Alive) {
    winnerId = 0;
    state.players[0].wins += 1;
  } else if (p1Alive && !p0Alive) {
    winnerId = 1;
    state.players[1].wins += 1;
  }

  state.lastRoundWinner = winnerId;

  if (winnerId !== -1 && state.players[winnerId].wins >= state.config.winsToTake) {
    state.phase = 'match_over';
    state.matchWinner = winnerId;
    state.phaseTimer = 0;
    events.push({ type: 'round_end', winnerId });
    events.push({ type: 'match_end', winnerId });
  } else {
    state.phase = 'round_over';
    state.phaseTimer = ROUND_OVER_DURATION;
    events.push({ type: 'round_end', winnerId });
  }
}

/**
 * Advances the authoritative simulation by one fixed step (dt seconds).
 * Returns discrete gameplay events for sound & VFX triggers.
 */
export function stepGame(
  state: GameState,
  inputs: [PlayerInput, PlayerInput],
  dt: number,
): GameEvent[] {
  const events: GameEvent[] = [];
  state.tick += 1;
  state.time += dt;

  // Update death animation timers even during round_over
  for (const p of state.players) {
    if (!p.alive && p.deathTimer > 0) {
      p.deathTimer += dt;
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
    // Let active blasts keep fading cleanly while celebrating
    for (let i = state.blasts.length - 1; i >= 0; i--) {
      state.blasts[i].timer -= dt;
      if (state.blasts[i].timer <= 0) state.blasts.splice(i, 1);
    }
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) {
      startNextRound(state);
    }
    return events;
  }

  if (state.phase === 'match_over') {
    for (let i = state.blasts.length - 1; i >= 0; i--) {
      state.blasts[i].timer -= dt;
      if (state.blasts[i].timer <= 0) state.blasts.splice(i, 1);
    }
    return events;
  }

  // === PLAYING PHASE ===
  state.roundTimer = Math.max(0, state.roundTimer - dt);

  // 1. Player movement & bomb placement
  for (let i = 0; i < 2; i++) {
    const player = state.players[i];
    const input = inputs[i];
    movePlayerWithAssist(state, player, input, dt, events);
    if (input.placeBomb) {
      tryPlaceBomb(state, player, events);
    }
  }

  // 2. Update bomb pass-through grace and sliding bombs
  updateBombPassThrough(state);
  updateSlidingBombs(state, dt);

  // 3. Tick bomb fuses & detonate ready bombs
  const toDetonate: Bomb[] = [];
  for (const bomb of state.bombs) {
    bomb.fuse -= dt;
    if (bomb.fuse <= 0) {
      toDetonate.push(bomb);
    }
  }
  if (toDetonate.length > 0) {
    const detIds = new Set(toDetonate.map((b) => b.id));
    state.bombs = state.bombs.filter((b) => !detIds.has(b.id));
    for (const bomb of toDetonate) {
      detonateBomb(state, bomb, events);
    }
  }

  // 4. Tick blasts & check lethal hits
  updateBlastHits(state, events);
  for (let i = state.blasts.length - 1; i >= 0; i--) {
    state.blasts[i].timer -= dt;
    if (state.blasts[i].timer <= 0) {
      state.blasts.splice(i, 1);
    }
  }

  // 5. Power-up pickups & age
  updatePowerUps(state, dt, events);

  // 6. Sudden death spiral blocks
  updateSuddenDeath(state, dt, events);

  // 7. Check round termination (with brief double-KO grace window)
  if (state.pendingDeathTimer >= 0) {
    state.pendingDeathTimer -= dt;
    if (state.pendingDeathTimer <= 0 || (!state.players[0].alive && !state.players[1].alive)) {
      state.pendingDeathTimer = -1;
      finalizeRoundOutcome(state, events);
    }
  } else if (state.roundTimer <= 0) {
    // Time expired with both alive -> draw round
    finalizeRoundOutcome(state, events);
  }

  return events;
}

/** Serialize authoritative state into a compact wire snapshot for P2P sync */
export function encodeSnapshot(state: GameState, ackSeq?: number): WireSnapshot {
  const mapPlayer = (p: Player) => ({
    n: p.name,
    x: Math.round(p.x * 1000) / 1000,
    y: Math.round(p.y * 1000) / 1000,
    vx: Math.round(p.vx * 100) / 100,
    vy: Math.round(p.vy * 100) / 100,
    f: p.facing,
    wp: Math.round(p.walkPhase * 100) / 100,
    a: p.alive,
    dt: Math.round(p.deathTimer * 1000) / 1000,
    mb: p.maxBombs,
    br: p.blastRange,
    bp: p.blastPower,
    fl: p.fuseLevel,
    sl: p.speedLevel,
    hk: p.hasKick,
    w: p.wins,
    st: { ...p.stats },
  });

  return {
    t: state.tick,
    tm: Math.round(state.time * 1000) / 1000,
    rd: state.round,
    ph: state.phase,
    pt: Math.round(state.phaseTimer * 1000) / 1000,
    rt: Math.round(state.roundTimer * 100) / 100,
    rdur: state.roundDuration,
    lrw: state.lastRoundWinner,
    mw: state.matchWinner,
    tiles: state.tiles.slice(),
    p: [mapPlayer(state.players[0]), mapPlayer(state.players[1])],
    b: state.bombs.map((b) => ({
      id: b.id,
      o: b.ownerId,
      c: b.col,
      r: b.row,
      x: Math.round(b.x * 1000) / 1000,
      y: Math.round(b.y * 1000) / 1000,
      vx: Math.round(b.vx * 100) / 100,
      vy: Math.round(b.vy * 100) / 100,
      f: Math.round(b.fuse * 1000) / 1000,
      mf: Math.round(b.maxFuse * 1000) / 1000,
      rg: b.range,
      pw: b.power,
      fl: b.fastLevel,
      pb: b.passableBy,
      cd: b.chainDepth,
    })),
    bl: state.blasts.map((bl) => ({
      id: bl.id,
      o: bl.ownerId,
      oc: bl.originCol,
      or: bl.originRow,
      cs: bl.cells,
      pw: bl.power,
      fl: bl.fastLevel,
      t: Math.round(bl.timer * 1000) / 1000,
      d: Math.round(bl.duration * 1000) / 1000,
      cd: bl.chainDepth,
    })),
    pu: state.powerUps.map((pu) => ({
      id: pu.id,
      tp: pu.type,
      c: pu.col,
      r: pu.row,
      ag: Math.round(pu.age * 100) / 100,
      im: Math.round(pu.immuneTimer * 100) / 100,
    })),
    sd: { ...state.suddenDeath },
    ackSeq,
  };
}

/** Apply incoming host snapshot onto guest's local render/predicted state */
export function applySnapshot(
  state: GameState,
  snap: WireSnapshot,
  smoothLocalPlayerId?: 0 | 1,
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
  state.tiles = snap.tiles.slice();

  for (let i = 0; i < 2; i++) {
    const src = snap.p[i];
    const dst = state.players[i];
    dst.name = src.n;

    if (smoothLocalPlayerId === i && !roundChanged && dst.alive && src.a) {
      // Smoothly reconcile predicted local player against authoritative host position
      const err = Math.hypot(src.x - dst.x, src.y - dst.y);
      if (err > 0.65) {
        dst.x = src.x;
        dst.y = src.y;
      } else {
        dst.x += (src.x - dst.x) * 0.38;
        dst.y += (src.y - dst.y) * 0.38;
      }
    } else if (smoothLocalPlayerId !== undefined && !roundChanged && dst.alive && src.a) {
      // Gently blend remote player to avoid micro-stutter on network jitter
      const err = Math.hypot(src.x - dst.x, src.y - dst.y);
      if (err > 1.2) {
        dst.x = src.x;
        dst.y = src.y;
      } else {
        dst.x += (src.x - dst.x) * 0.65;
        dst.y += (src.y - dst.y) * 0.65;
      }
    } else {
      dst.x = src.x;
      dst.y = src.y;
    }

    dst.vx = src.vx;
    dst.vy = src.vy;
    dst.facing = src.f;
    dst.walkPhase = src.wp;
    dst.alive = src.a;
    dst.deathTimer = src.dt;
    dst.maxBombs = src.mb;
    dst.blastRange = src.br;
    dst.blastPower = src.bp;
    dst.fuseLevel = src.fl;
    dst.speedLevel = src.sl;
    dst.hasKick = src.hk;
    dst.wins = src.w;
    dst.stats = { ...src.st };
  }

  state.bombs = snap.b.map((b) => ({
    id: b.id,
    ownerId: b.o,
    col: b.c,
    row: b.r,
    x: b.x,
    y: b.y,
    vx: b.vx,
    vy: b.vy,
    fuse: b.f,
    maxFuse: b.mf,
    range: b.rg,
    power: b.pw,
    fastLevel: b.fl,
    passableBy: b.pb,
    chainDepth: b.cd,
  }));

  state.blasts = snap.bl.map((bl) => ({
    id: bl.id,
    ownerId: bl.o,
    originCol: bl.oc,
    originRow: bl.or,
    cells: bl.cs,
    power: bl.pw,
    fastLevel: bl.fl,
    timer: bl.t,
    duration: bl.d,
    chainDepth: bl.cd,
  }));

  state.powerUps = snap.pu.map((pu) => ({
    id: pu.id,
    type: pu.tp,
    col: pu.c,
    row: pu.r,
    age: pu.ag,
    immuneTimer: pu.im,
  }));

  state.suddenDeath = { ...snap.sd };
}
