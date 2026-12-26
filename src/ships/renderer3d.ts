import * as THREE from 'three';
import {
  ARENA_RADIUS,
  CANNON_MUZZLE_Y,
  SEA_MAPS,
  sampleOceanHeight,
} from './constants';
import { computeBallisticArc } from './engine';
import type { Island, SeaMapPreset, Ship, ShipEvent, ShipGameState } from './types';

const MAX_RIPPLES = 8;
const MAX_ISLANDS = 6;
const ARC_BEADS = 26;

interface FxParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
  spinX: number;
  spinY: number;
}

interface RippleWave {
  x: number;
  z: number;
  age: number;
  strength: number;
}

interface ShipVisual {
  root: THREE.Group;
  hullPivot: THREE.Group;
  turretYawGroup: THREE.Group;
  barrelPitchGroup: THREE.Group;
  barrelMesh: THREE.Mesh;
  flagPivot: THREE.Group;
  sailMesh: THREE.Mesh;
  wakeTimer: number;
  smokeTimer: number;
}

interface AimVisual {
  group: THREE.Group;
  beads: THREE.Mesh[];
  ring: THREE.Mesh;
  ringInner: THREE.Mesh;
  beadMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
}

interface BallVisual {
  mesh: THREE.Group;
  shadowRing: THREE.Mesh;
  trailTimer: number;
}

const OCEAN_VERT = `
uniform float uTime;
uniform float uWaveAmp;

varying vec3 vWorldPos;
varying vec3 vNormal;

float waveH(vec2 p) {
  float w1 = sin(p.x * 0.16 + uTime * 1.35) * 0.48;
  float w2 = cos(p.y * 0.19 - uTime * 1.12) * 0.34;
  float w3 = sin((p.x * 0.11 + p.y * 0.13) + uTime * 1.85) * 0.22;
  return (w1 + w2 + w3) * uWaveAmp;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float h = waveH(wp.xz);
  wp.y += h;

  float eps = 0.35;
  float hx = waveH(wp.xz + vec2(eps, 0.0));
  float hz = waveH(wp.xz + vec2(0.0, eps));
  vNormal = normalize(vec3(h - hx, eps, h - hz));
  vWorldPos = wp.xyz;

  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const OCEAN_FRAG = `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSunColor;
uniform vec3 uSkyHorizon;
uniform float uArenaRadius;
uniform vec4 uRipples[${MAX_RIPPLES}]; // x, z, age, strength
uniform vec4 uIslands[${MAX_ISLANDS}]; // x, z, radius, active

