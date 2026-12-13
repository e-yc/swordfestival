/**
 * Experiments in turning a flat sprite into a solid. Each takes the same picture and
 * answers the same question a different way: what is this thing like on the sides the
 * picture does not show?
 *
 *   slab     every pixel pushed back the same distance: a cut-out with thickness
 *   pillow   thick in the middle, thin at the edges: the outline is kept, the body rounds off
 *   lathe    the picture spun about its centre line: right for anything round (a log, a candle)
 *   cross    two slabs at right angles: reads from every side with no guesswork
 *
 * All are built from small blocks in the picture's own colours, one unit to the pixel,
 * standing upright and centred on the vertical axis.
 */
import * as THREE from 'three';

export type Method = 'slab' | 'pillow' | 'lathe' | 'cross';
export const METHODS: { id: Method; name: string; note: string }[] = [
  { id: 'slab', name: 'Slab', note: 'Every pixel pushed back the same depth. What the game uses now.' },
  { id: 'pillow', name: 'Pillow', note: 'Thick in the middle, thinning to the outline, so the body rounds off.' },
  { id: 'lathe', name: 'Lathe', note: 'The picture spun about its centre line. For round things.' },
  { id: 'cross', name: 'Cross', note: 'Two slabs at right angles, so it reads from every side.' },
];

interface Sprite { w: number; h: number; data: Uint8ClampedArray }
interface Block { x: number; y: number; z: number; sx: number; sy: number; sz: number; r: number; g: number; b: number }

export function buildSolid(sprite: Sprite, method: Method): THREE.InstancedMesh {
  const { w, h, data } = sprite;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] >= 128;
  const rgb = (x: number, y: number): [number, number, number] => {
    const k = (y * w + x) * 4;
    return [data[k] / 255, data[k + 1] / 255, data[k + 2] / 255];
  };
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const blocks: Block[] = [];
  const put = (x: number, y: number, z: number, sx: number, sz: number, c: [number, number, number]) =>
    blocks.push({ x: x - cx, y: cy - y, z, sx, sy: 1, sz, r: c[0], g: c[1], b: c[2] });

  if (method === 'slab' || method === 'cross') {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!solid(x, y)) continue;
        put(x, y, 0, 1, 3, rgb(x, y));
        // The second slab is the same picture turned a quarter turn about the centre line.
        if (method === 'cross') blocks.push({ x: 0, y: cy - y, z: x - cx, sx: 3, sy: 1, sz: 1, r: rgb(x, y)[0], g: rgb(x, y)[1], b: rgb(x, y)[2] });
      }
    }
  } else if (method === 'pillow') {
    // How far each pixel is from the outline (a chamfer distance, two passes), turned into depth.
    const dist = new Float32Array(w * h).fill(0);
    const at = (x: number, y: number) => (solid(x, y) ? dist[y * w + x] : 0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid(x, y)) dist[y * w + x] = Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4, at(x + 1, y - 1) + 1.4);
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) if (solid(x, y)) dist[y * w + x] = Math.min(dist[y * w + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4, at(x - 1, y + 1) + 1.4);
    let far = 1;
    for (const d of dist) far = Math.max(far, d);
    // A round profile: depth follows a circle's arc from the edge to the deepest point.
    const depth = Math.min(9, far * 0.9);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!solid(x, y)) continue;
        const t = Math.min(1, dist[y * w + x] / far);
        put(x, y, 0, 1, 1.5 + 2 * depth * Math.sqrt(1 - (1 - t) ** 2), rgb(x, y));
      }
    }
  } else {
    // Lathe: each row becomes a ring as wide as that row, coloured by looking straight at the picture.
    const axis = Math.round(cx);
    let prev = 0;
    for (let y = y0; y <= y1; y++) {
      let lo = w, hi = -1;
      for (let x = x0; x <= x1; x++) if (solid(x, y)) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      if (hi < 0) { prev = 0; continue; }
      const rad = Math.max(0.5, Math.max(axis - lo, hi - axis) + 0.5);
      let next = 0;
      for (let x = x0; x <= x1; x++) if (solid(x, y + 1)) next = Math.max(next, Math.abs(x - axis) + 0.5);
      // Where the shape steps in or out, fill the ledge so it is not hollow from above or below.
      const inner = Math.max(0.5, Math.min(rad, Math.min(prev || rad, next || 0.5)));
      for (let rr = rad; rr >= inner - 0.01; rr -= 1) {
        const steps = Math.max(6, Math.ceil(2 * Math.PI * rr));
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          // Colour: the pixel this point would cover seen from the front, pulled in to the nearest drawn one.
          let px = Math.round(axis + Math.sin(a) * rr);
          // Keep off the drawn outline at either end of the row, or the sides of the solid come out black.
          const inset = hi - lo >= 5 ? 1.6 : 0;
          px = Math.round(Math.min(hi - inset, Math.max(lo + inset, px)));
          while (!solid(px, y) && px !== axis) px += px > axis ? -1 : 1;
          const c = solid(px, y) ? rgb(px, y) : rgb(lo, y);
          blocks.push({ x: Math.sin(a) * rr + (axis - cx), y: cy - y, z: Math.cos(a) * rr, sx: 1.15, sy: 1, sz: 1.15, r: c[0], g: c[1], b: c[2] });
        }
      }
      prev = rad;
    }
  }

  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), blocks.length);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  blocks.forEach((b, i) => {
    m.makeScale(b.sx * 1.02, b.sy * 1.02, b.sz);
    m.setPosition(b.x, b.y, b.z);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, colour.setRGB(b.r, b.g, b.b, THREE.SRGBColorSpace));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.userData.blocks = blocks.length;
  return mesh;
}
