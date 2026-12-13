/**
 * What makes each sword its own weapon: an element, the plain moves it fights with, and
 * a signature art that only it has. The art has three forms. A sword wakes further as it
 * wins, and each form is bigger and stranger than the last.
 *
 * Pure data: nothing here touches rendering.
 */
import type { Plan } from './duel';
import { SWORDS } from './swords';

/** The kind of art a sword has. Each is one mechanism, and each belongs to exactly one sword. */
export type Element =
  | 'fire' | 'water' | 'moon' | 'bloom' | 'thunder' | 'stone' | 'dive' | 'log' | 'spin'
  | 'counter' | 'install' | 'rekka' | 'reflect' | 'trap' | 'mark' | 'summon' | 'tether' | 'boomerang' | 'field' | 'flurry' | 'beam';
export type Tier = 1 | 2 | 3;

export interface Kit {
  element: Element;
  /** Colour of the element, 0xRRGGBB. Data only; the sim never reads it. */
  color: number;
  /** The plain openers this sword uses. Its signature art is always available as well. */
  moves: readonly Plan[];
  /** Whether the sword throws slash waves, swings the heavy cone, or bursts: decides which modifiers suit it. */
  caps: { wave: boolean; heavy: boolean; burst: boolean };
  /** Energy the art costs, out of 100. */
  cost: number;
  /** What the sword itself looks like. */
  shape: string;
  /** The art's name at each form, and what that form does. */
  art: readonly [string, string, string];
  text: readonly [string, string, string];
  /** The ultimate art: its name and what it does. Paid for with the ultimate gauge, which fills as the fight goes on. */
  ult: readonly [string, string];
  /** A second colour for the sword itself. */
  tint?: number;
  /** What every hit from this sword leaves behind, if anything. */
  hit?: 'burn' | 'chill';
}

