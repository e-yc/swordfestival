/**
 * A bench for the heavy swing's ground warning: eight ways of saying "the blade comes across
 * from this side to that one", side by side, looping, alternating direction each loop.
 *   /swings.html          all eight
 *   /swings.html?only=5   one of them, large
 */
import * as THREE from 'three';

const NAMES = [
  'Crescent: the arc draws itself along the rim',
  'Sweep line with a fading wake',
  'Gradient: bright where it starts, dark where it ends',
  'Chevrons marching across',
  'Diagonal slash stroke across the cone',
  'Clock hand: a wedge travelling across',
  'Ghost blades lighting in turn',
  'Minimal: one curved arrow',
];

const FRAG = `
uniform float p; uniform float sw; uniform float spread; uniform int mode; uniform vec3 tint; uniform float time;
varying vec2 vPos;
const float PI = 3.14159265;
float line(float d, float w) { return 1.0 - smoothstep(w * 0.6, w, abs(d)); }
void main() {
  float r = length(vPos);
  float a = atan(vPos.y, vPos.x);            // 0 is straight ahead
  float u = (a * sw + spread) / (2.0 * spread); // 0 where the blade starts, 1 where it ends
  float inside = step(r, 1.0) * step(0.0, u) * step(u, 1.0);
  float arcLen = 2.0 * spread * r;            // distance across the cone at this radius
  float rim = line(r - 0.985, 0.02) * step(0.0, u) * step(u, 1.0);
  float edges = (line(u * arcLen, 0.018) + line((1.0 - u) * arcLen, 0.018)) * step(r, 1.0) * step(-0.05, u) * step(u, 1.05);
  float outline = max(rim, edges);
  float glow = 0.0; float core = 0.0;
  if (mode == 0) {
    float q = clamp(u / max(p, 0.001), 0.0, 1.0);
    float w = 0.13 * sin(PI * q) * step(u, p);
    float band = 1.0 - smoothstep(w * 0.7, w, abs(r - 0.84));
    glow = inside * 0.07 + band * step(0.001, w) * 0.85 + outline * 0.25; core = band * step(0.001, w) * smoothstep(0.5, 1.0, 1.0 - abs(r - 0.84) / max(w, 0.001)) * 0.8;
  } else if (mode == 1) {
    float wake = step(u, p) * exp(-(p - u) * 5.0) * 0.6;
    float ln = line((u - p) * arcLen, 0.03) * step(r, 1.0);
    glow = inside * (0.08 + wake) + outline * 0.3 + ln; core = ln;
  } else if (mode == 2) {
    float g = mix(0.7, 0.04, smoothstep(0.0, 1.0, u));
    float start = line(u * arcLen, 0.035) * step(r, 1.0);
    glow = inside * g * (0.6 + 0.4 * p) + rim * 0.5 + start; core = start * 0.9 + inside * step(0.97, p) * 0.5;
  } else if (mode == 3) {
    float rn = (r - 0.4) / 0.55;
    float band = step(0.0, rn) * step(rn, 1.0);
    float v = fract(u * 4.0 - time * 1.6 + abs(rn - 0.5) * 0.9);
    float ch = band * step(v, 0.3) * inside;
    glow = inside * 0.08 + outline * 0.3 + ch * (0.35 + 0.5 * p); core = ch * 0.35 * p;
  } else if (mode == 4) {
    float rc = mix(0.28, 0.96, u);
    float q = clamp(u / max(p, 0.001), 0.0, 1.0);
    float w = 0.085 * pow(sin(PI * q), 0.6) * step(u, p);
    float st = (1.0 - smoothstep(w * 0.6, w, abs(r - rc))) * step(0.001, w) * step(0.0, u);
    glow = inside * 0.06 + outline * 0.22 + st; core = st * smoothstep(0.4, 1.0, 1.0 - abs(r - rc) / max(w, 0.001));
  } else if (mode == 5) {
    float back = clamp((p - u) / 0.22, 0.0, 1.0);
    float wedge = step(u, p) * (1.0 - back) * inside;
    float ln = line((u - p) * arcLen, 0.028) * step(r, 1.0);
    glow = inside * 0.06 + outline * 0.3 + wedge * 0.7 + ln; core = ln;
  } else if (mode == 6) {
    float b = 0.0; float c = 0.0;
    for (int k = 0; k < 5; k++) {
      float uk = (float(k) + 0.5) / 5.0;
      float lit = step(uk, p + 0.1);
      float age = clamp((p + 0.1 - uk) * 2.2, 0.0, 1.0);
      float w = 0.05 * (1.0 - r) + 0.012;
      float blade = (1.0 - smoothstep(w * 0.6, w, abs(u - uk) * arcLen)) * step(0.16, r) * step(r, 1.0);
      b += blade * lit * (1.0 - 0.7 * age); c += blade * lit * (1.0 - age);
    }
    glow = inside * 0.06 + outline * 0.2 + b; core = c * 0.7;
  } else {
    float end = clamp(p * 1.25, 0.0, 1.0) * 0.84 + 0.08;
    float arc = line(r - 0.8, 0.035) * step(0.08, u) * step(u, end);
    vec2 tip = vec2((end - 0.5) * 2.0 * spread * 0.8, 0.0);              // unrolled: x across, y outward
    vec2 q = vec2((u - 0.5) * 2.0 * spread * 0.8, r - 0.8) - tip;
    float head = step(-0.02, q.x) * step(q.x, 0.14) * step(abs(q.y), (0.14 - q.x) * 0.9);
    glow = edges * 0.25 + arc + head; core = (arc + head) * 0.6;
  }
  vec3 c = tint * glow + vec3(1.0, 0.96, 0.85) * core;
  float al = clamp(max(glow, core), 0.0, 1.0);
  gl_FragColor = vec4(c, al);
}`;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
const only = new URLSearchParams(location.search).get('only');
const picks = only ? [Number(only) - 1] : NAMES.map((_, i) => i);
const R = 420;
const SPREAD = 0.78;
const TINTS = [0xff6a3a, 0x3ad0ff, 0xffc94a, 0x9dff6a];