varying vec3 vWorldPos;
varying vec3 vNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec3 N = normalize(vNormal);
  // Organic multi-octave noise surface ripples (zero repeating grid artifacts!)
  vec2 p1 = vWorldPos.xz * 0.42 + vec2(uTime * 0.45, -uTime * 0.32);
  vec2 p2 = vWorldPos.xz * 0.95 + vec2(-uTime * 0.62, uTime * 0.51);
  float nx = (vnoise(p1) - 0.5) * 0.14 + (vnoise(p2) - 0.5) * 0.09;
  float nz = (vnoise(p1 + vec2(19.3, 7.1)) - 0.5) * 0.14 + (vnoise(p2 + vec2(5.7, 23.1)) - 0.5) * 0.09;
  N = normalize(N + vec3(nx, 0.0, nz));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
  float crest = clamp((vWorldPos.y + 0.45) * 0.85, 0.0, 1.0);
  vec3 waterCol = mix(uDeepColor, uShallowColor, crest * 0.62 + 0.22);
  waterCol = mix(waterCol, uSkyHorizon, clamp(fresnel * 0.60, 0.0, 0.72));

  // Silky organic sunlit sea shimmer
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 110.0);
  float broadSpec = pow(max(dot(N, H), 0.0), 22.0) * 0.14;
  waterCol += uSunColor * (spec * 0.95 + broadSpec);

  // Wave-riding shoreline foam rings around every island (zero clipping!)
  float foam = 0.0;
  for (int i = 0; i < ${MAX_ISLANDS}; i++) {
    vec4 isl = uIslands[i];
    if (isl.w > 0.5) {
      float d = length(vWorldPos.xz - isl.xy) - isl.z;
      if (d > -0.8 && d < 2.2) {
        float wobble = sin(uTime * 2.4 + d * 4.5 + vnoise(vWorldPos.xz * 0.8) * 3.0) * 0.5 + 0.5;
        float collar = smoothstep(1.35, -0.1, d) * (0.52 + 0.35 * wobble);
        float surfLine = exp(-pow((d - 0.55 - 0.25 * sin(uTime * 2.1)) * 3.2, 2.0)) * 0.55;
        foam += collar + surfLine;
      }
    }
  }

  // Expanding splashdown ripple rings in the ocean shader!
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 rip = uRipples[i];
    if (rip.w > 0.01) {
      float dist = length(vWorldPos.xz - rip.xy);
      float rad = rip.z * 11.5;
      float ring = exp(-pow((dist - rad) * 1.15, 2.0));
      float innerRing = exp(-pow((dist - rad * 0.65) * 1.35, 2.0)) * 0.65;
      float fade = clamp(1.0 - rip.z / 2.2, 0.0, 1.0);
      foam += (ring + innerRing) * fade * rip.w;
    }
  }

  // Subtle glowing nautical perimeter boundary ring
  float rDist = length(vWorldPos.xz);
  float edgeBand = exp(-pow((rDist - uArenaRadius) * 0.95, 2.0));
  waterCol = mix(waterCol, vec3(0.38, 0.82, 1.0), edgeBand * 0.42);

  // Distant atmospheric sea-horizon blend
  float camDist = length(vWorldPos.xz - cameraPosition.xz);
  float fog = smoothstep(85.0, 210.0, camDist);

  waterCol = mix(waterCol, vec3(0.94, 0.98, 1.0), clamp(foam, 0.0, 0.88));
  waterCol = mix(waterCol, uSkyHorizon, fog);

  gl_FragColor = vec4(waterCol, 1.0);
}
`;

const SKY_VERT = `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = `
uniform vec3 uTopColor;
uniform vec3 uHorizonColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;

varying vec3 vWorldDir;

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y * 1.35, 0.0, 1.0);
  vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.65));

  float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
  col += uSunColor * pow(sunAmt, 14.0) * 0.35;
  col += vec3(1.0, 0.98, 0.9) * smoothstep(0.995, 0.9992, sunAmt) * 1.2;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class ShipsRenderer3D {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private skyMat: THREE.ShaderMaterial;
  private oceanMat: THREE.ShaderMaterial;

  private islandsGroup = new THREE.Group();
  private buoysGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private ballsGroup = new THREE.Group();

  private shipVisuals: [ShipVisual, ShipVisual];
  private aimVisuals: [AimVisual, AimVisual];
  private ballVisuals = new Map<number, BallVisual>();
  private particles: FxParticle[] = [];
  private ripples: RippleWave[] = [];
  private rippleUniforms: THREE.Vector4[] = [];
  private islandUniforms: THREE.Vector4[] = [];

  private currentMapKey: SeaMapPreset | null = null;
  private shakeTrauma = 0;

  // Smooth camera state
  private camPos = new THREE.Vector3(0, 32, 46);
  private camLook = new THREE.Vector3(0, 2, 0);
  private camInitialized = false;

  // Shared particle geometries & materials
  private sphereGeo = new THREE.SphereGeometry(1, 8, 8);
  private boxGeo = new THREE.BoxGeometry(1, 0.35, 0.45);
  private ringGeo = new THREE.RingGeometry(0.75, 1.0, 28);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.5, 420);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight(0xbbe7ff, 0x0d3b5c, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 2.2);
    this.sunLight.position.set(45, 62, 32);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 180;
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);

    // Sky Dome
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#134b8a') },
        uHorizonColor: { value: new THREE.Color('#7dd3fc') },
        uSunColor: { value: new THREE.Color('#fef08a') },
        uSunDir: { value: new THREE.Vector3(0.55, 0.52, 0.4).normalize() },
      },
    });
    const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(280, 24, 16), this.skyMat);
    this.scene.add(skyMesh);

    // Animated 3D Ocean Plane
    for (let i = 0; i < MAX_RIPPLES; i++) {
      this.rippleUniforms.push(new THREE.Vector4(0, 0, 0, 0));
    }
    for (let i = 0; i < MAX_ISLANDS; i++) {
      this.islandUniforms.push(new THREE.Vector4(0, 0, 1, 0));
    }
    this.oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERT,
      fragmentShader: OCEAN_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uWaveAmp: { value: 0.4 },
        uSunDir: { value: new THREE.Vector3(0.55, 0.52, 0.4).normalize() },
        uDeepColor: { value: new THREE.Color('#072c54') },
        uShallowColor: { value: new THREE.Color('#0ea5b7') },
        uSunColor: { value: new THREE.Color('#fff5cc') },
        uSkyHorizon: { value: new THREE.Color('#7dd3fc') },
        uArenaRadius: { value: ARENA_RADIUS },
        uRipples: { value: this.rippleUniforms },
        uIslands: { value: this.islandUniforms },
      },
    });
    const oceanGeo = new THREE.PlaneGeometry(320, 320, 128, 128);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    oceanMesh.receiveShadow = true;
    this.scene.add(oceanMesh);

    this.scene.add(this.islandsGroup);
    this.scene.add(this.buoysGroup);
    this.scene.add(this.ballsGroup);
    this.scene.add(this.fxGroup);

    this.buildBoundaryBuoys();

    // Build Both 3D Warships + Their 3D Golf Basketball-Arc Aim Guides
    this.shipVisuals = [this.buildShipMesh(0), this.buildShipMesh(1)];
    this.scene.add(this.shipVisuals[0].root);
    this.scene.add(this.shipVisuals[1].root);

    this.aimVisuals = [this.buildAimGuide(0x38bdf8), this.buildAimGuide(0xfb7185)];
    this.scene.add(this.aimVisuals[0].group);
    this.scene.add(this.aimVisuals[1].group);

    this.resize();
  }

  resize(): void {
    const cssW = Math.max(320, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(240, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(cssW, cssH, false);
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
  }

  clearEffects(): void {
    for (const p of this.particles) {
      this.fxGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles.length = 0;
    this.ripples.length = 0;
    for (const u of this.rippleUniforms) u.set(0, 0, 0, 0);
    for (const [, bv] of this.ballVisuals) {
      this.ballsGroup.remove(bv.mesh);
      this.ballsGroup.remove(bv.shadowRing);
    }
    this.ballVisuals.clear();
    this.shakeTrauma = 0;
    this.camInitialized = false;
  }

  private buildBoundaryBuoys(): void {
    const count = 24;
    const buoyGeo = new THREE.CylinderGeometry(0.35, 0.55, 1.3, 8);
    const capGeo = new THREE.SphereGeometry(0.28, 8, 8);
    const redMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.45 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const g = new THREE.Group();
      const body = new THREE.Mesh(buoyGeo, redMat);
      body.position.y = 0.4;
      const light = new THREE.Mesh(capGeo, glowMat);
      light.position.y = 1.2;
      g.add(body, light);
      g.position.set(Math.sin(ang) * ARENA_RADIUS, 0, Math.cos(ang) * ARENA_RADIUS);
      this.buoysGroup.add(g);
    }
  }

  private applyMapThemeAndIslands(mapKey: SeaMapPreset, islands: Island[]): void {
    if (this.currentMapKey === mapKey) return;
    this.currentMapKey = mapKey;
    const cfg = SEA_MAPS[mapKey];

    // Theme colors
    if (cfg.skyTheme === 'day') {
      this.skyMat.uniforms.uTopColor.value.set('#0c4a8c');
      this.skyMat.uniforms.uHorizonColor.value.set('#7dd3fc');
      this.skyMat.uniforms.uSunColor.value.set('#fef08a');
      this.skyMat.uniforms.uSunDir.value.set(0.52, 0.56, 0.35).normalize();
      this.oceanMat.uniforms.uDeepColor.value.set('#07325e');
      this.oceanMat.uniforms.uShallowColor.value.set('#0ea5b7');
      this.oceanMat.uniforms.uSkyHorizon.value.set('#7dd3fc');
      this.oceanMat.uniforms.uSunColor.value.set('#fff6d1');
      this.sunLight.color.set('#fff5d6');
      this.sunLight.intensity = 2.25;
      this.hemiLight.color.set('#bae6fd');
    } else if (cfg.skyTheme === 'reef') {
      this.skyMat.uniforms.uTopColor.value.set('#0b5563');
      this.skyMat.uniforms.uHorizonColor.value.set('#67e8f9');
      this.skyMat.uniforms.uSunColor.value.set('#fde68a');
      this.skyMat.uniforms.uSunDir.value.set(-0.45, 0.62, 0.4).normalize();
      this.oceanMat.uniforms.uDeepColor.value.set('#063d4a');
      this.oceanMat.uniforms.uShallowColor.value.set('#14b8a6');
      this.oceanMat.uniforms.uSkyHorizon.value.set('#67e8f9');
      this.oceanMat.uniforms.uSunColor.value.set('#fef9c3');
      this.sunLight.color.set('#fffbeb');
      this.sunLight.intensity = 2.15;
      this.hemiLight.color.set('#a5f3fc');
    } else {
      // Golden Sunset Squall
      this.skyMat.uniforms.uTopColor.value.set('#1e1b4b');
      this.skyMat.uniforms.uHorizonColor.value.set('#fb7185');
      this.skyMat.uniforms.uSunColor.value.set('#fbbf24');
      this.skyMat.uniforms.uSunDir.value.set(0.68, 0.24, -0.45).normalize();
      this.oceanMat.uniforms.uDeepColor.value.set('#131b3a');
      this.oceanMat.uniforms.uShallowColor.value.set('#3b4a7a');
      this.oceanMat.uniforms.uSkyHorizon.value.set('#f472b6');
      this.oceanMat.uniforms.uSunColor.value.set('#fdba74');
      this.sunLight.color.set('#fdba74');
      this.sunLight.intensity = 2.3;
      this.hemiLight.color.set('#fda4af');
    }
    this.oceanMat.uniforms.uSunDir.value.copy(this.skyMat.uniforms.uSunDir.value);
    this.oceanMat.uniforms.uWaveAmp.value = cfg.waveAmp;
    this.sunLight.position.copy(this.skyMat.uniforms.uSunDir.value).multiplyScalar(95);

    // Rebuild 3D Islands / Sea-Stacks and update shader shoreline foam uniforms
    while (this.islandsGroup.children.length > 0) {
      this.islandsGroup.remove(this.islandsGroup.children[0]);
    }
    for (let i = 0; i < MAX_ISLANDS; i++) {
      const isl = islands[i];
      if (isl) this.islandUniforms[i].set(isl.x, isl.z, isl.radius, 1.0);
      else this.islandUniforms[i].set(0, 0, 1, 0);
    }

    const rockMat = new THREE.MeshStandardMaterial({
      color: cfg.skyTheme === 'sunset' ? 0x474258 : 0x576170,
      roughness: 0.88,
      flatShading: true,
    });
    const sandMat = new THREE.MeshStandardMaterial({
      color: 0xd6b582,
      roughness: 0.92,
      flatShading: true,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: cfg.skyTheme === 'sunset' ? 0x15803d : 0x16a34a,
      roughness: 0.8,
      flatShading: true,
    });

    for (const isl of islands) {
      const g = new THREE.Group();
      g.position.set(isl.x, 0, isl.z);

      // Sandy beach base extending below lowest wave trough so it never floats
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(isl.radius * 0.84, isl.radius * 1.1, 2.6, 12),
        sandMat,
      );
      base.position.y = -0.15;
      base.receiveShadow = true;
      base.castShadow = true;
      g.add(base);

      // Jagged central volcanic rock peak
      const peak = new THREE.Mesh(
        new THREE.ConeGeometry(isl.radius * 0.72, isl.height, 7),
        rockMat,
      );
      peak.position.y = isl.height * 0.5 + 0.3;
      peak.rotation.y = isl.seed;
      peak.castShadow = true;
      peak.receiveShadow = true;
      g.add(peak);

      // Side boulder
      const side = new THREE.Mesh(
        new THREE.DodecahedronGeometry(isl.radius * 0.42, 0),
        rockMat,
      );
      side.position.set(
        Math.cos(isl.seed) * isl.radius * 0.38,
        isl.height * 0.25,
        Math.sin(isl.seed) * isl.radius * 0.38,
      );
      side.castShadow = true;
      g.add(side);

      // Stylized island bushes/palms crown
      const bush = new THREE.Mesh(
        new THREE.DodecahedronGeometry(isl.radius * 0.26, 0),
        foliageMat,
      );
      bush.position.set(
        -Math.cos(isl.seed) * isl.radius * 0.35,
        1.55,
        -Math.sin(isl.seed) * isl.radius * 0.35,
      );
      bush.castShadow = true;
      g.add(bush);

      this.islandsGroup.add(g);
    }
  }

  private buildShipMesh(id: 0 | 1): ShipVisual {
    const teamHex = id === 0 ? 0x0ea5e9 : 0xf43f5e;
    const accentHex = id === 0 ? 0x7dd3fc : 0xfda4af;

    const root = new THREE.Group();
    const hullPivot = new THREE.Group();
    root.add(hullPivot);

    const woodDark = new THREE.MeshStandardMaterial({ color: 0x522e19, roughness: 0.78 });
    const woodDeck = new THREE.MeshStandardMaterial({ color: 0xa16236, roughness: 0.75 });
    const teamMat = new THREE.MeshStandardMaterial({ color: teamHex, roughness: 0.45, metalness: 0.1 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.65 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.75 });
    const sailMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });

    // Main tapered hull body (facing +Z!)
    const hullMain = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.25, 4.4), woodDark);
    hullMain.position.set(0, 0.55, -0.2);
    hullMain.castShadow = true;
    hullMain.receiveShadow = true;
    hullPivot.add(hullMain);

    // Pointed bow prow (+Z front)
    const prow = new THREE.Mesh(new THREE.ConeGeometry(1.58, 2.35, 4), woodDark);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.z = Math.PI / 4;
    prow.scale.set(1.15, 1, 0.58);
    prow.position.set(0, 0.65, 2.85);
    prow.castShadow = true;
    hullPivot.add(prow);

    // Bowsprit spar jutting forward
    const bowsprit = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 2.2, 8), woodDeck);
    bowsprit.rotation.x = Math.PI / 2 - 0.3;
    bowsprit.position.set(0, 1.4, 3.65);
    bowsprit.castShadow = true;
    hullPivot.add(bowsprit);

    // Planked deck floor
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.2, 4.15), woodDeck);
    deck.position.set(0, 1.22, -0.15);
    deck.receiveShadow = true;
    hullPivot.add(deck);

    // Side team-colored gunwale trim stripes
    const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 4.35), teamMat);
    trimL.position.set(-1.32, 1.28, -0.2);
    const trimR = trimL.clone();
    trimR.position.x = 1.32;
    hullPivot.add(trimL, trimR);

    // Raised stern captain's cabin (-Z rear)
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.95, 1.45), woodDark);
    cabin.position.set(0, 1.65, -1.78);
    cabin.castShadow = true;
    hullPivot.add(cabin);

    const cabinRoof = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 1.55), teamMat);
    cabinRoof.position.set(0, 2.16, -1.78);
    hullPivot.add(cabinRoof);

    // Glowing stern lantern
    const lantern = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfef08a }),
    );
    lantern.position.set(0, 2.42, -2.35);
    hullPivot.add(lantern);

    // Tall Mast positioned slightly aft so the forward cannon has clean clearance!
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 5.4, 10), woodDeck);
    mast.position.set(0, 3.7, -1.0);
    mast.castShadow = true;
    hullPivot.add(mast);

    // Yardarm crossbeam
    const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.3, 8), woodDeck);
    yard.rotation.z = Math.PI / 2;
    yard.position.set(0, 5.15, -0.95);
    hullPivot.add(yard);

    // Billowing curved main sail
    const sailGeo = new THREE.PlaneGeometry(2.95, 2.45, 8, 6);
    const sPos = sailGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const x = sPos.getX(i);
      const y = sPos.getY(i);
      const bulge = Math.cos((y / 2.45) * Math.PI) * 0.42 + Math.cos((x / 2.95) * Math.PI) * 0.18;
      sPos.setZ(i, bulge);
    }
    sailGeo.computeVertexNormals();
    const sailMesh = new THREE.Mesh(sailGeo, sailMat);
    sailMesh.position.set(0, 3.9, -0.82);
    sailMesh.castShadow = true;
    hullPivot.add(sailMesh);

    // Bold team stripe across sail
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.48, 0.08), teamMat);
    stripe.position.set(0, 0.0, 0.46);
    sailMesh.add(stripe);

    // Wind-reactive top pennant flag!
    const flagPivot = new THREE.Group();
    flagPivot.position.set(0, 6.28, -1.0);
    const flagMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 1.35, 3),
      new THREE.MeshStandardMaterial({ color: accentHex, emissive: teamHex, emissiveIntensity: 0.35 }),
    );
    flagMesh.rotation.x = Math.PI / 2;
    flagMesh.position.z = 0.65;
    flagPivot.add(flagMesh);
    hullPivot.add(flagPivot);

    // === 360° ROTATING BASKETBALL-ARC MORTAR CANNON ===
    const turretYawGroup = new THREE.Group();
    turretYawGroup.position.set(0, 1.35, 0.95);
    hullPivot.add(turretYawGroup);

    // Turret brass pedestal ring
    const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.88, 0.45, 14), goldMat);
    baseRing.position.y = 0.22;
    baseRing.castShadow = true;
    turretYawGroup.add(baseRing);

    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.9), woodDark);
    carriage.position.y = 0.62;
    turretYawGroup.add(carriage);

    // Barrel pitch pivot (pitches upward 48°–72°!)
    const barrelPitchGroup = new THREE.Group();
    barrelPitchGroup.position.set(0, 0.95, 0);
    turretYawGroup.add(barrelPitchGroup);

    const barrelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 1.75, 14), ironMat);
    // Cylinder default axis is +Y; align along +Z then pitch up!
    barrelMesh.rotation.x = Math.PI / 2;
    barrelMesh.position.set(0, 0, 0.55);
    barrelMesh.castShadow = true;
    barrelPitchGroup.add(barrelMesh);

    // Glowing brass muzzle band
    const muzzleRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.06, 8, 16), goldMat);
    muzzleRing.position.set(0, 0.86, 0);
    muzzleRing.rotation.x = Math.PI / 2;
    barrelMesh.add(muzzleRing);

    return {
      root,
      hullPivot,
      turretYawGroup,
      barrelPitchGroup,
      barrelMesh,
      flagPivot,
      sailMesh,
      wakeTimer: 0,
      smokeTimer: 0,
    };
  }

  private buildAimGuide(teamColor: number): AimVisual {
    const group = new THREE.Group();
    const beadMat = new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.85,
    });
    const beads: THREE.Mesh[] = [];
    for (let i = 0; i < ARC_BEADS; i++) {
      const m = new THREE.Mesh(this.sphereGeo, beadMat);
      m.scale.setScalar(0.22);
      group.add(m);
      beads.push(m);
    }

    const ringMat = new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.05, 32), ringMat);
    ring.rotation.x = -Math.PI / 2;
    const ringInner = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.55, 20), ringMat);
    ringInner.rotation.x = -Math.PI / 2;
    group.add(ring, ringInner);

    return { group, beads, ring, ringInner, beadMat, ringMat };
  }

  private spawnParticle(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    color: number;
    startScale: number;
    endScale: number;
    gravity?: number;
    drag?: number;
    opacity?: number;
    shape?: 'sphere' | 'plank' | 'ring';
  }): void {
    if (this.particles.length > 360) {
      const oldest = this.particles.shift()!;
      this.fxGroup.remove(oldest.mesh);
      (oldest.mesh.material as THREE.Material).dispose();
    }

    const geo =
      opts.shape === 'plank'
        ? this.boxGeo
        : opts.shape === 'ring'
          ? this.ringGeo
          : this.sphereGeo;

    const mat = new THREE.MeshBasicMaterial({
      color: opts.color,
      transparent: true,
      opacity: opts.opacity ?? 0.9,
      side: opts.shape === 'ring' ? THREE.DoubleSide : THREE.FrontSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(opts.x, opts.y, opts.z);
    if (opts.shape === 'ring') {
      mesh.rotation.x = -Math.PI / 2;
    }
    mesh.scale.setScalar(opts.startScale);
    this.fxGroup.add(mesh);

    this.particles.push({
      mesh,
      vx: opts.vx,
      vy: opts.vy,
      vz: opts.vz,
      life: opts.life,
      maxLife: opts.life,
      gravity: opts.gravity ?? 0,
      drag: opts.drag ?? 1.5,
      startScale: opts.startScale,
      endScale: opts.endScale,
      spinX: opts.shape === 'plank' ? (Math.random() - 0.5) * 12 : 0,
      spinY: opts.shape === 'plank' ? (Math.random() - 0.5) * 12 : 0,
    });
  }

  handleEvents(events: ShipEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'fire': {
          this.shakeTrauma = Math.max(this.shakeTrauma, 0.16 + ev.power * 0.14);
          // Cannon muzzle flash & billowing powder smoke
          for (let i = 0; i < 12; i++) {
            const spd = 2.5 + Math.random() * 5.0;
            const spread = (Math.random() - 0.5) * 0.8;
            this.spawnParticle({
              x: ev.x,
              y: ev.y + 0.5,
              z: ev.z,
              vx: Math.sin(ev.yaw + spread) * spd,
              vy: 2.0 + Math.random() * 4.5,
              vz: Math.cos(ev.yaw + spread) * spd,
              life: 0.45 + Math.random() * 0.35,
              color: i < 5 ? 0xfbbf24 : 0xe2e8f0,
              startScale: i < 5 ? 0.55 : 0.45,
              endScale: i < 5 ? 0.05 : 1.45,
              gravity: -0.6,
              drag: 2.6,
              opacity: i < 5 ? 0.95 : 0.55,
            });
          }
          break;
        }

        case 'splash': {
          // Add expanding wave ripple directly in the GLSL ocean shader!
          this.ripples.push({ x: ev.x, z: ev.z, age: 0, strength: ev.strength });
          if (this.ripples.length > MAX_RIPPLES) this.ripples.shift();

          // Tall dramatic white/aqua 3D water geyser plume!
          const count = ev.nearMiss ? 30 : 22;
          for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const rSpd = 0.8 + Math.random() * (3.6 * ev.strength);
            const upSpd = (6.5 + Math.random() * 11.5) * ev.strength;
            this.spawnParticle({
              x: ev.x + (Math.random() - 0.5) * 0.9,
              y: 0.4,
              z: ev.z + (Math.random() - 0.5) * 0.9,
              vx: Math.cos(ang) * rSpd,
              vy: upSpd,
              vz: Math.sin(ang) * rSpd,
              life: 0.65 + Math.random() * 0.45,
              color: i % 3 === 0 ? 0xbae6fd : 0xf8fafc,
              startScale: 0.35 + Math.random() * 0.35,
              endScale: 0.08,
              gravity: 22.0,
              drag: 0.8,
              opacity: 0.88,
            });
          }
          // Expanding foam ring on surface
          this.spawnParticle({
            x: ev.x,
            y: 0.25,
            z: ev.z,
            vx: 0,
            vy: 0,
            vz: 0,
            life: 0.75,
            color: 0xe0f2fe,
            startScale: 0.8,
            endScale: 6.5 * ev.strength,
            opacity: 0.75,
            shape: 'ring',
          });
          break;
        }

        case 'island_hit': {
          for (let i = 0; i < 16; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.0 + Math.random() * 6.0;
            this.spawnParticle({
              x: ev.x,
              y: ev.y,
              z: ev.z,
              vx: Math.cos(ang) * spd,
              vy: 3.0 + Math.random() * 6.5,
              vz: Math.sin(ang) * spd,
              life: 0.5 + Math.random() * 0.4,
              color: i % 2 === 0 ? 0x94a3b8 : 0xfbbf24,
              startScale: 0.35,
              endScale: 0.06,
              gravity: 16.0,
              drag: 1.4,
              shape: i % 2 === 0 ? 'plank' : 'sphere',
            });
          }
          break;
        }

        case 'ship_hit': {
          const big = ev.kind !== 'splash';
          this.shakeTrauma = Math.min(1, this.shakeTrauma + (ev.kind === 'bullseye' ? 0.65 : big ? 0.45 : 0.22));
          const count = ev.kind === 'bullseye' ? 38 : big ? 26 : 12;
          for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.2 + Math.random() * (big ? 8.5 : 4.5);
            const isWood = i % 3 === 0 && big;
            this.spawnParticle({
              x: ev.x,
              y: ev.y,
              z: ev.z,
              vx: Math.cos(ang) * spd,
              vy: 3.5 + Math.random() * 9.0,
              vz: Math.sin(ang) * spd,
              life: 0.55 + Math.random() * 0.5,
              color: isWood
                ? 0x92400e
                : ev.kind === 'bullseye' && i % 2 === 0
                  ? 0xfef08a
                  : 0xf97316,
              startScale: isWood ? 0.55 : 0.45 + Math.random() * 0.35,
              endScale: isWood ? 0.3 : 0.06,
              gravity: isWood ? 19.0 : 5.0,
              drag: 1.6,
              shape: isWood ? 'plank' : 'sphere',
            });
          }
          break;
        }

        case 'ship_sink': {
          this.shakeTrauma = 1.0;
          this.ripples.push({ x: ev.x, z: ev.z, age: 0, strength: 1.6 });
          if (this.ripples.length > MAX_RIPPLES) this.ripples.shift();
          for (let i = 0; i < 48; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.0 + Math.random() * 11.0;
            this.spawnParticle({
              x: ev.x + (Math.random() - 0.5) * 2.5,
              y: 1.5,
              z: ev.z + (Math.random() - 0.5) * 2.5,
              vx: Math.cos(ang) * spd,
              vy: 4.5 + Math.random() * 12.0,
              vz: Math.sin(ang) * spd,
              life: 0.8 + Math.random() * 0.85,
              color: i % 3 === 0 ? 0xf97316 : i % 3 === 1 ? 0x92400e : 0xfef08a,
              startScale: 0.65,
              endScale: 0.1,
              gravity: 16.0,
              drag: 1.2,
              shape: i % 3 === 1 ? 'plank' : 'sphere',
            });
          }
          break;
        }

        default:
          break;
      }
    }
  }

  private updateAimVisual(
    guide: AimVisual,
    ship: Ship,
    state: ShipGameState,
    visible: boolean,
  ): void {
    guide.group.visible = visible && ship.alive && state.phase !== 'match_over';
    if (!guide.group.visible) return;

    // Show exact preview of your previous shot power while aiming, OR live sweeping golf power while holding Space!
    const previewPower = ship.charging ? ship.chargePower : ship.lastShotPower;
    const muzzleX = ship.x + Math.sin(ship.aimYaw) * 1.4;
    const muzzleZ = ship.z + Math.cos(ship.aimYaw) * 1.4;
    const arc = computeBallisticArc(
      muzzleX,
      muzzleZ,
      ship.aimYaw,
      ship.loftAngle,
      previewPower,
      state.wind,
      ARC_BEADS,
      CANNON_MUZZLE_Y,
    );

    // Dynamic golf power color ramp while charging
    if (ship.charging) {
      const p = ship.chargePower;
      if (p < 0.45) guide.beadMat.color.set('#38bdf8');
      else if (p < 0.72) guide.beadMat.color.set('#34d399');
      else if (p < 0.9) guide.beadMat.color.set('#facc15');
      else guide.beadMat.color.set('#f97316');
      guide.beadMat.opacity = 0.92;
      guide.ringMat.opacity = 0.88;
    } else {
      guide.beadMat.color.set(ship.id === 0 ? '#7dd3fc' : '#fda4af');
      guide.beadMat.opacity = 0.42;
      guide.ringMat.opacity = 0.45;
    }
    guide.ringMat.color.copy(guide.beadMat.color);

    const waveAmp = SEA_MAPS[state.config.map].waveAmp;
    for (let i = 0; i < ARC_BEADS; i++) {
      const pt = arc.points[i + 1];
      const bead = guide.beads[i];
      if (!pt) {
        bead.visible = false;
        continue;
      }
      bead.visible = true;
      bead.position.set(pt.x, Math.max(0.2, pt.y), pt.z);
      // Taper beads smoothly toward landing zone
      const frac = i / ARC_BEADS;
      const pulse = 1 + 0.16 * Math.sin(state.time * 10 - i * 0.55);
      const sz = (ship.charging ? 0.28 : 0.18) * (1.1 - frac * 0.45) * pulse;
      bead.scale.setScalar(sz);
    }

    const landY = sampleOceanHeight(arc.landX, arc.landZ, state.time, waveAmp) + 0.2;
    guide.ring.position.set(arc.landX, landY, arc.landZ);
    guide.ringInner.position.set(arc.landX, landY + 0.02, arc.landZ);
    const ringPulse = 1 + 0.12 * Math.sin(state.time * 7);
    guide.ring.scale.setScalar(ringPulse);
  }

  private updateCamera(
    state: ShipGameState,
    dt: number,
    focusShipId: 0 | 1 | 'both',
  ): void {
    const s0 = state.ships[0];
    const s1 = state.ships[1];

    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();

    if (focusShipId === 'both') {
      // Tactical elevated 3D dual-ship camera (Local 2P & Demo background!)
      const midX = (s0.x + s1.x) * 0.5;
      const midZ = (s0.z + s1.z) * 0.5;
      const sep = Math.hypot(s1.x - s0.x, s1.z - s0.z);
      const dist = Math.max(36, Math.min(68, sep * 1.15 + 22));
      const height = Math.max(25, dist * 0.66);

      targetPos.set(midX, height, midZ + dist * 0.78);
      targetLook.set(midX, 2.2, midZ - 1.5);
    } else {
      // Immersive elevated 3D follow-tactical camera behind your ship looking across at the rival!
      const me = state.ships[focusShipId];
      const foe = state.ships[focusShipId === 0 ? 1 : 0];
      const dx = foe.x - me.x;
      const dz = foe.z - me.z;
      const sep = Math.max(10, Math.hypot(dx, dz));
      const dirX = dx / sep;
      const dirZ = dz / sep;

      // Blend sightline slightly toward cannon aim so wide shots stay comfortably framed
      const aimX = Math.sin(me.aimYaw);
      const aimZ = Math.cos(me.aimYaw);
      const viewX = dirX * 0.72 + aimX * 0.28;
      const viewZ = dirZ * 0.72 + aimZ * 0.28;
      const vLen = Math.max(0.01, Math.hypot(viewX, viewZ));
      const nx = viewX / vLen;
      const nz = viewZ / vLen;

      const backDist = Math.min(31, 21 + sep * 0.17);
      const camH = Math.min(25, 16.5 + sep * 0.14);

      targetPos.set(me.x - nx * backDist, camH, me.z - nz * backDist);
      targetLook.set(
        me.x + dirX * Math.min(sep * 0.48, 19),
        2.2,
        me.z + dirZ * Math.min(sep * 0.48, 19),
      );
    }

    if (!this.camInitialized) {
      this.camPos.copy(targetPos);
      this.camLook.copy(targetLook);
      this.camInitialized = true;
    } else {
      const k = 1 - Math.exp(-3.4 * dt);
      this.camPos.lerp(targetPos, k);
      this.camLook.lerp(targetLook, k);
    }

    // Damped camera shake
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.9);
    const mag = this.shakeTrauma * this.shakeTrauma * 1.1;
    const sx = (Math.random() * 2 - 1) * mag;
    const sy = (Math.random() * 2 - 1) * mag;

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y, this.camLook.z);
  }

  render(
    state: ShipGameState,
    dt: number,
    focusShipId: 0 | 1 | 'both',
    showAimFor: Array<0 | 1>,
  ): void {
    this.applyMapThemeAndIslands(state.config.map, state.islands);

    const waveAmp = SEA_MAPS[state.config.map].waveAmp;
    this.oceanMat.uniforms.uTime.value = state.time;

    // Update ocean splash ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      this.ripples[i].age += dt;
      if (this.ripples[i].age > 2.2) {
        this.ripples.splice(i, 1);
      }
    }
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const r = this.ripples[i];
      if (r) this.rippleUniforms[i].set(r.x, r.z, r.age, r.strength);
      else this.rippleUniforms[i].set(0, 0, 0, 0);
    }

    // Bob boundary buoys on waves
    for (const buoy of this.buoysGroup.children) {
      buoy.position.y = sampleOceanHeight(buoy.position.x, buoy.position.z, state.time, waveAmp);
    }

    // Update Ships
    for (let i = 0; i < 2; i++) {
      const ship = state.ships[i];
      const vis = this.shipVisuals[i];
      const waveY = sampleOceanHeight(ship.x, ship.z, state.time, waveAmp);
      const fwdX = Math.sin(ship.heading);
      const fwdZ = Math.cos(ship.heading);
      const rightX = Math.cos(ship.heading);
      const rightZ = -Math.sin(ship.heading);

      const hFront = sampleOceanHeight(ship.x + fwdX * 2.2, ship.z + fwdZ * 2.2, state.time, waveAmp);
      const hBack = sampleOceanHeight(ship.x - fwdX * 2.2, ship.z - fwdZ * 2.2, state.time, waveAmp);
      const hRight = sampleOceanHeight(ship.x + rightX * 1.3, ship.z + rightZ * 1.3, state.time, waveAmp);
      const hLeft = sampleOceanHeight(ship.x - rightX * 1.3, ship.z - rightZ * 1.3, state.time, waveAmp);

      const wavePitch = Math.atan2(hBack - hFront, 4.4);
      const waveRoll = Math.atan2(hLeft - hRight, 2.6);

      // Sinking plunge & dramatic heel over when HP hits 0!
      const sinkDrop = ship.sinkProgress * ship.sinkProgress * 7.5;
      const sinkRoll = ship.sinkProgress * 0.95;
      const sinkPitch = ship.sinkProgress * 0.42;

      vis.root.position.set(ship.x, waveY - sinkDrop, ship.z);
      vis.root.rotation.y = ship.heading;

      // Turn banking + wave pitch/roll + damage impulse
      const turnBank = ship.angularVel * 0.14;
      vis.hullPivot.rotation.x = wavePitch + sinkPitch;
      vis.hullPivot.rotation.z = waveRoll + turnBank + ship.rollImpulse + sinkRoll;

      // Aim rotating single cannon turret & pitch barrel upward for basketball arc!
      vis.turretYawGroup.rotation.y = ship.aimYaw - ship.heading;
      vis.barrelPitchGroup.rotation.x = -ship.loftAngle;
      vis.barrelMesh.position.z = 0.55 - ship.recoil * 0.36;

      // Mast pennant aligns smoothly with current wind direction & flutters!
      const localWindYaw = state.wind.angle - ship.heading;
      vis.flagPivot.rotation.y = localWindYaw + Math.sin(state.time * 11 + i) * 0.16;

      // Sail billows subtly with ship speed
      const billow = 1 + Math.abs(ship.speed) * 0.018 + Math.sin(state.time * 3.5 + i) * 0.03;
      vis.sailMesh.scale.set(1, 1, billow);

      // Trailing white water wake behind moving ships
      vis.wakeTimer += dt;
      if (ship.alive && Math.abs(ship.speed) > 1.4 && vis.wakeTimer >= 0.09) {
        vis.wakeTimer = 0;
        const sternX = ship.x - fwdX * 2.55;
        const sternZ = ship.z - fwdZ * 2.55;
        this.spawnParticle({
          x: sternX + (Math.random() - 0.5) * 0.7,
          y: waveY + 0.14,
          z: sternZ + (Math.random() - 0.5) * 0.7,
          vx: -fwdX * 0.6 + (Math.random() - 0.5) * 0.5,
          vy: 0,
          vz: -fwdZ * 0.6 + (Math.random() - 0.5) * 0.5,
          life: 0.75,
          color: 0xe0f2fe,
          startScale: 0.42,
          endScale: 1.55,
          opacity: 0.52,
          shape: 'ring',
        });
      }

      // Progressive battle damage smoke & fire embers on injured ships!
      vis.smokeTimer += dt;
      if (ship.alive && ship.hp < 70 && vis.smokeTimer >= (ship.hp < 38 ? 0.08 : 0.16)) {
        vis.smokeTimer = 0;
        const fire = ship.hp < 38 && Math.random() < 0.45;
        this.spawnParticle({
          x: ship.x + (Math.random() - 0.5) * 1.4,
          y: waveY + 1.8,
          z: ship.z + (Math.random() - 0.5) * 1.6,
          vx: state.wind.dirX * 1.4 + (Math.random() - 0.5) * 0.6,
          vy: 2.2 + Math.random() * 1.8,
          vz: state.wind.dirZ * 1.4 + (Math.random() - 0.5) * 0.6,
          life: fire ? 0.45 : 0.95,
          color: fire ? 0xf97316 : 0x334155,
          startScale: fire ? 0.3 : 0.45,
          endScale: fire ? 0.05 : 1.5,
          gravity: -0.5,
          drag: 1.0,
          opacity: fire ? 0.9 : 0.55,
        });
      }

      this.updateAimVisual(this.aimVisuals[i], ship, state, showAimFor.includes(i as 0 | 1));
    }

    // Sync active flying Cannonballs + Glowing Arc Trails + Water Drop Shadows
    const activeIds = new Set<number>();
    for (const ball of state.balls) {
      activeIds.add(ball.id);
      let bv = this.ballVisuals.get(ball.id);
      if (!bv) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.46, 14, 14),
          new THREE.MeshStandardMaterial({
            color: 0x1e293b,
            roughness: 0.3,
            metalness: 0.85,
            emissive: ball.ownerId === 0 ? 0x0284c7 : 0xe11d48,
            emissiveIntensity: 0.45,
          }),
        );
        core.castShadow = true;
        // Glowing basketball-seam style molten ring so spin is visible!
        const seam = new THREE.Mesh(
          new THREE.TorusGeometry(0.47, 0.05, 8, 18),
          new THREE.MeshBasicMaterial({ color: 0xfde047 }),
        );
        group.add(core, seam);
        this.ballsGroup.add(group);

        // Pulsing landing target warning ring on water!
        const shadowRing = new THREE.Mesh(
          new THREE.RingGeometry(0.9, 1.55, 24),
          new THREE.MeshBasicMaterial({
            color: ball.ownerId === 0 ? 0x38bdf8 : 0xfb7185,
            transparent: true,
            opacity: 0.68,
            side: THREE.DoubleSide,
          }),
        );
        shadowRing.rotation.x = -Math.PI / 2;
        this.ballsGroup.add(shadowRing);

        bv = { mesh: group, shadowRing, trailTimer: 0 };
        this.ballVisuals.set(ball.id, bv);
      }

      bv.mesh.position.set(ball.x, ball.y, ball.z);
      // Basketball backspin rotation!
      bv.mesh.rotation.x += dt * 11;
      bv.mesh.rotation.z += dt * 5;

      const py = sampleOceanHeight(ball.predictedX, ball.predictedZ, state.time, waveAmp) + 0.22;
      bv.shadowRing.position.set(ball.predictedX, py, ball.predictedZ);
      const pulse = 0.85 + 0.28 * Math.sin(state.time * 16);
      bv.shadowRing.scale.setScalar(pulse);

      // Luminous basketball-arc sky trail puffs!
      bv.trailTimer += dt;
      if (bv.trailTimer >= 0.032) {
        bv.trailTimer = 0;
        this.spawnParticle({
          x: ball.x,
          y: ball.y,
          z: ball.z,
          vx: 0,
          vy: 0.1,
          vz: 0,
          life: 0.48,
          color: ball.ownerId === 0 ? 0x7dd3fc : 0xfdba74,
          startScale: 0.34,
          endScale: 0.04,
          drag: 1.0,
          opacity: 0.72,
        });
      }
    }

    for (const [id, bv] of this.ballVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.ballsGroup.remove(bv.mesh);
        this.ballsGroup.remove(bv.shadowRing);
        this.ballVisuals.delete(id);
      }
    }

    // Update 3D FX particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.fxGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.vy = p.vy * damp - p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.spinX * dt;
      p.mesh.rotation.y += p.spinY * dt;
      const s = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(Math.max(0.01, s));
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - t) * 0.9;
    }

    this.updateCamera(state, dt, focusShipId);
    this.renderer.render(this.scene, this.camera);
  }
}
