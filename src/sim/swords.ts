/**
 * The rest of the armoury beyond the first eight swords, each a row of data. Thirteen of
 * them are in play; the others are benched until each has an art of its own (see the end).
 * A row gives the sword its name, its colours, how it handles, what it is shaped
 * like, and which kind of art it has, themed by what the art is made of.
 *
 * Nine kinds of art are shared between the fifty swords. What makes two swords of the
 * same kind different is everything else in the row.
 *
 * Pure data: nothing here touches rendering.
 */
import type { Element } from './kits';
import type { GrowthTrait } from './match';

export interface SwordRow {
  id: string;
  name: string;
  /** The colour the fighter wears. */
  color: number;
  /** The colour of the sword's art, and of the sword itself with `tint`. */
  glow: number;
  tint: number;
  /** Which kind of art. */
  mech: Element;
  /** What the art is made of, to finish the sentence "a wave of ...". */
  stuff: string;
  art: string;
  ult: string;
  /** What the sword is, in a few words. */
  shape: string;
  reach: number;
  weight: number;
  spin: number;
  edge: number;
  growth: GrowthTrait;
  cost: number;
  /** Plain moves besides the lunge: l light cut, h heavy swing, s charged slash, b burst. */
  moves: string;
  /** What every hit from this sword leaves behind, if anything. */
  hit?: 'burn' | 'chill';
}

type R = [
  id: string, name: string, color: number, glow: number, tint: number, mech: Element, stuff: string,
  art: string, ult: string, shape: string, reach: number, weight: number, spin: number, edge: number,
  growth: GrowthTrait, cost: number, moves: string, hit?: 'burn' | 'chill',
];

