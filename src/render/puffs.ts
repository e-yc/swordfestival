/**
 * Dust and smoke: every puff on screen in one mesh, drawn in one go.
 *
 * A puff is not moved from here once it is let go. Where it started, how fast it was
 * thrown, and when, are written down once; the graphics card works out where it has got
 * to from the time alone (thrown, then slowed by the air, lifting a little as it thins).
 *
 * It does not fade like a light going down. It is eaten away: a lumpy cloud whose thin
 * parts go first, holes opening in it until only wisps are left, with its edge catching
 * the light. And it has no hard line where it meets the ground: the nearer the grass, the
 * less of it there is.
 */
import * as THREE from 'three';

const CAP = 420;

const VERT = /* glsl */ `
attribute vec4 aStart; // where, and when
attribute vec4 aVel; // which way and how fast, and how long it lasts
attribute vec4 aLook; // size at first, size at last, a number of its own, how solid
attribute vec3 aTint;
uniform float uTime;
varying vec2 vUv;
varying float vK;
varying float vSeed;
varying float vAlpha;
varying float vY;
varying vec3 vTint;
void main() {
  float age = uTime - aStart.w;
  float k = age / aVel.w;
  if (k < 0.0 || k >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // not yet, or over: off the screen
    return;
  }
  const float drag = 2.2;
  vec3 p = aStart.xyz + aVel.xyz * (1.0 - exp(-drag * age)) / drag;
  p.y += 22.0 * age * age;
  float size = mix(aLook.x, aLook.y, 1.0 - (1.0 - k) * (1.0 - k));
  float turn = aLook.z * 6.2832 + age * (aLook.z - 0.5) * 1.6;
  vec2 c = vec2(position.x * cos(turn) - position.y * sin(turn), position.x * sin(turn) + position.y * cos(turn));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += c * size;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy;
  vK = k;
  vSeed = aLook.z;
  vAlpha = aLook.w;
  vY = p.y + c.y * size * 0.7;
  vTint = aTint;
}`;

const FRAG = /* glsl */ `
uniform vec3 uLight;
varying vec2 vUv;
varying float vK;
varying float vSeed;
varying float vAlpha;
varying float vY;
varying vec3 vTint;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float r = length(vUv) * 2.0;
  float n = noise(vUv * 3.4 + vSeed * 17.0) * 0.65 + noise(vUv * 7.5 - vSeed * 9.0) * 0.35;
  // A round cloud with lumps: thick in the middle, ragged at the rim.
  float body = (1.0 - r) + (n - 0.5) * 0.9;
  // The line below which it has been eaten away climbs through its life.
  float gone = mix(0.04, 0.9, pow(vK, 1.35));
  float a = smoothstep(gone, gone + 0.1, body);
  if (a < 0.02) discard;
  // What is about to go is thin, and lit through: the edge is the brightest part.
  float rim = 1.0 - smoothstep(gone + 0.1, gone + 0.42, body);
  vec3 c = vTint * (0.74 + 0.34 * n);
  c = mix(c, vTint * 1.22 + 0.06, rim * 0.55) * uLight;
  a *= vAlpha * smoothstep(0.0, 16.0, vY); // nothing of it at the ground itself
  gl_FragColor = vec4(c, a);
}`;

export class Puffs {
  readonly mesh: THREE.Mesh;
  /** How bright the place is: puffs are lit by it, not by themselves. */
  readonly light = new THREE.Color(1, 1, 1);
  private readonly time = { value: 0 };
  private readonly start = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  private readonly vel = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  private readonly color = new THREE.Color();
  private next = 0;

  constructor() {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    for (const a of [this.start, this.vel, this.look, this.tint]) a.setUsage(THREE.DynamicDrawUsage);
    (this.start.array as Float32Array).fill(-1e6); // none of them has been let go yet
    (this.vel.array as Float32Array).fill(1);
    geo.setAttribute('aStart', this.start);
    geo.setAttribute('aVel', this.vel);
    geo.setAttribute('aLook', this.look);
    geo.setAttribute('aTint', this.tint);
    geo.instanceCount = CAP;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, uLight: { value: this.light } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  /** Let one go. Positions and speeds are in world units; sizes are how wide it is at first and at last. */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number, color: number, alpha: number, seed: number): void {
    const i = this.next++ % CAP;
    this.start.setXYZW(i, x, y, z, this.time.value);
    this.vel.setXYZW(i, vx, vy, vz, life);
    this.look.setXYZW(i, size0, size1, seed, alpha);
    this.color.setHex(color);
    this.tint.setXYZ(i, this.color.r, this.color.g, this.color.b);
    this.start.needsUpdate = this.vel.needsUpdate = this.look.needsUpdate = this.tint.needsUpdate = true;
  }

  /** The fight's own clock, which stops when the fight is held still. */
  set now(t: number) {
    this.time.value = t;
  }

  /** A new fight: nothing left hanging from the last. */
  clear(): void {
    (this.start.array as Float32Array).fill(-1e6);
    this.start.needsUpdate = true;
  }
}
