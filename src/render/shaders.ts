export const MAX_LIGHTS = 24;
export const MAX_WAVES = 6;

export const SPRITE_VERT = `#version 300 es
precision highp float;

// Base unit quad vertex (0..1, 0..1)
layout(location = 0) in vec2 aCorner;

// Per-instance attributes (divisor = 1)
layout(location = 1) in vec4 aRect;     // x, y (world center), w, h (world size)
layout(location = 2) in vec4 aUV;       // u0, v0, u1, v1
layout(location = 3) in vec4 aColor;    // r, g, b, a
layout(location = 4) in vec4 aExtra;    // rotation, emissive, flash, sortBias

uniform vec4 uCamera; // offsetX_ndc, offsetY_ndc, scaleX_ndc, scaleY_ndc

out vec2 vUV;
out vec2 vWorldPos;
out vec4 vColor;
out float vEmissive;
out float vFlash;

void main() {
  vec2 local = (aCorner - 0.5) * aRect.zw;
  float c = cos(aExtra.x);
  float s = sin(aExtra.x);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = aRect.xy + rotated;

  // World (0..cols, 0..rows top-down) -> NDC (-1..1, +1..-1)
  vec2 ndc = vec2(
    uCamera.x + world.x * uCamera.z,
    uCamera.y - world.y * uCamera.w
  );

  gl_Position = vec4(ndc, 0.0, 1.0);
  vUV = mix(aUV.xy, aUV.zw, aCorner);
  vWorldPos = world;
  vColor = aColor;
  vEmissive = aExtra.y;
  vFlash = aExtra.z;
}
`;

export const SPRITE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uAtlas;
uniform int uLightCount;
uniform vec4 uLightPos[${MAX_LIGHTS}];   // x, y, radius, intensity
uniform vec3 uLightColor[${MAX_LIGHTS}]; // r, g, b

in vec2 vUV;
in vec2 vWorldPos;
in vec4 vColor;
in float vEmissive;
in float vFlash;

out vec4 fragColor;

void main() {
  vec4 tex = texture(uAtlas, vUV);
  float alpha = tex.a * vColor.a;
  if (alpha < 0.01) discard;

  vec3 albedo = tex.rgb * vColor.rgb;

  // Crisp base ambient illumination + gentle arena center-focus gradient
  vec2 centerDist = (vWorldPos - vec2(6.5, 5.5)) / vec2(7.5, 6.5);
  float arenaGrad = clamp(1.0 - dot(centerDist, centerDist) * 0.14, 0.80, 1.04);
  vec3 lit = albedo * (0.86 * arenaGrad);

  // Real-time 2D dynamic point lighting (explosions, fuse sparks, powerup glow)
  vec3 lightAccum = vec3(0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec4 lp = uLightPos[i];
    vec2 diff = vWorldPos - lp.xy;
    float d2 = dot(diff, diff);
    float r = lp.z;
    if (d2 < r * r) {
      float normD = sqrt(d2) / r;
      float atten = (1.0 - normD);
      atten = atten * atten * lp.w;
      lightAccum += uLightColor[i] * atten;
    }
  }

  // Blend lit surface with emissive boost and hit/pulse flash
  vec3 finalColor = lit + albedo * lightAccum * 0.92 + lightAccum * 0.09;
  finalColor += albedo * vEmissive;
  finalColor = mix(finalColor, vec3(1.0, 0.98, 0.94), clamp(vFlash, 0.0, 1.0));

  fragColor = vec4(finalColor, alpha);
}
`;

export const BLAST_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;

// Per-instance blast cell data
layout(location = 1) in vec4 aRect;   // centerX, centerY, sizeX, sizeY
layout(location = 2) in vec4 aParams; // progress(0..1), axisType(0=center,1=horiz,2=vert), endCode(0=none,1=R,2=L,3=D,4=U), powerLevel
layout(location = 3) in vec4 aMeta;   // fastLevel, seed, dist, unused

uniform vec4 uCamera;

out vec2 vLocal;
out vec2 vWorldPos;
out vec4 vParams;
out vec4 vMeta;

void main() {
  vec2 world = aRect.xy + (aCorner - 0.5) * aRect.zw;
  vec2 ndc = vec2(
    uCamera.x + world.x * uCamera.z,
    uCamera.y - world.y * uCamera.w
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aCorner * 2.0 - 1.0; // -1..1
  vWorldPos = world;
  vParams = aParams;
  vMeta = aMeta;
}
`;

