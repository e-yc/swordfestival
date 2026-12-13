/**
 * Where a fight happens. Every fight gets its own stage, drawn from the seed and the two
 * swords: a biome (what the ground, the trees and the rocks are), a time of day (the sky
 * and the light), weather (what drifts through the air), and a pattern mown, raked or
 * laid into the ground. The same fight always gets the same stage.
 *
 * Looks only. The clearing is the same size and shape in every one; nothing here changes
 * how a fight plays.
 */
import { Rng, hashString } from '../sim/rng';
import type { SceneKind } from './scenery';

export type TreeStyle = 'pine' | 'round' | 'palm' | 'bare' | 'cactus' | 'crystal' | 'mushroom' | 'bamboo' | 'blossom';
export type Weather = 'pollen' | 'snow' | 'petals' | 'embers' | 'rain' | 'fireflies' | 'leaves' | 'ash' | 'spores' | 'sand';
export type Pattern = 'check' | 'rings' | 'stripes' | 'plain' | 'spiral' | 'cross';

interface Biome {
  name: string;
  /** Two tones each for the fighting ground, the worn ring at its edge, and the land beyond. */
  ground: [number, number];
  ring: [number, number];
  outer: [number, number];
  far: number;
  tufts: number[];
  blooms: number[];
  tree: TreeStyle;
  leaves: number[];
  trunk: number;
  stones: [number, number];
  weather: Weather[];
  /** What a hard impact throws into the air here: grass, powder snow, sand, embers, shards. */
  kick: number[];
  /** How much the biome glows in the dark: crystals, mushrooms, lava. */
  lit?: number;
  /** The modelled surroundings this biome has (see scenery.ts). Only biomes with one are used now. */
  scene?: SceneKind;
}

