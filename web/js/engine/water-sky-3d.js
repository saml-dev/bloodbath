/**
 * POLIS 3D — Stylized Wind Waker / Bad North Coastal Sky & Reflective Ocean (WebGL2)
 * Zero external dependencies. Matches CONTRACT_3D.md coordinate conventions:
 *   - Island grid: 64 x 64 mapped to X, Z in [-32, 32]
 *   - HEIGHT_SCALE = 12.5, SEA_LEVEL = 0.28 -> Ocean Y = 3.5
 *   - Sun directional light: normalize(vec3(0.55, 0.85, 0.42))
 */

const WORLD_SCALE = 1.5;
const HEIGHT_SCALE = 16.5;
const SEA_LEVEL = 0.28;
const SEA_Y = SEA_LEVEL * HEIGHT_SCALE; // 4.62
const OCEAN_HALF_EXTENT = 360.0;
const OCEAN_SUBDIV = 76;

const SKY_VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  gl_Position = vec4(p, 0.9999, 1.0);
  vUv = p * 0.5 + 0.5;
}
`;

const SKY_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uTime;
uniform float uAspect;
uniform float uFlash;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.08 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float t = uTime;
  float aspect = max(uAspect, 0.35);

  // Sunlit coastal horizon gradient (Wind Waker azure zenith -> warm sunlit aqua horizon)
  vec3 seaBounce = vec3(0.20, 0.58, 0.80);
  vec3 horizonAqua = vec3(0.56, 0.86, 0.94);
  vec3 horizonWarm = vec3(0.99, 0.93, 0.78);
  vec3 midAzure = vec3(0.22, 0.64, 0.93);
  vec3 zenithBlue = vec3(0.09, 0.42, 0.85);

  vec3 sky = mix(seaBounce, horizonAqua, smoothstep(0.0, 0.48, uv.y));
  sky = mix(sky, midAzure, smoothstep(0.46, 0.76, uv.y));
  sky = mix(sky, zenithBlue, smoothstep(0.72, 1.02, uv.y));

  // Warm sunlit golden horizon glow anchored on the key-light side
  vec2 sunUv = vec2(0.76, 0.78);
  vec2 delta = (uv - sunUv) * vec2(aspect, 1.0);
  float sunDist = length(delta);

  float hd = (uv.y - 0.48) * 3.8;
  float horizonBand = exp(-hd * hd);
  float sunSide = smoothstep(-0.3, 1.1, uv.x);
  sky = mix(sky, horizonWarm, horizonBand * (0.16 + 0.30 * sunSide));

  // Soft golden atmospheric Mie halo + subtle breathing shimmer
  float pulse = 1.0 + 0.03 * sin(t * 0.85);
  float wideHalo = exp(-sunDist * 2.1) * 0.34 * pulse;
  float innerHalo = exp(-sunDist * 6.8) * 0.55 * pulse;
  float sunCore = smoothstep(0.082, 0.038, sunDist);

  sky += vec3(1.00, 0.86, 0.54) * wideHalo;
  sky += vec3(1.00, 0.93, 0.72) * innerHalo;
  sky = mix(sky, vec3(1.00, 0.98, 0.88), sunCore * 0.92);

  // Subtle sunbeams radiating softly from the golden sun halo
  float angle = atan(delta.y, delta.x);
  float rays = pow(max(1e-4, sin(angle * 7.0 + t * 0.08) * 0.5 + 0.5), 3.0);
  sky += vec3(1.0, 0.94, 0.76) * rays * exp(-sunDist * 3.4) * 0.075;

  // Painterly high-altitude drifting cloud ribbons (stylized Wind Waker sky wisps)
  float cloudZone = smoothstep(0.42, 0.62, uv.y) * smoothstep(1.04, 0.80, uv.y);
  if (cloudZone > 0.001) {
    vec2 cuv = vec2(uv.x * aspect * 2.1 + t * 0.012, (uv.y - 0.52) * 5.2);
    float n1 = fbm3(cuv);
    float n2 = fbm3(cuv * 1.9 + vec2(-t * 0.018, 4.3));
    float wisp = smoothstep(0.49, 0.72, n1 * 0.72 + n2 * 0.28);
    // Soft underside shade vs bright warm sunlit rim
    float rim = smoothstep(0.45, 0.78, fbm3(cuv + vec2(0.06, 0.09)));
    vec3 cloudShade = vec3(0.76, 0.89, 0.97);
    vec3 cloudLit = mix(vec3(1.00, 0.99, 0.96), vec3(1.00, 0.93, 0.78), exp(-sunDist * 2.0) * 0.65);
    vec3 cloudCol = mix(cloudShade, cloudLit, smoothstep(0.25, 0.72, rim + 0.15));
    sky = mix(sky, cloudCol, wisp * cloudZone * 0.48);
  }

  // Subtle sunlit atmospheric dust/glaze near lower viewport so distant water blends cleanly
  float lowMist = smoothstep(0.36, 0.0, uv.y);
  sky = mix(sky, vec3(0.18, 0.56, 0.79), lowMist * 0.22);

  // Dramatic lightning flash (clean bright white-ice storm burst)
  float flash = clamp(uFlash, 0.0, 1.5);
  if (flash > 0.001) {
    float boltVeil = 0.78 + 0.22 * valueNoise(vec2(uv.x * 9.0, uv.y * 4.5 + t * 6.0));
    vec3 flashTint = mix(vec3(0.84, 0.93, 1.00), vec3(1.00, 1.00, 1.00), clamp(flash, 0.0, 1.0));
    sky = mix(sky, flashTint, clamp(flash * 0.78 * boltVeil, 0.0, 0.96));
    sky += flashTint * pow(max(1e-4, uv.y), 0.7) * flash * 0.32;
  }

  fragColor = vec4(clamp(sky, 0.0, 1.0), 1.0);
}
`;

