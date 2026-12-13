import * as THREE from 'three';
import { buildFighter, lookFor } from './render/fighter';
import { ART_POSES, BAT_POSES, CARRY, DASH_AT, DASH_KEYS, SWING_CONTACT, alongPoses, carryOf, swordShape } from './render/duelRenderer';
import { REST, applyPose, type Pose } from './render/pose';
import { kitFor } from './sim/kits';
import { ROSTER } from './sim/roster';
import { loadSwordArt } from './render/swordArt';

// The swords are modelled from their pictures; have them in hand before anything is built.
await loadSwordArt(ROSTER.map((r) => r.id));

/**
 * A contact sheet of the art poses: stills only, for judging silhouette and line.
 *
 *   /poses.html                 every sword's pose, from the two sides the close-up can take
 *   /poses.html?show=gather     the same for the gather that comes before it
 *   /poses.html?show=swords     all fifty swords, held up
 *   /poses.html?show=bat&sword=lumba   the juggle and the batting swing, each from four sides
 *   /poses.html?show=carry             every sword as its fighter carries it between exchanges
 *   /poses.html?show=arc&sword=lumba   the batting swing as a strip of stills along its arc (&dash for the dash)
 *   /poses.html?sword=lumba     one sword, large: gather, then the pose from the front, the side and low
 */
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const gl = new THREE.WebGLRenderer({ canvas, antialias: true });
gl.setPixelRatio(Math.min(2, devicePixelRatio));
gl.setScissorTest(true);


interface View { yaw: number; elev: number }
const THREE_QUARTER: View = { yaw: 0.7, elev: 0.18 };
const FRONT: View = { yaw: 0, elev: 0.08 };
const SIDE: View = { yaw: Math.PI / 2, elev: 0.08 };
const LOW: View = { yaw: -0.8, elev: 0.06 };
// The two shots the art close-up chooses between: low, from the front-left or the front-right.
const SHOT_A: View = { yaw: 0.8, elev: 0.06 };
const SHOT_B: View = { yaw: -0.8, elev: 0.06 };
const show = new URLSearchParams(location.search).get('show') ?? 'pose';

interface Cell { scene: THREE.Scene; view: View; label: string }

function figure(id: string, pose: Partial<Pose>): THREE.Scene {
  const def = ROSTER.find((s) => s.id === id)!;
  const parts = buildFighter(lookFor(def));
  applyPose(parts, { ...REST, ...pose });

  const sword = new THREE.Group();
  sword.rotation.z = -Math.PI / 2;
  const gold = new THREE.MeshLambertMaterial({ color: 0xf2b84b });
  const grip = new THREE.Mesh(new THREE.BoxGeometry(26, 8, 8), new THREE.MeshLambertMaterial({ color: 0x4a2f25 }));
  const guard = new THREE.Mesh(new THREE.BoxGeometry(10, 14, 46), gold);
  guard.position.x = 18;
  const blade = new THREE.Group();
  blade.position.x = 24;
  blade.scale.x = def.reach * 0.75;
  const steel = new THREE.MeshLambertMaterial({ color: 0xe6edf5, emissive: 0x30363f });
  const stripe = new THREE.MeshLambertMaterial({ color: def.color, emissive: def.color, emissiveIntensity: 1.5 });
  blade.add(...swordShape(id, steel, stripe));
  sword.add(grip, guard, blade);
  parts.wrist.add(sword);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2636);
  scene.add(parts.root, new THREE.HemisphereLight(0xffffff, 0x554466, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(200, 400, 300);
  scene.add(sun);
  // A ground line, so a crouch or a hop reads as one.
  const ground = new THREE.Mesh(new THREE.CircleGeometry(150, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3a3548 }));
  scene.add(ground);
  return scene;
}

