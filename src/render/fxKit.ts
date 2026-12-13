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
  // A grey blade still gets a colour to cut with: what little hue it has is pushed up.
  float top = max(uColor.r, max(uColor.g, uColor.b));
  float low = min(uColor.r, min(uColor.g, uColor.b));
  vec3 vivid = mix(vec3(top), uColor, 1.0 + 1.2 * (1.0 - clamp((top - low) / max(top, 0.01) * 2.5, 0.0, 1.0)));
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
