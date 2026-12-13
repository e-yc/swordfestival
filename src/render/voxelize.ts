/**
 * Cuts a textured mesh into coloured blocks, so a generated model ends up in the same
 * blocky language as the fighters. A grid is laid over the model; a cell is kept when its
 * centre is inside the mesh (a ray from it crosses the surface an odd number of times, on
 * two of three axes to forgive small holes), and takes the texture colour of the nearest
 * surface point.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

interface Tri { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; ua: THREE.Vector2; ub: THREE.Vector2; uc: THREE.Vector2; tex: Tex | null; tint: THREE.Color; part: number }
interface Tex { w: number; h: number; data: Uint8ClampedArray }

function readTexture(map: THREE.Texture | null): Tex | null {
  const img = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = Math.min(1024, img.width);
  c.height = Math.min(1024, img.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, c.width, c.height);
  return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
}

export async function loadTriangles(url: string): Promise<Tri[]> {
  return [...(await loadParts(url, () => 'all')).values()].flat();
}

/**
 * The same, sorted into named groups: `groupOf` is asked for each mesh which group it belongs
 * to (or null to leave it out). Used for a jointed figure, whose parts are cut separately.
 */
export async function loadParts(url: string, groupOf: (mesh: THREE.Mesh) => string | null): Promise<Map<string, Tri[]>> {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const groups = new Map<string, Tri[]>();
  const cache = new Map<THREE.Texture, Tex | null>();
  // A model built from several solids that overlap (an eye sunk into a head) has to be tested
  // one solid at a time. A solid split by material arrives as several pieces of one mesh.
  const parts = new Map<string, number>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const group = groupOf(mesh);
    if (group === null) return;
    if (!groups.has(group)) groups.set(group, []);
    const tris = groups.get(group)!;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const map = mat.map ?? null;
    if (map && !cache.has(map)) cache.set(map, readTexture(map));
    const tex = map ? cache.get(map)! : null;
    const pos = mesh.geometry.getAttribute('position');
    const uv = mesh.geometry.getAttribute('uv');
    const idx = mesh.geometry.getIndex();
    const n = idx ? idx.count : pos.count;
    // The loader records which glTF mesh each piece came from; pieces of one mesh are one solid.
    const from = gltf.parser.associations.get(mesh) as { meshes?: number } | undefined;
    const key = from?.meshes !== undefined ? `${from.meshes}/${mesh.parent?.uuid}` : mesh.uuid;
    if (!parts.has(key)) parts.set(key, parts.size);
    const part = parts.get(key)!;
    const v = (k: number) => new THREE.Vector3().fromBufferAttribute(pos as THREE.BufferAttribute, idx ? idx.getX(k) : k).applyMatrix4(mesh.matrixWorld);
    const t = (k: number) => (uv ? new THREE.Vector2().fromBufferAttribute(uv as THREE.BufferAttribute, idx ? idx.getX(k) : k) : new THREE.Vector2());
    for (let k = 0; k < n; k += 3) tris.push({ a: v(k), b: v(k + 1), c: v(k + 2), ua: t(k), ub: t(k + 1), uc: t(k + 2), tex, tint: mat.color, part });
  });
  return groups;
}

/**
 * Blocks along the model's longest side: fewer is chunkier. Or give `size`, the edge of one
 * block in the model's own units, to cut several parts of one figure to the same grain.
 * The result is centred on its own middle, one unit to the block; userData.centre says where
 * that middle was in the model, and userData.step how big a block was.
 */
