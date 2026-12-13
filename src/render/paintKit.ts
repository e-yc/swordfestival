/**
 * Painted blocks: the building material for the fighters.
 *
 * Each face of a block carries a hand-painted texture (a light-to-dark wash, loose brush
 * strokes, a worn rim), and each face is given its own tone the way an illustrator would
 * shade a cube. Nothing here depends on scene lighting, so a figure looks the same from
 * above, from below and in a close-up. Every block also wears a soft dark outline.
 */
import * as THREE from 'three';
import { Rng } from '../sim/rng';

const OUTLINE = 0x2a1b1c;
const col = (c: number) => new THREE.Color(c);
const hex = (c: THREE.Color) => `#${c.getHexString()}`;

export const shade = (c: number, k: number) => col(c).multiplyScalar(k).getHex();
export const tint = (c: number, k: number) => col(c).lerp(col(0xffffff), k).getHex();
export const turnHue = (c: number, by: number, s = 0, l = 0) => col(c).offsetHSL(by, s, l).getHex();
/** Push a colour to full saturation at a set lightness: for details that should read as lit. */
export const neon = (c: number, l = 0.6) => {
  const hsl = { h: 0, s: 0, l: 0 };
  col(c).getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, 1, l).getHex();
};

const textures = new Map<number, THREE.Texture>();

/** A painted panel in one colour. Cached: the same colour always gets the same panel. */
function paintTexture(color: number): THREE.Texture {
  const hit = textures.get(color);
  if (hit) return hit;
  const S = 96;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d')!;
  const base = col(color);
  const rng = new Rng(color ^ 0x51ed);
  ctx.fillStyle = hex(base);
  ctx.fillRect(0, 0, S, S);
  const wash = ctx.createLinearGradient(0, 0, S * 0.3, S);
  wash.addColorStop(0, hex(base.clone().lerp(col(0xfff1cf), 0.3)));
  wash.addColorStop(0.55, hex(base));
  wash.addColorStop(1, hex(base.clone().multiplyScalar(0.62).offsetHSL(-0.03, 0.05, 0)));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, S, S);
  // A few quiet strokes: enough to look painted, not enough to look busy.
  for (let i = 0; i < 8; i++) {
    const lighter = rng.next() < 0.5;
    ctx.save();
    ctx.translate(rng.range(0, S), rng.range(0, S));
    ctx.rotate(rng.range(-0.5, 0.5));
    ctx.globalAlpha = rng.range(0.05, 0.12);
    ctx.fillStyle = hex(lighter ? base.clone().lerp(col(0xffffff), 0.5) : base.clone().multiplyScalar(0.55));
    ctx.fillRect(-rng.range(14, 34), -rng.range(2, 5), rng.range(28, 68), rng.range(4, 10));
    ctx.restore();
  }
  // Worn rim: dark in the low corner, a chalky highlight on the high one.
  ctx.globalAlpha = 0.4;
  ctx.strokeStyle = hex(base.clone().multiplyScalar(0.4));
  ctx.lineWidth = 7;
  ctx.strokeRect(2, 2, S - 4, S - 4);
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = hex(base.clone().lerp(col(0xfff6dc), 0.6));
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(4, S - 6);
  ctx.lineTo(4, 4);
  ctx.lineTo(S - 6, 4);
  ctx.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  textures.set(color, t);
  return t;
}

// Tone for each face of a block, in three.js face order: +x, -x, top, bottom, +z, -z.
// `front` says which of those the figure's front is, so that face gets the true colour.
const TONES_FRONT_Z = [0.84, 0.72, 1.12, 0.52, 1.0, 0.64];
const TONES_FRONT_X = [1.0, 0.64, 1.12, 0.52, 0.72, 0.84];

export interface PaintKit {
  /** Where new blocks go. Point it at a sub-group to build a part that can be posed. */
  cur: THREE.Object3D;
  /** A painted, outlined block. */
  b: (w: number, h: number, d: number, color: number, x?: number, y?: number, z?: number) => THREE.Mesh;
  /** A flat, unpainted block: for eyes, lights and other marks. */
  flat: (w: number, h: number, d: number, color: number, x?: number, y?: number, z?: number) => THREE.Mesh;
  /** Every painted material this kit has made, for flashing the whole figure at once. */
  materials: () => THREE.MeshBasicMaterial[];
}

/**
 * A kit builds one figure. Materials are shared within the kit (one set per colour) but
 * never between kits, so one fighter can flash without lighting up the other.
 */
export function paintKit(front: 'x' | 'z'): PaintKit {
  const tones = front === 'x' ? TONES_FRONT_X : TONES_FRONT_Z;
  const made = new Map<number, THREE.MeshBasicMaterial[]>();
  const shell = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide });
  const faces = (color: number) => {
    let m = made.get(color);
    if (!m) {
      m = tones.map((k) => {
        const mat = new THREE.MeshBasicMaterial({ map: paintTexture(shade(color, k)) });
        mat.userData.sharedMap = true; // the texture cache owns the map
        return mat;
      });
      made.set(color, m);
    }
    return m;
  };
  const k: PaintKit = {
    cur: new THREE.Group(),
    b: (w, h, d, color, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), faces(color));
      m.position.set(x, y, z);
      m.castShadow = true;
      const t = 2.4;
      const o = new THREE.Mesh(m.geometry, shell);
      o.scale.set((w + t * 2) / w, (h + t * 2) / h, (d + t * 2) / d);
      o.userData.outline = true;
      m.add(o);
      k.cur.add(m);
      return m;
    },
    flat: (w, h, d, color, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color }));
      m.position.set(x, y, z);
      k.cur.add(m);
      return m;
    },
    materials: () => [...made.values()].flat(),
  };
  return k;
}