const WATER_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aXZ;
uniform mat4 uVP;
uniform sampler2D uHeightTex;
uniform float uSeaY;
uniform float uTime;
out vec3 vWorld;
out float vSwell;

float sampleIslandHeight(vec2 xz) {
  vec2 g = xz / ${WORLD_SCALE.toFixed(2)} + 32.0;
  float margin = min(min(g.x, 64.0 - g.x), min(g.y, 64.0 - g.y));
  float mask = smoothstep(0.0, 3.5, margin);
  vec2 uv = clamp(g, vec2(0.5), vec2(63.5)) / 64.0;
  float h = texture(uHeightTex, uv).r;
  return mix(0.04, h, mask);
}

void main() {
  float h = sampleIslandHeight(aXZ);
  float depth = max(0.0, 0.28 - h);
  // Keep shoreline mathematically flat at Y=3.5 so foam hugs beaches cleanly without clipping
  float openMask = smoothstep(0.035, 0.17, depth);
  float farMask = smoothstep(240.0, 110.0, length(aXZ));

  float t = uTime;
  float s1 = sin(aXZ.x * 0.19 + aXZ.y * 0.07 + t * 1.15);
  float s2 = cos(aXZ.y * 0.23 - aXZ.x * 0.11 + t * 0.92);
  float s3 = sin((aXZ.x - aXZ.y) * 0.12 - t * 0.74);
  float swell = (s1 * 0.50 + s2 * 0.34 + s3 * 0.16) * 0.16 * openMask * farMask;

  vec3 wp = vec3(aXZ.x, uSeaY + swell, aXZ.y);
  vWorld = wp;
  vSwell = swell;
  gl_Position = uVP * vec4(wp, 1.0);
}
`;

const WATER_FRAG_SRC = `#version 300 es
precision highp float;
in vec3 vWorld;
in float vSwell;
uniform sampler2D uHeightTex;
uniform float uTime;
uniform vec3 uEye;
uniform float uFlash;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// Smooth value noise for organic foam breakup & wave ribbons
float vNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Cellular Voronoi ridge (Wind Waker stylized sea foam web & caustics)
float voronoiEdge(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float md1 = 8.0;
  float md2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      float h = hash21(n + g);
      vec2 o = 0.5 + 0.42 * sin(vec2(h * 6.2831, h * 13.713) + uTime * 0.95);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md1) {
        md2 = md1;
        md1 = d;
      } else if (d < md2) {
        md2 = d;
      }
    }
  }
  return sqrt(md2) - sqrt(md1);
}