export const KITS: Record<string, Kit> = {
  emberline: {
    cost: 35, shape: 'A blade like a tongue of flame',
    element: 'fire', color: 0xff7a1f,
    moves: ['lunge', 'light', 'heavy'],
    caps: { wave: true, heavy: true, burst: false },
    art: ['Flame Wave', 'Wildfire', 'Inferno'],
    ult: ['Sunflare', 'Five waves of fire sweep the clearing, burning the ground and exploding where they end.'],
    text: [
      'Throws a wave of fire that leaves the ground burning behind it.',
      'Three waves of fire, fanned out, each leaving a burning trail.',
      'Three waves of fire that each explode where they end.',
    ],
  },
  quickwater: {
    cost: 20, shape: 'A thin, rippling blade of clear water',
    element: 'water', color: 0x4fd8ff,
    moves: ['light', 'lunge'],
    caps: { wave: false, heavy: false, burst: false },
    art: ['Flicker', 'Riptide', 'Maelstrom'],
    ult: ['Thousand Rains', 'Cuts from every side, too fast to count, then throws the opponent clear.'],
    text: [
      'Vanishes and cuts three times from three sides.',
      'Vanishes and cuts five times from every side.',
      'Seven cuts from every side, the last one throwing the opponent clear.',
    ],
  },
  longmercy: {
    cost: 40, shape: 'A long crescent, pale as the moon',
    element: 'moon', color: 0xc9a8ff,
    moves: ['lunge', 'shot', 'light'],
    caps: { wave: true, heavy: false, burst: false },
    art: ['Moonfall', 'Twin Moons', 'Starfall'],
    ult: ['Eclipse', 'The sky opens and pillars of moonlight fall all across the clearing.'],
    text: [
      'Calls a pillar of moonlight down on the opponent.',
      'Three pillars of moonlight, one after another, chasing the opponent.',
      'Five pillars of moonlight rain down across the clearing.',
    ],
  },
  'kindly-wren': {
    cost: 25, shape: 'A green branch still in leaf',
    element: 'bloom', color: 0x7be07a,
    moves: ['light', 'lunge', 'burst'],
    caps: { wave: false, heavy: false, burst: true },
    art: ['Bloom', 'Thornbloom', 'Elder Grove'],
    ult: ['Sanctuary', 'A vast grove that heals fast, cuts the opponent and bursts when it fades.'],
    text: [
      'Plants a grove that heals its wielder and slows the opponent inside it.',
      'A wider grove whose thorns also cut the opponent.',
      'A great grove that heals, cuts, and bursts when it fades.',
    ],
  },
  bellhammer: {
    cost: 45, shape: 'A sword with a hammer for a head',
    element: 'thunder', color: 0xffe14a,
    moves: ['heavy', 'burst', 'lunge'],
    caps: { wave: false, heavy: true, burst: true },
    art: ['Thunderclap', 'Stormfall', 'Tempest'],
    ult: ['Worldbreaker', 'A leap that lands in a huge ring of thunder, with more rolling out after it.'],
    text: [
      'Leaps high and comes down on the opponent like a bolt.',
      'The landing sends a second ring of thunder rolling out.',
      'The landing sends two more rings of thunder rolling out, each wider.',
    ],
  },
  'old-patience': {
    cost: 30, shape: 'A plain grey slab of stone',
    element: 'stone', color: 0xffb3d1,
    moves: ['heavy', 'lunge', 'light'],
    caps: { wave: true, heavy: true, burst: false },
    art: ['Spirit Blades', 'Blade Halo', 'Thousand Cuts'],
    ult: ['Blade Storm', 'Calls up every spirit blade at once and looses them all.'],
    text: [
      'Gathers up to three spirit blades over time and when struck, then looses them to hunt the opponent.',
      'Gathers up to five spirit blades.',
      'Gathers up to seven spirit blades.',
    ],
  },
  barracuda: {
    cost: 30, shape: 'A sword shaped like a long silver fish',
    element: 'dive', color: 0x5fc8e8,
    moves: ['light', 'lunge'],
    caps: { wave: false, heavy: false, burst: false },
    art: ['Submerge', 'Deep Run', 'Feeding Frenzy'],
    ult: ['Tidal Hunt', 'Surfaces beneath the opponent in a whole ring of geysers.'],
    text: [
      'Sinks into the ground, swims to the opponent and bursts up beneath them, knocking them into the air.',
      'Swims faster and surfaces in a wider geyser.',
      'Surfaces in three geysers at once.',
    ],
  },
  lumba: {
    cost: 55, shape: 'A sword shaped like a great log',
    element: 'log', color: 0xc98a4a,
    moves: ['heavy', 'lunge', 'light'],
    caps: { wave: true, heavy: true, burst: false },
    art: ['Timber', 'Old Growth', 'World Tree'],
    ult: ['Great Timber', 'The sword becomes a colossal log and crashes down; it stays that way for a long while, every swing sending a shock.'],
    text: [
      'The sword grows into a huge log and comes down in one great swing. It stays grown for five seconds: longer and harder-hitting, but slow.',
      'A longer log and a wider opening swing; grown for six and a half seconds.',
      'Longer still, for eight seconds, and every swing of it sends a shock down its length.',
    ],
  },
};

