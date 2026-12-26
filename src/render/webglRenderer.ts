import { POWERUP_META } from '../game/constants';
import { tileIndex } from '../game/maps';
import {
  TileType,
  type Bomb,
  type FacingDir,
  type GameEvent,
  type GameState,
  type PowerUpType,
} from '../game/types';
import { createSpriteAtlas, type SpriteAtlas, type SpriteName } from './atlas';
import {
  BLAST_FRAG,
  BLAST_VERT,
  BLUR_FRAG,
  BRIGHT_FRAG,
  COMPOSITE_FRAG,
  MAX_LIGHTS,
  MAX_WAVES,
  PARTICLE_FRAG,
  PARTICLE_VERT,
  QUAD_VERT,
  SPRITE_FRAG,
  SPRITE_VERT,
} from './shaders';

const MAX_SPRITES = 1200;
const SPRITE_FLOATS = 16; // 4 rect + 4 uv + 4 color + 4 extra

const MAX_BLAST_CELLS = 512;
const BLAST_FLOATS = 12; // 4 rect + 4 params + 4 meta

const MAX_PARTICLES = 1800;
const PARTICLE_FLOATS = 9; // 4 posSizeRot + 4 color + 1 shape

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  endSize: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  a: number;
  shape: number; // 0=glow, 1=shard, 2=ring, 3=smoke
  drag: number;
  gravity: number;
}

interface Shockwave {
  worldX: number;
  worldY: number;
  age: number;
  duration: number;
  maxRadius: number;
  strength: number;
}

