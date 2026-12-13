/**
 * A bench for the light that comes down through the trees in the Deep Wood: twelve ways of
 * doing it, side by side, on the same small clearing.
 *   /canopy.html           all twelve
 *   /canopy.html?only=5    one of them, large
 */
import * as THREE from 'three';

interface Look {
  name: string;
  /** What the beams are: none, the plain cones in the game now, soft-edged cones, cones with streaks, flat cards, wide sheets. */
  beam: 'none' | 'hard' | 'soft' | 'streak' | 'card' | 'sheet';
  /** What falls on the ground: nothing, soft moving dapples, crisp leaf-shaped spots, a few big pools. */
  ground: 0 | 1 | 2 | 3;
  motes?: number;
  /** Rays fanning from where the sun is, laid over the whole picture. */
  screen?: boolean;
  haze?: number;
  night?: boolean;
  power?: number;
}

const LOOKS: Look[] = [
  { name: 'As it is now: plain cones', beam: 'hard', ground: 0 },
  { name: 'Soft cones: bright down the middle, nothing at the edges, faded top and bottom', beam: 'soft', ground: 0 },
  { name: 'Soft cones with dust drifting in them', beam: 'soft', ground: 3, motes: 90 },
  { name: 'No beams: soft dappled light moving on the ground', beam: 'none', ground: 1 },
  { name: 'Dapples on the ground, and thin streaked beams above the brightest of them', beam: 'streak', ground: 1, power: 0.7 },
  { name: 'Flat streaked cards that face the lens, layered', beam: 'card', ground: 3 },
  { name: 'Rays fanning from the sun over the whole picture', beam: 'none', ground: 1, screen: true },
  { name: 'Wide slanted sheets of light with streaks', beam: 'sheet', ground: 3 },
  { name: 'Crisp leaf-shaped spots of light on the ground, swaying', beam: 'none', ground: 2 },
  { name: 'Pools: big soft bright patches with a column of haze over each', beam: 'soft', ground: 3, haze: 0.5, power: 0.55 },
  { name: 'Golden haze: warm air under the canopy and floating pollen, no beams', beam: 'none', ground: 1, haze: 1, motes: 140 },
  { name: 'Night glade: cool beams, faint dapples, fireflies', beam: 'streak', ground: 1, motes: 70, night: true },
];

const GROUND = `uniform float uTime; uniform int mode; uniform float night; varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float pool(vec2 p, vec2 c, float r) { return exp(-dot(p - c, p - c) / (r * r)); }
  void main() {
    vec2 p = vW.xz;
    vec2 t = floor(p / 100.0);
    vec3 base = mix(vec3(0.31, 0.48, 0.26), vec3(0.27, 0.43, 0.23), mod(t.x + t.y, 2.0));
    base *= mix(1.0, 0.42, night);
    float lit = 0.0;
    vec2 sway = vec2(sin(uTime * 0.6), cos(uTime * 0.45)) * 14.0;
    if (mode == 1) {
      float n = noise((p + sway) * 0.012) * 0.6 + noise((p - sway * 1.6) * 0.03) * 0.4;
      lit = smoothstep(0.52, 0.72, n);
    } else if (mode == 2) {
      // Leaf-shaped spots: a jittered grid of small ellipses, each turned its own way.
      vec2 q = (p + sway * 0.7) / 46.0;
      vec2 c = floor(q);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 g = c + vec2(float(i), float(j));
        float on = step(0.62, hash(g + 7.0));
        vec2 d = q - g - vec2(hash(g), hash(g + 3.1));
        float a = hash(g + 9.0) * 6.2832;
        d = vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
        lit = max(lit, on * step(dot(d * vec2(1.0, 2.1), d * vec2(1.0, 2.1)), 0.11));
      }
      lit *= smoothstep(0.35, 0.6, noise(p * 0.004 + 3.0));
    } else if (mode == 3) {
      lit = pool(p, vec2(-420.0, -520.0), 190.0) + pool(p, vec2(160.0, -640.0), 230.0) + pool(p, vec2(560.0, -380.0), 170.0) + pool(p, vec2(-80.0, -250.0), 150.0) + pool(p, vec2(-640.0, -160.0), 160.0);
      lit *= 0.8 + 0.2 * noise(p * 0.03 + uTime * 0.2);
    }
    vec3 warm = mix(vec3(1.0, 0.93, 0.62), vec3(0.6, 0.75, 1.0), night);
    gl_FragColor = vec4(base + warm * lit * mix(0.42, 0.2, night), 1.0);
  }`;

