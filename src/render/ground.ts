/**
 * What the ground is made of, drawn onto the slabs without a single picture file.
 *
 * Flat colour reads as unfinished; a photograph of grass would fight the blocky fighters.
 * So the surface is built the way a block game paints a block: a coarse grid of small
 * squares, each a touch lighter or darker than its neighbour, gathered into clumps; a few
 * squares picked out in another colour (a blade of grass, a petal, a pebble, a glint); a
 * thin dark seam with a lit lip where one slab meets the next; and slow drifts of tone
 * across the whole field so no two parts of the clearing look the same.
 *
 * Each place sets how much of each it has. Sand adds wind ripples, rock adds cracks.
 */
import * as THREE from 'three';

export interface GroundStyle {
  /** Square-to-square variation, and how much of it comes in clumps. */
  grain: number;
  clump: number;
  /** How many squares are picked out (0 to 1), in what colour, and how strongly. */
  speck: number;
  accent: number;
  accentK: number;
  /** A second, rarer pick: brighter, and it can glow. */
  spark: number;
  sparkColor: number;
  glow: number;
  /** Seam between slabs, and the slow drift of tone across the field. */
  seam: number;
  patch: number;
  /** Wind ripples (sand, snow) and cracks (rock). */
  ripple: number;
  crack: number;
}

const BASE: GroundStyle = { grain: 0.1, clump: 0.12, speck: 0.05, accent: 0xffffff, accentK: 0.5, spark: 0, sparkColor: 0xffffff, glow: 0, seam: 0.1, patch: 0.14, ripple: 0, crack: 0 };

/** The surface for a place: `tuft` is its growth, `petal` what falls there, `stone` its rock. */
export function groundStyle(scene: string | undefined, tuft: number, petal: number, stone: number): GroundStyle {
  switch (scene) {
    case 'beach': return { ...BASE, grain: 0.05, clump: 0.07, speck: 0.012, accent: 0xfff6dc, accentK: 0.6, seam: 0.035, patch: 0.1, ripple: 0.085 };
    case 'canyon': return { ...BASE, grain: 0.07, clump: 0.1, speck: 0.02, accent: stone, accentK: 0.55, seam: 0.06, patch: 0.14, ripple: 0.05, crack: 0.1 };
    case 'snow': return { ...BASE, grain: 0.04, clump: 0.08, speck: 0.035, accent: 0xc4d8ee, accentK: 0.6, spark: 0.012, sparkColor: 0xffffff, glow: 0.5, seam: 0.05, patch: 0.16, ripple: 0.08 };
    case 'sakura': return { ...BASE, speck: 0.05, accent: tuft, accentK: 0.5, spark: 0.022, sparkColor: petal, glow: 0 };
    case 'autumn': return { ...BASE, speck: 0.04, accent: tuft, accentK: 0.5, spark: 0.03, sparkColor: petal, glow: 0 };
    case 'lava': return { ...BASE, grain: 0.12, clump: 0.14, speck: 0.03, accent: 0x1c181c, accentK: 0.7, spark: 0, sparkColor: 0xff5a14, glow: 1.6, seam: 0.16, patch: 0.16, crack: 0.9 };
    case 'crystal': return { ...BASE, grain: 0.09, clump: 0.12, speck: 0.02, accent: 0x6a86c8, accentK: 0.5, spark: 0.008, sparkColor: 0x8ae8ff, glow: 1.4, seam: 0.14, patch: 0.14, crack: 0.25 };
    case 'ruins': return { ...BASE, grain: 0.08, clump: 0.1, speck: 0.03, accent: tuft, accentK: 0.65, seam: 0.2, patch: 0.14, crack: 0.3 };
    default: return { ...BASE, accent: tuft, accentK: 0.5 }; // grass: forest, bamboo and the rest
  }
}

