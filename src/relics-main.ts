import * as THREE from 'three';
import { buildFighter, lookFor, type FighterParts } from './render/fighter';
import { REST, applyPose } from './render/pose';
import { chunky, loadTriangles } from './render/voxelize';
import { RELIC_IDEAS, type RelicIdea, type WornOn } from './sim/relicIdeas';
import { ROSTER } from './sim/roster';

/**
 * The review page for relics on trial: each one's picture, its block model, and the model worn.
 * One WebGL canvas lies over the page and draws each cell into its own rectangle; a cell builds
 * its scene the first time it scrolls into view.
 */
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const spin = document.getElementById('spin') as HTMLInputElement;
const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
gl.setPixelRatio(Math.min(2, devicePixelRatio));
gl.setScissorTest(true);

/** Blocks along a relic's longest side. Relics are small on the body, so they are cut coarser than swords. */
const CELLS = 17; // the same coarse cut the fights use

/**
 * Where each kind of relic sits on the fighter: the part it is fixed to, the place on that part
 * (forward, up, to the fighter's right), its size, and which way its front faces (1 forward, -1 back).
 */
interface Place { on: keyof FighterParts; at: [number, number, number]; size: number; face: 1 | -1 }
const PLACES: Record<WornOn, Place> = {
  head: { on: 'head', at: [0, 66, 0], size: 40, face: 1 },
  face: { on: 'head', at: [34, 24, 0], size: 30, face: 1 },
  neck: { on: 'upper', at: [24, 30, 0], size: 24, face: 1 },
  back: { on: 'upper', at: [-30, 30, 0], size: 40, face: -1 },
  shoulder: { on: 'upper', at: [0, 56, 34], size: 24, face: 1 },
  arm: { on: 'elbowL', at: [2, -22, 0], size: 30, face: 1 },
  belt: { on: 'upper', at: [10, 2, 32], size: 28, face: 1 },
  feet: { on: 'kneeL', at: [8, -26, 0], size: 30, face: 1 },
};
/** The ones that do not sit where the rest of their kind do. */
const TWEAK: Record<string, Partial<Place>> = {
  halo: { at: [0, 74, 0], size: 44 },
  raincloud: { at: [0, 86, 0], size: 46 },
  discoball: { at: [0, 84, 0], size: 34 },
  antlers: { at: [0, 62, 0], size: 62 },
  jester: { at: [0, 56, 0], size: 62 },
  squid: { at: [0, 56, 0], size: 50 },
  minerlamp: { at: [2, 34, 0], size: 44 },
  cyclops: { at: [6, 26, 0], size: 44 },
  plaguebeak: { at: [14, 22, 0], size: 46 },
  balloons: { at: [-4, 44, 26], size: 60 },
  orrery: { at: [0, 4, 0], size: 74 },
  flag: { at: [-22, 52, 0], size: 84 },
  batcape: { at: [-20, 18, 0], size: 70 },
  starcape: { at: [-20, 18, 0], size: 66 },
  warfan: { at: [-22, 36, 0], size: 70 },
  scorpiontail: { at: [-24, 40, 0], size: 54, face: 1 },
  ballchain: { at: [-8, -30, 6], size: 40 },
  bandolier: { at: [16, 26, 0], size: 54 },
  voodoo: { size: 30 },
  soullantern: { size: 34 },
  matryoshka: { size: 28 },
  springglove: { at: [16, -26, 0], size: 44 },
  turtleshell: { at: [-10, 28, 0], size: 52 },
  turtleshell_cracked: { at: [-10, 28, 0], size: 52 },
  cometlance: { at: [-24, 40, 0], size: 84 },
  sentry: { at: [-30, 34, 0], size: 50 },
  mirrorbadge: { size: 30 },
  imp: { at: [0, 62, 34], size: 36 },
  squirebell: { size: 34 },
  irondraught: { size: 32 },
  catapult: { at: [6, -24, 0], size: 40 },
};
/** The fighter's head is large and blocky; relics are sized up to read against it. */
const BIG = 1.7;
const placeFor = (r: RelicIdea): Place => {
  const p = { ...PLACES[r.on], ...TWEAK[r.id] };
  return { ...p, size: p.size * BIG };
};

interface Cell { el: HTMLElement; build: () => THREE.Scene; scene?: THREE.Scene; turn?: THREE.Object3D; cam: [number, number, number]; aim: number; lead?: number }
const cells: Cell[] = [];
const lights = (scene: THREE.Scene) => {
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(40, 60, 80);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x554466, 1.6), sun);
};
const models = new Map<string, Promise<THREE.InstancedMesh | null>>();
const model = (id: string) => {
  if (!models.has(id)) models.set(id, loadTriangles(`/art/models/relics/${id}.glb`).then((t) => chunky(t, CELLS, { colours: 6, fill: 0.13 })).catch(() => null));
  return models.get(id)!;
};