export const BLAST_FRAG = `#version 300 es
precision highp float;

uniform float uTime;

in vec2 vLocal;
in vec2 vWorldPos;
in vec4 vParams;
in vec4 vMeta;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    v += amp * noise(p);
    p = p * 2.15 + vec2(13.7, 7.3);
    amp *= 0.5;
  }
  return v;
}

void main() {
  float progress = clamp(vParams.x, 0.0, 1.0);
  int axisType = int(vParams.y + 0.5);
  int endCode = int(vParams.z + 0.5);
  float powerLevel = vParams.w;
  float fastLevel = vMeta.x;
  float seed = vMeta.y;

  // Envelope: instant snap expand, hold bright, crisp taper fade
  float expand = smoothstep(0.0, 0.14, progress);
  float fade = 1.0 - smoothstep(0.42, 1.0, progress);
  float widthScale = mix(0.45, 1.0, expand) * mix(0.28, 1.0, fade);
  if (powerLevel >= 1.0) {
    widthScale *= 1.14;
  }

  // Animated plasma turbulence flowing outward
  float flowSpeed = 7.0 + fastLevel * 3.5;
  vec2 flow = vec2(0.0);
  if (axisType == 1) flow = vec2(-uTime * flowSpeed, 0.0);
  else if (axisType == 2) flow = vec2(0.0, -uTime * flowSpeed);
  else flow = vec2(cos(uTime * 6.0), sin(uTime * 6.0)) * 0.4;

  float turb = fbm(vWorldPos * 3.6 + flow + vec2(seed * 3.1, seed * 1.7));
  float turb2 = noise(vWorldPos * 7.5 - flow * 1.4 + seed);

  // Distance field shaping for cross beam & rounded ends
  float d = 1.0;
  vec2 p = vLocal;
  float beamHalf = 0.72 * widthScale;

  if (axisType == 0) {
    // Center junction: glowing cross + hot radial core
    float crossD = min(abs(p.x), abs(p.y));
    float radialD = length(p);
    d = min(crossD / max(beamHalf, 0.08), radialD / max(0.95 * widthScale, 0.08));
  } else if (axisType == 1) {
    // Horizontal arm
    float perp = abs(p.y);
    float cap = 0.0;
    if (endCode == 1 && p.x > 0.0) { // Right end
      cap = length(vec2(p.x * 1.15, p.y));
      d = cap / max(beamHalf * 1.15, 0.08);
    } else if (endCode == 2 && p.x < 0.0) { // Left end
      cap = length(vec2(p.x * 1.15, p.y));
      d = cap / max(beamHalf * 1.15, 0.08);
    } else {
      d = perp / max(beamHalf, 0.08);
    }
  } else {
    // Vertical arm
    float perp = abs(p.x);
    if (endCode == 3 && p.y > 0.0) { // Down end
      d = length(vec2(p.x, p.y * 1.15)) / max(beamHalf * 1.15, 0.08);
    } else if (endCode == 4 && p.y < 0.0) { // Up end
      d = length(vec2(p.x, p.y * 1.15)) / max(beamHalf * 1.15, 0.08);
    } else {
      d = perp / max(beamHalf, 0.08);
    }
  }

  // Perturb edges with animated fire turbulence
  float flameDist = d - (turb - 0.45) * 0.48 - (turb2 - 0.5) * 0.18;
  float outerMask = 1.0 - smoothstep(0.68, 1.08, flameDist);
  if (outerMask < 0.02) discard;

  float coreMask = 1.0 - smoothstep(0.0, 0.52, flameDist);
  float hotCore = 1.0 - smoothstep(0.0, 0.25, flameDist);
  float flashBurst = (1.0 - smoothstep(0.0, 0.22, progress)) * 0.65;

  vec3 edgeCol;
  vec3 midCol;
  vec3 coreCol;

  if (powerLevel >= 1.0) {
    // Stronger Blast: Superheated Violet-Magenta-Cyan Plasma!
    edgeCol = vec3(0.62, 0.08, 0.96);
    midCol  = vec3(1.0, 0.28, 0.88);
    coreCol = vec3(0.88, 0.98, 1.0);
  } else {
    // Classic Incandescent Arcade Fire
    edgeCol = vec3(0.95, 0.22, 0.04);
    midCol  = vec3(1.0, 0.64, 0.12);
    coreCol = vec3(1.0, 0.98, 0.84);
  }

  vec3 col = mix(edgeCol, midCol, clamp(coreMask + turb * 0.35, 0.0, 1.0));
  col = mix(col, coreCol, clamp(hotCore + flashBurst, 0.0, 1.0));

  // Extra electric golden-white crackle when Fast Fuse upgraded
  if (fastLevel >= 1.0) {
    float spark = smoothstep(0.76, 0.93, turb2) * (1.0 - progress);
    col += vec3(1.0, 0.95, 0.45) * spark * 0.7;
  }

  float alpha = outerMask * fade * 0.96;
  fragColor = vec4(col, alpha);
}
`;

export const PARTICLE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;

// Per-instance particle attributes
layout(location = 1) in vec4 aPosSizeRot; // x, y, size, rotation
layout(location = 2) in vec4 aColor;      // r, g, b, a
layout(location = 3) in float aShape;     // 0=glow orb, 1=shard/splinter, 2=ring, 3=smoke

uniform vec4 uCamera;

out vec2 vLocal;
out vec4 vColor;
out float vShape;

void main() {
  vec2 local = (aCorner - 0.5) * aPosSizeRot.z;
  float c = cos(aPosSizeRot.w);
  float s = sin(aPosSizeRot.w);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = aPosSizeRot.xy + rotated;

  vec2 ndc = vec2(
    uCamera.x + world.x * uCamera.z,
    uCamera.y - world.y * uCamera.w
  );

  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aCorner * 2.0 - 1.0;
  vColor = aColor;
  vShape = aShape;
}
`;

export const PARTICLE_FRAG = `#version 300 es
precision highp float;

