import type { FacingDir, PowerUpType } from '../game/types';

export type SpriteName =
  | 'floor_a'
  | 'floor_b'
  | 'wall_border'
  | 'wall_pillar'
  | 'crate_wood'
  | 'crate_armored'
  | 'crate_cracked'
  | 'wall_sudden'
  | 'bomb_p1'
  | 'bomb_p2'
  | 'bomb_power'
  | 'bomb_fast'
  | 'p1_down'
  | 'p1_up'
  | 'p1_left'
  | 'p1_right'
  | 'p2_down'
  | 'p2_up'
  | 'p2_left'
  | 'p2_right'
  | 'pu_bomb'
  | 'pu_range'
  | 'pu_power'
  | 'pu_fuse'
  | 'pu_speed'
  | 'pu_kick'
  | 'shadow'
  | 'warning'
  | 'ring';

export interface UVRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface SpriteAtlas {
  canvas: HTMLCanvasElement;
  uvs: Record<SpriteName, UVRect>;
}

const ATLAS_GRID = 8;
const CELL_SIZE = 128;
const ATLAS_SIZE = ATLAS_GRID * CELL_SIZE; // 1024x1024
const PAD = 3; // Inner pixel bleed guard

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawFloorTile(ctx: CanvasRenderingContext2D, alt: boolean): void {
  const bg = alt ? '#182032' : '#1c2539';
  const bevelLight = alt ? 'rgba(148,163,184,0.08)' : 'rgba(148,163,184,0.10)';
  const seam = 'rgba(6, 10, 20, 0.55)';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CELL_SIZE, CELL_SIZE);

  // Subtle recessed tactical grid frame
  ctx.strokeStyle = seam;
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, CELL_SIZE - 3, CELL_SIZE - 3);

  ctx.strokeStyle = bevelLight;
  ctx.lineWidth = 2;
  ctx.strokeRect(5, 5, CELL_SIZE - 10, CELL_SIZE - 10);

  // Tiny corner tech dots
  ctx.fillStyle = alt ? 'rgba(56, 189, 248, 0.14)' : 'rgba(148, 163, 184, 0.12)';
  const d = 14;
  for (const [cx, cy] of [
    [d, d],
    [CELL_SIZE - d, d],
    [d, CELL_SIZE - d],
    [CELL_SIZE - d, CELL_SIZE - d],
  ]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawWallBlock(ctx: CanvasRenderingContext2D, isPillar: boolean): void {
  // 2.5D beveled steel block (dark front face at bottom + brushed top face)
  const frontH = 26;
  const topH = CELL_SIZE - frontH;

  // Front shadow lip
  const frontGrad = ctx.createLinearGradient(0, topH, 0, CELL_SIZE);
  frontGrad.addColorStop(0, '#1e293b');
  frontGrad.addColorStop(1, '#0b1120');
  ctx.fillStyle = frontGrad;
  roundRect(ctx, 2, 2, CELL_SIZE - 4, CELL_SIZE - 4, 12);
  ctx.fill();

  // Top metallic plate
  const topGrad = ctx.createLinearGradient(0, 0, CELL_SIZE, topH);
  if (isPillar) {
    topGrad.addColorStop(0, '#475569');
    topGrad.addColorStop(0.5, '#334155');
    topGrad.addColorStop(1, '#1e293b');
  } else {
    topGrad.addColorStop(0, '#3b4a62');
    topGrad.addColorStop(1, '#1e293b');
  }
  ctx.fillStyle = topGrad;
  roundRect(ctx, 4, 4, CELL_SIZE - 8, topH - 2, 10);
  ctx.fill();

  // Top bright edge highlight
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
  ctx.lineWidth = 3;
  roundRect(ctx, 7, 7, CELL_SIZE - 14, topH - 8, 8);
  ctx.stroke();

  // Inner recessed panel
  ctx.fillStyle = isPillar ? '#263348' : '#222d40';
  roundRect(ctx, 18, 16, CELL_SIZE - 36, topH - 28, 6);
  ctx.fill();

  ctx.strokeStyle = isPillar ? 'rgba(56, 189, 248, 0.30)' : 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 2;
  roundRect(ctx, 18, 16, CELL_SIZE - 36, topH - 28, 6);
  ctx.stroke();

  // Corner bolts
  ctx.fillStyle = '#94a3b8';
  for (const [bx, by] of [
    [13, 13],
    [CELL_SIZE - 13, 13],
    [13, topH - 11],
    [CELL_SIZE - 13, topH - 11],
  ]) {
    ctx.beginPath();
    ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Front lip subtle tech seam
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fillRect(16, topH + 8, CELL_SIZE - 32, 4);
}

function drawWoodenCrate(ctx: CanvasRenderingContext2D): void {
  const frontH = 24;
  const topH = CELL_SIZE - frontH;

  // Front shadow face
  const fGrad = ctx.createLinearGradient(0, topH, 0, CELL_SIZE);
  fGrad.addColorStop(0, '#6d3b1b');
  fGrad.addColorStop(1, '#3b1d0b');
  ctx.fillStyle = fGrad;
  roundRect(ctx, 4, 4, CELL_SIZE - 8, CELL_SIZE - 8, 10);
  ctx.fill();

  // Top wood face
  const tGrad = ctx.createLinearGradient(0, 4, CELL_SIZE, topH);
  tGrad.addColorStop(0, '#c27838');
  tGrad.addColorStop(0.55, '#a45d24');
  tGrad.addColorStop(1, '#7c3f16');
  ctx.fillStyle = tGrad;
  roundRect(ctx, 6, 5, CELL_SIZE - 12, topH - 3, 9);
  ctx.fill();

  // Horizontal wooden slats
  ctx.strokeStyle = 'rgba(59, 29, 11, 0.5)';
  ctx.lineWidth = 3;
  for (let y = 26; y < topH - 10; y += 22) {
    ctx.beginPath();
    ctx.moveTo(14, y);
    ctx.lineTo(CELL_SIZE - 14, y);
    ctx.stroke();
  }

  // Diagonal reinforcement brace
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, 14, 13, CELL_SIZE - 28, topH - 20, 4);
  ctx.clip();
  ctx.strokeStyle = '#d48d49';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(10, topH - 4);
  ctx.lineTo(CELL_SIZE - 10, 10);
  ctx.stroke();
  ctx.strokeStyle = '#5c2d11';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(10, topH - 11);
  ctx.lineTo(CELL_SIZE - 17, 10);
  ctx.moveTo(17, topH - 4);
  ctx.lineTo(CELL_SIZE - 10, 17);
  ctx.stroke();
  ctx.restore();

  // Outer timber frame border
  ctx.strokeStyle = '#df9a54';
  ctx.lineWidth = 8;
  roundRect(ctx, 11, 10, CELL_SIZE - 22, topH - 13, 6);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(42, 19, 6, 0.65)';
  ctx.lineWidth = 2.5;
  roundRect(ctx, 6, 5, CELL_SIZE - 12, topH - 3, 9);
  ctx.stroke();

  // Nails in corners
  ctx.fillStyle = '#fef08a';
  for (const [nx, ny] of [
    [13, 12],
    [CELL_SIZE - 13, 12],
    [13, topH - 8],
    [CELL_SIZE - 13, topH - 8],
  ]) {
    ctx.beginPath();
    ctx.arc(nx, ny, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawArmoredCrate(ctx: CanvasRenderingContext2D, cracked: boolean): void {
  const frontH = 24;
  const topH = CELL_SIZE - frontH;

  // Dark basalt front lip
  ctx.fillStyle = '#1f2433';
  roundRect(ctx, 4, 4, CELL_SIZE - 8, CELL_SIZE - 8, 10);
  ctx.fill();

  // Top reinforced stone-iron body
  const tGrad = ctx.createLinearGradient(0, 5, CELL_SIZE, topH);
  tGrad.addColorStop(0, cracked ? '#645c70' : '#64748b');
  tGrad.addColorStop(0.5, cracked ? '#463f52' : '#475569');
  tGrad.addColorStop(1, '#2a3142');
  ctx.fillStyle = tGrad;
  roundRect(ctx, 6, 5, CELL_SIZE - 12, topH - 3, 9);
  ctx.fill();

  // Iron cross straps
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(CELL_SIZE / 2 - 9, 8, 18, topH - 10);
  ctx.fillRect(9, topH / 2 - 6, CELL_SIZE - 18, 16);

  ctx.fillStyle = '#334155';
  ctx.fillRect(CELL_SIZE / 2 - 6, 10, 12, topH - 14);
  ctx.fillRect(11, topH / 2 - 3, CELL_SIZE - 22, 10);

  // Center armored medallion
  ctx.fillStyle = cracked ? '#f97316' : '#cbd5e1';
  ctx.beginPath();
  ctx.arc(CELL_SIZE / 2, topH / 2 + 2, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = cracked ? '#fef08a' : '#475569';
  ctx.beginPath();
  ctx.arc(CELL_SIZE / 2, topH / 2 + 2, 6, 0, Math.PI * 2);
  ctx.fill();

  // Frame outline
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  roundRect(ctx, 8, 7, CELL_SIZE - 16, topH - 7, 8);
  ctx.stroke();

  if (cracked) {
    // Glowing molten fracture lines indicating 1 HP left!
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(22, 18);
    ctx.lineTo(52, 42);
    ctx.lineTo(44, 62);
    ctx.lineTo(74, 88);
    ctx.moveTo(104, 24);
    ctx.lineTo(76, 48);
    ctx.lineTo(96, 74);
    ctx.stroke();

    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function drawSuddenWall(ctx: CanvasRenderingContext2D): void {
  const frontH = 26;
  const topH = CELL_SIZE - frontH;

  ctx.fillStyle = '#181018';
  roundRect(ctx, 3, 3, CELL_SIZE - 6, CELL_SIZE - 6, 10);
  ctx.fill();

  const g = ctx.createLinearGradient(0, 4, CELL_SIZE, topH);
  g.addColorStop(0, '#451a2b');
  g.addColorStop(1, '#260d18');
  ctx.fillStyle = g;
  roundRect(ctx, 5, 5, CELL_SIZE - 10, topH - 3, 8);
  ctx.fill();

  // Hazard yellow-red diagonal stripes on top face
  ctx.save();
  roundRect(ctx, 13, 13, CELL_SIZE - 26, topH - 19, 4);
  ctx.clip();
  ctx.fillStyle = '#1f1620';
  ctx.fillRect(10, 10, CELL_SIZE - 20, topH - 14);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 12;
  for (let x = -CELL_SIZE; x < CELL_SIZE * 2; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, topH);
    ctx.lineTo(x + 70, 0);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 3.5;
  roundRect(ctx, 7, 7, CELL_SIZE - 14, topH - 7, 7);
  ctx.stroke();
}

function drawBomb(ctx: CanvasRenderingContext2D, variant: 'p1' | 'p2' | 'power' | 'fast'): void {
  const cx = 64;
  const cy = 72;
  const r = 38;

  const accent =
    variant === 'power'
      ? '#e879f9'
      : variant === 'fast'
        ? '#facc15'
        : variant === 'p1'
          ? '#38bdf8'
          : '#fb7185';

  // Glowing ground ring
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 22, 34, 15, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Fuse cord
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r + 4);
  ctx.quadraticCurveTo(cx + 8, cy - r - 20, cx + 26, cy - r - 14);
  ctx.stroke();

  // Fuse tip spark glow
  const sg = ctx.createRadialGradient(cx + 28, cy - r - 14, 2, cx + 28, cy - r - 14, 17);
  sg.addColorStop(0, '#ffffff');
  sg.addColorStop(0.35, '#fef08a');
  sg.addColorStop(0.75, '#f97316');
  sg.addColorStop(1, 'rgba(249,115,22,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(cx + 28, cy - r - 14, 17, 0, Math.PI * 2);
  ctx.fill();

  // Metal fuse collar
  ctx.fillStyle = '#64748b';
  roundRect(ctx, cx - 12, cy - r - 5, 24, 14, 4);
  ctx.fill();

  // Bomb glossy body
  const bg = ctx.createRadialGradient(cx - 14, cy - 16, 4, cx, cy, r);
  if (variant === 'power') {
    bg.addColorStop(0, '#581c87');
    bg.addColorStop(0.55, '#2e1065');
    bg.addColorStop(1, '#090714');
  } else {
    bg.addColorStop(0, '#475569');
    bg.addColorStop(0.55, '#1e293b');
    bg.addColorStop(1, '#090d16');
  }
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Rim highlight
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
  ctx.stroke();

  // Specular glint
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.ellipse(cx - 14, cy - 15, 11, 6, -0.6, 0, Math.PI * 2);
  ctx.fill();

  // Center badge emblem
  if (variant === 'power') {
    // 4-point plasma star
    ctx.fillStyle = '#f0abfc';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? 15 : 6;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + 4 + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (variant === 'fast') {
    // Lightning bolt
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.moveTo(cx + 4, cy - 12);
    ctx.lineTo(cx - 10, cy + 4);
    ctx.lineTo(cx + 1, cy + 4);
    ctx.lineTo(cx - 5, cy + 20);
    ctx.lineTo(cx + 11, cy + 1);
    ctx.lineTo(cx, cy + 1);
    ctx.closePath();
    ctx.fill();
  } else {
    // Glowing core dot
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy + 4, 8, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCharacter(ctx: CanvasRenderingContext2D, isP1: boolean, dir: FacingDir): void {
  const primary = isP1 ? '#0ea5e9' : '#f43f5e';
  const bright = isP1 ? '#7dd3fc' : '#fda4af';
  const dark = isP1 ? '#0369a1' : '#9f1239';
  const visorGlow = isP1 ? '#38bdf8' : '#fb7185';
  const cx = 64;

  // Boots
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.ellipse(cx - 16, 108, 13, 9, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 16, 108, 13, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.ellipse(cx - 16, 106, 9, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 16, 106, 9, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Armored suit torso
  const bodyGrad = ctx.createLinearGradient(cx - 24, 66, cx + 24, 106);
  bodyGrad.addColorStop(0, primary);
  bodyGrad.addColorStop(1, dark);
  ctx.fillStyle = bodyGrad;
  roundRect(ctx, cx - 24, 68, 48, 36, 14);
  ctx.fill();
  ctx.strokeStyle = '#0b1120';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Belt buckle
  ctx.fillStyle = '#facc15';
  roundRect(ctx, cx - 8, 86, 16, 9, 3);
  ctx.fill();

  // Arms / gloves
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  const leftHandX = dir === 'left' ? cx - 30 : dir === 'right' ? cx - 20 : cx - 30;
  const rightHandX = dir === 'right' ? cx + 30 : dir === 'left' ? cx + 20 : cx + 30;
  ctx.beginPath();
  ctx.arc(leftHandX, 85, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rightHandX, 85, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Antenna + glowing pom-pom
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, 25);
  ctx.lineTo(cx, 13);
  ctx.stroke();
  ctx.fillStyle = bright;
  ctx.beginPath();
  ctx.arc(cx, 12, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Glossy Bomber Helmet
  const headGrad = ctx.createRadialGradient(cx - 12, 36, 6, cx, 49, 34);
  headGrad.addColorStop(0, '#ffffff');
  headGrad.addColorStop(0.65, '#e2e8f0');
  headGrad.addColorStop(1, '#94a3b8');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.ellipse(cx, 50, 32, 27, 0, 0, Math.PI * 2);
  ctx.fill();

  // Helmet team stripe
  ctx.strokeStyle = primary;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, 50, 29, -Math.PI * 0.85, -Math.PI * 0.15);
  ctx.stroke();

  ctx.strokeStyle = '#0b1120';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.ellipse(cx, 50, 32, 27, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Visor + Expressive Glowing Eyes (varies cleanly by facing direction!)
  if (dir !== 'up') {
    const vx = dir === 'left' ? cx - 26 : dir === 'right' ? cx - 14 : cx - 22;
    const vw = dir === 'down' ? 44 : 40;
    ctx.fillStyle = '#0f172a';
    roundRect(ctx, vx, 38, vw, 24, 11);
    ctx.fill();
    ctx.strokeStyle = visorGlow;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Glowing eyes
    ctx.fillStyle = '#ffffff';
    if (dir === 'down') {
      roundRect(ctx, cx - 13, 44, 7, 12, 3.5);
      ctx.fill();
      roundRect(ctx, cx + 6, 44, 7, 12, 3.5);
      ctx.fill();
    } else if (dir === 'left') {
      roundRect(ctx, cx - 21, 44, 6, 12, 3);
      ctx.fill();
      roundRect(ctx, cx - 8, 44, 6, 12, 3);
      ctx.fill();
    } else {
      roundRect(ctx, cx + 2, 44, 6, 12, 3);
      ctx.fill();
      roundRect(ctx, cx + 15, 44, 6, 12, 3);
      ctx.fill();
    }
  } else {
    // Back of helmet tactical vent
    ctx.fillStyle = primary;
    roundRect(ctx, cx - 16, 44, 32, 12, 5);
    ctx.fill();
    ctx.fillStyle = bright;
    ctx.fillRect(cx - 10, 48, 20, 4);
  }
}

function drawPowerUp(ctx: CanvasRenderingContext2D, type: PowerUpType): void {
  const palette: Record<PowerUpType, { bg1: string; bg2: string; rim: string; glow: string }> = {
    bomb: { bg1: '#0284c7', bg2: '#0c4a6e', rim: '#7dd3fc', glow: 'rgba(56,189,248,0.45)' },
    range: { bg1: '#ea580c', bg2: '#7c2d12', rim: '#fdba74', glow: 'rgba(249,115,22,0.45)' },
    power: { bg1: '#c026d3', bg2: '#581c87', rim: '#f5d0fe', glow: 'rgba(217,70,239,0.5)' },
    fuse: { bg1: '#ca8a04', bg2: '#713f12', rim: '#fef08a', glow: 'rgba(250,204,21,0.5)' },
    speed: { bg1: '#059669', bg2: '#064e3b', rim: '#6ee7b7', glow: 'rgba(52,211,153,0.45)' },
    kick: { bg1: '#2563eb', bg2: '#1e3a8a', rim: '#93c5fd', glow: 'rgba(96,165,250,0.45)' },
  };
  const p = palette[type];

  // Outer aura halo
  const halo = ctx.createRadialGradient(64, 64, 24, 64, 64, 60);
  halo.addColorStop(0, p.glow);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, CELL_SIZE, CELL_SIZE);

  // Rounded diamond/medallion badge
  const g = ctx.createLinearGradient(20, 16, 108, 112);
  g.addColorStop(0, p.bg1);
  g.addColorStop(1, p.bg2);
  ctx.fillStyle = g;
  roundRect(ctx, 20, 20, 88, 88, 22);
  ctx.fill();

  ctx.strokeStyle = p.rim;
  ctx.lineWidth = 5;
  roundRect(ctx, 20, 20, 88, 88, 22);
  ctx.stroke();

  // Inner gloss highlight
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  roundRect(ctx, 26, 25, 76, 32, 14);
  ctx.fill();

  ctx.save();
  ctx.translate(64, 64);

  if (type === 'bomb') {
    // Bomb + Plus icon
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-4, 6, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-4, -16);
    ctx.quadraticCurveTo(4, -28, 15, -24);
    ctx.stroke();
    // Plus badge
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(10, 8, 20, 6);
    ctx.fillRect(17, 1, 6, 20);
  } else if (type === 'range') {
    // 4-way expanding flame arrows (Larger Blast!)
    ctx.fillStyle = '#fff7ed';
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 2);
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(11, -17);
      ctx.lineTo(4.5, -17);
      ctx.lineTo(4.5, 0);
      ctx.lineTo(-4.5, 0);
      ctx.lineTo(-4.5, -17);
      ctx.lineTo(-11, -17);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'power') {
    // Piercing Supernova Star (Stronger Blast!)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const rad = i % 2 === 0 ? 31 : 13;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f0abfc';
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'fuse') {
    // High-voltage Lightning Bolt (Faster Blast!)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(8, -30);
    ctx.lineTo(-18, 4);
    ctx.lineTo(0, 4);
    ctx.lineTo(-9, 30);
    ctx.lineTo(20, -4);
    ctx.lineTo(2, -4);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'speed') {
    // Winged Speed Boot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-16, -20);
    ctx.lineTo(4, -20);
    ctx.lineTo(6, 4);
    ctx.lineTo(26, 10);
    ctx.lineTo(26, 22);
    ctx.lineTo(-20, 22);
    ctx.closePath();
    ctx.fill();
    // Speed lines
    ctx.strokeStyle = '#a7f3d0';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-29, -12);
    ctx.lineTo(-19, -12);
    ctx.moveTo(-31, 0);
    ctx.lineTo(-20, 0);
    ctx.stroke();
  } else if (type === 'kick') {
    // Bomb with launch chevron arrows
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-10, 4, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(10, -10);
    ctx.lineTo(22, 4);
    ctx.lineTo(10, 18);
    ctx.moveTo(20, -10);
    ctx.lineTo(31, 4);
    ctx.lineTo(20, 18);
    ctx.stroke();
  }

  ctx.restore();
}

function drawShadow(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 54);
  g.addColorStop(0, 'rgba(0,0,0,0.68)');
  g.addColorStop(0.65, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CELL_SIZE, CELL_SIZE);
}

function drawWarning(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 8;
  roundRect(ctx, 12, 12, CELL_SIZE - 24, CELL_SIZE - 24, 14);
  ctx.stroke();

  ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
  roundRect(ctx, 14, 14, CELL_SIZE - 28, CELL_SIZE - 28, 12);
  ctx.fill();

  // Exclamation / X cross
  ctx.strokeStyle = '#fecaca';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(38, 38);
  ctx.lineTo(90, 90);
  ctx.moveTo(90, 38);
  ctx.lineTo(38, 90);
  ctx.stroke();
}

function drawRing(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(64, 64, 48, 0, Math.PI * 2);
  ctx.stroke();
}

export function createSpriteAtlas(): SpriteAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable for atlas generation');

  const uvs = {} as Record<SpriteName, UVRect>;
  let slot = 0;

  const addSprite = (name: SpriteName, draw: (c: CanvasRenderingContext2D) => void) => {
    const col = slot % ATLAS_GRID;
    const row = Math.floor(slot / ATLAS_GRID);
    slot++;

    const ox = col * CELL_SIZE;
    const oy = row * CELL_SIZE;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.beginPath();
    ctx.rect(0, 0, CELL_SIZE, CELL_SIZE);
    ctx.clip();
    draw(ctx);
    ctx.restore();

    uvs[name] = {
      u0: (ox + PAD) / ATLAS_SIZE,
      v0: (oy + PAD) / ATLAS_SIZE,
      u1: (ox + CELL_SIZE - PAD) / ATLAS_SIZE,
      v1: (oy + CELL_SIZE - PAD) / ATLAS_SIZE,
    };
  };

  addSprite('floor_a', (c) => drawFloorTile(c, false));
  addSprite('floor_b', (c) => drawFloorTile(c, true));
  addSprite('wall_border', (c) => drawWallBlock(c, false));
  addSprite('wall_pillar', (c) => drawWallBlock(c, true));
  addSprite('crate_wood', drawWoodenCrate);
  addSprite('crate_armored', (c) => drawArmoredCrate(c, false));
  addSprite('crate_cracked', (c) => drawArmoredCrate(c, true));
  addSprite('wall_sudden', drawSuddenWall);

  addSprite('bomb_p1', (c) => drawBomb(c, 'p1'));
  addSprite('bomb_p2', (c) => drawBomb(c, 'p2'));
  addSprite('bomb_power', (c) => drawBomb(c, 'power'));
  addSprite('bomb_fast', (c) => drawBomb(c, 'fast'));

  addSprite('p1_down', (c) => drawCharacter(c, true, 'down'));
  addSprite('p1_up', (c) => drawCharacter(c, true, 'up'));
  addSprite('p1_left', (c) => drawCharacter(c, true, 'left'));
  addSprite('p1_right', (c) => drawCharacter(c, true, 'right'));

  addSprite('p2_down', (c) => drawCharacter(c, false, 'down'));
  addSprite('p2_up', (c) => drawCharacter(c, false, 'up'));
  addSprite('p2_left', (c) => drawCharacter(c, false, 'left'));
  addSprite('p2_right', (c) => drawCharacter(c, false, 'right'));

  addSprite('pu_bomb', (c) => drawPowerUp(c, 'bomb'));
  addSprite('pu_range', (c) => drawPowerUp(c, 'range'));
  addSprite('pu_power', (c) => drawPowerUp(c, 'power'));
  addSprite('pu_fuse', (c) => drawPowerUp(c, 'fuse'));
  addSprite('pu_speed', (c) => drawPowerUp(c, 'speed'));
  addSprite('pu_kick', (c) => drawPowerUp(c, 'kick'));

  addSprite('shadow', drawShadow);
  addSprite('warning', drawWarning);
  addSprite('ring', drawRing);

  return { canvas, uvs };
}
