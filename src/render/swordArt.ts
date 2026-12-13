/**
 * Swords modelled from their pixel-art images. Each image in /art/swords is turned into a
 * solid: every pixel becomes a small block, extruded to a sword's thickness, in exactly
 * the colours it was drawn in. The 3D sword is the picture, to the pixel.
 *
 * The images are drawn handle-down. A few were drawn on the diagonal; their long axis is
 * found from the pixels themselves and stood upright first.
 */
import * as THREE from 'three';
import { chunky, loadTriangles } from './voxelize';

interface Sprite { w: number; h: number; data: Uint8ClampedArray }
const sprites = new Map<string, Sprite>();

/** Drawn at an angle, handle toward the bottom-left. */
const DIAGONAL = new Set(['harpoon', 'buzzsaw', 'snowglobe', 'hummingbird']);
/** How much of the picture, from the bottom, is handle: that part sits in and behind the hand. */
const HANDLE = 0.2;
const PIXEL = 2.7; // width of one pixel across the blade, in world units
const THICK = 7;

/**
 * Swords modelled in the round. Each was built by hand in Blender to match its picture and is
 * cut here into big blocks, thirty along its length, in a few flat colours: a toy of the sword, not a scan of it. A sword with a model uses it; one without
 * falls back to its picture made solid.
 */
const models = new Map<string, THREE.InstancedMesh>();
const BLOCKS = 30;
/** Where the hand sits along the blade's own axis: a little behind its start. */
const HAND = -0.17;
/** The length a blade is usually stretched to, for keeping its blocks about square. */
const USUAL_REACH = 140;

/**
 * Cut a model into blocks and paint its form on. A sword or relic is drawn in its own colours
 * whatever the stage's light, as the pictures were: brighter where a block faces up and
 * forward, darker where it turns away.
 */
type Triangles = Awaited<ReturnType<typeof loadTriangles>>;

async function cutModel(url: string, blocks: number, colours: number): Promise<THREE.InstancedMesh> {
  return cutTriangles(await loadTriangles(url), blocks, colours);
}

function cutTriangles(tris: Triangles, blocks: number, colours: number, fine = 3): THREE.InstancedMesh {
  const cut = chunky(tris, blocks, { colours, fill: 0.13, fine });
  const facing = cut.userData.facing as Float32Array;
  const c = new THREE.Color();
  for (let i = 0; i < facing.length; i++) {
    cut.getColorAt(i, c);
    cut.setColorAt(i, c.multiplyScalar(0.8 + 0.24 * facing[i]));
  }
  cut.instanceColor!.needsUpdate = true;
  cut.material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  return cut;
}

async function loadSwordModel(id: string): Promise<void> {
  try {
    models.set(id, await cutModel(`/art/models/${id}-hand.glb`, BLOCKS, 7));
  } catch {
    // No model for this sword: it keeps the picture.
  }
}

/** The model as a mesh in the blade's own space, or null if this sword has none. */
function buildSwordModel(id: string): THREE.Mesh | null {
  const cut = models.get(id);
  if (!cut) return null;
  const mesh = cut.clone();
  const long = cut.userData.dim[1] as number;
  // Every model is built with the middle of its grip at its own origin: that goes in the hand,
  // and the far end goes to the tip.
  const grip = -(cut.userData.centre as THREE.Vector3).y / (cut.userData.step as number);
  const along = (1 - HAND) / (long / 2 - grip);
  const across = along * USUAL_REACH;
  // The model stands up its y axis; the blade runs along x, flat side up.
  const turn = new THREE.Matrix4().set(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(new THREE.Matrix4().makeTranslation(HAND - grip * along, 0, 0).multiply(new THREE.Matrix4().makeScale(along, across, across)).multiply(turn));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Load the models and the pictures. Until this resolves (and for any sword with neither) the old block swords are used. */
export async function loadSwordArt(ids: readonly string[]): Promise<void> {
  await Promise.all(ids.map(loadSwordModel));
  await Promise.all(
    ids.map(async (id) => {
      try {
        const img = new Image();
        img.src = `/art/swords/${id}.png`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);
        sprites.set(id, { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data });
      } catch {
        // No picture for this sword: it keeps its block model.
      }
    }),
  );
}

const relics = new Map<string, Sprite>();

/** Load the relic pictures. A relic without one is shown as a plain block instead. */
/** Relics modelled in the round, cut coarser than swords: they are small on the body. */
const relicModels = new Map<string, THREE.InstancedMesh>();
const RELIC_BLOCKS = 17;
/**
 * The same relics cut finer, for showing one large on a card: worn on a fighter a relic is a
 * few blocks across and only has to be a shape, but held up to be looked at it has to be the thing.
 */
const relicIcons = new Map<string, THREE.InstancedMesh>();
const ICON_BLOCKS = 26;
/** Worn on the back, so their best side faces behind. */
const FACES_BACK = new Set(['bramble', 'stormjar', 'powderkeg', 'behemoth', 'burning', 'ricochet']);

export async function loadRelicArt(ids: readonly string[]): Promise<void> {
  await Promise.all(
    ids.map(async (id) => {
      try {
        const tris = await loadTriangles(`/art/models/relics/${id}.glb`);
        relicModels.set(id, cutTriangles(tris, RELIC_BLOCKS, 6));
        relicIcons.set(id, cutTriangles(tris, ICON_BLOCKS, 8, 2));
      } catch {
        // No model for this relic: it keeps its picture.
      }
    }),
  );
  await Promise.all(
    ids.map(async (id) => {
      try {
        const img = new Image();
        img.src = `/art/relics/${id}.png`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);
        relics.set(id, { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data });
      } catch {
        // No picture yet.
      }
    }),
  );
}