const ROWS: R[] = [
  // Waves: something thrown down a line, leaving a trail.
  ['icicle', 'Icicle', 0x8fd3ee, 0xbdeeff, 0xffffff, 'fire', 'frost', 'Cold Snap', 'Whiteout', 'A long icicle, snapped off a roof', 158, 0.9, 5.6, 10.5, 'reach', 35, 'lh', 'chill'],
  ['inkbrush', 'Inkbrush', 0x4a4458, 0x2a2438, 0xf4efe4, 'fire', 'ink', 'Brushstroke', 'Flood of Ink', 'A calligraphy brush as tall as its owner', 165, 0.8, 5.8, 10, 'spin', 30, 'ls'],
  ['honeydipper', 'Honeydipper', 0xe8a829, 0xffc93a, 0x9a6a1e, 'fire', 'honey', 'Drizzle', 'Honeyfall', 'A wooden honey dipper, still dripping', 150, 1.1, 5.2, 11, 'heal', 35, 'lh', 'chill'],
  ['comet', 'Comet', 0x5a6ad8, 0xffe9a8, 0x7a8aff, 'fire', 'starfire', 'Shooting Star', 'Meteor Shower', 'A falling star with its tail behind it', 160, 1.0, 5.6, 11, 'edge', 40, 'ls', 'burn'],
  ['scotchbonnet', 'Scotch Bonnet', 0xd8402a, 0xff5a2a, 0x3f9a3a, 'fire', 'chilli', 'Hot Breath', 'Five Alarm', 'A red chilli pepper on its stalk', 140, 0.9, 6.0, 10, 'edge', 30, 'lh', 'burn'],
  // Blinks: gone from one place, there in another.
  ['hummingbird', 'Hummingbird', 0x2fbf8f, 0x5fffc8, 0xff5a8a, 'water', 'wingbeats', 'Dart', 'Thousand Wingbeats', 'A hummingbird, beak first', 132, 0.7, 6.4, 9, 'spin', 20, 'l'],
  ['darningneedle', 'Darning Needle', 0xb8b0c8, 0xe8e4f4, 0xd84a6a, 'water', 'stitches', 'Running Stitch', 'Embroidery', 'A sewing needle trailing red thread', 170, 0.7, 6.2, 9.2, 'reach', 25, 'l'],
  ['firefly', 'Firefly', 0x8a9a3a, 0xe8ff6a, 0x3a3a2a, 'water', 'flickers', 'Blink', 'Lantern Dance', 'A firefly with a glowing tail', 138, 0.75, 6.2, 9.4, 'heal', 25, 'l'],
  ['dragonfly', 'Dragonfly', 0x3a8ad8, 0x7ad8ff, 0xd8f4ff, 'water', 'darts', 'Skim', 'Mayfly Hour', 'A dragonfly, wings out', 148, 0.75, 6.3, 9.3, 'spin', 25, 'l'],
  ['paperknife', 'Paperknife', 0xc8a46a, 0xfff0c8, 0x8a5a3a, 'water', 'cuts', 'Paper Cut', 'Shredder', 'A letter opener with a pearl handle', 136, 0.7, 6.4, 9, 'edge', 20, 'l'],
  // Pillars: called down from above.
  ['lighthouse', 'Lighthouse', 0xe85a4a, 0xfff2a8, 0xf4f4f4, 'moon', 'light', 'Beacon', 'Sweep of the Lamp', 'A striped lighthouse, lamp at the tip', 168, 1.0, 5.0, 12, 'reach', 40, 'ls'],
  ['rainmaker', 'Rainmaker', 0x5a7a9a, 0x8ac8ff, 0x3a4a6a, 'moon', 'rain', 'Cloudburst', 'Monsoon', 'A closed umbrella with a hooked handle', 160, 0.9, 5.2, 11, 'heal', 35, 'ls', 'chill'],
  ['stormglass', 'Stormglass', 0x6a5ad8, 0xfff06a, 0xd8d0ff, 'moon', 'lightning', 'Forked Strike', 'Chain Lightning', 'A bolt of lightning held by the cool end', 162, 0.9, 5.4, 11.5, 'stun', 40, 'ls'],
  ['candlewick', 'Candlewick', 0xe8d8b8, 0xffa83a, 0xf4ead2, 'moon', 'flame', 'Wax Drop', 'Vigil', 'A tall candle, lit', 152, 0.85, 5.4, 11, 'edge', 35, 'lh', 'burn'],
  ['hailstone', 'Hailstone', 0x9ab8c8, 0xd8f4ff, 0x6a8a9a, 'moon', 'hail', 'Hail', 'Ice Storm', 'A ball of ice on a stick', 148, 1.2, 5.0, 12, 'stun', 40, 'lh', 'chill'],
  // Zones: ground that helps its owner and hinders the other.
  ['toadstool', 'Toadstool', 0xd84a3a, 0xff6a5a, 0xf4ead2, 'bloom', 'toadstools', 'Fairy Ring', 'Spore Cloud', 'A red toadstool with white spots', 145, 0.9, 5.4, 11.5, 'heal', 30, 'lb'],
  ['ladle', 'Ladle', 0xc87a3a, 0xffc88a, 0x9097a2, 'bloom', 'steam', 'Second Helping', 'Feast', 'A soup ladle, big enough to bathe in', 155, 1.1, 5.2, 12, 'heal', 30, 'hb'],
  ['snowglobe', 'Snowglobe', 0x7a9ad8, 0xe8f4ff, 0x5a7ab8, 'bloom', 'snow', 'Shake', 'Blizzard', 'A snow globe on a brass stand', 142, 1.0, 5.2, 11.5, 'stun', 35, 'lb', 'chill'],
  ['stinger', 'Stinger', 0xf0c020, 0xffe04a, 0x2a2420, 'bloom', 'bees', 'Swarm', 'The Whole Hive', 'A striped bee stinger', 138, 0.8, 5.8, 10.5, 'edge', 25, 'lb'],
  ['lilypad', 'Lilypad', 0x4aa85a, 0x8ae89a, 0xff9ac8, 'bloom', 'lilies', 'Still Pond', 'Lotus Garden', 'A lily pad on its stem, flower and all', 150, 0.9, 5.4, 11.5, 'tempered', 30, 'lb'],
  // Leaps: up, and down on top of them.
  ['anvil', 'Anvil', 0x5a5a6a, 0xffa84a, 0x3a3a48, 'thunder', 'sparks', 'Drop Forge', 'Hammerfall', 'A blacksmith’s anvil on a handle', 135, 1.6, 4.4, 13.5, 'tempered', 50, 'hb'],
  ['skillet', 'Skillet', 0x3a3a3a, 0xff8a4a, 0x8a5a3a, 'thunder', 'sizzle', 'Flip', 'Dinner Bell', 'A cast-iron frying pan', 140, 1.4, 4.8, 13, 'stun', 45, 'hl'],
  ['anchor', 'Anchor', 0x2a5a8a, 0x6ac8e8, 0x9097a2, 'thunder', 'spray', 'Drop Anchor', 'Man Overboard', 'A ship’s anchor, chain trailing', 150, 1.5, 4.6, 13, 'tempered', 45, 'hb'],
  ['drumstick', 'Drumstick', 0xd89a4a, 0xffd88a, 0xf4ead2, 'thunder', 'crumbs', 'Belly Flop', 'Banquet Crash', 'A roast chicken leg, bone for a handle', 138, 1.3, 5.0, 12.5, 'heal', 40, 'hl'],
  ['gravestone', 'Gravestone', 0x7a8a7a, 0xb8ffc8, 0x5a6a5a, 'thunder', 'grave dust', 'Six Feet', 'Final Resting', 'A mossy headstone', 142, 1.6, 4.4, 13.5, 'stun', 50, 'hb'],
  // Spirit blades: gathered over time, then loosed to hunt.
  ['peacock', 'Peacock', 0x2a8a9a, 0x5ae8d8, 0x6a4ad8, 'stone', 'feathers', 'Fan Out', 'Full Display', 'A peacock feather, eye and all', 158, 0.9, 5.4, 11.5, 'tempered', 30, 'lh'],
  ['chopsticks', 'Chopsticks', 0xa83a2a, 0xffd8a8, 0x2a2420, 'stone', 'chopsticks', 'Pick Up', 'Last Dumpling', 'A pair of lacquered chopsticks', 160, 0.8, 5.8, 10.5, 'spin', 25, 'lh'],
  ['porcupine', 'Porcupine', 0x6a4a3a, 0xf4ead2, 0x3a2a20, 'stone', 'quills', 'Bristle', 'Pincushion', 'A fistful of quills', 145, 1.1, 5.2, 12, 'tempered', 30, 'lh'],
  ['cardsharp', 'Card Sharp', 0xb82a3a, 0xffffff, 0x2a2a38, 'stone', 'cards', 'Deal', 'Full House', 'The ace of spades, edge on', 140, 0.75, 6.0, 10, 'edge', 25, 'lh'],
  ['pinwheel', 'Pinwheel', 0xe86aa8, 0xffb8e0, 0x6ad8e8, 'stone', 'paper blades', 'Catch the Wind', 'Gale', 'A paper pinwheel on a stick', 150, 0.8, 5.8, 10.5, 'spin', 25, 'lh'],
  // Dives: under the ground and up beneath them.
  ['spade', 'Spade', 0x8a6a4a, 0xd8a86a, 0x9097a2, 'dive', 'earth', 'Dig', 'Sinkhole', 'A garden spade', 150, 1.0, 5.6, 10.5, 'tempered', 30, 'l'],
  ['eel', 'Eel', 0x3a6a5a, 0xc8ff6a, 0x2a3a3a, 'dive', 'current', 'Slither', 'Electric Eel', 'A long eel, stiff as a board', 165, 0.8, 6.0, 9.6, 'stun', 30, 'l'],
  ['corkscrew', 'Corkscrew', 0x7a2a4a, 0xd86a9a, 0x9097a2, 'dive', 'cork', 'Bore', 'Uncorked', 'A corkscrew with a wooden handle', 140, 0.9, 5.8, 10, 'spin', 30, 'l'],
  ['umbra', 'Umbra', 0x4a3a6a, 0x9a6aff, 0x1a1626, 'dive', 'shadow', 'Sink', 'Nightfall', 'A blade of solid shadow', 152, 0.85, 6.0, 9.8, 'edge', 30, 'l'],
  ['harpoon', 'Harpoon', 0xc8c0b0, 0x8ad8e8, 0x6a5a4a, 'dive', 'brine', 'Sound', 'Breach', 'A barbed whaling harpoon', 172, 0.9, 5.6, 10.2, 'reach', 35, 'l'],
  // Growth: the sword becomes enormous for a while.
  ['baguette', 'Baguette', 0xd8a85a, 0xf4d89a, 0x8a5a2a, 'log', 'crust', 'Rise', 'Fresh from the Oven', 'A loaf of bread a yard long', 162, 1.3, 4.8, 13, 'heal', 50, 'hl'],
  ['carrot', 'Carrot', 0xf08a2a, 0xffa84a, 0x4aa83a, 'log', 'carrot', 'Prize Vegetable', 'Harvest Festival', 'A carrot with its green top on', 155, 1.2, 5.0, 12.5, 'reach', 50, 'hl'],
  ['telescope', 'Telescope', 0x3a4a7a, 0xd8b84a, 0x2a2a48, 'log', 'brass', 'Extend', 'Far Sight', 'A brass telescope, closed', 150, 1.1, 5.2, 12, 'reach', 45, 'hl'],
  ['bamboo', 'Bamboo', 0x6aa84a, 0xa8e86a, 0x3a6a2a, 'log', 'bamboo', 'Shoot Up', 'Thicket', 'A length of green bamboo', 168, 1.1, 5.2, 12, 'tempered', 45, 'hl'],
  ['pencil', 'Pencil', 0xf0c83a, 0xffe06a, 0xe86a7a, 'log', 'graphite', 'Sharpen', 'Final Draft', 'A yellow pencil with a pink eraser', 160, 1.0, 5.4, 11.5, 'edge', 45, 'hl'],
  // Whirls: spinning into them.
  ['whirligig', 'Whirligig', 0xd84a8a, 0xffe06a, 0x4ac8d8, 'spin', 'spin', 'Spin Out', 'Dizzy Spell', 'A wooden spinning top', 140, 1.0, 5.8, 11, 'spin', 35, 'lh'],
  ['buzzsaw', 'Buzzsaw', 0x8a8a9a, 0xffb84a, 0x5a3a2a, 'spin', 'sawdust', 'Rip Cut', 'Clear Cut', 'A circular saw blade on a pole', 150, 1.2, 5.4, 12, 'edge', 40, 'lh'],
];

