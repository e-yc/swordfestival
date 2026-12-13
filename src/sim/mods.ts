/**
 * Relics. A fighter picks them up from the stage during a fight, and each one changes
 * something that matters: how the fighter survives, what follows them around, what their
 * hits or their footsteps leave behind, what the stage does for them.
 *
 * (The file and its types keep the older name "mods" from when these were small sword
 * modifiers. The entries marked `retired` are those old modifiers: no longer handed out,
 * kept only so a fight started with them explicitly still runs.)
 *
 * Pure data and seeded choices: nothing here touches rendering.
 */
import { kitFor } from './kits';
import { Rng, hashString } from './rng';

interface Relic {
  name: string;
  text: string;
  /** How many a fighter can hold. Nearly all relics are one of a kind. */
  max: number;
  /** Only useful to a sword that throws waves, swings the heavy cone, or bursts. */
  needs?: 'wave' | 'heavy' | 'burst' | 'shot';
  retired?: boolean;
}

export const MODS = {
  // Staying alive.
  phoenix: { name: 'Phoenix Feather', text: 'The first blow that would finish you does not: you rise at 20 health in a burst of flame. Once.', max: 1 },
  giant: { name: "Giant's Belt", text: 'You are a third bigger. You take much less damage and are thrown less far, hit a little harder, and move slower.', max: 1 },
  tiny: { name: 'Shrinking Cap', text: 'You are a third smaller and quicker on your feet. One attack in eight passes clean over you. You hit a little softer.', max: 1 },
  leech: { name: 'Leech Fang', text: 'Every hit heals you for nearly a third of the damage it deals.', max: 1 },
  bramble: { name: 'Bramble Coat', text: 'When you are struck, thorns fly out and hunt the one who struck you.', max: 1 },
  // Things that fight alongside you.
  moonshard: { name: 'Moon Shard', text: 'A shard circles you and, every few seconds, flies off to hunt the opponent.', max: 1 },
  missile: { name: 'Fox Rocket', text: 'Every third hit you land fires a rocket that chases the opponent and explodes.', max: 1 },
  ghost: { name: 'Paper Mask', text: 'A ghost of you follows behind and lunges at the opponent every few seconds.', max: 1 },
  frostaura: { name: "Winter's Heart", text: 'A ring of frost surrounds you. An opponent inside it is slowed and worn down.', max: 1 },
  nova: { name: 'Last Breath', text: 'When you fall below 25 health, a huge blast goes off around you. It recharges.', max: 1 },
  stormjar: { name: 'Storm Jar', text: 'Every few seconds lightning comes down where the opponent is standing.', max: 1 },
  emberboots: { name: 'Ember Boots', text: 'You leave burning ground behind you as you run.', max: 1 },
  powderkeg: { name: 'Powder Keg', text: 'Every dodge roll leaves a bomb where you were standing.', max: 1 },
  // What your hits do.
  behemoth: { name: 'Thunder Drum', text: 'Every hit you land explodes, and hits harder for it.', max: 1 },
  sticky: { name: 'Burr Bomb', text: 'One hit in three sticks a bomb to the opponent that goes off a moment later.', max: 1 },
  fireband: { name: 'Ring of Cinders', text: 'A hit that throws the opponent leaves a pillar of fire burning where they stood.', max: 1 },
  iceband: { name: 'Ring of Rime', text: 'A hit that throws the opponent freezes them solid in a blast of ice.', max: 1 },
  hook: { name: "Butcher's Hook", text: 'One hit in five drags the opponent back to you on a chain.', max: 1 },
  knuckle: { name: 'Iron Knuckle', text: 'Every fourth hit you land strikes for double.', max: 1 },
  burning: { name: 'Ember Brand', text: 'Every hit sets the opponent alight for three seconds.', max: 1 },
  frost: { name: 'Frozen Tear', text: 'Every hit chills the opponent. The third hit on someone chilled freezes them solid for a moment.', max: 1 },
  glass: { name: 'Glass Heart', text: 'You deal far more damage, and take far more.', max: 1 },
  redmask: { name: 'Red Mask', text: 'Below 40 health you hit far harder and move faster.', max: 1 },
  skull: { name: 'Cursed Skull', text: 'You hit half as hard again, but your health drains away second by second.', max: 1 },
  // What you throw.
  twin: { name: 'Mirror Shard', text: 'Every slash wave you throw splits off two more.', max: 1, needs: 'wave' },
  homing: { name: "Seeker's Eye", text: 'Everything you throw curves hard toward the opponent.', max: 1, needs: 'wave' },
  ricochet: { name: 'Rubber Blade', text: 'What you throw bounces off the treeline, twice, and flies much further.', max: 2, needs: 'wave' },
  spellblade: { name: 'Spellblade Ring', text: 'Your heavy swing throws a slash wave out of the cone.', max: 1, needs: 'heavy' },
  aftershock: { name: 'Echo Drum', text: 'Your burst goes off twice more, wider each time.', max: 2, needs: 'burst' },
  // Quiet ones, no longer handed out: a relic has to be seen.
  lodestone: { name: 'Lodestone', text: 'Every orb on the stage slides toward you.', max: 1, retired: true },
  idol: { name: 'Golden Idol', text: 'Every relic orb you take from now on gives you two relics.', max: 1, retired: true },
  mirror: { name: "Duelist's Glove", text: 'You parry far more often, and a parried blow sends half as much damage again back.', max: 1, retired: true },
  // Retired sword modifiers.
  wide: { name: 'Heavy Shot', text: 'Slash waves are wider and hit harder, but fly slower.', max: 1, needs: 'wave', retired: true },
  quickdraw: { name: 'Quickdraw', text: 'The charged slash winds up faster.', max: 1, needs: 'shot', retired: true },
  crosscut: { name: 'Crosscut', text: 'A lunge that misses throws slash waves out to both sides.', max: 1, retired: true },
  lucky: { name: 'Lucky Edge', text: 'Now and then a hit lands for double.', max: 2, retired: true },
  keen: { name: 'Keen', text: 'All damage up.', max: 3, retired: true },
  weighted: { name: 'Weighted', text: 'Throws the opponent further.', max: 2, retired: true },
  skyward: { name: 'Skyward', text: 'Launches higher.', max: 2, retired: true },
  hungry: { name: 'Hungry', text: 'The ultimate charges faster.', max: 2, retired: true },
} as const satisfies Record<string, Relic>;

