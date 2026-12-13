/**
 * The sky, worked out for every pixel instead of painted on as one gradient.
 *
 * What makes a sky read as a sky rather than a backdrop: it is brightest and palest at the
 * horizon, it is a different colour on the side the sun is on, and things move across it.
 * So: the hour's three colours from overhead down, a pale band where it meets the land, a
 * glow round the sun that spreads wide when the sun is low, the sun itself (far brighter
 * than anything else, so the glow pass picks it up), stars after dark, and clouds lit on
 * their sunward side.
 *
 * The same colours are worked out here in plain numbers for the haze, so that the distance
 * fades into the sky that is actually behind it.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always the farthest thing there is
}`;

const FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uHaze;
uniform vec3 uGlowColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uGlow;
uniform float uDisc;
uniform float uStars;
uniform float uCover;
uniform float uTime;
uniform vec2 uDrift;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < OCTAVES; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  float toSun = dot(d, uSunDir);
  float side = toSun * 0.5 + 0.5;

  // Overhead down to the land.
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.16, up));
  c = mix(c, uTop, smoothstep(0.1, 0.62, up));
  // The pale band at the horizon, where the most air is looked through.
  float band = pow(1.0 - up, 14.0);
  c = mix(c, uHaze, band * 0.6);
  // The sun's side of the sky takes its colour: a wide wash when it is low, tighter round it always.
  float wash = side * side * (1.0 - 0.6 * up) * uGlow;
  c = mix(c * (1.0 - 0.35 * wash), uGlowColor, wash * 0.85);
  c *= 1.0 + 1.6 * pow(max(toSun, 0.0), 6.0);
  c += uGlowColor * pow(max(toSun, 0.0), 90.0) * 0.9;

  // Stars: one in so many cells of a grid laid on the dome, steadier overhead.
  if (uStars > 0.01) {
    vec2 g = d.xz / (d.y + length(d.xz) + 0.0001) * 190.0;
    vec2 cell = floor(g);
    float st = hash(cell) * hash(cell + 0.1) * hash(cell + 0.23);
    vec2 in_ = fract(g) - 0.5;
    float tw = 0.7 + 0.3 * sin(uTime * 2.3 + hash(cell + 3.7) * 40.0);
    c += vec3(0.85, 0.92, 1.0) * max(st - 0.74, 0.0) * 26.0 * smoothstep(0.42, 0.05, length(in_)) * sqrt(up) * uStars * tw;
  }

  // The sun, or the moon after dark.
  c += uSunColor * smoothstep(0.99905, 0.9995, toSun) * uDisc;

  // Clouds: a sheet overhead, seen at a slant. Lit where the sun gets at them.
  if (d.y > 0.015 && uCover > 0.01) {
    vec2 p = d.xz / (d.y + 0.24) * 1.25 + uDrift * uTime;
    float n = fbm(p);
    float edge = 1.0 - uCover * 0.62;
    float body = smoothstep(edge - 0.02, edge + 0.07, n);
    if (body > 0.002) {
      vec2 toward = normalize(uSunDir.xz + vec2(0.0001));
      float n2 = fbm(p + toward * 0.2);
      // Bright on the sunward side and on top, where the body is thickest; grey underneath.
      float lit = clamp(0.78 + (n - n2) * 5.0, 0.2, 1.0);
      vec3 cc = mix(uCloudShade, uCloudLit, lit);
      // Thin edges let the sun through when it is behind them.
      cc += uGlowColor * pow(side, 5.0) * (1.0 - body * 0.6) * (0.35 + uGlow);
      c = mix(c, cc, body * smoothstep(0.015, 0.09, d.y) * 0.96);
    }
  }

  // A grain finer than one step of the screen's colours, so a slow gradient does not band.
  c *= 1.0 + (hash(gl_FragCoord.xy) - 0.5) * 0.014;
  gl_FragColor = vec4(c, 1.0);
}`;

export interface SkyHour {
  name: string;
  sky: [number, number, number];
  sun: { color: number; height: number };
  dark: number;
}

const tmp = new THREE.Color();
const tmpB = new THREE.Color();

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly sunDir = new THREE.Vector3(0, 1, 0);
  private glow = 0;

  constructor(octaves = 5) {
    const col = () => ({ value: new THREE.Color() });
    this.mat = new THREE.ShaderMaterial({
      defines: { OCTAVES: octaves },
      uniforms: {
        uTop: col(), uMid: col(), uHorizon: col(), uHaze: col(), uGlowColor: col(), uSunColor: col(), uCloudLit: col(), uCloudShade: col(),
        uSunDir: { value: this.sunDir }, uGlow: { value: 0 }, uDisc: { value: 0 }, uStars: { value: 0 }, uCover: { value: 0.5 },
        uTime: { value: 0 }, uDrift: { value: new THREE.Vector2(0.012, 0.004) },
      },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  /** Dress the sky for an hour; `seed` moves the clouds about so two fights at one hour differ. */
  set(hour: SkyHour, sunDir: THREE.Vector3, seed: number): void {
    const u = this.mat.uniforms;
    const low = 1 - Math.min(1, Math.max(0, hour.sun.height)); // 0 overhead, 1 on the horizon
    const night = hour.dark > 0.8;
    const grey = hour.name === 'overcast';
    this.sunDir.copy(sunDir).normalize();
    (u.uTop.value as THREE.Color).setHex(hour.sky[0]);
    (u.uMid.value as THREE.Color).setHex(hour.sky[1]);
    (u.uHorizon.value as THREE.Color).setHex(hour.sky[2]);
    // By day the horizon bleaches almost to white; when the sun is low it takes the sun's colour instead.
    const sun = tmp.setHex(hour.sun.color);
    (u.uHaze.value as THREE.Color).setHex(hour.sky[2]).lerp(tmpB.setRGB(1, 1, 1), night ? 0.08 : grey ? 0.2 : 0.55 - 0.3 * low).multiplyScalar(night ? 1 : 1.12);
    // The glow is the sun's colour pushed toward what it is at its edge: deeper, more saturated.
    const glow = u.uGlowColor.value as THREE.Color;
    glow.copy(sun);
    const hsl = { h: 0, s: 0, l: 0 };
    glow.getHSL(hsl);
    glow.setHSL(hsl.h, Math.min(1, hsl.s * 1.25 + 0.1), night ? 0.5 : 0.62).multiplyScalar(night ? 0.35 : 1.25);
    this.glow = grey ? 0.05 : night ? 0.22 : 0.12 + 0.75 * low * low;
    u.uGlow.value = this.glow;
    (u.uSunColor.value as THREE.Color).copy(sun);
    u.uDisc.value = grey ? 0 : night ? 5 : 26;
    u.uStars.value = Math.max(0, (hour.dark - 0.35) / 0.65);
    u.uCover.value = grey ? 1.15 : night ? 0.42 : hour.name === 'midday' ? 0.62 : 0.7;
    // Clouds: their lit side is the sun's colour near white, their shade the colour of the sky above them.
    (u.uCloudLit.value as THREE.Color).copy(sun).lerp(tmpB.setRGB(1, 1, 1), 0.45 - 0.3 * low).multiplyScalar(night ? 0.32 : grey ? 0.8 : 1.5);
    (u.uCloudShade.value as THREE.Color).setHex(hour.sky[0]).lerp(tmpB.setHex(hour.sky[1]), 0.55).lerp(tmpB.setRGB(1, 1, 1), night ? 0 : grey ? 0.1 : 0.5).multiplyScalar(night ? 0.55 : grey ? 0.62 : 1.0);
    const a = (seed % 6283) / 1000;
    (u.uDrift.value as THREE.Vector2).set(Math.cos(a) * 0.014, Math.sin(a) * 0.014);
    this.offset = (seed % 977) * 0.37;
  }

  private offset = 0;

  /** Each frame: keep the dome round the lens and move the clouds on. */
  update(camera: THREE.Camera, time: number): void {
    this.mesh.position.setFromMatrixPosition(camera.matrixWorld);
    this.mesh.scale.setScalar(((camera as THREE.PerspectiveCamera).far ?? 12000) * 0.009);
    this.mat.uniforms.uTime.value = time + this.offset * 100;
  }

  /** The colour of the sky where it meets the land, looking along (x, z): what the haze fades to. */
  horizon(x: number, z: number, out: THREE.Color): THREE.Color {
    const u = this.mat.uniforms;
    const len = Math.hypot(x, z) || 1;
    const toSun = (x / len) * this.sunDir.x + (z / len) * this.sunDir.z;
    const side = toSun * 0.5 + 0.5;
    out.copy(u.uHorizon.value as THREE.Color).lerp(u.uHaze.value as THREE.Color, 0.6);
    const wash = side * side * this.glow;
    out.multiplyScalar(1 - 0.35 * wash).lerp(u.uGlowColor.value as THREE.Color, wash * 0.85);
    return out.multiplyScalar(1 + 1.6 * Math.pow(Math.max(toSun, 0), 6) * 0.5);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
