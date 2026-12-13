import * as THREE from 'three';
import { METHODS, buildSolid } from './render/sprite3d';
import { getSwordSprite, loadSwordArt } from './render/swordArt';
import { ROSTER } from './sim/roster';
import { loadTriangles, voxelize } from './render/voxelize';

/** Every sword has a model built by hand in Blender, in public/art/models. */
const GENERATED = ROSTER.map((s) => s.id);
const query = new URLSearchParams(location.search);
const one = query.get('sword');
const CUTS = [
  { file: '-hand', cells: 100, name: '100 blocks long', note: 'Modelled in Blender, cut into 100 blocks along its length.' },
  { file: '-hand', cells: 50, name: '50 blocks long', note: 'The same model cut coarser, for comparison.' },
];
// The earlier picture-only attempts stay behind ?all; Slab is what the game uses today.
const SHOWN = METHODS.filter((m) => query.has('all') || m.id === 'slab');
const only = false;

/**
 * A bench for comparing ways of turning a sprite into a solid. One WebGL canvas sits over
 * the page; each cell owns a small scene, drawn into the cell's own rectangle.
 */
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const spin = document.getElementById('spin') as HTMLInputElement;
const lit = document.getElementById('lit') as HTMLInputElement;
const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
gl.setPixelRatio(Math.min(2, devicePixelRatio));
gl.setScissorTest(true);

await loadSwordArt(ROSTER.map((s) => s.id));

const head = document.getElementById('head')!;
for (const m of [...CUTS, ...SHOWN]) {
  const d = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = m.name;
  const s = document.createElement('small');
  s.textContent = m.note;
  d.append(b, s);
  head.append(d);
}

interface Cell { el: HTMLElement; scene: THREE.Scene; holder: THREE.Group; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight }
const cells: Cell[] = [];
const rows = document.getElementById('rows')!;
// Those with a generated model come first.
const order = [...ROSTER].sort((a, b) => Number(GENERATED.includes(b.id)) - Number(GENERATED.includes(a.id)));
for (const sword of order) {
  const sprite = getSwordSprite(sword.id);
  if (!sprite) continue;
  if (only || (one && sword.id !== one)) continue;
  const row = document.createElement('div');
  row.className = 'row';
  const name = document.createElement('div');
  name.className = 'name';
  const b = document.createElement('b');
  b.textContent = sword.name;
  const img = new Image();
  img.src = `/art/swords/${sword.id}.png`;
  img.alt = `${sword.name}, the picture`;
  name.append(b, img);
  row.append(name);
  for (const cut of CUTS) {
    const el = document.createElement('div');
    el.className = 'cell';
    const count = document.createElement('small');
    count.textContent = GENERATED.includes(sword.id) ? 'Loading' : 'No model generated';
    el.append(count);
    row.append(el);
    if (!GENERATED.includes(sword.id)) continue;
    const scene = new THREE.Scene();
    const holder = new THREE.Group();
    const hemi = new THREE.HemisphereLight(0xffffff, 0x554466, 1.5);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(40, 60, 80);
    scene.add(holder, hemi, sun);
    cells.push({ el, scene, holder, sun, hemi });
    loadTriangles(`/art/models/${sword.id}${cut.file}.glb`)
      .then((tris) => {
        const mesh = voxelize(tris, cut.cells);
        // Sized to stand as tall as the picture's solids beside it.
        mesh.scale.setScalar(64 / cut.cells);
        holder.add(mesh);
        count.textContent = `${mesh.userData.blocks.toLocaleString()} blocks`;
      })
      .catch(() => (count.textContent = 'No model yet'));
  }
  for (const m of SHOWN) {
    const el = document.createElement('div');
    el.className = 'cell';
    const mesh = buildSolid(sprite, m.id);
    const count = document.createElement('small');
    count.textContent = `${mesh.userData.blocks.toLocaleString()} blocks`;
    el.append(count);
    row.append(el);
    const scene = new THREE.Scene();
    const holder = new THREE.Group();
    holder.add(mesh);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x554466, 1.5);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(40, 60, 80);
    scene.add(holder, hemi, sun);
    cells.push({ el, scene, holder, sun, hemi });
  }
  rows.append(row);
}

const camera = new THREE.PerspectiveCamera(26, 1, 1, 2000);
let angle = 0.6;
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
    // Skip what is off the screen, and keep clear of the sticky header.
    if (r.bottom < 70 || r.top > h || r.width === 0) continue;
    gl.setViewport(r.left, h - r.bottom, r.width, r.height);
    gl.setScissor(r.left, h - r.bottom, r.width, r.height);
    cell.holder.rotation.y = angle;
    // Unshaded shows the colours exactly as drawn; shaded shows the form.
    cell.sun.intensity = lit.checked ? 2.2 : 0;
    cell.hemi.intensity = lit.checked ? 1.5 : 3.1;
    camera.aspect = r.width / r.height;
    camera.position.set(0, 14, 175);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    gl.render(cell.scene, camera);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