const BIOMES: Biome[] = [
  { name: 'Meadow', kick: [0x6faa50, 0x8fc466, 0xffe27a], ground: [0x639a48, 0x578c41], ring: [0x8f6f48, 0x826441], outer: [0x47743b, 0x416b36], far: 0x3f6835, tufts: [0x6faa50, 0x5f9a45, 0x79b356], blooms: [0xffffff, 0xffe27a, 0xff9fc0, 0xc7a6ff, 0xff8a5c], tree: 'pine', leaves: [0x3f7a3a, 0x4c8a40, 0x356a35, 0x5b9a46], trunk: 0x6a4a34, stones: [0x9a968c, 0x7a5a40], weather: ['pollen', 'petals', 'fireflies'] },
  { name: 'Snowfield', kick: [0xffffff, 0xe8f4ff, 0xcfe4f4], ground: [0xe8f0f6, 0xd6e2ec], ring: [0xa8b8c8, 0x98a8ba], outer: [0xcad8e4, 0xbccbd9], far: 0xc4d2de, tufts: [0xb8c8d4, 0x9ab0c0], blooms: [0xffffff, 0xd8ecff], tree: 'pine', leaves: [0x2f5a4a, 0x3a6a58, 0xe8f0f6], trunk: 0x4a3a34, stones: [0x8a9aa8, 0xdfe8ee], weather: ['snow', 'snow', 'pollen'], scene: 'snow' },
  { name: 'Autumn Wood', kick: [0xe8862a, 0xd8502a, 0xe8c03a], ground: [0xb0903a, 0xa0822f], ring: [0x7a5a3a, 0x6c4e32], outer: [0x8a6a2a, 0x7c5e26], far: 0x6a5226, tufts: [0xc8a03a, 0xb87a2a, 0xd8b84a], blooms: [0xe85a2a, 0xf0a02a, 0xc83a2a], tree: 'round', leaves: [0xd8602a, 0xe8962a, 0xc83a2a, 0xe8c03a], trunk: 0x5a3a2a, stones: [0x8a8478, 0x6a4a34], weather: ['leaves', 'leaves', 'pollen'], scene: 'autumn' },
  { name: 'Cherry Orchard', kick: [0xffb8d0, 0xffffff, 0xff8ab0], ground: [0x7ab86a, 0x6eac60], ring: [0xc8a88a, 0xb89a7c], outer: [0x5a9a52, 0x528e4a], far: 0x4a8446, tufts: [0x86c474, 0x70b062], blooms: [0xffc8dc, 0xffffff, 0xff9ac0], tree: 'blossom', leaves: [0xffb8d0, 0xffa0c0, 0xffd0e0, 0xff8ab0], trunk: 0x5a4038, stones: [0xa8a098, 0xc8b8a8], weather: ['petals', 'petals', 'petals', 'pollen'], scene: 'sakura' },
  { name: 'Palm Shore', kick: [0xf4e8c0, 0xffffff, 0xe6d6a4], ground: [0xf0e0b0, 0xe6d6a4], ring: [0xd8c08a, 0xccb47e], outer: [0xecdcae, 0xe2d2a2], far: 0xdccc9c, tufts: [0x6ab07a, 0x86c474], blooms: [0xff8a6a, 0xffffff, 0xffd86a], tree: 'palm', leaves: [0x3a9a4a, 0x4aaa52, 0x2f8a44], trunk: 0x8a6a4a, stones: [0xb8b0a0, 0xe8dcc0], weather: ['pollen'], scene: 'beach' },
  { name: 'Deep Wood', kick: [0x4f7a42, 0x6a9a52, 0x8a6a40], ground: [0x4f7a42, 0x456e3a], ring: [0x5a4a34, 0x4e402c], outer: [0x35573a, 0x2f4e34], far: 0x294630, tufts: [0x5a8a4a, 0x4a7a40, 0x6a9a52], blooms: [0xffffff, 0xffe27a, 0xc7a6ff], tree: 'round', leaves: [0x3f7a3a, 0x356a35], trunk: 0x4a3628, stones: [0x6a7a6a, 0x4a5a4a], weather: ['pollen', 'fireflies', 'leaves'], scene: 'forest' },
  { name: 'Red Canyon', kick: [0xf0d49a, 0xe0bc78, 0xfff0c8], ground: [0xe4b07c, 0xd8a470], ring: [0xb87a4a, 0xac6e40], outer: [0xcc8e5c, 0xc08252], far: 0xb8784c, tufts: [0xa8a04a, 0x8a8a3a], blooms: [0xe85a8a, 0xf0d84a], tree: 'cactus', leaves: [0x4a8a4a, 0x5a9a52, 0x3f7a44], trunk: 0x4a8a4a, stones: [0xc8a878, 0xa07a4a], weather: ['sand', 'pollen'], scene: 'canyon' },
  { name: 'Cove', kick: [0xf4e8c0, 0x8ad8e8, 0xffffff], ground: [0xf0e0b0, 0xe6d6a4], ring: [0x8ad0d8, 0x7ac4cc], outer: [0x4ab0c8, 0x42a4bc], far: 0x3a98b4, tufts: [0x6ab07a, 0xf4ead2], blooms: [0xff8a6a, 0xffffff, 0xffd86a], tree: 'palm', leaves: [0x3a9a4a, 0x4aaa52, 0x2f8a44], trunk: 0x8a6a4a, stones: [0xb8b0a0, 0xe8dcc0], weather: ['pollen', 'rain'] },
  { name: 'Marsh', kick: [0x4a5a3a, 0x6a8a5a, 0x8ab8a8], ground: [0x5a7a4a, 0x4e6e42], ring: [0x4a5a3a, 0x425232], outer: [0x3a5a4a, 0x345242], far: 0x2f4a3e, tufts: [0x7a9a4a, 0x5a8a5a, 0x9aaa5a], blooms: [0xf0e8a8, 0xc8a0ff], tree: 'bare', leaves: [0x5a6a3a, 0x4a5a34], trunk: 0x3a3028, stones: [0x5a6a5a, 0x3a4a3a], weather: ['fireflies', 'rain', 'spores'] },
  { name: 'Ashlands', kick: [0xff6a1a, 0xffb84a, 0x5a5058], ground: [0x4a4248, 0x403a40], ring: [0xa83a1a, 0x8a2e14], outer: [0x342e34, 0x2c272c], far: 0x241f24, tufts: [0x5a5058, 0x7a3a2a], blooms: [0xff6a2a, 0xffb84a], tree: 'bare', leaves: [0x2a2428], trunk: 0x1f1a1e, stones: [0x3a3438, 0xd84a1a], weather: ['embers', 'ash'], lit: 0.5, scene: 'lava' },
  { name: 'Bamboo Grove', kick: [0x9ab86a, 0x6aa84a, 0xe8e0b8], ground: [0x8aa86a, 0x7e9c60], ring: [0xb8a888, 0xac9c7c], outer: [0x5a8a4a, 0x528042], far: 0x4a763e, tufts: [0x9ab86a, 0x7aa85a], blooms: [0xffffff, 0xf0e8a8], tree: 'bamboo', leaves: [0x6aa84a, 0x7ab856, 0x5a9a42], trunk: 0x8ab85a, stones: [0x9a9a8a, 0x6a7a6a], weather: ['leaves', 'pollen', 'rain'], scene: 'bamboo' },
  { name: 'Mushroom Hollow', kick: [0xc8a0ff, 0x6affd8, 0xff6ad8], ground: [0x5a4a7a, 0x52426e], ring: [0x3a2a5a, 0x34264e], outer: [0x3a3058, 0x342a4e], far: 0x2a2244, tufts: [0x7a6aa8, 0x9a5a9a], blooms: [0x6affd8, 0xff6ad8, 0xfff06a], tree: 'mushroom', leaves: [0xe84a6a, 0x6ad8e8, 0xb86aff, 0xffb84a], trunk: 0xe8dcc8, stones: [0x5a4a78, 0x8a6ab8], weather: ['spores', 'fireflies'], lit: 0.8 },
  { name: 'Crystal Cavern', kick: [0x8ae8ff, 0xd0a8ff, 0xffffff], ground: [0x3a4a6a, 0x34425e], ring: [0x2a3450, 0x242e46], outer: [0x283450, 0x222c44], far: 0x1c2438, tufts: [0x5a7ab8, 0x7a5ab8], blooms: [0x8affff, 0xff8aff, 0xffffff], tree: 'crystal', leaves: [0x6ae8ff, 0xb88aff, 0xff8ad8, 0x8affc8], trunk: 0x3a4468, stones: [0x4a5a88, 0x8ae8ff], weather: ['fireflies', 'spores'], lit: 1, scene: 'crystal' },
  { name: 'Old Ruins', kick: [0x6faa50, 0xc8c0b0, 0x8fc466], ground: [0xb8b4a0, 0xaca894], ring: [0x8a8676, 0x7e7a6a], outer: [0x4f8442, 0x477a3c], far: 0x3f6e36, tufts: [0x6faa50, 0x5f9a45, 0x79b356], blooms: [0xffffff, 0xffe27a, 0xc7a6ff], tree: 'round', leaves: [0x3f7a3a, 0x4c8a40], trunk: 0x5a4030, stones: [0xb8b0a0, 0xc8c0b0], weather: ['pollen', 'leaves', 'fireflies'], scene: 'ruins' },
  { name: 'Harvest Field', kick: [0xf0d85a, 0xe0b83a, 0xfff0a0], ground: [0xe8c84a, 0xdcbc40], ring: [0x9a7a4a, 0x8c6e42], outer: [0xd0a83a, 0xc49c34], far: 0xb89030, tufts: [0xf0d85a, 0xe0c048, 0xd0a838], blooms: [0xe84a3a, 0x3a6ad8, 0xffffff], tree: 'round', leaves: [0x6a9a3a, 0x7aaa44, 0x5a8a34], trunk: 0x6a4a34, stones: [0xa89a80, 0xd8c070], weather: ['pollen', 'leaves'] },
];