function card(r: RelicIdea): HTMLElement {
  const art = document.createElement('article');
  const img = new Image();
  img.src = `/art/relics/${r.id}.png`;
  img.alt = `${r.name}, the picture`;
  img.onerror = () => (img.style.visibility = 'hidden'); // modelled before it was drawn
  const solo = document.createElement('div');
  solo.className = 'cell';
  const count = document.createElement('small');
  count.textContent = 'Block model';
  solo.append(count);
  const worn = document.createElement('div');
  worn.className = 'cell';
  const where = document.createElement('small');
  where.textContent = `Worn: ${r.on}`;
  worn.append(where);
  const words = document.createElement('div');
  words.className = 'words';
  const b = document.createElement('b');
  b.textContent = r.name;
  const text = document.createElement('span');
  text.textContent = r.text;
  const cue = document.createElement('span');
  cue.className = 'cue';
  cue.textContent = `You see: ${r.cue}`;
  words.append(b, text, cue);
  art.append(img, solo, worn, words);

  const cell: Cell = {
    el: solo,
    cam: [0, 26, 200],
    aim: 0,
    build: () => {
      const scene = new THREE.Scene();
      const holder = new THREE.Group();
      cell.turn = holder;
      scene.add(holder);
      lights(scene);
      void model(r.id).then((m) => {
        if (!m) return void (count.textContent = 'No model');
        const mine = m.clone();
        mine.scale.setScalar(56 / CELLS);
        holder.add(mine);
        count.textContent = `${m.userData.blocks.toLocaleString()} blocks`;
      });
      return scene;
    },
  };
  const body: Cell = {
    el: worn,
    cam: [0, 150, 640],
    aim: 108,
    // The fighter looks along +x: start it turned three-quarters toward the camera.
    lead: Math.PI / 2 - 0.25,
    build: () => {
      const scene = new THREE.Scene();
      // A different fighter for each, so the relics are seen against different outfits.
      const parts = buildFighter(lookFor(ROSTER[RELIC_IDEAS.indexOf(r) % ROSTER.length]));
      applyPose(parts, REST);
      body.turn = parts.root;
      scene.add(parts.root);
      lights(scene);
      const place = placeFor(r);
      void model(r.id).then((m) => {
        if (!m) return;
        const spots: (keyof FighterParts)[] = r.on === 'feet' && r.id !== 'ballchain' ? ['kneeL', 'kneeR'] : [place.on];
        for (const on of spots) {
          const mine = m.clone();
          mine.scale.setScalar(place.size / CELLS);
          // The model's front is its +z; the fighter looks along +x.
          mine.rotation.y = (place.face * Math.PI) / 2;
          mine.position.set(...place.at);
          (parts[on] as THREE.Object3D).add(mine);
        }
      });
      return scene;
    },
  };
  cells.push(cell, body);
  return art;
}

const TITLES: Record<WornOn, string> = { head: 'On the head', face: 'Over the face', neck: 'Round the neck and on the chest', back: 'On the back', shoulder: 'On the shoulder', arm: 'On the arm', belt: 'At the belt', feet: 'On the legs and feet' };
const groups = document.getElementById('groups')!;
{
  const list = RELIC_IDEAS.filter((r) => r.fresh);
  const h = document.createElement('h2');
  h.textContent = `New: from the Smash item pass (${list.length})`;
  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.append(...list.map(card));
  groups.append(h, grid);
}
for (const on of Object.keys(TITLES) as WornOn[]) {
  const list = RELIC_IDEAS.filter((r) => r.on === on && !r.fresh);
  if (list.length === 0) continue;
  const h = document.createElement('h2');
  h.textContent = `${TITLES[on]} (${list.length})`;
  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.append(...list.map(card));
  groups.append(h, grid);
}
document.getElementById('count')!.textContent = `${RELIC_IDEAS.length} relics, each with a model built in Blender. All but the newest have a picture from PixelLab too.`;

const camera = new THREE.PerspectiveCamera(26, 1, 1, 3000);
let angle = 0.7;
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (spin.checked) angle += dt * 0.9;
  const w = innerWidth;
  const h = innerHeight;
  if (canvas.width !== Math.floor(w * gl.getPixelRatio()) || canvas.height !== Math.floor(h * gl.getPixelRatio())) gl.setSize(w, h, false);
  gl.setScissor(0, 0, w, h);
  gl.setViewport(0, 0, w, h);
  gl.clear();
  for (const cell of cells) {
    const r = cell.el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > h || r.width === 0) continue;
    cell.scene ??= cell.build();
    gl.setViewport(r.left, h - r.bottom, r.width, r.height);
    gl.setScissor(r.left, h - r.bottom, r.width, r.height);
    if (cell.turn) cell.turn.rotation.y = angle + (cell.lead ?? 0);
    camera.aspect = r.width / r.height;
    camera.position.set(...cell.cam);
    camera.lookAt(0, cell.aim, 0);
    camera.updateProjectionMatrix();
    gl.render(cell.scene, camera);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