float rawH(vec2 g) {
  vec2 uv = clamp(g, vec2(0.5), vec2(63.5)) / 64.0;
  return texture(uHeightTex, uv).r;
}

// Smooth island bathymetry sampler that fades seamlessly into deep sea outside [0..64]
float sampleDepthAndHeight(vec2 xz, out float outHeight, out float outMask) {
  vec2 g = xz / ${WORLD_SCALE.toFixed(2)} + 32.0;
  float edgeDist = min(min(g.x, 64.0 - g.x), min(g.y, 64.0 - g.y));
  float mask = smoothstep(-0.5, 3.2, edgeDist);
  outMask = mask;
  if (mask <= 0.001) {
    outHeight = 0.04;
    return 0.24;
  }
  // 5-tap softened filter eliminates blocky texel facets on the 64x64 heightfield
  float hC = rawH(g);
  float hL = rawH(g + vec2(-0.65, 0.0));
  float hR = rawH(g + vec2( 0.65, 0.0));
  float hD = rawH(g + vec2( 0.0, -0.65));
  float hU = rawH(g + vec2( 0.0,  0.65));
  float hSmooth = hC * 0.40 + (hL + hR + hD + hU) * 0.15;
  outHeight = mix(0.04, hSmooth, mask);
  return max(0.0, 0.28 - outHeight);
}

// Evaluates matching sunlit coastal sky reflection color along reflected ray direction
vec3 sampleSkyReflection(vec3 dir, vec3 sunDir) {
  float y = clamp(dir.y, 0.0, 1.0);
  vec3 horizAqua = vec3(0.58, 0.88, 0.96);
  vec3 midAzure = vec3(0.24, 0.66, 0.94);
  vec3 zenithBlue = vec3(0.10, 0.44, 0.86);
  vec3 col = mix(horizAqua, midAzure, smoothstep(0.0, 0.42, y));
  col = mix(col, zenithBlue, smoothstep(0.38, 0.95, y));

  float sunDot = max(dot(dir, sunDir), 1e-4);
  col += vec3(1.00, 0.89, 0.60) * pow(sunDot, 5.0) * 0.34;
  col += vec3(1.00, 0.97, 0.85) * pow(sunDot, 48.0) * 0.62;
  return col;
}

