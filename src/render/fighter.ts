/**
 * The fighter: a blocky, hand-painted human with a slightly oversized head, tall eyes
 * and a little blush. The costume is deliberately plain: a tunic in the fighter's own colour,
 * trousers, boots. What tells one fighter from another is a short list of big, simple
 * things: the hat, the hair, one mark on the chest, one extra, and the face.
 *
 * Built facing +x, y up, +z to its right, as a rig: body at the hip, then an upper group
 * that twists, a head, two arms hung from the shoulders and two legs from the hips.
 */
import * as THREE from 'three';
import { Rng, hashString } from '../sim/rng';
import { neon, paintKit, shade, turnHue } from './paintKit';

const TROUSERS = 0x3d3759;
const LEATHER = 0x8a5a3a;
const IRON = 0x9097a2;
const STRAW = 0xe2c486;
const CREAM = 0xf4ead2;
const VOID = 0x17121f;
const BLUSH = 0xf08a8a;

export const HATS = [
  'brim', 'straw', 'cap', 'kettle helm', 'bandana', 'tall hat', 'beret', 'none',
  // Animal hats: the same plain fighter, with something daft and charming on its head.
  'cat ears', 'fox ears', 'bunny ears', 'frog hat', 'fish hat', 'chick hat',
  // Hoods: plain, or an animal with the fighter's face looking out of it.
  'hood', 'cat hood', 'fox hood', 'bunny hood', 'bear hood', 'frog hood', 'shark hood',
] as const;
/** Hats that wrap the whole head, hiding the hair at the sides and back. */
const HOODED = new Set<string>(['hood', 'cat hood', 'fox hood', 'bunny hood', 'bear hood', 'frog hood', 'shark hood', 'fish hat']);
/** Hats that leave the top of the head showing, so hair is drawn there. */
const OPEN_TOPPED = new Set<string>(['none', 'bandana', 'cat ears', 'fox ears', 'bunny ears']);
export const HAIRS = ['short', 'bob', 'ponytail'] as const;
export const MARKS = ['plain', 'stripe', 'spot', 'diamond', 'sash'] as const;
export const EXTRAS = ['none', 'scarf', 'cape', 'half-cape', 'shoulder plate'] as const;
export const FACES = ['bright', 'stern', 'content', 'eyepatch'] as const;

const HAIR_COLOURS = [0x2c2226, 0x6a4630, 0xf4efe4, 0xb5532f, 0x27324f, 0xd9a441];
const SKIN_TONES = [0xf0c8a0, 0xe6b088, 0xc98d5f, 0x99623f];

export interface FighterLook {
  color: number;
  /** Shoulder and hip width: heavy blades make broad fighters. */
  wide: number;
  hat: (typeof HATS)[number];
  hair: (typeof HAIRS)[number];
  hairColour: number;
  skin: number;
  /** One simple mark on the chest. */
  mark: (typeof MARKS)[number];
  /** One extra piece, at most. */
  extra: (typeof EXTRAS)[number];
  face: (typeof FACES)[number];
}

/**
 * Choose a look for a blade. The blade leans on a couple of choices (heavy blades bring
 * width, a helm and an iron shoulder; quick ones a scarf; long ones a cape); the rest is
 * drawn from the blade's name, so it is the same in every fight. `free` skips the
 * leaning, to show the range of the kit.
 */
export function lookFor(def: { id: string; color: number; weight: number; spin: number; reach: number }, free = false): FighterLook {
  // Each choice is drawn on its own, so one says nothing about the next.
  const roll = (key: string): number => {
    const r = new Rng(hashString(`fighter|${def.id}|${key}`));
    r.next();
    r.next();
    return r.next();
  };
  const pick = <T,>(list: readonly T[], key: string): T => list[Math.floor(roll(key) * list.length)];
  const heft = Math.min(1, Math.max(0, (def.weight - 0.7) / 0.8));
  const quick = Math.min(1, Math.max(0, (def.spin - 4.6) / 1.8));
  const long = Math.min(1, Math.max(0, (def.reach - 135) / 35));
  const look: FighterLook = {
    color: def.color,
    wide: free ? 0.96 + roll('wide') * 0.28 : 0.98 + heft * 0.26,
    hat: pick(HATS, 'hat'),
    hair: pick(HAIRS, 'hair'),
    hairColour: pick(HAIR_COLOURS, 'hairColour'),
    skin: pick(SKIN_TONES, 'skin'),
    mark: pick(MARKS, 'mark'),
    extra: pick(EXTRAS, 'extra'),
    face: pick(FACES, 'face'),
  };
  if (!free) {
    if (heft > 0.7) {
      look.hat = 'kettle helm';
      look.extra = 'shoulder plate';
    } else if (quick > 0.8) look.extra = 'scarf';
    else if (long > 0.85) look.extra = 'cape';
  }
  return look;
}