const BEAM = `uniform float uTime; uniform int mode; uniform vec3 tint; uniform float power; uniform float own;
  varying vec2 vUv; varying vec3 vN; varying vec3 vV;
  float hash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
  void main() {
    float a = 1.0;
    if (mode == 0) a = 0.1;                                      // the plain cone
    else {
      // Bright where the surface faces the lens, gone where it turns edge-on: no outline.
      float face = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
      float ends = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
      a = face * ends * 0.42;
      if (mode == 2) a *= 0.45 + 0.9 * noise(vUv.x * 46.0 + own * 9.0 + uTime * 0.25) * noise(vUv.x * 17.0 - uTime * 0.15 + own);
    }
    a *= power * (0.85 + 0.15 * sin(uTime * 0.7 + own * 5.0));
    gl_FragColor = vec4(tint * a, a);
  }`;

const CARD = `uniform float uTime; uniform vec3 tint; uniform float power; uniform float own; varying vec2 vUv;
  float hash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
  void main() {
    // Streaks running the length of the card, leaning with it; soft at the sides and both ends.
    float x = vUv.x + (1.0 - vUv.y) * 0.0;
    float s = noise(x * 22.0 + own * 13.0 + uTime * 0.2) * 0.6 + noise(x * 61.0 - uTime * 0.3 + own) * 0.4;
    float a = smoothstep(0.35, 0.9, s) * smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x) * smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
    a *= 0.34 * power;
    gl_FragColor = vec4(tint * a, a);
  }`;

const SCREEN = `uniform float uTime; uniform vec3 tint; varying vec2 vUv;
  float hash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
  void main() {
    vec2 d = vUv - vec2(0.72, 1.12);            // the sun is up and off to one side, out of frame
    float ang = atan(d.x, -d.y);
    float r = length(d);
    float rays = noise(ang * 26.0 + uTime * 0.12) * 0.6 + noise(ang * 71.0 - uTime * 0.2) * 0.4;
    float a = smoothstep(0.45, 0.85, rays) * smoothstep(1.35, 0.25, r) * 0.42;
    gl_FragColor = vec4(tint * a, a);
  }`;

const VERT = 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
const only = new URLSearchParams(location.search).get('only');
const picks = only ? [Number(only) - 1] : LOOKS.map((_, i) => i);
const time = { value: 0 };
// Where light comes down: the same five places in every look, so they can be compared.
const SPOTS: [number, number, number][] = [[-420, -520, 190], [160, -640, 230], [560, -380, 170], [-80, -250, 150], [-640, -160, 160]];
const rand = (n: number) => ((Math.sin(n * 91.7) * 43758.5453) % 1 + 1) % 1;