/** What each kind of art does at its three forms and as an ultimate, with the sword's own theme dropped in. */
const SAYS: Partial<Record<Element, (stuff: string) => [string, string, string, string]>> = {
  fire: (s) => [
    `Throws a wave of ${s} that leaves a trail of it on the ground.`,
    `Three waves of ${s}, fanned out, each leaving a trail.`,
    `Three waves of ${s} that each burst where they end.`,
    `Five waves of ${s} sweep the clearing and burst where they end.`,
  ],
  water: (s) => [
    `Vanishes in a blur of ${s} and strikes three times from three sides.`,
    'Vanishes and strikes five times from every side.',
    'Seven strikes from every side, the last one throwing the opponent clear.',
    'Strikes from every side, too fast to count, then throws the opponent clear.',
  ],
  moon: (s) => [
    `Calls a pillar of ${s} down on the opponent.`,
    `Three pillars of ${s}, one after another, chasing the opponent.`,
    `Five pillars of ${s} come down across the clearing.`,
    `The sky opens and pillars of ${s} fall all across the clearing.`,
  ],
  bloom: (s) => [
    `Covers the ground in ${s}: its wielder heals there, and the opponent is slowed.`,
    `A wider patch of ${s} that also hurts the opponent standing in it.`,
    `A great patch of ${s} that heals, hurts, and bursts when it fades.`,
    `A vast patch of ${s} that heals fast, hurts the opponent and bursts when it fades.`,
  ],
  thunder: (s) => [
    `Leaps high and comes down on the opponent in a burst of ${s}.`,
    'The landing sends a second ring rolling out.',
    'The landing sends two more rings rolling out, each wider.',
    'A leap that lands in a huge ring, with more rolling out after it.',
  ],
  stone: (s) => [
    `Gathers up to three ${s} over time and when struck, then looses them to hunt the opponent.`,
    `Gathers up to five ${s}.`,
    `Gathers up to seven ${s}.`,
    `Calls up every one of its ${s} at once and looses them all.`,
  ],
  dive: (s) => [
    `Sinks into the ground, travels to the opponent and bursts up beneath them in a spray of ${s}.`,
    'Travels faster and surfaces in a wider burst.',
    'Surfaces in three bursts at once.',
    'Surfaces beneath the opponent in a whole ring of bursts.',
  ],
  log: () => [
    'The sword grows huge and comes down in one great swing. It stays grown for five seconds: longer and harder-hitting, but slow.',
    'Grows longer, with a wider opening swing; grown for six and a half seconds.',
    'Longer still, for eight seconds, and every swing of it sends a shock down its length.',
    'The sword becomes colossal and crashes down; it stays that way for a long while, every swing sending a shock.',
  ],
  spin: (s) => [
    `Spins into the opponent in a whirl of ${s}, striking again and again, and throws them clear at the end.`,
    'A longer, wider spin with more strikes.',
    'A long, wide spin that chases the opponent across the clearing.',
    'A spin that will not stop: strike after strike, then a throw clear across the clearing.',
  ],
};

Object.assign(SAYS, {
  counter: (s: string) => [
    `Holds a guard of ${s}. Whatever strikes it is turned aside and answered with a great cut.`,
    'Holds the guard longer, and answers harder.',
    'Holds it longer still; the answer throws the attacker across the clearing.',
    'A long guard whose answer is the hardest hit the sword has.',
  ],
  install: (s: string) => [
    `Takes on ${s}: for a while it is quicker and sharper, and its light cuts open whole sequences.`,
    'The change lasts longer.',
    'The change lasts longer still.',
    'The change lasts far longer than usual.',
  ],
  rekka: () => [
    'A rush in three parts, each a dash and a strike. It only goes on if the last part landed.',
    'A rush in four parts.',
    'A rush in five parts, the last throwing the opponent clear.',
    'A rush of seven parts.',
  ],
  reflect: () => [
    'Holds a guard that sends slash waves and thrown blades back where they came from, and answers a blow with one of its own.',
    'Holds the guard longer.',
    'Holds it longer still.',
    'A long guard that turns back everything thrown at it.',
  ],
  trap: (s: string) => [
    `Plants two ${s} on the ground ahead. They wait, and go off when the opponent steps on one.`,
    `Plants three ${s}, each hitting harder.`,
    `Plants four ${s}.`,
    `Plants six ${s} across the opponent's side of the clearing.`,
  ],
  mark: (s: string) => [
    `A jab that leaves ${s} on the opponent. Two seconds later it goes off, wherever they have got to.`,
    'It goes off twice.',
    'It goes off twice, harder.',
    'It goes off twice with the force of a full burst.',
  ],
  summon: (s: string) => [
    `Calls up ${s} that stays for six seconds, loosing a hunting blade every second.`,
    'It stays longer.',
    'It stays longer still.',
    'It stays for a long while.',
  ],
  tether: () => [
    'Throws a line down the lane shown. If it catches, the opponent is hauled in and the sword comes down on them.',
    'The same, landing harder.',
    'The same, harder still.',
    'A line that hauls the opponent in for the hardest swing the sword has.',
  ],
  boomerang: () => [
    'Throws the sword. It cuts on the way out, turns, and cuts again on the way back, throwing the opponent clear.',
    'Throws two, fanned apart, flying further.',
    'Throws three.',
    'Throws three that fly the length of the clearing and back.',
  ],
  field: (s: string) => [
    `Fills the whole clearing with ${s} for six seconds: the opponent is slowed and worn down wherever they stand.`,
    'It lasts longer and bites harder.',
    'Longer and harder still.',
    'It lasts a long while.',
  ],
  flurry: () => [
    'Gathers itself, then lets go nine stabs into the cone ahead in well under a second.',
    'Twelve stabs.',
    'Fifteen stabs, the last throwing the opponent clear.',
    'Twenty-one stabs.',
  ],
  beam: (s: string) => [
    `A long wind-up in plain view, the lane following the opponent until the last moment; then a beam of ${s} down it.`,
    'A wider beam that hits harder.',
    'Wider and harder again.',
    'The widest beam, and the hardest single hit in the fight.',
  ],
} satisfies Partial<Record<Element, (s: string) => [string, string, string, string]>>);
void 0;