interface Hour {
  name: string;
  /** Sky from overhead down to the horizon. */
  sky: [number, number, number];
  hemi: { sky: number; ground: number; power: number };
  sun: { color: number; power: number; angle: number; height: number };
  /** How dark it is: lanterns, crystals and mushrooms glow harder as it rises. */
  dark: number;
}

const HOURS: Hour[] = [
  { name: 'dawn', sky: [0x6a8ac8, 0xf0b8c8, 0xffd8b0], hemi: { sky: 0xffd8e0, ground: 0x6a6a8a, power: 1.25 }, sun: { color: 0xffc8a8, power: 2.0, angle: 0.6, height: 0.35 }, dark: 0.2 },
  { name: 'midday', sky: [0x4a9ae8, 0x9ac8f0, 0xd8ecf8], hemi: { sky: 0xffffff, ground: 0x8a9a8a, power: 1.5 }, sun: { color: 0xfff8e8, power: 2.7, angle: 1.9, height: 1.2 }, dark: 0 },
  { name: 'golden hour', sky: [0x7fa6cf, 0xc9c2c4, 0xf3c79a], hemi: { sky: 0xfff0d8, ground: 0x7a7060, power: 1.35 }, sun: { color: 0xffd8a0, power: 2.5, angle: 2.6, height: 0.5 }, dark: 0.1 },
  { name: 'dusk', sky: [0x2a3a7a, 0xa85a8a, 0xff9a5a], hemi: { sky: 0xc8a8d8, ground: 0x4a4468, power: 1.05 }, sun: { color: 0xff9a6a, power: 1.7, angle: 3.6, height: 0.25 }, dark: 0.5 },
  { name: 'night', sky: [0x0a1030, 0x1a2458, 0x34407a], hemi: { sky: 0x8a9ae0, ground: 0x2a2a48, power: 0.95 }, sun: { color: 0xa8b8ff, power: 1.1, angle: 4.6, height: 0.9 }, dark: 1 },
  { name: 'overcast', sky: [0x8a94a0, 0xa8b0b8, 0xc4c8cc], hemi: { sky: 0xe0e4e8, ground: 0x7a7e84, power: 1.55 }, sun: { color: 0xe8ecf0, power: 1.3, angle: 1.2, height: 1.0 }, dark: 0.15 },
];