const only = new URLSearchParams(location.search).get('sword');
const cells: Cell[] = [];
let cols = show === 'bat' ? 6 : 4;
if (show === 'carry') {
  cols = 7;
  for (const sword of ROSTER) {
    const carry = carryOf(sword);
    cells.push({ scene: figure(sword.id, { lean: 0.25, legL: 0.5, legR: -0.5, kneeR: 0.4, armL: -0.4, elbowL: 0.4, ...CARRY[carry] }), view: { yaw: 1.0, elev: 0.1 }, label: `<b>${sword.name}</b> ${carry}` });
  }
} else if (show === 'arc') {
  // The swing as it is played: evenly spaced along the arc, from the side the camera takes.
  const id = only && ROSTER.some((s) => s.id === only) ? only : ROSTER[0].id;
  const dash = new URLSearchParams(location.search).has('dash');
  const keys = dash ? DASH_KEYS : [BAT_POSES.stance, BAT_POSES.sweep, BAT_POSES.swing, BAT_POSES.follow];
  const at = dash ? DASH_AT : [0, 0.36, SWING_CONTACT, 1];
  cols = 9;
  for (const view of [{ yaw: Math.PI / 2 - 0.35, elev: 0.02 }, { yaw: 0.6, elev: 0.9 }]) {
    for (const arc of [0, 0.15, 0.3, 0.42, 0.54, SWING_CONTACT, 0.74, 0.86, 1]) {
      const pose = { ...REST };
      alongPoses(pose, keys, at, arc);
      cells.push({ scene: figure(id, pose), view, label: arc === SWING_CONTACT ? '<b>contact</b>' : arc.toFixed(2) });
    }
  }
} else if (show === 'bat') {
  const id = only && ROSTER.some((s) => s.id === only) ? only : ROSTER[0].id;
  const pick = new URLSearchParams(location.search).get('pose');
  // ?set=armR:2.4,twist:-1.3 replaces the pose's numbers with these, to try one out before writing it down.
  const set = new URLSearchParams(location.search).get('set');
  const tried: Partial<Pose> | null = set ? Object.fromEntries(set.split(',').map((kv) => kv.split(':')).map(([k, v]) => [k, Number(v)])) : null;
  for (const name of ['stance', 'sweep', 'swing', 'follow', 'ready', 'lunge', 'dash', 'skid', 'wait', 'cut'] as const) {
    if (pick && pick !== name) continue;
    for (const [label, view] of [['front', FRONT], ['its right side', SIDE], ['its left side', { yaw: -Math.PI / 2, elev: 0.08 }], ['low, front-right', { yaw: 0.8, elev: -0.12 }], ['behind', { yaw: Math.PI, elev: 0.08 }], ['above', { yaw: 0.6, elev: 0.9 }]] as const) {
      cells.push({ scene: figure(id, tried ?? BAT_POSES[name]), view, label: `<b>${name}</b> ${label}` });
    }
  }
} else if (only && ROSTER.some((s) => s.id === only)) {
  const el = kitFor(only).element;
  cells.push(
    { scene: figure(only, ART_POSES[el].gather), view: THREE_QUARTER, label: `<b>${only}</b> gather` },
    { scene: figure(only, ART_POSES[el].strike), view: FRONT, label: 'pose, front' },
    { scene: figure(only, ART_POSES[el].strike), view: SIDE, label: 'pose, side' },
    { scene: figure(only, ART_POSES[el].strike), view: LOW, label: 'pose, low three-quarter' },
  );
} else if (show === 'swords') {
  // The whole armoury: every sword held up to be looked at.
  cols = 7;
  for (const s of ROSTER) {
    cells.push({ scene: figure(s.id, { armR: 1.9, elbowR: 0.4, wrist: 0.75, twist: -0.3 }), view: { yaw: 1.1, elev: 0.1 }, label: `<b>${s.name}</b>` });
  }
} else {
  for (const s of ROSTER) {
    const el = kitFor(s.id).element;
    const pose = show === 'gather' ? ART_POSES[el].gather : ART_POSES[el].strike;
    cells.push(
      { scene: figure(s.id, pose), view: SHOT_A, label: `<b>${s.name}</b> ${show}, from its right` },
      { scene: figure(s.id, pose), view: SHOT_B, label: 'from its left' },
    );
  }
}
const rows = Math.ceil(cells.length / cols);
const tags = cells.map((c) => {
  const t = document.createElement('div');
  t.className = 'tag';
  t.innerHTML = c.label;
  document.body.append(t);
  return t;
});

const camera = new THREE.PerspectiveCamera(26, 1, 10, 5000);
function draw(): void {
  const w = innerWidth;
  const h = innerHeight;
  gl.setSize(w, h, false);
  const cw = w / cols;
  const ch = h / rows;
  cells.forEach((cell, k) => {
    const cx = (k % cols) * cw;
    const cy = Math.floor(k / cols) * ch;
    gl.setViewport(cx + 2, h - cy - ch + 2, cw - 4, ch - 4);
    gl.setScissor(cx + 2, h - cy - ch + 2, cw - 4, ch - 4);
    camera.aspect = (cw - 4) / (ch - 4);
    // Far enough back to hold the figure with its sword at full stretch in any direction.
    const dist = Math.max(900, 760 / camera.aspect);
    // The figure faces +x; yaw 0 looks at it head-on.
    camera.position.set(Math.cos(cell.view.yaw) * Math.cos(cell.view.elev) * dist, 105 + Math.sin(cell.view.elev) * dist, Math.sin(cell.view.yaw) * Math.cos(cell.view.elev) * dist);
    camera.lookAt(0, 105, 0);
    camera.updateProjectionMatrix();
    gl.render(cell.scene, camera);
    tags[k].style.left = `${cx + 8}px`;
    tags[k].style.top = `${cy + 8}px`;
  });
  requestAnimationFrame(draw);
}
draw();