export function voxelize(tris: Tri[], cells: number, size?: number): THREE.InstancedMesh {
  const box = new THREE.Box3();
  for (const t of tris) box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
  const extent = box.getSize(new THREE.Vector3());
  const step = size ?? Math.max(extent.x, extent.y, extent.z) / cells;
  const dim = [0, 1, 2].map((k) => Math.max(1, Math.ceil(extent.getComponent(k) / step)));
  const min = box.getCenter(new THREE.Vector3()).sub(new THREE.Vector3(dim[0], dim[1], dim[2]).multiplyScalar(step / 2));
  // Nudge the grid off-centre by a hair. Hand-built models are symmetrical, so rays through cell
  // centres would otherwise run exactly along edges and corners, and get counted twice or not at all.
  min.add(new THREE.Vector3(0.00713, 0.00397, 0.00571).multiplyScalar(step));
  const [nx, ny, nz] = dim;
  // For each axis, cross every column of the grid with every triangle once and flip parity past each hit.
  const votes = new Uint8Array(nx * ny * nz);
  const nearest = new Int32Array(nx * ny * nz).fill(-1);
  const nearD = new Float32Array(nx * ny * nz).fill(Infinity);
  const at = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  const odd = new Set<number>();
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const w = (axis + 2) % 3;
    const hits: number[][] = Array.from({ length: dim[u] * dim[w] }, () => []);
    const hitTri: number[][] = Array.from({ length: dim[u] * dim[w] }, () => []);
    tris.forEach((t, ti) => {
      const p = [t.a, t.b, t.c].map((q) => [q.getComponent(u), q.getComponent(w), q.getComponent(axis)]);
      const lo = (k: number) => Math.min(p[0][k], p[1][k], p[2][k]);
      const hi = (k: number) => Math.max(p[0][k], p[1][k], p[2][k]);
      const u0 = Math.max(0, Math.floor((lo(0) - min.getComponent(u)) / step - 0.5));
      const u1 = Math.min(dim[u] - 1, Math.ceil((hi(0) - min.getComponent(u)) / step - 0.5));
      const w0 = Math.max(0, Math.floor((lo(1) - min.getComponent(w)) / step - 0.5));
      const w1 = Math.min(dim[w] - 1, Math.ceil((hi(1) - min.getComponent(w)) / step - 0.5));
      const den = (p[1][1] - p[2][1]) * (p[0][0] - p[2][0]) + (p[2][0] - p[1][0]) * (p[0][1] - p[2][1]);
      if (Math.abs(den) < 1e-12) return;
      for (let iu = u0; iu <= u1; iu++) {
        for (let iw = w0; iw <= w1; iw++) {
          const x = min.getComponent(u) + (iu + 0.5) * step;
          const y = min.getComponent(w) + (iw + 0.5) * step;
          const l0 = ((p[1][1] - p[2][1]) * (x - p[2][0]) + (p[2][0] - p[1][0]) * (y - p[2][1])) / den;
          const l1 = ((p[2][1] - p[0][1]) * (x - p[2][0]) + (p[0][0] - p[2][0]) * (y - p[2][1])) / den;
          const l2 = 1 - l0 - l1;
          if (l0 < 0 || l1 < 0 || l2 < 0) continue;
          hits[iu * dim[w] + iw].push(l0 * p[0][2] + l1 * p[1][2] + l2 * p[2][2]);
          hitTri[iu * dim[w] + iw].push(ti);
        }
      }
    });
    for (let iu = 0; iu < dim[u]; iu++) {
      for (let iw = 0; iw < dim[w]; iw++) {
        const col = hits[iu * dim[w] + iw];
        if (col.length === 0) continue;
        for (let ia = 0; ia < dim[axis]; ia++) {
          const z = min.getComponent(axis) + (ia + 0.5) * step;
          odd.clear();
          const ijk = [0, 0, 0];
          ijk[axis] = ia; ijk[u] = iu; ijk[w] = iw;
          const cell = at(ijk[0], ijk[1], ijk[2]);
          for (let h = 0; h < col.length; h++) {
            const part = tris[hitTri[iu * dim[w] + iw][h]].part;
            if (col[h] > z) odd.has(part) ? odd.delete(part) : odd.add(part);
            const d = Math.abs(col[h] - z);
            if (d < nearD[cell]) { nearD[cell] = d; nearest[cell] = hitTri[iu * dim[w] + iw][h]; }
          }
          if (odd.size > 0) votes[cell]++;
        }
      }
    }
  }
  const sample = (ti: number, p: THREE.Vector3, out: THREE.Color) => {
    const t = tris[ti];
    if (!t.tex) return out.copy(t.tint);
    const bary = THREE.Triangle.getBarycoord(new THREE.Triangle(t.a, t.b, t.c).closestPointToPoint(p, new THREE.Vector3()), t.a, t.b, t.c, new THREE.Vector3());
    if (!bary) return out.copy(t.tint);
    const s = t.ua.x * bary.x + t.ub.x * bary.y + t.uc.x * bary.z;
    const v = t.ua.y * bary.x + t.ub.y * bary.y + t.uc.y * bary.z;
    const px = Math.min(t.tex.w - 1, Math.max(0, Math.floor((s - Math.floor(s)) * t.tex.w)));
    const py = Math.min(t.tex.h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * t.tex.h)));
    const k = (py * t.tex.w + px) * 4;
    return out.setRGB(t.tex.data[k] / 255, t.tex.data[k + 1] / 255, t.tex.data[k + 2] / 255, THREE.SRGBColorSpace);
  };
  const keep: number[] = [];
  const inside = (i: number, j: number, k: number) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && votes[at(i, j, k)] >= 2;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
    if (!inside(i, j, k)) continue;
    // Buried blocks are never seen: leave them out.
    if (inside(i - 1, j, k) && inside(i + 1, j, k) && inside(i, j - 1, k) && inside(i, j + 1, k) && inside(i, j, k - 1) && inside(i, j, k + 1)) continue;
    keep.push(i, j, k);
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), keep.length / 3);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  const p = new THREE.Vector3();
  for (let n = 0; n < keep.length; n += 3) {
    const [i, j, k] = [keep[n], keep[n + 1], keep[n + 2]];
    p.set(min.x + (i + 0.5) * step, min.y + (j + 0.5) * step, min.z + (k + 0.5) * step);
    m.makeTranslation(i - nx / 2 + 0.5, j - ny / 2 + 0.5, k - nz / 2 + 0.5);
    mesh.setMatrixAt(n / 3, m);
    const ti = nearest[at(i, j, k)];
    mesh.setColorAt(n / 3, ti >= 0 ? sample(ti, p, colour) : colour.set(0x888888));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  // How much each block faces a light from the upper front-left, from which of its sides are open.
  // For drawing the model unlit with its form painted in.
  const facing = new Float32Array(keep.length / 3);
  const sun = new THREE.Vector3(0.45, 0.6, 0.66).normalize();
  const open = new THREE.Vector3();
  for (let n = 0; n < keep.length; n += 3) {
    const [i, j, k] = [keep[n], keep[n + 1], keep[n + 2]];
    open.set(+!inside(i + 1, j, k) - +!inside(i - 1, j, k), +!inside(i, j + 1, k) - +!inside(i, j - 1, k), +!inside(i, j, k + 1) - +!inside(i, j, k - 1));
    facing[n / 3] = open.lengthSq() > 0 ? open.normalize().dot(sun) : 0;
  }
  mesh.userData.facing = facing;
  // Which cells are solid at all, buried ones included, and which were kept: for cutting coarser from this.
  mesh.userData.solid = Uint8Array.from(votes, (v) => +(v >= 2));
  mesh.userData.keep = keep;
  mesh.userData.min = min.clone();
  mesh.userData.blocks = keep.length / 3;
  mesh.userData.dim = dim;
  mesh.userData.step = step;
  mesh.userData.centre = min.clone().add(new THREE.Vector3(nx, ny, nz).multiplyScalar(step / 2));
  return mesh;
}