const ALL: SwordRow[] = ROWS.map(
  ([id, name, color, glow, tint, mech, stuff, art, ult, shape, reach, weight, spin, edge, growth, cost, moves, hit]) => ({
    id, name, color, glow, tint, mech, stuff, art, ult, shape, reach, weight, spin, edge, growth, cost, moves, hit,
  }),
);

/**
 * No two swords share an art. These are the swords from the table that have one of their
 * own; the kind in the row above is replaced by the kind given here, with the art renamed
 * where the old name no longer fits.
 */
const OWN: Record<string, Partial<SwordRow> & { mech: Element }> = {
  whirligig: { mech: 'spin' },
  porcupine: { mech: 'counter', cost: 30 },
  scotchbonnet: { mech: 'install', art: 'Heat Rising', stuff: 'the heat', cost: 40 },
  dragonfly: { mech: 'rekka', cost: 30 },
  skillet: { mech: 'reflect', cost: 30 },
  toadstool: { mech: 'trap', cost: 30 },
  candlewick: { mech: 'mark', art: 'Short Fuse', ult: 'Burn Down', stuff: 'a lit fuse', cost: 30 },
  peacock: { mech: 'summon', stuff: 'a spirit peacock', cost: 40 },
  harpoon: { mech: 'tether', art: 'Reel In', ult: 'Landed', cost: 35 },
  buzzsaw: { mech: 'boomerang', cost: 35 },
  snowglobe: { mech: 'field', cost: 45 },
  hummingbird: { mech: 'flurry', art: 'Sip', cost: 30 },
  lighthouse: { mech: 'beam', cost: 50 },
};

/** The swords in play: one for each kind of art. */
export const SWORDS: SwordRow[] = ALL.filter((row) => row.id in OWN).map((row) => ({ ...row, ...OWN[row.id] }));

/** Swords that are designed and drawn but wait on the bench until each has an art nobody else has. */
export const BENCHED: SwordRow[] = ALL.filter((row) => !(row.id in OWN));