const cells = picks.map((k) => {
  const look = LOOKS[k];
  const night = look.night ? 1 : 0;
  const tint = new THREE.Color(look.night ? 0x9ab8ff : 0xfff0c0);
  const scene = new THREE.Scene();
  const sky = look.night ? 0x10182e : 0x3d5a44;
  scene.background = new THREE.Color(sky);
  scene.fog = new THREE.Fog(sky, 1400, 3600);
  scene.add(new THREE.HemisphereLight(look.night ? 0x8a9ae0 : 0xffffff, 0x2a3a2a, look.night ? 0.9 : 1.7));
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({ uniforms: { uTime: time, mode: { value: look.ground }, night: { value: night } }, vertexShader: VERT, fragmentShader: GROUND }),
  );
  scene.add(ground);
  // Trees round the far side: trunks and dark round tops.
  const bark = new THREE.MeshLambertMaterial({ color: look.night ? 0x1c1a20 : 0x3c2c24 });
  const leaf = new THREE.MeshLambertMaterial({ color: look.night ? 0x16302a : 0x2f6a40, flatShading: true });
  for (let i = 0; i < 46; i++) {
    const a = Math.PI + (rand(i) - 0.5) * 3.4;
    const r = 900 + rand(i + 50) * 1500;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r - 200;
    const s = 0.9 + rand(i + 9) * 1.2;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(22 * s, 34 * s, 420 * s, 6), bark);
    trunk.position.set(x, 210 * s, z);
    const top = new THREE.Mesh(new THREE.IcosahedronGeometry(230 * s, 1), leaf);
    top.position.set(x, 520 * s, z);
    top.scale.y = 0.7;
    scene.add(trunk, top);
  }
  const fighter = new THREE.Mesh(new THREE.BoxGeometry(60, 110, 60), new THREE.MeshLambertMaterial({ color: 0xc8362a }));
  fighter.position.set(-60, 55, -40);
  scene.add(fighter);

  const mk = (frag: string, mode: number, n: number) =>
    new THREE.ShaderMaterial({
      uniforms: { uTime: time, mode: { value: mode }, tint: { value: tint }, power: { value: look.power ?? 1 }, own: { value: rand(n) } },
      vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
  const cards: THREE.Mesh[] = [];
  SPOTS.forEach(([x, z, rad], n) => {
    const h = 1150;
    const lean = 0.3;
    if (look.beam === 'hard' || look.beam === 'soft' || look.beam === 'streak') {
      const thin = look.beam === 'streak' ? 0.6 : 1;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.38 * thin, rad * 0.95 * thin, h, 28, 1, true), mk(BEAM, look.beam === 'hard' ? 0 : look.beam === 'soft' ? 1 : 2, n));
      beam.position.set(x + Math.sin(lean) * h * 0.5, h / 2 - 10, z);
      beam.rotation.z = -lean;
      scene.add(beam);
    } else if (look.beam === 'card' || look.beam === 'sheet') {
      const wide = look.beam === 'sheet' ? 3.4 : 1.7;
      for (let layer = 0; layer < (look.beam === 'sheet' ? 1 : 2); layer++) {
        const card = new THREE.Mesh(new THREE.PlaneGeometry(rad * wide, h), mk(CARD, 0, n + layer * 7));
        card.position.set(x + Math.sin(lean) * h * 0.5 + layer * 40, h / 2 - 10, z - layer * 60);
        card.userData.lean = -lean;
        cards.push(card);
        scene.add(card);
      }
    }
    if (look.haze) {
      const glow = new THREE.Mesh(new THREE.SphereGeometry(rad * 1.5, 16, 10), new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.05 * look.haze, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      glow.position.set(x, 150, z);
      glow.scale.y = 1.6;
      scene.add(glow);
    }
  });
  if (look.haze && look.haze >= 1) scene.fog = new THREE.Fog(0x8a8a52, 500, 3000);
  // Dust, pollen or fireflies: in the beams where there are beams, everywhere otherwise.
  let motes: THREE.Points | null = null;
  const seeds: number[] = [];
  if (look.motes) {
    const pos = new Float32Array(look.motes * 3);
    for (let i = 0; i < look.motes; i++) {
      const sp = SPOTS[i % SPOTS.length];
      const spread = look.beam === 'none' ? 900 : sp[2] * 0.8;
      pos.set([(look.beam === 'none' ? 0 : sp[0]) + (rand(i) - 0.5) * 2 * spread, 30 + rand(i + 3) * 520, (look.beam === 'none' ? -300 : sp[1]) + (rand(i + 5) - 0.5) * 2 * spread], i * 3);
      seeds.push(rand(i + 11) * 6.28);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    motes = new THREE.Points(geo, new THREE.PointsMaterial({ color: look.night ? 0xd8ff6a : 0xfff0b0, size: look.night ? 16 : 9, sizeAttenuation: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    motes.userData.base = pos.slice();
    scene.add(motes);
  }
  const cam = new THREE.PerspectiveCamera(46, 1, 10, 8000);
  cam.position.set(120, 150, 760);
  cam.lookAt(0, 330, -400);
  let overlay: THREE.Mesh | null = null;
  if (look.screen) {
    overlay = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { uTime: time, tint: { value: tint } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: SCREEN, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    overlay.frustumCulled = false;
    overlay.renderOrder = 10;
    scene.add(overlay);
  }
  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.innerHTML = `<b>${k + 1}</b> ${look.name}`;
  document.body.append(tag);
  return { scene, cam, tag, cards, motes, seeds };
});

const cols = only ? 1 : 4;
const rows = Math.ceil(cells.length / cols);
function frame(ms: number): void {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h, false);
  renderer.setScissorTest(true);
  time.value = ms / 1000;
  cells.forEach((c, n) => {
    const cw = w / cols;
    const ch = h / rows;
    const x = (n % cols) * cw;
    const y = Math.floor(n / cols) * ch;
    c.cam.aspect = cw / ch;
    c.cam.updateProjectionMatrix();
    for (const card of c.cards) {
      card.lookAt(c.cam.position.x, card.position.y, c.cam.position.z); // turned to the lens about its own length
      card.rotateZ(card.userData.lean as number);
    }
    if (c.motes) {
      const p = c.motes.geometry.attributes.position;
      const base = c.motes.userData.base as Float32Array;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, base[i * 3] + Math.sin(time.value * 0.5 + c.seeds[i]) * 26, base[i * 3 + 1] + Math.sin(time.value * 0.7 + c.seeds[i] * 2) * 18, base[i * 3 + 2] + Math.cos(time.value * 0.4 + c.seeds[i]) * 26);
      p.needsUpdate = true;
    }
    renderer.setViewport(x, h - y - ch, cw, ch);
    renderer.setScissor(x, h - y - ch, cw, ch);
    renderer.render(c.scene, c.cam);
    c.tag.style.left = `${x + 8}px`;
    c.tag.style.top = `${y + 8}px`;
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