const PATTERNS: Pattern[] = ['check', 'rings', 'stripes', 'plain', 'spiral', 'cross'];

export interface StageSpec extends Biome {
  hour: Hour;
  air: Weather;
  pattern: Pattern;
  /** Seed for where the trees, stones and tufts go. */
  scatter: number;
  /** Lanterns round the ring, and the colour of their paper. */
  lanterns: number;
  lantern: number;
  /** "Snowfield at dusk, snow falling." */
  caption: string;
}

const AIR: Record<Weather, string> = {
  pollen: 'pollen drifting', snow: 'snow falling', petals: 'petals falling', embers: 'embers rising', rain: 'rain falling',
  fireflies: 'fireflies out', leaves: 'leaves falling', ash: 'ash falling', spores: 'spores drifting', sand: 'sand blowing',
};

/** The stage for one fight. */
export function stageFor(seed: number, a: string, b: string, force: { scene?: string | null; hour?: string | null } = {}): StageSpec {
  const rng = new Rng(hashString(`stage|${a}|${b}`, seed >>> 0));
  rng.next();
  rng.next();
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rng.next() * list.length)];
  // Only the places with modelled surroundings, for now; the rest are kept above for their colours.
  // The Crystal Cavern is out of the pool; its colours and scenery are kept in case it comes back.
  const built = BIOMES.filter((q) => q.scene && q.scene !== 'crystal');
  const rolled = pick(built);
  const biome = built.find((q) => q.scene === force.scene) ?? rolled;
  // Places that glow are shown off after dark more often than not.
  const rolledHour = biome.lit && rng.next() < 0.7 ? pick([HOURS[3], HOURS[4]]) : pick(HOURS);
  const hour = HOURS.find((q) => q.name === force.hour) ?? rolledHour;
  const air = hour.dark > 0.4 && rng.next() < 0.35 ? 'fireflies' : pick(biome.weather);
  const lanternPaper = pick([0xffd08a, 0xff8a6a, 0x8ad8ff, 0xc8a0ff, 0xa8ffb0, 0xfff0a0]);
  return {
    ...biome,
    hour,
    air,
    pattern: pick(PATTERNS),
    scatter: Math.floor(rng.next() * 1e9),
    lanterns: hour.dark > 0.4 ? 24 : pick([8, 12, 16]),
    lantern: lanternPaper,
    caption: `${biome.name} at ${hour.name}, ${AIR[air]}`,
  };
}