const cells = picks.map((mode, n) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fb0c8);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd9b77a }));
  scene.add(ground);
  const mat = new THREE.ShaderMaterial({
    uniforms: { p: { value: 0 }, sw: { value: 1 }, spread: { value: SPREAD }, mode: { value: mode }, tint: { value: new THREE.Color(TINTS[n % TINTS.length]) }, time: { value: 0 } },
    vertexShader: 'varying vec2 vPos; void main() { vPos = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * vec3(1.0), 1.0); }',
    fragmentShader: FRAG, transparent: true, depthWrite: false,
  });
  // The quad lies on the ground with the cone opening away from the camera (+x of the quad is "ahead").
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), mat);
  quad.scale.setScalar(R);
  quad.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  quad.position.y = 2;
  scene.add(quad);
  const box = (c: number, x: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(60, 110, 60), new THREE.MeshBasicMaterial({ color: c }));
    m.position.set(x, 55, z);
    scene.add(m);
  };
  box(0x2a2636, 0, 0); // the one swinging
  box(0x7a2a2a, 60, -300); // the one about to be hit
  const cam = new THREE.PerspectiveCamera(32, 1, 10, 5000);
  cam.position.set(0, 900, 760);
  cam.lookAt(0, 0, -150);
  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.innerHTML = `<b>${mode + 1}</b> ${NAMES[mode]}`;
  document.body.append(tag);
  return { scene, cam, mat, tag };
});

const cols = only ? 1 : 4;
const rows = Math.ceil(cells.length / cols);
const WIND = 0.8; // seconds of warning, as a level 2 swing has
const HOLD = 0.45;
function frame(ms: number): void {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h, false);
  renderer.setScissorTest(true);
  const t = ms / 1000;
  const loop = Math.floor(t / (WIND + HOLD));
  const p = Math.min(1, (t % (WIND + HOLD)) / WIND);
  cells.forEach((c, n) => {
    const cw = w / cols;
    const ch = h / rows;
    const x = (n % cols) * cw;
    const y = Math.floor(n / cols) * ch;
    c.mat.uniforms.p.value = p;
    c.mat.uniforms.sw.value = loop % 2 ? -1 : 1;
    c.mat.uniforms.time.value = t;
    c.cam.aspect = cw / ch;
    c.cam.updateProjectionMatrix();
    renderer.setViewport(x, h - y - ch, cw, ch);
    renderer.setScissor(x, h - y - ch, cw, ch);
    renderer.render(c.scene, c.cam);
    c.tag.style.left = `${x + 8}px`;
    c.tag.style.top = `${y + 8}px`;
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
