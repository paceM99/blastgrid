import { MAX_POWER_CAP } from './constants';
import { getPlayerFuse, getPlayerSpeed, getTile, isSolidTile } from './engine';
import { tileIndex } from './maps';
import {
  TileType,
  type AiDifficulty,
  type Bomb,
  type GameState,
  type PlayerInput,
} from './types';

interface GridPos {
  c: number;
  r: number;
}

const DIRS: ReadonlyArray<GridPos> = [
  { c: 1, r: 0 },
  { c: -1, r: 0 },
  { c: 0, r: 1 },
  { c: 0, r: -1 },
];

/**
 * Returns a danger map where each tile stores the minimum seconds until
 * lethal fire/crush hits that tile (0 = active blast right now, Infinity = safe).
 */
function buildDangerMap(state: GameState, extraBomb?: { col: number; row: number; range: number; power: number; fuse: number }): Float32Array {
  const total = state.cols * state.rows;
  const danger = new Float32Array(total);
  danger.fill(Infinity);

  // Active blasts are immediate danger (0s)
  for (const blast of state.blasts) {
    const elapsedRatio = 1 - blast.timer / blast.duration;
    if (elapsedRatio > 0.85) continue;
    for (const cell of blast.cells) {
      danger[tileIndex(cell.col, cell.row, state.cols)] = 0;
    }
  }

  // Sudden death next drop tile is imminent danger
  if (state.suddenDeath.active && state.suddenDeath.warningCol >= 0) {
    const idx = tileIndex(state.suddenDeath.warningCol, state.suddenDeath.warningRow, state.cols);
    danger[idx] = Math.min(danger[idx], Math.max(0.1, state.suddenDeath.nextTimer));
  }

  // Collect all bombs (including hypothetical new bomb for escape checks)
  const bombs: Array<{ col: number; row: number; range: number; power: number; fuse: number }> = state.bombs.map((b: Bomb) => ({
    col: b.col,
    row: b.row,
    range: b.range,
    power: b.power,
    fuse: Math.max(0.05, b.fuse),
  }));
  if (extraBomb) {
    bombs.push(extraBomb);
  }

  // Propagate chain fuses iteratively (2 passes covers multi-bomb chains cleanly)
  for (let pass = 0; pass < 2; pass++) {
    for (const b of bombs) {
      const originIdx = tileIndex(b.col, b.row, state.cols);
      danger[originIdx] = Math.min(danger[originIdx], b.fuse);

      const initialPierce = b.power >= MAX_POWER_CAP ? 99 : b.power;
      for (const d of DIRS) {
        let pierce = initialPierce;
        for (let step = 1; step <= b.range; step++) {
          const c = b.col + d.c * step;
          const r = b.row + d.r * step;
          const t = getTile(state, c, r);
          if (t === TileType.Wall || t === TileType.SuddenWall) break;

          const idx = tileIndex(c, r, state.cols);
          danger[idx] = Math.min(danger[idx], b.fuse);

          // Check chain trigger on another bomb
          for (const other of bombs) {
            if (other !== b && other.col === c && other.row === r) {
              other.fuse = Math.min(other.fuse, b.fuse + 0.06);
            }
          }

          if (t === TileType.Crate || t === TileType.ArmoredCracked) {
            if (pierce > 0) {
              pierce -= 1;
              continue;
            }
            break;
          }
          if (t === TileType.Armored) {
            if (b.power >= 1 && pierce >= 2) {
              pierce -= 2;
              continue;
            }
            break;
          }
        }
      }
    }
  }

  return danger;
}

function isWalkableForAi(state: GameState, c: number, r: number, playerId: 0 | 1, startC: number, startR: number): boolean {
  if (isSolidTile(getTile(state, c, r))) return false;
  if (c === startC && r === startR) return true;
  for (const b of state.bombs) {
    if (b.col === c && b.row === r && !b.passableBy.includes(playerId)) {
      return false;
    }
  }
  return true;
}