in vec2 vLocal;
in vec4 vColor;
in float vShape;

out vec4 fragColor;

void main() {
  float alpha = 0.0;
  vec3 col = vColor.rgb;
  int shape = int(vShape + 0.5);

  if (shape == 0) {
    // Glowing radial ember / spark
    float r = length(vLocal);
    if (r > 1.0) discard;
    float glow = pow(1.0 - r, 1.8);
    col = mix(col, vec3(1.0), pow(1.0 - r, 3.2) * 0.6);
    alpha = glow * vColor.a;
  } else if (shape == 1) {
    // Crisp rectangular wood splinter / stone chunk / confetti
    if (abs(vLocal.x) > 0.92 || abs(vLocal.y) > 0.56) discard;
    float bevel = 1.0 - max(abs(vLocal.x), abs(vLocal.y)) * 0.25;
    col *= bevel;
    alpha = vColor.a;
  } else if (shape == 2) {
    // Expanding thin energy shock ring
    float r = length(vLocal);
    float ring = 1.0 - smoothstep(0.0, 0.16, abs(r - 0.82));
    if (ring < 0.02) discard;
    alpha = ring * vColor.a;
  } else {
    // Soft smoke puff
    float r = length(vLocal);
    if (r > 1.0) discard;
    alpha = smoothstep(1.0, 0.25, r) * vColor.a;
  }

  fragColor = vec4(col, alpha);
}
`;

export const QUAD_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
out vec2 vUV;

void main() {
  vUV = aCorner;
  gl_Position = vec4(aCorner * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BRIGHT_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uScene;
in vec2 vUV;
out vec4 fragColor;

void main() {
  vec3 c = texture(uScene, vUV).rgb;
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float sat = maxC > 0.001 ? (maxC - minC) / maxC : 0.0;

  // Extract hot explosions, glowing powerups, plasma, and bright embers while keeping neutral walls crisp
  float metric = maxC * (0.72 + 0.42 * sat);
  float mask = smoothstep(0.68, 1.02, metric);
  fragColor = vec4(c * mask, 1.0);
}
`;

export const BLUR_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uDir; // (1/w, 0) or (0, 1/h)

in vec2 vUV;
out vec4 fragColor;

void main() {
  vec3 sum = texture(uTex, vUV).rgb * 0.227027;
  sum += texture(uTex, vUV + uDir * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUV - uDir * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUV + uDir * 3.230769).rgb * 0.070270;
  sum += texture(uTex, vUV - uDir * 3.230769).rgb * 0.070270;
  fragColor = vec4(sum, 1.0);
}
`;

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uResolution;
uniform int uWaveCount;
uniform vec4 uWaves[${MAX_WAVES}]; // uvX, uvY, radius, strength
uniform float uChromatic;
uniform float uSuddenPulse;

in vec2 vUV;
out vec4 fragColor;

void main() {
  vec2 uv = vUV;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // Radial WebGL shockwave displacement from active detonations
  vec2 totalOffset = vec2(0.0);
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    if (i >= uWaveCount) break;
    vec4 w = uWaves[i];
    vec2 diff = uv - w.xy;
    vec2 diffAspect = vec2(diff.x * aspect, diff.y);
    float dist = length(diffAspect);
    float band = dist - w.z;
    if (abs(band) < 0.055 && dist > 0.001) {
      float falloff = 1.0 - abs(band) / 0.055;
      float wave = sin(band * 58.0) * falloff * falloff * w.w;
      vec2 dir = normalize(diffAspect);
      totalOffset += vec2(dir.x / aspect, dir.y) * wave;
    }
  }

  vec2 sampleUV = clamp(uv + totalOffset, vec2(0.001), vec2(0.999));

  // Subtle chromatic punch during chain explosions
  vec3 sceneCol;
  if (uChromatic > 0.0004) {
    vec2 cOff = (sampleUV - 0.5) * uChromatic;
    sceneCol.r = texture(uScene, clamp(sampleUV + cOff, 0.001, 0.999)).r;
    sceneCol.g = texture(uScene, sampleUV).g;
    sceneCol.b = texture(uScene, clamp(sampleUV - cOff, 0.001, 0.999)).b;
  } else {
    sceneCol = texture(uScene, sampleUV).rgb;
  }

  vec3 bloomCol = texture(uBloom, sampleUV).rgb;
  vec3 col = sceneCol + bloomCol * 0.62;

  // Filmic soft shoulder so stacked neon explosions pop without flat clipping
  col = col / (1.0 + col * 0.20) * 1.15;

  // Subtle arcade border vignette + Sudden Death crimson edge pulse
  vec2 vigUV = uv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUV, vigUV) * 0.16;
  col *= clamp(vig, 0.68, 1.0);

  if (uSuddenPulse > 0.01) {
    float edge = smoothstep(0.55, 1.25, length(vigUV));
    col += vec3(0.45, 0.04, 0.08) * edge * uSuddenPulse;
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