/**
 * The same model in far fewer, bigger blocks, and in a handful of flat colours: a shape you
 * read at a glance, not a scan of the model.
 *
 * Cutting a model straight into big blocks loses everything thinner than a block, and gives
 * each block whatever colour happened to be nearest its centre. So the model is cut fine
 * first, and each big block is decided from the `fine`³ small ones inside it: it is there if
 * enough of them are solid (`fill`, low enough that a thin blade or a stalk survives), and
 * takes the colour most of its visible small blocks have, after every colour in the model
 * has been rounded to one of `colours`.
 */
export function chunky(tris: Tri[], cells: number, opts: { fine?: number; fill?: number; colours?: number } = {}): THREE.InstancedMesh {
  const K = opts.fine ?? 3;
  const fill = opts.fill ?? 0.24;
  const src = voxelize(tris, cells * K);
  const [fx, fy, fz] = src.userData.dim as number[];
  const solid = src.userData.solid as Uint8Array;
  const kept = src.userData.keep as number[];
  const fineAt = (i: number, j: number, k: number) => (i * fy + j) * fz + k;

  // Round the model's colours to a short palette: start from colours spread from dark to
  // light, then move each to the middle of the blocks nearest it, a few times over.
  const n = kept.length / 3;
  const cols = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let b = 0; b < n; b++) {
    src.getColorAt(b, c);
    cols.set([c.r, c.g, c.b], b * 3);
  }
  const want = Math.max(2, Math.min(opts.colours ?? 7, n));
  const order = Array.from({ length: n }, (_, b) => b).sort((p, q) => cols[p * 3] + cols[p * 3 + 1] + cols[p * 3 + 2] - (cols[q * 3] + cols[q * 3 + 1] + cols[q * 3 + 2]));
  const palette = new Float32Array(want * 3);
  for (let q = 0; q < want; q++) {
    const b = order[Math.min(n - 1, Math.floor(((q + 0.5) / want) * n))];
    palette.set(cols.subarray(b * 3, b * 3 + 3), q * 3);
  }
  const which = new Uint8Array(n);
  for (let round = 0; round < 8; round++) {
    const sum = new Float32Array(want * 4);
    for (let b = 0; b < n; b++) {
      let best = 0;
      let bestD = Infinity;
      for (let q = 0; q < want; q++) {
        const d = (cols[b * 3] - palette[q * 3]) ** 2 + (cols[b * 3 + 1] - palette[q * 3 + 1]) ** 2 + (cols[b * 3 + 2] - palette[q * 3 + 2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = q;
        }
      }
      which[b] = best;
      sum[best * 4] += cols[b * 3];
      sum[best * 4 + 1] += cols[b * 3 + 1];
      sum[best * 4 + 2] += cols[b * 3 + 2];
      sum[best * 4 + 3]++;
    }
    for (let q = 0; q < want; q++) if (sum[q * 4 + 3] > 0) for (let k = 0; k < 3; k++) palette[q * 3 + k] = sum[q * 4 + k] / sum[q * 4 + 3];
  }

  // Gather the small blocks into big ones.
  const dim = [Math.ceil(fx / K), Math.ceil(fy / K), Math.ceil(fz / K)];
  const [nx, ny, nz] = dim;
  const at = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  const full = new Uint16Array(nx * ny * nz);
  for (let i = 0; i < fx; i++) for (let j = 0; j < fy; j++) for (let k = 0; k < fz; k++) {
    if (solid[fineAt(i, j, k)]) full[at(Math.floor(i / K), Math.floor(j / K), Math.floor(k / K))]++;
  }
  const tally = new Uint16Array(nx * ny * nz * want);
  for (let b = 0; b < n; b++) tally[at(Math.floor(kept[b * 3] / K), Math.floor(kept[b * 3 + 1] / K), Math.floor(kept[b * 3 + 2] / K)) * want + which[b]]++;
  const need = Math.max(1, Math.round(fill * K * K * K));
  const inside = (i: number, j: number, k: number) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && full[at(i, j, k)] >= need;
  const shown: number[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
    if (!inside(i, j, k)) continue;
    if (inside(i - 1, j, k) && inside(i + 1, j, k) && inside(i, j - 1, k) && inside(i, j + 1, k) && inside(i, j, k - 1) && inside(i, j, k + 1)) continue;
    shown.push(i, j, k);
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), shown.length / 3);
  const m = new THREE.Matrix4();
  const facing = new Float32Array(shown.length / 3);
  const sun = new THREE.Vector3(0.45, 0.6, 0.66).normalize();
  const open = new THREE.Vector3();
  // A big block with no visible small block of its own (it is all interior at the fine cut) borrows from a neighbour.
  const colourOf = (i: number, j: number, k: number): number => {
    let best = -1;
    let bestN = 0;
    for (let q = 0; q < want; q++) {
      const t = tally[at(i, j, k) * want + q];
      if (t > bestN) {
        bestN = t;
        best = q;
      }
    }
    return best;
  };
  for (let b = 0; b < shown.length; b += 3) {
    const [i, j, k] = [shown[b], shown[b + 1], shown[b + 2]];
    m.makeTranslation(i - nx / 2 + 0.5, j - ny / 2 + 0.5, k - nz / 2 + 0.5);
    mesh.setMatrixAt(b / 3, m);
    let q = colourOf(i, j, k);
    for (let r = 1; q < 0 && r <= 2; r++) {
      for (let di = -r; di <= r && q < 0; di++) for (let dj = -r; dj <= r && q < 0; dj++) for (let dk = -r; dk <= r && q < 0; dk++) {
        const [a, e, g] = [i + di, j + dj, k + dk];
        if (a >= 0 && e >= 0 && g >= 0 && a < nx && e < ny && g < nz) q = colourOf(a, e, g);
      }
    }
    if (q < 0) q = 0;
    mesh.setColorAt(b / 3, c.setRGB(palette[q * 3], palette[q * 3 + 1], palette[q * 3 + 2]));
    open.set(+!inside(i + 1, j, k) - +!inside(i - 1, j, k), +!inside(i, j + 1, k) - +!inside(i, j - 1, k), +!inside(i, j, k + 1) - +!inside(i, j, k - 1));
    facing[b / 3] = open.lengthSq() > 0 ? open.normalize().dot(sun) : 0;
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const step = (src.userData.step as number) * K;
  mesh.userData.facing = facing;
  mesh.userData.blocks = shown.length / 3;
  mesh.userData.dim = dim;
  mesh.userData.step = step;
  mesh.userData.centre = (src.userData.min as THREE.Vector3).clone().add(new THREE.Vector3(nx, ny, nz).multiplyScalar(step / 2));
  src.geometry.dispose();
  (src.material as THREE.Material).dispose();
  return mesh;
}