const PARS_V = /* glsl */ `
varying vec3 vGround;
varying float vGroundUp;
`;
const MAIN_V = /* glsl */ `
#ifdef USE_INSTANCING
  vGround = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vGround = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
  vGroundUp = normal.y;
`;
const PARS_F = /* glsl */ `
varying vec3 vGround;
varying float vGroundUp;
uniform vec4 gA; // grain, clump, speck, accentK
uniform vec4 gB; // spark, glow, seam, patch
uniform vec4 gC; // ripple, crack, seed, clearing radius
uniform vec3 gAccent;
uniform vec3 gSpark;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 gGlow = vec3(0.0);
`;
const MAIN_F = /* glsl */ `
if (vGroundUp > 0.5) {
  vec2 w = vGround.xz + gC.z;
  // Squares an eighth of a slab across. Far off, where one would be smaller than a pixel, they fade out instead of shimmering.
  float fine = clamp(1.6 - length(fwidth(vGround.xz)) / 5.0, 0.0, 1.0);
  vec2 sq = floor(w / 12.5);
  float one = gHash(sq);
  float clump = gNoise(sq / 5.0);
  float tone = 1.0 + ((one - 0.5) * gA.x + (clump - 0.5) * gA.y) * fine;
  // Slow drifts across the field.
  tone *= 1.0 + (gNoise(w / 430.0) - 0.5) * gB.w + (gNoise(w / 1500.0 + 9.0) - 0.5) * gB.w * 0.8;
  // Ripples: bands the wind leaves, bent by a slow noise, stepped to the squares.
  if (gC.x > 0.0) {
    vec2 c = (sq + 0.5) * 12.5;
    float band = sin((c.x * 0.55 + c.y * 0.83) / 15.0 + gNoise(c / 170.0) * 7.0);
    tone *= 1.0 + band * gC.x * fine;
  }
  // The seam between slabs: a dark line, and a lit lip on the two edges the light catches.
  vec2 t = fract(vGround.xz / 100.0) * 100.0;
  float edge = min(min(t.x, 100.0 - t.x), min(t.y, 100.0 - t.y));
  float seam = 1.0 - smoothstep(1.0, 3.2, edge);
  float lip = smoothstep(7.5, 3.2, min(t.x, t.y)) * (1.0 - seam);
  tone *= 1.0 - gB.z * seam * fine + gB.z * 0.45 * lip * fine;
  diffuseColor.rgb *= tone;
  // Squares picked out: growth, pebbles. Likelier where the clumps are.
  float pick = step(1.0 - gA.z * (0.4 + 1.2 * clump), gHash(sq + 31.7));
  diffuseColor.rgb = mix(diffuseColor.rgb, gAccent * (0.85 + 0.3 * one), pick * gA.w * fine);
  // The rarer pick: petals, fallen leaves, glints.
  float rare = step(1.0 - gB.x, gHash(sq + 77.3));
  diffuseColor.rgb = mix(diffuseColor.rgb, gSpark, rare * 0.85 * fine);
  gGlow += gSpark * rare * gB.y * fine;
  // Cracks: thin lines where two cells of a coarse, bent grid meet.
  if (gC.y > 0.0) {
    vec2 q = w / 150.0 + vec2(gNoise(w / 90.0), gNoise(w / 90.0 + 5.0)) * 0.55;
    vec2 cell = floor(q);
    vec2 inq = fract(q);
    float d1 = 9.0;
    float d2 = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 pt = o + vec2(gHash(cell + o), gHash(cell + o + 13.0)) - inq;
      float d = dot(pt, pt);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
    float line = 1.0 - smoothstep(0.0, 0.035, sqrt(d2) - sqrt(d1));
    diffuseColor.rgb *= 1.0 - min(gC.y, 0.55) * line * fine;
    gGlow += gSpark * line * max(gC.y - 0.4, 0.0) * gB.y * (0.55 + 0.45 * gNoise(w / 260.0 + 3.0));
  }
  // The clearing is a shade lighter toward its middle, where the fight is.
  float r = length(vGround.xz);
  diffuseColor.rgb *= 1.0 + 0.07 * (1.0 - smoothstep(0.0, gC.w, r));
} else {
  diffuseColor.rgb *= 0.8; // the sides of a slab: earth
}
`;

/** The material for the ground slabs. `seed` shifts the whole pattern so two fights in one place differ. */
export function groundMaterial(style: GroundStyle, seed: number, radius: number): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const u = {
    gA: { value: new THREE.Vector4(style.grain, style.clump, style.speck, style.accentK) },
    gB: { value: new THREE.Vector4(style.spark, style.glow, style.seam, style.patch) },
    gC: { value: new THREE.Vector4(style.ripple, style.crack, (seed % 4096) * 12.5, radius) },
    gAccent: { value: new THREE.Color(style.accent) },
    gSpark: { value: new THREE.Color(style.sparkColor) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS_V}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${MAIN_V}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS_F}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${MAIN_F}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += gGlow;');
  };
  mat.customProgramCacheKey = () => 'ground';
  return mat;
}
