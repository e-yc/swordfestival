/**
 * What stands around the clearing. Three places, each laid out afresh from the fight's seed:
 * a cherry orchard, a beach with the sea along one side, and a thick wood.
 *
 * The trees, rocks and props are models made in Blender (public/env/*.glb): a trunk part and
 * a leaf part each, coloured by vertex. The small things lying on the ground and drifting
 * down are sprites drawn in PixelLab (public/env/sprites). Everything here is looks only.
 *
 * Trees move. All of them sway a little in the wind, all the time, and the ones near where
 * something hits the edge of the clearing shake hard and drop leaves.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Rng } from '../sim/rng';

export type SceneKind = 'sakura' | 'beach' | 'forest' | 'snow' | 'autumn' | 'bamboo' | 'canyon' | 'lava' | 'crystal' | 'ruins';

interface Model {
  wood?: THREE.BufferGeometry;
  leaf?: THREE.BufferGeometry;
}

const cache = new Map<string, Promise<Model>>();
function model(name: string): Promise<Model> {
  let hit = cache.get(name);
  if (!hit) {
    hit = new GLTFLoader().loadAsync(`/env/${name}.glb`).then((gltf) => {
      const out: Model = {};
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const part = o.name.endsWith('wood') ? 'wood' : o.name.endsWith('leaf') ? 'leaf' : null;
        if (!part) return;
        const g = (o.geometry as THREE.BufferGeometry).clone();
        g.applyMatrix4(o.matrixWorld);
        out[part] = g;
      });
      return out;
    });
    cache.set(name, hit);
  }
  return hit;
}

const sprites = new Map<string, THREE.Texture>();
function sprite(name: string): THREE.Texture {
  let t = sprites.get(name);
  if (!t) {
    t = new THREE.TextureLoader().load(`/env/sprites/${name}.png`);
    t.magFilter = THREE.NearestFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    sprites.set(name, t);
  }
  return t;
}

/**
 * Foliage is not drawn as the lumps it is modelled as. Each face of a canopy becomes a card
 * that always faces the lens, cut to the shape of a clump of leaves and lit as if it were
 * still part of the round lump it came from. Hundreds of them overlapping read as leaves;
 * the lump itself stays underneath, darkened, to fill the gaps and cast the shadow.
 */
function fluff(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = src.getAttribute('position');
  const col = src.getAttribute('color');
  const idx = src.getIndex();
  const tris = (idx ? idx.count : pos.count) / 3;
  const at = (k: number) => (idx ? idx.getX(k) : k);
  const P = new Float32Array(tris * 12);
  const N = new Float32Array(tris * 12);
  const C = new Float32Array(tris * 12);
  const K = new Float32Array(tris * 12); // corner x, corner y, half-size, a number of its own
  const I: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    const [i0, i1, i2] = [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)];
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    m.copy(a).add(b).add(c).divideScalar(3);
    n.copy(b).sub(a).cross(c.clone().sub(a));
    const area = n.length() / 2;
    n.normalize();
    // Push the lighting normal upward a little: tops catch the light, undersides fall off.
    n.y += 0.25;
    n.normalize();
    const size = Math.sqrt(area) * 1.55;
    const r = col ? (col.getX(i0) + col.getX(i1) + col.getX(i2)) / 3 : 1;
    const g = col ? (col.getY(i0) + col.getY(i1) + col.getY(i2)) / 3 : 1;
    const bl = col ? (col.getZ(i0) + col.getZ(i1) + col.getZ(i2)) / 3 : 1;
    const own = ((Math.sin(m.x * 12.9898 + m.y * 78.233 + m.z * 37.719) * 43758.5453) % 1 + 1) % 1;
    for (let q = 0; q < 4; q++) {
      const o = (t * 4 + q) * 3;
      P.set([m.x, m.y, m.z], o);
      N.set([n.x, n.y, n.z], o);
      C.set([r, g, bl], o);
      K.set([q === 0 || q === 3 ? -1 : 1, q < 2 ? -1 : 1, size], o);
      K[o + 2] = Math.floor(size) + own * 0.99; // whole part the size, fraction a number of its own
    }
    I.push(t * 4, t * 4 + 1, t * 4 + 2, t * 4, t * 4 + 2, t * 4 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.setAttribute('aCard', new THREE.BufferAttribute(K, 3));
  g.setIndex(I);
  return g;
}