export type ModId = keyof typeof MODS;

/** How rare a relic is. For now this only colours its name; every relic is still as likely as any other. */
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
const RARE: readonly ModId[] = ['bramble', 'moonshard', 'frostaura', 'fireband', 'hook', 'knuckle', 'sticky', 'spellblade'];
const EPIC: readonly ModId[] = ['giant', 'tiny', 'leech', 'missile', 'ghost', 'stormjar', 'iceband', 'frost', 'skull', 'redmask', 'homing', 'aftershock'];
const LEGENDARY: readonly ModId[] = ['phoenix', 'behemoth', 'glass', 'nova', 'twin'];
export function rarityOf(id: ModId): Rarity {
  return LEGENDARY.includes(id) ? 'legendary' : EPIC.includes(id) ? 'epic' : RARE.includes(id) ? 'rare' : 'common';
}
export const MOD_IDS = Object.keys(MODS) as ModId[];
/** The relics that can be found. */
export const RELIC_IDS = MOD_IDS.filter((id) => !(MODS[id] as Relic).retired);
/** A fighter holds this many relics. A new one past that pushes the oldest out. */
export const SLOTS = 6;

/** Whether a relic does anything for this sword: one for thrown waves is wasted on a sword that throws none. */
export function suits(swordId: string, id: ModId): boolean {
  const kit = kitFor(swordId);
  const needs = (MODS[id] as Relic).needs;
  if (!needs) return true;
  if (needs === 'shot') return kit.moves.includes('shot');
  if (needs === 'wave') return kit.caps.wave;
  return kit.caps[needs];
}

export function stacks(mods: readonly ModId[], id: ModId): number {
  let n = 0;
  for (const m of mods) if (m === id) n++;
  return n;
}

/** Add a relic to a fighter's list, dropping the oldest if they are full. */
export function addMod(mods: readonly ModId[], id: ModId): ModId[] {
  const next = [...mods, id];
  while (next.length > SLOTS) next.shift();
  return next;
}

/**
 * Draw a relic for a sword. The same seed, sword, list and occasion always draw the same
 * one. A relic already held at its limit is never drawn, nor one the sword cannot use.
 */
export function rollMod(seed: number, swordId: string, have: readonly ModId[], occasion: string): ModId {
  const rng = new Rng(hashString(`relic|${swordId}|${occasion}|${have.join(',')}`, seed >>> 0));
  rng.next();
  rng.next();
  const open = RELIC_IDS.filter((id) => stacks(have, id) < MODS[id].max && suits(swordId, id));
  // The two sizes cannot be worn together.
  const fits = open.filter((id) => !((id === 'giant' && have.includes('tiny')) || (id === 'tiny' && have.includes('giant'))));
  const pool = fits.length > 0 ? fits : RELIC_IDS;
  return pool[Math.floor(rng.next() * pool.length)];
}

/** One of the loser's relics the winner does not hold, or a fresh draw. Kept for fights run as a series. */
export function claimMod(seed: number, winnerId: string, winner: readonly ModId[], loser: readonly ModId[]): ModId {
  const rng = new Rng(hashString(`claim|${winnerId}|${winner.join(',')}|${loser.join(',')}`, seed >>> 0));
  rng.next();
  rng.next();
  const pool = [...new Set(loser)].filter((id) => stacks(winner, id) < MODS[id].max && suits(winnerId, id));
  if (pool.length === 0) return rollMod(seed, winnerId, winner, 'claim');
  return pool[Math.floor(rng.next() * pool.length)];
}