const MOVE: Record<string, Plan> = { l: 'light', h: 'heavy', s: 'shot', b: 'burst' };
for (const row of SWORDS) {
  const says = SAYS[row.mech]!(row.stuff);
  const moves: Plan[] = ['lunge', ...[...row.moves].map((c) => MOVE[c])];
  KITS[row.id] = {
    cost: row.cost, shape: row.shape,
    element: row.mech, color: row.glow, tint: row.tint, hit: row.hit,
    moves,
    // Waves and spirit blades are slash waves; that decides which wave modifiers suit the sword.
    caps: { wave: ['fire', 'stone', 'boomerang', 'summon'].includes(row.mech) || moves.includes('shot'), heavy: moves.includes('heavy') || row.mech === 'log', burst: moves.includes('burst') },
    art: [row.art, row.art, row.art],
    text: [says[0], says[1], says[2]],
    ult: [row.ult, says[3]],
  };
}

const PLAIN: Kit = {
  cost: 0, shape: '',
  element: 'stone', color: 0xffffff,
  moves: ['lunge', 'light', 'heavy', 'burst', 'shot'],
  caps: { wave: true, heavy: true, burst: true },
  art: ['', '', ''], text: ['', '', ''], ult: ['', ''],
};

export function kitFor(swordId: string): Kit {
  return KITS[swordId] ?? PLAIN;
}

/** Wins needed for the second and third forms. */
export const WAKE_AT = [2, 5] as const;

/** A sword's form, from the fights it has won. */
export function tierFor(wins: number): Tier {
  return wins >= WAKE_AT[1] ? 3 : wins >= WAKE_AT[0] ? 2 : 1;
}

/**
 * The ultimates. Each is a move of its own, not the sword's art made bigger: its name, and
 * what it does. What they do is in Duel.castUlt.
 */
const ULTIMATES: Record<string, readonly [string, string]> = {
  emberline: ['Rising Sun', 'Three rings of fire close on the opponent, then the middle goes up.'],
  quickwater: ['Whirlpool', 'Waterspouts wind inward in a spiral, and the last one throws the opponent into the air.'],
  longmercy: ['Three Moons', 'Three great crescents cross through the opponent from three sides.'],
  'kindly-wren': ['Second Spring', 'A flower opens under the opponent, ring after ring of petals, and its wielder is mended.'],
  bellhammer: ['Thunder Road', 'Bolts march from the hammer to the opponent and past, then strike a cross where they end.'],
  'old-patience': ['Iron Maiden', 'A ring of blades appears round the opponent, points inward, and closes.'],
  barracuda: ['Jaws', 'Two crescents snap shut on the opponent from either side, and the sea comes up through the bite.'],
  lumba: ['Clear Cut', 'The ground in front goes in two great arcs, one beyond the other.'],
  scotchbonnet: ['Five Alarm', 'The ground catches wherever the opponent stands, five times over, and stays alight.'],
  hummingbird: ['Star Dance', 'Vanishes to each point of a star round the opponent in turn, throwing a dart from every one.'],
  dragonfly: ['Strafing Run', 'Two straight runs of spray cross where the opponent stands.'],
  lighthouse: ['Sweep of the Lamp', 'The beam swings across the whole clearing in one pass, then finds the opponent.'],
  candlewick: ['Vigil', 'Six flames are set in a circle round the opponent, burn, and go up together.'],
  toadstool: ['Mushroom Cloud', 'One enormous ring with a long warning, and everything still inside it goes up.'],
  snowglobe: ['Avalanche', 'A wall of snow, five abreast, rolls across the clearing.'],
  skillet: ['Order Up', 'It rains hot fat all round the opponent, and the last thing to land is the pan.'],
  peacock: ['Full Display', 'The tail opens nine feathers wide, and then again between them.'],
  porcupine: ['Pincushion', 'Quills in every direction, then in every direction between those.'],
  harpoon: ['Three Lances', 'Three throws down a dead straight line, each aimed afresh, the last the hardest.'],
  whirligig: ['Top Speed', 'Blades fly off it one after another as it turns, and curl in after the opponent.'],
  buzzsaw: ['Rip Saw', 'Two great blades thrown wide curve back in on the opponent, and a third comes straight down the middle.'],
};
for (const [id, ult] of Object.entries(ULTIMATES)) if (KITS[id]) (KITS[id] as { ult: readonly [string, string] }).ult = ult;

