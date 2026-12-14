/**
 * The drawn parts of an attack: the cut and the hit.
 *
 * The rules they are built to, taken from how fighting and block games draw theirs:
 *
 * One strong shape per blow. A cut is a crescent, a hit is a four-pointed star; sparks and
 * dust are small and stay out of their way.
 *
 * Three flat bands, not a soft glow. White-hot on the leading edge, the attacker's colour
 * through the body, the same colour gone dark on the trailing edge. The dark edge is what
 * lets it read on sand and snow, where light added to a bright ground simply vanishes.
 *
 * Stepped, like everything else here. The shapes are cut into blocks, not smooth curves.
 *
 * All at once, then gone. Full size and pure white on the first frame, colour by the
 * second, and then it breaks up into blocks from the ends inward instead of fading.
 */
import * as THREE from 'three';

/** A crescent on the unit circle, opening toward +X, with `uv` = (along, across: 0 inside to 1 outside). */
export function buildCrescent(): THREE.BufferGeometry {
  const N = 28;
  const span = 1.15;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const a = -span + u * span * 2;
    const w = 0.36 * Math.pow(Math.sin(u * Math.PI), 0.8);
    pos.push(Math.cos(a) * 1.04, Math.sin(a) * 1.04, 0, Math.cos(a) * (1.04 - w), Math.sin(a) * (1.04 - w), 0);
    uv.push(u, 1, u, 0);
    if (i < N) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const VERT = 'varying vec2 vUv; varying vec3 vPos; void main() { vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const COMMON = /* glsl */ `
uniform vec3 uColor;
uniform float uT;
uniform float uSeed;
varying vec2 vUv;
varying vec3 vPos;
float hash(vec2 p) { return fract(sin(dot(p + uSeed, vec2(127.1, 311.7))) * 43758.5453); }
// The three bands and the first-frame flash.
vec3 bands(float k) {
  // A pale or greyish colour still gets a real hue to cut with: what it has is pushed up to a
  // fair strength, or cream and silver arts would draw as plain white.
  float top = max(uColor.r, max(uColor.g, uColor.b));
  float low = min(uColor.r, min(uColor.g, uColor.b));
  float sat = (top - low) / max(top, 0.01);
  vec3 vivid = mix(vec3(top), uColor, sat < 0.18 ? 1.0 : clamp(0.62 / sat, 1.0, 3.0)); // a neutral cream stays neutral
  vivid = max(vivid, 0.0);
  vec3 hot = mix(vivid, vec3(1.0), 0.8) * 1.35;
  vec3 body = vivid * 1.15 + 0.03;
  vec3 deep = vivid * vivid * 0.42 + vivid * 0.06;
  vec3 c = k > 0.62 ? hot : k > 0.3 ? body : deep;
  // The first frame: the body is as hot as the edge. The dark edge stays, so the shape is whole from the start.
  return k > 0.3 ? mix(hot, c, smoothstep(0.0, 0.14, uT)) : c;
}
`;
const CRESCENT = /* glsl */ `
${COMMON}
void main() {
  vec2 cell = floor(vUv * vec2(26.0, 5.0));
  vec2 q = (cell + 0.5) / vec2(26.0, 5.0);
  // It goes from both ends toward the middle, a block at a time.
  float gone = smoothstep(0.3, 1.0, uT);
  float hold = (1.0 - abs(q.x - 0.5) * 2.0) * 0.8 + hash(cell) * 0.5;
  if (hold < gone * 1.3) discard;
  gl_FragColor = vec4(bands(q.y), 1.0);
}`;
const STAR = /* glsl */ `
${COMMON}
uniform float uTurn;
float arms(vec2 p) { return pow(abs(p.x), 0.56) + pow(abs(p.y), 0.56); }
void main() {
  vec2 cell = floor(vUv * 26.0);
  vec2 p = ((cell + 0.5) / 26.0 - 0.5) * 2.0;
  float c = cos(uTurn);
  float s = sin(uTurn);
  p = mat2(c, -s, s, c) * p;
  // A long four-pointed star with a shorter one set across it.
  float d = min(arms(p), arms(mat2(0.7071, -0.7071, 0.7071, 0.7071) * p * 1.75));
  // Opens in a frame, then the arms draw back in and bits of it drop out.
  float size = (0.35 + 0.65 * smoothstep(0.0, 0.14, uT)) * (1.0 - 0.8 * smoothstep(0.34, 1.0, uT));
  float k = d / max(size, 0.001);
  if (k > 1.0) discard;
  if (hash(cell) < smoothstep(0.5, 1.0, uT) * 0.7) discard;
  gl_FragColor = vec4(bands(1.0 - k * 0.92), 1.0);
}`;

// A ring thrown out along the ground: for a flat ring whose rim runs from 0.82 to 1 of its radius.
const RING = /* glsl */ `
${COMMON}
void main() {
  float r = (length(vPos.xy) - 0.82) / 0.18;
  float a = atan(vPos.y, vPos.x) / 6.2832 + 0.5;
  vec2 cell = vec2(floor(a * 44.0), floor(r * 3.0));
  // It thins as it spreads: more and more of its blocks are missing.
  if (hash(cell) < smoothstep(0.2, 1.0, uT) * 1.05 - 0.02) discard;
  gl_FragColor = vec4(bands((cell.y + 0.5) / 3.0), 1.0);
}`;
// A line through the air: for a strip whose uv runs along it in x and across it in y.
const STREAK = /* glsl */ `
${COMMON}
void main() {
  vec2 cell = vec2(floor(vUv.x * 30.0), floor(vUv.y * 5.0));
  float across = 1.0 - abs((cell.y + 0.5) / 5.0 - 0.5) * 2.0;
  // Eaten from the end it started at, so what is left points the way it went.
  float along = (cell.x + 0.5) / 30.0;
  if (along * 0.85 + hash(cell) * 0.4 < smoothstep(0.1, 1.0, uT) * 1.25) discard;
  gl_FragColor = vec4(bands(across), 1.0);
}`;

export interface DrawnFx {
  mat: THREE.ShaderMaterial;
  /** Where it is in its life, 0 to 1. */
  at(t: number): void;
}

function make(frag: string, color: THREE.ColorRepresentation, extra: Record<string, THREE.IUniform> = {}, depthTest = true): DrawnFx {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uT: { value: 0 }, uSeed: { value: Math.random() * 50 }, ...extra },
    vertexShader: VERT, fragmentShader: frag, side: THREE.DoubleSide, transparent: true, depthWrite: false, depthTest, fog: false,
  });
  return { mat, at: (t) => { mat.uniforms.uT.value = t; } };
}

/** The cut: for a mesh of `buildCrescent()`. */
export const crescentFx = (color: THREE.ColorRepresentation): DrawnFx => make(CRESCENT, color);

/** The hit: for a square facing the lens. */
export const starFx = (color: THREE.ColorRepresentation, turn: number): DrawnFx => make(STAR, color, { uTurn: { value: turn } }, false);

/** A ring on the ground: for `RingGeometry(0.82, 1, n)`. */
export const ringFx = (color: THREE.ColorRepresentation): DrawnFx => make(RING, color);

/** A line through the air: for a unit plane stretched along x. */
export const streakFx = (color: THREE.ColorRepresentation): DrawnFx => make(STREAK, color);

// A pillar: for an open cylinder of radius 1 standing on y = 0, uv.y running up it. Banded across
// its width as the lens sees it (hot down the middle, dark at the sides), ragged at the top, with
// lighter blocks running up through it.
const COLUMN_VERT = /* glsl */ `
varying vec2 vUv;
varying float vAcross;
varying float vStrip;
void main() {
  vUv = uv;
  vec3 origin = modelMatrix[3].xyz;
  vec2 toLens = normalize(cameraPosition.xz - origin.xz);
  vec2 n = normalize(position.xz);
  vAcross = sqrt(max(0.0, 1.0 - pow(dot(n, toLens), 2.0)));
  vStrip = atan(n.y, n.x);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const COLUMN = /* glsl */ `
${COMMON}
uniform float uRise;
uniform float uRows;
varying float vAcross;
varying float vStrip;
void main() {
  float strip = floor(vStrip / 6.2832 * 16.0);
  float row = floor(vUv.y * uRows);
  // A ragged top, and it comes apart block by block.
  if (vUv.y > uRise * (0.82 + 0.18 * hash(vec2(strip, 3.0)))) discard;
  if (hash(vec2(strip, row)) < smoothstep(0.4, 1.0, uT) * 1.1 - 0.02) discard;
  // A thin white-hot core, a wide body of colour, dark sides.
  float q = floor(vAcross * 6.0 + 0.5) / 6.0;
  float k = q < 0.2 ? 0.8 : q < 0.7 ? 0.5 : 0.2;
  // Lighter blocks climbing through the body.
  float run = hash(vec2(strip, floor(vUv.y * uRows - uT * uRows * 0.9)));
  if (k > 0.3 && k <= 0.62 && run > 0.8) k = 0.7;
  gl_FragColor = vec4(bands(k), 1.0);
}`;

export interface ColumnFx extends DrawnFx {
  /** How much of its height is up, 0 to 1. */
  rise(h: number): void;
}

/** A pillar of light, fire or water: for `CylinderGeometry(1, 1, 1, n, 1, true)` moved up to stand on the ground. */
export function columnFx(color: THREE.ColorRepresentation, rows: number): ColumnFx {
  const fx = make(COLUMN, color, { uRise: { value: 1 }, uRows: { value: rows } });
  fx.mat.vertexShader = COLUMN_VERT;
  return { ...fx, rise: (h) => { fx.mat.uniforms.uRise.value = h; } };
}

/** One of the three flat bands as a plain colour, for effects built from boxes. */
export function bandColor(color: THREE.ColorRepresentation, band: 'hot' | 'body' | 'deep'): THREE.Color {
  const c = new THREE.Color(color);
  // The same push toward a real hue the shaders give a pale colour.
  const top = Math.max(c.r, c.g, c.b);
  const sat = (top - Math.min(c.r, c.g, c.b)) / Math.max(top, 0.01);
  const gain = sat < 0.18 ? 1 : Math.min(3, Math.max(1, 0.62 / sat));
  c.setRGB(Math.max(0, top + (c.r - top) * gain), Math.max(0, top + (c.g - top) * gain), Math.max(0, top + (c.b - top) * gain));
  if (band === 'hot') return c.lerp(new THREE.Color(1, 1, 1), 0.8).multiplyScalar(1.35);
  if (band === 'body') return c.multiplyScalar(1.15).addScalar(0.03);
  return new THREE.Color(c.r * c.r * 0.42 + c.r * 0.06, c.g * c.g * 0.42 + c.g * 0.06, c.b * c.b * 0.42 + c.b * 0.06);
}

/** The clock the ground marks flicker to. The renderer keeps it. */
export const TILE_TIME = { value: 0 };

/**
 * A mark on the ground: a telegraph, a burning patch. Not an even wash: it is made of the same
 * squares the ground is, some of them out at any moment, and for fire some of them white-hot.
 * `flick` is how much of it flickers, `heat` how many squares burn bright.
 */
export function tileMaterial(color: THREE.ColorRepresentation, opacity: number, flick: number, heat = 0): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: false });
  const u = { tTime: TILE_TIME, tK: { value: new THREE.Vector2(flick, heat) } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 tW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  tW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 tW;\nuniform float tTime;\nuniform vec2 tK;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  {
    vec2 sq = floor(tW.xz / 25.0);
    float h = fract(sin(dot(sq, vec2(127.1, 311.7))) * 43758.5453);
    float beat = floor(tTime * 6.0 + h * 5.0);
    float h2 = fract(sin(dot(sq + beat * 0.37, vec2(269.5, 183.3))) * 43758.5453);
    diffuseColor.a *= 1.0 - tK.x * step(0.5, h2) * 0.8;
    diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + tK.x * 0.5));
    float burn = step(1.0 - 0.22 * tK.y, h2);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(1.0), 0.75) * 1.25, burn);
    diffuseColor.a = mix(diffuseColor.a, min(1.0, diffuseColor.a * 2.2), burn);
  }`);
  };
  mat.customProgramCacheKey = () => 'tile';
  return mat;
}