interface FramebufferTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${log}`);
  }
  return prog;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function createFbo(gl: WebGL2RenderingContext, width: number, height: number): FramebufferTarget {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  return { fbo, tex, width, height };
}

function destroyFbo(gl: WebGL2RenderingContext, target: FramebufferTarget | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

export class WebGLRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private atlas: SpriteAtlas;
  private atlasTex: WebGLTexture;

  private spriteProg: WebGLProgram;
  private blastProg: WebGLProgram;
  private particleProg: WebGLProgram;
  private brightProg: WebGLProgram;
  private blurProg: WebGLProgram;
  private compositeProg: WebGLProgram;

  private quadVbo: WebGLBuffer;
  private quadVao: WebGLVertexArrayObject;

  private spriteVao: WebGLVertexArrayObject;
  private spriteInstVbo: WebGLBuffer;
  private spriteData = new Float32Array(MAX_SPRITES * SPRITE_FLOATS);
  private spriteCount = 0;

  private blastVao: WebGLVertexArrayObject;
  private blastInstVbo: WebGLBuffer;
  private blastData = new Float32Array(MAX_BLAST_CELLS * BLAST_FLOATS);
  private blastCount = 0;

  private particleVao: WebGLVertexArrayObject;
  private particleInstVbo: WebGLBuffer;
  private particleData = new Float32Array(MAX_PARTICLES * PARTICLE_FLOATS);
  private particles: Particle[] = [];

  private sceneFbo: FramebufferTarget | null = null;
  private bloomAFbo: FramebufferTarget | null = null;
  private bloomBFbo: FramebufferTarget | null = null;

  private lightPosData = new Float32Array(MAX_LIGHTS * 4);
  private lightColData = new Float32Array(MAX_LIGHTS * 3);
  private waveUniformData = new Float32Array(MAX_WAVES * 4);

  private shockwaves: Shockwave[] = [];
  private shakeTrauma = 0;
  private chromaticPunch = 0;
  private sparkAccum = 0;

  // Cached camera projection (updated per frame)
  private camOffsetX = 0;
  private camOffsetY = 0;
  private camScaleX = 1;
  private camScaleY = 1;

  // Cached uniform locations
  private uSpriteCamera: WebGLUniformLocation | null;
  private uSpriteAtlas: WebGLUniformLocation | null;
  private uSpriteLightCount: WebGLUniformLocation | null;
  private uSpriteLightPos: WebGLUniformLocation | null;
  private uSpriteLightColor: WebGLUniformLocation | null;

  private uBlastCamera: WebGLUniformLocation | null;
  private uBlastTime: WebGLUniformLocation | null;

  private uPartCamera: WebGLUniformLocation | null;

  private uBrightScene: WebGLUniformLocation | null;
  private uBlurTex: WebGLUniformLocation | null;
  private uBlurDir: WebGLUniformLocation | null;

  private uCompScene: WebGLUniformLocation | null;
  private uCompBloom: WebGLUniformLocation | null;
  private uCompRes: WebGLUniformLocation | null;
  private uCompWaveCount: WebGLUniformLocation | null;
  private uCompWaves: WebGLUniformLocation | null;
  private uCompChromatic: WebGLUniformLocation | null;
  private uCompSudden: WebGLUniformLocation | null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is required to run BlastGrid. Please use a modern WebGL2-capable browser.');
    }
    this.gl = gl;

    // Generate & upload HiDPI procedural sprite atlas
    this.atlas = createSpriteAtlas();
    this.atlasTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // Compile all 6 WebGL2 shader programs
    this.spriteProg = createProgram(gl, SPRITE_VERT, SPRITE_FRAG);
    this.blastProg = createProgram(gl, BLAST_VERT, BLAST_FRAG);
    this.particleProg = createProgram(gl, PARTICLE_VERT, PARTICLE_FRAG);
    this.brightProg = createProgram(gl, QUAD_VERT, BRIGHT_FRAG);
    this.blurProg = createProgram(gl, QUAD_VERT, BLUR_FRAG);
    this.compositeProg = createProgram(gl, QUAD_VERT, COMPOSITE_FRAG);

    // Shared unit quad VBO (2 triangles covering 0..1)
    const quadVerts = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);
    this.quadVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);

    // Fullscreen post-process VAO
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Instanced Sprite VAO
    this.spriteVao = gl.createVertexArray()!;
    this.spriteInstVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.spriteData.byteLength, gl.DYNAMIC_DRAW);
    const sStride = SPRITE_FLOATS * 4;
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, sStride, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }

    // Instanced Blast VAO
    this.blastVao = gl.createVertexArray()!;
    this.blastInstVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.blastVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.blastInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.blastData.byteLength, gl.DYNAMIC_DRAW);
    const bStride = BLAST_FLOATS * 4;
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, bStride, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }

    // Instanced Particle VAO
    this.particleVao = gl.createVertexArray()!;
    this.particleInstVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.particleData.byteLength, gl.DYNAMIC_DRAW);
    const pStride = PARTICLE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, pStride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, pStride, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, pStride, 32);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);

    // Cache uniform locations
    this.uSpriteCamera = gl.getUniformLocation(this.spriteProg, 'uCamera');
    this.uSpriteAtlas = gl.getUniformLocation(this.spriteProg, 'uAtlas');
    this.uSpriteLightCount = gl.getUniformLocation(this.spriteProg, 'uLightCount');
    this.uSpriteLightPos = gl.getUniformLocation(this.spriteProg, 'uLightPos');
    this.uSpriteLightColor = gl.getUniformLocation(this.spriteProg, 'uLightColor');

    this.uBlastCamera = gl.getUniformLocation(this.blastProg, 'uCamera');
    this.uBlastTime = gl.getUniformLocation(this.blastProg, 'uTime');

    this.uPartCamera = gl.getUniformLocation(this.particleProg, 'uCamera');

    this.uBrightScene = gl.getUniformLocation(this.brightProg, 'uScene');
    this.uBlurTex = gl.getUniformLocation(this.blurProg, 'uTex');
    this.uBlurDir = gl.getUniformLocation(this.blurProg, 'uDir');

    this.uCompScene = gl.getUniformLocation(this.compositeProg, 'uScene');
    this.uCompBloom = gl.getUniformLocation(this.compositeProg, 'uBloom');
    this.uCompRes = gl.getUniformLocation(this.compositeProg, 'uResolution');
    this.uCompWaveCount = gl.getUniformLocation(this.compositeProg, 'uWaveCount');
    this.uCompWaves = gl.getUniformLocation(this.compositeProg, 'uWaves');
    this.uCompChromatic = gl.getUniformLocation(this.compositeProg, 'uChromatic');
    this.uCompSudden = gl.getUniformLocation(this.compositeProg, 'uSuddenPulse');

    this.resize();
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(320, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(240, this.canvas.clientHeight || window.innerHeight);
    const w = Math.floor(cssW * dpr);
    const h = Math.floor(cssH * dpr);

    if (this.canvas.width === w && this.canvas.height === h && this.sceneFbo) {
      return;
    }

    this.canvas.width = w;
    this.canvas.height = h;

    destroyFbo(this.gl, this.sceneFbo);
    destroyFbo(this.gl, this.bloomAFbo);
    destroyFbo(this.gl, this.bloomBFbo);

    this.sceneFbo = createFbo(this.gl, w, h);
    const bw = Math.max(64, Math.floor(w / 2));
    const bh = Math.max(64, Math.floor(h / 2));
    this.bloomAFbo = createFbo(this.gl, bw, bh);
    this.bloomBFbo = createFbo(this.gl, bw, bh);
  }

  clearEffects(): void {
    this.particles.length = 0;
    this.shockwaves.length = 0;
    this.shakeTrauma = 0;
    this.chromaticPunch = 0;
  }

  handleEvents(events: GameEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'explosion': {
          const isPower = ev.power > 0;
          const baseShake = 0.28 + Math.min(0.42, ev.range * 0.04 + ev.power * 0.14 + ev.chainDepth * 0.11);
          this.shakeTrauma = Math.min(1.0, Math.max(this.shakeTrauma, baseShake));
          if (ev.power > 0 || ev.chainDepth > 0 || ev.range >= 4) {
            this.chromaticPunch = Math.min(0.018, this.chromaticPunch + 0.0055 + ev.power * 0.003);
          }

          // Launch WebGL radial shockwave ripple!
          this.shockwaves.push({
            worldX: ev.col + 0.5,
            worldY: ev.row + 0.5,
            age: 0,
            duration: 0.36 + ev.power * 0.06,
            maxRadius: 0.20 + Math.min(0.24, ev.range * 0.025),
            strength: 0.016 + ev.power * 0.006 + Math.min(0.01, ev.chainDepth * 0.004),
          });
          if (this.shockwaves.length > MAX_WAVES) this.shockwaves.shift();

          // Shock ring + glowing embers + smoke along cells
          this.spawnParticle({
            x: ev.col + 0.5,
            y: ev.row + 0.5,
            vx: 0,
            vy: 0,
            size: 0.4,
            endSize: 2.3 + ev.range * 0.3,
            rot: 0,
            vrot: 0,
            life: 0.28,
            r: isPower ? 0.92 : 1.0,
            g: isPower ? 0.45 : 0.78,
            b: isPower ? 1.0 : 0.35,
            a: 0.9,
            shape: 2,
            drag: 0,
            gravity: 0,
          });

          for (const cell of ev.cells) {
            const emberCount = cell.col === ev.col && cell.row === ev.row ? 10 : 3;
            for (let i = 0; i < emberCount; i++) {
              const ang = Math.random() * Math.PI * 2;
              const spd = 1.4 + Math.random() * 4.5;
              this.spawnParticle({
                x: cell.col + 0.5 + (Math.random() - 0.5) * 0.5,
                y: cell.row + 0.5 + (Math.random() - 0.5) * 0.5,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                size: 0.14 + Math.random() * 0.18,
                endSize: 0.02,
                rot: 0,
                vrot: 0,
                life: 0.28 + Math.random() * 0.38,
                r: isPower ? 0.92 : 1.0,
                g: isPower ? 0.25 + Math.random() * 0.55 : 0.45 + Math.random() * 0.48,
                b: isPower ? 1.0 : 0.12,
                a: 0.95,
                shape: 0,
                drag: 3.4,
                gravity: 0,
              });
            }
            // Smoke puff
            this.spawnParticle({
              x: cell.col + 0.5 + (Math.random() - 0.5) * 0.3,
              y: cell.row + 0.5 + (Math.random() - 0.5) * 0.3,
              vx: (Math.random() - 0.5) * 0.9,
              vy: -0.4 - Math.random() * 0.7,
              size: 0.45 + Math.random() * 0.25,
              endSize: 0.95,
              rot: 0,
              vrot: 0,
              life: 0.48 + Math.random() * 0.25,
              r: isPower ? 0.36 : 0.28,
              g: isPower ? 0.22 : 0.25,
              b: isPower ? 0.46 : 0.26,
              a: 0.38,
              shape: 3,
              drag: 2.0,
              gravity: 0,
            });
          }
          break;
        }

        case 'crate_break': {
          const count = ev.armored ? 14 : 11;
          for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.8 + Math.random() * 4.4;
            this.spawnParticle({
              x: ev.col + 0.5 + (Math.random() - 0.5) * 0.4,
              y: ev.row + 0.5 + (Math.random() - 0.5) * 0.4,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 1.1,
              size: 0.16 + Math.random() * 0.14,
              endSize: 0.08,
              rot: Math.random() * Math.PI * 2,
              vrot: (Math.random() - 0.5) * 14,
              life: 0.38 + Math.random() * 0.32,
              r: ev.armored ? 0.55 + Math.random() * 0.25 : 0.78 + Math.random() * 0.18,
              g: ev.armored ? 0.62 + Math.random() * 0.2 : 0.46 + Math.random() * 0.16,
              b: ev.armored ? 0.72 + Math.random() * 0.18 : 0.18 + Math.random() * 0.1,
              a: 1.0,
              shape: 1,
              drag: 2.8,
              gravity: 5.5,
            });
          }
          break;
        }

        case 'armor_crack': {
          for (let i = 0; i < 10; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.5 + Math.random() * 3.8;
            this.spawnParticle({
              x: ev.col + 0.5,
              y: ev.row + 0.5,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              size: 0.15,
              endSize: 0.03,
              rot: 0,
              vrot: 0,
              life: 0.26 + Math.random() * 0.18,
              r: 1.0,
              g: 0.85,
              b: 0.35,
              a: 1.0,
              shape: 0,
              drag: 4.0,
              gravity: 0,
            });
          }
          break;
        }

        case 'pickup': {
          const [r, g, b] = hexToRgb(POWERUP_META[ev.powerUp].color);
          this.spawnParticle({
            x: ev.col + 0.5,
            y: ev.row + 0.5,
            vx: 0,
            vy: 0,
            size: 0.35,
            endSize: 1.65,
            rot: 0,
            vrot: 0,
            life: 0.34,
            r,
            g,
            b,
            a: 0.95,
            shape: 2,
            drag: 0,
            gravity: 0,
          });
          for (let i = 0; i < 14; i++) {
            const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.3;
            const spd = 1.6 + Math.random() * 2.4;
            this.spawnParticle({
              x: ev.col + 0.5,
              y: ev.row + 0.5,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 0.8,
              size: 0.16,
              endSize: 0.02,
              rot: 0,
              vrot: 0,
              life: 0.35 + Math.random() * 0.25,
              r,
              g,
              b,
              a: 1.0,
              shape: 0,
              drag: 2.5,
              gravity: 0,
            });
          }
          break;
        }

        case 'player_ko': {
          this.shakeTrauma = 1.0;
          this.chromaticPunch = 0.02;
          const isP1 = ev.playerId === 0;
          const [r, g, b] = isP1 ? [0.22, 0.74, 0.97] : [0.98, 0.35, 0.48];
          this.spawnParticle({
            x: ev.x,
            y: ev.y,
            vx: 0,
            vy: 0,
            size: 0.3,
            endSize: 3.2,
            rot: 0,
            vrot: 0,
            life: 0.45,
            r,
            g,
            b,
            a: 1.0,
            shape: 2,
            drag: 0,
            gravity: 0,
          });
          for (let i = 0; i < 36; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.8 + Math.random() * 6.5;
            this.spawnParticle({
              x: ev.x,
              y: ev.y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              size: 0.2 + Math.random() * 0.18,
              endSize: 0.03,
              rot: Math.random() * Math.PI,
              vrot: (Math.random() - 0.5) * 12,
              life: 0.5 + Math.random() * 0.5,
              r: i % 3 === 0 ? 1.0 : r,
              g: i % 3 === 0 ? 0.95 : g,
              b: i % 3 === 0 ? 0.8 : b,
              a: 1.0,
              shape: i % 2 === 0 ? 0 : 1,
              drag: 2.2,
              gravity: 2.0,
            });
          }
          break;
        }

        case 'sudden_block': {
          this.shakeTrauma = Math.max(this.shakeTrauma, 0.22);
          for (let i = 0; i < 8; i++) {
            const ang = Math.random() * Math.PI * 2;
            this.spawnParticle({
              x: ev.col + 0.5,
              y: ev.row + 0.5,
              vx: Math.cos(ang) * (1.2 + Math.random() * 2.2),
              vy: Math.sin(ang) * (1.2 + Math.random() * 2.2),
              size: 0.14,
              endSize: 0.02,
              rot: 0,
              vrot: 0,
              life: 0.25 + Math.random() * 0.18,
              r: 1.0,
              g: 0.35,
              b: 0.25,
              a: 0.9,
              shape: 0,
              drag: 3.5,
              gravity: 0,
            });
          }
          break;
        }

        case 'round_end': {
          if (ev.winnerId !== -1) {
            for (let i = 0; i < 45; i++) {
              const palette: [number, number, number][] = [
                [0.22, 0.74, 0.97],
                [0.98, 0.35, 0.48],
                [0.98, 0.82, 0.15],
                [0.85, 0.28, 0.95],
                [0.2, 0.85, 0.58],
              ];
              const [r, g, b] = palette[i % palette.length];
              this.spawnParticle({
                x: 6.5 + (Math.random() - 0.5) * 9,
                y: 1.5 + Math.random() * 2.5,
                vx: (Math.random() - 0.5) * 4.5,
                vy: -2.2 - Math.random() * 3.5,
                size: 0.18 + Math.random() * 0.12,
                endSize: 0.14,
                rot: Math.random() * Math.PI * 2,
                vrot: (Math.random() - 0.5) * 11,
                life: 1.2 + Math.random() * 0.9,
                r,
                g,
                b,
                a: 1.0,
                shape: 1,
                drag: 0.9,
                gravity: 3.6,
              });
            }
          }
          break;
        }

        default:
          break;
      }
    }
  }

  private spawnParticle(p: Omit<Particle, 'maxLife'>): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push({ ...p, maxLife: p.life });
  }

  private pushSprite(
    name: SpriteName,
    cx: number,
    cy: number,
    w: number,
    h: number,
    r = 1,
    g = 1,
    b = 1,
    a = 1,
    rot = 0,
    emissive = 0,
    flash = 0,
  ): void {
    if (this.spriteCount >= MAX_SPRITES) return;
    const uv = this.atlas.uvs[name];
    const base = this.spriteCount * SPRITE_FLOATS;
    const d = this.spriteData;
    d[base] = cx;
    d[base + 1] = cy;
    d[base + 2] = w;
    d[base + 3] = h;
    d[base + 4] = uv.u0;
    d[base + 5] = uv.v0;
    d[base + 6] = uv.u1;
    d[base + 7] = uv.v1;
    d[base + 8] = r;
    d[base + 9] = g;
    d[base + 10] = b;
    d[base + 11] = a;
    d[base + 12] = rot;
    d[base + 13] = emissive;
    d[base + 14] = flash;
    d[base + 15] = 0;
    this.spriteCount++;
  }

  private pushBlastCell(
    cx: number,
    cy: number,
    w: number,
    h: number,
    progress: number,
    axisType: number,
    endCode: number,
    powerLevel: number,
    fastLevel: number,
    seed: number,
    dist: number,
  ): void {
    if (this.blastCount >= MAX_BLAST_CELLS) return;
    const base = this.blastCount * BLAST_FLOATS;
    const d = this.blastData;
    d[base] = cx;
    d[base + 1] = cy;
    d[base + 2] = w;
    d[base + 3] = h;
    d[base + 4] = progress;
    d[base + 5] = axisType;
    d[base + 6] = endCode;
    d[base + 7] = powerLevel;
    d[base + 8] = fastLevel;
    d[base + 9] = seed;
    d[base + 10] = dist;
    d[base + 11] = 0;
    this.blastCount++;
  }

  private updateEffects(state: GameState, dt: number): void {
    // Decay screen shake & chromatic aberration
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.1);
    this.chromaticPunch = Math.max(0, this.chromaticPunch - dt * 0.045);

    // Emit continuous live fuse sparks on active bombs
    this.sparkAccum += dt;
    if (this.sparkAccum >= 0.032) {
      this.sparkAccum = 0;
      for (const bomb of state.bombs) {
        const sparkX = bomb.x + 0.19;
        const sparkY = bomb.y - 0.32;
        const isPower = bomb.power > 0;
        const isFast = bomb.fastLevel > 0;
        this.spawnParticle({
          x: sparkX,
          y: sparkY,
          vx: (Math.random() - 0.5) * 1.8,
          vy: -0.9 - Math.random() * 1.6,
          size: isFast ? 0.14 : 0.11,
          endSize: 0.02,
          rot: 0,
          vrot: 0,
          life: 0.16 + Math.random() * 0.12,
          r: isPower ? 0.95 : 1.0,
          g: isPower ? 0.5 : isFast ? 0.95 : 0.72,
          b: isPower ? 1.0 : isFast ? 0.35 : 0.2,
          a: 0.95,
          shape: 0,
          drag: 2.5,
          gravity: 1.5,
        });
      }
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const w = this.shockwaves[i];
      w.age += dt;
      if (w.age >= w.duration) {
        this.shockwaves.splice(i, 1);
      }
    }

    // Update GPU particle pool
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
    }
  }

  private computeCamera(state: GameState, hudReservedPx: number): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const topPad = hudReservedPx * dpr;
    const bottomPad = 34 * dpr;
    const sidePad = 24 * dpr;

    const availW = Math.max(100, w - sidePad * 2);
    const availH = Math.max(100, h - topPad - bottomPad);

    const tilePx = Math.min(availW / state.cols, availH / state.rows);
    const boardW = tilePx * state.cols;
    const boardH = tilePx * state.rows;

    const leftPx = (w - boardW) * 0.5;
    const topPx = topPad + (availH - boardH) * 0.5;

    // Camera shake
    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.24;
    const shakeX = (Math.random() * 2 - 1) * shakeMag;
    const shakeY = (Math.random() * 2 - 1) * shakeMag;

    // Convert world (0..cols, 0..rows) -> NDC (-1..1, +1..-1)
    const scaleX = (tilePx / w) * 2;
    const scaleY = (tilePx / h) * 2;
    const offsetX = (leftPx / w) * 2 - 1 + shakeX * scaleX;
    const offsetY = 1 - (topPx / h) * 2 + shakeY * scaleY;

    this.camOffsetX = offsetX;
    this.camOffsetY = offsetY;
    this.camScaleX = scaleX;
    this.camScaleY = scaleY;
  }

  private worldToScreenUV(wx: number, wy: number): [number, number] {
    const ndcX = this.camOffsetX + wx * this.camScaleX;
    const ndcY = this.camOffsetY - wy * this.camScaleY;
    return [ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5];
  }

  private collectLights(state: GameState): number {
    let count = 0;
    const addLight = (x: number, y: number, radius: number, intensity: number, r: number, g: number, b: number) => {
      if (count >= MAX_LIGHTS) return;
      const p4 = count * 4;
      const c3 = count * 3;
      this.lightPosData[p4] = x;
      this.lightPosData[p4 + 1] = y;
      this.lightPosData[p4 + 2] = radius;
      this.lightPosData[p4 + 3] = intensity;
      this.lightColData[c3] = r;
      this.lightColData[c3 + 1] = g;
      this.lightColData[c3 + 2] = b;
      count++;
    };

    // 1. Highest priority: Active Explosions cast brilliant flickering light
    for (const blast of state.blasts) {
      const fade = Math.min(1, (blast.timer / blast.duration) * 1.45);
      const flicker = 0.9 + 0.16 * Math.sin(state.time * 48 + blast.id);
      const isPower = blast.power > 0;
      const r = isPower ? 0.92 : 1.0;
      const g = isPower ? 0.30 : 0.56;
      const b = isPower ? 1.0 : 0.16;

      addLight(
        blast.originCol + 0.5,
        blast.originRow + 0.5,
        4.2 + blast.power * 0.7,
        1.55 * fade * flicker,
        r,
        g,
        b,
      );

      // Add extra arm lights for large blasts so whole corridors light up
      for (const cell of blast.cells) {
        if (cell.endDir && cell.dist >= 2) {
          addLight(
            cell.col + 0.5,
            cell.row + 0.5,
            2.9,
            0.95 * fade * flicker,
            r,
            g,
            b,
          );
        }
      }
    }

    // 2. Pulsing Bombs cast warm/electric glow
    for (const bomb of state.bombs) {
      const ratio = 1 - bomb.fuse / Math.max(0.1, bomb.maxFuse);
      const pulse = 0.65 + 0.45 * Math.sin(state.time * (9 + ratio * 24));
      if (bomb.power > 0) {
        addLight(bomb.x, bomb.y, 2.5, 0.68 * pulse, 0.85, 0.25, 1.0);
      } else if (bomb.fastLevel > 0) {
        addLight(bomb.x, bomb.y, 2.5, 0.72 * pulse, 1.0, 0.88, 0.2);
      } else {
        addLight(bomb.x, bomb.y, 2.2, 0.58 * pulse, 1.0, 0.62, 0.2);
      }
    }

    // 3. Glowing Power-Ups subtly illuminate their surrounding floor tiles
    for (const pu of state.powerUps) {
      const [r, g, b] = hexToRgb(POWERUP_META[pu.type].color);
      const breathe = 0.55 + 0.25 * Math.sin(state.time * 4.5 + pu.id);
      addLight(pu.col + 0.5, pu.row + 0.5, 2.1, 0.55 * breathe, r, g, b);
    }

    return count;
  }

  private bombSpriteName(bomb: Bomb): SpriteName {
    if (bomb.power > 0) return 'bomb_power';
    if (bomb.fastLevel > 0) return 'bomb_fast';
    return bomb.ownerId === 0 ? 'bomb_p1' : 'bomb_p2';
  }

  private playerSpriteName(id: 0 | 1, dir: FacingDir): SpriteName {
    const prefix = id === 0 ? 'p1' : 'p2';
    return `${prefix}_${dir}` as SpriteName;
  }

  private powerUpSpriteName(type: PowerUpType): SpriteName {
    return `pu_${type}` as SpriteName;
  }

  render(state: GameState, dt: number, hudVisible: boolean): void {
    this.resize();
    this.updateEffects(state, dt);
    this.computeCamera(state, hudVisible ? 92 : 28);

    const gl = this.gl;
    if (!this.sceneFbo || !this.bloomAFbo || !this.bloomBFbo) return;

    // Build Sprite Batch
    this.spriteCount = 0;

    // Layer 1: Floor checkerboard grid
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        const alt = (c + r) % 2 === 1;
        this.pushSprite(alt ? 'floor_b' : 'floor_a', c + 0.5, r + 0.5, 1.005, 1.005);
      }
    }

    // Layer 2: Sudden Death target warning pulse
    if (state.suddenDeath.active && state.suddenDeath.warningCol >= 0) {
      const pulse = 0.55 + 0.45 * Math.sin(state.time * 18);
      this.pushSprite(
        'warning',
        state.suddenDeath.warningCol + 0.5,
        state.suddenDeath.warningRow + 0.5,
        0.96,
        0.96,
        1,
        1,
        1,
        pulse,
        0,
        0.45,
      );
    }

    // Layer 3: Power-Ups (with bobbing animation & spinning glowing aura)
    for (const pu of state.powerUps) {
      const bob = Math.sin(state.time * 4.2 + pu.id) * 0.065;
      const scale = 0.84 + Math.sin(state.time * 5.2 + pu.id) * 0.04;
      const [cr, cg, cb] = hexToRgb(POWERUP_META[pu.type].color);

      // Ground shadow
      this.pushSprite('shadow', pu.col + 0.5, pu.row + 0.72, 0.7, 0.34, 1, 1, 1, 0.55);
      // Pulsing halo ring
      this.pushSprite(
        'ring',
        pu.col + 0.5,
        pu.row + 0.5 + bob,
        scale * 1.08,
        scale * 1.08,
        cr,
        cg,
        cb,
        0.55,
        state.time * 1.6,
        0.55,
      );
      // Medallion icon
      this.pushSprite(
        this.powerUpSpriteName(pu.type),
        pu.col + 0.5,
        pu.row + 0.5 + bob,
        scale,
        scale,
        1,
        1,
        1,
        1,
        0,
        0.38,
      );
    }

    // Layer 4: Row-sorted Tiles, Bombs, and Players for clean 2.5D overlap!
    const drawList: Array<{ y: number; draw: () => void }> = [];

    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        const tile = state.tiles[tileIndex(c, r, state.cols)] as TileType;
        if (tile === TileType.Empty) continue;
        drawList.push({
          y: r + 0.5,
          draw: () => {
            if (tile === TileType.Wall) {
              const isBorder = r === 0 || r === state.rows - 1 || c === 0 || c === state.cols - 1;
              this.pushSprite(isBorder ? 'wall_border' : 'wall_pillar', c + 0.5, r + 0.46, 1.02, 1.08);
            } else if (tile === TileType.Crate) {
              this.pushSprite('crate_wood', c + 0.5, r + 0.46, 1.0, 1.06);
            } else if (tile === TileType.Armored) {
              this.pushSprite('crate_armored', c + 0.5, r + 0.46, 1.0, 1.06);
            } else if (tile === TileType.ArmoredCracked) {
              this.pushSprite('crate_cracked', c + 0.5, r + 0.46, 1.0, 1.06, 1, 1, 1, 1, 0, 0.2);
            } else if (tile === TileType.SuddenWall) {
              this.pushSprite('wall_sudden', c + 0.5, r + 0.46, 1.02, 1.08);
            }
          },
        });
      }
    }

    for (const bomb of state.bombs) {
      drawList.push({
        y: bomb.y + 0.02,
        draw: () => {
          const ratio = 1 - bomb.fuse / Math.max(0.1, bomb.maxFuse);
          const pulseFreq = 7 + ratio * 24 + bomb.fastLevel * 4;
          const pulse = Math.sin(state.time * pulseFreq);
          const sx = 0.88 + pulse * (0.06 + ratio * 0.06);
          const sy = 0.88 - pulse * (0.05 + ratio * 0.05);
          const flash = ratio > 0.72 && pulse > 0.2 ? (ratio - 0.72) * 2.4 : 0;

          this.pushSprite('shadow', bomb.x, bomb.y + 0.28, 0.72, 0.34, 1, 1, 1, 0.75);
          this.pushSprite(
            this.bombSpriteName(bomb),
            bomb.x,
            bomb.y - 0.04,
            sx,
            sy,
            1,
            1,
            1,
            1,
            0,
            bomb.power > 0 ? 0.35 : bomb.fastLevel > 0 ? 0.28 : 0.14,
            flash,
          );
        },
      });
    }

    for (const player of state.players) {
      if (!player.alive && player.deathTimer > 0.55) continue;
      drawList.push({
        y: player.y + 0.08,
        draw: () => {
          if (player.alive) {
            const hop = Math.abs(Math.sin(player.walkPhase)) * 0.1;
            const tilt = Math.sin(player.walkPhase) * 0.08;
            this.pushSprite('shadow', player.x, player.y + 0.28, 0.68, 0.32, 1, 1, 1, 0.72);
            this.pushSprite(
              this.playerSpriteName(player.id, player.facing),
              player.x,
              player.y - 0.12 - hop,
              0.94,
              1.02,
              1,
              1,
              1,
              1,
              tilt,
              0.12,
            );
          } else {
            // Dramatic spinning shrink-out KO animation
            const t = Math.min(1, player.deathTimer / 0.55);
            const scale = (1 - t) * 1.1;
            this.pushSprite(
              this.playerSpriteName(player.id, 'down'),
              player.x,
              player.y - 0.12 - t * 0.45,
              scale,
              scale,
              1,
              0.6,
              0.6,
              1 - t,
              t * 10,
              0.5,
              1 - t * 0.5,
            );
          }
        },
      });
    }

    drawList.sort((a, b) => a.y - b.y);
    for (const item of drawList) item.draw();

    // Build Volumetric Blast Batch
    this.blastCount = 0;
    for (const blast of state.blasts) {
      const progress = 1 - blast.timer / Math.max(0.01, blast.duration);
      for (const cell of blast.cells) {
        const axisCode = cell.axis === 'center' ? 0 : cell.axis === 'horiz' ? 1 : 2;
        const endCode =
          cell.endDir === 'right'
            ? 1
            : cell.endDir === 'left'
              ? 2
              : cell.endDir === 'down'
                ? 3
                : cell.endDir === 'up'
                  ? 4
                  : 0;
        // Slight overlap (1.06) eliminates hairline gaps between adjacent blast tiles
        this.pushBlastCell(
          cell.col + 0.5,
          cell.row + 0.5,
          1.08,
          1.08,
          progress,
          axisCode,
          endCode,
          blast.power,
          blast.fastLevel,
          (blast.id % 97) * 0.37,
          cell.dist,
        );
      }
    }

    // Build GPU Particle Buffer
    const partCount = Math.min(this.particles.length, MAX_PARTICLES);
    for (let i = 0; i < partCount; i++) {
      const p = this.particles[i];
      const t = 1 - p.life / p.maxLife;
      const sz = p.size + (p.endSize - p.size) * t;
      const fade = p.shape === 1 ? Math.min(1, p.life * 3.5) : 1 - t;
      const base = i * PARTICLE_FLOATS;
      this.particleData[base] = p.x;
      this.particleData[base + 1] = p.y;
      this.particleData[base + 2] = sz;
      this.particleData[base + 3] = p.rot;
      this.particleData[base + 4] = p.r;
      this.particleData[base + 5] = p.g;
      this.particleData[base + 6] = p.b;
      this.particleData[base + 7] = p.a * fade;
      this.particleData[base + 8] = p.shape;
    }

    const lightCount = this.collectLights(state);

    // ================= PASS 1: SCENE FBO =================
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo.fbo);
    gl.viewport(0, 0, this.sceneFbo.width, this.sceneFbo.height);
    gl.clearColor(0.038, 0.052, 0.095, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // 1A. Lit Sprites & Tiles
    if (this.spriteCount > 0) {
      gl.useProgram(this.spriteProg);
      gl.uniform4f(this.uSpriteCamera, this.camOffsetX, this.camOffsetY, this.camScaleX, this.camScaleY);
      gl.uniform1i(this.uSpriteLightCount, lightCount);
      gl.uniform4fv(this.uSpriteLightPos, this.lightPosData);
      gl.uniform3fv(this.uSpriteLightColor, this.lightColData);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.uniform1i(this.uSpriteAtlas, 0);

      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteInstVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        this.spriteData.subarray(0, this.spriteCount * SPRITE_FLOATS),
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.spriteCount);
    }

    // 1B. Procedural Volumetric Blasts (Additive-leaning vibrant fire/plasma!)
    if (this.blastCount > 0) {
      gl.useProgram(this.blastProg);
      gl.uniform4f(this.uBlastCamera, this.camOffsetX, this.camOffsetY, this.camScaleX, this.camScaleY);
      gl.uniform1f(this.uBlastTime, state.time);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

      gl.bindVertexArray(this.blastVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.blastInstVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        this.blastData.subarray(0, this.blastCount * BLAST_FLOATS),
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.blastCount);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    // 1C. Instanced GPU Particles
    if (partCount > 0) {
      gl.useProgram(this.particleProg);
      gl.uniform4f(this.uPartCamera, this.camOffsetX, this.camOffsetY, this.camScaleX, this.camScaleY);

      gl.bindVertexArray(this.particleVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        this.particleData.subarray(0, partCount * PARTICLE_FLOATS),
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, partCount);
    }

    gl.disable(gl.BLEND);

    // ================= PASS 2: BLOOM EXTRACT (HALF RES) =================
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomAFbo.fbo);
    gl.viewport(0, 0, this.bloomAFbo.width, this.bloomAFbo.height);
    gl.useProgram(this.brightProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.tex);
    gl.uniform1i(this.uBrightScene, 0);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // ================= PASS 3 & 4: SEPARABLE GAUSSIAN BLUR =================
    gl.useProgram(this.blurProg);
    gl.uniform1i(this.uBlurTex, 0);

    // Horizontal pass A -> B
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomBFbo.fbo);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomAFbo.tex);
    gl.uniform2f(this.uBlurDir, 1.5 / this.bloomAFbo.width, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Vertical pass B -> A
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomAFbo.fbo);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomBFbo.tex);
    gl.uniform2f(this.uBlurDir, 0, 1.5 / this.bloomBFbo.height);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // ================= PASS 5: FINAL COMPOSITE + SHOCKWAVES =================
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.compositeProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.tex);
    gl.uniform1i(this.uCompScene, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomAFbo.tex);
    gl.uniform1i(this.uCompBloom, 1);

    gl.uniform2f(this.uCompRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uCompChromatic, this.chromaticPunch);

    const suddenPulse = state.suddenDeath.active
      ? 0.4 + 0.4 * Math.sin(state.time * 6.5)
      : 0;
    gl.uniform1f(this.uCompSudden, suddenPulse);

    const waveCount = Math.min(this.shockwaves.length, MAX_WAVES);
    for (let i = 0; i < waveCount; i++) {
      const w = this.shockwaves[i];
      const t = w.age / w.duration;
      const [uvX, uvY] = this.worldToScreenUV(w.worldX, w.worldY);
      const base = i * 4;
      this.waveUniformData[base] = uvX;
      this.waveUniformData[base + 1] = uvY;
      this.waveUniformData[base + 2] = t * w.maxRadius;
      this.waveUniformData[base + 3] = (1 - t) * w.strength;
    }
    gl.uniform1i(this.uCompWaveCount, waveCount);
    gl.uniform4fv(this.uCompWaves, this.waveUniformData);

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }
}