/** A clump of leaves: a ragged round of overlapping leaf shapes, lighter and darker. Only its outline and its light and shade are used. */
let clumpTex: THREE.Texture | null = null;
function clump(): THREE.Texture {
  if (clumpTex) return clumpTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const rng = new Rng(77);
  for (let i = 0; i < 46; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * 44;
    const v = Math.round(150 + rng.range(0, 105) * (1 - r / 60));
    ctx.save();
    ctx.translate(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
    ctx.rotate(a + rng.range(-0.9, 0.9));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rng.range(13, 20), rng.range(6, 9), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  clumpTex = new THREE.CanvasTexture(c);
  clumpTex.colorSpace = THREE.NoColorSpace;
  return clumpTex;
}

const FLUFFY = /^(sakura|broadleaf|oldtree|bush|autumn)/;
/** Models whose second part gives its own light: a lantern's paper, a crystal. */
const GLOWS = /^(lantern|crystal)/;

/** One thing to stand somewhere. */
interface Spot {
  model: string;
  x: number;
  z: number;
  s: number;
  ry: number;
  /** Multiplies the leaf colour: a little lighter or darker than its neighbours. */
  tint: number;
  /** Whether it is a tree: something that shakes and sheds when the edge is hit near it. */
  tree: boolean;
  /** Darkens the whole thing: charred wood, rock in a dark place. */
  shade: number;
}

interface Group {
  meshes: THREE.InstancedMesh[];
  sway: THREE.InstancedBufferAttribute[];
  spots: Spot[];
}

const LEAVES = 140;

export class Scenery {
  readonly root = new THREE.Group();
  /** Whether to stand painted beams of light in a wood. Off when the renderer makes real ones. */
  cards = true;
  /** The colour of what comes off the trees here, for the game's own bursts. */
  leafColor = 0x5b9a46;
  /** Fog that suits the place, if it wants its own. */
  fog: { color: number; near: number; far: number } | null = null;

  private readonly time = { value: 0 };
  private readonly wind = { value: 1 };
  private readonly open = { value: 0 };
  /**
   * How far the lens is from what it is looking at. Anything of the scenery nearer the lens
   * than most of that is between the camera and the fight: it is dissolved away, so a tree
   * the camera happens to be standing in never covers the fighters.
   */
  set lensDistance(d: number) {
    this.open.value = d;
  }
  /** How hard the wind is blowing: 1 is a still day's sway, 3 is a gale. */
  set gust(k: number) {
    this.wind.value = k;
  }
  private groups: Group[] = [];
  private token = 0;
  private water: THREE.ShaderMaterial | null = null;
  private shafts: THREE.MeshBasicMaterial[] = [];
  // What is falling off the trees.
  private fall: THREE.Points | null = null;
  private fallPos = new Float32Array(LEAVES * 3);
  private fallVel = new Float32Array(LEAVES * 3);
  private fallAge = new Float32Array(LEAVES).fill(99);
  private fallNext = 0;
  private rng = new Rng(1);

  private material(leaf: boolean, glow = false, cards = false): THREE.Material {
    const m: THREE.Material = glow
      ? new THREE.MeshBasicMaterial({ vertexColors: true })
      : new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: !cards, side: leaf ? THREE.DoubleSide : THREE.FrontSide });
    m.onBeforeCompile = (shader) => {
      if (cards) {
        // Leaf cards: stood up to face the lens after everything else has placed them, and cut to the clump.
        shader.uniforms.uLeaf = { value: clump() };
        shader.vertexShader = `attribute vec3 aCard;\nvarying vec2 vCard;\nvarying float vOwn;\n${shader.vertexShader}`.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          {
            float own = fract(aCard.z);
            float ang = own * 6.2832 + aSway.y * sin(uTime * 40.0 + own * 30.0) * 0.5 + sin(uTime * (0.9 + own) + own * 20.0) * 0.07 * uWind;
            vec2 cnr = vec2(aCard.x * cos(ang) - aCard.y * sin(ang), aCard.x * sin(ang) + aCard.y * cos(ang));
            mvPosition.xy += cnr * floor(aCard.z) * length(instanceMatrix[0].xyz) * (0.85 + 0.3 * own);
            gl_Position = projectionMatrix * mvPosition;
            vCard = aCard.xy * 0.5 + 0.5;
            vOwn = own;
          }`,
        );
        shader.fragmentShader = `uniform sampler2D uLeaf;\nvarying vec2 vCard;\nvarying float vOwn;\n${shader.fragmentShader}`.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            vec4 leaf = texture2D(uLeaf, vCard);
            if (leaf.a < 0.5) discard;
            // The clump's own light and shade, and each card a shade of its own.
            diffuseColor.rgb *= (0.62 + 0.5 * leaf.r) * (0.9 + 0.2 * vOwn);
          }`,
        );
      }
      if (leaf && !glow) {
        // Leaves let light through: looking toward the sun through a canopy, it glows.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          #if NUM_DIR_LIGHTS > 0
          {
            float through = pow(max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0), 6.0);
            reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * RECIPROCAL_PI * through * 1.3;
          }
          #endif`,
        );
      }
      shader.uniforms.uTime = this.time;
      shader.uniforms.uWind = this.wind;
      shader.uniforms.uOpen = this.open;
      shader.vertexShader = `varying float vLens;\n${shader.vertexShader}`.replace('#include <fog_vertex>', '#include <fog_vertex>\n  vLens = -mvPosition.z;');
      shader.fragmentShader = `uniform float uOpen;\nvarying float vLens;\n${shader.fragmentShader}`.replace(
        'void main() {',
        `void main() {
          {
            // Gone inside four fifths of the way to the subject; thinning out, pixel by pixel, over the stretch before that.
            float keep = smoothstep(uOpen * 0.8, uOpen * 0.97, vLens);
            if (keep < 1.0 && fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) > keep) discard;
          }`,
      );
      shader.vertexShader = `attribute vec2 aSway;\nuniform float uTime;\nuniform float uWind;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          // Bent from the root: nothing at the ground, most at the top. aSway is (a phase of its own, how hard it is shaking).
          float hh = max(0.0, transformed.y);
          float k = hh * hh * 0.00004;
          // The wind is one thing crossing the whole place, not each tree's own: where a tree stands
          // sets when the gust reaches it, so a wave of movement runs through the wood, and comes and goes.
          float ph = dot(instanceMatrix[3].xz, vec2(0.8, 0.6)) * 0.0014;
          float lull = 0.6 + 0.4 * sin(uTime * 0.31 - ph * 0.6);
          float wind = (sin(uTime * (0.8 + 0.3 * uWind) - ph) + 0.5 * sin(uTime * 2.3 * uWind - ph * 2.3 + aSway.x) + 0.5 * (uWind - 1.0)) * uWind * lull;
          transformed.x += (wind * 1.5 + aSway.y * sin(uTime * 34.0 + aSway.x * 5.0) * 8.0) * k;
          transformed.z += (cos(uTime * 0.9 + aSway.x) * 1.1 + aSway.y * cos(uTime * 29.0 + aSway.x) * 6.5) * k;
          ${leaf && !cards ? 'transformed += normal * aSway.y * sin(uTime * 52.0 + position.x * 0.05 + position.y * 0.07) * 6.0;' : ''}
        }`,
      );
    };
    return m;
  }

  /** Lay the place out. The models arrive a moment later; the ground is there at once. */
  build(kind: SceneKind, seed: number, radius: number, dark: number, sun?: THREE.Vector3): void {
    this.clear();
    const token = ++this.token;
    this.rng = new Rng(seed ^ 0x5eed);
    const rng = new Rng(seed);
    const spots: Spot[] = [];
    const R = radius;
    let shade = 1; // what the next things placed are darkened by
    const put = (models: string[], x: number, z: number, s: number, tree: boolean, ry = rng.range(0, Math.PI * 2)) =>
      spots.push({ model: models[Math.floor(rng.next() * models.length)], x, z, s, ry, tint: rng.range(0.86, 1.1), tree, shade });
    /** Scatter in a band round the clearing, nothing closer together than gap, wherever ok says. */
    const ring = (models: string[], want: number, r0: number, r1: number, gap: number, size: (r: number) => number, tree: boolean, ok: (x: number, z: number) => boolean = () => true) => {
      const mine: { x: number; z: number }[] = [];
      for (let tries = 0; tries < want * 14 && mine.length < want; tries++) {
        const a = rng.range(0, Math.PI * 2);
        // Even over the area, not bunched at the inner edge.
        const r = Math.sqrt(rng.range(r0 * r0, r1 * r1));
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        if (!ok(x, z) || mine.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < gap * gap)) continue;
        mine.push({ x, z });
        put(models, x, z, size(r), tree);
      }
    };
    const grow = (near: number, far: number) => (r: number) => (near + (far - near) * Math.min(1, (r - R) / 2600)) * rng.range(0.88, 1.14);
    const decals: { tex: string; x: number; z: number; s: number }[] = [];
    const stand: { tex: string; x: number; z: number; s: number }[] = [];
    const lay = (tex: string, n: number, r0: number, r1: number, s0: number, s1: number, ok: (x: number, z: number) => boolean = () => true) => {
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = Math.sqrt(rng.range(r0 * r0, r1 * r1));
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        if (ok(x, z)) decals.push({ tex, x, z, s: rng.range(s0, s1) });
      }
    };

    let fallTex = 'petal';
    if (kind === 'sakura') {
      this.leafColor = 0xffb8d0;
      const SAK = ['sakura_0', 'sakura_1', 'sakura_2'];
      // A way in through three gates, and nothing planted on it.
      const gate = rng.range(0, Math.PI * 2);
      const gx = Math.cos(gate);
      const gz = Math.sin(gate);
      const offPath = (x: number, z: number) => !(x * gx + z * gz > R && Math.abs(x * gz - z * gx) < 300);
      for (const [k, r] of [R + 250, R + 640, R + 1030].entries()) put(['torii_0'], gx * r, gz * r, 1 + 0.12 * k, false, -gate + Math.PI / 2);
      ring(SAK, 16, R + 190, R + 360, 250, () => rng.range(0.55, 0.72), true, offPath);
      ring(SAK, 90, R + 440, R + 2700, 240, grow(1.0, 1.9), true, offPath);
      ring(['broadleaf_0', 'broadleaf_1', 'broadleaf_2', 'oldtree_0'], 70, R + 2300, R + 4300, 300, grow(1.4, 2.2), true);
      ring(['bush_0', 'bush_0', 'bush_1'], 60, R + 90, R + 1100, 120, () => rng.range(0.7, 1.3), false, offPath);
      ring(['rock_0', 'rock_1', 'rock_2'], 18, R + 70, R + 900, 200, () => rng.range(0.6, 1.4), false, offPath);
      for (let i = 0; i < 10; i++) {
        const a = gate + ((i + 0.5) / 10) * Math.PI * 2;
        put(['lantern_0'], Math.cos(a) * (R + 78), Math.sin(a) * (R + 78), 1.25, false, -a);
      }
      // Fallen blossom: thick under the trees, a scatter on the fighting ground.
      lay('blossom', 420, R + 40, R + 1500, 22, 40);
      lay('blossom', 110, 0, R, 16, 28);
      lay('petal', 260, 0, R + 900, 16, 30);
    } else if (kind === 'beach') {
      this.leafColor = 0x4aaa52;
      fallTex = 'leafdot';
      // The sea lies off one side: everything past a straight shoreline.
      const sea = rng.range(0, Math.PI * 2);
      const sx = Math.cos(sea);
      const sz = Math.sin(sea);
      const shore = R + 330;
      const out = (x: number, z: number) => x * sx + z * sz - shore; // how far out to sea
      const dry = (x: number, z: number) => out(x, z) < -140;
      const PALM = ['palm_0', 'palm_1', 'palm_2'];
      ring(PALM, 12, R + 200, R + 380, 260, () => rng.range(0.6, 0.78), true, dry);
      ring(PALM, 70, R + 430, R + 3200, 250, grow(0.95, 1.6), true, dry);
      ring(['bush_1'], 40, R + 100, R + 1600, 150, () => rng.range(0.7, 1.4), false, dry);
      ring(['rock_0', 'rock_1', 'rock_2'], 16, R + 70, R + 1200, 220, () => rng.range(0.7, 1.6), false, dry);
      // Rocks standing in the shallows, and three islands further out with palms of their own.
      ring(['rock_1', 'rock_2'], 12, R + 380, R + 1500, 260, () => rng.range(1.4, 3.2), false, (x, z) => out(x, z) > 60 && out(x, z) < 900);
      for (let i = 0; i < 3; i++) {
        const along = (i - 1) * 2100 + rng.range(-400, 400);
        const far = rng.range(2300, 3600);
        const ix = sx * (shore + far) - sz * along;
        const iz = sz * (shore + far) + sx * along;
        for (let k = 0; k < 5; k++) put(['rock_1', 'rock_2', 'rock_0'], ix + rng.range(-260, 260), iz + rng.range(-260, 260), rng.range(3.5, 6.5), false);
        for (let k = 0; k < 4; k++) put(PALM, ix + rng.range(-200, 200), iz + rng.range(-200, 200), rng.range(1.2, 1.8), true);
      }
      lay('shell', 90, 0, R + 1300, 22, 36, dry);
      lay('starfish', 46, R * 0.5, R + 900, 26, 42, (x, z) => out(x, z) > -520 && out(x, z) < -30);
      this.addWater(sx, sz, shore, dark);
    } else if (kind === 'forest') {
      this.leafColor = 0x3f8a3a;
      fallTex = 'leafdot';
      this.fog = { color: 0x2c4a36, near: 2400, far: 7600 };
      ring(['broadleaf_0', 'broadleaf_1', 'broadleaf_2'], 14, R + 190, R + 360, 250, () => rng.range(0.55, 0.7), true);
      ring(['oldtree_0', 'oldtree_1', 'broadleaf_1', 'oldtree_0'], 150, R + 440, R + 3400, 215, grow(1.2, 2.3), true);
      ring(['pine_0', 'pine_1'], 80, R + 1500, R + 4400, 230, grow(1.3, 2.4), true);
      ring(['fern_0'], 190, R + 50, R + 1700, 70, () => rng.range(0.9, 2.0), false);
      ring(['bush_2', 'bush_1'], 70, R + 90, R + 1500, 130, () => rng.range(0.7, 1.5), false);
      ring(['rock_0', 'rock_1', 'rock_2'], 28, R + 70, R + 1300, 190, () => rng.range(0.7, 2.0), false);
      for (let i = 0; i < 46; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(R + 50, R + 800);
        stand.push({ tex: rng.next() < 0.6 ? 'mushroom' : 'flowers', x: Math.cos(a) * r, z: Math.sin(a) * r, s: rng.range(34, 60) });
      }
      if (this.cards) this.addShafts(rng, R, dark);
    } else if (kind === 'snow') {
      // Pines with snow on every bough, drifts between them, and a few bare trees.
      this.leafColor = 0xffffff;
      fallTex = 'leafdot';
      this.fog = { color: 0xdfe8f0, near: 2600, far: 8200 };
      const PINE = ['snowpine_0', 'snowpine_1'];
      ring(PINE, 14, R + 190, R + 360, 250, () => rng.range(0.55, 0.7), true);
      ring(PINE, 160, R + 440, R + 3700, 215, grow(1.1, 2.3), true);
      ring(['drift_0', 'drift_1'], 80, R + 60, R + 1900, 150, () => rng.range(0.8, 2.4), false);
      ring(['rock_0', 'rock_1', 'rock_2'], 18, R + 80, R + 1300, 220, () => rng.range(0.7, 1.8), false);
      shade = 0.75;
      ring(['deadtree_0', 'deadtree_1'], 14, R + 300, R + 1700, 420, () => rng.range(0.9, 1.5), true);
      shade = 1;
    } else if (kind === 'autumn') {
      // The same wood in its last colours.
      this.leafColor = 0xe8862a;
      fallTex = 'leafdot';
      const AUT = ['autumn_0', 'autumn_1', 'autumn_2'];
      ring(AUT, 16, R + 190, R + 360, 250, () => rng.range(0.55, 0.72), true);
      ring(AUT, 120, R + 440, R + 3100, 235, grow(1.0, 1.9), true);
      ring(['oldtree_0', 'pine_0', 'pine_1'], 60, R + 2500, R + 4400, 290, grow(1.4, 2.3), true);
      ring(['bush_1', 'bush_2'], 50, R + 90, R + 1300, 130, () => rng.range(0.7, 1.4), false);
      ring(['rock_0', 'rock_1', 'rock_2'], 20, R + 70, R + 1100, 200, () => rng.range(0.6, 1.6), false);
      ring(['fern_0'], 60, R + 60, R + 1300, 90, () => rng.range(0.9, 1.8), false);
      for (let i = 0; i < 36; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(R + 50, R + 800);
        stand.push({ tex: 'mushroom', x: Math.cos(a) * r, z: Math.sin(a) * r, s: rng.range(34, 60) });
      }
    } else if (kind === 'bamboo') {
      // Canes close on every side, a gate, stone lanterns, and mist between the stems.
      this.leafColor = 0x7ab856;
      fallTex = 'leafdot';
      this.fog = { color: 0xb8d0b0, near: 1900, far: 6800 };
      const BAM = ['bamboo_0', 'bamboo_1', 'bamboo_2'];
      const gate = rng.range(0, Math.PI * 2);
      const offPath = (x: number, z: number) => !(x * Math.cos(gate) + z * Math.sin(gate) > R && Math.abs(x * Math.sin(gate) - z * Math.cos(gate)) < 280);
      put(['torii_0'], Math.cos(gate) * (R + 260), Math.sin(gate) * (R + 260), 1.05, false, -gate + Math.PI / 2);
      ring(BAM, 30, R + 170, R + 390, 150, () => rng.range(0.5, 0.66), true, offPath);
      ring(BAM, 260, R + 430, R + 3300, 150, grow(0.9, 1.5), true, offPath);
      ring(['fern_0'], 90, R + 60, R + 1400, 80, () => rng.range(0.9, 1.9), false, offPath);
      ring(['rock_0', 'rock_1', 'rock_2'], 16, R + 70, R + 900, 220, () => rng.range(0.6, 1.4), false, offPath);
      for (let i = 0; i < 8; i++) {
        const a = gate + ((i + 0.5) / 8) * Math.PI * 2;
        put(['lantern_0'], Math.cos(a) * (R + 78), Math.sin(a) * (R + 78), 1.25, false, -a);
      }
    } else if (kind === 'canyon') {
      // Red rock standing in tiers all round, an arch or two, cactus and dead wood.
      this.leafColor = 0xd8b472;
      fallTex = 'leafdot';
      this.fog = { color: 0xe8b890, near: 3000, far: 9500 };
      ring(['arch_0'], 3, R + 430, R + 950, 900, () => rng.range(1.3, 1.9), false);
      ring(['mesa_0', 'mesa_1', 'mesa_2'], 56, R + 900, R + 4300, 430, (r) => (1.5 + 2.8 * Math.min(1, (r - R) / 3200)) * rng.range(0.85, 1.2), false);
      ring(['mesa_0', 'mesa_2'], 10, R + 320, R + 800, 520, () => rng.range(0.5, 0.9), false);
      ring(['cactus_0', 'cactus_1'], 44, R + 150, R + 1900, 200, () => rng.range(0.8, 1.7), true);
      ring(['deadtree_0', 'deadtree_1'], 14, R + 250, R + 1700, 380, () => rng.range(0.9, 1.5), true);
      ring(['rock_0', 'rock_1', 'rock_2'], 30, R + 70, R + 1500, 180, () => rng.range(0.6, 2.0), false);
    } else if (kind === 'lava') {
      // Black columns, burnt trees, and molten rock running between everything.
      this.leafColor = 0xff7a2a;
      fallTex = 'leafdot';
      this.fog = { color: 0x2a1a1c, near: 2200, far: 7200 };
      ring(['basalt_0', 'basalt_1'], 70, R + 210, R + 3100, 250, grow(1.0, 2.8), false);
      shade = 0.3;
      ring(['deadtree_0', 'deadtree_1'], 56, R + 250, R + 2700, 225, () => rng.range(0.9, 1.8), true);
      shade = 0.38;
      ring(['rock_0', 'rock_1', 'rock_2'], 36, R + 70, R + 1700, 180, () => rng.range(0.7, 2.4), false);
      shade = 1;
      this.addLava(R + 230);
    } else if (kind === 'crystal') {
      // A cave of them: clusters from knee-high to the size of a house, all giving light, among dark spires.
      this.leafColor = 0x8ae8ff;
      fallTex = 'leafdot';
      this.fog = { color: 0x141c34, near: 2000, far: 6600 };
      const CRY = ['crystal_0', 'crystal_1', 'crystal_2'];
      ring(CRY, 22, R + 150, R + 390, 190, () => rng.range(0.45, 0.9), false);
      ring(CRY, 130, R + 430, R + 3300, 225, grow(1.0, 3.4), false);
      ring(['spire_0', 'spire_1'], 80, R + 500, R + 3900, 250, grow(1.2, 3.2), false);
      shade = 0.5;
      ring(['rock_0', 'rock_1', 'rock_2'], 24, R + 70, R + 1500, 190, () => rng.range(0.7, 2.0), false);
      shade = 1;
    } else if (kind === 'ruins') {
      // An old ring of columns round the fighting ground, some fallen, with the wood grown back over it.
      this.leafColor = 0x5baa46;
      fallTex = 'leafdot';
      const N = 20;
      const turn = rng.range(0, Math.PI * 2);
      for (let i = 0; i < N; i++) {
        const a = turn + (i / N) * Math.PI * 2;
        const gate = i % 5 === 0;
        const fallen = !gate && rng.next() < 0.3;
        const r = R + (gate ? 190 : 150);
        put([gate ? 'gate_0' : fallen ? 'column_1' : 'column_0'], Math.cos(a) * r, Math.sin(a) * r, gate ? 1.15 : 1.1, false, -a + Math.PI / 2);
        if (rng.next() < 0.5) put(['bush_1'], Math.cos(a) * (r + 40), Math.sin(a) * (r + 40), rng.range(0.5, 0.8), false); // ivy at its foot
      }
      ring(['blocks_0'], 18, R + 230, R + 1100, 240, () => rng.range(0.8, 1.6), false);
      ring(['column_1', 'column_0'], 12, R + 420, R + 1500, 380, () => rng.range(0.9, 1.4), false);
      ring(['broadleaf_0', 'broadleaf_1', 'broadleaf_2', 'oldtree_0'], 110, R + 480, R + 3300, 235, grow(1.1, 2.1), true);
      ring(['bush_1', 'bush_2'], 60, R + 250, R + 1500, 130, () => rng.range(0.7, 1.5), false);
      ring(['fern_0'], 70, R + 220, R + 1400, 90, () => rng.range(0.9, 1.8), false);
      for (let i = 0; i < 34; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(R + 230, R + 900);
        stand.push({ tex: 'flowers', x: Math.cos(a) * r, z: Math.sin(a) * r, s: rng.range(30, 52) });
      }
    }
    if (kind === 'sakura') {
      for (let i = 0; i < 30; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(R + 50, R + 700);
        stand.push({ tex: 'flowers', x: Math.cos(a) * r, z: Math.sin(a) * r, s: rng.range(30, 50) });
      }
    }

    this.addDecals(decals);
    for (const s of stand) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sprite(s.tex), alphaTest: 0.4 }));
      sp.center.set(0.5, 0.05);
      sp.position.set(s.x, 0, s.z);
      sp.scale.setScalar(s.s);
      this.root.add(sp);
    }
    this.addFall(fallTex);
    const cover = ({ forest: 60, bamboo: 44, sakura: 30, autumn: 36, ruins: 16 } as Record<string, number>)[kind] ?? 0;
    if (cover && sun) this.addCanopy(rng, R, cover, sun);

    // The models themselves, one instanced mesh for each part of each kind.
    const names = [...new Set(spots.map((s) => s.model))];
    void Promise.all(names.map((n) => model(n))).then((models) => {
      if (token !== this.token) return; // the fight moved on before they arrived
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      names.forEach((name, n) => {
        const mine = spots.filter((s) => s.model === name);
        const group: Group = { meshes: [], sway: [], spots: mine };
        const fluffy = FLUFFY.test(name);
        for (const part of ['wood', 'leaf', 'cards'] as const) {
          if (part === 'cards' && !fluffy) continue;
          const from = models[n][part === 'cards' ? 'leaf' : part];
          if (!from) continue;
          const geo = part === 'cards' ? fluff(from) : from.clone();
          const sway = new THREE.InstancedBufferAttribute(new Float32Array(mine.length * 2), 2);
          sway.setUsage(THREE.DynamicDrawUsage);
          geo.setAttribute('aSway', sway);
          const mesh = new THREE.InstancedMesh(geo, this.material(part !== 'wood', GLOWS.test(name) && part === 'leaf', part === 'cards'), mine.length);
          mesh.castShadow = part !== 'cards'; // the lump underneath casts for them
          mesh.receiveShadow = part === 'wood';
          mesh.frustumCulled = false;
          mine.forEach((s, i) => {
            dummy.position.set(s.x, 0, s.z);
            dummy.rotation.set(0, s.ry, 0);
            dummy.scale.setScalar(s.s);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            // Under the cards the lump is only there to fill gaps: darker, so it reads as depth between the leaves.
            mesh.setColorAt(i, color.setScalar((part === 'cards' ? s.tint : part === 'leaf' ? s.tint * (fluffy ? 0.6 : 1) : 0.92 + (s.tint - 0.98) * 0.5) * (GLOWS.test(name) && part === 'leaf' ? 1 : s.shade)));
            sway.setXY(i, (s.x * 0.013 + s.z * 0.017) % 6.28, 0);
          });
          group.meshes.push(mesh);
          group.sway.push(sway);
          this.root.add(mesh);
        }
        this.groups.push(group);
      });
    });
  }

  /** Small flat things lying on the ground. */
  private addDecals(list: { tex: string; x: number; z: number; s: number }[]): void {
    const dummy = new THREE.Object3D();
    for (const tex of new Set(list.map((d) => d.tex))) {
      const mine = list.filter((d) => d.tex === tex);
      const mat = new THREE.MeshLambertMaterial({ map: sprite(tex), alphaTest: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, mine.length);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mine.forEach((d, i) => {
        dummy.position.set(d.x, 1.5, d.z);
        dummy.rotation.set(0, (d.x * 12.9898 + d.z * 78.233) % 6.28, 0);
        dummy.scale.set(d.s, 1, d.s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(mesh);
    }
  }

  /** The sea: shallow and clear at the sand, deep further out, with foam coming in along the shore. */
  private addWater(sx: number, sz: number, shore: number, dark: number): void {
    this.water = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: this.time, dir: { value: new THREE.Vector2(sx, sz) }, shore: { value: shore }, night: { value: dark } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float uTime; uniform vec2 dir; uniform float shore; uniform float night; varying vec3 vW;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 p = vW.xz;
          float along = dot(p, vec2(-dir.y, dir.x));
          // The water's edge breathes in and out, unevenly along its length.
          float lap = sin(uTime * 0.7 + along * 0.003) * 45.0 + sin(uTime * 1.3 + along * 0.008) * 18.0;
          float d = dot(p, dir) - shore + lap;
          if (d < 0.0) discard;
          float deep = smoothstep(0.0, 1900.0, d);
          vec3 c = mix(vec3(0.42, 0.90, 0.86), vec3(0.07, 0.42, 0.66), deep);
          c = mix(c, vec3(0.03, 0.22, 0.46), smoothstep(1800.0, 6000.0, d));
          // Light on the surface: a slow net of bright lines, sharper in the shallows.
          float n = noise(p * 0.006 + vec2(uTime * 0.05, uTime * 0.03)) + 0.5 * noise(p * 0.014 - vec2(uTime * 0.07, 0.0));
          float net = 1.0 - smoothstep(0.0, 0.03, abs(fract(n * 2.2) - 0.5) - 0.44); // (edges in order: reversed ones are undefined, and one bad pixel blooms across the whole frame)
          c += vec3(0.5, 0.6, 0.55) * net * (1.0 - deep) * 0.55;
          // Foam: a white line at the very edge, and two or three more rolling in behind it.
          float edge = 1.0 - smoothstep(0.0, 26.0, d);
          float roll = fract(d / 210.0 + uTime * 0.16 + noise(vec2(along * 0.004, 0.0)) * 0.6);
          float band = smoothstep(0.86, 0.97, roll) * (1.0 - smoothstep(60.0, 720.0, d)) * step(0.35, noise(vec2(along * 0.012, d * 0.01 + uTime * 0.3)));
          c = mix(c, vec3(1.0), clamp(edge + band * 0.85, 0.0, 1.0));
          c *= 1.0 - 0.55 * night;
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), clamp(mix(0.55, 0.96, smoothstep(0.0, 500.0, d)) + edge, 0.0, 1.0));
        }`,
    });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(26000, 26000).rotateX(-Math.PI / 2), this.water);
    sea.position.y = 4;
    sea.renderOrder = 1;
    this.root.add(sea);
  }

  /** Molten rock: a dark crust everywhere past the ring, split by bright channels that crawl. */
  private addLava(from: number): void {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, from: { value: from } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float uTime; uniform float from; varying vec3 vW;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 p = vW.xz;
          float r = length(p);
          if (r < from) discard;
          float n = noise(p * 0.0035 + vec2(uTime * 0.012, 0.0)) * 0.6 + noise(p * 0.009 - vec2(0.0, uTime * 0.02)) * 0.4;
          // The channels are where the noise crosses its middle: thin, winding, joined up.
          float vein = 1.0 - smoothstep(0.0, 0.07, abs(n - 0.5));
          float pulse = 0.75 + 0.25 * sin(uTime * 1.3 + n * 30.0);
          vec3 crust = vec3(0.07, 0.055, 0.06) * (0.7 + 0.6 * noise(p * 0.03));
          vec3 hot = mix(vec3(1.0, 0.28, 0.04), vec3(1.0, 0.82, 0.35), vein * vein) * (0.9 + 0.5 * vein) * pulse;
          vec3 c = mix(crust, hot, vein) + vec3(0.5, 0.1, 0.0) * (1.0 - smoothstep(0.0, 0.2, abs(n - 0.5))) * 0.25;
          float edge = smoothstep(from, from + 160.0, r);
          gl_FragColor = vec4(clamp(c, 0.0, 1.6), edge);
        }`,
      transparent: true, depthWrite: false,
    });
    const lava = new THREE.Mesh(new THREE.PlaneGeometry(26000, 26000).rotateX(-Math.PI / 2), mat);
    lava.position.y = 4;
    lava.renderOrder = 1;
    this.root.add(lava);
  }

  /**
   * Branches overhead that are never seen, only their shade: clumps hung between the sun and
   * the ground round the edge of the clearing, so the light that reaches the grass there comes
   * through leaves. They are placed from where their shadow should fall, back along the light.
   */
  private addCanopy(rng: Rng, R: number, n: number, sun: THREE.Vector3): void {
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), n * 3);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const up = Math.max(0.25, sun.y);
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(rng.range((0.52 * R) ** 2, (1.5 * R) ** 2)); // the middle of the clearing stays in the open
      const h = Math.min(900, 1100 * up) * rng.range(0.75, 1);
      const t = h / up;
      for (let k = 0; k < 3; k++) {
        dummy.position.set(Math.cos(a) * r + sun.x * t + rng.range(-150, 150), h + rng.range(-40, 40), Math.sin(a) * r + sun.z * t + rng.range(-150, 150));
        dummy.rotation.set(rng.range(0, 3), rng.range(0, 3), 0);
        dummy.scale.set(rng.range(80, 170), rng.range(50, 100), rng.range(80, 170));
        dummy.updateMatrix();
        mesh.setMatrixAt(i * 3 + k, dummy.matrix);
      }
    }
    this.root.add(mesh);
  }

  /** Light coming down through the canopy in slanted beams. */
  private addShafts(rng: Rng, R: number, dark: number): void {
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(R - 250, R + 700);
      const mat = new THREE.MeshBasicMaterial({ color: dark > 0.5 ? 0x9ab8ff : 0xfff0c0, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
      const h = rng.range(900, 1400);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(rng.range(40, 90), rng.range(150, 260), h, 7, 1, true), mat);
      beam.position.set(Math.cos(a) * r, h / 2 - 20, Math.sin(a) * r);
      beam.rotation.set(rng.range(-0.22, 0.22), 0, rng.range(0.18, 0.42));
      this.shafts.push(mat);
      this.root.add(beam);
    }
  }

  private addFall(tex: string): void {
    let map: THREE.Texture;
    if (tex === 'leafdot') {
      // A plain leaf: a slanted lozenge with a lighter rib.
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const ctx = c.getContext('2d')!;
      ctx.translate(8, 8);
      ctx.rotate(0.6);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(0, 0, 7, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
      map = new THREE.CanvasTexture(c);
      map.magFilter = THREE.NearestFilter;
      map.colorSpace = THREE.SRGBColorSpace;
    } else map = sprite(tex);
    const geo = new THREE.BufferGeometry();
    this.fallPos.fill(-9999);
    this.fallAge.fill(99);
    geo.setAttribute('position', new THREE.BufferAttribute(this.fallPos, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({ map, size: 46, sizeAttenuation: true, alphaTest: 0.35, transparent: true, color: tex === 'leafdot' ? this.leafColor : 0xffffff, fog: false });
    this.fall = new THREE.Points(geo, mat);
    this.fall.frustumCulled = false;
    this.root.add(this.fall);
  }

  /**
   * Something has hit the edge of the clearing at (x, z): the trees near it shake, hardest
   * the nearest, and let go of some of what is on them. power is 0 to about 1.5.
   */
  shake(x: number, z: number, power: number): void {
    const reach = 700 + 500 * power;
    for (const g of this.groups) {
      let touched = false;
      g.spots.forEach((s, i) => {
        if (!s.tree) return;
        const d = Math.sqrt((s.x - x) ** 2 + (s.z - z) ** 2);
        if (d > reach) return;
        const amp = power * (1 - d / reach) ** 1.5 * 1.6;
        for (const sw of g.sway) if (amp > sw.getY(i)) sw.setY(i, amp);
        touched = true;
        // What comes off it.
        const n = Math.round(amp * 7);
        for (let k = 0; k < n; k++) {
          const j = this.fallNext++ % LEAVES;
          const a = this.rng.range(0, Math.PI * 2);
          const r = this.rng.range(0, 150) * s.s;
          this.fallPos.set([s.x + Math.cos(a) * r, this.rng.range(220, 420) * s.s, s.z + Math.sin(a) * r], j * 3);
          this.fallVel.set([Math.cos(a) * this.rng.range(20, 110), -this.rng.range(70, 150), Math.sin(a) * this.rng.range(20, 110)], j * 3);
          this.fallAge[j] = -this.rng.range(0, 0.25); // not all at the same instant
        }
      });
      if (touched) for (const sw of g.sway) sw.needsUpdate = true;
    }
  }

  update(dt: number, t: number): void {
    this.time.value = t;
    // Shaking dies away.
    const keep = Math.exp(-2.6 * dt);
    for (const g of this.groups) {
      for (const sw of g.sway) {
        const a = sw.array as Float32Array;
        let live = false;
        for (let i = 1; i < a.length; i += 2) {
          if (a[i] === 0) continue;
          a[i] *= keep;
          if (a[i] < 0.01) a[i] = 0;
          live = true;
        }
        if (live) sw.needsUpdate = true;
      }
    }
    // Leaves on their way down: drifting, slowing sideways, gone at the ground.
    if (this.fall) {
      let any = false;
      for (let j = 0; j < LEAVES; j++) {
        if (this.fallAge[j] > 50) continue;
        any = true;
        this.fallAge[j] += dt;
        if (this.fallAge[j] < 0) continue;
        const k = j * 3;
        this.fallPos[k] += (this.fallVel[k] + Math.sin(t * 2.4 + j) * 40) * dt;
        this.fallPos[k + 1] += this.fallVel[k + 1] * dt;
        this.fallPos[k + 2] += (this.fallVel[k + 2] + Math.cos(t * 2.1 + j * 1.7) * 40) * dt;
        this.fallVel[k] *= Math.exp(-1.2 * dt);
        this.fallVel[k + 2] *= Math.exp(-1.2 * dt);
        if (this.fallPos[k + 1] < 2) {
          this.fallAge[j] = 99;
          this.fallPos[k + 1] = -9999;
        }
      }
      if (any) this.fall.geometry.attributes.position.needsUpdate = true;
    }
    for (const [i, m] of this.shafts.entries()) m.opacity = 0.07 + 0.035 * Math.sin(t * 0.5 + i * 1.9);
  }

  clear(): void {
    this.token++;
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Sprite) {
        if (!(o instanceof THREE.Sprite)) o.geometry.dispose();
        for (const m of [o.material].flat() as THREE.Material[]) m.dispose(); // the sprite textures are shared and kept
      }
    });
    this.root.clear();
    this.groups = [];
    this.shafts = [];
    this.water = null;
    this.fall = null;
    this.fog = null;
  }
}
