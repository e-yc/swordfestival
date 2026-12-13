import * as THREE from 'three';
import { buildFighter, describe, lookFor, type FighterLook, type FighterParts } from './render/fighter';
import { ROSTER } from './sim/roster';

/**
 * Model sheet for the fighters. One WebGL canvas sits behind the whole page; each card
 * owns a small scene, and every frame the canvas is cut into the cards' rectangles and
 * each scene is drawn into its own.
 */
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const sheet = document.getElementById('sheet') as HTMLElement;
const turn = document.getElementById('turn') as HTMLInputElement;
const tpose = document.getElementById('tpose') as HTMLInputElement;

const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
gl.setPixelRatio(Math.min(2, devicePixelRatio));
gl.setScissorTest(true);

// The six fighters as they appear in the game, then four more drawn freely from the kit
// to show how far it stretches.
const entries: { title: string; look: FighterLook }[] = ROSTER.map((s) => ({ title: s.name, look: lookFor(s) }));
// Then one of each animal hat, so every one can be seen whatever the roster happened to draw.
const animals: [FighterLook['hat'], number][] = [
  ['cat ears', 0xe8a23a], ['fox ears', 0xd9643a], ['bunny ears', 0xb0569c],
  ['frog hat', 0x6fbf4a], ['fish hat', 0x4a8fe0], ['chick hat', 0xf0c93a],
  ['hood', 0x8f6ad8], ['cat hood', 0x3a3550], ['fox hood', 0xd9643a], ['bunny hood', 0xf0a8c0],
  ['bear hood', 0x8a6a4a], ['frog hood', 0x6fbf4a], ['shark hood', 0x5f7f9c],
];
animals.forEach(([hat, color], k) => {
  const look = lookFor({ id: `sheet-${k}-${hat}`, color, weight: 1, spin: 5.5, reach: 150 }, true);
  look.hat = hat;
  entries.push({ title: hat.endsWith('hood') ? `Hood · ${hat}` : `Animal hat · ${hat}`, look });
});

interface Card {
  stage: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  holder: THREE.Group;
  parts: FighterParts;
}
const cards: Card[] = entries.map((entry, i) => {
  const el = document.createElement('article');
  el.className = 'card dark';
  el.innerHTML = `<div class="stage"></div><h2><span>${i + 1}</span> ${entry.title}</h2><p>${describe(entry.look)}</p>`;
  sheet.append(el);
  const scene = new THREE.Scene();
  const parts = buildFighter(entry.look, { sword: true });
  const holder = new THREE.Group();
  holder.add(parts.root);
  scene.add(holder);
  return { stage: el.querySelector('.stage') as HTMLElement, scene, camera: new THREE.PerspectiveCamera(24, 1, 10, 4000), holder, parts };
});

let angle = 0;
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // Front view by default; the turntable is there to check a shape from the side and back.
  angle = turn.checked ? angle + dt * 0.9 : angle * Math.max(0, 1 - dt * 8);

  const w = innerWidth;
  const h = innerHeight;
  if (canvas.width !== Math.floor(w * gl.getPixelRatio()) || canvas.height !== Math.floor(h * gl.getPixelRatio())) gl.setSize(w, h, false);
  gl.setScissor(0, 0, w, h);
  gl.setViewport(0, 0, w, h);
  gl.clear();

  const half = Math.tan((12 * Math.PI) / 180);
  for (const card of cards) {
    const r = card.stage.getBoundingClientRect();
    if (r.bottom < 0 || r.top > h || r.width === 0) continue;
    gl.setViewport(r.left, h - r.bottom, r.width, r.height);
    gl.setScissor(r.left, h - r.bottom, r.width, r.height);
    card.holder.rotation.y = -Math.PI / 2 + angle; // the fighter is built facing +x; turn it to the lens
    // Relaxed stance by default; arms straight out when checking the build.
    const spread = tpose.checked ? Math.PI / 2 : 0.42;
    const { armR, armL } = card.parts;
    armR.rotation.x += (-spread - armR.rotation.x) * Math.min(1, dt * 10);
    armL.rotation.x = -armR.rotation.x;
    card.camera.aspect = r.width / r.height;
    // Stand back far enough to hold the full arm span and height in any card shape.
    const dist = Math.max(215 / half / 2, 230 / card.camera.aspect / half / 2);
    card.camera.position.set(0, 92, dist);
    card.camera.lookAt(0, 92, 0);
    card.camera.updateProjectionMatrix();
    gl.render(card.scene, card.camera);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