/**
 * A relic as a small solid made from its picture, to be fixed to a fighter's body. It
 * stands in the y-z plane facing +x (forward), centred, `tall` world units high, a few
 * units thick.
 */
export function buildRelicArt(id: string, tall: number, icon = false): THREE.Object3D | null {
  const cut = (icon ? relicIcons.get(id) : undefined) ?? relicModels.get(id);
  if (cut) {
    const mesh = cut.clone();
    mesh.scale.setScalar(tall / Math.max(...(cut.userData.dim as number[])));
    // The model's front is its +z; the fighter looks along +x.
    mesh.rotation.y = FACES_BACK.has(id) ? -Math.PI / 2 : Math.PI / 2;
    mesh.frustumCulled = false;
    const held = new THREE.Group();
    held.add(mesh);
    return held;
  }
  const sprite = relics.get(id);
  if (!sprite) return null;
  const { w, h, data } = sprite;
  const px: [number, number, number, number, number][] = [];
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (data[k + 3] < 128) continue;
      px.push([x, y, data[k] / 255, data[k + 1] / 255, data[k + 2] / 255]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  if (px.length === 0) return null;
  const size = tall / Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), px.length);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  px.forEach(([x, y, r, g, b], i) => {
    m.makeScale(Math.max(3, size * 1.6), size * 1.04, size * 1.04);
    m.setPosition(0, ((y0 + y1) / 2 - y) * size, (x - (x0 + x1) / 2) * size);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, colour.setRGB(r, g, b, THREE.SRGBColorSpace));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

export function hasSwordArt(id: string): boolean {
  if (models.has(id)) return true;
  return sprites.has(id);
}

/**
 * The sword as a mesh in the blade's own space: +x runs from the hand to the tip over one
 * unit (the rig stretches that to the sword's reach), z is across the blade, y its thickness.
 */
export function buildSwordArt(id: string): THREE.Mesh | null {
  const modelled = buildSwordModel(id);
  if (modelled) return modelled;
  const sprite = sprites.get(id);
  if (!sprite) return null;
  const { w, h, data } = sprite;
  const px: { u: number; v: number; r: number; g: number; b: number }[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (data[k + 3] < 128) continue;
      // u up the picture, v across it.
      px.push({ u: h - 1 - y, v: x, r: data[k] / 255, g: data[k + 1] / 255, b: data[k + 2] / 255 });
    }
  }
  if (px.length === 0) return null;

  if (DIAGONAL.has(id)) {
    // Stand it upright: turn the picture so its long axis runs straight up, handle end down.
    let mu = 0, mv = 0;
    for (const p of px) { mu += p.u; mv += p.v; }
    mu /= px.length;
    mv /= px.length;
    let suu = 0, svv = 0, suv = 0;
    for (const p of px) { suu += (p.u - mu) ** 2; svv += (p.v - mv) ** 2; suv += (p.u - mu) * (p.v - mv); }
    let ang = 0.5 * Math.atan2(2 * suv, suu - svv); // angle of the long axis from "up"
    // Of the two ends of that axis, the handle is the one lower in the picture: keep "up" pointing away from it.
    if (Math.cos(ang) < 0) ang += Math.PI;
    const c = Math.cos(ang), s = Math.sin(ang);
    for (const p of px) {
      const du = p.u - mu, dv = p.v - mv;
      p.u = du * c + dv * s;
      p.v = -du * s + dv * c;
    }
  }

  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of px) { u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v); }
  const tall = u1 - u0 + 1;
  const mid = (v0 + v1) / 2;
  const step = (1 + HANDLE) / tall; // one pixel, as a fraction of the blade's length

  const unit = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.InstancedMesh(unit, material, px.length);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  px.forEach((p, i) => {
    // A touch of overlap along the blade hides the seams between pixels when it is stretched.
    m.makeScale(step * 1.08, THICK, PIXEL * 1.04);
    m.setPosition(-HANDLE + (p.u - u0 + 0.5) * step, 0, (p.v - mid) * PIXEL);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, colour.setRGB(p.r, p.g, p.b, THREE.SRGBColorSpace));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** A loaded sword picture's raw pixels, for anything else that wants to build from it. */
export function getSwordSprite(id: string): { w: number; h: number; data: Uint8ClampedArray } | undefined {
  return sprites.get(id);
}