/**
 * What each art becomes at its second and third forms, said so that it stands on its own:
 * these are read on a card that comes up for a few seconds when a sword awakens, by someone
 * who may not remember what the form before did. Each says what is new first.
 */
const UPGRADES: Record<string, readonly [string, string]> = {
  emberline: ['Now three waves of fire, fanned out, each leaving the ground burning.', 'The three waves of fire now explode where they end.'],
  quickwater: ['Now five cuts instead of three, from every side.', 'Seven cuts from every side, and the last throws the opponent clear.'],
  longmercy: ['Now three pillars of moonlight, one after another, chasing the opponent.', 'Five pillars of moonlight rain down across the whole clearing.'],
  'kindly-wren': ['The grove is wider, and its thorns now cut the opponent as well as slowing them.', 'A great grove that heals, cuts, and now bursts when it fades.'],
  bellhammer: ['The landing now sends a second ring of thunder rolling out after the first.', 'The landing sends three rings of thunder rolling out, each wider than the last.'],
  'old-patience': ['Now holds five spirit blades instead of three, loosed together to hunt the opponent.', 'Now holds seven spirit blades, loosed together to hunt the opponent.'],
  barracuda: ['Swims to the opponent faster and bursts up in a wider geyser.', 'Now bursts up beneath the opponent in three geysers at once.'],
  lumba: ['The log is longer, its opening swing wider, and it stays grown for six and a half seconds.', 'Longer still, grown for eight seconds, and every swing now sends a shock down its length.'],
  scotchbonnet: ['The heat lasts longer: more time spent quicker and sharper.', 'The heat now lasts longer still.'],
  hummingbird: ['Twelve stabs into the cone ahead instead of nine.', 'Fifteen stabs, and the last now throws the opponent clear.'],
  dragonfly: ['The rush now has four parts instead of three, each a dash and a strike.', 'Five parts, and the last now throws the opponent clear.'],
  lighthouse: ['The beam is wider and hits harder.', 'The beam is wider again, and hits harder again.'],
  candlewick: ['The lit fuse now goes off twice.', 'The fuse goes off twice, and harder both times.'],
  toadstool: ['Plants three toadstools instead of two, each hitting harder.', 'Now plants four toadstools.'],
  snowglobe: ['The snow lasts longer and wears the opponent down faster.', 'The snow lasts longer still, and bites harder again.'],
  skillet: ['Holds its guard for longer, sending back whatever is thrown at it.', 'Holds its guard longer still.'],
  peacock: ['The spirit peacock stays for longer, loosing a hunting blade every second.', 'The spirit peacock stays longer still.'],
  porcupine: ['Holds the guard of quills for longer, and answers harder.', 'Holds it longer still, and the answer now throws the attacker across the clearing.'],
  harpoon: ['The sword comes down harder on whoever the line hauls in.', 'It comes down harder still.'],
  whirligig: ['The spin is longer and wider, with more strikes.', 'A long, wide spin that now chases the opponent across the clearing.'],
  buzzsaw: ['Throws two swords instead of one, fanned apart and flying further.', 'Now throws three swords, fanned apart.'],
};
for (const [id, [second, third]] of Object.entries(UPGRADES)) {
  const kit = KITS[id] as { text: readonly [string, string, string] } | undefined;
  if (kit) kit.text = [kit.text[0], second, third];
}
