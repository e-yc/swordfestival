/**
 * Voxel 3D view of a Match. Reads simulation state only, like the 2D renderer,
 * and draws the world plus a text overlay into the one 1080x1920 canvas.
 *
 * Sim (x, y) maps to world (x - 500, 0, 500 - y): the arena lies on the ground
 * plane and a sim angle is a rotation about the world Y axis.
 *
 * Two clocks: `dt` is world time (frozen during hit-stop, scaled in slow motion)
 * and drives everything in the fight; `real` is presentation time and drives the
 * camera, screen flashes and damage numbers so they keep moving through a freeze.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { buildCrescent, crescentFx, ringFx } from './fxKit';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ARENA, FIGHTER_R, type Match, type Side, type SimEvent } from '../sim/match';
import { Rng } from '../sim/rng';
import { Label, css } from './label';

const WIDTH = 1080;
const HEIGHT = 1920;
const HALF = ARENA / 2;

const NIGHT = 0x17132b;
const GOLD = 0xf2b84b;
const CREAM = 0xf6ecd6;
const INK = 0x1a1626;
const STEEL = 0xe6edf5;
const NAME_FONT = 'Georgia, "Times New Roman", serif';
const NUM_FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';

const SWORD_Y = 58;
const TRAIL_N = 16;
const SPARKS = 280;
const GRAVITY = -2200;

// Camera
const FOV = 32;
const TAN_V = Math.tan((FOV / 2) * (Math.PI / 180));
const TAN_H = TAN_V * (WIDTH / HEIGHT);
const ELEV = 0.84; // radians above the horizon during the fight
const MIN_DIST = 1900;
const BIG_HIT = 25;

const lambert = (color: number, emissive = 0x000000) => new THREE.MeshLambertMaterial({ color, emissive });

function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Flat overlay quad: always on top, ordered by renderOrder. */
function overlayQuad(w: number, h: number, material: THREE.MeshBasicMaterial, order: number): THREE.Mesh {
  material.transparent = true;
  material.depthTest = false;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  m.renderOrder = order;
  return m;
}

interface FighterViz {
  root: THREE.Group; // position + facing
  bounce: THREE.Group; // hop and squash
  eyes: THREE.Mesh[];
  glow: THREE.MeshLambertMaterial[]; // flash white on hit
  sword: THREE.Group;
  blade: THREE.Group;
  bladeMat: THREE.MeshLambertMaterial;
  halo: THREE.Mesh;
  hp: THREE.Sprite;
  hpCanvas: HTMLCanvasElement;
  hpTex: THREE.CanvasTexture;
  shownHp: number;
  color: number;
  flash: number;
  face: number | null;
  phase: number;
  trail: THREE.Mesh;
  trailPts: Float32Array; // TRAIL_N samples of (inner xyz, tip xyz)
  trailLen: number;
}

/** A short-lived effect: slash arc, shockwave ring or damage number. */
interface Fx {
  obj: THREE.Object3D;
  age: number;
  life: number;
  real: boolean; // advances on presentation time rather than world time
  tick: (k: number) => void;
  dispose: () => void;
}

export class MatchRenderer3D {
  protected readonly gl: THREE.WebGLRenderer;
  protected readonly composer: EffectComposer;
  protected readonly scene = new THREE.Scene();
  protected readonly camera = new THREE.PerspectiveCamera(FOV, WIDTH / HEIGHT, 100, 14000);
  protected readonly overlay = new THREE.Scene();
  protected readonly overlayCam = new THREE.OrthographicCamera(0, WIDTH, HEIGHT, 0, -600, 600); // deep enough for a model turning in a card
  protected readonly matchRoot = new THREE.Group();
  protected readonly fxRoot = new THREE.Group();
  protected readonly header = new Label(1000, 170);
  protected readonly endCard = new Label(1000, 300);
  protected readonly dummy = new THREE.Object3D();
  protected readonly tmpColor = new THREE.Color();

