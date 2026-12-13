import * as THREE from 'three';
import { buildFighter, describe, lookFor } from './render/fighter';
import { REST, applyPose, type Pose } from './render/pose';
import { dress } from './render/voxelFighter';
import { ROSTER } from './sim/roster';

/** The review page for the modelled fighters, set beside the ones the game draws today. */
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const spin = document.getElementById('spin') as HTMLInputElement;
const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
gl.setPixelRatio(Math.min(2, devicePixelRatio));
gl.setScissorTest(true);

/** Who each one is, in a line. */
const WHO: Record<string, string> = {
  emberline: 'A fire dancer: flame hair, gold sash, soot-black gloves.',
  quickwater: 'A river courier: blue bob and ponytail, aqua headband, a wave across the chest.',
  longmercy: 'The night watch: an indigo hooded cloak with a crescent on the brow.',
  'kindly-wren': 'A gardener: straw hat with a flower, green tunic, leather apron.',
  bellhammer: 'A blacksmith: broad, bearded, kettle helm and apron.',
  'old-patience': 'An old monk: bald, long white beard, grey robe, pink rope belt.',
  barracuda: "A fisher in yellow oilskins and a sou'wester.",
  lumba: 'A lumberjack: beard, red beanie, plaid shirt and braces.',
  scotchbonnet: 'A carnival dancer: sombrero, chilli-red poncho, green neckerchief.',
  hummingbird: 'A small scout in a crown of emerald feathers and a ruby scarf.',
  dragonfly: 'A marsh scout: pigtails, brass goggles, a pair of wings for a cape.',
  lighthouse: "The keeper: grey beard, captain's cap, peacoat, striped scarf.",
  candlewick: 'A sleepy acolyte: wax-white robe and a nightcap tipped with flame.',
  toadstool: 'A forager under a spotted red mushroom cap.',
  snowglobe: 'A winter child: blue parka, bobble hat, striped scarf, mittens.',
  skillet: "A cook: tall white hat, white jacket, black apron, red neckerchief.",
  peacock: 'A proud noble: teal and gold coat, tricorn with a peacock plume, purple cape.',
  porcupine: 'A hedge knight: quill-spiked hair and shoulders, studded leather.',
  harpoon: 'A whaler: striped shirt, red bandana, a coil of rope.',
  whirligig: 'A festival kid: party hat, ruff, teal and magenta stripes.',
  buzzsaw: 'A sawmill hand: hard hat, goggles, hazard vest, tool belt.',
};
/** A swing caught mid-way, to see how the joints hold up. */
const SWING: Partial<Pose> = { lean: 0.32, twist: -0.5, armR: 2.1, elbowR: 0.5, wrist: 0.4, armL: -0.5, armLx: 0.5, legL: 0.75, legR: -0.6, kneeL: 0.7, kneeR: 0.35, bodyY: -10, head: 0.12, headY: 0.3 };

interface Cell { el: HTMLElement; build: () => THREE.Scene; scene?: THREE.Scene; turn?: THREE.Object3D }
const cells: Cell[] = [];
const grid = document.getElementById('grid')!;

for (const def of ROSTER) {
  const art = document.createElement('article');
  const img = new Image();
  img.src = `/art/fighters/${def.id}.png`;
  img.alt = `${def.name}'s wielder, the picture`;
  art.append(img);
  const make = (label: string, modelled: boolean, pose: Partial<Pose>) => {
    const el = document.createElement('div');
    el.className = 'cell';
    const note = document.createElement('small');
    note.textContent = label;
    el.append(note);
    art.append(el);
    const cell: Cell = {
      el,
      build: () => {
        const scene = new THREE.Scene();
        const parts = buildFighter(lookFor(def));
        applyPose(parts, { ...REST, ...pose });
        cell.turn = parts.root;
        const sun = new THREE.DirectionalLight(0xffffff, 2.2);
        sun.position.set(60, 120, 160);
        scene.add(parts.root, new THREE.HemisphereLight(0xffffff, 0x554466, 1.6), sun);
        if (modelled) void dress(parts, def.id).then((n) => (note.textContent = `${label}, ${n.toLocaleString()} blocks`)).catch(() => (note.textContent = 'No model'));
        return scene;
      },
    };
    cells.push(cell);
  };
  make('Today', false, {});
  make('New model', true, {});
  make('Mid-swing', true, SWING);
  const words = document.createElement('div');
  words.className = 'words';
  const b = document.createElement('b');
  b.textContent = def.name;
  const who = document.createElement('span');
  who.textContent = `${WHO[def.id] ?? ''} Today: ${describe(lookFor(def))}.`;
  words.append(b, who);
  art.append(words);
  grid.append(art);
}

const camera = new THREE.PerspectiveCamera(26, 1, 1, 4000);
let angle = 0.5;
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
    // The fighter looks along +x: start it turned three-quarters toward the camera.
    if (cell.turn) cell.turn.rotation.y = angle + Math.PI / 2 - 0.25;
    camera.aspect = r.width / r.height;
    camera.position.set(0, 150, 620);
    camera.lookAt(0, 108, 0);
    camera.updateProjectionMatrix();
    gl.render(cell.scene, camera);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