void main() {
  vec2 xz = vWorld.xz;
  float t = uTime;
  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.42));
  vec3 toEye = uEye - vWorld;
  float camDist = length(toEye);
  vec3 V = toEye / max(camDist, 1e-4);

  // Distance attenuation for micro-detail to prevent horizon shimmer/aliasing
  float detailFade = 1.0 - smoothstep(55.0, 185.0, camDist);

  float hCenter;
  float islandMask;
  float depth = sampleDepthAndHeight(xz, hCenter, islandMask);

  // Approximate shoreline slope magnitude so cliffs get tighter, frothier crashing surf
  float slopeGrad = 0.0;
  if (islandMask > 0.02 && depth < 0.09) {
    vec2 g = xz / ${WORLD_SCALE.toFixed(2)} + 32.0;
    float gx = rawH(g + vec2(0.85, 0.0)) - rawH(g - vec2(0.85, 0.0));
    float gy = rawH(g + vec2(0.0, 0.85)) - rawH(g - vec2(0.0, 0.85));
    slopeGrad = length(vec2(gx, gy));
  }
  float cliffFactor = smoothstep(0.035, 0.14, slopeGrad);

  // Rich Wind Waker / Bad North coastal bathymetry ramp
  vec3 mintShallow  = vec3(0.20, 0.88, 0.81); // luminous sunlit sandbar glow
  vec3 turquoise    = vec3(0.08, 0.70, 0.79); // bright lagoon shoals
  vec3 midCerulean  = vec3(0.06, 0.49, 0.74); // vibrant coastal sea
  vec3 deepCerulean = vec3(0.04, 0.30, 0.56); // deep rich sunlit ocean

  vec3 waterCol = mix(mintShallow, turquoise, smoothstep(0.0, 0.035, depth));
  waterCol = mix(waterCol, midCerulean, smoothstep(0.032, 0.105, depth));
  waterCol = mix(waterCol, deepCerulean, smoothstep(0.095, 0.22, depth));

  // Stylized animated wave bands (layered sweeping Wind Waker swells)
  vec2 warp = vec2(
    sin(xz.y * 0.12 + t * 0.55),
    cos(xz.x * 0.11 - t * 0.48)
  ) * 1.4;
  vec2 wp = xz + warp;

  float band1 = sin(wp.x * 0.26 + wp.y * 0.14 - t * 1.05) * 0.5 + 0.5;
  float band2 = cos(wp.y * 0.31 - wp.x * 0.19 + t * 0.88) * 0.5 + 0.5;
  float band3 = sin((wp.x - wp.y) * 0.42 + t * 1.32) * 0.5 + 0.5;
  float swellWave = band1 * 0.46 + band2 * 0.36 + band3 * 0.18;

  // Stepped cel-like bright wave bands for unmistakable handcrafted charm
  float celBand = smoothstep(0.56, 0.76, swellWave);
  waterCol = mix(waterCol, waterCol + vec3(0.05, 0.14, 0.18), celBand * 0.62);
  waterCol -= vec3(0.02, 0.05, 0.07) * smoothstep(0.40, 0.12, swellWave);

  // Stylized painted sea-foam ribbons & shallow sandbar caustics (organic, never geometric)
  float openWater = smoothstep(0.025, 0.11, depth);
  if (detailFade > 0.02) {
    // Organic curved wave-crest highlights across open ocean (replaces polygonal web)
    vec2 wFlow = wp * 0.18 + vec2(t * 0.14, -t * 0.09);
    float nA = vNoise(wFlow);
    float nB = vNoise(wp * 0.34 + vec2(-t * 0.11, t * 0.16) + nA * 1.4);
    float crestRibbon = smoothstep(0.68, 0.86, swellWave * 0.62 + nB * 0.45) * detailFade;
    vec3 crestColor = mix(vec3(0.22, 0.72, 0.90), vec3(0.76, 0.94, 0.99), smoothstep(0.65, 0.92, swellWave));
    waterCol = mix(waterCol, crestColor, crestRibbon * (0.12 + 0.14 * openWater));

    // Sunlit shimmering shallow-water caustics ONLY over turquoise coastal sandbars
    float shallowMask = smoothstep(0.002, 0.022, depth) * smoothstep(0.095, 0.024, depth);
    if (shallowMask > 0.01) {
      vec2 cellUvA = (xz + warp * 0.45) * 0.24 + vec2(t * 0.08, -t * 0.05);
      vec2 cellUvB = (xz - warp * 0.35) * 0.36 + vec2(-t * 0.06, t * 0.07);
      float edgeA = voronoiEdge(cellUvA);
      float edgeB = voronoiEdge(cellUvB);
      float caustic = (1.0 - smoothstep(0.04, 0.22, edgeB)) * 0.65 + (1.0 - smoothstep(0.05, 0.24, edgeA)) * 0.35;
      waterCol += vec3(0.24, 0.52, 0.46) * caustic * shallowMask * 0.42 * detailFade;
    }
  }

  // Analytic wave normal for Fresnel sky reflections & sparkling sun glints
  float nx = (
    cos(wp.x * 0.26 + wp.y * 0.14 - t * 1.05) * 0.16 +
    sin(wp.y * 0.31 - wp.x * 0.19 + t * 0.88) * 0.12 +
    (vNoise(xz * 0.65 + vec2(t * 0.45, -t * 0.35)) - 0.5) * 0.14
  ) * (0.35 + 0.65 * detailFade);
  float nz = (
    cos(wp.x * 0.26 + wp.y * 0.14 - t * 1.05) * 0.09 -
    sin(wp.y * 0.31 - wp.x * 0.19 + t * 0.88) * 0.18 +
    (vNoise(xz * 0.72 + vec2(-t * 0.38, t * 0.49)) - 0.5) * 0.14
  ) * (0.35 + 0.65 * detailFade);
  vec3 N = normalize(vec3(-nx, 1.0, -nz));

  // Fresnel sky reflection (reflects the same warm-azure sky & golden sun halo!)
  vec3 R = reflect(-V, N);
  vec3 reflCol = sampleSkyReflection(R, sunDir);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.08 + 0.68 * pow(max(1.0 - ndotv, 1e-4), 3.6);
  waterCol = mix(waterCol, reflCol, fresnel * (0.42 + 0.28 * openWater));

  // Warm golden specular sheen + crisp dancing sun-glint sparkles
  vec3 H = normalize(sunDir + V);
  float ndoth = max(dot(N, H), 1e-4);
  float broadSpec = pow(ndoth, 28.0) * 0.28;
  float crispSpec = pow(ndoth, 180.0) * 0.85;
  float glintNoise = vNoise(xz * 1.9 + vec2(t * 1.35, -t * 1.05)) *
                     vNoise(xz * 2.6 + vec2(-t * 1.10, t * 1.45));
  float sparkle = smoothstep(0.36, 0.64, glintNoise) * pow(ndoth, 22.0) * 0.95 * detailFade;

  waterCol += vec3(1.00, 0.91, 0.66) * broadSpec;
  waterCol += vec3(1.00, 0.98, 0.88) * (crispSpec + sparkle);

  // Subtle subsurface sunlit aqua-teal glow on tall wave crests
  waterCol += vec3(0.10, 0.34, 0.34) * smoothstep(0.02, 0.12, vSwell) * max(dot(V, -sunDir), 0.0) * 0.5;

  // ── Crisp Multi-Ring Animated White Surf Foam Hugging Beaches & Cliffs ──
  float totalFoam = 0.0;
  if (islandMask > 0.01 && depth < 0.085) {
    float nFoamA = vNoise(xz * 0.95 + vec2(t * 0.38, -t * 0.26));
    float nFoamB = vNoise(xz * 2.05 + vec2(-t * 0.52, t * 0.44));
    float foamJitter = (nFoamA * 0.65 + nFoamB * 0.35 - 0.5) * 0.012;

    float d = max(0.0, depth + foamJitter * (0.65 + 0.55 * cliffFactor));

    // Ring 0: razor-crisp white contact foam hugging the exact waterline
    float contact = 1.0 - smoothstep(0.004, 0.016 + cliffFactor * 0.010, d);

    // Multi-ring animated surf bands marching inward toward every shore!
    float ringFreq = mix(52.0, 74.0, cliffFactor);
    float ringSpan = mix(0.072, 0.056, cliffFactor);
    float phase = d * ringFreq + t * 0.62 - nFoamA * 0.45;
    float p1 = fract(phase);
    float p2 = fract(phase + 0.5);

    // Each ring is a sharp stylized crest band that thickens as it nears the sand
    float bandA = smoothstep(0.60, 0.72, p1) * (1.0 - smoothstep(0.84, 0.95, p1));
    float bandB = smoothstep(0.66, 0.77, p2) * (1.0 - smoothstep(0.86, 0.96, p2));
    float ringFalloff = smoothstep(ringSpan, 0.004, d);
    float ringBreakup = smoothstep(0.24, 0.74, nFoamA + 0.22 * cliffFactor);
    float multiRings = max(bandA, bandB * 0.78) * ringFalloff * (0.55 + 0.45 * ringBreakup);

    // Soft bright turbulent surf bed right beneath the innermost waves
    float innerWash = smoothstep(0.032 + cliffFactor * 0.016, 0.003, d) *
                      (0.32 + 0.28 * sin(t * 2.4 + nFoamA * 6.0));

    // Energetic cliff splash burst where terrain plunges steeply into the sea
    float cliffSpray = cliffFactor * smoothstep(0.044, 0.0, d) *
                       smoothstep(0.30, 0.68, nFoamB + 0.25 * sin(t * 3.8 + xz.x * 0.9 + xz.y * 0.7));

    totalFoam = clamp(max(max(contact, multiRings * 0.94), max(innerWash * 0.65, cliffSpray * 0.95)), 0.0, 1.0);
    // Crisp cel-shaded sunlit white foam with faint aqua shadow tint
    vec3 foamCol = mix(vec3(0.82, 0.96, 0.99), vec3(0.99, 1.00, 1.00), smoothstep(0.25, 0.75, totalFoam));
    waterCol = mix(waterCol, foamCol, totalFoam * 0.96);
  }

  // Lightning reflection wash matching sky flash
  float flash = clamp(uFlash, 0.0, 1.5);
  if (flash > 0.001) {
    waterCol = mix(waterCol, vec3(0.88, 0.95, 1.00), clamp(flash * 0.52, 0.0, 0.78));
  }

  // Seamless aerial horizon fog blending ocean into sunlit sky gradient
  vec3 horizonDir = normalize(vec3(vWorld.x - uEye.x, 0.0, vWorld.z - uEye.z) + vec3(1e-5, 0.0, 0.0));
  float sunHorizGlow = pow(max(dot(horizonDir, normalize(vec3(sunDir.x, 0.0, sunDir.z))), 1e-4), 3.0);
  vec3 fogCol = mix(vec3(0.42, 0.78, 0.91), vec3(0.86, 0.93, 0.87), sunHorizGlow * 0.42);
  fogCol = mix(fogCol, vec3(0.88, 0.94, 1.00), clamp(flash * 0.75, 0.0, 0.92));

  float fogFactor = smoothstep(120.0, 320.0, camDist);
  waterCol = mix(waterCol, fogCol, fogFactor * 0.96);

  // Subtle translucency right over ultra-shallow beach sand, crisp opacity elsewhere
  float baseAlpha = mix(0.70, 0.95, smoothstep(0.0, 0.032, depth));
  baseAlpha = mix(baseAlpha, 0.99, smoothstep(0.06, 0.18, depth));
  float alpha = clamp(max(baseAlpha, max(totalFoam * 0.98, fogFactor)), 0.0, 1.0);

  fragColor = vec4(clamp(waterCol, 0.0, 1.0), alpha);
}
`;

function compileShader(gl, type, src, label) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`Failed to create ${label} shader`);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`[water-sky-3d] ${label} compile failed:\n${log}`);
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc, `${label}:vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label}:frag`);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`[water-sky-3d] Failed to create ${label} program`);
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`[water-sky-3d] ${label} link failed:\n${log}`);
  }
  return prog;
}

/**
 * Builds an expansive ocean plane with non-linear spacing:
 * dense triangles around the island shoreline [-44, 44], sweeping smoothly to [-260, 260].
 * Winding order is CCW facing +Y (right-handed WebGL2).
 */
function buildOceanPlane(subdiv, halfExtent) {
  const side = subdiv + 1;
  const verts = new Float32Array(side * side * 2);
  const indices = new Uint16Array(subdiv * subdiv * 6);

  const warpAxis = (u) => {
    // u in [-1, 1] -> denser near 0 (island core), stretched smoothly near horizon
    const s = u < 0 ? -1 : 1;
    const a = Math.abs(u);
    return s * (0.36 * a + 0.64 * Math.pow(a, 2.35)) * halfExtent;
  };

  let vo = 0;
  for (let iz = 0; iz <= subdiv; iz++) {
    const vz = warpAxis((iz / subdiv) * 2 - 1);
    for (let ix = 0; ix <= subdiv; ix++) {
      verts[vo++] = warpAxis((ix / subdiv) * 2 - 1);
      verts[vo++] = vz;
    }
  }

  let io = 0;
  for (let iz = 0; iz < subdiv; iz++) {
    for (let ix = 0; ix < subdiv; ix++) {
      const i00 = iz * side + ix;
      const i10 = i00 + 1;
      const i01 = i00 + side;
      const i11 = i01 + 1;
      // CCW facing +Y: (p00 -> p01 -> p11) and (p00 -> p11 -> p10)
      indices[io++] = i00;
      indices[io++] = i01;
      indices[io++] = i11;
      indices[io++] = i00;
      indices[io++] = i11;
      indices[io++] = i10;
    }
  }

  return { verts, indices, indexCount: indices.length };
}

function createFallbackHeightTex(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // 1x1 deep ocean pixel (height = 0.0)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  return tex;
}

/**
 * Creates a stylized Wind Waker / Bad North coastal sky + reflective ocean renderer.
 * @param {WebGL2RenderingContext} gl
 * @returns {{
 *   renderSky: (timeSec?: number, lightningFlash?: number) => void,
 *   renderWater: (vp: Float32Array|number[], eye: Float32Array|number[], heightTex: WebGLTexture|null, timeSec?: number) => void
 * }}
 */
export function createWaterSky3D(gl) {
  if (!gl) {
    throw new Error('[water-sky-3d] Valid WebGL2RenderingContext is required.');
  }

  const skyProg = createProgram(gl, SKY_VERT_SRC, SKY_FRAG_SRC, 'sky');
  const waterProg = createProgram(gl, WATER_VERT_SRC, WATER_FRAG_SRC, 'water');

  // Empty VAO for attribute-less fullscreen triangle
  const skyVao = gl.createVertexArray();

  // Subdivided ocean plane VAO
  const oceanMesh = buildOceanPlane(OCEAN_SUBDIV, OCEAN_HALF_EXTENT);
  const waterVao = gl.createVertexArray();
  gl.bindVertexArray(waterVao);

  const waterVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterVbo);
  gl.bufferData(gl.ARRAY_BUFFER, oceanMesh.verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const waterIbo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, waterIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, oceanMesh.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  const fallbackHeightTex = createFallbackHeightTex(gl);

  const uSky = {
    time: gl.getUniformLocation(skyProg, 'uTime'),
    aspect: gl.getUniformLocation(skyProg, 'uAspect'),
    flash: gl.getUniformLocation(skyProg, 'uFlash'),
  };

  const uWater = {
    vp: gl.getUniformLocation(waterProg, 'uVP'),
    heightTex: gl.getUniformLocation(waterProg, 'uHeightTex'),
    seaY: gl.getUniformLocation(waterProg, 'uSeaY'),
    time: gl.getUniformLocation(waterProg, 'uTime'),
    eye: gl.getUniformLocation(waterProg, 'uEye'),
    flash: gl.getUniformLocation(waterProg, 'uFlash'),
  };

  let lastFlash = 0.0;

  return {
    /**
     * Renders the sunlit coastal horizon sky, soft golden sun halo,
     * drifting painted wisps, and lightning flash burst.
     */
    renderSky(timeSec = 0, lightningFlash = 0) {
      const t = Number.isFinite(timeSec) ? timeSec : 0;
      const flash = Number.isFinite(lightningFlash) ? Math.max(0, Math.min(1.5, lightningFlash)) : 0;
      lastFlash = flash;

      const cw = gl.drawingBufferWidth || gl.canvas?.width || 1;
      const ch = gl.drawingBufferHeight || gl.canvas?.height || 1;
      const aspect = Math.max(0.35, cw / Math.max(1, ch));

      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);

      gl.useProgram(skyProg);
      gl.uniform1f(uSky.time, t);
      gl.uniform1f(uSky.aspect, aspect);
      gl.uniform1f(uSky.flash, flash);

      gl.bindVertexArray(skyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);

      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    },

    /**
     * Renders the expansive animated reflective ocean plane at Y = 3.5 with
     * turquoise shoals, deep cerulean sea, stylized wave bands, sun glints,
     * and multi-ring white surf foam hugging every beach and cliff.
     */
    renderWater(vp, eye, heightTex, timeSec = 0) {
      if (!vp || vp.length < 16 || !eye || eye.length < 3) return;
      const t = Number.isFinite(timeSec) ? timeSec : 0;
      const ex = Number.isFinite(eye[0]) ? eye[0] : 0;
      const ey = Number.isFinite(eye[1]) ? eye[1] : 25;
      const ez = Number.isFinite(eye[2]) ? eye[2] : 40;

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, heightTex || fallbackHeightTex);

      gl.useProgram(waterProg);
      gl.uniformMatrix4fv(uWater.vp, false, vp);
      gl.uniform1i(uWater.heightTex, 0);
      gl.uniform1f(uWater.seaY, SEA_Y);
      gl.uniform1f(uWater.time, t);
      gl.uniform3f(uWater.eye, ex, ey, ez);
      gl.uniform1f(uWater.flash, lastFlash);

      gl.bindVertexArray(waterVao);
      gl.drawElements(gl.TRIANGLES, oceanMesh.indexCount, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);

      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    },
  };
}