  protected readonly glowTex: THREE.CanvasTexture;
  protected readonly slashGeo: THREE.BufferGeometry;
  protected readonly tmpColorB = new THREE.Color();
  protected readonly ringGeo = new THREE.RingGeometry(0.82, 1, 48);
  protected readonly crescentGeo = buildCrescent();
  protected readonly flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 0, blending: THREE.AdditiveBlending });
  protected readonly linesMat: THREE.MeshBasicMaterial;
  protected readonly lines: THREE.Mesh;
  protected readonly bars: THREE.Mesh[] = [];

  protected fighters: FighterViz[] = [];
  protected fx: Fx[] = [];
  protected rng = new Rng(1);
  protected clock = 0; // world time
  protected wall = 0; // presentation time
  protected shake = 0;
  protected cheer = 0;
  protected flash = 0;
  protected speedLines = 0;
  protected letterbox = 0;

  // Camera state, smoothed toward a target each frame.
  protected readonly focus = new THREE.Vector3();
  protected camDist = 4000;
  protected camElev = ELEV;
  protected camYaw = 0;
  protected camReady = false;
  protected intro = 0;
  protected kick = 0;
  protected sinceKill = -1;
  protected readonly killAt = new THREE.Vector3();

  // Crowd
  protected crowdBody!: THREE.InstancedMesh;
  protected crowdHead!: THREE.InstancedMesh;
  protected crowd: { x: number; z: number; phase: number; s: number }[] = [];

  // Voxel sparks
  protected sparkMesh!: THREE.InstancedMesh;
  protected readonly sp = {
    pos: new Float32Array(SPARKS * 3),
    vel: new Float32Array(SPARKS * 3),
    life: new Float32Array(SPARKS),
    max: new Float32Array(SPARKS),
    size: new Float32Array(SPARKS),
  };

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.gl.setPixelRatio(1);
    this.gl.setSize(WIDTH, HEIGHT, false);
    this.gl.setClearColor(NIGHT);
    this.gl.autoClear = false;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;

    // Bloom only picks up values above 1.0, so lit surfaces stay crisp and only
    // deliberately over-bright things glow: blade stripes, trails, sparks, lanterns.
    const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, samples: 4 });
    target.depthTexture = new THREE.DepthTexture(WIDTH, HEIGHT); // kept, so later passes can tell how far away each pixel is
    this.composer = new EffectComposer(this.gl, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(WIDTH, HEIGHT), 0.45, 0.5, 1.0));
    this.composer.addPass(new OutputPass());

    this.scene.fog = new THREE.Fog(NIGHT, 5200, 8600);
    this.scene.add(new THREE.HemisphereLight(0xcfd6ff, 0x3a2a55, 1.5));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
    sun.position.set(-700, 1500, 800);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -1000;
    sc.right = sc.top = 1000;
    sc.near = 200;
    sc.far = 4000;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);

    this.glowTex = canvasTexture(128, 128, (ctx) => {
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    });
    this.slashGeo = buildSlashGeometry();

    this.buildArena();
    this.buildCrowd();
    this.buildSparks();
    this.scene.add(this.matchRoot, this.fxRoot);

    // Overlay, back to front: vignette, speed lines, flash, letterbox, text.
    const vignette = overlayQuad(
      WIDTH,
      HEIGHT,
      new THREE.MeshBasicMaterial({
        map: canvasTexture(270, 480, (ctx) => {
          const g = ctx.createRadialGradient(135, 240, 150, 135, 240, 330);
          g.addColorStop(0, 'rgba(8,6,18,0)');
          g.addColorStop(1, 'rgba(8,6,18,0.7)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 270, 480);
        }),
      }),
      1,
    );
    vignette.position.set(WIDTH / 2, HEIGHT / 2, 0);

    const diag = Math.ceil(Math.sqrt(WIDTH * WIDTH + HEIGHT * HEIGHT));
    this.linesMat = new THREE.MeshBasicMaterial({ map: buildSpeedLines(), opacity: 0 });
    this.lines = overlayQuad(diag, diag, this.linesMat, 2);
    this.lines.position.set(WIDTH / 2, HEIGHT / 2, 0);

    const flash = overlayQuad(WIDTH, HEIGHT, this.flashMat, 3);
    flash.position.set(WIDTH / 2, HEIGHT / 2, 0);

    for (let i = 0; i < 2; i++) {
      const bar = overlayQuad(WIDTH, 130, new THREE.MeshBasicMaterial({ color: 0x05040a }), 4);
      this.bars.push(bar);
    }
    this.header.mesh.position.set(WIDTH / 2, 1610, 0);
    this.header.mesh.renderOrder = 5;
    this.endCard.mesh.position.set(WIDTH / 2, 520, 0);
    this.endCard.mesh.renderOrder = 6;
    this.endCard.mesh.visible = false;
    this.overlay.add(vignette, this.lines, flash, ...this.bars, this.header.mesh, this.endCard.mesh);
  }

  // --- static world ---------------------------------------------------------

  protected buildArena(): void {
    const rng = new Rng(7);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000), lambert(0x1d1836));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -20;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Floor: 10x10 slabs with small gaps, two-tone with a lighter centre.
    const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(96, 20, 96), lambert(0xffffff), 100);
    tiles.receiveShadow = true;
    let n = 0;
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 10; j++) {
        const x = -HALF + 50 + i * 100;
        const z = -HALF + 50 + j * 100;
        this.dummy.position.set(x, -10, z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        tiles.setMatrixAt(n, this.dummy.matrix);
        const centre = 1 - Math.min(1, Math.sqrt(x * x + z * z) / 700);
        const base = (i + j) % 2 === 0 ? 0x3a3360 : 0x443c70;
        this.tmpColor.setHex(base).multiplyScalar(0.85 + centre * 0.35 + rng.range(-0.04, 0.04));
        tiles.setColorAt(n++, this.tmpColor);
      }
    }
    const under = box(ARENA + 8, 16, ARENA + 8, lambert(0x120f20), 0, -14, 0);
    under.castShadow = false;
    this.scene.add(tiles, under);

    // Low block wall, alternating stone tones.
    const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(100, 36, 40), lambert(0xffffff), 44);
    wall.castShadow = wall.receiveShadow = true;
    n = 0;
    for (let side = 0; side < 4; side++) {
      for (let k = 0; k < 11; k++) {
        const t = -HALF + k * 100;
        const along = side % 2 === 0;
        const off = side < 2 ? -HALF - 20 : HALF + 20;
        this.dummy.position.set(along ? t + 30 : off, 18, along ? off : t + 30);
        this.dummy.rotation.set(0, along ? 0 : Math.PI / 2, 0);
        this.dummy.updateMatrix();
        wall.setMatrixAt(n, this.dummy.matrix);
        this.tmpColor.setHex(k % 2 === 0 ? 0xd9cdb4 : 0xbfb29a).multiplyScalar(rng.range(0.92, 1.04));
        wall.setColorAt(n++, this.tmpColor);
      }
    }
    this.scene.add(wall);

    // Corner posts with glowing lanterns and a warm pool of light on the floor.
    const post = lambert(0x6b4a3a);
    const lantern = new THREE.MeshLambertMaterial({ color: 0xffc46b, emissive: 0xff9a3c, emissiveIntensity: 3 });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = sx * (HALF + 24);
      const z = sz * (HALF + 24);
      this.scene.add(
        box(54, 120, 54, post, x, 60, z),
        box(40, 40, 40, lantern, x, 142, z),
        box(52, 10, 52, post, x, 167, z),
      );
      const pool = this.floorGlow(0xff9a3c, 520, 0.28);
      pool.position.set(sx * (HALF - 40), 1, sz * (HALF - 40));
      this.scene.add(pool);
    }
    this.dummy.rotation.set(0, 0, 0);
  }

  /** A soft additive disc lying on the floor. */
  protected floorGlow(color: number, size: number, opacity: number): THREE.Mesh {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({
        map: this.glowTex,
        color,
        opacity,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.material.userData.sharedMap = true;
    m.rotation.x = -Math.PI / 2;
    return m;
  }

  protected buildCrowd(): void {
    const rng = new Rng(21);
    const shirts = [0xf28fb0, 0x8fd3f2, 0xf2d58f, 0xa6e3a1, 0xc9a6f2, 0xf2a68f, 0xeeeeee];
    const skins = [0xffe0bd, 0xf1c9a5, 0xd9a47a, 0xa8754f];
    for (let side = 0; side < 4; side++) {
      for (let row = 0; row < 3; row++) {
        const off = HALF + 110 + row * 78;
        for (let t = -HALF - 140; t <= HALF + 140; t += 74) {
          if (rng.next() < 0.12) continue; // gaps keep it from looking like a grid
          const a = t + rng.range(-14, 14);
          const o = (side < 2 ? -1 : 1) * (off + rng.range(-10, 10));
          this.crowd.push({
            x: side % 2 === 0 ? a : o,
            z: side % 2 === 0 ? o : a,
            phase: rng.range(0, Math.PI * 2),
            s: rng.range(0.85, 1.1) + row * 0.06,
          });
        }
      }
    }
    const count = this.crowd.length;
    this.crowdBody = new THREE.InstancedMesh(new THREE.BoxGeometry(40, 44, 40), lambert(0xffffff), count);
    this.crowdHead = new THREE.InstancedMesh(new THREE.BoxGeometry(34, 30, 34), lambert(0xffffff), count);
    this.crowdBody.castShadow = this.crowdHead.castShadow = true;
    for (let i = 0; i < count; i++) {
      this.crowdBody.setColorAt(i, this.tmpColor.setHex(shirts[Math.floor(rng.next() * shirts.length)]));
      this.crowdHead.setColorAt(i, this.tmpColor.setHex(skins[Math.floor(rng.next() * skins.length)]));
    }
    this.scene.add(this.crowdBody, this.crowdHead);
  }

  protected buildSparks(): void {
    // Part see-through: a cloud of sparks tints what is behind it and does not cover it.
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.62, depthWrite: false });
    mat.color.setScalar(1.6); // over-bright, so sparks bloom
    this.sparkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
      this.sparkMesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    this.dummy.scale.setScalar(1);
    this.scene.add(this.sparkMesh);
  }

  // --- per match ------------------------------------------------------------

  setMatch(match: Match): void {
    this.matchRoot.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
        o.geometry.dispose();
        const m = o.material as THREE.Material & { map?: THREE.Texture | null };
        if (!m.userData.sharedMap) m.map?.dispose();
        m.dispose();
      }
    });
    this.matchRoot.clear();
    for (const f of this.fx) {
      this.fxRoot.remove(f.obj);
      f.dispose();
    }
    this.fx = [];
    this.fighters = [];
    this.rng = new Rng(match.seed ^ 0x3d3d);
    this.clock = this.wall = 0;
    this.shake = this.cheer = this.flash = this.speedLines = this.letterbox = this.kick = 0;
    this.intro = 1;
    this.sinceKill = -1;
    this.camReady = false;
    this.endCard.mesh.visible = false;
    this.sp.life.fill(0);

    for (const i of [0, 1] as const) this.fighters.push(this.buildFighter(match.swords[i].color, i));

    const [a, b] = match.swords;
    this.header.paint((ctx, w, h) => {
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(10, 8, 20, 0.95)';
      ctx.shadowBlur = 16;
      const side = (x: number, align: CanvasTextAlign, title: string, name: string, color: number) => {
        ctx.textAlign = align;
        ctx.fillStyle = css(color);
        ctx.font = `700 58px ${NAME_FONT}`;
        ctx.fillText(title.toUpperCase(), x, h * 0.36, w * 0.42);
        ctx.fillStyle = css(CREAM);
        ctx.font = `italic 34px ${NAME_FONT}`;
        ctx.fillText(name, x, h * 0.74, w * 0.42);
      };
      side(0, 'left', a.name, '', a.color);
      side(w, 'right', b.name, '', b.color);
      ctx.textAlign = 'center';
      ctx.fillStyle = css(GOLD);
      ctx.font = `italic 30px ${NAME_FONT}`;
      ctx.fillText('vs', w / 2, h * 0.4);
    });
  }

  /** A chunky voxel fighter facing local +x, plus its floating sword, HP tag and blade trail. */
  protected buildFighter(color: number, index: number): FighterViz {
    const c = new THREE.Color(color);
    const dark = c.clone().multiplyScalar(0.55).getHex();
    const light = c.clone().lerp(new THREE.Color(0xffffff), 0.35).getHex();
    const bodyMat = lambert(color);
    const capMat = lambert(dark);
    const ink = lambert(INK);

    const root = new THREE.Group();
    const bounce = new THREE.Group();
    root.add(bounce);
    bounce.add(
      box(92, 74, 92, bodyMat, 0, 55, 0),
      box(98, 22, 98, capMat, 0, 103, 0), // helmet
      box(16, 18, 16, lambert(CREAM), -8, 123, 0), // plume
      box(4, 26, 98, lambert(light), 48, 103, 0), // visor trim
      box(4, 9, 13, lambert(0xff8fa3), 47, 42, 33), // cheeks
      box(4, 9, 13, lambert(0xff8fa3), 47, 42, -33),
    );
    const eyes: THREE.Mesh[] = [];
    for (const z of [-19, 19]) {
      const eye = box(5, 24, 14, ink, 47, 60, z);
      eye.add(box(2, 8, 6, new THREE.MeshBasicMaterial({ color: 0xffffff }), 3, 6, z > 0 ? -3 : 3));
      eye.castShadow = false;
      eyes.push(eye);
      bounce.add(eye);
    }
    root.add(box(28, 16, 28, ink, 8, 8, 25), box(28, 16, 28, ink, 8, 8, -25)); // feet

    // Light in the fighter's colour on the floor: reads as their colour from any camera angle.
    const halo = this.floorGlow(color, 330, 0.5);
    halo.position.y = 2;

    // Sword: local +x points outward from the wielder.
    const sword = new THREE.Group();
    const gold = lambert(GOLD);
    sword.add(
      box(14, 14, 14, gold, FIGHTER_R - 34, 0, 0), // pommel
      box(30, 9, 9, lambert(0x4a2f25), FIGHTER_R - 14, 0, 0), // grip
      box(12, 16, 54, gold, FIGHTER_R + 6, 0, 0), // guard
    );
    const blade = new THREE.Group(); // unit length along x, scaled to reach
    blade.position.x = FIGHTER_R + 12;
    const bladeMat = lambert(STEEL, 0x30363f);
    const stripe = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 2.6 });
    blade.add(
      box(0.84, 8, 22, bladeMat, 0.42, 0, 0),
      box(0.09, 8, 14, bladeMat, 0.885, 0, 0),
      box(0.07, 8, 7, bladeMat, 0.965, 0, 0),
      box(0.72, 10, 5, stripe, 0.4, 0, 0),
    );
    sword.add(blade);

    // HP tag, always facing the camera.
    const hpCanvas = document.createElement('canvas');
    hpCanvas.width = 200;
    hpCanvas.height = 110;
    const hpTex = new THREE.CanvasTexture(hpCanvas);
    hpTex.colorSpace = THREE.SRGBColorSpace;
    const hp = new THREE.Sprite(new THREE.SpriteMaterial({ map: hpTex, depthTest: false, transparent: true }));
    hp.scale.set(140, 77, 1);
    hp.renderOrder = 10;

    // Blade trail: an additive ribbon that fades to black along its length.
    const geo = new THREE.BufferGeometry();
    const colors = new Float32Array(TRAIL_N * 6);
    const index16: number[] = [];
    for (let k = 0; k < TRAIL_N; k++) {
      const fade = Math.pow(1 - k / (TRAIL_N - 1), 2) * 1.3;
      for (let v = 0; v < 2; v++) {
        colors[(k * 2 + v) * 3] = c.r * fade;
        colors[(k * 2 + v) * 3 + 1] = c.g * fade;
        colors[(k * 2 + v) * 3 + 2] = c.b * fade;
      }
      if (k < TRAIL_N - 1) {
        const a = k * 2;
        index16.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const trailPts = new Float32Array(TRAIL_N * 6);
    geo.setAttribute('position', new THREE.BufferAttribute(trailPts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(index16);
    const trail = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    trail.frustumCulled = false;

    this.matchRoot.add(halo, root, sword, trail, hp);
    return {
      root, bounce, eyes, glow: [bodyMat, capMat], sword, blade, bladeMat, halo,
      hp, hpCanvas, hpTex, shownHp: -1, color, flash: 0, face: null, phase: index * 1.7,
      trail, trailPts, trailLen: 0,
    };
  }

  // --- events ---------------------------------------------------------------

  onEvent(e: SimEvent, match: Match): void {
    if (e.type === 'hit') {
      const att = match.fighters[e.attacker];
      const def = match.fighters[1 - e.attacker];
      const color = match.swords[e.attacker].color;
      const big = e.damage >= BIG_HIT;
      this.fighters[1 - e.attacker].flash = 0.16;
      this.shake = Math.max(this.shake, Math.min(38, 6 + e.damage * 1.5));
      this.kick = Math.max(this.kick, Math.min(0.14, 0.03 + e.damage * 0.004));
      this.cheer = Math.min(2, this.cheer + 0.5 + e.damage / 40);
      if (big) {
        this.flash = Math.max(this.flash, 0.3);
        this.speedLines = Math.max(this.speedLines, 0.35);
      }
      this.burst(e.x, e.y, SWORD_Y, Math.min(36, Math.round(6 + e.damage)), color, 520 + e.damage * 14);
      this.slash(att.x, att.y, att.angle, att.spinDir, FIGHTER_R + match.reach(e.attacker), color);
      this.ring(def.x, def.y, color, 150 + e.damage * 6);
      this.damageNumber(def.x, def.y, e.damage, color, big);
    } else if (e.type === 'parry') {
      this.burst(e.x, e.y, SWORD_Y, 8, CREAM, 420);
      this.burst(e.x, e.y, SWORD_Y, 4, GOLD, 320);
      this.ring(e.x, e.y, CREAM, 110, SWORD_Y);
      this.shake = Math.max(this.shake, 6);
      this.kick = Math.max(this.kick, 0.03);
    } else if (e.type === 'death') {
      const f = match.fighters[e.fighter];
      this.burst(f.x, f.y, 60, 90, match.swords[e.fighter].color, 900);
      this.burst(f.x, f.y, 60, 14, CREAM, 700);
      this.ring(f.x, f.y, CREAM, 520);
      this.shake = 44;
      this.cheer = 2;
      this.flash = 0.95;
      this.speedLines = 1.3;
      this.sinceKill = 0;
      this.killAt.set(f.x - HALF, 60, HALF - f.y);
    }
  }

  /** A bright crescent along the arc the blade just swept. */
  protected slash(simX: number, simY: number, angle: number, spinDir: number, radius: number, color: number): void {
    const fx = crescentFx(color);
    const arc = new THREE.Mesh(this.crescentGeo, fx.mat);
    arc.rotation.x = -Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(arc);
    holder.position.set(simX - HALF, SWORD_Y + 3, HALF - simY);
    holder.rotation.y = angle - spinDir * 0.55; // trails behind the swing
    this.addFx(holder, 0.26, false, (k) => {
      holder.scale.setScalar(radius * (0.92 + Math.min(1, k / 0.15) * 0.12));
      fx.at(k);
    }, () => fx.mat.dispose());
  }

  /** An expanding ring on the floor. */
  protected ring(simX: number, simY: number, color: number, size: number, y = 3): void {
    const fx = ringFx(color);
    const m = new THREE.Mesh(this.ringGeo, fx.mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(simX - HALF, y, HALF - simY);
    this.addFx(m, 0.36, false, (k) => {
      const e = 1 - (1 - k) * (1 - k) * (1 - k); // most of the way out at once, then it coasts
      m.scale.setScalar(40 + (size - 40) * e);
      fx.at(k);
    }, () => fx.mat.dispose());
  }

  protected damageNumber(simX: number, simY: number, damage: number, color: number, big: boolean, scale = 1, lift = 0): void {
    const text = String(Math.max(1, Math.round(damage))) + (big ? '!' : '');
    const tex = canvasTexture(256, 128, (ctx) => {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 italic ${big ? 96 : 76}px ${NUM_FONT}`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 16;
      ctx.strokeStyle = css(INK);
      ctx.strokeText(text, 128, 68);
      ctx.lineWidth = 7;
      ctx.strokeStyle = css(color);
      ctx.strokeText(text, 128, 68);
      ctx.fillStyle = big ? css(GOLD) : '#ffffff';
      ctx.fillText(text, 128, 68);
    });
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const s = new THREE.Sprite(mat);
    s.renderOrder = 11;
    const x = simX - HALF + this.rng.range(-40, 40);
    const z = HALF - simY;
    const size = (big ? 300 : 220) * scale;
    this.addFx(s, 0.8, true, (k) => {
      const pop = k < 0.15 ? 1.5 - (k / 0.15) * 0.5 : 1;
      s.scale.set(size * pop, (size / 2) * pop, 1);
      s.position.set(x, 330 + lift + (1 - (1 - k) * (1 - k)) * 150, z);
      mat.opacity = k > 0.65 ? 1 - (k - 0.65) / 0.35 : 1;
    }, () => {
      tex.dispose();
      mat.dispose();
    });
  }

  protected addFx(obj: THREE.Object3D, life: number, real: boolean, tick: (k: number) => void, dispose: () => void): void {
    tick(0);
    this.fxRoot.add(obj);
    this.fx.push({ obj, age: 0, life, real, tick, dispose });
  }

  showEndCard(match: Match): void {
    if (match.winner === null || this.endCard.mesh.visible) return;
    const w = match.swords[match.winner];
    this.endCard.paint((ctx, cw, ch) => {
      ctx.fillStyle = 'rgba(23, 19, 43, 0.88)';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = css(GOLD);
      ctx.fillRect(0, 0, cw, 4);
      ctx.fillRect(0, ch - 4, cw, 4);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = css(w.color);
      ctx.font = `700 92px ${NAME_FONT}`;
      ctx.fillText(w.name, cw / 2, ch * 0.38, cw - 80);
      ctx.fillStyle = css(CREAM);
      ctx.font = `italic 40px ${NAME_FONT}`;
      ctx.fillText('takes the match', cw / 2, ch * 0.75, cw - 80);
    });
    this.endCard.mesh.visible = true;
  }

  // --- frame ----------------------------------------------------------------

  /**
   * Sync visuals to the match and draw. `dt` is world time (zero during hit-stop,
   * scaled in slow motion); `real` is presentation time.
   */
  draw(match: Match, dt: number, real: number = dt): void {
    this.clock += dt;
    this.wall += real;
    const t = this.clock;
    const over = match.winner !== null;

    for (const i of [0, 1] as const) {
      const f = match.fighters[i];
      const o = match.fighters[1 - i];
      const v = this.fighters[i];
      const alive = !over || match.winner === i;
      v.root.visible = v.sword.visible = v.hp.visible = v.trail.visible = v.halo.visible = alive;
      if (!alive) continue;

      const x = f.x - HALF;
      const z = HALF - f.y;
      const reach = match.reach(i as Side);

      // Glare at the opponent; turn to the camera after winning.
      const want = over ? -Math.PI / 2 - this.camYaw : Math.atan2(o.y - f.y, o.x - f.x);
      if (v.face === null) v.face = want;
      else {
        const d = Math.atan2(Math.sin(want - v.face), Math.cos(want - v.face));
        v.face += d * Math.min(1, dt * 10);
      }
      v.root.position.set(x, 0, z);
      v.root.rotation.y = v.face;
      v.halo.position.set(x, 2, z);

      v.flash = Math.max(0, v.flash - dt);
      const k = v.flash / 0.16;
      const hop = Math.abs(Math.sin(t * (over ? 7 : 9) + v.phase));
      v.bounce.position.y = over ? 0 : hop * 9;
      v.root.position.y = over ? hop * 46 : 0; // the whole fighter jumps in victory, feet included
      // Squash when struck, on top of the hop stretch.
      v.bounce.scale.set(1 + k * 0.18, 1 + (hop - 0.5) * 0.08 - k * 0.2, 1 + k * 0.18);
      for (const m of v.glow) m.emissive.setScalar(k * 0.45);
      const blink = (t * 0.6 + v.phase) % 2.6 < 0.07;
      for (const eye of v.eyes) eye.scale.y = k > 0 ? 0.25 : blink ? 0.15 : 1;

      v.sword.position.set(x, SWORD_Y + Math.sin(t * 4 + v.phase) * 4, z);
      v.sword.rotation.y = f.angle;
      v.blade.scale.x = reach - 12;
      v.bladeMat.color.setHex(f.stun > 0 ? 0x86a0d8 : STEEL);

      v.hp.position.set(x, 250 + v.bounce.position.y + v.root.position.y, z);
      const hp = Math.max(0, Math.ceil(f.hp));
      if (hp !== v.shownHp) {
        v.shownHp = hp;
        this.paintHp(v, hp);
      }

      if (dt > 0) this.pushTrail(v, x, z, f.angle, reach);
    }

    this.updateFx(dt, real);
    this.updateSparks(dt);
    this.updateCrowd(t, dt);
    this.updateCamera(match, real);
    this.updateOverlay(real, over);

    this.composer.render();
    this.gl.clearDepth();
    this.gl.render(this.overlay, this.overlayCam);
  }

  /**
   * Frames both fighters at all times: the focus is their midpoint and the
   * distance is whatever keeps both, blades included, inside the frame. Closing
   * distance therefore pushes the camera in on its own.
   */
  protected updateCamera(match: Match, real: number): void {
    const [a, b] = match.fighters;
    const ax = a.x - HALF;
    const az = HALF - a.y;
    const bx = b.x - HALF;
    const bz = HALF - b.y;

    let fx: number;
    let fz: number;
    let dist: number;
    let elev = ELEV;
    let yaw = Math.sin(this.wall * 0.35) * 0.1;
    let rate = 3.5;

    if (this.sinceKill < 0 || match.winner === null) {
      fx = (ax + bx) / 2;
      fz = (az + bz) / 2;
      const margin = FIGHTER_R + Math.max(match.reach(0), match.reach(1)) + 90;
      const halfW = Math.abs(ax - bx) / 2 + margin;
      const halfD = (Math.abs(az - bz) / 2) * Math.sin(ELEV) + margin * 0.9 + 170;
      dist = Math.max(MIN_DIST, halfW / TAN_H, halfD / TAN_V);
      // Opening move: start low and close, swing out to the fight framing.
      this.intro = Math.max(0, this.intro - real / 1.5);
      const e = this.intro * this.intro;
      yaw += e * 0.9;
      elev -= e * 0.3;
      dist *= 1 - e * 0.3;
    } else {
      // Kill cam: hold on the impact, then orbit the winner.
      this.sinceKill += real;
      const w = match.fighters[match.winner];
      rate = 5;
      if (this.sinceKill < 1.3) {
        fx = this.killAt.x;
        fz = this.killAt.z;
        dist = 1700;
        elev = 0.55;
      } else {
        fx = w.x - HALF;
        fz = HALF - w.y;
        dist = 1750;
        elev = 0.45;
        yaw = (this.sinceKill - 1.3) * 0.3;
        rate = 3;
      }
    }

    if (!this.camReady) {
      this.focus.set(fx, 50, fz);
      this.camDist = dist;
      this.camElev = elev;
      this.camYaw = yaw;
      this.camReady = true;
    } else {
      const k = 1 - Math.exp(-rate * real);
      this.focus.x += (fx - this.focus.x) * k;
      this.focus.z += (fz - this.focus.z) * k;
      this.camDist += (dist - this.camDist) * k;
      this.camElev += (elev - this.camElev) * k;
      this.camYaw += (yaw - this.camYaw) * k;
    }

    this.kick *= Math.exp(-7 * real);
    this.shake *= Math.exp(-9 * real);
    const sx = this.shake > 0.3 ? this.rng.range(-1, 1) * this.shake : 0;
    const sy = this.shake > 0.3 ? this.rng.range(-1, 1) * this.shake : 0;
    const d = this.camDist * (1 - this.kick);
    const ce = Math.cos(this.camElev);
    this.camera.position.set(
      this.focus.x + Math.sin(this.camYaw) * ce * d + sx,
      this.focus.y + Math.sin(this.camElev) * d + sy,
      this.focus.z + Math.cos(this.camYaw) * ce * d,
    );
    this.camera.lookAt(this.focus.x + sx, this.focus.y + sy, this.focus.z);
  }

  protected updateOverlay(real: number, over: boolean): void {
    this.flash *= Math.exp(-11 * real);
    this.flashMat.opacity = this.flash < 0.01 ? 0 : this.flash;

    this.speedLines = Math.max(0, this.speedLines - real);
    this.linesMat.opacity = Math.min(1, this.speedLines * 3) * 0.85;
    // Clear the names off the frame for the beat of a big impact.
    (this.header.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - Math.min(1, this.speedLines * 3);
    if (this.speedLines > 0) this.lines.rotation.z = this.rng.range(0, Math.PI * 2); // flicker

    const want = over ? 1 : 0;
    this.letterbox += (want - this.letterbox) * (1 - Math.exp(-7 * real));
    this.bars[0].position.set(WIDTH / 2, HEIGHT + 65 - this.letterbox * 130, 0);
    this.bars[1].position.set(WIDTH / 2, -65 + this.letterbox * 130, 0);
  }

  protected updateFx(dt: number, real: number): void {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.age += f.real ? real : dt;
      if (f.age >= f.life) {
        this.fxRoot.remove(f.obj);
        f.dispose();
        this.fx.splice(i, 1);
      } else f.tick(f.age / f.life);
    }
  }

  protected paintHp(v: FighterViz, hp: number): void {
    const ctx = v.hpCanvas.getContext('2d')!;
    const w = v.hpCanvas.width;
    const h = v.hpCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.roundRect(8, 10, w - 16, h - 20, 26);
    ctx.fillStyle = 'rgba(23, 19, 43, 0.92)';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = css(v.color);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 64px ${NUM_FONT}`;
    ctx.fillStyle = css(CREAM);
    ctx.fillText(String(hp), w / 2, h / 2 + 4);
    v.hpTex.needsUpdate = true;
  }

  protected pushTrail(v: FighterViz, x: number, z: number, angle: number, reach: number): void {
    const p = v.trailPts;
    const cx = Math.cos(angle);
    const cz = -Math.sin(angle);
    const y = v.sword.position.y;
    const r0 = FIGHTER_R + 12 + (reach - 12) * 0.35;
    const r1 = FIGHTER_R + reach;
    if (v.trailLen === 0) {
      for (let k = 0; k < TRAIL_N; k++) p.set([x + cx * r0, y, z + cz * r0, x + cx * r1, y, z + cz * r1], k * 6);
      v.trailLen = 1;
    } else {
      p.copyWithin(6, 0, (TRAIL_N - 1) * 6);
      p.set([x + cx * r0, y, z + cz * r0, x + cx * r1, y, z + cz * r1], 0);
    }
    v.trail.geometry.attributes.position.needsUpdate = true;
  }

  protected burst(simX: number, simY: number, height: number, count: number, color: number, speed: number): void {
    const s = this.sp;
    let n = count;
    this.tmpColor.setHex(color);
    for (let i = 0; i < SPARKS && n > 0; i++) {
      if (s.life[i] > 0) continue;
      n--;
      const a = this.rng.range(0, Math.PI * 2);
      const v = speed * this.rng.range(0.25, 1);
      s.pos[i * 3] = simX - HALF;
      s.pos[i * 3 + 1] = height;
      s.pos[i * 3 + 2] = HALF - simY;
      s.vel[i * 3] = Math.cos(a) * v;
      s.vel[i * 3 + 1] = speed * this.rng.range(0.4, 1.1);
      s.vel[i * 3 + 2] = Math.sin(a) * v;
      s.max[i] = s.life[i] = this.rng.range(0.28, 0.7);
      s.size[i] = this.rng.range(7, 16);
      // One in four is white-hot; the rest are the blow's own colour.
      this.sparkMesh.setColorAt(i, n % 4 === 0 ? this.tmpColorB.setRGB(1.5, 1.45, 1.3) : this.tmpColor);
    }
    this.sparkMesh.instanceColor!.needsUpdate = true;
  }

  protected updateSparks(dt: number): void {
    const s = this.sp;
    const d = this.dummy;
    for (let i = 0; i < SPARKS; i++) {
      if (s.life[i] <= 0) continue;
      s.life[i] -= dt;
      const j = i * 3;
      s.vel[j + 1] += GRAVITY * dt;
      s.pos[j] += s.vel[j] * dt;
      s.pos[j + 1] += s.vel[j + 1] * dt;
      s.pos[j + 2] += s.vel[j + 2] * dt;
      const half = s.size[i] / 2;
      if (s.pos[j + 1] < half) {
        s.pos[j + 1] = half;
        s.vel[j + 1] *= -0.45;
        s.vel[j] *= 0.7;
        s.vel[j + 2] *= 0.7;
      }
      const k = s.life[i] > 0 ? Math.min(1, (s.life[i] / s.max[i]) * 2.5) : 0;
      d.position.set(s.pos[j], s.pos[j + 1], s.pos[j + 2]);
      d.rotation.set(0, i, 0);
      d.scale.setScalar(s.size[i] * k);
      d.updateMatrix();
      this.sparkMesh.setMatrixAt(i, d.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  protected updateCrowd(t: number, dt: number): void {
    this.cheer *= Math.exp(-1.6 * dt);
    const d = this.dummy;
    const amp = 6 + this.cheer * 26;
    for (let i = 0; i < this.crowd.length; i++) {
      const c = this.crowd[i];
      const y = Math.max(0, Math.sin(t * (6 + this.cheer * 3) + c.phase)) * amp - 20;
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(c.s);
      d.position.set(c.x, y + 22 * c.s, c.z);
      d.updateMatrix();
      this.crowdBody.setMatrixAt(i, d.matrix);
      d.position.y = y + 59 * c.s;
      d.updateMatrix();
      this.crowdHead.setMatrixAt(i, d.matrix);
    }
    this.crowdBody.instanceMatrix.needsUpdate = true;
    this.crowdHead.instanceMatrix.needsUpdate = true;
  }
}

/** Unit-radius crescent in the XY plane, centred on angle 0 and tapering to points. */
function buildSlashGeometry(): THREE.BufferGeometry {
  const N = 24;
  const span = 1.15;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const a = -span + u * span * 2;
    const w = 0.26 * Math.sin(u * Math.PI);
    pos.push(Math.cos(a), Math.sin(a), 0, Math.cos(a) * (1 - w), Math.sin(a) * (1 - w), 0);
    if (i < N) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** Radial streaks around a clear centre, so the fighters stay readable underneath. */
function buildSpeedLines(): THREE.CanvasTexture {
  const S = 1024;
  const rng = new Rng(99);
  return canvasTexture(S, S, (ctx) => {
    ctx.translate(S / 2, S / 2);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 110; i++) {
      const a = rng.range(0, Math.PI * 2);
      const inner = S * rng.range(0.2, 0.36);
      const half = rng.range(0.004, 0.016);
      ctx.globalAlpha = rng.range(0.35, 0.95);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a - half) * S, Math.sin(a - half) * S);
      ctx.lineTo(Math.cos(a + half) * S, Math.sin(a + half) * S);
      ctx.closePath();
      ctx.fill();
    }
  });
}