interface BfsNode {
  c: number;
  r: number;
  dist: number;
  firstDir: GridPos | null;
}

function runBfs(
  state: GameState,
  startC: number,
  startR: number,
  playerId: 0 | 1,
  danger: Float32Array,
  speed: number,
  allowDanger: boolean,
): BfsNode[] {
  const visited = new Uint8Array(state.cols * state.rows);
  const queue: BfsNode[] = [{ c: startC, r: startR, dist: 0, firstDir: null }];
  visited[tileIndex(startC, startR, state.cols)] = 1;

  const result: BfsNode[] = [];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    result.push(cur);

    for (const d of DIRS) {
      const nc = cur.c + d.c;
      const nr = cur.r + d.r;
      if (nc <= 0 || nc >= state.cols - 1 || nr <= 0 || nr >= state.rows - 1) continue;
      const idx = tileIndex(nc, nr, state.cols);
      if (visited[idx]) continue;
      if (!isWalkableForAi(state, nc, nr, playerId, startC, startR)) continue;

      const arriveTime = (cur.dist + 1) / speed;
      const cellDanger = danger[idx];

      // Never walk into an active explosion or one that pops before we pass through
      if (cellDanger <= 0.05) continue;
      if (!allowDanger && cellDanger < Infinity) continue;
      if (allowDanger && cellDanger < arriveTime + 0.28) continue;

      visited[idx] = 1;
      queue.push({
        c: nc,
        r: nr,
        dist: cur.dist + 1,
        firstDir: cur.firstDir ?? d,
      });
    }
  }

  return result;
}

function canEscapeFromBomb(
  state: GameState,
  col: number,
  row: number,
  playerId: 0 | 1,
  range: number,
  power: number,
  fuse: number,
  speed: number,
): boolean {
  const danger = buildDangerMap(state, { col, row, range, power, fuse });
  const nodes = runBfs(state, col, row, playerId, danger, speed, true);
  // Need at least one completely safe reachable tile that we can arrive at with comfortable margin
  for (const n of nodes) {
    if (n.dist === 0) continue;
    const idx = tileIndex(n.c, n.r, state.cols);
    const arriveTime = n.dist / speed;
    if (danger[idx] === Infinity && arriveTime < fuse - 0.32) {
      return true;
    }
  }
  return false;
}

function bombTargetScore(state: GameState, col: number, row: number, range: number, power: number, enemyCol: number, enemyRow: number): number {
  let score = 0;
  const initialPierce = power >= MAX_POWER_CAP ? 99 : power;

  for (const d of DIRS) {
    let pierce = initialPierce;
    for (let step = 1; step <= range; step++) {
      const c = col + d.c * step;
      const r = row + d.r * step;
      const t = getTile(state, c, r);
      if (t === TileType.Wall || t === TileType.SuddenWall) break;

      if (c === enemyCol && r === enemyRow) {
        score += 18;
      }
      if (t === TileType.Crate || t === TileType.ArmoredCracked) {
        score += 4;
        if (pierce > 0) {
          pierce -= 1;
          continue;
        }
        break;
      }
      if (t === TileType.Armored) {
        score += power >= 1 ? 6 : 2.5;
        if (power >= 1 && pierce >= 2) {
          pierce -= 2;
          continue;
        }
        break;
      }
    }
  }
  return score;
}

export class BotController {
  private decisionCooldown = 0;
  private cachedInput: PlayerInput = { dx: 0, dy: 0, placeBomb: false };
  private bombCooldown = 0;

  reset(): void {
    this.decisionCooldown = 0;
    this.bombCooldown = 0;
    this.cachedInput = { dx: 0, dy: 0, placeBomb: false };
  }