/** A few words for each choice, for labelling a model sheet. */
export function describe(look: FighterLook): string {
  const bits: string[] = [look.hat === 'none' ? `${look.hair} hair, no hat` : look.hat];
  if (look.mark !== 'plain') bits.push(look.mark);
  if (look.extra !== 'none') bits.push(look.extra);
  bits.push(`${look.face} face`);
  return bits.join(', ');
}

export interface FighterParts {
  root: THREE.Group;
  body: THREE.Group;
  upper: THREE.Group;
  head: THREE.Group;
  armR: THREE.Group;
  armL: THREE.Group;
  wrist: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  /** The forearms and shins, hinged at the elbow and the knee. */
  elbowR: THREE.Group;
  elbowL: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  eyes: THREE.Object3D[];
  brows: THREE.Mesh[];
  mouth: THREE.Object3D;
  /** Painted materials, for flashing the figure when it is struck. */
  glow: THREE.MeshBasicMaterial[];
  /** Where streamers tie on, at the back of the neck. Null if this fighter wears no scarf. */
  tailAnchor: THREE.Object3D | null;
  /** Colour of the scarf and its streamers. */
  scarfColour: number;
  /** Colour for lit details: the tunic colour's opposite, pushed to neon. */
  light: number;
  mood: number;
  browY: number;
  /** Height of the hip joint above the ground when standing. */
  hip: number;
}

const HEAD = 1.2; // a fifth larger than life
const HIP = 72;
const NECK = 46; // above the hip