  computeInput(
    state: GameState,
    playerId: 0 | 1,
    difficulty: AiDifficulty,
    dt: number,
  ): PlayerInput {
    const me = state.players[playerId];
    const enemy = state.players[playerId === 0 ? 1 : 0];
    if (!me.alive || state.phase !== 'playing') {
      return { dx: 0, dy: 0, placeBomb: false };
    }

    this.bombCooldown = Math.max(0, this.bombCooldown - dt);
    this.decisionCooldown -= dt;

    const thinkInterval =
      difficulty === 'chill' ? 0.16 : difficulty === 'sharp' ? 0.08 : 0.03;

    if (this.decisionCooldown > 0) {
      // Keep moving smoothly toward current target tile between thinks, never re-triggering placeBomb twice
      return { dx: this.cachedInput.dx, dy: this.cachedInput.dy, placeBomb: false };
    }
    this.decisionCooldown = thinkInterval;

    const myC = Math.floor(me.x);
    const myR = Math.floor(me.y);
    const enemyC = Math.floor(enemy.x);
    const enemyR = Math.floor(enemy.y);
    const speed = getPlayerSpeed(me);
    const danger = buildDangerMap(state);
    const myIdx = tileIndex(myC, myR, state.cols);

    // 1. PRIORITY ONE: ESCAPE DANGER!
    if (danger[myIdx] < Infinity) {
      const nodes = runBfs(state, myC, myR, playerId, danger, speed, true);
      let bestEscape: BfsNode | null = null;
      let bestScore = -Infinity;

      for (const n of nodes) {
        if (n.dist === 0) continue;
        const idx = tileIndex(n.c, n.r, state.cols);
        const safeBonus = danger[idx] === Infinity ? 1000 : danger[idx] * 40;
        const sc = safeBonus - n.dist * 12;
        if (sc > bestScore) {
          bestScore = sc;
          bestEscape = n;
        }
      }

      if (bestEscape && bestEscape.firstDir) {
        this.cachedInput = this.steerTowardStep(me.x, me.y, myC, myR, bestEscape.firstDir, false);
        return this.cachedInput;
      }
      // Stuck? Try nudging toward center of current tile
      this.cachedInput = { dx: 0, dy: 0, placeBomb: false };
      return this.cachedInput;
    }

    // 2. Safe tiles BFS for offensive / farming decisions
    const safeNodes = runBfs(state, myC, myR, playerId, danger, speed, false);
    const activeOwnedBombs = state.bombs.filter((b) => b.ownerId === playerId).length;
    const canPlaceMore =
      activeOwnedBombs < me.maxBombs &&
      this.bombCooldown <= 0 &&
      !state.bombs.some((b) => b.col === myC && b.row === myR);

    // 3. Check if laying a bomb right here is awesome AND escapable!
    if (canPlaceMore) {
      const scoreHere = bombTargetScore(
        state,
        myC,
        myR,
        me.blastRange,
        me.blastPower,
        enemyC,
        enemyR,
      );
      const bombThreshold = difficulty === 'chill' ? 4.5 : 3.5;
      const distToEnemy = Math.abs(myC - enemyC) + Math.abs(myR - enemyR);
      const aggressiveDrop =
        difficulty !== 'chill' && enemy.alive && distToEnemy <= me.blastRange + 1 && scoreHere >= 10;

      if (scoreHere >= bombThreshold || aggressiveDrop) {
        const fuse = getPlayerFuse(me);
        if (canEscapeFromBomb(state, myC, myR, playerId, me.blastRange, me.blastPower, fuse, speed)) {
          this.bombCooldown = difficulty === 'chill' ? 1.1 : difficulty === 'sharp' ? 0.55 : 0.28;
          // Immediately pair bomb drop with first escape step
          const postDanger = buildDangerMap(state, {
            col: myC,
            row: myR,
            range: me.blastRange,
            power: me.blastPower,
            fuse,
          });
          const escNodes = runBfs(state, myC, myR, playerId, postDanger, speed, true);
          const safeSpot = escNodes.find((n) => n.dist > 0 && postDanger[tileIndex(n.c, n.r, state.cols)] === Infinity);
          if (safeSpot && safeSpot.firstDir) {
            this.cachedInput = this.steerTowardStep(me.x, me.y, myC, myR, safeSpot.firstDir, true);
            return this.cachedInput;
          }
          this.cachedInput = { dx: 0, dy: 0, placeBomb: true };
          return this.cachedInput;
        }
      }
    }

    // 4. Score all safe reachable tiles: PowerUps > Escapable Bomb Spots > Attacking Enemy > Center Control
    let bestTarget: BfsNode | null = null;
    let bestUtility = -Infinity;
    const fuse = getPlayerFuse(me);

    for (const n of safeNodes) {
      let utility = -n.dist * 1.4;

      // Huge reward for grabbing power-ups!
      const pu = state.powerUps.find((p) => p.col === n.c && p.row === n.r);
      if (pu) {
        const puWeight =
          pu.type === 'power' || pu.type === 'fuse'
            ? 36
            : pu.type === 'bomb' || pu.type === 'range'
              ? 32
              : 26;
        utility += puWeight;
      }

      // Only reward bombing tiles where placing a bomb is ACTUALLY escapable!
      if (activeOwnedBombs < me.maxBombs && !state.bombs.some((b) => b.col === n.c && b.row === n.r)) {
        const bScore = bombTargetScore(state, n.c, n.r, me.blastRange, me.blastPower, enemyC, enemyR);
        if (
          bScore >= 3.5 &&
          canEscapeFromBomb(state, n.c, n.r, playerId, me.blastRange, me.blastPower, fuse, speed)
        ) {
          utility += Math.min(bScore, 24) * (difficulty === 'ruthless' ? 1.25 : 1.0);
        }
      }

      // Gentle pull toward enemy & center (keeps AI proactive and away from Sudden Death outer walls)
      if (enemy.alive) {
        const dEnemy = Math.abs(n.c - enemyC) + Math.abs(n.r - enemyR);
        utility += (20 - dEnemy) * (difficulty === 'ruthless' ? 0.6 : 0.35);
      }
      if (state.suddenDeath.active || state.roundTimer < 45) {
        const centerDist = Math.abs(n.c - Math.floor(state.cols / 2)) + Math.abs(n.r - Math.floor(state.rows / 2));
        utility += (12 - centerDist) * 1.4;
      }

      if (utility > bestUtility) {
        bestUtility = utility;
        bestTarget = n;
      }
    }

    if (bestTarget && bestTarget.firstDir) {
      this.cachedInput = this.steerTowardStep(me.x, me.y, myC, myR, bestTarget.firstDir, false);
      return this.cachedInput;
    }

    // Stay centered on current safe tile
    const offX = myC + 0.5 - me.x;
    const offY = myR + 0.5 - me.y;
    this.cachedInput = {
      dx: Math.abs(offX) > 0.08 ? Math.sign(offX) : 0,
      dy: Math.abs(offY) > 0.08 ? Math.sign(offY) : 0,
      placeBomb: false,
    };
    return this.cachedInput;
  }

  private steerTowardStep(
    px: number,
    py: number,
    curC: number,
    curR: number,
    dir: GridPos,
    placeBomb: boolean,
  ): PlayerInput {
    // Align cleanly to lane center on perpendicular axis so bot never snags
    const offX = curC + 0.5 - px;
    const offY = curR + 0.5 - py;
    if (dir.c !== 0 && Math.abs(offY) > 0.18) {
      return { dx: dir.c, dy: Math.sign(offY), placeBomb };
    }
    if (dir.r !== 0 && Math.abs(offX) > 0.18) {
      return { dx: Math.sign(offX), dy: dir.r, placeBomb };
    }
    return { dx: dir.c, dy: dir.r, placeBomb };
  }
}