export function buildFighter(look: FighterLook, opts: { sword?: boolean } = {}): FighterParts {
  const k = paintKit('x');
  const w = look.wide;
  const cloth = look.color;
  const clothDeep = shade(look.color, 0.74);
  const scarfColour = turnHue(look.color, 0.5, -0.28, 0.06);
  const light = neon(turnHue(look.color, 0.5), 0.66);

  const root = new THREE.Group();
  const body = new THREE.Group();
  const upper = new THREE.Group();
  body.position.y = HIP;
  root.add(body);
  body.add(upper);

  /**
   * Blocks are described the way you would say them looking at the figure from the
   * front: how wide, how tall, how deep; then how far to its right, how high, how far
   * forward. `on` picks the part they belong to.
   */
  let on: THREE.Object3D = upper;
  const blk = (wide: number, tall: number, deep: number, color: number, right = 0, up = 0, fwd = 0) => {
    k.cur = on;
    return k.b(deep, tall, wide, color, fwd, up, right);
  };
  const mark = (wide: number, tall: number, color: number, right: number, up: number, fwd: number, deep = 2) => {
    k.cur = on;
    return k.flat(deep, tall, wide, color, fwd, up, right);
  };
  const part = (parent: THREE.Object3D, right: number, up: number, fwd = 0) => {
    const g = new THREE.Group();
    g.position.set(fwd, up, right);
    parent.add(g);
    return g;
  };

  // Legs: a thigh of trouser, then below the knee a short cuff and the boot.
  const KNEE = 36;
  const leg = (side: number) => {
    const g = part(body, side * 10 * w, 0);
    on = g;
    blk(16 * w, KNEE, 17, TROUSERS, 0, -KNEE / 2, 0);
    const shin = part(g, 0, -KNEE);
    on = shin;
    blk(15.5 * w, HIP - 30 - KNEE + 4, 16.5, TROUSERS, 0, -(HIP - 30 - KNEE) / 2 + 1, 0);
    blk(20 * w, 30, 24, LEATHER, 0, 15 - HIP + KNEE, 3);
    return { g, shin };
  };
  const { g: legR, shin: kneeR } = leg(1);
  const { g: legL, shin: kneeL } = leg(-1);

  // Tunic: one block in the fighter's colour, a darker skirt below the belt, one mark at most.
  on = upper;
  blk(42 * w, 34, 24, cloth, 0, 29, 0);
  blk(44 * w, 16, 26, clothDeep, 0, 4, 0);
  blk(44 * w, 6, 27, LEATHER, 0, 13, 0);
  if (look.mark === 'stripe') blk(10 * w, 34, 3, CREAM, 0, 29, 12);
  else if (look.mark === 'spot') blk(15, 15, 3, CREAM, 0, 31, 12);
  else if (look.mark === 'diamond') blk(14, 14, 3, CREAM, 0, 31, 12).rotation.x = Math.PI / 4;
  else if (look.mark === 'sash') blk(9, 50, 3, CREAM, 0, 29, 12).rotation.x = -0.75;

  // The one extra.
  if (look.extra === 'scarf') {
    blk(52 * w, 17, 42, scarfColour, 0, NECK + 1, 3);
    blk(15, 34, 8, scarfColour, 17 * w, NECK - 22, 19);
  } else if (look.extra === 'cape') {
    blk(48 * w, 40, 6, clothDeep, 0, NECK - 22, -15);
    blk(56 * w, 40, 6, clothDeep, 0, NECK - 60, -17);
  } else if (look.extra === 'half-cape') {
    const cx = -(22 * w + 9);
    blk(34, 12, 30, clothDeep, cx + 2, NECK - 5, 0);
    blk(32, 40, 6, clothDeep, cx, NECK - 30, -13);
    blk(20, 26, 6, clothDeep, cx - 4, NECK - 62, -14);
  }

  // Arms: an upper sleeve, then below the elbow the forearm and the hand.
  const ELBOW = 20;
  const arm = (side: number) => {
    const g = part(upper, side * (22 * w + 5), NECK - 8);
    on = g;
    blk(14 * w, ELBOW + 4, 15, cloth, 0, -ELBOW / 2 + 1, 0);
    if (look.extra === 'shoulder plate' && side === 1) blk(28 * w, 18, 26, IRON, 2, 6, 0);
    const fore = part(g, 0, -ELBOW);
    on = fore;
    blk(13.5 * w, 24, 14.5, cloth, 0, -10, 0);
    blk(15, 15, 15, look.skin, 0, -30, 0);
    return { g, fore };
  };
  const { g: armR, fore: elbowR } = arm(1);
  const { g: armL, fore: elbowL } = arm(-1);
  const wrist = part(elbowR, 0, -38);
  if (opts.sword) {
    // A stand-in blade for the model sheet. In a fight the renderer supplies the real one.
    on = elbowR;
    blk(22, 5, 7, LEATHER, 0, -41, 0);
    blk(8, 78, 4, 0xdfe6ee, 0, -82, 0);
    mark(2.5, 64, light, 0, -78, 0, 5);
  }

  // Head.
  const head = part(upper, 0, NECK);
  head.scale.setScalar(HEAD);
  on = head;
  const hy = 19;
  blk(36, 36, 34, look.skin, 0, hy, 0);
  const hair = look.hairColour;
  const bare = OPEN_TOPPED.has(look.hat);
  const hooded = HOODED.has(look.hat);
  blk(38, 8, 6, hair, 0, hy + 13, 15); // fringe
  blk(40, 28, 10, hair, 0, hy + 3, -15);
  if (bare) blk(40, 10, 38, hair, 0, hy + 20, -1);
  if (look.hair !== 'short' && !hooded) for (const s of [1, -1]) blk(6, 24, 26, hair, s * 19, hy + 1, -2);
  if (look.hair === 'ponytail' && !hooded) blk(10, 30, 10, hair, 0, hy - 4, -25);

  const top = hy + 18; // crown of the head
  const hoodTop = hy + 26.5;
  const rim = 23.6; // just proud of the hood's brow
  const cowled = look.extra !== 'scarf';
  /** A hood: wraps the top, back and sides of the head and leaves the face looking out. */
  const hood = () => {
    blk(48, 9, 46, cloth, 0, hy + 22, 0);
    blk(48, 46, 8, cloth, 0, hy + 3.5, -20);
    for (const s of [1, -1]) blk(7, 40, 38, cloth, s * 21, hy + 2, 1);
    if (cowled) blk(52, 9, 46, clothDeep, 0, hy - 21, 0); // gathered round the neck
  };
  /** Ears, built in steps so they taper, and tipped apart. */
  const ears = (animal: string, base: number) => {
    for (const s of [1, -1]) {
      const g = part(head, s * (animal === 'bear' ? 18 : animal === 'bunny' ? 11 : 14), base, -1);
      on = g;
      if (animal === 'cat') {
        g.rotation.x = s * -0.22;
        blk(18, 7, 11, cloth, 0, 3.5, 0);
        blk(13, 7, 10, cloth, 0, 10.5, 0);
        blk(7, 6, 9, cloth, 0, 17, 0);
        mark(8, 8, BLUSH, 0, 7, 5.8);
      } else if (animal === 'fox') {
        g.rotation.x = s * -0.16;
        blk(17, 9, 11, cloth, 0, 4.5, 0);
        blk(13, 9, 10, cloth, 0, 13.5, 0);
        blk(8, 8, 9, shade(cloth, 0.34), 0, 22, 0); // dark tips
        mark(8, 12, CREAM, 0, 9, 5.8);
      } else if (animal === 'bunny') {
        g.rotation.x = s * -0.1;
        blk(12, 24, 9, cloth, 0, 12, 0);
        mark(5, 17, BLUSH, 0, 12, 4.8);
        // One ear stands, the other flops over.
        const tip = part(g, 0, 24, 0);
        if (s === -1) tip.rotation.x = 1.9;
        on = tip;
        blk(12, 20, 9, cloth, 0, 10, 0);
        mark(5, 14, BLUSH, 0, 9, 4.8);
      } else {
        blk(18, 12, 11, cloth, 0, 5, 0);
        blk(12, 5, 10, cloth, 0, 13, 0);
        mark(9, 8, CREAM, 0, 6, 5.8);
      }
    }
    on = head;
  };
  /** A frog's face: eyes that sit up on top, a wide flat mouth, pink cheeks. */
  const frog = (base: number, front: number) => {
    mark(34, 2.2, VOID, 0, base - 6, front);
    for (const s of [1, -1]) {
      blk(17, 16, 16, cloth, s * 14, base + 7, 8);
      blk(11, 11, 3, CREAM, s * 14, base + 8, 16);
      mark(5, 7, VOID, s * 14, base + 8, 17.8);
      mark(4, 3, BLUSH, s * 21, base - 5, front);
    }
  };
  switch (look.hat) {
    case 'brim':
      blk(66, 5, 62, LEATHER, 0, top + 1, 0);
      blk(42, 16, 40, cloth, 0, top + 11, -1);
      break;
    case 'straw':
      blk(76, 5, 72, STRAW, 0, top + 1, 0);
      blk(44, 9, 42, STRAW, 0, top + 8, 0);
      break;
    case 'cap':
      blk(42, 14, 40, cloth, 0, top + 5, -1);
      blk(32, 4, 16, clothDeep, 0, top, 24);
      break;
    case 'kettle helm':
      blk(58, 5, 56, IRON, 0, top, 0);
      blk(42, 16, 40, IRON, 0, top + 10, 0);
      blk(7, 9, 44, cloth, 0, top + 20, -1);
      break;
    case 'bandana':
      blk(40, 9, 38, cloth, 0, hy + 9, 0);
      break;
    case 'tall hat':
      blk(56, 5, 52, clothDeep, 0, top + 1, 0);
      blk(36, 30, 34, cloth, 0, top + 18, -1);
      break;
    case 'beret':
      blk(50, 10, 46, cloth, 5, top + 3, -1);
      break;
    case 'none':
      break;
    case 'hood':
      hood();
      blk(30, 8, 30, cloth, 0, hoodTop + 4, -7); // the point, slumped back
      blk(15, 7, 15, cloth, 0, hoodTop + 10, -15);
      break;
    case 'cat ears':
    case 'fox ears':
    case 'bunny ears':
      blk(44, 5, 9, clothDeep, 0, top + 1, 0); // the band they sit on
      ears(look.hat.split(' ')[0], top + 3);
      break;
    case 'cat hood':
    case 'fox hood':
    case 'bunny hood':
    case 'bear hood': {
      const animal = look.hat.split(' ')[0];
      hood();
      ears(animal, hoodTop);
      // A little face on the brow of the hood.
      for (const s of [1, -1]) mark(3.4, 3.4, VOID, s * 10, hy + 23.5, rim);
      if (animal === 'bear' || animal === 'fox') mark(15, 6, CREAM, 0, hy + 20.5, rim - 0.2);
      mark(5, 3, animal === 'bear' || animal === 'fox' ? VOID : BLUSH, 0, hy + 20.5, rim + 0.2);
      break;
    }
    case 'frog hat':
      blk(48, 14, 46, cloth, 0, top + 4, -1);
      frog(top + 11, 22.6);
      break;
    case 'frog hood':
      hood();
      frog(hoodTop, rim);
      break;
    case 'shark hood':
      // The fighter looks out of the shark's mouth.
      hood();
      for (let i = -2; i <= 2; i++) {
        blk(5, 5, 3, CREAM, i * 8, hy + 15, 21.5);
        if (cowled) blk(5, 4, 3, CREAM, i * 8, hy - 14.5, 21.5);
      }
      for (const s of [1, -1]) {
        blk(3, 7, 7, VOID, s * 25, hy + 17, 9);
        blk(4, 9, 16, clothDeep, s * 26, hy - 5, -6).rotation.z = 0.3; // side fins
      }
      blk(7, 14, 24, clothDeep, 0, hoodTop + 7, -4); // the fin
      blk(7, 10, 13, clothDeep, 0, hoodTop + 18, -10);
      blk(7, 22, 9, clothDeep, 0, hy + 4, -28); // tail
      break;
    case 'fish hat':
      // A whole fish, swallowing the head: lips round the face, goggle eyes, fin and tail.
      hood();
      blk(42, 4, 4, BLUSH, 0, hy + 18, 22); // lips
      for (const s of [1, -1]) {
        blk(4, 14, 14, CREAM, s * 25, hy + 15, 6);
        blk(2, 7, 7, VOID, s * 27, hy + 15, 7);
        blk(4, 9, 14, clothDeep, s * 26, hy - 6, -8);
      }
      blk(7, 8, 26, clothDeep, 0, hoodTop + 4, -3);
      blk(7, 8, 14, clothDeep, 0, hoodTop + 11, -8);
      blk(8, 12, 12, clothDeep, 0, hy + 6, -29); // tail, forked
      blk(8, 12, 10, clothDeep, 0, hy + 17, -37);
      blk(8, 12, 10, clothDeep, 0, hy - 5, -37);
      break;
    case 'chick hat':
      blk(46, 16, 44, cloth, 0, top + 5, -1);
      blk(14, 7, 12, 0xf2a23a, 0, top + 2, 25); // beak
      blk(6, 12, 6, cloth, 0, top + 18, -2); // three feathers
      blk(5, 9, 5, cloth, 6, top + 16, -5).rotation.x = -0.5;
      blk(5, 9, 5, cloth, -6, top + 16, -5).rotation.x = 0.5;
      for (const s of [1, -1]) {
        mark(5, 6, VOID, s * 12, top + 8, 21.6);
        mark(5, 3, BLUSH, s * 19, top + 4, 21.6);
        blk(5, 12, 18, clothDeep, s * 25, top + 3, -4); // stubby wings
      }
      break;
  }

  // Face: drawn flat on the front of the head.
  const fz = 18;
  const ey = hy - 1;
  const eyes: THREE.Object3D[] = [];
  const brows: THREE.Mesh[] = [];
  const browY = ey + 8.5;
  for (const s of [-1, 1]) {
    const eye = part(head, s * 7.5, ey, fz);
    on = eye;
    const patched = look.face === 'eyepatch' && s === -1;
    if (patched) mark(11, 12, VOID, 0, 0, 0.4);
    else if (look.face === 'content') mark(8, 2.6, VOID, 0, 0, 0); // eyes closed to two lines
    else {
      mark(6, 11, VOID, 0, 0, 0);
      mark(2.4, 3.6, 0xffffff, -1.4, 2.6, 0.6);
    }
    eyes.push(eye);
    on = head;
    const brow = mark(9, 2.4, VOID, s * 7.5, browY, fz + 0.4);
    brow.visible = !patched && look.face !== 'content';
    brows.push(brow);
    mark(6, 3.4, BLUSH, s * 11.5, ey - 7.5, fz);
  }
  if (look.face === 'eyepatch') mark(36, 2.4, VOID, 0, ey + 6, fz + 0.2).rotation.x = 0.22;
  const mouth = part(head, 0, ey - 10, fz);
  on = mouth;
  mark(6, 2, 0x7a4040, 0, 0, 0);

  const tailAnchor = look.extra === 'scarf' ? part(upper, 0, NECK + 2, -22) : null;

  return {
    root, body, upper, head, armR, armL, wrist, legL, legR, elbowR, elbowL, kneeL, kneeR, eyes, brows, mouth,
    glow: k.materials(), tailAnchor, scarfColour, light,
    mood: look.face === 'stern' ? 0.34 : 0, browY, hip: HIP,
  };
}
