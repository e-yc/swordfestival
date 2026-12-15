/**
 * Deterministic 1v1 sword duel, built on continuous motion: the fighters never
 * stand still. They circle each other in smooth arcs, charge, slash through
 * one another and curve back around. A clean hit chains into two more passes,
 * the last of which launches. Blades that meet clash; a read can parry or dodge.
 *
 * Same rules as the rest of the sim layer: no rendering imports, one seeded RNG,
 * fixed timestep. The outcome is a pure function of (seed, swordA, swordB).
 *
 * The clearing is a circle of RADIUS around (CENTER, CENTER). Angles in radians.
 *
 * How sword stats read in a duel:
 *   reach  -> how wide a pass connects        weight -> how far a hit throws
 *   spin   -> tempo and wind-up speed         edge   -> damage
 */
import { Rng, hashString } from './rng';
import type { GrowthTrait, SwordDef } from './match';
import { kitFor, type Element, type Kit, type Tier } from './kits';
import { addMod, rollMod, type ModId } from './mods';
import { TUNE } from './tune';

export const DT = 1 / 120;
export const CENTER = 500;
export const RADIUS = 1400;
export const BODY_R = 45;
export const MAX_HP = 100;

const CIRCLE_SPEED = 440;
const CHARGE_SPEED = 680;
const CIRCLE_TURN = 6.2; // rad/s: arcs, but tight ones: a fighter can come about in half a second
const CHARGE_TURN = 10.5;

// Seconds of wind-up before each pass of a chain. The first is long on purpose: its lane is
// drawn on the ground for that whole time, and the other fighter gets to read it.
const PASS_WINDUP = [0.32, 0.1, 0.11, 0.09, 0.09, 0.11];
// Damage as multiples of edge, by the kind of hit.
const MOVE_DAMAGE = { ground: 0.28, launcher: 0.28, air: 0.2, spike: 0.6, finisher: 0.72, juggle: 0.2, homer: 0.78, midair: 0.95 } as const;
/**
 * The combos a first cut can lead into: what each cut after it does. Ground strings of two
 * to five cuts ending in a finisher; air combos of every length from a pop-and-spike to a
 * six-cut juggle; and strings that start on the ground and go up part-way through.
 */
const COMBOS: Link[][] = [
  ['finisher'],
  ['ground', 'finisher'],
  ['ground', 'ground', 'finisher'],
  ['ground', 'ground', 'ground', 'finisher'],
  ['launcher', 'spike'],
  ['launcher', 'air', 'spike'],
  ['launcher', 'air', 'air', 'spike'],
  ['launcher', 'air', 'air', 'air', 'spike'],
  ['launcher', 'air', 'air', 'air', 'air', 'spike'],
  ['ground', 'launcher', 'air', 'spike'],
  ['ground', 'ground', 'launcher', 'air', 'air', 'spike'],
  // Juggles: the attacker stays on the ground, bats the victim back up each time they come
  // down, and ends it with a full swing that sends them across the clearing.
  ['launcher', 'homer'],
  ['launcher', 'juggle', 'homer'],
  ['launcher', 'juggle', 'juggle', 'homer'],
  ['launcher', 'juggle', 'juggle', 'juggle', 'homer'],
  ['ground', 'launcher', 'juggle', 'juggle', 'homer'],
  // Cuts into another move altogether.
  ['heavy'],
  ['ground', 'heavy'],
  ['ground', 'ground', 'heavy'],
  ['throw'],
  ['ground', 'throw'],
  ['ground', 'ground', 'ground', 'throw'],
  ['art'],
  ['ground', 'art'],
  ['ground', 'ground', 'art'],
];
const JUGGLE_ROUTES = COMBOS.filter((r) => r.includes('homer')).length;
const AIR_ROUTES = COMBOS.filter((r) => r.includes('launcher')).length - JUGGLE_ROUTES;
const GROUND_STANDARD = 1; // the combos every other is weighed against
const AIR_STANDARD = 7;
// Getting out. Between any two links of a sequence the one caught in it may roll clear;
// the longer it has gone on, and the slower the move being linked into, the likelier.
const BREAK_BASE = 0.1;
const BREAK_GROW = 0.08; // per link already taken
const BREAK_SLOW = 0.12; // extra against a heavy swing, a grab or an art
// Picking up. When someone is slammed into the ground the attacker may get to them before
// they recover and start again. Each time it works in one combo it is less likely to work again.
const P_EXTEND = 0.55;
const EXTEND_FADE = 0.6; // the chance is multiplied by this for every pick-up already made
const EXTEND_WINDOW = 0.7; // seconds the attacker has to get there
// Long combos wear out: from the fourth hit on, each hit does a little less than the last.
const COMBO_FREE = 3;
const COMBO_FADE = 0.07;
const COMBO_FLOOR = 0.3;
const AIR_OVER = 165; // how far past the victim an air cut carries
const AIR_SWING = 1.05; // radians each air cut leaves off the straight line: 60 degrees
const AIR_DRIFT = 260; // sideways speed each air cut gives the victim
// Following up. Nobody knocks an opponent down or into the air and then wanders off: they
// pick what comes next, and time it to land as the other one becomes hittable again. If
// there is something on the stage they can fetch and still be back in time, they fetch it first.
// Finishers. The swing that ends a juggle and the spike that ends an air combo are the same
// for every sword; the swords listed here add something of their own to them. The rule for
// what may be added: only after the blow has landed. The wind-up, the swing, the frames on
// impact and the flight are what make the move, and anything that interrupts one of those,
// or stands in for it, makes it worse.
export const OWN_FINISH = new Set(['bellhammer', 'old-patience', 'barracuda']);
// The ultimate is not a bigger art: it is a move of its own, one per sword (see castUlt).
const ULT_CAST = 0.3; // seconds between the end of the flourish and the ultimate going off
const ULT_RECOVER = 0.55; // and before its user can move again
const ULT_RANGE = 1250; // how close the opponent has to be for it to be worth using
const ULT_WARN = 0.36; // how long an ultimate's blasts show on the ground before they land
const ULT_POWER = 1; // what every part of an ultimate is multiplied by
const FOLLOW_MARGIN = 0.35; // seconds to spare an errand must leave
// Being followed up on must not decide a fight by itself: for a moment after getting back
// up a fighter takes less from whatever lands, as they are braced for it.
const WAKE_BRACE = 0.6; // what a hit does to someone just risen
const WAKE_BRACE_T = 1.3; // seconds it lasts
const HOLD_EXTRA = 0.45; // how much longer a grab holds when something is being called down on them
const P_AERIAL = 0.7; // how often a chain goes up instead of ending on the ground
const P_JUGGLE = 0.3; // and how often, beside that, it becomes a juggle from the ground
// The juggle. Each hit has to be timed: it lands as the victim falls to the height of the swing.
const BAT_Z = 150; // how high the victim is when a juggle hit meets them...
const HOMER_Z = 95; // ...and when the last swing does: chest height
const BAT_POP = 900; // how hard the launcher pops someone who is about to be juggled
const BAT_VZ = 780; // each juggle hit sends them back up, a little less every time
const BAT_FADE = 0.92;
const BAT_SETUP = 1080; // the last juggle hit goes higher, to leave room to wind up
export const BAT_LEAD = 0.13; // seconds before the hit that the swing starts
export const DASH_LEAD = 0.2; // the dash sets off sooner: it has ground to cover first
// The last swing is not always a batter's. Some drop low a few strides off and go through
// them at a run instead: the same blow, delivered as a dash.
const P_BAT_DASH = 0.4;
const DASH_OFF = 300; // how far off the dasher sets...
const DASH_PAST = 170; // ...and how far past them the dash carries
const BAT_SPEED = 680; // how fast the attacker gets under them
const BAT_AFTER = 0.34; // follow-through after the last swing
const HOMER_SPEED = 2300; // batted flat and fast...
const HOMER_UP = 400;
const HOMER_SKIPS = 2; // ...skipping off the ground on the way
// Some swings are popped up instead of driven: not as far at first, but they come down
// hard and bounce high, three times, before they stop.
const P_HOMER_POP = 0.4;
const POP_SPEED = 1250;
const POP_UP = 820;
const POP_SKIPS = 3;
const POP_BOUNCE = 760; // how hard the first bounce throws them back up...
const DRIVE_BOUNCE = 520;
const BOUNCE_KEEP = 0.72; // ...and how much of that each bounce after it keeps
const GRAVITY = 1900;
const POP_VZ = 1250; // the launcher: straight up
const JUGGLE_G = 900; // a juggled fighter floats: under half normal gravity while the hits keep coming
const JUGGLE_HANG = 0.4; // seconds after the last hit before normal gravity returns
const JUGGLE_VZ = 1000; // each air cut bounces the victim higher still
const SPIKE_VZ = -3400;
const FALL_G = 2800; // attackers drop fast once the chain is over
const PASS_SPEED = 2400;
const REEL_TIME = 0.5;
const LAUNCH_SPEED = 1000;
const DOWN_TIME = 0.4;
const GETUP_TIME = 0.3;
const DODGE_SPEED = 760;
const DODGE_TIME = 0.36; // a full roll; only its first instant is untouchable
const P_WAKE_ROLL = 0.6; // how often a downed fighter rolls clear instead of standing where they fell

const AOE_R = 380; // the burst: a ring around the attacker
const AOE_WINDUP = 0.6;
const AOE_RECOVER = 0.4; // left open afterwards if it whiffs
const AOE_COOLDOWN = 7;
const AOE_DAMAGE = 0.7;
const P_EVADE = 0.45; // roll out of a burst
const P_PUNISH = 0.2; // or lunge in and stop it
const WAVE_CHARGE = 1.0; // the charged slash: a full second of wind-up...
const WAVE_LOCK = 0.3; // ...the last part of it with the aim fixed
const WAVE_SPEED = 2200;
const WAVE_RANGE = 1500;
const WAVE_HALF = 110;
const WAVE_DAMAGE = 0.9;
const WAVE_COOLDOWN = 6;
const WAVE_RECOVER = 0.3;
const LIGHT_WINDUP = 0.14; // the light cut: almost no warning, short reach, starts a combo
const LIGHT_DAMAGE = 0.2;
const LIGHT_RECOVER = 0.2; // open for a moment if it misses
const HEAVY_WINDUP = 0.4; // the heavy swing: a cone in front, thrown clear if caught in it
const HEAVY_R = 330;
const HEAVY_SPREAD = 0.6; // half-angle, radians
const HEAVY_DAMAGE = 1.35;
const HEAVY_RECOVER = 0.32;
// The rising cut: a heavy swing thrown upward at someone coming through the air within reach.
const P_RISER = 0.5; // how often a flight is met with one, if it passes close enough
export const RISER_WIND = 0.3;
const RISER_STEP = 780; // how fast they get under them while it winds up
const RISER_REACH = 210; // how far off, along the ground, it still reaches
const RISER_LOW = 90; // and between what heights
const RISER_HIGH = 430;
const RISER_POWER = 0.85; // of a heavy swing
const RISER_UP = 1250; // it sends them on up...
const RISER_OUT = 620; // ...and away
const RISER_EVERY = 4; // seconds before another
const ULT_DAMAGE = 1.5;
const ULT_LAUNCH = 1350;
const CRASH_DAMAGE = 3;
// The midair followup. Some swings that end a juggle, and some fully charged heavy swings,
// send them straight up instead of away. Whoever sent them stays below: watches them go,
// drops into a crouch with the blade held behind in both hands and gathers, then goes up
// after them and hits them out of the sky. It throws them further than anything else does.
const P_LOFT_HOMER = 0.4; // how often the swing that ends a juggle goes up
const P_LOFT_SMASH = 0.5; // and a fully charged heavy swing
const LOFT_VZ = 2050; // how hard they are sent up: high enough to be worth the wait
const LOFT_DRIFT = 240; // and how fast they drift meanwhile
const FOLLOW_AFTER = 0.28; // seconds after the blow before the one below does anything
export const FOLLOW_WATCH = 0.14; // watching them go
export const FOLLOW_CROUCH = 0.34; // gathering
export const FOLLOW_LEAP = 0.14; // the leap itself
const MIDAIR_SPEED = 3000; // how fast they leave when it lands
const MIDAIR_DOWN = 350; // driven down as well as away
// Any launch at all may be followed the same way, if whoever is on the ground is free to and
// there is air enough left under them: a quicker gathering, the same leap, the same blow.
const P_CHASE = 0.25;
const IDLE_MAX = 0.9; // longest a fighter will stand under someone in the air with nothing to do, in seconds
const IDLE_HIGH = 140; // how high they must still be, when the leap arrives, to go up after them
const IDLE_REACH = 560; // and how near
const LEAPS_MAX = 2; // times anyone is gone up after before they are next on their feet, however it comes about
const LEAP_FADE = 0.72; // what each leap after the first is worth, of the one before
const LEAP_WISE = 0.2; // added to the chance of dodging a leap in the air, for every one already taken
const CHASE_WATCH = 0.02;
const CHASE_CROUCH = 0.2;
// A sword that throws something may shoot them out of the air instead: a short aim that
// follows them as well as it can, then the shot, which lands only if the aim was true.
const P_SKEET = 0.6;
const SKEET_EVERY = 5; // seconds before the same fighter may try it again
/** The swords that throw something: a slash wave as a plain move, or an art that leaves the hand. */
export const SHOOTS: ReadonlySet<string> = new Set(['fire', 'stone', 'boomerang', 'beam']);
export const SKEET_AIM = 0.34;
const SKEET_TURN = 4.2; // how fast the aim comes round, radians a second
const SKEET_TRUE = 0.16; // how far off it may be and still hit
const SKEET_POWER = 0.8;
const CARRY_SPEED = 820; // what the leap leaves its user with once the blow is struck: on through, the way it was swung
const CARRY_UP = 160; // and still rising
const CARRY_FADE = 1.6; // how fast the air takes it off them
// The cut that ends an air chain does not always go down. Some of the time it comes across
// instead, and they leave flat and fast, to skip over the grass and meet the wall.
const P_SPIKE_SIDE = 0.4;
const SIDE_SPEED = 2000;
const SIDE_UP = 140;
// The day's conditions. Some fights are fought under a rule of their own, drawn from the seed.
export type Rule = 'calm' | 'windy' | 'treasure' | 'storm' | 'bounty';
export const RULES: Record<Rule, { name: string; text: string; odds: number }> = {
  calm: { name: 'Calm', text: 'Nothing out of the ordinary.', odds: 36 },
  windy: { name: 'Windy', text: 'Anyone in the air is carried on the wind, and stays up longer.', odds: 18 },
  treasure: { name: 'Treasure', text: 'Both fighters start with three relics.', odds: 16 },
  storm: { name: 'Thunderstorm', text: 'Lightning comes down on the clearing. It does not take sides.', odds: 15 },
  bounty: { name: 'Bounty', text: 'Relics turn up twice as often.', odds: 15 },
};
const WIND_PUSH = 620; // how hard the wind pushes someone in the air, units a second, each second
const WIND_FLOAT = 0.68; // and how much of their weight is left
const WIND_AIR = 120; // how fast it carries a fighter who is fighting in the air
const STORM_EVERY: [number, number] = [4.5, 7.5];
const STORM_R = 185;
const STORM_WARN = 0.95;
const STORM_POWER = 0.65;
// The wall. Whoever is thrown into the treeline comes back off it: the harder and squarer
// they hit, the more of that speed they keep and the more it costs them.
const WALL_MIN = 250; // slower than this into the wall and they only slide along it
const WALL_KEEP: [number, number] = [0.35, 0.75]; // share of the speed into the wall that comes back out, soft hit to hard
const WALL_SLIDE = 0.8; // share of the speed along the wall that is kept
const WALL_HITS = 3; // crashes that cost health in one flight; after that they only bounce
// The heavy swing is charged. The longer it is held the wider it sweeps, the harder it
// hits and the further it throws: three levels.
export const SMASH_TIERS = 3;
const SMASH_HOLD = [1, 1.9, 3.0]; // wind-up, as multiples of the plain swing's
const SMASH_POWER = [1, 1.5, 2.2]; // damage
const SMASH_THROW = [720, 1400, 2300]; // how fast they leave...
const SMASH_LIFT = [540, 470, 430]; // ...and how high
const SMASH_SPREAD = [0.6, 0.78, 0.95]; // half-angle of the cone, radians
const SMASH_REACH = [0, 30, 70]; // added to its radius

// Sword modifiers.
const KEEN = 0.09; // damage per stack
const GLASS_DEALT = 1.6;
const GLASS_TAKEN = 1.45;
const BURN_RATE = 0.09; // of edge, per second, per stack
const TWIN_FAN = 0.26; // radians between split waves
const WIDE_HALF = 0.6;
const HOMING_TURN = 3.6; // rad/s per stack

// Signature arts.
/** Seconds of flourish before an art's own wind-up begins: the part the close-up is there to show. */
export const FLOURISH = 0.4;
export const FLOURISH_ULT = 0.6;
// The pose is struck in full the first time a fighter uses the art (and the first time they use
// the ultimate). After that everyone has seen it: it is over in about half the time.
const FLOURISH_AGAIN = 0.22;
const FLOURISH_ULT_AGAIN = 0.34;
const ULT_PER_HIT = 6; // ultimate gauge for landing a hit...
const ULT_PER_BLOW = 4; // ...and for taking one
const ULT_WEIGHT = 14;
// A fight should end on its biggest move. The first time a fighter falls this low their
// ultimate fills at once, and anyone whose opponent is this low reaches for theirs first.
const LAST_STAND_HP = 30;
// An ultimate finishes: for this long after it starts, everything its user lands on an
// opponent already at their last stand is multiplied.
const ULT_SURGE = 2;
const ULT_SURGE_T = 7;
const ULT_KILL_WEIGHT = 4; // times ULT_WEIGHT when the opponent is in reach of the end
const SIG_LOCKOUT = 2.5; // seconds before the art can be used again, energy allowing
const ENERGY_REGEN = 1;
const ENERGY_HIT = 1.8; // for landing a hit
const ENERGY_BLOW = 1; // for taking one // per second; hits add more
const DIVE_SPEED = 900;
const DIVE_MAX = 1.7; // seconds under before it must surface
// Arts and ultimates aimed into the air.
const AIR_ANSWER: [number, number] = [600, 950]; // how fast the one who answered in the air is carried along the swing: spiking down, and across
const RACE_MARGIN = 70; // how much nearer to an orb the opponent must be for it to be given up as theirs
const PROWL_SPEED = 190; // the slow walk round someone who is down, while waiting to punish them
const WALL_SCATTER = 0.42; // radians either way that a bounce off the treeline is turned
const WAVE_CLIMB = 1700; // how fast an aimed wave gains or loses height, units/s
const AIR_LEVEL = 170; // how near in height something aimed has to be to connect
const SNAP_FLOURISH = 0.14; // the flourish when there is no time for one: the target is in the air
const SNAP_WIND = 0.6; // and that much of the usual wind-up
const P_AIR_ART = 0.6; // chance to aim a ready art at someone who has just been sent flying
const CARRY = 0.55; // how much of the way they were already moving goes into where an art sends them
const CARRY_MAX = 2300;
const AIR_NUDGE = 200; // a light cut from an art, taken in the air: along the cut, and up a little
const AIR_POP = 300;
/** Arts that can be aimed at someone in the air, and roughly how long each takes to reach them once let go. */
const AIR_ARTS: Partial<Record<Element, number>> = { fire: 0.3, water: 0, moon: 0.3, thunder: 0.6, stone: 0.4, dive: 0.5, spin: 0.3, rekka: 0, mark: 0, tether: 0, boomerang: 0.3, flurry: 0.1, beam: 0, log: 0 };
const SIG_WEIGHT = 5; // how strongly a sword prefers its art when it is ready
const SIG_WINDUP: Record<Element, number> = { fire: 0.7, water: 0.35, moon: 0.5, bloom: 0.45, thunder: 0.35, stone: 0.2, dive: 0.3, log: 0.5, spin: 0.3,
  counter: 0.15, install: 0.4, rekka: 0.2, reflect: 0.15, trap: 0.3, mark: 0.3, summon: 0.4, tether: 0.25,
  boomerang: 0.35, field: 0.4, flurry: 0.6, beam: 1.3,
};
const BLINK_GAP = 0.13;
const LEAP_TIME = 0.6;
const ORB_EVERY = 1.5;

const P_COUNTER = 0.2; // answer a charge with your own: the blades clash
// Parrying. Any attack that reaches a fighter who is on their feet and free can be parried.
// The more often the attacker has leaned on that kind of attack, the likelier the attempt
// and the likelier it works.
const PARRY_TRY = 0.24;
const PARRY_TRY_GROW = 0.1; // per earlier use of the same kind of attack
const PARRY_OK = 0.55;
const PARRY_OK_GROW = 0.12;
const PARRY_REFLECT = 0.4; // share of the attack's damage sent back
const PARRY_STUN = 1.6; // seconds the attacker is left dazed
// Someone thrown clear is not helpless. A followup or a punish coming at them in the air may be
// turned aside; one timed for where they touch the ground may be rolled out from under.
const P_FLIGHT_PARRY = 0.22;
const P_TECH = 0.35;
// Projectiles are seen coming, so they are tried for more often. One turned back flies at its
// sender, a little faster and harder each time it changes hands.
const DEFLECT_TRY = 0.3;
const DEFLECT_TRY_NICK = 0.14; // thorns and shards: small, and many
const DEFLECT_OK = 0.7;
const DEFLECT_GAIN = 1.15;
const USE_FADE = 25; // seconds for one use of a move to be forgotten
// Throws. A grab at arm's length that cannot be parried; the victim is lifted, then hurled
// in a chosen direction, hits the ground and skips, like the end of an air combo.
const GRAB_R = 140; // centre to centre
const THROW_WINDUP = 0.22;
const THROW_HOLD = 0.38; // lifted overhead before the release
const THROW_RECOVER = 0.5; // left open if the grab closes on nothing...
const DASH_RECOVER = 0.7; // ...and for longer if it was a dash at them from range
const DASH_GRAB_WINDUP = 0.34; // the dash grab shows its lane first, like a lunge
const DASH_GRAB_FAR = 640; // how far off it can be started from
const DASH_GRAB_SPEED = 1900;
const WHIFF_PUNISH = 1.4; // what a hit does to someone caught recovering from a grab that missed
// Feints. A fighter winding up a lunge, a heavy swing or a grab may drop it half-way: when
// the other is winding up the very same thing, when the other has plainly read it, or now
// and then for no reason at all. The one who was about to dodge may dodge anyway.
const P_FEINT_READ = 0.3; // dropped when the other has read it or is doing the same
const P_FEINT_COLD = 0.02; // dropped for nothing
const P_BITE = 0.55; // how often the reader goes through with the dodge
const FEINT_EVERY = 2.5; // seconds before the same fighter feints again
const P_MIRROR = 0.45; // how often a fighter goes ahead with the very move the other is already winding up
const THROW_DAMAGE = 0.95;
const THROW_SPEED = 1250;
const P_TOSS = 0.4; // how often a grab ends in a toss straight up, to be followed into the air
// A juggled fighter can stop an air cut blade on blade, break the combo and spike the attacker down.
// Each cut already taken in the chain makes it likelier.
export const AIR_CLASH = 0.26; // blades locked, the two held apart
const AIR_HOLD = AIR_CLASH + 0.16; // then the sword comes up, and down // the catch, the turn and the wind-up, hanging in the air, before the release
const P_AIR_DODGE = 0.14; // chance, at each hit taken in the air, to dodge it: once per time in the air
const AIR_DODGE_GROW = 0.07; // more for every hit already taken in this string
const AIR_DODGE_WEAR = 0.5; // what each air dodge already made in the fight leaves of the chance of the next
const AIR_DODGE_SPEED = 1350; // how fast it carries them sideways: held for the whole turn, then the air takes it off them
const AIR_DODGE_SAFE = 0.24; // seconds nothing can touch them; after that they are falling, open, and can do nothing till they land
const AIR_DODGE_REACH = 220; // how low they must have dropped before something on the ground can reach them
const AIR_DODGE_PUNISH = 1.3; // what a hit is worth on someone caught after an air dodge
const P_GREEDY = 0.24; // chance, sent flying with nothing coming at them, to air dodge anyway to be down sooner
const GREEDY_LAG = 0.44; // and the longer landing that costs
const P_READ_DODGE = 0.6; // chance the other one goes to punish an air dodge
const P_READ_GREEDY = 0.95; // and a greedy one
export const AIR_DODGE_TIME = 0.22; // seconds the tuck and turn lasts
const AIR_DODGE_LAG = 0.3; // seconds stuck on landing, open to anything
const AIR_BREAK = 0.03;
const AIR_BREAK_GROW = 0.04;
const DODGE_IFRAME = 0.22; // the untouchable start of a roll; after it, a roll can be hit
const EVADE_BIG = 3; // damage a roll must slip for it to count as a great escape
const P_DODGE = 0.22;
const P_DODGE_ULT = 0.25;

const RAMP_START = 65;
const RAMP_RATE = 0.5;
export const MAX_TIME = 110;

/** Every hit is scaled by this: it sets how long a fight runs. */
const DAMAGE = 0.39;

// Orbs on the stage. Modifiers, awakenings and healing are all picked up during the fight.
const PICKUP_R = 80; // how close a fighter must come
const PICKUP_LIFE = 22; // seconds an orb waits before fading
const PICKUP_MAX = 6; // on the stage at once
const MOD_EVERY: [number, number] = [4, 5.6]; // a relic about every five seconds, where it was every six and a half
const HEAL_EVERY: [number, number] = [11, 15];
const HEAL_AMOUNT = 16;
/**
 * Sword energy needed to wake to the second form, and then again to the third. It builds
 * with every point of damage dealt, and on its own as the sword heats up through the fight.
 */
export const WAKE_DAMAGE = [40, 64] as const;
const SWORD_HEAT = 0.6; // sword energy per second, whatever happens
const CHASE = 1.05; // closing in on someone is a little faster than anything else, so nobody runs for ever

export type Side = 0 | 1;
export type AttackKind = 'pass' | 'ult' | 'aoe' | 'wave' | 'light' | 'heavy' | 'throw';
/** The ways a fighter can open an exchange. */
export type Plan = 'lunge' | 'light' | 'heavy' | 'burst' | 'shot' | 'sig' | 'ult' | 'throw';
export type FState =
  | 'run' | 'slash' | 'ult' | 'dodge' | 'reel'
  | 'bat' // under a juggled opponent, timing the next swing
  | 'follow' // the midair followup: watching, gathering, then going up after them
  | 'air' // popped up and still hittable: the juggle
  | 'spiked' // driven back down
  | 'fall' // an attacker dropping out of an air chain
  | 'aoe' // charging and releasing a burst
  | 'charge' // winding up a projectile slash
  | 'light' // a quick cut
  | 'heavy' // winding up and releasing the cone swing
  | 'sig' // the sword's signature art
  | 'throw' // reaching for a grab, then holding and hurling the opponent
  | 'held' // grabbed and lifted, about to be thrown
  | 'launched' | 'down' | 'getup' | 'dead';
/** What a landed hit does to its victim. */
export type Move = 'ground' | 'launcher' | 'air' | 'spike' | 'finisher' | 'ult' | 'blast' | 'wave' | 'heavy' | 'throw' | 'juggle' | 'homer' | 'midair';

/**
 * One link of a sequence: a cut of some kind, or another move altogether that the cuts
 * lead into: the heavy swing, a grab, or the sword's art.
 */
export type Link = Move | 'art';

/** A slash sent travelling across the clearing. */
export interface Wave {
  id: number;
  owner: Side;
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** Distance it can still travel. */
  left: number;
  half: number;
  /** Damage, as a multiple of a plain wave's. */
  power: number;
  speed: number;
  /** Times it can still bounce off the treeline. */
  bounces: number;
  /** How hard it steers toward the opponent, rad/s. */
  turn: number;
  /** A plain slash, a wave of fire that burns the ground, or a small spirit blade. */
  kind: 'slash' | 'fire' | 'blade';
  /** What it does to whoever it hits: throws them clear, staggers them, or only nicks them and passes. */
  move: 'wave' | 'ground' | 'nick';
  /** Explodes where it ends. */
  boom: boolean;
  /** Times it has been parried back and forth. */
  rally?: number;
  /** Distance until a fire wave next sets the ground alight. */
  drop: number;
  /** A thrown sword on its way out: it turns round and comes back. */
  back: boolean;
  /** Height off the ground. Only a wave from an art or an ultimate leaves it: those are aimed at whoever they are after. */
  z: number;
  /** Thrown by an art or an ultimate. */
  art: boolean;
}

/** A patch of ground that does something to whoever stands in it. */
export interface Zone {
  id: number;
  owner: Side;
  kind: 'fire' | 'grove' | 'trap' | 'field';
  x: number;
  y: number;
  r: number;
  /** Seconds it has left, and how long it began with. */
  left: number;
  dur: number;
  /** How strong the art that made it was. */
  lv: number;
}

/** How a wave differs from the plain charged slash. */
interface WaveShape {
  kind?: Wave['kind'];
  half?: number;
  speed?: number;
  turn?: number;
  left?: number;
  move?: Wave['move'];
  boom?: boolean;
  back?: boolean;
}

/** An orb lying on the stage. Whoever reaches it first takes it. */
export interface Pickup {
  id: number;
  kind: 'mod' | 'heal';
  x: number;
  y: number;
  /** Seconds before it fades. */
  left: number;
}

/** What kind of blast a ring on the ground was. */
export type BlastKind = 'burst' | 'moon' | 'thunder' | 'ember' | 'bloom' | 'geyser';

/** A blast that is on its way: an Aftershock, a pillar of moonlight, a ring of thunder. */
interface Pulse {
  /** The step its ring appears on the ground, and the step it lands. */
  warnAt: number;
  at: number;
  warned: boolean;
  owner: Side;
  x: number;
  y: number;
  r: number;
  power: number;
  kind: BlastKind;
  move: 'blast' | 'ground' | 'launcher';
  aftershock: boolean;
  /** Set off by an art or an ultimate: it reaches whoever is over it, however high. */
  art: boolean;
}

export interface DuelFighter {
  x: number;
  y: number;
  /** Direction of travel while running. */
  heading: number;
  /** Speed along the heading while running. */
  speed: number;
  /** Signed turn rate last step, rad/s. Lets the view bank into corners. */
  turn: number;
  /** Knockback velocity while reeling, flying or dodging. */
  vx: number;
  vy: number;
  /** Which way the body faces. */
  facing: number;
  /** Height off the ground, and vertical speed. */
  z: number;
  vz: number;
  hp: number;
  state: FState;
  /** Seconds in the current state. */
  t: number;
  /** State duration; for slash and ult, the wind-up. */
  dur: number;
  intent: 'circle' | 'charge';
  /** Which pass of the chain, 1 to 3. */
  combo: number;
  resolved: boolean;
  /** slash/ult: the lunge has started. */
  travelling: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  travelTime: number;
  z0: number;
  z1: number;
  /** This chain goes up: launcher, air hits, spike. Otherwise it ends in a ground finisher. */
  aerial: boolean;
  bigLaunch: boolean;
  meter: number;
  /** Consecutive hits landed in the current chain. */
  chain: number;
  hitsLanded: number;
  bonusEdge: number;
  bonusSpin: number;
  bonusReach: number;
  dodgeSide: 1 | -1;
  dazed: number;
  landed: boolean;
  // Bookkeeping, still part of the deterministic state.
  strafe: 1 | -1;
  tempo: number;
  chargeT: number;
  invuln: number;
  counter: boolean;
  parry: boolean;
  react: 'dodge' | null;
  reactAt: number;
  chainNext: boolean;
  /** Seconds left of being braced after getting up: see WAKE_BRACE. */
  brace: number;
  /** The heavy swing under way: how far it is charged (1 to 3), and which way it sweeps (1 or -1). */
  smash: number;
  sweep: number;
  /** Times this flight has hit the wall. */
  wallHits: number;
  /** Whether the grab under way is a dash at them from range. */
  dashGrab: boolean;
  /** Whether the wind-up under way has already been considered for a feint. */
  feintSeen: boolean;
  /** What this fighter means to do to an opponent who is down, decided when they went down. */
  follow: 'heavy' | 'throw' | 'sig' | 'ult' | 'shot' | 'orb' | 'done' | null;
  /** The pickup being fetched first, when that is the plan. */
  followOrb: number;
  /** Whether the grab under way is holding them still for something to strike, not to throw them. */
  holdStrike: boolean;
  /** Times a batted fighter will still skip off the ground before coming to rest. */
  skips: number;
  /** How hard the next of those skips throws them back up. */
  bounce: number;
  /** Juggle hits landed in the run under way. */
  bats: number;
  /** Whether the swing that ends this juggle is a dash through them, not a swing from a stance. */
  batDash: boolean;
  after: number;
  /** The opening this fighter has decided on and is moving to deliver. */
  plan: Plan;
  /** The chain in progress was opened by a light cut: one follow-up, then it ends. */
  short: boolean;
  crashed: boolean;
  /** The line of this lunge was fixed when it was telegraphed. */
  locked: boolean;
  cdAoe: number;
  cdWave: number;
  /** Seconds left on fire, and what it costs per second. */
  burn: number;
  burnDps: number;
  /** Seconds left chilled. */
  chill: number;
  /** Hits landed when the current lunge began, to tell afterwards whether it connected. */
  mark: number;
  cdSig: number;
  /** Steps of the signature art done so far. */
  sigN: number;
  /** Untouchable for this part of the art: mid-blink, or in the air on a leap. */
  safe: boolean;
  /** Spirit blades gathered, and the clock toward the next. */
  orbs: number;
  orbT: number;
  /** Seconds the sword stays grown (Lumba), and how far it grew. */
  big: number;
  bigLv: number;
  /** Holding a guard: 1 answers whatever strikes it with a great cut, 2 turns waves back and answers lightly. */
  guard: number;
  /** Seconds left transformed: quicker, sharper, and light cuts open full sequences. */
  install: number;
  /** A charge stuck on this fighter: seconds until it goes off, how hard, and how many times. */
  fuse: number;
  fusePow: number;
  fuseN: number;
  /** Seconds a summoned familiar stays, and the clock to its next shot. */
  summon: number;
  summonT: number;
  // Relics.
  /** The Phoenix Feather has been spent. */
  rose: boolean;
  /** Whether this fighter's last stand has come: see LAST_STAND_HP. */
  stood: boolean;
  /** Seconds left of the ultimate's surge: see ULT_SURGE. */
  surge: number;
  /** Clocks for the Moon Shard and the Storm Jar, and ground covered toward the next patch of fire from the Ember Boots. */
  shardT: number;
  stormT: number;
  bootD: number;
  /** Hits landed toward the Iron Knuckle's fourth, and hits taken while chilled toward the Frozen Tear's third. */
  knuck: number;
  chillHits: number;
  /** Relic clocks and counters, by name. Clocks count down to zero. */
  rt: Record<string, number>;
  /** Slammed down and open to a pick-up: can be hit while bouncing or lying there. */
  otg: boolean;
  /** Seconds left to reach a slammed opponent and go on with the combo, and how many times it has been done in this one. */
  extendT: number;
  extended: number;
  /** The ultimate gauge, 0 to 100. */
  ultMeter: number;
  /** Strength of the art in progress: the sword's form, or two beyond it for the ultimate. */
  sigLv: number;
  sigUlt: boolean;
  /** How much this fighter has leaned on each kind of attack lately. */
  uses: Partial<Record<AttackKind, number>>;
  /** The sequence in progress: what follows the first hit, link by link. Chosen when it lands. */
  route: Link[];
  /** The move under way was linked out of the one before it, not started cold. */
  linked: boolean;
  /** Scales each hit so a long combo and a short one are worth about the same. */
  routeScale: number;
  /** This roll has already slipped an attack. */
  slipped: boolean;
}

export type DuelEvent =
  | { type: 'swing'; step: number; fighter: Side; n: number }
  /** A fighter commits to an opening move. */
  | { type: 'move'; step: number; fighter: Side; move: Plan | 'ult' }
  /** A sword begins its signature art. */
  /** `air` when it is aimed up at someone off the ground. */
  | { type: 'sig'; step: number; fighter: Side; name: string; tier: Tier; element: Element; ult: boolean; air?: boolean }
  | { type: 'blink'; step: number; fighter: Side; x0: number; y0: number; x1: number; y1: number; z0?: number; z1?: number }
  | { type: 'zone'; step: number; fighter: Side; id: number; kind: Zone['kind']; x: number; y: number; r: number }
  /** A line thrown at the opponent; `hit` if it caught them and is hauling them in. */
  | { type: 'tether'; step: number; fighter: Side; x0: number; y0: number; x1: number; y1: number; hit: boolean; z1?: number }
  /** A beam, fired after a long wind-up: a lane `half` wide either side, burning for `dur` seconds. `pitch` is how far it is tilted up. */
  | { type: 'beam'; step: number; fighter: Side; x: number; y: number; ang: number; len: number; half: number; dur: number; pitch?: number }
  /** A fighter takes an orb: a modifier (named) or healing. */
  | { type: 'pickup'; step: number; fighter: Side; id: number; kind: Pickup['kind']; x: number; y: number; mod: ModId | null; heal: number; pop: boolean }
  | { type: 'feint'; step: number; fighter: Side; x: number; y: number; bit: boolean }
  | { type: 'whiff'; step: number; fighter: Side; x: number; y: number; dash: boolean }
  | { type: 'punish'; step: number; fighter: Side; x: number; y: number }
  /** Caught on the bounce: hit again while coming off the wall or skipping across the ground. */
  | { type: 'intercept'; step: number; fighter: Side; x: number; y: number; z: number }
  /** The rule this fight is fought under, said once at the start; and each bolt of a storm as it is called down. */
  | { type: 'rule'; step: number; rule: Rule; wx: number; wy: number }
  | { type: 'bolt'; step: number; x: number; y: number }
  /** A shot at someone in the air: from where, to where, and whether it was on target. */
  | { type: 'skeet'; step: number; fighter: Side; x0: number; y0: number; x1: number; y1: number; z1: number; hit: boolean; aim: boolean }
  /** A sword has dealt enough damage to wake to its next form. */
  | { type: 'awaken'; step: number; fighter: Side; form: Tier }
  | { type: 'heavy'; step: number; fighter: Side; x: number; y: number; ang: number; r: number; spread: number; tier: number; sweep: number }
  | { type: 'riser'; step: number; fighter: Side; stage: 'wind' | 'cut'; x: number; y: number; tx: number; ty: number; tz: number; hit: boolean }
  /** The midair followup, stage by stage: they have been sent up, the one below starts to gather, then leaves the ground. */
  | { type: 'followup'; step: number; fighter: Side; stage: 'loft' | 'crouch' | 'takeoff'; x: number; y: number }
  /** A charged swing has landed: how hard, on whom, and how fast they left. */
  | { type: 'smash'; step: number; fighter: Side; tier: number; x: number; y: number; ang: number; speed: number; damage: number }
  /** A ground warning: the lane a lunge will take, or the ring a burst will fill. Shown for `dur` seconds. */
  | { type: 'warn'; step: number; fighter: Side; shape: 'lane' | 'ring' | 'cone' | 'arc'; x0: number; y0: number; x1: number; y1: number; r: number; dur: number; ult: boolean; track: boolean; ang: number; spread: number }
  | { type: 'wave'; step: number; fighter: Side; id: number; x: number; y: number; dx: number; dy: number; half: number; kind: Wave['kind'] }
  /** A sword modifier did something worth pointing at. */
  | { type: 'mod'; step: number; fighter: Side; mod: ModId; x: number; y: number }
  | { type: 'wave_end'; step: number; id: number; x: number; y: number; hit: boolean }
  /** `z` is how high it reached to catch someone, when it was aimed off the ground. */
  | { type: 'aoe'; step: number; fighter: Side; x: number; y: number; r: number; kind: BlastKind; z?: number; air?: boolean }
  | { type: 'pass'; step: number; fighter: Side; ult: boolean; n: number; x0: number; y0: number; x1: number; y1: number; z0: number; z1: number }
  | { type: 'hit'; step: number; attacker: Side; kind: AttackKind; n: number; damage: number; hp: number; x: number; y: number; z: number; move: Move; launch: boolean; chain: number; tx: number; ty: number; flat?: boolean }
  /** A parry: `fighter` turned back `attacker`'s attack and sent `damage` of it home. */
  | { type: 'parry'; step: number; fighter: Side; attacker: Side; kind: AttackKind; damage: number; x: number; y: number; air: boolean; flight?: boolean }
  | { type: 'tech'; step: number; fighter: Side; x: number; y: number }
  /** Caught in a sequence, `fighter` gets out between two of its links. */
  | { type: 'break'; step: number; fighter: Side; x: number; y: number; n: number }
  /** The attacker reaches a slammed opponent in time and the combo goes on. */
  | { type: 'pickup_combo'; step: number; fighter: Side; x: number; y: number; n: number }
  /** A grab closes on the opponent. */
  | { type: 'grab'; step: number; fighter: Side; x: number; y: number; dash: boolean }
  /** The release: `victim` is hurled along `ang`, or tossed straight `up` to be followed into the air. */
  | { type: 'throw'; step: number; fighter: Side; victim: Side; x: number; y: number; z: number; ang: number; up: boolean }
  /** A parry tried and missed: the attack lands anyway. */
  | { type: 'parry_fail'; step: number; fighter: Side; x: number; y: number }
  /** A projectile parried: wave `from` is gone and wave `id` flies back at `attacker`. `home` is a thrown sword knocked back to its owner instead. */
  | { type: 'deflect'; step: number; fighter: Side; attacker: Side; from: number; id: number; kind: Wave['kind']; x: number; y: number; small: boolean; home: boolean; rally: number }
  /** An attack passed through a roll's untouchable instant. `big` when it would have hurt. */
  | { type: 'evade'; step: number; fighter: Side; attacker: Side; damage: number; x: number; y: number; big: boolean }
  | { type: 'dodge'; step: number; fighter: Side; wake: boolean }
  | { type: 'airdodge'; step: number; fighter: Side; attacker: Side; x: number; y: number; z: number; ang: number; greedy?: boolean }
  | { type: 'clash'; step: number; x: number; y: number }
  | { type: 'ult_start'; step: number; fighter: Side }
  | { type: 'last_stand'; step: number; fighter: Side }
  | { type: 'crash'; step: number; fighter: Side; x: number; y: number; damage: number; hp: number; speed: number; bounce: boolean; nx: number; ny: number }
  | { type: 'land'; step: number; fighter: Side; x: number; y: number; big: boolean; slam: boolean }
  | { type: 'growth'; step: number; fighter: Side; trait: GrowthTrait }
  | { type: 'death'; step: number; fighter: Side; winner: Side; cause: 'hp' | 'timeout' };

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** How far a fighter's n-th bounce off the treeline is turned: scattered, but the same every time it is asked. */
const wallKick = (seed: number, n: number) => {
  const q = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
  return ((q - Math.floor(q)) * 2 - 1) * WALL_SCATTER;
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Duel {
  readonly fighters: [DuelFighter, DuelFighter];
  readonly events: DuelEvent[] = [];
  readonly waves: Wave[] = [];
  /** Set while a wave's hit is being applied, so it is not offered a second parry. */
  private waveHit = false;
  /** True while an art or an ultimate is doing something: what it hits can be in the air, and keeps its momentum. */
  private casting = false;
  /** True while a blast its owner carried into the air is landing: that can be caught like a cut. */
  private carried = false;
  readonly zones: Zone[] = [];
  readonly pickups: Pickup[] = [];
  /** Each sword's modifiers, and how far it has woken. Both grow during the fight. */
  readonly mods: [ModId[], ModId[]];
  readonly tiers: [Tier, Tier];
  /** Sword energy built toward the next form. */
  readonly wake: [number, number] = [0, 0];
  private nextPickup = 1;
  private spawnAt = { mod: 0, heal: 0 };
  private readonly pulses: Pulse[] = [];
  private nextWave = 1;
  private nextZone = 1;
  readonly kits: readonly [Kit, Kit];
  stepCount = 0;
  winner: Side | null = null;
  endStep: number | null = null;
  private readonly rng: Rng;

  constructor(
    readonly seed: number,
    readonly swords: readonly [SwordDef, SwordDef],
    /** Modifiers each sword starts with. More are picked up from the stage. */
    mods: readonly [readonly ModId[], readonly ModId[]] = [[], []],
    /** The form each sword starts in. */
    tiers: readonly [Tier, Tier] = [1, 1],
    /** Whether orbs appear on the stage. */
    readonly orbs = true,
    /** The day's rule. Left out, it is drawn from the seed (and a fight without orbs is always calm). */
    rule?: Rule,
  ) {
    this.mods = [[...mods[0]], [...mods[1]]];
    this.tiers = [tiers[0], tiers[1]];
    this.kits = [kitFor(swords[0].id), kitFor(swords[1].id)];
    this.rng = new Rng(hashString(`duel2|${swords[0].id}|${swords[1].id}`, seed >>> 0));
    const spawn = (x: number, heading: number): DuelFighter => ({
      x, y: CENTER + this.rng.range(-60, 60), heading, speed: CIRCLE_SPEED, turn: 0, vx: 0, vy: 0, facing: heading,
      hp: MAX_HP, state: 'run', t: 0, dur: 0, intent: 'circle', combo: 0, resolved: false, travelling: false,
      x0: 0, y0: 0, x1: 0, y1: 0, travelTime: 0, bigLaunch: false, z: 0, vz: 0, z0: 0, z1: 0, aerial: false,
      meter: 20, chain: 0, hitsLanded: 0, bonusEdge: 0, bonusSpin: 0, bonusReach: 0,
      dodgeSide: 1, dazed: 0, landed: false,
      strafe: this.rng.sign(), tempo: this.rng.range(0.6, 1.2), chargeT: 0, invuln: 0,
      counter: false, parry: false, react: null, reactAt: 0, chainNext: false, smash: 1, sweep: 1, wallHits: 0, dashGrab: false, feintSeen: false, brace: 0, follow: null, followOrb: -1, holdStrike: false, skips: 0, bounce: 0, bats: 0, batDash: false, crashed: false,
      locked: false, cdAoe: this.rng.range(2, 5), cdWave: this.rng.range(1.5, 4),
      after: 0, plan: 'lunge', short: false, burn: 0, burnDps: 0, chill: 0, mark: 0,
      cdSig: this.rng.range(2.5, 5), sigN: 0, safe: false, orbs: 0, orbT: 0, big: 0, bigLv: 1, guard: 0, install: 0, fuse: 0, fusePow: 0, fuseN: 0, summon: 0, summonT: 0, rose: false, stood: false, surge: 0, shardT: 0, stormT: 3, bootD: 0, knuck: 0, chillHits: 0, rt: { ghost: 2, shard: 2 }, otg: false, extendT: 0, extended: 0, ultMeter: 0, sigLv: 1, sigUlt: false, uses: {}, slipped: false, route: [], routeScale: 1, linked: false,
    });
    this.fighters = [spawn(CENTER - 420, 0), spawn(CENTER + 420, Math.PI)];
    for (const i of [0, 1] as const) this.fighters[i].tempo *= this.style(i).tempo;
    this.spawnAt = { mod: this.rng.range(3, 4.5), heal: this.rng.range(13, 17) };
    // The rule is drawn apart from everything else, so that naming one by hand changes nothing but the rule.
    const day = new Rng(hashString(`rule|${swords[0].id}|${swords[1].id}`, seed >>> 0));
    day.next();
    day.next();
    let pick = day.next() * Object.values(RULES).reduce((a, r) => a + r.odds, 0);
    let rolled: Rule = 'calm';
    for (const [id, r] of Object.entries(RULES) as [Rule, { odds: number }][]) {
      pick -= r.odds;
      if (pick <= 0) {
        rolled = id;
        break;
      }
    }
    this.rule = rule ?? (orbs ? rolled : 'calm');
    const wa = day.range(0, Math.PI * 2);
    this.wind = this.rule === 'windy' ? { x: Math.cos(wa), y: Math.sin(wa) } : { x: 0, y: 0 };
    this.stormAt = day.range(3, 5);
    this.day = day;
    if (this.rule === 'treasure') {
      for (const i of [0, 1] as const) for (let k = 0; k < 3; k++) this.mods[i] = addMod(this.mods[i], rollMod(seed, swords[i].id, this.mods[i], `treasure-${i}-${k}`));
    }
    this.events.push({ type: 'rule', step: 0, rule: this.rule, wx: this.wind.x, wy: this.wind.y });
  }

  /** The rule this fight is fought under, and which way the wind is blowing if there is any. */
  readonly rule: Rule;
  readonly wind: { x: number; y: number };
  private stormAt: number;
  private readonly day: Rng;


  get time(): number {
    return this.stepCount * DT;
  }

  /** How many of a modifier fighter i's sword holds. */
  has(i: Side, id: ModId): number {
    let n = 0;
    for (const m of this.mods[i]) if (m === id) n++;
    return n;
  }

  /** Tempo multiplier. */
  speed(i: Side): number {
    const f = this.fighters[i];
    return clamp(((this.swords[i].spin + f.bonusSpin) / 5.5) * (f.chill > 0 ? 0.8 : 1) * (f.install > 0 ? 1.25 : 1), 0.6, 1.9);
  }

  /** What a fighter's relics do to how hard they hit. */
  private relicEdge(i: Side): number {
    const f = this.fighters[i];
    let k = 1;
    if (this.has(i, 'giant')) k *= 1.15;
    if (this.has(i, 'tiny')) k *= 0.9;
    if (this.has(i, 'skull')) k *= 1.5;
    if (this.has(i, 'redmask') && f.hp < 40) k *= 1.6;
    return k;
  }

  /** What a fighter's relics do to how fast they move. */
  private relicPace(i: Side): number {
    let k = 1;
    if (this.has(i, 'giant')) k *= 0.86;
    if (this.has(i, 'tiny')) k *= 1.15;
    if (this.has(i, 'redmask') && this.fighters[i].hp < 40) k *= 1.18;
    return k;
  }

  /** Radius of the heavy swing's cone. */
  heavyR(i: Side): number {
    return HEAVY_R * (1 + 0.18 * this.has(i, 'weighted')) * (this.fighters[i].big > 0 ? 1.45 : 1);
  }

  /** Visual and effective blade length. */
  bladeLength(i: Side): number {
    const f = this.fighters[i];
    const len = Math.min(260, this.swords[i].reach * 0.75 + f.bonusReach);
    return f.big > 0 ? len * (1.55 + 0.15 * Math.min(4, f.bigLv)) : len;
  }

  edge(i: Side): number {
    const base = (this.swords[i].edge + this.fighters[i].bonusEdge) * (TUNE[this.swords[i].id] ?? 1);
    return base * (1 + KEEN * this.has(i, 'keen')) * (this.has(i, 'glass') ? GLASS_DEALT : 1) * (this.fighters[i].big > 0 ? 1.6 : 1) * (this.fighters[i].install > 0 ? 1.2 : 1) * this.relicEdge(i);
  }

  /** Seconds of wind-up before pass `n` of fighter i's chain. */
  windup(i: Side, n: number): number {
    // The telegraphed opener barely speeds up with the blade: every fighter gets a readable warning.
    const s = this.speed(i);
    return (PASS_WINDUP[Math.min(n, PASS_WINDUP.length) - 1] / (n === 1 ? 1 + (s - 1) * 0.25 : s)) * this.slow(i);
  }

  /** Wind-ups stretch while the sword is grown. */
  slow(i: Side): number {
    return this.fighters[i].big > 0 ? 1.2 : 1;
  }

  damageRamp(): number {
    const t = this.time;
    return t < RAMP_START ? 1 : 1 + (t - RAMP_START) * RAMP_RATE;
  }

  step(): void {
    this.stepCount++;
    if (this.winner !== null) {
      // Aftermath: the loser finishes their flight, the winner coasts to a stop.
      const li = (1 - this.winner) as Side;
      const dead = this.fighters[li];
      dead.t += DT;
      if (!dead.landed && this.fly(dead, li)) {
        dead.landed = true;
        this.events.push({ type: 'land', step: this.stepCount, fighter: li, x: dead.x, y: dead.y, big: true, slam: false });
      }
      const w = this.fighters[this.winner];
      w.t += DT;
      w.speed *= Math.exp(-4 * DT);
      w.turn = 0;
      w.x += Math.cos(w.heading) * w.speed * DT;
      w.y += Math.sin(w.heading) * w.speed * DT;
      // A winner who struck the last blow in the air still has to come down.
      if (w.z > 0) {
        w.vz = Math.min(w.vz, 0) - FALL_G * 0.5 * DT;
        w.z = Math.max(0, w.z + w.vz * DT);
        if (w.z === 0) w.vz = 0;
      }
      this.contain(w);
      return;
    }

    for (const f of this.fighters) {
      // Which way this fighter's next spike will go is settled ahead of time, so the wind-up can show it: 1 down, 2 across.
if (!f.rt.side) f.rt.side = this.rng.next() < P_SPIKE_SIDE ? 2 : 1;
      // The other one has just been sent into the air, by anything: perhaps go up after them.
      const o = this.fighters[1 - this.fighters.indexOf(f)];
      if (o.state === 'launched' && !o.rt.loft && !o.rt.chased && o.t >= 0.06 && this.winner === null) {
        const t = CHASE_WATCH + CHASE_CROUCH + FOLLOW_LEAP;
        const zAt = o.z + o.vz * t - 0.5 * GRAVITY * t * t;
const free = f.z <= 0 && (f.state === 'run' || ((f.state === 'heavy' || f.state === 'bat' || f.state === 'light') && f.resolved));
        if (free) o.rt.chased = 1; // decided once a flight, the first moment there is a hand free for it
        const me = this.fighters.indexOf(f) as Side;
        const gap = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2);
        const ts = SKEET_AIM + gap / WAVE_SPEED;
        const zShot = o.z + o.vz * ts - 0.5 * GRAVITY * ts * ts;
        const shoots = this.kits[me].moves.includes('shot') || SHOOTS.has(this.kits[me].element);
        if (free && shoots && !(f.rt.skeetCd > 0) && (zShot > 50 || o.skips > 0) && gap > 260 && gap < WAVE_RANGE && this.rng.next() < P_SKEET) {
          // Shoot them down.
          this.startCharge(me);
          for (let n = this.events.length - 1; n >= Math.max(0, this.events.length - 4); n--) {
            const e = this.events[n];
            if (e.type === 'warn' && e.fighter === me) {
              this.events.splice(n, 1); // no lane on the ground for this one: it goes up
              break;
            }
          }
          f.dur = SKEET_AIM;
          f.rt.skeet = 1;
          f.rt.skeetCd = SKEET_EVERY;
          this.events.push({ type: 'skeet', step: this.stepCount, fighter: me, x0: f.x, y0: f.y, x1: o.x, y1: o.y, z1: o.z, hit: false, aim: true });
        } else if (free && zAt > 70 && (o.rt.upped || 0) < LEAPS_MAX && this.rng.next() < P_CHASE) {
          o.rt.loft = 1;
          o.rt.upped = (o.rt.upped || 0) + 1;
          o.rt.loose = 0;
          o.otg = false;
          this.enter(f, 'follow', 0);
          f.combo = 1;
          f.rt.fw = CHASE_WATCH;
          f.rt.fc = CHASE_CROUCH;
        }
      }
      // Or stay down and cut up at them as they come over: settled once a flight, thrown when they will be in reach.
      if (o.state === 'launched' && !o.rt.loft && o.t >= 0.1 && this.winner === null && f.state === 'run' && f.z <= 0 && !(f.dazed > 0) && !(f.rt.riseCd > 0)) {
        if (!o.rt.met) o.rt.met = this.rng.next() < P_RISER ? 1 : 2;
        const t = RISER_WIND;
        const x = o.x + o.vx * t;
        const y = o.y + o.vy * t;
        const z = o.z + o.vz * t - 0.5 * GRAVITY * t * t;
        const gap = Math.sqrt((x - f.x) ** 2 + (y - f.y) ** 2);
        if (o.rt.met === 1 && z > RISER_LOW && z < RISER_HIGH && gap < RISER_REACH + RISER_STEP * t * 0.8) {
          const me = this.fighters.indexOf(f) as Side;
          o.rt.met = 2; // once
          this.enter(f, 'heavy', RISER_WIND);
          f.smash = 1;
          f.sweep = this.rng.sign();
          f.linked = true;
          f.combo = 1;
          f.locked = true;
          f.rt.riser = 1;
          f.rt.rx = x;
          f.rt.ry = y;
          f.rt.riseCd = RISER_EVERY;
          f.heading = f.facing = Math.atan2(y - f.y, x - f.x);
          this.events.push({ type: 'move', step: this.stepCount, fighter: me, move: 'heavy' });
          this.events.push({ type: 'riser', step: this.stepCount, fighter: me, stage: 'wind', x: f.x, y: f.y, tx: x, ty: y, tz: z, hit: false });
        }
      }
      if (f.invuln > 0) f.invuln -= DT;
      if (f.rt.riseCd > 0) f.rt.riseCd -= DT;
      if (f.rt.skeetCd > 0) f.rt.skeetCd -= DT;
      if (f.dazed > 0) f.dazed -= DT;
      if (f.cdAoe > 0) f.cdAoe -= DT;
      if (f.cdWave > 0) f.cdWave -= DT;
      if (f.cdSig > 0) f.cdSig -= DT;
      if (f.surge > 0) f.surge -= DT;
      if (f.brace > 0) f.brace -= DT;
      if (f.state !== 'dead') this.earn(this.fighters.indexOf(f) as Side, SWORD_HEAT * DT);
      for (const k in f.uses) f.uses[k as AttackKind] = Math.max(0, f.uses[k as AttackKind]! - DT / USE_FADE);
      if (f.big > 0) f.big -= DT;
      if (f.install > 0) f.install -= DT;
      f.meter = Math.min(100, f.meter + ENERGY_REGEN * DT);
      if (f.chill > 0) f.chill -= DT;
      if (f.burn > 0) {
        f.burn -= DT;
        f.hp = Math.max(1, f.hp - f.burnDps * DT); // fire never lands the last blow
        if (f.burn <= 0) f.burnDps = 0;
      }
    }
    for (const i of [0, 1] as const) {
      // Spirit blades gather on their own while the sword is not loosing them.
      const f = this.fighters[i];
      if (this.kits[i].element !== 'stone' || f.state === 'sig' || f.orbs >= this.maxOrbs(i)) continue;
      f.orbT += DT;
      if (f.orbT >= ORB_EVERY) {
        f.orbT = 0;
        f.orbs++;
      }
    }
    if (this.orbs) this.updatePickups();
    this.updateLingering();
    if (this.winner !== null) return;
    this.updateZones();
    if (this.winner !== null) return; // a grove's last burst can end the fight
    this.updatePulses();
    if (this.winner !== null) return;
    this.updateLater();
    if (this.winner !== null) return;
    this.update(0);
    if (this.winner === null) this.update(1);
    if (this.winner === null) this.updateWaves();
    this.separate();
    for (const f of this.fighters) this.contain(f);

    if (this.winner === null) {
      for (const i of [0, 1] as const) {
        const f = this.fighters[i];
        if (f.stood || f.hp <= 0 || f.hp >= LAST_STAND_HP) continue;
        f.stood = true;
        f.ultMeter = 100;
        this.events.push({ type: 'last_stand', step: this.stepCount, fighter: i });
      }
    }

    if (this.winner === null && this.time >= MAX_TIME) {
      const [a, b] = this.fighters;
      const winner: Side = a.hp === b.hp ? (this.rng.next() < 0.5 ? 0 : 1) : a.hp > b.hp ? 0 : 1;
      const loser = this.fighters[1 - winner];
      this.enter(loser, 'dead', 0);
      loser.landed = true;
      loser.vx = loser.vy = loser.z = loser.vz = 0;
      this.finish(winner, 'timeout');
    }
  }

  // --- per-fighter update ---------------------------------------------------

  private update(i: Side): void {
    const j = (1 - i) as Side;
    const f = this.fighters[i];
    const o = this.fighters[j];
    f.t += DT;
    const dx = o.x - f.x;
    const dy = o.y - f.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    switch (f.state) {
      case 'run': {
        if (f.z <= 0) f.rt.airDodged = f.rt.adLag = f.rt.greed = f.rt.adStunT = 0; // on their feet again: the air dodge is theirs to use once more
        // A slammed opponent within reach, and the nerve to go on: the combo continues.
        if (f.extendT > 0) {
          f.extendT -= DT;
          if (o.otg && this.hittable(o)) {
            this.pickUp(i, o);
            return;
          }
        } else f.extended = 0;
        if (f.extendT <= 0) f.chain = 0;
        const attacking =
          (o.state === 'slash' || o.state === 'ult' || o.state === 'aoe' || o.state === 'charge' || o.state === 'light' || o.state === 'heavy' || o.state === 'sig' || o.state === 'throw') &&
          o.combo <= 1;
        if (!attacking) {
          f.react = null;
          f.parry = false;
        } else if (f.react === 'dodge' && o.t >= f.reactAt) {
          this.startDodge(i, ux, uy, false, o.state === 'aoe');
          return;
        }

        // In the air and the art or the ultimate ready: perhaps aim it up at them. Settled once a flight.
        if (this.aloft(o) && f.z <= 0 && this.winner === null) {
          if (!o.rt.aired) {
            o.rt.aired = 1;
            const kit = this.kits[i];
            const can = kit.art[0] !== '' && f.cdSig <= 0.3;
            const ultOk = can && f.ultMeter >= 100;
            const artOk = can && f.meter >= kit.cost && AIR_ARTS[kit.element] !== undefined;
            f.rt.airArt = (ultOk || artOk) && this.rng.next() < P_AIR_ART ? (ultOk && (!artOk || this.rng.next() < 0.5) ? 2 : 1) : 0;
          }
          if (f.rt.airArt && this.airCast(i, dist, f.rt.airArt === 2)) {
            f.rt.airArt = 0;
            f.follow = 'done';
            return;
          }
        } else f.rt.airArt = 0;
        // Popped up by something that was not a cut of this fighter's (a blast, a trap): get
        // under them or go up after them, whichever, but do not leave them to fall.
        if (o.state === 'air' && f.z <= 0 && dist < 700 && f.extendT <= 0 && this.winner === null) {
          f.short = false;
          f.routeScale = 1;
          if (this.rng.next() < 0.5) {
            f.route = ['juggle', 'homer'];
            this.startBat(i, 2);
          } else {
            f.route = ['air', 'air', 'spike'];
            this.startSlash(i, 2, false);
          }
          return;
        }
        // They have air dodged and are falling, helpless, or have just landed stuck: be where they
        // come down and hit them as they do. A dodge of nothing at all is read nearly every time.
        const dropping = o.state === 'fall' && !!o.rt.adLag;
        if ((dropping || (o.state === 'reel' && o.rt.adStunT > 0)) && f.z <= 0 && this.winner === null && !(f.dazed > 0)) {
          if (!o.rt.adRead) o.rt.adRead = this.rng.next() < (o.rt.adLag === 2 ? P_READ_GREEDY : P_READ_DODGE) ? 1 : 2;
          if (o.rt.adRead === 1) {
            const tl = dropping ? (o.vz + Math.sqrt(Math.max(0, o.vz * o.vz + 2 * FALL_G * Math.max(0, o.z)))) / FALL_G : 0;
            const held = Math.min(tl, o.rt.adT || 0); // the turn keeps its full speed; the fade starts after
            const drift = held + (1 - Math.exp(-CARRY_FADE * (tl - held))) / CARRY_FADE;
            const lx = o.x + (o.rt.carryX || 0) * drift;
            const ly = o.y + (o.rt.carryY || 0) * drift;
            const ldx = lx - f.x;
            const ldy = ly - f.y;
            const ld = Math.sqrt(ldx * ldx + ldy * ldy) || 1;
            const left = dropping ? tl + (o.rt.adLag === 2 ? GREEDY_LAG : AIR_DODGE_LAG) : o.rt.adStunT;
            const kit = this.kits[i];
            if (tl < 0.2 && left > 0.08) {
              if (kit.moves.includes('light') && ld < this.lightRange(i) - 10) {
                this.startLight(i, false);
                return;
              }
              if (kit.moves.includes('heavy') && ld < this.heavyR(i) - 40 && this.heavyWind(i, 1) * 0.5 < left) {
                this.startHeavy(i, true);
                return;
              }
              if (ld < 640) {
                this.startSlash(i, 1, false);
                return;
              }
            }
            // Not there yet: run for the spot.
            const maxTurn = CHARGE_TURN * DT;
            const turn = clamp(wrap(Math.atan2(ldy, ldx) - f.heading), -maxTurn, maxTurn);
            f.heading += turn;
            f.turn = turn / DT;
            const want = ld > 140 ? CHARGE_SPEED * CHASE : 200;
            f.speed += clamp(want - f.speed, -900 * DT, 1400 * DT);
            f.x += Math.cos(f.heading) * f.speed * DT;
            f.y += Math.sin(f.heading) * f.speed * DT;
            f.facing = f.heading;
            f.intent = 'circle';
            break;
          }
        }
        // Down, or just up and not yet touchable with a plan for them still pending: the quick
        // follow-ups (a grab) are timed inside that last instant.
        const rising = o.state === 'run' && o.invuln > 0 && f.follow !== null && f.follow !== 'done';
        // A grab that closed on nothing leaves its owner wide open: go and make them pay.
        if (o.state === 'throw' && o.resolved && !o.locked && o.z <= 0 && o.hitsLanded === o.mark && dist < 560 && f.z <= 0) {
          if (this.kits[i].moves.includes('heavy') && dist < this.heavyR(i) - 40) this.startHeavy(i, true);
          else if (this.kits[i].moves.includes('light') && dist < this.lightRange(i) - 10) this.startLight(i, false);
          else this.startSlash(i, 1, false);
          return;
        }
        const oppDown = o.state === 'launched' || o.state === 'down' || o.state === 'getup' || rising;
        let fetch: Pickup | undefined;
        let standoff = 430;
        let closing = false;
        // While they are still in flight, go to where they are going to come down, not to
        // where they are: chasing the flight itself means running back and forth under it.
        let tx = ux;
        let ty = uy;
        let td = dist;
        if (oppDown) {
          // Bouncing and open to be hit: that is met where they are about to be, not where they will stop.
          const open = o.state === 'launched' && !!o.rt.loose;
          // Still high with a long way to fall, and a leap left to spend: run to meet them, not to
          // the far spot where they will finally come down.
          const soon = CHASE_WATCH + CHASE_CROUCH + FOLLOW_LEAP + 0.4;
          const meet = !open && o.state === 'launched' && o.z > 0 && !o.rt.loft && (o.rt.upped || 0) < LEAPS_MAX &&
            o.z + o.vz * soon - 0.5 * GRAVITY * soon * soon > IDLE_HIGH && this.wakeIn(o) > IDLE_MAX + 0.6;
          const [lx, ly] = open || meet ? this.lead(o, 0.3) : o.z > 0 && (o.state === 'launched' || o.state === 'spiked') ? this.landing(o) : [o.x, o.y];
          const ldx = lx - f.x;
          const ldy = ly - f.y;
          td = Math.sqrt(ldx * ldx + ldy * ldy) || 1;
          tx = ldx / td;
          ty = ldy / td;
        }
        if (oppDown) {
          f.intent = 'circle';
          f.tempo = Math.max(f.tempo, 0.25);
          const loose = o.state === 'launched' && !!o.rt.loose && f.z <= 0 && this.winner === null;
          if (loose) {
            if (this.bouncePunish(i, dist)) {
              if (this.rng.next() < P_TECH) o.rt.tech = 1; // they have seen it coming: at the next touch of the ground, out from under it
              return;
            }
          } else f.rt.punish = 0;
          const eta = this.wakeIn(o);
          if (f.follow === null) f.follow = this.chooseFollow(i, dist, eta, true);
          // What was planned is done and they are still down or still in the air: plan the next thing, once.
          if (f.follow === 'done' && !f.rt.again && eta > 0.7 && o.state !== 'getup') {
            f.rt.again = 1;
            f.follow = this.chooseFollow(i, dist, eta, false);
          }
          if (f.follow === 'orb') {
            const orb = this.pickups.find((q) => q.id === f.followOrb);
            if (orb && this.inTime(f, o, orb, eta)) fetch = orb;
            else f.follow = this.chooseFollow(i, dist, eta, false); // taken, or no longer time for it
          }
          switch (f.follow) {
            case 'shot':
              // Thrown clear is the best time to charge: the wave arrives as they rise.
              if (f.cdWave <= 0 && dist > 380 && o.state !== 'getup') {
                f.follow = 'done';
                this.startCharge(i);
                return;
              }
              f.follow = this.chooseFollow(i, dist, eta, false);
              break;
            case 'heavy':
              standoff = this.heavyR(i) - 110;
              closing = true;
              // Charged as far as it was decided to charge it, and started that much sooner.
              if (!f.rt.followLv) f.rt.followLv = 1 + Math.floor(this.rng.next() * SMASH_TIERS);
              if (eta <= this.heavyWind(i, f.rt.followLv) * 0.94 && dist < this.heavyR(i) - 40) {
                f.follow = 'done';
                const tier = f.rt.followLv;
                f.rt.followLv = 0;
                this.startHeavy(i, false, tier);
                return;
              }
              break;
            case 'throw':
              // The chain grab: hands on them the instant they are up.
              standoff = GRAB_R - 10;
              closing = true;
              if (eta <= THROW_WINDUP * 0.7 && dist < 210) {
                f.follow = 'done';
                this.startThrow(i);
                return;
              }
              break;
            case 'sig':
            case 'ult': {
              const ult = f.follow === 'ult';
              standoff = 320;
              closing = true;
              const wind = (ult ? (f.rt.ultN > 0 ? FLOURISH_ULT_AGAIN : FLOURISH_ULT) : f.rt.artN > 0 ? FLOURISH_AGAIN : FLOURISH) + SIG_WINDUP[this.kits[i].element];
              // Still in the air with a long wait ahead: aim it up at them now instead of standing by for the landing.
              if (eta - wind > IDLE_MAX && this.aloft(o) && f.z <= 0 && this.winner === null && this.airCast(i, dist, ult)) {
                f.follow = 'done';
                return;
              }
              if (eta <= wind) {
                if (ult ? this.ultReady(i, dist) : this.sigReady(i, dist)) {
                  f.follow = 'done';
                  this.startSig(i, ult);
                  return;
                }
                // Out of position for it after all: fall back on steel.
                f.follow = this.kits[i].moves.includes('heavy') ? 'heavy' : 'throw';
              }
              break;
            }
            default:
              break;
          }
          // Under someone who is still a long way up, with nothing to do until they are down and up
          // again: nobody stands about for that. Go up and get them, once a knockdown.
          if (!loose && !fetch && o.state === 'launched' && o.z > 0 && !o.rt.loft && (o.rt.upped || 0) < LEAPS_MAX && f.z <= 0 && this.winner === null && dist < IDLE_REACH) {
            const lift = CHASE_WATCH + CHASE_CROUCH + FOLLOW_LEAP;
            const zAt = o.z + o.vz * lift - 0.5 * GRAVITY * lift * lift;
            const wind =
              f.follow === 'heavy' ? this.heavyWind(i, f.rt.followLv || 1)
              : f.follow === 'throw' ? THROW_WINDUP
              : f.follow === 'sig' || f.follow === 'ult' ? FLOURISH + SIG_WINDUP[this.kits[i].element]
              : 0;
            const busy = f.follow === 'done' && !!this.wanted(i, dist);
            if (zAt > IDLE_HIGH && eta - wind > IDLE_MAX && !busy) {
              o.rt.upped = (o.rt.upped || 0) + 1;
              o.rt.loft = 1;
              o.rt.loose = 0;
              o.otg = false;
              f.follow = 'done';
              this.enter(f, 'follow', 0);
              f.combo = 1;
              f.rt.fw = CHASE_WATCH;
              f.rt.fc = CHASE_CROUCH;
              return;
            }
          }
          if (loose) {
            // Get to where they are coming down, whatever else was planned.
            standoff = Math.min(standoff, 240);
            closing = true;
          }
        } else {
          f.follow = null;
          f.rt.punish = f.rt.again = 0;
        }
        f.tempo -= DT;
        if (f.intent === 'circle' && f.tempo <= 0 && !oppDown) {
          f.plan = this.choosePlan(i, dist);
          f.intent = 'charge';
          f.chargeT = 0;
        }
        if (f.intent === 'charge') {
          f.chargeT += DT;
          if (this.hittable(o) && this.commit(i, dist)) return;
          if (f.chargeT > 1.6) this.settle(f); // the opening closed; go back to circling
        }

        // Where to run: straight in when charging, otherwise an orbit around the opponent.
        let wx: number;
        let wy: number;
        if (f.intent === 'charge') {
          wx = ux;
          wy = uy;
        } else {
          // Waiting on someone who is down or coming down: close in to the distance wanted and then
          // hold it. Only back away when they are about to land on top of you.
          const slack = oppDown ? 220 : 0;
          const want = oppDown ? standoff : this.style(i).orbit;
          const radial = (td > want ? clamp((td - want) / 160, 0, 1) : clamp((td - (want - slack)) / 160, -1, 0)) * 1.2;
          // Closing on someone who is down is a run at them, not an orbit.
          const round = closing ? 0.25 : 1;
          wx = -ty * f.strafe * round + tx * radial;
          wy = tx * f.strafe * round + ty * radial;
        }
        // Between exchanges, go and get what is lying on the stage.
        // On the way in, one that is nearly on the line is taken in passing; with nothing left to do about someone who is down, any that is worth the walk.
        const orb = f.intent === 'charge' ? this.onWay(i, dist) : oppDown ? fetch ?? (f.follow === 'done' && this.wakeIn(o) > 0.5 ? this.wanted(i, dist) : undefined) : this.wanted(i, dist);
        f.rt.fetch = orb ? orb.id + 1 : 0; // which orb this fighter is running for, for the other to see
        if (orb) {
          const px = orb.x - f.x;
          const py = orb.y - f.y;
          const pd = Math.sqrt(px * px + py * py) || 1;
          wx = wx * 0.3 + (px / pd) * 1.2;
          wy = wy * 0.3 + (py / pd) * 1.2;
          // The next attack waits while it is fetched, if it is near enough to be worth waiting for; a detour mid-charge does not use up the charge.
          if (f.intent === 'charge') f.chargeT -= DT * 0.8;
          else if (dist > 420) f.tempo += pd < 700 ? DT : DT * 0.5; // not with the opponent on top of them: then the fight goes on
        } else if (f.rt.beaten && !oppDown && f.intent !== 'charge') {
          // Beaten to it: the one fetching has their mind on the orb. Go at them now.
          f.tempo = Math.min(f.tempo, 0.15);
        }
        // A sword with a grove planted keeps to it.
        const grove = f.intent === 'charge' ? undefined : this.zones.find((z) => z.owner === i && z.kind === 'grove');
        if (grove) {
          const gx = grove.x - f.x;
          const gy = grove.y - f.y;
          const gd = Math.sqrt(gx * gx + gy * gy) || 1;
          const pull = clamp((gd - grove.r * 0.5) / (grove.r * 0.5), 0, 1) * 1.4;
          wx += (gx / gd) * pull;
          wy += (gy / gd) * pull;
        }
        // Lean away from the treeline.
        const cx = f.x - CENTER;
        const cy = f.y - CENTER;
        const r = Math.sqrt(cx * cx + cy * cy) || 1;
        const edge = clamp((r - (RADIUS - 190)) / 190, 0, 1);
        // Not while closing on someone who came down against the trees: pushed back off the
        // treeline, a runner would go in again, and out again.
        // And while they are still in the air there is nothing to circle: go to where they will land and wait.
        const inFlight = oppDown && o.z > 0 && (o.state === 'launched' || o.state === 'spiked');
        const held = (closing || inFlight);
        if (edge > 0 && f.intent !== 'charge' && !held) {
          wx = wx * (1 - edge) - (cx / r) * edge * 1.6;
          wy = wy * (1 - edge) - (cy / r) * edge * 1.6;
        }

        // In place for what is planned: stand there and face them, instead of pacing round the spot.
        const wait = held && !orb && td <= standoff && !(o.state === 'launched' && o.rt.loose);
        if (wait) {
          // Nobody stands and watches. In place, they prowl: a slow walk round the spot, always
          // the same way, drifting back out to the distance wanted if they are inside it.
          const out = clamp((td - standoff) / 120, -1, 0.4);
          wx = -ty * f.strafe + tx * out;
          wy = tx * f.strafe + ty * out;
        }
        const charge = f.intent === 'charge';
        const maxTurn = (charge ? CHARGE_TURN : CIRCLE_TURN) * DT;
        const turn = clamp(wrap(Math.atan2(wy, wx) - f.heading), -maxTurn, maxTurn);
        f.heading += turn;
        f.turn = turn / DT;
        const want = (wait ? PROWL_SPEED : charge ? CHARGE_SPEED * CHASE : orb ? (oppDown ? 560 : 500) : closing && td > standoff + 60 ? CHARGE_SPEED : CIRCLE_SPEED) * (0.9 + 0.1 * this.speed(i)) * (f.chill > 0 ? 0.78 : 1) * (f.big > 0 ? 0.82 : 1) * this.relicPace(i);
        f.speed += clamp(want - f.speed, -900 * DT, 1400 * DT);
        f.x += Math.cos(f.heading) * f.speed * DT;
        f.y += Math.sin(f.heading) * f.speed * DT;
        f.facing = f.heading;
        break;
      }

      case 'slash':
      case 'ult': {
        const ult = f.state === 'ult';
        if (!f.travelling) {
          if (f.locked) {
            // Telegraphed: the line is already drawn on the ground. Creep along it; do not re-aim.
            f.turn = 0;
            if (ult) f.speed *= Math.exp(-12 * DT);
            else f.speed += clamp(120 - f.speed, -2400 * DT, 2400 * DT);
          } else {
            // A follow-up cut: swing the heading onto the target without stopping.
            const maxTurn = 16 * DT;
            const turn = clamp(wrap(Math.atan2(uy, ux) - f.heading), -maxTurn, maxTurn);
            f.heading += turn;
            f.turn = turn / DT;
            f.facing = f.heading;
            if (f.z > 0) f.speed = 0; // mid-air: hang for a beat before the next cut
            else f.speed += clamp(260 - f.speed, -2000 * DT, 2000 * DT);
          }
          f.x += Math.cos(f.heading) * f.speed * DT;
          f.y += Math.sin(f.heading) * f.speed * DT;
          if (!ult && f.combo === 1 && this.tryFeint(i, j, ux, uy)) return;
          if (f.t >= f.dur) {
            f.travelling = true;
            f.turn = 0;
            f.x0 = f.x;
            f.y0 = f.y;
            f.z0 = f.z;
            if (f.locked) f.z1 = 0; // the end of the lane was fixed when it was shown
            else {
              // Aim through the target, wherever it is: on the ground or up in the air.
              const airborne = o.state === 'air';
              const over = airborne || f.z > 0 ? AIR_OVER : 200;
              // In the air the cut does not go straight through and back again: each one
              // leaves at an angle, always turning the same way, so the attacker works round
              // the victim and the juggle drifts across the clearing instead of along a line.
              const swing = airborne && f.combo >= 3 ? f.strafe * AIR_SWING : 0;
              const sx = ux * Math.cos(swing) - uy * Math.sin(swing);
              const sy = ux * Math.sin(swing) + uy * Math.cos(swing);
              f.x1 = o.x + sx * over;
              f.y1 = o.y + sy * over;
              f.z1 = airborne ? Math.max(0, o.z + o.vz * 0.08) : 0;
              // Keep the far end inside the clearing.
              const ex = f.x1 - CENTER;
              const ey = f.y1 - CENTER;
              const er = Math.sqrt(ex * ex + ey * ey);
              const lim = RADIUS - BODY_R;
              if (er > lim) {
                f.x1 = CENTER + (ex / er) * lim;
                f.y1 = CENTER + (ey / er) * lim;
              }
            }
            const len = Math.sqrt((f.x1 - f.x0) ** 2 + (f.y1 - f.y0) ** 2 + (f.z1 - f.z0) ** 2);
            f.travelTime = clamp(len / PASS_SPEED, 0.09, 0.2);
            f.heading = f.facing = Math.atan2(f.y1 - f.y0, f.x1 - f.x0);
            this.events.push({ type: 'pass', step: this.stepCount, fighter: i, ult, n: f.combo, x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1, z0: f.z0, z1: f.z1 });
          }
        } else {
          const p = clamp((f.t - f.dur) / f.travelTime, 0, 1);
          f.x = f.x0 + (f.x1 - f.x0) * p;
          f.y = f.y0 + (f.y1 - f.y0) * p;
          f.z = f.z0 + (f.z1 - f.z0) * p;
          if (!f.resolved && p >= 0.5) {
            f.resolved = true;
            this.resolvePass(i, ult);
            if (f.state !== 'slash' && f.state !== 'ult') return; // clashed or parried mid-pass
          }
          if (p >= 1) {
            if (!ult && f.combo === 1 && !f.chainNext && f.hitsLanded === f.mark && this.has(i, 'crosscut')) {
              // Crosscut: the missed lunge splits sideways from the middle of its lane.
              const mx = (f.x0 + f.x1) / 2;
              const my = (f.y0 + f.y1) / 2;
              this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'crosscut', x: mx, y: my });
              for (const side of [1, -1]) this.castWave(i, mx, my, f.heading + (side * Math.PI) / 2, 0.55);
            }
            if (f.chainNext) this.nextLink(i);
            else if (f.z > 0) {
              // The last cut of an air chain does not leave its owner hanging: they go on through it the
              // way they were travelling. Down after a spike; out in an arc after one sent across.
              const lx = f.x1 - f.x0;
              const ly = f.y1 - f.y0;
              const ll = Math.sqrt(lx * lx + ly * ly) || 1;
              const flat = f.rt.wasFlat === 1;
              const pace = clamp(ll / Math.max(0.05, f.travelTime), 300, flat ? 900 : 620);
              this.enter(f, 'fall', 0);
              f.rt.carryX = (lx / ll) * pace;
              f.rt.carryY = (ly / ll) * pace;
              f.vz = flat ? 220 : -900; // dive after them, or ride the swing out
            } else {
              // Carry the momentum out the far side and curve back around.
              this.enter(f, 'run', 0);
              f.speed = CHARGE_SPEED;
              this.settle(f);
            }
          }
        }
        break;
      }

      case 'light': {
        if (!f.resolved) {
          // Step in behind the cut, tracking the target: it is over before most can react.
          const maxTurn = 20 * DT;
          f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -maxTurn, maxTurn);
          f.facing = f.heading;
          f.turn = 0;
          f.speed += clamp(300 - f.speed, -2400 * DT, 2400 * DT);
          f.x += Math.cos(f.heading) * f.speed * DT;
          f.y += Math.sin(f.heading) * f.speed * DT;
          if (f.t >= f.dur) {
            f.resolved = true;
            this.resolveLight(i, dist, ux, uy);
            if (f.state !== 'light') return; // clashed or parried
          }
        } else {
          f.speed *= Math.exp(-10 * DT);
          f.x += Math.cos(f.heading) * f.speed * DT;
          f.y += Math.sin(f.heading) * f.speed * DT;
          if (f.t >= f.dur + f.after) {
            if (f.chainNext) this.nextLink(i);
            else {
              this.enter(f, 'run', 0);
              f.speed = 200;
              this.settle(f);
            }
          }
        }
        break;
      }

      case 'heavy': {
        if (f.rt.riser) {
          // The rising cut: get under where they will be, then up through them.
          f.turn = 0;
          if (!f.resolved) {
            const gx = f.rt.rx - f.x;
            const gy = f.rt.ry - f.y;
            const gd = Math.sqrt(gx * gx + gy * gy);
            const stepLen = Math.min(Math.max(0, gd - 60), RISER_STEP * DT);
            if (gd > 1) {
              f.x += (gx / gd) * stepLen;
              f.y += (gy / gd) * stepLen;
            }
            f.speed = stepLen > 0 ? RISER_STEP : 0;
            if (dist > 20) f.heading = f.facing = Math.atan2(uy, ux);
            if (f.t >= f.dur) {
              f.resolved = true;
              f.speed = 0;
              const base = this.edge(i) * HEAVY_DAMAGE * RISER_POWER;
              const there = o.state === 'launched' && !o.rt.loft && dist <= RISER_REACH && o.z > RISER_LOW - 50 && o.z < RISER_HIGH + 60;
              const met = there && !(o.invuln > 0); // someone thrown clear is out of reach of most things, but not of this
              const hit = met && !this.flightParry(i, j, 'heavy', base);
              this.events.push({ type: 'riser', step: this.stepCount, fighter: i, stage: 'cut', x: f.x, y: f.y, tx: o.x, ty: o.y, tz: o.z, hit });
              if (hit) {
                const hx = dist > 20 ? ux : Math.cos(f.heading);
                const hy = dist > 20 ? uy : Math.sin(f.heading);
                const before = o.hp;
                this.land(i, j, 'heavy', 0, 'heavy', base, hx, hy);
                if (o.hp < before && (o.state as FState) === 'launched' && this.winner === null) {
                  // Up and on, the way the blade went.
                  o.vx = hx * RISER_OUT;
                  o.vy = hy * RISER_OUT;
                  o.vz = RISER_UP;
                  o.skips = 0;
                  o.rt.chased = 0; // and it may yet be gone up after
                }
              }
            }
          }
          if (f.t >= f.dur + HEAVY_RECOVER) {
            f.rt.riser = 0;
            this.enter(f, 'run', 0);
            f.speed = 0;
            this.settle(f);
          }
          break;
        }
        // Creep forward along the line of the swing while it winds up. A charged one follows
        // them round, slowly, until the last moment: that last moment is the time to get out.
        if (!f.resolved && f.smash >= 2 && f.t < f.dur - 0.28) {
          f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -2.6 * DT, 2.6 * DT);
          f.facing = f.heading;
        }
        f.turn = 0;
        f.speed += clamp(60 - f.speed, -2400 * DT, 2400 * DT);
        f.x += Math.cos(f.heading) * f.speed * DT;
        f.y += Math.sin(f.heading) * f.speed * DT;
        if (!f.resolved && !f.linked && this.tryFeint(i, j, ux, uy)) return;
        if (!f.resolved && f.t >= f.dur) {
          f.resolved = true;
          const tier = f.smash;
          const reach = this.heavyR(i) + SMASH_REACH[tier - 1];
          const spread = SMASH_SPREAD[tier - 1];
          this.events.push({ type: 'heavy', step: this.stepCount, fighter: i, x: f.x, y: f.y, ang: f.heading, r: reach, spread, tier, sweep: f.sweep });
          const off = Math.abs(wrap(Math.atan2(dy, dx) - f.heading));
          const base = this.edge(i) * HEAVY_DAMAGE * SMASH_POWER[tier - 1];
          if (o.z < 150 && dist <= reach && off <= spread && this.open(i, j, base)) {
            // It comes across, not down: they are sent the way the blade was going, out and round to that side.
            const tx = -Math.sin(f.heading) * f.sweep;
            const ty = Math.cos(f.heading) * f.sweep;
            const sx = ux * 0.6 + tx * 0.8;
            const sy = uy * 0.6 + ty * 0.8;
            const sl = Math.sqrt(sx * sx + sy * sy) || 1;
            const before = o.hp;
            this.land(i, j, 'heavy', 0, 'heavy', base, sx / sl, sy / sl);
            // Said only if it really landed (it may have been parried), and before the fight's last word if it ended it.
            if (o.hp < before) {
              const speed = Math.sqrt(o.vx * o.vx + o.vy * o.vy);
              const at = this.winner !== null ? this.events.length - 1 : this.events.length;
              this.events.splice(at, 0, { type: 'smash', step: this.stepCount, fighter: i, tier, x: o.x, y: o.y, ang: Math.atan2(sy, sx), speed, damage: before - o.hp });
            }
          }
          if (this.winner === null && this.has(i, 'spellblade')) {
            this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'spellblade', x: f.x, y: f.y });
            this.castWave(i, f.x, f.y, f.heading, 0.6);
          }
          // The fully woken log sends its own shock down the swing.
          if (this.winner === null && f.big > 0 && f.bigLv >= 3) this.castWave(i, f.x, f.y, f.heading, 0.6, { half: 160 });
        }
        if (f.t >= f.dur + HEAVY_RECOVER) {
          this.enter(f, 'run', 0);
          f.speed = 0;
          this.settle(f);
        }
        break;
      }

      case 'charge': {
        // Plant, gather, release. The aim follows the target for most of the wind-up, then
        // locks for the last beat: that is the window to step out of the lane.
        f.speed *= Math.exp(-8 * DT);
        f.turn = 0;
if (f.rt.skeet) {
          // Aimed at someone in the air: the aim comes round after them only so fast.
          if (!f.resolved) {
            if (f.t < f.dur - 0.05) f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -SKEET_TURN * DT, SKEET_TURN * DT);
            f.facing = f.heading;
            if (f.t >= f.dur) {
              f.resolved = true;
              const off = Math.abs(wrap(Math.atan2(uy, ux) - f.heading));
              const hit = o.state === 'launched' && off < SKEET_TRUE && dist < WAVE_RANGE && this.winner === null;
              // Where it goes: to them if it is true, on past where the aim was if not.
              const far = hit ? dist : WAVE_RANGE * 0.8;
              const hx = hit ? o.x : f.x + Math.cos(f.heading) * far;
              const hy = hit ? o.y : f.y + Math.sin(f.heading) * far;
              this.events.push({ type: 'skeet', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: hx, y1: hy, z1: hit ? o.z : o.z + 60, hit, aim: false });
              if (hit) {
                const sx = Math.cos(f.heading);
                const sy = Math.sin(f.heading);
                this.after(dist / (WAVE_SPEED * 1.6), () => {
                  if (this.winner !== null || o.state !== 'launched') return;
                  o.rt.chased = 1;
                  if (this.flightParry(i, j, 'wave', this.edge(i) * WAVE_DAMAGE * SKEET_POWER)) return;
                  this.land(i, j, 'wave', 0, 'wave', this.edge(i) * WAVE_DAMAGE * SKEET_POWER, sx, sy);
                });
              }
            }
          }
          if (f.t >= f.dur + WAVE_RECOVER * 0.6) {
            f.rt.skeet = 0;
            this.enter(f, 'run', 0);
            f.speed = 0;
            this.settle(f);
          }
          break;
        }
        if (!f.resolved) {
          if (!f.locked) {
            const eta = Math.max(0, f.dur - f.t) + dist / WAVE_SPEED;
            const lead = o.state === 'run' ? o.speed * eta * 0.7 : 0;
            const ax = o.x + Math.cos(o.heading) * lead - f.x;
            const ay = o.y + Math.sin(o.heading) * lead - f.y;
            const maxTurn = 5 * DT;
            f.heading += clamp(wrap(Math.atan2(ay, ax) - f.heading), -maxTurn, maxTurn);
            if (f.t >= f.dur - WAVE_LOCK) f.locked = true;
          }
          f.facing = f.heading;
          f.x1 = f.x + Math.cos(f.heading) * WAVE_RANGE;
          f.y1 = f.y + Math.sin(f.heading) * WAVE_RANGE;
        }
        f.x += Math.cos(f.heading) * f.speed * DT;
        f.y += Math.sin(f.heading) * f.speed * DT;
        if (!f.resolved && f.t >= f.dur) {
          f.resolved = true;
          this.castWave(i, f.x, f.y, f.heading, 1);
        }
        if (f.t >= f.dur + WAVE_RECOVER) {
          this.enter(f, 'run', 0);
          f.speed = 0;
          this.settle(f);
        }
        break;
      }

      case 'aoe': {
        f.speed *= Math.exp(-10 * DT);
        f.turn = 0;
        f.x += Math.cos(f.heading) * f.speed * DT;
        f.y += Math.sin(f.heading) * f.speed * DT;
        if (!f.resolved && f.t >= f.dur) {
          f.resolved = true;
          this.events.push({ type: 'aoe', step: this.stepCount, fighter: i, x: f.x, y: f.y, r: AOE_R, kind: 'burst' });
          if (o.z < 150 && dist <= AOE_R && this.open(i, j, this.edge(i) * AOE_DAMAGE)) {
            this.land(i, j, 'aoe', 0, 'blast', this.edge(i) * AOE_DAMAGE, ux, uy);
          }
          // Aftershock: the same burst again, wider each time.
          for (let k = 1; k <= this.has(i, 'aftershock') && this.winner === null; k++) {
            const r = AOE_R * (1 + 0.3 * k);
            const wait = 0.45 * k;
            this.schedule(i, f.x, f.y, r, 0, wait, 0.6, 'burst', 'blast', true);
          }
        }
        if (f.t >= f.dur + AOE_RECOVER) {
          this.enter(f, 'run', 0);
          f.speed = 0;
          this.settle(f);
        }
        break;
      }

      case 'sig': {
        if (this.updateSig(i, j, dist, ux, uy)) return;
        break;
      }

      case 'throw': {
        f.turn = 0;
        if (!f.resolved) {
          // Step in behind the reach.
          f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -18 * DT, 18 * DT);
          f.facing = f.heading;
          // Linked out of a cut, the grab is a dash back at them, not a step in.
          const reach = f.linked ? 1500 : f.dashGrab ? (f.t < f.dur * 0.3 ? 0 : dist < GRAB_R * 0.8 ? 200 : DASH_GRAB_SPEED) : 340;
          f.speed += clamp(reach - f.speed, -30000 * DT, f.linked || f.dashGrab ? 30000 * DT : 2400 * DT);
          if (this.tryFeint(i, j, ux, uy)) return;
          f.x += Math.cos(f.heading) * f.speed * DT;
          f.y += Math.sin(f.heading) * f.speed * DT;
          if (f.t >= f.dur) {
            f.resolved = true;
            let grabbed = false;
            const free = o.state === 'run' || o.state === 'reel' || o.state === 'light' || o.state === 'heavy' || o.state === 'charge' || o.state === 'aoe' || (o.state === 'sig' && !o.safe);
            if (free && o.z < 60 && dist < GRAB_R && this.open(i, j, this.edge(i) * THROW_DAMAGE)) {
              // Got them. Decide where they are going while they are lifted.
              f.locked = true;
              f.after = this.throwAngle(i);
              // Out in the open, sometimes they go up instead of away: the start of an air combo.
              const edge = Math.sqrt((f.x - CENTER) ** 2 + (f.y - CENTER) ** 2) > RADIUS - 650;
              // Carrying something that strikes from above: hold them where they stand and call it down on them.
              f.holdStrike = (this.has(i, 'stormjar') > 0 || this.has(i, 'missile') > 0) && this.rng.next() < 0.75;
              f.aerial = !f.holdStrike && !edge && this.rng.next() < P_TOSS;
              if (f.holdStrike) {
                f.dur += HOLD_EXTRA;
                this.events.push({ type: 'warn', step: this.stepCount, fighter: i, shape: 'ring', x0: o.x, y0: o.y, x1: o.x, y1: o.y, r: 175, dur: HOLD_EXTRA + THROW_HOLD, ult: false, track: false, ang: 0, spread: 0 });
              }
              this.enter(o, 'held', THROW_HOLD + 0.3 + (f.holdStrike ? HOLD_EXTRA : 0));
              grabbed = true;
              o.vx = o.vy = 0;
              o.react = null;
              this.events.push({ type: 'grab', step: this.stepCount, fighter: i, x: o.x, y: o.y, dash: f.dashGrab });
            }
            // Closed on nothing: they are open now, and for longer if they came in at a run.
            if (!grabbed && !f.linked) this.events.push({ type: 'whiff', step: this.stepCount, fighter: i, x: f.x, y: f.y, dash: f.dashGrab });
          }
        } else if (f.locked && f.t < f.dur + (f.z > 0 ? AIR_HOLD : THROW_HOLD)) {
          // Hold them, and turn to face the way they will be thrown. On the ground they are
          // lifted overhead; in the air the two hang where the catch was made while the
          // catcher swings the attacker round.
          const aloft = f.z > 0;
          f.speed = 0;
          if (aloft) {
            // Still drifting, slower all the time.
            f.x += (f.rt.carryX || 0) * DT;
            f.y += (f.rt.carryY || 0) * DT;
            const fade = Math.exp(-1.6 * DT);
            f.rt.carryX = (f.rt.carryX || 0) * fade;
            f.rt.carryY = (f.rt.carryY || 0) * fade;
            this.contain(f);
          }
          const since = f.t - f.dur;
          const lift = clamp(since / 0.2, 0, 1);
          // In the air: a beat of stillness on the catch, then a giant swing, a full turn and
          // more, slow at first and whipping round at the end, the attacker carried out wide.
          // In the air there is no lift: the blades are locked, the two a sword's length
          // apart, and then the one who stopped the cut winds up to answer it.
          if (!aloft) f.heading += clamp(wrap(f.after - f.heading), -16 * DT, 16 * DT);
          f.facing = f.heading;
          const out = aloft ? 124 : 26;
          o.x = f.x + Math.cos(f.heading) * out;
          o.y = f.y + Math.sin(f.heading) * out;
          o.z = aloft ? f.z : 150 * lift;
          o.facing = aloft ? f.heading + Math.PI : f.heading; // face to face in the air
        } else if (f.locked && o.state === 'held') {
          const aloft = f.z > 0;
          f.locked = false;
          f.t = f.dur + THROW_HOLD; // the recovery is timed from the release
          const a = f.after;
          if (aloft) {
            // The answer to the cut that was stopped: a spike, driving its owner back down.
            this.land(i, j, 'pass', 6, 'spike', this.edge(i) * MOVE_DAMAGE.spike, Math.cos(a), Math.sin(a));
            // The swing carries its owner with it: on through the line of the cut, down after them or across.
            const flat = f.rt.wasFlat === 1;
            f.rt.carryX = Math.cos(a) * (flat ? AIR_ANSWER[1] : AIR_ANSWER[0]) + (f.rt.carryX || 0) * 0.5;
            f.rt.carryY = Math.sin(a) * (flat ? AIR_ANSWER[1] : AIR_ANSWER[0]) + (f.rt.carryY || 0) * 0.5;
          } else if (f.holdStrike) {
            // Held for it: the lightning, or the rocket, lands on them where they were kept.
            f.holdStrike = false;
            const storm = this.has(i, 'stormjar') > 0;
            this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: storm ? 'stormjar' : 'missile', x: o.x, y: o.y });
            this.events.push({ type: 'aoe', step: this.stepCount, fighter: i, x: o.x, y: o.y, r: 175, kind: storm ? 'thunder' : 'ember' });
            if (storm) f.stormT = 6;
            this.land(i, j, 'aoe', 0, 'blast', this.edge(i) * THROW_DAMAGE * 1.2, Math.cos(a), Math.sin(a));
          } else if (f.aerial) {
            // Tossed straight up, and followed: the grab becomes the launcher of an air combo.
            this.events.push({ type: 'throw', step: this.stepCount, fighter: i, victim: j, x: o.x, y: o.y, z: o.z, ang: a, up: true });
            // A third of the time the thrower stays down and juggles them instead of following them up.
            const juggled = this.rng.next() < 0.35;
            if (juggled) f.route = ['launcher', 'juggle', 'juggle', 'homer'];
            this.land(i, j, 'throw', 2, 'launcher', this.edge(i) * THROW_DAMAGE * 0.5, Math.cos(a), Math.sin(a));
            if (this.winner !== null) return;
            if ((o.state as FState) === 'air') {
              f.short = false;
              f.routeScale = 1;
              if (juggled) this.startBat(i, 3);
              else {
                f.route = ['launcher', 'air', 'air', 'spike'];
                this.startSlash(i, 3, false);
              }
              break;
            }
          } else {
            this.events.push({ type: 'throw', step: this.stepCount, fighter: i, victim: j, x: o.x, y: o.y, z: o.z, ang: a, up: false });
            this.land(i, j, 'throw', 0, 'throw', this.edge(i) * THROW_DAMAGE, Math.cos(a), Math.sin(a));
          }
          if (this.winner !== null) return;
        } else if (f.z > 0) {
          // The spike is thrown: a moment's follow-through, moving with the swing, then down. Not a slow
          // drop from where they hung: they dive after a spike, and ride an across swing out in an arc.
          f.x += (f.rt.carryX || 0) * DT;
          f.y += (f.rt.carryY || 0) * DT;
          this.contain(f);
          if (f.t >= f.dur + THROW_HOLD + 0.2) {
            const flat = f.rt.wasFlat === 1;
            this.enter(f, 'fall', 0);
            f.vz = flat ? 260 : -700;
          }
        } else {
          f.speed *= Math.exp(-10 * DT);
          f.x += Math.cos(f.heading) * f.speed * DT;
          f.y += Math.sin(f.heading) * f.speed * DT;
          if (f.t >= f.dur + (f.hitsLanded > f.mark ? THROW_HOLD + 0.25 : f.dashGrab ? DASH_RECOVER : THROW_RECOVER)) {
            this.enter(f, 'run', 0);
            f.speed = 0;
            this.settle(f);
          }
        }
        break;
      }

      case 'held': {
        // Carried by whoever grabbed them. If the grip is broken, they drop.
        if (o.state !== 'throw' || f.t >= f.dur) {
          this.enter(f, 'fall', 0);
          f.vz = 0;
        }
        break;
      }

      case 'dodge': {
        f.x += f.vx * DT;
        f.y += f.vy * DT;
        if (f.t >= f.dur) {
          this.enter(f, 'run', 0);
          f.heading = Math.atan2(f.vy, f.vx);
          f.speed = 440;
          f.intent = 'charge'; // the whole point of a dodge is the punish
          f.plan = this.choosePlan(i, dist);
          f.chargeT = 0;
        }
        break;
      }

      case 'reel': {
        this.slide(f, i, 5);
        if (f.z > 0) {
          f.vz -= GRAVITY * DT;
          f.z = Math.max(0, f.z + f.vz * DT);
          if (f.z === 0) f.vz = 0;
        }
        if (f.t >= f.dur && f.z > 0) {
          // Still off the ground when the stagger is over: drop the rest of the way.
          this.enter(f, 'fall', 0);
          f.rt.carryX = f.rt.carryY = 0;
          break;
        }
        if (f.t >= f.dur) {
          const v = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
          this.enter(f, 'run', 0);
          f.heading = v > 30 ? Math.atan2(f.vy, f.vx) : f.facing;
          f.speed = Math.max(160, v);
          this.settle(f);
          f.tempo = this.rng.range(0.3, 0.9);
        }
        break;
      }

      case 'air': {
        // Juggled: floating, still open to the next cut. Comes down on its own if left alone.
        f.vz -= (f.t < JUGGLE_HANG ? JUGGLE_G : GRAVITY) * (this.rule === 'windy' ? WIND_FLOAT : 1) * DT;
        if (this.rule === 'windy') {
          // Carried while they hang there.
          f.x += this.wind.x * WIND_AIR * DT;
          f.y += this.wind.y * WIND_AIR * DT;
          this.contain(f);
        }
        f.z += f.vz * DT;
        const drag = Math.exp(-2 * DT);
        f.vx *= drag;
        f.vy *= drag;
        f.x += f.vx * DT;
        f.y += f.vy * DT;
        if (f.z <= 0) {
          f.z = f.vz = f.vx = f.vy = 0;
          this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: false, slam: false });
          this.enter(f, 'down', DOWN_TIME);
        }
        break;
      }

      case 'spiked': {
        f.z += f.vz * DT;
        f.x += f.vx * DT;
        f.y += f.vy * DT;
        if (f.z <= 0) {
          f.z = 0;
          this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: true, slam: true });
          this.offerPickUp(j, f);
          const open = f.otg;
          const speed = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
          if (speed > 300) {
            // Driven in at an angle: skip off the ground once before coming to rest.
            this.enter(f, 'launched', 0);
            f.vx *= 0.42;
            f.vy *= 0.42;
            f.vz = 500;
            f.crashed = false;
            f.bigLaunch = false;
          } else {
            f.vz = f.vx = f.vy = 0;
            this.enter(f, 'down', DOWN_TIME + 0.2);
          }
          f.otg = open;
        }
        break;
      }

      case 'bat': {
        // Juggling from the ground: get under them, wait, and swing as they come down to the blade.
        if (f.resolved) {
          // The follow-through of the last swing; a dash skids on a little way first.
          f.speed *= Math.exp(-8 * DT);
          if (f.batDash) {
            f.x += Math.cos(f.heading) * f.speed * DT;
            f.y += Math.sin(f.heading) * f.speed * DT;
          }
          if (f.t >= f.dur) {
            this.enter(f, 'run', 0);
            f.speed = 120;
            this.settle(f);
          }
          break;
        }
        if (o.state !== 'air') {
          // They got out, or came down somewhere the swing could not reach.
          this.enter(f, 'run', 0);
          f.speed = 200;
          this.settle(f);
          break;
        }
        const homer = f.route[f.combo - 2] === 'homer';
        const strike = homer ? HOMER_Z : BAT_Z;
        // Stand a blade's length off: straight on for a juggle hit, and for the last swing on
        // the side that sends them the long way across the clearing.
        let ax = ux;
        let ay = uy;
        if (homer) {
          const cx = CENTER - o.x;
          const cy = CENTER - o.y;
          const cr = Math.sqrt(cx * cx + cy * cy);
          if (cr > 200) {
            ax = cx / cr;
            ay = cy / cr;
          }
        }
        const dash = homer && f.batDash;
        if (dash && f.travelling) {
          // Going through them: far enough, fast enough, to be level with them as the blow lands.
          // As far as it actually set off from: near the treeline there is not room to stand the full distance back.
          f.speed = (f.rt.dashGo || DASH_OFF + DASH_PAST * 0.3) / DASH_LEAD;
          f.heading = f.facing = Math.atan2(ay, ax);
          f.x += ax * f.speed * DT;
          f.y += ay * f.speed * DT;
        } else {
          // The dasher sets up on the far side of them from the middle. Against the treeline there is
          // only so much ground behind them to stand on, and the run-up is as long as that allows.
          const room = RADIUS - BODY_R - Math.sqrt((o.x - CENTER) ** 2 + (o.y - CENTER) ** 2);
          const off = dash ? clamp(room - 10, 80, DASH_OFF) : homer ? Math.min(120, Math.max(60, room - 10)) : 70;
          const gx = o.x - ax * off - f.x;
          const gy = o.y - ay * off - f.y;
          const gd = Math.sqrt(gx * gx + gy * gy);
          const stepLen = Math.min(gd, BAT_SPEED * (dash ? 1.5 : 1) * DT);
          if (gd > 1) {
            f.x += (gx / gd) * stepLen;
            f.y += (gy / gd) * stepLen;
          }
          f.speed = gd > 12 ? BAT_SPEED : 0;
          f.heading = f.facing = Math.atan2(o.y - f.y, o.x - f.x);
        }
        f.turn = 0;
        // The swing starts a beat before they reach it, so it is in full flow when it lands.
        // The dash is timed against the fall itself, not a straight line down, so it arrives as they do.
        const due = dash ? (o.vz + Math.sqrt(o.vz * o.vz + 2 * GRAVITY * Math.max(0, o.z - strike))) / GRAVITY : (o.z - strike) / Math.max(1, -o.vz);
        if (!f.travelling && o.vz < 0 && due <= (dash ? DASH_LEAD : BAT_LEAD)) {
          f.travelling = true;
          f.t = 0;
          f.rt.dashGo = dist + DASH_PAST * 0.3;
          this.events.push({ type: 'swing', step: this.stepCount, fighter: i, n: f.combo });
        }
        if (o.vz < 0 && o.z <= strike) {
          const reach = BODY_R * 2 + this.bladeLength(i) * 0.7 + (dash ? 160 : 90);
          if (dist > reach) {
            // Out of reach: the swing cuts air and they drop.
            f.resolved = true;
            f.dur = f.t + BAT_AFTER;
            break;
          }
          const n = f.combo;
          const hx = homer ? ax : ux;
          const hy = homer ? ay : uy;
          const move: Move = homer ? 'homer' : 'juggle';
          const alive = this.land(i, j, 'pass', n, move, this.edge(i) * MOVE_DAMAGE[move] * f.routeScale, hx, hy);
          if ((f.state as FState) !== 'bat') break; // parried, or it ended the fight
          const next = f.route[n - 1];
          if (alive && !homer && (next === 'juggle' || next === 'homer') && (o.state as FState) === 'air') {
            f.combo = n + 1;
            f.t = 0;
            f.travelling = false;
            f.bats++;
          } else {
            f.resolved = true;
            f.t = 0;
            f.dur = BAT_AFTER;
            if (dash) f.speed = DASH_PAST / 0.12; // carried on past them
          }
        }
        break;
      }

      case 'follow': {
        // The midair followup, from the ground up.
        f.turn = 0;
        f.speed = 0;
        if (o.state !== 'launched' || !o.rt.loft) {
          // They are no longer up there to be hit.
          if (f.z > 0) {
            this.enter(f, 'fall', 0);
            f.vz = 0;
          } else {
            this.enter(f, 'run', 0);
            this.settle(f);
          }
          break;
        }
        f.heading = f.facing = Math.atan2(o.y - f.y, o.x - f.x);
        if (!f.travelling) {
          if (!f.locked && f.t >= f.rt.fw) {
            f.locked = true; // gathering now
            this.events.push({ type: 'followup', step: this.stepCount, fighter: i, stage: 'crouch', x: f.x, y: f.y });
          }
          if (f.t >= f.rt.fw + f.rt.fc) {
            f.travelling = true;
            f.dur = f.t;
            f.x0 = f.x;
            f.y0 = f.y;
            this.events.push({ type: 'followup', step: this.stepCount, fighter: i, stage: 'takeoff', x: f.x, y: f.y });
          }
          break;
        }
        // Up, to wherever they are by the time it arrives.
        const q = clamp((f.t - f.dur) / FOLLOW_LEAP, 0, 1);
        f.x = f.x0 + (o.x - f.x0) * q * 0.9;
        f.y = f.y0 + (o.y - f.y0) * q * 0.9;
        f.z = Math.max(0, o.z - 30) * q;
        if (q >= 1 && !f.resolved) {
          f.resolved = true;
          // Sent the long way across the clearing, whichever way that is from up here.
          let sx = CENTER - o.x;
          let sy = CENTER - o.y;
          let sl = Math.sqrt(sx * sx + sy * sy);
          if (sl < 200) {
            sx = Math.cos(f.heading);
            sy = Math.sin(f.heading);
            sl = 1;
          }
          // The second time up is worth less than the first.
          const worth = this.edge(i) * MOVE_DAMAGE.midair * LEAP_FADE ** Math.max(0, (o.rt.upped || 1) - 1);
          if (this.flightParry(i, j, 'pass', worth)) break;
          this.land(i, j, 'pass', f.combo, 'midair', worth, sx / sl, sy / sl);
          if ((f.state as FState) === 'follow') {
            // The leap does not stop at the blow: on up and through, then down in an arc.
            this.enter(f, 'fall', 0);
            f.vz = CARRY_UP;
            f.rt.carryX = (sx / sl) * CARRY_SPEED;
            f.rt.carryY = (sy / sl) * CARRY_SPEED;
            f.heading = f.facing = Math.atan2(sy, sx);
          }
        }
        break;
      }

      case 'fall': {
        f.vz -= FALL_G * DT;
        f.z += f.vz * DT;
        const carried = !!(f.rt.carryX || f.rt.carryY);
        if (carried) {
          // Still moving the way the blow was struck.
          f.x += f.rt.carryX * DT;
          f.y += f.rt.carryY * DT;
          const fade = f.rt.adT > 0 ? 1 : Math.exp(-CARRY_FADE * DT); // an air dodge keeps all its speed through the turn
          f.rt.carryX *= fade;
          f.rt.carryY *= fade;
          const cx = f.x - CENTER;
          const cy = f.y - CENTER;
          const cr = Math.sqrt(cx * cx + cy * cy);
          if (cr > RADIUS - 70) {
            f.x = CENTER + (cx / cr) * (RADIUS - 70);
            f.y = CENTER + (cy / cr) * (RADIUS - 70);
          }
        }
        if (f.z <= 0) {
          f.z = f.vz = 0;
          if (f.rt.adLag) {
            // Down off an air dodge: stuck where they land for a moment, and open.
            const lag = f.rt.adLag === 2 ? GREEDY_LAG : AIR_DODGE_LAG;
            f.rt.adLag = f.rt.carryX = f.rt.carryY = 0;
            this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: false, slam: false });
            this.enter(f, 'reel', lag);
            f.rt.adStunT = lag;
            f.vx = f.vy = 0;
            break;
          }
          const window = f.extendT;
          this.enter(f, 'run', 0);
          f.speed = carried ? 460 : 240; // and lands running
          f.rt.carryX = f.rt.carryY = 0;
          this.settle(f);
          f.extendT = window; // landing does not close the chance to pick them up
        }
        break;
      }

      case 'launched': {
        // Sent flying, nothing coming at them, and a long way still to go: some will spend the air
        // dodge anyway, to drop out of the flight and be on their feet sooner. It is a gamble.
        if (!f.rt.greed && f.t > 0.3) f.rt.greed = !f.rt.airDodged && this.rng.next() < P_GREEDY * AIR_DODGE_WEAR ** (f.rt.airDodges || 0) ? 1 : 2;
        if (f.rt.greed === 1 && !f.rt.airDodged && !f.rt.loft && f.z > 240 && f.vz < 120 && !(f.dazed > 0) && f.hp > 0 && this.winner === null && o.state !== 'follow' && o.state !== 'sig') {
          // Down and back toward the middle of the clearing.
          let gx = CENTER - f.x;
          let gy = CENTER - f.y;
          const gl = Math.sqrt(gx * gx + gy * gy);
          if (gl < 120) {
            gx = -ux;
            gy = -uy;
          } else {
            gx /= gl;
            gy /= gl;
          }
          f.rt.greed = 2;
          this.slip(i, gx, gy, true);
          break;
        }
        // Batted with Ember Boots on the batter: fire is left along the ground under the flight.
        if (f.rt.trail && f.vx * f.vx + f.vy * f.vy > 500 * 500) {
          f.rt.trailT = (f.rt.trailT ?? 0) - DT;
          if (f.rt.trailT <= 0) {
            f.rt.trailT = 0.07;
            this.addZone(j, 'fire', f.x, f.y, 80, 2.4, 1);
          }
        }
        if (this.fly(f, i)) {
          // Barracuda's finisher: a geyser where they finally come down.
          if (f.rt.geyser) this.events.push({ type: 'aoe', step: this.stepCount, fighter: j, x: f.x, y: f.y, r: 240, kind: 'geyser' });
          f.rt.trail = f.rt.bell = f.rt.geyser = f.rt.loft = 0;
          this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: f.bigLaunch, slam: false });
          const open = f.otg;
          this.enter(f, 'down', DOWN_TIME);
          f.otg = open; // still open where they lie, until they move
        }
        break;
      }

      case 'down': {
        if (f.t >= f.dur) {
          f.rt.loose = f.rt.punished = f.rt.chased = f.rt.met = f.rt.tech = f.rt.aired = f.rt.upped = 0;
          f.brace = WAKE_BRACE_T;
          if (this.rng.next() < P_WAKE_ROLL) {
            this.startDodge(i, ux, uy, true); // roll clear rather than stand where you fell
            f.invuln = 0.15;
          } else {
            this.enter(f, 'getup', GETUP_TIME);
            f.invuln = GETUP_TIME + 0.2;
          }
        }
        break;
      }

      case 'getup': {
        f.facing = Math.atan2(dy, dx);
        if (f.t >= f.dur) {
          this.enter(f, 'run', 0);
          f.heading = f.facing;
          f.speed = 0;
          this.settle(f);
          f.tempo = this.rng.range(0.3, 0.8);
        }
        break;
      }

      case 'dead':
        break;
    }
  }

  // --- starting moves -------------------------------------------------------

  private enter(f: DuelFighter, state: FState, dur: number): void {
    f.state = state;
    f.t = 0;
    f.dur = dur;
    f.resolved = false;
    f.travelling = false;
    f.counter = false;
    f.locked = false;
    f.chainNext = false;
    f.feintSeen = false;
    f.linked = false;
    f.guard = 0;
    f.otg = false;
  }

  /** Back to circling, with a fresh beat until the next charge. */
  private settle(f: DuelFighter): void {
    f.intent = 'circle';
    f.strafe = this.rng.sign();
    f.tempo = this.rng.range(0.4, 1.05) * this.style(this.fighters.indexOf(f) as Side).tempo; // the breath between exchanges
  }

  private startSlash(i: Side, n: number, offer: boolean): void {
    const f = this.fighters[i];
    this.enter(f, 'slash', this.windup(i, n));
    f.combo = n;
    this.events.push({ type: 'swing', step: this.stepCount, fighter: i, n });
    if (n === 1) this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'lunge' });
    if (n === 1) {
      f.short = false;
      f.mark = f.hitsLanded;
      this.lockLane(i, false);
    }
    if (n === 1 && offer) this.offerReaction((1 - i) as Side, 'pass', f.dur);
  }

  /** Half-width of the strip a lunge cuts: a fighter whose centre is inside it gets hit. */
  laneHalf(i: Side): number {
    return BODY_R + 30 + this.bladeLength(i) * 0.35;
  }

  /**
   * Fix the line of a telegraphed lunge now, so the warning drawn on the ground is the
   * truth and stepping out of it works. The aim leads a running target a little.
   */
  private lockLane(i: Side, ult: boolean): void {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    const lead = o.state === 'run' ? o.speed * f.dur * 0.75 : 0;
    const tx = o.x + Math.cos(o.heading) * lead;
    const ty = o.y + Math.sin(o.heading) * lead;
    const dx = tx - f.x;
    const dy = ty - f.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    f.x1 = tx + (dx / d) * 200;
    f.y1 = ty + (dy / d) * 200;
    const ex = f.x1 - CENTER;
    const ey = f.y1 - CENTER;
    const er = Math.sqrt(ex * ex + ey * ey);
    const lim = RADIUS - BODY_R;
    if (er > lim) {
      f.x1 = CENTER + (ex / er) * lim;
      f.y1 = CENTER + (ey / er) * lim;
    }
    f.locked = true;
    f.heading = f.facing = Math.atan2(f.y1 - f.y, f.x1 - f.x);
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'lane',
      x0: f.x, y0: f.y, x1: f.x1, y1: f.y1, r: this.laneHalf(i), dur: f.dur, ult, track: false, ang: 0, spread: 0,
    });
  }

  /** The burst: charge on the spot, then everything inside the ring is thrown clear. */
  private startAoe(i: Side): void {
    const f = this.fighters[i];
    const d = this.fighters[1 - i];
    this.enter(f, 'aoe', AOE_WINDUP);
    f.combo = 1;
    f.cdAoe = AOE_COOLDOWN;
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'burst' });
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'ring',
      x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: AOE_R, dur: AOE_WINDUP, ult: false, track: false, ang: 0, spread: 0,
    });
    // The other fighter sees the ring: roll out, lunge in to stop it, or get caught.
    if (d.state !== 'run' || d.dazed > 0) return;
    const r = this.rng.next();
    if (r < P_EVADE) {
      d.react = 'dodge';
      d.reactAt = 0.2;
    } else if (r < P_EVADE + P_PUNISH) {
      d.intent = 'charge';
      d.plan = 'lunge';
      d.chargeT = 0;
    }
  }

  /** The charged slash: a second of wind-up, then a wave sent down the lane. */
  private startCharge(i: Side): void {
    const f = this.fighters[i];
    const d = this.fighters[1 - i];
    const quick = this.has(i, 'quickdraw') > 0;
    this.enter(f, 'charge', WAVE_CHARGE * (quick ? 0.65 : 1));
    f.rt.skeet = 0;
    f.combo = 1;
    f.cdWave = WAVE_COOLDOWN * (quick ? 0.6 : 1);
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'shot' });
    f.heading = f.facing = Math.atan2(d.y - f.y, d.x - f.x);
    f.x1 = f.x + Math.cos(f.heading) * WAVE_RANGE;
    f.y1 = f.y + Math.sin(f.heading) * WAVE_RANGE;
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'lane',
      x0: f.x, y0: f.y, x1: f.x1, y1: f.y1, r: WAVE_HALF * (1 + WIDE_HALF * this.has(i, 'wide')), dur: f.dur, ult: false, track: true, ang: 0, spread: 0,
    });
    // The other fighter has a whole second to answer: roll aside as it fires, or rush the charger.
    if (d.state !== 'run' || d.dazed > 0) return;
    const r = this.rng.next();
    const dist = Math.sqrt((d.x - f.x) ** 2 + (d.y - f.y) ** 2);
    if (r < 0.4) {
      d.react = 'dodge';
      d.reactAt = f.dur - 0.12;
    } else if (r < 0.65 && dist < 650) {
      d.intent = 'charge';
      d.plan = 'lunge';
      d.chargeT = 0;
    }
  }

  /** Move every wave; the first fighter it sweeps over is hit and the wave is spent. */
  private updateWaves(): void {
    try {
      this.runWaves();
    } finally {
      this.casting = false;
    }
  }

  private runWaves(): void {
    for (let k = this.waves.length - 1; k >= 0; k--) {
      const w = this.waves[k];
      this.waveHit = false;
      this.casting = w.art;
      const step = w.speed * DT;
      const j = (1 - w.owner) as Side;
      const o = this.fighters[j];
      const rx = o.x - w.x;
      const ry = o.y - w.y;
      if (w.turn > 0) {
        // Homing: lean the heading toward the opponent, never faster than the wave can turn.
        const now = Math.atan2(w.dy, w.dx);
        const a = now + clamp(wrap(Math.atan2(ry, rx) - now), -w.turn * DT, w.turn * DT);
        w.dx = Math.cos(a);
        w.dy = Math.sin(a);
      }
      const along = rx * w.dx + ry * w.dy;
      const across = Math.abs(rx * w.dy - ry * w.dx);
      // Aimed: it climbs to whoever it is after while they are in the air, and comes back down when they do.
      if (w.art) w.z += clamp((this.aloft(o) ? o.z : 0) - w.z, -WAVE_CLIMB * DT, WAVE_CLIMB * DT);
      if ((w.art ? Math.abs(o.z - w.z) < AIR_LEVEL : o.z < 140) && along > -40 && along < step + 40 && across < w.half + 20 && this.open(w.owner, j, this.edge(w.owner) * WAVE_DAMAGE * w.power)) {
        if (this.deflects(w, j)) continue;
        this.waveHit = true;
        if (w.move === 'nick') {
          // Thorns and shards: they cost health but do not stagger, or nobody could ever close in on their owner.
          this.waves.splice(k, 1);
          this.events.push({ type: 'wave_end', step: this.stepCount, id: w.id, x: o.x, y: o.y, hit: true });
          const cut = this.edge(w.owner) * WAVE_DAMAGE * w.power * DAMAGE * this.damageRamp();
          o.hp = Math.max(1, o.hp - cut);
          this.earn(w.owner, cut);
          continue;
        }
        if (w.back) {
          // A thrown sword cuts on the way out, then turns for home and can cut again.
          this.turnBack(w);
          this.land(w.owner, j, 'wave', 0, 'ground', this.edge(w.owner) * WAVE_DAMAGE * w.power, -w.dx, -w.dy);
          if (this.winner !== null) return;
          continue;
        }
        // Spent on impact. Logged before the hit, so a killing blow is still the last event.
        this.waves.splice(k, 1);
        this.events.push({ type: 'wave_end', step: this.stepCount, id: w.id, x: o.x, y: o.y, hit: true });
        if (w.boom) this.events.push({ type: 'aoe', step: this.stepCount, fighter: w.owner, x: o.x, y: o.y, r: 200, kind: 'ember' });
        this.land(w.owner, j, 'wave', 0, w.move, this.edge(w.owner) * WAVE_DAMAGE * w.power, w.dx, w.dy);
        if (this.winner !== null) return;
        continue;
      }
      w.x += w.dx * step;
      w.y += w.dy * step;
      w.left -= step;
      if (w.kind === 'fire') {
        w.drop -= step;
        if (w.drop <= 0) {
          w.drop = 200;
          if (w.z < 90) this.addZone(w.owner, 'fire', w.x, w.y, 85, 2.5 + 0.5 * this.tiers[w.owner], this.tiers[w.owner]);
        }
      }
      const cx = w.x - CENTER;
      const cy = w.y - CENTER;
      const cr = Math.sqrt(cx * cx + cy * cy);
      if (w.bounces > 0 && w.left > 0 && cr > RADIUS - 30 && cx * w.dx + cy * w.dy > 0) {
        // Ricochet: reflect off the treeline and carry on.
        const nx = cx / cr;
        const ny = cy / cr;
        const dot = w.dx * nx + w.dy * ny;
        w.dx -= 2 * dot * nx;
        w.dy -= 2 * dot * ny;
        w.bounces--;
        this.events.push({ type: 'mod', step: this.stepCount, fighter: w.owner, mod: 'ricochet', x: w.x, y: w.y });
        continue;
      }
      const out = cr > RADIUS + 60;
      if ((w.left <= 0 || out) && w.back) {
        this.turnBack(w);
        continue;
      }
      if (w.left <= 0 || out) {
        this.waves.splice(k, 1);
        this.events.push({ type: 'wave_end', step: this.stepCount, id: w.id, x: w.x, y: w.y, hit: false });
        if (w.boom) {
          const bx = CENTER + (cx / (cr || 1)) * Math.min(cr, RADIUS - 60);
          const by = CENTER + (cy / (cr || 1)) * Math.min(cr, RADIUS - 60);
          this.strike(w.owner, bx, by, 250, 0.6, 'ember', 'blast');
          if (this.winner !== null) return;
        }
      }
    }
    this.waveHit = false;
  }

  /**
   * Throw a slash wave for fighter i. Every wave modifier on the sword shapes it, whatever
   * move set it off: the charged slash, a Spellblade swing, a Crosscut.
   */
  private castWave(i: Side, x: number, y: number, ang: number, power: number, shape: WaveShape = {}): void {
    const twin = this.has(i, 'twin');
    const angles = [0];
    for (let k = 1; k <= twin; k++) angles.push(k * TWIN_FAN, -k * TWIN_FAN);
    for (const off of angles) {
      const side = off !== 0;
      this.pushWave(i, x, y, ang + off, { ...shape, power: power * (side ? 0.5 : 1), half: (shape.half ?? WAVE_HALF) * (side ? 0.8 : 1) });
    }
  }

  /** One wave, shaped by the sword's wave modifiers. */
  private pushWave(i: Side, x: number, y: number, ang: number, o: WaveShape & { power: number }): void {
    const wide = this.has(i, 'wide');
    const bounce = this.has(i, 'ricochet');
    const w: Wave = {
      id: this.nextWave++, owner: i, x, y,
      dx: Math.cos(ang), dy: Math.sin(ang),
      left: (o.left ?? WAVE_RANGE) * (1 + 0.6 * bounce),
      half: (o.half ?? WAVE_HALF) * (1 + WIDE_HALF * wide),
      power: o.power * (1 + 0.25 * wide),
      speed: (o.speed ?? WAVE_SPEED) * (wide ? 0.75 : 1),
      bounces: bounce,
      turn: (o.turn ?? 0) + HOMING_TURN * this.has(i, 'homing'),
      kind: o.kind ?? 'slash', move: o.move ?? 'wave', boom: o.boom ?? false, drop: 120, back: o.back ?? false,
      z: this.casting ? this.fighters[i].z : 0, art: this.casting,
    };
    this.waves.push(w);
    this.events.push({ type: 'wave', step: this.stepCount, fighter: i, id: w.id, x, y, dx: w.dx, dy: w.dy, half: w.half, kind: w.kind });
  }

  /** The orb fighter i would most like to fetch right now, if any is worth the walk. */
  private wanted(i: Side, oppDist: number): Pickup | undefined {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    let best: Pickup | undefined;
    let bestScore = 0;
    f.rt.beaten = 0;
    for (const p of this.pickups) {
      const d = Math.sqrt((p.x - f.x) ** 2 + (p.y - f.y) ** 2);
      // The other one is already running at it and will be there first: it is theirs. Racing them
      // to it and losing is worse than using the moment they are busy.
      if (o.state === 'run' && o.z <= 0 && !(o.dazed > 0) && o.rt.fetch === p.id + 1) {
        const ox = p.x - o.x;
        const oy = p.y - o.y;
        const od = Math.sqrt(ox * ox + oy * oy) || 1;
        if (od + RACE_MARGIN < d) {
          f.rt.beaten = 1;
          continue;
        }
      }
      const value =
        p.kind === 'heal' ? (f.hp < 55 ? 3.4 : f.hp < 85 ? 2 : 0.3)
        : 2;
      // Nearer is better. With the opponent close, the fight comes first: an orb has to be
      // almost underfoot to be worth turning away for, and the closer they are the more so.
      const pressed = oppDist < 280 ? 1.3 : oppDist < 520 ? 0.6 : 0;
      const score = (value * 900) / (d + 300) - pressed + (d < 170 ? 0.9 : 0);
      if (score > bestScore && score > 0.6) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  /**
   * An orb worth swinging past on the way in at the opponent: one that adds little to the
   * run, or is nearly underfoot. Not once the two are close enough for the charge to be read.
   */
  private onWay(i: Side, oppDist: number): Pickup | undefined {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    if (oppDist < 380) return undefined;
    let best: Pickup | undefined;
    let bestCost = Infinity;
    for (const p of this.pickups) {
      if (p.kind === 'heal' && f.hp >= 92) continue;
      const d = Math.sqrt((p.x - f.x) ** 2 + (p.y - f.y) ** 2);
      const on = Math.sqrt((p.x - o.x) ** 2 + (p.y - o.y) ** 2);
      const extra = d + on - oppDist; // how much longer the run is by way of it
      const allow = (p.kind === 'heal' ? (f.hp < 55 ? 520 : 340) : 380) + (d < 200 ? 200 : 0);
      if (on < 150 || extra > allow) continue; // not out from under the opponent's feet
      if (extra < bestCost) {
        bestCost = extra;
        best = p;
      }
    }
    return best;
  }

  /** Orbs appear on a slow clock, wait to be taken, and fade if nobody comes. */
  private updatePickups(): void {
    const t = this.time;
    const spawn = (kind: Pickup['kind'], every: [number, number]) => {
      if (t < this.spawnAt[kind]) return;
      this.spawnAt[kind] = t + this.rng.range(every[0], every[1]);
      if (this.pickups.length >= PICKUP_MAX) return;
      // Somewhere in the open, not on top of either fighter.
      let x = CENTER;
      let y = CENTER;
      for (let tries = 0; tries < 8; tries++) {
        const a = this.rng.range(0, Math.PI * 2);
        const r = Math.sqrt(this.rng.next()) * RADIUS * 0.72;
        x = CENTER + Math.cos(a) * r;
        y = CENTER + Math.sin(a) * r;
        if (this.fighters.every((f) => (f.x - x) ** 2 + (f.y - y) ** 2 > 300 * 300)) break;
      }
      this.pickups.push({ id: this.nextPickup++, kind, x, y, left: PICKUP_LIFE });
    };
    spawn('mod', this.rule === 'bounty' ? [MOD_EVERY[0] / 2, MOD_EVERY[1] / 2] : MOD_EVERY);
    // A storm: every few seconds a bolt is called down near one of them, with warning, and whoever is under it is hit.
    if (this.rule === 'storm' && t >= this.stormAt && this.winner === null) {
      this.stormAt = t + this.day.range(STORM_EVERY[0], STORM_EVERY[1]);
      const who = this.fighters[this.day.next() < 0.5 ? 0 : 1];
      const a = this.day.range(0, Math.PI * 2);
      const off = this.day.range(0, 260);
      const bx = clamp(who.x + Math.cos(a) * off, CENTER - RADIUS * 0.7, CENTER + RADIUS * 0.7);
      const by = clamp(who.y + Math.sin(a) * off, CENTER - RADIUS * 0.7, CENTER + RADIUS * 0.7);
      this.events.push({ type: 'bolt', step: this.stepCount, x: bx, y: by });
      // One for each of them: a pulse only ever hits the other side's fighter.
      for (const i of [0, 1] as const) this.schedule(i, bx, by, STORM_R, 0, STORM_WARN, STORM_POWER, 'thunder', 'blast');
    }
    spawn('heal', HEAL_EVERY);

    for (let k = this.pickups.length - 1; k >= 0; k--) {
      const p = this.pickups[k];
      // Lodestone: orbs slide toward whoever carries it.
      for (const i of [0, 1] as const) {
        if (!this.has(i, 'lodestone')) continue;
        const f = this.fighters[i];
        const dx = f.x - p.x;
        const dy = f.y - p.y;
        const len = Math.sqrt(dx * dx + dy * dy) || 1;
        p.x += (dx / len) * 300 * DT;
        p.y += (dy / len) * 300 * DT;
      }
      p.left -= DT;
      if (p.left <= 0) {
        this.pickups.splice(k, 1);
        continue;
      }
      // Whoever is on their feet and nearest takes it.
      let taker: Side | null = null;
      let near = PICKUP_R;
      for (const i of [0, 1] as const) {
        const f = this.fighters[i];
        // Whoever is knocked into one, or comes down on one, bursts it open and has it.
        if (f.z > 140 || f.state === 'dead' || f.state === 'held') continue;
        const d = Math.sqrt((p.x - f.x) ** 2 + (p.y - f.y) ** 2);
        if (d < near) {
          near = d;
          taker = i;
        }
      }
      if (taker === null) continue;
      this.pickups.splice(k, 1);
      const f = this.fighters[taker];
      let mod: ModId | null = null;
      let heal = 0;
      if (p.kind === 'mod') {
        // Golden Idol: every orb after it gives a second relic as well.
        if (this.has(taker, 'idol')) {
          const extra = rollMod(this.seed, this.swords[taker].id, this.mods[taker], `idol${p.id}`);
          this.mods[taker] = addMod(this.mods[taker], extra);
          this.events.push({ type: 'pickup', step: this.stepCount, fighter: taker, id: p.id, kind: 'mod', x: p.x, y: p.y, mod: extra, heal: 0, pop: false });
        }
        mod = rollMod(this.seed, this.swords[taker].id, this.mods[taker], `orb${p.id}`);
        this.mods[taker] = addMod(this.mods[taker], mod);
      } else {
        heal = Math.min(HEAL_AMOUNT, MAX_HP - f.hp);
        f.hp += heal;
      }
      const pop = f.state === 'launched' || f.state === 'down' || f.state === 'air' || f.state === 'spiked' || f.state === 'reel';
      this.events.push({ type: 'pickup', step: this.stepCount, fighter: taker, id: p.id, kind: p.kind, x: p.x, y: p.y, mod, heal, pop });
    }
  }

  /** Sword energy the next form takes; 0 once fully woken. */
  wakeNeed(i: Side): number {
    return this.tiers[i] >= 3 ? 0 : WAKE_DAMAGE[this.tiers[i] - 1];
  }

  /** Add sword energy, and wake the sword to its next form when there is enough. */
  private earn(i: Side, damage: number): void {
    if (this.tiers[i] >= 3) return;
    this.wake[i] += damage;
    while (this.tiers[i] < 3 && this.wake[i] >= this.wakeNeed(i)) {
      this.wake[i] -= this.wakeNeed(i);
      this.tiers[i] = (this.tiers[i] + 1) as Tier;
      this.events.push({ type: 'awaken', step: this.stepCount, fighter: i, form: this.tiers[i] });
    }
    if (this.tiers[i] >= 3) this.wake[i] = 0;
  }

  /** A thrown sword turns round and heads for its owner. */
  private turnBack(w: Wave): void {
    const own = this.fighters[w.owner];
    const ox = own.x - w.x;
    const oy = own.y - w.y;
    const len = Math.sqrt(ox * ox + oy * oy) || 1;
    w.back = false;
    w.dx = ox / len;
    w.dy = oy / len;
    w.left = len + 140;
    w.turn = 0;
    w.move = 'wave';
    w.x += w.dx * 70; // clear of whoever it just cut
    w.y += w.dy * 70;
  }

  /** Things an art leaves running after it is over: a charge stuck on someone, a familiar that keeps shooting. */
  private updateLingering(): void {
    for (const i of [0, 1] as const) {
      const f = this.fighters[i];
      const j = (1 - i) as Side;
      if (f.fuse > 0 && f.state !== 'dead') {
        f.fuse -= DT;
        if (f.fuse <= 0) {
          this.casting = true;
          this.strike(j, f.x, f.y, 200, f.fusePow, 'ember', 'blast', f.z);
          this.casting = false;
          if (this.winner !== null) return;
          if (--f.fuseN > 0) f.fuse = 0.7;
        }
      }
      if (f.state !== 'dead') {
        const o = this.fighters[j];
        const gap = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2);
        for (const key in f.rt) if (key.endsWith('T') && f.rt[key] > 0) f.rt[key] -= DT;
        // Cursed Skull: the price.
        if (this.has(i, 'skull')) f.hp = Math.max(1, f.hp - 0.6 * DT);
        // Moon Shard: every so often it leaves its circle and goes after them.
        if (this.has(i, 'moonshard') && (f.rt.shard -= DT) <= 0) {
          f.rt.shard = 2.6;
          const ang = Math.atan2(o.y - f.y, o.x - f.x);
          this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'moonshard', x: f.x, y: f.y });
          this.pushWave(i, f.x + Math.cos(ang + 1.5) * 120, f.y + Math.sin(ang + 1.5) * 120, ang, { kind: 'blade', power: 0.35, half: 50, speed: 1500, turn: 3.2, move: 'nick', left: 1700 });
        }
        // Paper Mask: the ghost lunges. It nicks without staggering.
        if (this.has(i, 'ghost') && (f.rt.ghost -= DT) <= 0) {
          f.rt.ghost = 2.8;
          if (gap < 900 && o.z < 150 && this.hittable(o)) {
            this.events.push({ type: 'blink', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: o.x, y1: o.y });
            this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'ghost', x: o.x, y: o.y });
            const cut = this.edge(i) * 0.3 * DAMAGE * this.damageRamp();
            o.hp = Math.max(1, o.hp - cut);
            this.earn(i, cut);
          }
        }
        // Winter's Heart: inside the ring of frost they are slowed and worn down.
        if (this.has(i, 'frostaura') && gap < 270 && o.state !== 'dead') {
          o.chill = Math.max(o.chill, 0.3);
          o.hp = Math.max(1, o.hp - this.edge(i) * 0.035 * DT);
        }
        // Last Breath: nearly done, and everything nearby pays for it.
        if (this.has(i, 'nova') && f.hp < 25 && (f.rt.novaT ?? 0) <= 0) {
          f.rt.novaT = 14;
          this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'nova', x: f.x, y: f.y });
          this.schedule(i, f.x, f.y, 480, 0, 0.45, 1.3, 'ember', 'blast');
        }
        // Storm Jar: lightning on the opponent, shown on the ground a moment before it lands.
        if (this.has(i, 'stormjar')) {
          f.stormT -= DT;
          if (f.stormT <= 0) {
            f.stormT = 6;
            const lead = o.state === 'run' ? o.speed * 0.5 : 0;
            const [sx, sy] = this.keepIn(o.x + Math.cos(o.heading) * lead, o.y + Math.sin(o.heading) * lead);
            this.schedule(i, sx, sy, 175, 0, 0.7, 0.45, 'thunder', 'ground');
          }
        }
        // Ember Boots: burning ground behind a runner.
        if (this.has(i, 'emberboots') && f.state === 'run' && f.z <= 0) {
          f.bootD += f.speed * DT;
          if (f.bootD >= 170) {
            f.bootD = 0;
            this.addZone(i, 'fire', f.x, f.y, 70, 2.2, 1);
          }
        }
      }
      if (f.summon > 0 && f.state !== 'dead') {
        f.summon -= DT;
        f.summonT -= DT;
        if (f.summonT <= 0) {
          f.summonT = 0.9;
          const o = this.fighters[j];
          const ang = Math.atan2(o.y - f.y, o.x - f.x);
          const side = ang + (this.rng.next() < 0.5 ? 1.2 : -1.2);
          this.casting = true;
          this.pushWave(i, f.x + Math.cos(side) * 90, f.y + Math.sin(side) * 90, ang, { kind: 'blade', power: 0.4, half: 48, speed: 1500, turn: 3, move: 'ground', left: 1600 });
          this.casting = false;
        }
      }
    }
  }

  /** A point pulled in from the treeline. */
  private keepIn(x: number, y: number): [number, number] {
    const cx = x - CENTER;
    const cy = y - CENTER;
    const r = Math.sqrt(cx * cx + cy * cy);
    const lim = RADIUS - 120;
    return r > lim ? [CENTER + (cx / r) * lim, CENTER + (cy / r) * lim] : [x, y];
  }

  private addZone(owner: Side, kind: Zone['kind'], x: number, y: number, r: number, dur: number, lv: number): void {
    const z: Zone = { id: this.nextZone++, owner, kind, x, y, r, left: dur, dur, lv };
    this.zones.push(z);
    this.events.push({ type: 'zone', step: this.stepCount, fighter: owner, id: z.id, kind, x, y, r });
  }

  /** Burning ground and groves: what they do to whoever stands in them. */
  private updateZones(): void {
    for (let k = this.zones.length - 1; k >= 0; k--) {
      const z = this.zones[k];
      const own = this.fighters[z.owner];
      const opp = this.fighters[1 - z.owner];
      const inside = (f: DuelFighter) => f.z < 60 && f.state !== 'dead' && (f.x - z.x) ** 2 + (f.y - z.y) ** 2 < (z.r + 20) ** 2;
      const tier = z.lv;
      if (z.kind === 'fire') {
        if (inside(opp) && opp.invuln <= 0) {
          if (this.kits[z.owner].hit === 'chill') {
            // A cold or sticky trail slows instead of burning, and bites a little.
            opp.chill = Math.max(opp.chill, 0.5);
            opp.hp = Math.max(1, opp.hp - this.edge(z.owner) * 0.05 * DT);
          } else {
            opp.burn = Math.max(opp.burn, 0.5);
            opp.burnDps = Math.max(opp.burnDps, this.edge(z.owner) * 0.1);
          }
        }
      } else if (z.kind === 'trap') {
        // Lies there until the opponent steps on it.
        if (inside(opp) && opp.invuln <= 0 && opp.state !== 'dodge') {
          this.zones.splice(k, 1);
          this.strike(z.owner, z.x, z.y, 200, 0.9 + 0.1 * tier, 'ember', 'blast');
          if (this.winner !== null) return;
          continue;
        }
      } else if (z.kind === 'field') {
        // The whole clearing turns against the opponent for a while.
        if (opp.state !== 'dead') {
          opp.chill = Math.max(opp.chill, 0.3);
          opp.hp = Math.max(1, opp.hp - this.edge(z.owner) * (0.04 + 0.015 * tier) * DT);
        }
      } else {
        if (inside(own)) own.hp = Math.min(MAX_HP, own.hp + (3 + tier) * DT);
        if (inside(opp)) {
          opp.chill = Math.max(opp.chill, 0.25);
          if (tier >= 2) opp.hp = Math.max(1, opp.hp - this.edge(z.owner) * 0.09 * DT);
        }
      }
      z.left -= DT;
      if (z.left <= 0) {
        this.zones.splice(k, 1);
        if (z.kind === 'grove' && tier >= 3) {
          this.strike(z.owner, z.x, z.y, z.r, 0.7, 'bloom', 'blast');
          if (this.winner !== null) return;
        }
      }
    }
  }

  /** A blast lands on a circle of ground, now. */
  private strike(owner: Side, x: number, y: number, r: number, power: number, kind: BlastKind, move: 'blast' | 'ground' | 'launcher', at?: number): void {
    const j = (1 - owner) as Side;
    const o = this.fighters[j];
    const dx = o.x - x;
    const dy = o.y - y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    // From an art or an ultimate it reaches whoever is over it; one carried by its owner (`at`) has to be level with them.
    const high = at !== undefined ? Math.abs(o.z - at) < AIR_LEVEL + 50 : this.casting || o.z < 150;
    const z = at !== undefined ? at : this.casting && dist <= r && o.z > 60 && o.state !== 'dead' ? o.z : 0;
    this.events.push({ type: 'aoe', step: this.stepCount, fighter: owner, x, y, r, kind, z, air: at !== undefined && at > 60 });
    if (high && dist <= r && this.open(owner, j, this.edge(owner) * AOE_DAMAGE * power)) {
      this.carried = at !== undefined && at > 20;
      this.land(owner, j, 'aoe', 0, move, this.edge(owner) * AOE_DAMAGE * power, dx / dist, dy / dist);
      this.carried = false;
    }
  }

  /** Things an ultimate has set to happen a little later. */
  private later: { at: number; run: () => void }[] = [];

  private after(delay: number, run: () => void): void {
    const art = this.casting;
    this.later.push({
      at: this.stepCount + Math.round(delay / DT),
      run: () => {
        const was = this.casting;
        this.casting = art;
        try {
          run();
        } finally {
          this.casting = was;
        }
      },
    });
  }

  private updateLater(): void {
    for (let k = 0; k < this.later.length; k++) {
      if (this.stepCount < this.later[k].at) continue;
      const [due] = this.later.splice(k--, 1);
      due.run();
      if (this.winner !== null) return;
    }
  }

  /**
   * The ultimate. Every sword has one of its own, and none is its art made bigger: each is a
   * different shape drawn across the clearing, built from blasts that show on the ground
   * before they land, waves, blades and patches of ground.
   */
  private castUlt(i: Side): void {
    const f = this.fighters[i];
    const j = (1 - i) as Side;
    const o = this.fighters[j];
    const TAU = Math.PI * 2;
    /** Where they will be in a moment, if they keep going the way they are. */
    const ahead = (t: number): [number, number] => this.lead(o, t);
    const [tx, ty] = ahead(0.3);
    const aim = Math.atan2(ty - f.y, tx - f.x);
    /** A blast at a spot: its ring shows after `delay`, and it lands `warn` later. */
    const blast = (delay: number, x: number, y: number, r: number, power: number, kind: BlastKind, move: 'blast' | 'ground' | 'launcher' = 'ground', warn = ULT_WARN) => {
      const [kx, ky] = this.keepIn(x, y);
      this.schedule(i, kx, ky, r, delay, warn, power * ULT_POWER, kind, move);
    };
    /** The same, placed when the moment comes, from where they are by then. */
    const chase = (delay: number, run: (x: number, y: number) => void) => {
      const go = () => {
        if (this.winner !== null) return;
        const [x, y] = ahead(ULT_WARN * 0.6);
        run(x, y);
      };
      if (delay <= 0) go();
      else this.after(delay, go);
    };
    /** Something thrown, now or in a moment. */
    const wave = (delay: number, at: () => [number, number, number], shape: WaveShape & { power: number }) => {
      const go = () => {
        if (this.winner !== null) return;
        const [x, y, ang] = at();
        this.pushWave(i, x, y, ang, { ...shape, power: shape.power * ULT_POWER });
      };
      if (delay <= 0) go();
      else this.after(delay, go);
    };
    const ringWarn = (x: number, y: number, r: number, dur: number) =>
      this.events.push({ type: 'warn', step: this.stepCount, fighter: i, shape: 'ring', x0: x, y0: y, x1: x, y1: y, r, dur, ult: true, track: false, ang: 0, spread: 0 });
    const blade: WaveShape = { kind: 'blade', half: 55, move: 'ground' };

    // Only the last part of an ultimate throws its target clear: thrown any sooner, they are out of reach of the rest.
    switch (this.swords[i].id) {
      case 'emberline':
        // Rising Sun: three rings of fire close on them, each drawn round where they have got to, then the middle goes up.
        [[460, 8], [300, 6], [150, 4]].forEach(([R, n], k) => {
          chase(k * 0.3, (x, y) => {
            for (let q = 0; q < n; q++) blast(0, x + Math.cos((q / n) * TAU + k) * R, y + Math.sin((q / n) * TAU + k) * R, 160, 0.5, 'ember');
          });
        });
        chase(0.95, (x, y) => blast(0, x, y, 300, 1.5, 'ember', 'blast'));
        break;
      case 'quickwater':
        // Whirlpool: waterspouts wind inward round them in a spiral and the last one throws them up.
        for (let k = 0; k < 12; k++) {
          chase(k * 0.1, (x, y) => blast(0, x + Math.cos(k * 0.9) * (400 - k * 34), y + Math.sin(k * 0.9) * (400 - k * 34), 140, 0.42, 'geyser'));
        }
        chase(1.3, (x, y) => blast(0, x, y, 230, 1.3, 'geyser', 'launcher'));
        break;
      case 'longmercy':
        // Three Moons: three great crescents cross through them from three sides.
        for (let k = 0; k < 3; k++) {
          const a = aim + Math.PI + (k * TAU) / 3;
          wave(k * 0.3, () => [o.x + Math.cos(a) * 620, o.y + Math.sin(a) * 620, a + Math.PI], { kind: 'slash', half: 240, power: 1.0, speed: 2300, left: 1400, move: 'ground' });
        }
        chase(1.0, (x, y) => blast(0, x, y, 260, 1.4, 'moon', 'blast'));
        break;
      case 'kindly-wren':
        // Second Spring: a flower opens under them, petal ring after petal ring, and its wielder is mended.
        f.hp = Math.min(MAX_HP, f.hp + 10);
        this.addZone(i, 'grove', f.x, f.y, 260, 5, 2);
        chase(0, (x, y) => blast(0, x, y, 180, 0.55, 'bloom'));
        chase(0.28, (x, y) => {
          for (let q = 0; q < 6; q++) blast(0, x + Math.cos((q / 6) * TAU) * 230, y + Math.sin((q / 6) * TAU) * 230, 150, 0.5, 'bloom');
        });
        chase(0.56, (x, y) => {
          for (let q = 0; q < 6; q++) blast(0, x + Math.cos(((q + 0.5) / 6) * TAU) * 400, y + Math.sin(((q + 0.5) / 6) * TAU) * 400, 170, 0.6, 'bloom', 'blast');
        });
        break;
      case 'bellhammer': {
        // Thunder Road: bolts march from the hammer to the opponent and past, then strike a cross where they end.
        const far = Math.max(4, Math.min(8, Math.round(Math.sqrt((tx - f.x) ** 2 + (ty - f.y) ** 2) / 170) + 1));
        for (let k = 1; k <= far; k++) blast(k * 0.08, f.x + Math.cos(aim) * 170 * k, f.y + Math.sin(aim) * 170 * k, 170, 0.55, 'thunder');
        chase(far * 0.08 + 0.1, (x, y) => {
          for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) blast(0, x + dx * 230, y + dy * 230, dx || dy ? 150 : 240, dx || dy ? 0.55 : 1.3, 'thunder', dx || dy ? 'ground' : 'launcher');
        });
        break;
      }
      case 'old-patience':
        // Iron Maiden: a ring of blades appears round them, points inward, and closes.
        ringWarn(tx, ty, 520, 0.5);
        for (let q = 0; q < 10; q++) {
          const a = (q / 10) * TAU;
          wave(0.5, () => [o.x + Math.cos(a) * 520, o.y + Math.sin(a) * 520, a + Math.PI], { ...blade, power: 0.26, speed: 1900, left: 1000 });
        }
        break;
      case 'barracuda':
        // Jaws: two crescents snap shut on them from either side, and the sea comes up through the bite.
        for (const side of [1, -1]) {
          const a = aim + (side * Math.PI) / 2;
          wave(0.3, () => [o.x + Math.cos(a) * 560, o.y + Math.sin(a) * 560, a + Math.PI], { kind: 'slash', half: 270, power: 1.0, speed: 2500, left: 1200, move: 'ground' });
        }
        chase(0.4, (x, y) => blast(0, x, y, 240, 1.5, 'geyser', 'launcher'));
        break;
      case 'lumba':
        // Clear Cut: the ground in front goes in two great arcs, the second swung at wherever they ran to.
        for (let m = 0; m < 2; m++) {
          chase(m * 0.38, (x, y) => {
            const a0 = Math.atan2(y - f.y, x - f.x);
            const R = m ? Math.max(360, Math.min(820, Math.sqrt((x - f.x) ** 2 + (y - f.y) ** 2))) : 300;
            for (let k = -2; k <= 2; k++) blast(0, f.x + Math.cos(a0 + k * 0.3) * R, f.y + Math.sin(a0 + k * 0.3) * R, 200, m ? 0.95 : 0.75, 'burst', m ? 'blast' : 'ground');
          });
        }
        break;
      case 'scotchbonnet':
        // Five Alarm: the ground catches wherever they are standing, five times, and stays lit.
        for (let k = 0; k < 5; k++) {
          chase(k * 0.26, (x, y) => {
            blast(0, x, y, 180, 0.48, 'ember', k === 4 ? 'blast' : 'ground');
            this.addZone(i, 'fire', x, y, 110, 3, 2);
          });
        }
        break;
      case 'hummingbird': {
        // Star Dance: gone, and at each point of a star round them in turn, a dart thrown from every one.
        f.safe = true;
        for (let k = 0; k < 5; k++) {
          this.after(k * 0.16, () => {
            if (f.state !== 'sig') return;
            const a = aim + (((k * 2) % 5) / 5) * TAU;
            const [nx, ny] = this.keepIn(o.x + Math.cos(a) * 400, o.y + Math.sin(a) * 400);
            this.events.push({ type: 'blink', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: nx, y1: ny });
            f.x = nx;
            f.y = ny;
            f.heading = f.facing = Math.atan2(o.y - ny, o.x - nx);
            this.pushWave(i, nx, ny, f.heading, { ...blade, half: 75, power: 0.5 * ULT_POWER, speed: 2800, left: 900 });
          });
        }
        this.after(0.85, () => {
          f.safe = false;
        });
        break;
      }
      case 'dragonfly':
        // Strafing Run: two straight runs of spray cross where they stand.
        [0.6, -0.6].forEach((turn, m) => {
          chase(m * 0.45, (x, y) => {
            const a = Math.atan2(y - f.y, x - f.x) + turn;
            for (let k = -3; k <= 3; k++) blast(Math.abs(k) * 0.05, x + Math.cos(a) * 170 * k, y + Math.sin(a) * 170 * k, 135, k === 0 ? 1.2 : 0.6, 'geyser');
          });
        });
        break;
      case 'lighthouse':
        // Sweep of the Lamp: the beam swings across the clearing in one pass, then finds them.
        for (let k = 0; k < 14; k++) {
          const a = aim - 0.9 + (k * 1.8) / 13;
          wave(k * 0.06, () => [f.x, f.y, a], { kind: 'slash', half: 65, power: 0.4, speed: 2600, left: 1700, move: 'ground' });
        }
        chase(1.0, (x, y) => blast(0, x, y, 230, 1.1, 'moon', 'blast'));
        break;
      case 'candlewick':
        // Vigil: six flames are set in a circle round them, burn, and go up together.
        for (let q = 0; q < 6; q++) {
          const [cx, cy] = this.keepIn(tx + Math.cos((q / 6) * TAU) * 270, ty + Math.sin((q / 6) * TAU) * 270);
          this.addZone(i, 'fire', cx, cy, 100, 2, 2);
          blast(0, cx, cy, 170, 0.6, 'ember', 'ground', 0.8);
        }
        chase(0.6, (x, y) => blast(0, x, y, 250, 1.3, 'ember', 'blast'));
        break;
      case 'toadstool':
        // Mushroom Cloud: one enormous ring, a long warning, and everything in it goes up.
        blast(0, tx, ty, 600, 2.4, 'bloom', 'launcher', 0.95);
        break;
      case 'snowglobe':
        // Avalanche: a wall of snow, five abreast, rolls across the clearing, and a second comes back the other way.
        for (let k = -2; k <= 2; k++) {
          wave(0.15, () => [f.x - Math.sin(aim) * 240 * k, f.y + Math.cos(aim) * 240 * k, aim], { kind: 'slash', half: 135, power: 1.0, speed: 1500, left: 2400, move: 'ground' });
          wave(0.85, () => [o.x + Math.cos(aim) * 900 - Math.sin(aim) * 240 * k, o.y + Math.sin(aim) * 900 + Math.cos(aim) * 240 * k, aim + Math.PI], { kind: 'slash', half: 135, power: 1.0, speed: 1500, left: 2000 });
        }
        break;
      case 'skillet':
        // Order Up: it rains hot fat all round them, and the last drop is the pan.
        for (let k = 0; k < 7; k++) {
          const a = this.rng.range(0, TAU);
          const R = this.rng.range(0, 260);
          chase(k * 0.12, (x, y) => blast(0, x + Math.cos(a) * R, y + Math.sin(a) * R, 150, 0.36, 'ember'));
        }
        chase(1.05, (x, y) => blast(0, x, y, 240, 1.3, 'ember', 'launcher'));
        break;
      case 'peacock':
        // Full Display: the tail opens, nine feathers wide, and then again between them.
        for (let m = 0; m < 2; m++) {
          for (let k = 0; k < 9 - m; k++) {
            wave(m * 0.3, () => [f.x, f.y, Math.atan2(o.y - f.y, o.x - f.x) + (k - 4 + m * 0.5) * 0.2], { ...blade, power: 0.4, speed: 2000, left: 1500 });
          }
        }
        break;
      case 'porcupine':
        // Pincushion: quills in every direction, and then in every direction between those.
        for (let m = 0; m < 2; m++) {
          for (let q = 0; q < 16; q++) {
            const a = ((q + m * 0.5) / 16) * TAU;
            wave(m * 0.35, () => [f.x, f.y, a], { ...blade, power: 0.6, speed: 1700, left: 1300, turn: 0.7 });
          }
        }
        break;
      case 'harpoon':
        // Three Lances: three throws down a dead straight line, each aimed afresh, the last the hardest.
        for (let k = 0; k < 3; k++) {
          wave(k * 0.3, () => {
            const [x, y] = ahead(0.2);
            return [f.x, f.y, Math.atan2(y - f.y, x - f.x)];
          }, { kind: 'slash', half: 60, power: k === 2 ? 1.1 : 0.75, speed: 3400, left: 2200, move: k === 2 ? 'wave' : 'ground' });
        }
        break;
      case 'whirligig':
        // Top Speed: blades fly off it one after another as it turns, and curl in after them.
        for (let k = 0; k < 20; k++) {
          const a = aim + k * 0.7;
          wave(k * 0.06, () => [f.x, f.y, a], { ...blade, power: 0.45, speed: 1500, left: 1500, turn: 1.8 });
        }
        break;
      case 'buzzsaw':
        // Rip Saw: two great blades thrown wide that curve back in on them, and a third straight down the middle.
        for (const side of [1, -1]) wave(0, () => [f.x, f.y, aim + side * 0.75], { kind: 'slash', half: 150, power: 0.85, speed: 1500, left: 3000, turn: 2.4, move: 'ground' });
        wave(0.5, () => [f.x, f.y, Math.atan2(o.y - f.y, o.x - f.x)], { kind: 'slash', half: 110, power: 0.7, speed: 2200, left: 1800 });
        break;
      default:
        // A sword with no ultimate of its own yet: one big blast where they stand.
        blast(0, tx, ty, 320, 1.6, 'burst', 'blast', 0.7);
        break;
    }
  }

  /** A blast that lands later: its ring shows on the ground for `warn` seconds first. */
  private schedule(owner: Side, x: number, y: number, r: number, delay: number, warn: number, power: number, kind: BlastKind, move: 'blast' | 'ground' | 'launcher', aftershock = false): void {
    const warnAt = this.stepCount + Math.round(delay / DT);
    this.pulses.push({ warnAt, at: warnAt + Math.round(warn / DT), warned: false, owner, x, y, r, power, kind, move, aftershock, art: this.casting });
  }

  maxOrbs(i: Side): number {
    return 1 + 2 * this.tiers[i];
  }

  /** Whether fighter i's art can be used from here. */
  private sigReady(i: Side, dist: number): boolean {
    return this.fighters[i].meter >= this.kits[i].cost && this.sigInRange(i, dist, false);
  }

  private ultReady(i: Side, dist: number): boolean {
    return this.fighters[i].ultMeter >= 100 && this.sigInRange(i, dist, true);
  }

  private sigInRange(i: Side, dist: number, ult: boolean): boolean {
    const f = this.fighters[i];
    if (f.cdSig > 0 || this.kits[i].art[0] === '') return false;
    if (ult) return dist < ULT_RANGE;
    switch (this.kits[i].element) {
      case 'spin': return dist < 650;
      case 'counter': return dist < 450;
      case 'install': return f.install <= 0;
      case 'rekka': return dist < 600;
      case 'reflect': return dist < 420 || this.waves.some((w) => w.owner !== i) || this.fighters[1 - i].state === 'charge';
      case 'trap': return dist > 250 && this.zones.filter((z) => z.owner === i && z.kind === 'trap').length < 3;
      case 'mark': return dist < 280 && this.fighters[1 - i].fuse <= 0;
      case 'summon': return f.summon <= 0;
      case 'tether': return dist > 200 && dist < 720;
      case 'boomerang': return dist > 220 && dist < 900;
      case 'field': return !this.zones.some((z) => z.owner === i && z.kind === 'field');
      case 'flurry': return dist < 300;
      case 'beam': return dist > 350;
      case 'dive': return dist > 240 && dist < 1100;
      case 'log': return (ult || f.big <= 0) && dist < 400; // close enough for the opening swing to reach
      case 'fire': return dist > 300;
      case 'water': return dist < 700;
      case 'moon': return dist > 250;
      case 'bloom': return dist < 600 && (ult || !this.zones.some((z) => z.owner === i && z.kind === 'grove'));
      case 'thunder': return dist > 200 && dist < 750;
      case 'stone': return (ult || f.orbs >= 3) && dist > 220;
    }
  }

  /** For the animation test page: start fighter i's art now, if it is free to act. Returns whether it started. */
  forceArt(i: Side, ult: boolean): boolean {
    const f = this.fighters[i];
    if (f.state !== 'run' || this.winner !== null) return false;
    if (this.kits[i].element === 'stone') f.orbs = this.maxOrbs(i);
    f.meter = 100;
    this.startSig(i, ult);
    return true;
  }

  /** For the animation test page: send fighter j flying away from the other, as a heavy blow would. Returns whether it did. */
  forceLaunch(j: Side, speed: number, up: number): boolean {
    const d = this.fighters[j];
    const a = this.fighters[1 - j];
    if (d.state !== 'run' || d.z > 0 || a.state !== 'run' || this.winner !== null) return false;
    const l = Math.sqrt((d.x - a.x) ** 2 + (d.y - a.y) ** 2) || 1;
    this.enter(d, 'launched', 0);
    d.z = 30;
    d.vx = ((d.x - a.x) / l) * speed;
    d.vy = ((d.y - a.y) / l) * speed;
    d.vz = up;
    d.skips = 0;
    d.bigLaunch = true;
    d.rt.chased = d.rt.aired = 1; // nobody goes up after them: this is for watching the art
    d.rt.met = 2;
    return true;
  }

  private startSig(i: Side, ult = false, snap = false): void {
    const j = (1 - i) as Side;
    const f = this.fighters[i];
    const d = this.fighters[j];
    const kit = this.kits[i];
    const form = this.tiers[i];
    // The ultimate is the art two forms beyond where the sword has woken to.
    const tier = form;
    const seen = ult ? f.rt.ultN > 0 : f.rt.artN > 0;
    // Aimed at someone in the air there is no time for the full flourish: it is let go at once.
    const air = snap || this.aloft(d);
    const fl = air ? SNAP_FLOURISH : ult ? (seen ? FLOURISH_ULT_AGAIN : FLOURISH_ULT) : seen ? FLOURISH_AGAIN : FLOURISH;
    if (ult) f.rt.ultN = (f.rt.ultN || 0) + 1;
    else f.rt.artN = (f.rt.artN || 0) + 1;
    const wind = fl + (ult ? ULT_CAST : SIG_WINDUP[kit.element]) * (air ? SNAP_WIND : 1);
    f.rt.pitch = 0;
    this.enter(f, 'sig', wind);
    f.rt.fl = fl;
    f.sigLv = tier;
    f.sigUlt = ult;
    f.combo = 1;
    f.sigN = 0;
    f.safe = false;
    f.after = 0;
    f.cdSig = SIG_LOCKOUT;
    if (ult) {
      f.ultMeter = 0;
      f.surge = ULT_SURGE_T;
    } else f.meter -= kit.cost;
    f.heading = f.facing = Math.atan2(d.y - f.y, d.x - f.x);
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: ult ? 'ult' : 'sig' });
    this.events.push({ type: 'sig', step: this.stepCount, fighter: i, name: ult ? kit.ult[0] : kit.art[form - 1], tier: form, element: kit.element, ult, air });
    const ring = (x: number, y: number, r: number, dur: number) =>
      this.events.push({ type: 'warn', step: this.stepCount, fighter: i, shape: 'ring', x0: x, y0: y, x1: x, y1: y, r, dur, ult: false, track: false, ang: 0, spread: 0 });
    const mayDodge = (p: number, at: number) => {
      if (d.state === 'run' && d.dazed <= 0 && this.rng.next() < p) {
        d.react = 'dodge';
        d.reactAt = at;
      }
    };
    if (ult) {
      // Its shape is shown on the ground as it is cast; here there is only the chance to see it coming.
      mayDodge(0.3, wind);
      return;
    }
    switch (kit.element) {
      case 'fire':
        f.x1 = f.x + Math.cos(f.heading) * WAVE_RANGE;
        f.y1 = f.y + Math.sin(f.heading) * WAVE_RANGE;
        this.events.push({
          type: 'warn', step: this.stepCount, fighter: i, shape: 'lane',
          x0: f.x, y0: f.y, x1: f.x1, y1: f.y1, r: WAVE_HALF, dur: wind, ult: false, track: true, ang: 0, spread: 0,
        });
        mayDodge(0.4, wind - 0.12);
        break;
      case 'water':
        ring(d.x, d.y, 170, wind);
        mayDodge(0.4, wind - 0.05);
        break;
      case 'moon':
        mayDodge(0.35, wind + 0.5);
        break;
      case 'bloom':
        ring(f.x, f.y, 230 + 50 * tier, wind);
        break;
      case 'thunder':
        mayDodge(0.4, wind + LEAP_TIME - 0.22);
        break;
      case 'stone':
        mayDodge(0.3, wind + 0.25);
        break;
      case 'spin':
        ring(f.x, f.y, 180 + 15 * Math.min(4, tier), wind);
        mayDodge(0.3, wind + 0.1);
        break;
      case 'counter':
      case 'reflect':
        ring(f.x, f.y, 150, wind + 0.9);
        break;
      case 'rekka':
        mayDodge(0.3, wind);
        break;
      case 'mark':
        mayDodge(0.3, wind - 0.05);
        break;
      case 'tether':
      case 'boomerang':
      case 'beam': {
        const len = kit.element === 'beam' ? 1900 : kit.element === 'tether' ? 760 : 700;
        const half = kit.element === 'beam' ? 100 + 20 * Math.min(4, tier) : kit.element === 'tether' ? 50 : 70;
        f.x1 = f.x + Math.cos(f.heading) * len;
        f.y1 = f.y + Math.sin(f.heading) * len;
        this.events.push({
          type: 'warn', step: this.stepCount, fighter: i, shape: 'lane',
          x0: f.x, y0: f.y, x1: f.x1, y1: f.y1, r: half, dur: wind, ult: kit.element === 'beam', track: kit.element === 'beam', ang: 0, spread: 0,
        });
        mayDodge(kit.element === 'beam' ? 0.5 : 0.35, wind - 0.12);
        break;
      }
      case 'flurry':
        this.events.push({
          type: 'warn', step: this.stepCount, fighter: i, shape: 'cone',
          x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: 270, dur: wind, ult: false, track: true, ang: f.heading, spread: 0.6,
        });
        mayDodge(0.4, wind - 0.1);
        break;
      case 'install':
      case 'trap':
      case 'summon':
      case 'field':
        break;
      case 'dive':
        break;
      case 'log': {
        // The opening swing is shown on the ground at the size the log will be.
        const lead = d.state === 'run' ? d.speed * wind * 0.35 : 0;
        f.heading = f.facing = Math.atan2(d.y + Math.sin(d.heading) * lead - f.y, d.x + Math.cos(d.heading) * lead - f.x);
        this.events.push({
          type: 'warn', step: this.stepCount, fighter: i, shape: 'cone',
          x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: HEAVY_R * 1.45 * (1 + 0.18 * this.has(i, 'weighted')), dur: wind, ult: false, track: true,
          ang: f.heading, spread: HEAVY_SPREAD,
        });
        mayDodge(0.4, wind - 0.2);
        break;
      }
    }
  }

  /** Run the signature art. Returns true if the fight ended inside it. */
  private updateSig(i: Side, j: Side, dist: number, ux: number, uy: number): boolean {
    this.casting = true;
    try {
      return this.runSig(i, j, dist, ux, uy);
    } finally {
      this.casting = false;
    }
  }

  /** Whether fighter o is off the ground somewhere an art can follow. */
  private aloft(o: DuelFighter): boolean {
    return o.z > 20 && (o.state === 'air' || o.state === 'launched') && !o.rt.loft;
  }

  /**
   * Roughly where a fighter in flight will come to rest: the flight played forward, off the
   * treeline and across the skips it has left. Which way the trees turn them cannot be known.
   */
  private landing(o: DuelFighter): [number, number] {
    let x = o.x;
    let y = o.y;
    let z = o.z;
    let vx = o.vx;
    let vy = o.vy;
    let vz = o.vz;
    let skips = o.state === 'launched' ? o.skips : 0;
    let bounce = o.bounce;
    let spiked = o.state === 'spiked';
    let kicks = o.rt.kickN || 0;
    const h = DT * 4;
    const lim = RADIUS - BODY_R;
    for (let n = 0; n < 240; n++) {
      if (!spiked) vz -= GRAVITY * h;
      z += vz * h;
      x += vx * h;
      y += vy * h;
      const cx = x - CENTER;
      const cy = y - CENTER;
      const r = Math.sqrt(cx * cx + cy * cy);
      if (r > lim) {
        const nx = cx / r;
        const ny = cy / r;
        x = CENTER + nx * lim;
        y = CENTER + ny * lim;
        const into = vx * nx + vy * ny;
        if (into > WALL_MIN) {
          const keep = WALL_KEEP[0] + (WALL_KEEP[1] - WALL_KEEP[0]) * clamp((into - WALL_MIN) / 2000, 0, 1);
          const ax = vx - into * nx;
          const ay = vy - into * ny;
          vx = ax * WALL_SLIDE - nx * into * keep;
          vy = ay * WALL_SLIDE - ny * into * keep;
          if (o.rt.kickSeed) {
            // The same turn the treeline will give them when they get there.
            const kick = wallKick(o.rt.kickSeed, ++kicks);
            const bx = vx * Math.cos(kick) - vy * Math.sin(kick);
            const by = vx * Math.sin(kick) + vy * Math.cos(kick);
            const out = bx * nx + by * ny;
            vx = bx - Math.max(0, out) * nx;
            vy = by - Math.max(0, out) * ny;
          }
          vz = Math.max(vz, 240 + into * 0.14);
        } else if (into > 0) {
          vx -= into * nx;
          vy -= into * ny;
        }
      }
      if (z > 0) continue;
      const speed = Math.sqrt(vx * vx + vy * vy);
      if (spiked && speed > 300) {
        // Driven in at an angle: one skip.
        spiked = false;
        z = 0;
        vx *= 0.42;
        vy *= 0.42;
        vz = 500;
        continue;
      }
      if (skips > 0 && speed > 350) {
        skips--;
        z = 0;
        vz = bounce;
        const keep = bounce > 600 ? 0.74 : 0.6;
        bounce *= BOUNCE_KEEP;
        vx *= keep;
        vy *= keep;
        continue;
      }
      break;
    }
    return [x, y];
  }

  /** Seconds until an airborne fighter touches the ground, left alone. */
  private airTime(o: DuelFighter): number {
    return (o.vz + Math.sqrt(Math.max(0, o.vz * o.vz + 2 * GRAVITY * Math.max(0, o.z)))) / GRAVITY;
  }

  /** Where fighter o will be in t seconds: along their run, or along their flight. */
  private lead(o: DuelFighter, t: number): [number, number] {
    if (o.z > 0 && (o.state === 'air' || o.state === 'launched')) return this.keepIn(o.x + o.vx * t, o.y + o.vy * t);
    const run = o.state === 'run' ? o.speed * t : 0;
    return [o.x + Math.cos(o.heading) * run, o.y + Math.sin(o.heading) * run];
  }

  /**
   * The opponent is in the air and fighter i has its art or its ultimate ready: let it go
   * now, aimed up, if it would get there before they come down. Returns whether it did.
   */
  private airCast(i: Side, dist: number, ult: boolean): boolean {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    const kit = this.kits[i];
    if (!this.aloft(o) || f.z > 0 || f.dazed > 0) return false;
    const reach = ult ? ULT_WARN : AIR_ARTS[kit.element];
    if (reach === undefined) return false;
    if (!(ult ? this.ultReady(i, dist) : this.sigReady(i, dist))) return false;
    const wind = SNAP_FLOURISH + (ult ? ULT_CAST : SIG_WINDUP[kit.element]) * SNAP_WIND;
    const left = o.state === 'air' ? this.airTime(o) * 1.3 : this.airTime(o) + (o.skips > 0 ? 0.5 : 0);
    if (left < wind + reach + 0.08) return false;
    this.startSig(i, ult, true);
    return true;
  }

  private runSig(i: Side, j: Side, dist: number, ux: number, uy: number): boolean {
    const f = this.fighters[i];
    const o = this.fighters[j];
    const kit = this.kits[i];
    const tier = f.sigLv;
    const wound = f.t >= f.dur;
    const done = () => {
      f.safe = false;
      if (f.z > 0) {
        // It ended in the air: drop out of it.
        this.enter(f, 'fall', 0);
        f.vz = 0;
        f.rt.carryX = f.rt.carryY = 0;
        f.speed = 0;
        return;
      }
      this.enter(f, 'run', 0);
      f.speed = 0;
      this.settle(f);
    };
    /** The height to meet them at: theirs while they are in the air, the ground otherwise. */
    const level = () => (this.aloft(o) ? o.z : 0);
    /** Rise or sink toward them, for an art that is carried into its target. */
    const climb = (rate: number) => {
      f.z += clamp(level() - f.z, -rate * DT, rate * DT);
      f.vz = 0;
    };
    f.turn = 0;
    f.speed *= Math.exp(-9 * DT);
    f.x += Math.cos(f.heading) * f.speed * DT;
    f.y += Math.sin(f.heading) * f.speed * DT;

    if (f.sigUlt) {
      // The ultimate: face them through the flourish, let it go, stand a moment, done.
      if (!f.resolved) {
        f.heading = f.facing = Math.atan2(uy, ux);
        if (wound) {
          f.resolved = true;
          this.castUlt(i);
        }
      } else if (f.t >= f.dur + ULT_RECOVER) done();
      return this.winner !== null;
    }

    switch (kit.element) {
      case 'fire': {
        if (!f.resolved) {
          // Follow the target until the last moment, like the charged slash.
          if (f.t < f.dur - 0.25) f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -5 * DT, 5 * DT);
          f.facing = f.heading;
          f.x1 = f.x + Math.cos(f.heading) * WAVE_RANGE;
          f.y1 = f.y + Math.sin(f.heading) * WAVE_RANGE;
          if (wound) {
            f.resolved = true;
            const fire: WaveShape = { kind: 'fire', boom: tier >= 3 };
            this.castWave(i, f.x, f.y, f.heading, 1, fire);
            if (tier >= 2) for (const a of tier >= 4 ? [0.32, -0.32, 0.64, -0.64] : [0.32, -0.32]) this.pushWave(i, f.x, f.y, f.heading + a, { ...fire, power: 0.6 });
          }
        }
        if (f.t >= f.dur + 0.3) done();
        break;
      }

      case 'water': {
        // Vanish, and cut from one side after another.
        const n = 1 + 2 * tier;
        if (!wound) break;
        f.safe = true;
        if (f.sigN < n && f.t >= f.dur + f.sigN * BLINK_GAP) {
          const k = f.sigN++;
          const ang = f.heading + Math.PI + k * 2.5;
          let tx = o.x + Math.cos(ang) * 150;
          let ty = o.y + Math.sin(ang) * 150;
          const er = Math.sqrt((tx - CENTER) ** 2 + (ty - CENTER) ** 2);
          const lim = RADIUS - BODY_R;
          if (er > lim) {
            tx = CENTER + ((tx - CENTER) / er) * lim;
            ty = CENTER + ((ty - CENTER) / er) * lim;
          }
          // Wherever they are: beside them on the grass, or beside them in the air.
          const tz = level();
          this.events.push({ type: 'blink', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: tx, y1: ty, z0: f.z, z1: tz });
          f.x = tx;
          f.y = ty;
          f.z = tz;
          f.vz = 0;
          const hx = o.x - f.x;
          const hy = o.y - f.y;
          const hd = Math.sqrt(hx * hx + hy * hy) || 1;
          f.facing = Math.atan2(hy, hx);
          if (Math.abs(o.z - f.z) < 220 && this.open(i, j, this.edge(i) * 0.1)) {
            const last = k === n - 1;
            const move: Move = last && tier >= 3 ? 'finisher' : 'ground';
            if (!this.land(i, j, 'pass', k + 1, move, this.edge(i) * (last ? 0.22 : 0.09), hx / hd, hy / hd)) return true;
          }
        } else if (f.sigN >= n && f.t >= f.dur + n * BLINK_GAP + 0.12) {
          f.heading = f.facing;
          done();
        }
        break;
      }

      case 'moon': {
        if (!f.resolved && wound) {
          f.resolved = true;
          const n = 2 * tier - 1;
          // Called down on someone in the air it falls sooner: there is less time to get it there.
          const up = this.aloft(o);
          const warn = up ? 0.3 : 0.55;
          for (let k = 0; k < n; k++) {
            // The first pillar falls where the opponent is heading; the rest scatter around it.
            const [lx, ly] = this.lead(o, (up ? warn : 0.45) + 0.2 * k * (up ? 1 : 0));
            let px = lx + (k === 0 ? 0 : this.rng.range(-260, 260) * (up ? 0.5 : 1));
            let py = ly + (k === 0 ? 0 : this.rng.range(-260, 260) * (up ? 0.5 : 1));
            const er = Math.sqrt((px - CENTER) ** 2 + (py - CENTER) ** 2);
            if (er > RADIUS - 120) {
              px = CENTER + ((px - CENTER) / er) * (RADIUS - 120);
              py = CENTER + ((py - CENTER) / er) * (RADIUS - 120);
            }
            const last = k === n - 1;
            this.schedule(i, px, py, 195, 0.2 * k, warn, last ? 1.5 : 0.85, 'moon', last ? 'blast' : 'ground');
          }
        }
        if (f.t >= f.dur + 0.7) done();
        break;
      }

      case 'bloom': {
        if (!f.resolved && wound) {
          f.resolved = true;
          this.addZone(i, 'grove', f.x, f.y, 230 + 50 * tier, 7, tier);
        }
        if (f.t >= f.dur + 0.3) done();
        break;
      }

      case 'thunder': {
        if (!wound) break;
        const r = 210 + 30 * tier;
        if (!f.travelling) {
          // Leave the ground. The landing spot is fixed now, and shown.
          f.travelling = true;
          f.safe = true;
          f.speed = 0;
          f.x0 = f.x;
          f.y0 = f.y;
          [f.x1, f.y1] = this.lead(o, this.aloft(o) ? LEAP_TIME : 0.3);
          const er = Math.sqrt((f.x1 - CENTER) ** 2 + (f.y1 - CENTER) ** 2);
          const lim = RADIUS - BODY_R;
          if (er > lim) {
            f.x1 = CENTER + ((f.x1 - CENTER) / er) * lim;
            f.y1 = CENTER + ((f.y1 - CENTER) / er) * lim;
          }
          f.heading = f.facing = Math.atan2(f.y1 - f.y0, f.x1 - f.x0);
          this.events.push({
            type: 'warn', step: this.stepCount, fighter: i, shape: 'ring',
            x0: f.x1, y0: f.y1, x1: f.x1, y1: f.y1, r, dur: LEAP_TIME, ult: false, track: false, ang: 0, spread: 0,
          });
        }
        const p = clamp((f.t - f.dur) / LEAP_TIME, 0, 1);
        if (!f.resolved) {
          f.x = f.x0 + (f.x1 - f.x0) * p;
          f.y = f.y0 + (f.y1 - f.y0) * p;
          f.z = Math.sin(p * Math.PI) * 520;
          if (p >= 1) {
            f.resolved = true;
            f.z = 0;
            f.safe = false;
            for (let k = 1; k < tier; k++) this.schedule(i, f.x, f.y, r * (1 + 0.4 * k), 0, 0.35 * k, 0.5, 'thunder', 'blast');
            this.strike(i, f.x, f.y, r, 1.1, 'thunder', 'blast');
            if (this.winner !== null) return true;
          }
        } else if (f.t >= f.dur + LEAP_TIME + 0.4) done();
        break;
      }

      case 'dive': {
        // Under the ground and after them; then up from below.
        if (!wound) break;
        if (!f.resolved) {
          f.safe = true;
          f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -9 * DT, 9 * DT);
          f.facing = f.heading;
          f.speed = DIVE_SPEED * (tier >= 2 ? 1.25 : 1);
          if (dist < 200 && f.sigN === 0) {
            // The ripple is nearly on them: one chance to get clear.
            f.sigN = 1;
            if (o.state === 'run' && o.dazed <= 0 && this.rng.next() < 0.6) this.startDodge(j, -ux, -uy, false);
          }
          if (dist < 70 || f.t >= f.dur + DIVE_MAX) {
            f.resolved = true;
            f.safe = false;
            f.speed = 0;
            f.after = f.t;
            const r = 140 + 25 * tier;
            const before = f.hitsLanded;
            this.strike(i, f.x, f.y, r, 0.3, 'geyser', 'launcher');
            if (this.winner !== null) return true;
            if (tier >= 3) for (const a of tier >= 4 ? [0.6, -0.6, 1.8, -1.8, 3.14] : [2.1, -2.1]) this.schedule(i, f.x + Math.cos(f.heading + a) * 260, f.y + Math.sin(f.heading + a) * 260, r, 0, 0.3, 0.5, 'geyser', 'launcher');
            if (f.hitsLanded > before && o.state === 'air') {
              // They are up: follow with the air chain.
              f.aerial = true;
              f.short = false;
              f.route = ['launcher', 'air', 'air', 'air', 'spike'];
              f.routeScale = 1;
              this.startSlash(i, 5, false); // one cut in the air, then the spike
              return false;
            }
          }
        } else if (f.t >= f.after + 0.35) done();
        break;
      }

      case 'spin': {
        // Spinning, and walking the spin into them: a strike every quarter second, then a
        // last one that throws them clear.
        if (!wound) break;
        const since = f.t - f.dur;
        const total = 0.9 + 0.3 * tier;
        const r = 165 + 15 * Math.min(4, tier);
        if (!f.resolved) {
          f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -5 * DT, 5 * DT);
          f.facing = f.heading;
          f.speed = (430 + 40 * Math.min(4, tier)) * (this.aloft(o) ? 1.5 : 1);
          climb(1100); // a spin goes up after them like a top off a string
          if (since >= total) {
            f.resolved = true;
            f.after = f.t;
            f.speed = 0;
            this.strike(i, f.x, f.y, r * 1.25, 0.9, 'burst', 'blast', f.z);
            if (this.winner !== null) return true;
          } else if (since >= f.sigN * 0.26) {
            f.sigN++;
            this.strike(i, f.x, f.y, r, 0.4, 'burst', 'ground', f.z);
            if (this.winner !== null) return true;
          }
          if (f.state !== 'sig') return false; // parried out of the spin
        } else if (f.t >= f.after + 0.35) done();
        break;
      }

      case 'counter':
      case 'reflect': {
        // Hold the guard. Whatever strikes it is answered; a reflecting guard also sends waves home.
        if (!wound) break;
        if (!f.resolved) {
          f.resolved = true;
          f.guard = kit.element === 'counter' ? 1 : 2;
          f.after = f.t;
        }
        if (f.guard === 2) {
          for (const w of this.waves) {
            if (w.owner !== j || (w.x - f.x) ** 2 + (w.y - f.y) ** 2 > 240 * 240) continue;
            w.owner = i;
            w.dx = -w.dx;
            w.dy = -w.dy;
            w.power *= 1.2;
            w.left = WAVE_RANGE;
            w.back = false;
            this.events.push({ type: 'clash', step: this.stepCount, x: w.x, y: w.y });
          }
        }
        if (f.t >= f.after + (kit.element === 'counter' ? 0.9 : 1.2) + 0.15 * tier) done();
        break;
      }

      case 'install': {
        if (!f.resolved && wound) {
          f.resolved = true;
          f.install = 5 + 1.5 * tier;
        }
        if (f.t >= f.dur + 0.2) done();
        break;
      }

      case 'rekka': {
        // A rush in parts: each one a dash and a strike, and it only goes on if the last one landed.
        if (!wound) break;
        const parts = 2 + tier;
        if (f.sigN < parts && f.t >= f.dur + f.sigN * 0.22) {
          const k = f.sigN++;
          const go = Math.min(300, Math.max(0, dist - 90));
          const x0 = f.x;
          const y0 = f.y;
          f.heading = f.facing = Math.atan2(uy, ux);
          f.x += ux * go;
          f.y += uy * go;
          const z0 = f.z;
          f.z = level(); // each dash goes to where they are, off the ground or on it
          f.vz = 0;
          this.events.push({ type: 'blink', step: this.stepCount, fighter: i, x0, y0, x1: f.x, y1: f.y, z0, z1: f.z });
          const before = f.hitsLanded;
          const last = k === parts - 1;
          f.after = f.t;
          this.strike(i, f.x + ux * 60, f.y + uy * 60, 150, last ? 0.9 : 0.4, 'burst', last ? 'blast' : 'ground', f.z);
          if (this.winner !== null) return true;
          if (f.state !== 'sig') return false;
          if (f.hitsLanded === before) f.sigN = parts; // it missed: the string stops there
        } else if (f.sigN >= parts && f.t >= f.after + 0.3) done();
        break;
      }

      case 'trap': {
        if (!f.resolved && wound) {
          f.resolved = true;
          const n = 1 + tier;
          for (let k = 0; k < n; k++) {
            const a = Math.atan2(uy, ux) + (k - (n - 1) / 2) * 0.7;
            const r = Math.min(dist * 0.6, 260) + this.rng.range(0, 120);
            const [tx, ty] = this.keepIn(f.x + Math.cos(a) * r, f.y + Math.sin(a) * r);
            this.addZone(i, 'trap', tx, ty, 110, 9, tier);
          }
        }
        if (f.t >= f.dur + 0.25) done();
        break;
      }

      case 'mark': {
        // A jab that leaves a charge on them. It goes off a little later, wherever they have got to.
        if (!f.resolved && wound) {
          f.resolved = true;
          if (dist < 300 && o.z < 280 && this.open(i, j, this.edge(i) * 0.5)) {
            if (!this.land(i, j, 'light', 1, 'ground', this.edge(i) * 0.15, ux, uy)) return true;
            if (f.state !== 'sig') return false;
            o.fuse = 2;
            o.fusePow = 0.9 + 0.2 * tier;
            o.fuseN = tier >= 2 ? 2 : 1;
          }
        }
        if (f.t >= f.dur + 0.3) done();
        break;
      }

      case 'summon': {
        if (!f.resolved && wound) {
          f.resolved = true;
          f.summon = 4.5 + 1.5 * tier;
          f.summonT = 0.3;
        }
        if (f.t >= f.dur + 0.25) done();
        break;
      }

      case 'tether': {
        // Throw the line down the lane shown. If it catches, haul them in and bring the sword down.
        if (!wound) break;
        if (!f.resolved) {
          f.resolved = true;
          f.after = f.t;
          const off = Math.abs(wrap(Math.atan2(uy, ux) - f.heading));
          // The line goes to them wherever they are, and out of the air they are hauled down as well as in.
          const hit = dist < 760 && off < 0.3 && this.open(i, j, this.edge(i) * 0.6);
          this.events.push({ type: 'tether', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: hit ? o.x : f.x1, y1: hit ? o.y : f.y1, hit, z1: hit ? o.z : 0 });
          if (hit) {
            const z = o.z;
            this.enter(o, 'reel', 0.7);
            o.z = z;
            o.vx = o.vy = o.vz = 0;
            o.skips = 0;
            o.rt.loose = o.rt.tech = 0;
            f.sigN = 1;
          }
        }
        if (f.sigN === 1) {
          const gap = Math.max(0, dist - 130);
          const pull = Math.min(2600 * DT, gap);
          o.x -= ux * pull;
          o.y -= uy * pull;
          o.z = Math.max(0, o.z - 2400 * DT);
          o.vz = 0;
          if (gap <= 1 || f.t >= f.after + 0.45) {
            f.sigN = 2;
            if (o.state === 'reel') {
              this.startHeavy(i, true);
              return false;
            }
          }
        } else if (f.t >= f.after + 0.35) done();
        break;
      }

      case 'boomerang': {
        if (!f.resolved && wound) {
          f.resolved = true;
          const n = Math.min(3, tier);
          for (let k = 0; k < n; k++) {
            this.pushWave(i, f.x, f.y, f.heading + (k - (n - 1) / 2) * 0.35, { kind: 'blade', power: 0.55, half: 70, speed: 1500, move: 'ground', left: 650 + 60 * tier, back: true });
          }
        }
        if (f.t >= f.dur + 0.3) done();
        break;
      }

      case 'field': {
        if (!f.resolved && wound) {
          f.resolved = true;
          this.addZone(i, 'field', CENTER, CENTER, RADIUS - 40, 5 + tier, tier);
        }
        if (f.t >= f.dur + 0.3) done();
        break;
      }

      case 'flurry': {
        // Charged, then let go: a storm of short stabs into the cone ahead, walking forward behind it.
        if (!wound) break;
        const n = 6 + 3 * tier;
        f.speed = this.aloft(o) ? Math.min(900, Math.max(170, (dist - 150) * 6)) : 170;
        f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -(this.aloft(o) ? 8 : 3) * DT, (this.aloft(o) ? 8 : 3) * DT);
        f.facing = f.heading;
        if (f.sigN < n) climb(1400); // the stabs follow them up
        if (f.sigN < n && f.t >= f.dur + f.sigN * 0.07) {
          const k = f.sigN++;
          f.after = f.t;
          const off = Math.abs(wrap(Math.atan2(uy, ux) - f.heading));
          if (dist < 270 && off < 0.6 && Math.abs(o.z - f.z) < 150 && this.open(i, j, this.edge(i) * 0.1)) {
            const last = k === n - 1;
            if (!this.land(i, j, 'light', k + 1, last ? 'finisher' : 'ground', this.edge(i) * (last ? 0.4 : 0.085), Math.cos(f.heading), Math.sin(f.heading))) return true;
            if (f.state !== 'sig') return false;
          }
        } else if (f.sigN >= n && f.t >= f.after + 0.3) done();
        break;
      }

      case 'beam': {
        // A long wind-up in plain view, the lane following the target until the last moment;
        // then a beam down it that throws clear whoever is still standing there.
        const half = 100 + 20 * Math.min(4, tier);
        const len = 1900;
        if (!wound) {
          if (f.t < f.dur - 0.4) f.heading += clamp(wrap(Math.atan2(uy, ux) - f.heading), -2.2 * DT, 2.2 * DT);
          f.facing = f.heading;
          // Tilted up at someone in the air, and that follows them closer to the end than the lane does.
          if (f.t < f.dur - 0.12) f.rt.pitch += clamp(Math.atan2(level(), Math.max(200, dist)) - f.rt.pitch, -4 * DT, 4 * DT);
          f.x1 = f.x + Math.cos(f.heading) * len;
          f.y1 = f.y + Math.sin(f.heading) * len;
          break;
        }
        const cos = Math.cos(f.heading);
        const sin = Math.sin(f.heading);
        if (!f.resolved) {
          f.resolved = true;
          f.after = f.t;
          f.sigN = 0;
          this.events.push({ type: 'beam', step: this.stepCount, fighter: i, x: f.x, y: f.y, ang: f.heading, len, half, dur: 0.55, pitch: f.rt.pitch });
        }
        if (f.t < f.after + 0.55) {
          const rx = o.x - f.x;
          const ry = o.y - f.y;
          const along = rx * cos + ry * sin;
          const across = Math.abs(rx * sin - ry * cos);
          if (f.sigN === 0 && along > 0 && along < len && across < half + BODY_R && Math.abs(o.z - along * Math.tan(f.rt.pitch)) < half + 90 && this.open(i, j, this.edge(i) * 1.5)) {
            f.sigN = 1;
            if (!this.land(i, j, 'wave', 0, 'wave', this.edge(i) * WAVE_DAMAGE * (1.5 + 0.2 * tier), cos, sin)) return true;
            if (f.state !== 'sig') return false;
          }
        } else if (f.t >= f.after + 0.9) done();
        break;
      }

      case 'log': {
        if (!f.resolved && wound) {
          // The sword swells into the log and comes straight down in one great swing.
          f.resolved = true;
          f.big = 3.5 + 1.5 * tier;
          f.bigLv = tier;
          const reach = this.heavyR(i);
          this.events.push({ type: 'heavy', step: this.stepCount, fighter: i, x: f.x, y: f.y, ang: f.heading, r: reach, spread: HEAVY_SPREAD, tier: 1, sweep: 1 });
          const off = Math.abs(wrap(Math.atan2(uy, ux) - f.heading));
          if (o.z < 600 && dist <= reach && off <= HEAVY_SPREAD && this.open(i, j, this.edge(i) * HEAVY_DAMAGE)) {
            this.land(i, j, 'heavy', 0, 'heavy', this.edge(i) * HEAVY_DAMAGE * 0.8, ux, uy);
            if (this.winner !== null) return true;
          }
          if (f.state !== 'sig') return false; // parried: the swing is over
          if (tier >= 3) this.castWave(i, f.x, f.y, f.heading, 0.6, { half: 160 });
        }
        if (f.t >= f.dur + HEAVY_RECOVER) done();
        break;
      }

      case 'stone': {
        if (!wound) break;
        if (f.orbs > 0 && f.t >= f.dur + f.sigN * 0.1) {
          // Loose one blade: out to the side, then it turns and hunts.
          const k = f.sigN++;
          const ang = Math.atan2(uy, ux) + (k % 2 ? 1 : -1) * (0.9 + 0.2 * k);
          f.orbs--;
          f.after = f.t;
          this.pushWave(i, f.x + Math.cos(ang) * 80, f.y + Math.sin(ang) * 80, ang, {
            kind: 'blade', power: 0.75, half: 48, speed: 1500, turn: 3.4, move: 'ground', left: 1700,
          });
        } else if (f.orbs === 0 && f.t >= f.after + 0.25) done();
        break;
      }
    }
    void dist;
    return false;
  }

  /** Blasts on their way: show each ring when it is due, land each when its time comes. */
  private updatePulses(): void {
    for (let k = 0; k < this.pulses.length; k++) {
      const p = this.pulses[k];
      if (!p.warned && this.stepCount >= p.warnAt) {
        p.warned = true;
        this.events.push({
          type: 'warn', step: this.stepCount, fighter: p.owner, shape: 'ring',
          x0: p.x, y0: p.y, x1: p.x, y1: p.y, r: p.r, dur: (p.at - p.warnAt) * DT, ult: false, track: false, ang: 0, spread: 0,
        });
      }
      if (this.stepCount < p.at) continue;
      this.pulses.splice(k--, 1);
      if (p.aftershock) this.events.push({ type: 'mod', step: this.stepCount, fighter: p.owner, mod: 'aftershock', x: p.x, y: p.y });
      this.casting = p.art;
      this.strike(p.owner, p.x, p.y, p.r, p.power, p.kind, p.move);
      this.casting = false;
      if (this.winner !== null) return;
    }
  }

  private startDodge(i: Side, ux: number, uy: number, wake = false, away = false): void {
    const f = this.fighters[i];
    let side = this.rng.sign();
    // Prefer the side with room.
    const reach = DODGE_SPEED * DODGE_TIME;
    const tx = f.x - uy * side * reach - CENTER;
    const ty = f.y + ux * side * reach - CENTER;
    if (tx * tx + ty * ty > (RADIUS - BODY_R) ** 2) side = side === 1 ? -1 : 1;
    this.enter(f, 'dodge', DODGE_TIME);
    f.react = null;
    f.slipped = false;
    if (this.has(i, 'powderkeg')) this.addZone(i, 'trap', f.x, f.y, 110, 6, 1); // a bomb where they stood
    f.dodgeSide = side;
    f.vx = -uy * side * DODGE_SPEED;
    f.vy = ux * side * DODGE_SPEED;
    // Out of a ring the way out is straight back, if there is room behind.
    const bx = f.x - ux * reach - CENTER;
    const by = f.y - uy * reach - CENTER;
    if (away && bx * bx + by * by < (RADIUS - BODY_R) ** 2) {
      f.vx = -ux * DODGE_SPEED;
      f.vy = -uy * DODGE_SPEED;
    }
    f.facing = Math.atan2(f.vy, f.vx); // roll the way you are going
    this.events.push({ type: 'dodge', step: this.stepCount, fighter: i, wake });
  }

  /** The defender sees a charge commit and may answer it. One roll per attack. */
  private offerReaction(j: Side, kind: AttackKind, windup: number): void {
    const d = this.fighters[j];
    if (d.state !== 'run' || d.dazed > 0) return;
    const r = this.rng.next();
    if (kind === 'ult') {
      if (r < P_DODGE_ULT) {
        d.react = 'dodge';
        d.reactAt = windup * 0.6;
      }
      return;
    }
    // A light cut gives almost nothing to read, so it is answered far less often.
    const read = kind === 'light' ? 0.4 : 1;
    const pDodge = (P_DODGE + (this.speed(j) - 1) * 0.2) * read;
    if (r < P_COUNTER * read) this.answer(j);
    else if (r < P_COUNTER * read + pDodge) {
      d.react = 'dodge';
      // Some roll early and are clear by the time it lands; some leave it late and get
      // through on the roll's first instant alone.
      d.reactAt = windup * this.rng.range(0.5, 0.98);
    }
  }

  // --- what each blade likes to do -----------------------------------------

  /**
   * A blade's temperament, read straight off its stats. Nothing here says "be different
   * from your opponent": fights open asymmetrically because the blades are different.
   * Quick, light blades jab and stand close; heavy ones wind up big swings and wait;
   * long ones keep their distance and lunge or shoot.
   */
  style(i: Side): { light: number; heavy: number; lunge: number; shot: number; burst: number; orbit: number; tempo: number } {
    const s = this.swords[i];
    const quick = s.spin / 5.5;
    const heft = s.weight;
    const long = s.reach / 155;
    // A sword leans on what its modifiers are good for: one full of wave modifiers shoots more.
    const waves = this.has(i, 'twin') + this.has(i, 'homing') + this.has(i, 'ricochet') + this.has(i, 'wide') + this.has(i, 'quickdraw');
    return {
      light: quick ** 3 / heft,
      heavy: 0.75 * heft ** 2.2 * (1 + 0.5 * this.has(i, 'spellblade')),
      lunge: 0.9 * long ** 3 * (1 + 0.3 * this.has(i, 'crosscut')),
      shot: 0.4 * long ** 2 * (1 + 0.4 * waves),
      burst: 0.35 * heft ** 1.5 * (1 + 0.8 * this.has(i, 'aftershock')),
      // Preferred spacing: long blades stand off, quick ones crowd in.
      orbit: clamp(300 + (long - 1) * 500 + (heft - 1) * 60 - (quick - 1) * 250, 230, 430),
      // Initiative: quick blades act sooner.
      tempo: 1 / quick ** 0.7,
    };
  }

  /** Reach of the light cut, centre to centre. */
  lightRange(i: Side): number {
    return BODY_R * 2 + this.bladeLength(i) * 0.7;
  }

  /** Pick an opening for the current distance, weighted by the blade's temperament. */
  private choosePlan(i: Side, dist: number): Plan {
    const f = this.fighters[i];
    const st = this.style(i);
    // Each sword fights with its own few moves, and reaches for its art whenever it can.
    const can = (p: Plan) => this.kits[i].moves.includes(p);
    const w: [Plan, number][] = [
      ['light', can('light') ? st.light * (dist < this.lightRange(i) + 140 ? 1.5 : 0.5) : 0],
      ['heavy', can('heavy') ? st.heavy * (dist < this.heavyR(i) + 120 ? 1.2 : 0.6) : 0],
      ['lunge', st.lunge * (dist > 260 ? 1.3 : 0.6)],
      ['shot', can('shot') && f.cdWave <= 0 && dist > 320 ? st.shot : 0],
      ['burst', can('burst') && f.cdAoe <= 0 && dist < AOE_R + 60 ? st.burst : 0],
      // Anyone can grab; heavy swords reach for it more.
      // Anyone can grab; heavy swords reach for it more. From further off it is a dash at them.
      ['throw', dist < 300 ? 0.6 + 0.6 * this.swords[i].weight : dist < DASH_GRAB_FAR ? 0.14 + 0.14 * this.swords[i].weight : 0],
      ['sig', this.sigReady(i, dist) ? SIG_WEIGHT : 0],
      ['ult', this.ultReady(i, dist) ? ULT_WEIGHT * (this.fighters[1 - i].hp < LAST_STAND_HP ? ULT_KILL_WEIGHT : 1) : 0],
    ];
    let total = 0;
    for (const [, v] of w) total += v;
    let r = this.rng.next() * total;
    for (const [plan, v] of w) {
      r -= v;
      if (r <= 0) return plan;
    }
    return 'lunge';
  }

  /** Closing in with a plan: start the move once in range for it. Returns true if it started. */
  private commit(i: Side, dist: number): boolean {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    // Not the very move the other is already winding up: two lunges, two swings or two grabs
    // meeting head on is the dullest thing a fight can do. Decided once for each wind-up of theirs.
    const theirs: Plan | null =
      o.state === 'slash' && o.combo === 1 && !o.travelling ? 'lunge'
      : o.state === 'heavy' && !o.resolved ? 'heavy'
      : o.state === 'throw' && !o.resolved ? 'throw'
      : o.state === 'light' && !o.resolved ? 'light'
      : null;
    if (theirs !== null && theirs === f.plan) {
      const began = this.stepCount - Math.round(o.t / DT);
      if (f.rt.mirrorFor !== began) {
        f.rt.mirrorFor = began;
        f.rt.mirrorGo = this.rng.next() < P_MIRROR ? 1 : 0;
      }
      if (!f.rt.mirrorGo) {
        // Answer it with something else, now: no backing off, no waiting.
        const dist2 = dist;
        let other = this.choosePlan(i, dist2);
        for (let tries = 0; tries < 4 && other === theirs; tries++) other = this.choosePlan(i, dist2);
        if (other === theirs) other = theirs === 'lunge' ? (this.kits[i].moves.includes('light') ? 'light' : 'throw') : 'lunge';
        f.plan = other;
      }
    }
    switch (f.plan) {
      case 'light':
        if (dist >= this.lightRange(i) - 10) return false;
        this.startLight(i, true);
        return true;
      case 'heavy':
        if (dist >= this.heavyR(i) - 50) return false;
        this.startHeavy(i);
        return true;
      case 'burst':
        if (dist >= AOE_R - 15) return false;
        this.startAoe(i);
        return true;
      case 'shot':
        if (dist > 300) {
          this.startCharge(i);
          return true;
        }
        f.plan = 'lunge'; // too close to stand and charge
        return false;
      case 'throw':
        if (dist < GRAB_R - 20) {
          this.startThrow(i);
          return true;
        }
        // From a few strides off: a dash at them with the hand out.
        if (dist < 280 || dist > DASH_GRAB_FAR) return false;
        this.startThrow(i, false, true);
        return true;
      case 'ult':
        if (!this.ultReady(i, dist)) {
          f.plan = 'lunge';
          return false;
        }
        this.startSig(i, true);
        return true;
      case 'sig':
        if (!this.sigReady(i, dist)) {
          f.plan = 'lunge'; // the moment passed
          return false;
        }
        this.startSig(i);
        return true;
      case 'lunge':
        if (dist >= BODY_R * 2 + this.bladeLength(i) + 150) return false;
        this.startSlash(i, 1, true);
        return true;
    }
  }

  /** Meet an incoming attack with one of your own: the quick cut if it reaches, else a lunge. */
  private answer(j: Side): void {
    const d = this.fighters[j];
    const o = this.fighters[1 - j];
    const dist = Math.sqrt((o.x - d.x) ** 2 + (o.y - d.y) ** 2);
    const st = this.style(j);
    if (this.kits[j].moves.includes('light') && dist < this.lightRange(j) + 20 && this.rng.next() < st.light / (st.light + st.lunge)) this.startLight(j, false);
    else this.startSlash(j, 1, false);
    d.counter = true;
  }

  /** Mid-attack and not yet resolved: an incoming blade will meet this one. */
  private clashable(d: DuelFighter): boolean {
    if (d.resolved) return false;
    if (d.state === 'slash') return d.counter || d.travelling;
    return d.state === 'light' && d.counter;
  }

  private startThrow(i: Side, linked = false, dash = false): void {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    this.enter(f, 'throw', dash ? DASH_GRAB_WINDUP : THROW_WINDUP * (linked ? 0.75 : 1));
    f.linked = linked;
    f.dashGrab = dash;
    f.combo = 1;
    f.mark = f.hitsLanded;
    f.heading = f.facing = Math.atan2(o.y - f.y, o.x - f.x);
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'throw' });
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'arc',
      x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: GRAB_R, dur: f.dur, ult: false, track: true, ang: f.heading, spread: 0.7,
    });
    if (dash) {
      // Its line is on the ground the whole way, and it can be read like a lunge.
      this.events.push({ type: 'warn', step: this.stepCount, fighter: i, shape: 'lane', x0: f.x, y0: f.y, x1: o.x, y1: o.y, r: 70, dur: f.dur, ult: false, track: true, ang: 0, spread: 0 });
      this.offerReaction((1 - i) as Side, 'pass', f.dur * 0.6);
    } else if (!linked) this.offerReaction((1 - i) as Side, 'light', f.dur * 0.3);
  }

  /**
   * Which way to throw. Near the treeline, into it. Otherwise any of forward, back or to
   * either side, so no two throws send the opponent the same way.
   */
  private throwAngle(i: Side): number {
    const f = this.fighters[i];
    const cx = f.x - CENTER;
    const cy = f.y - CENTER;
    if (Math.sqrt(cx * cx + cy * cy) > RADIUS - 650) return Math.atan2(cy, cx) + this.rng.range(-0.35, 0.35);
    return f.heading + [0, Math.PI / 2, -Math.PI / 2, Math.PI][Math.floor(this.rng.next() * 4)] + this.rng.range(-0.3, 0.3);
  }

  private startLight(i: Side, offer: boolean): void {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    this.enter(f, 'light', (LIGHT_WINDUP / this.speed(i)) * this.slow(i));
    f.combo = 1;
    f.heading = f.facing = Math.atan2(o.y - f.y, o.x - f.x);
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'light' });
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'arc',
      x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: this.lightRange(i), dur: f.dur, ult: false, track: true,
      ang: f.heading, spread: 0.5,
    });
    if (offer) this.offerReaction((1 - i) as Side, 'light', f.dur * 0.2);
  }

  private resolveLight(i: Side, dist: number, ux: number, uy: number): void {
    const j = (1 - i) as Side;
    const f = this.fighters[i];
    const d = this.fighters[j];
    f.after = LIGHT_RECOVER;
    if (dist > this.lightRange(i) + 10 || d.z > 120 || !this.open(i, j, this.edge(i) * LIGHT_DAMAGE)) return;
    if (this.clashable(d)) {
      for (const [g, s] of [[f, -1], [d, 1]] as const) {
        this.enter(g, 'reel', 0.3);
        g.vx = ux * s * 420;
        g.vy = uy * s * 420;
        g.facing = Math.atan2(-uy * s, -ux * s);
        g.meter = Math.min(100, g.meter + 5);
      }
      this.events.push({ type: 'clash', step: this.stepCount, x: (f.x + d.x) / 2, y: (f.y + d.y) / 2 });
      return;
    }
    // A clean cut opens a full chain, in the air or on the ground.
    // Quick but shallow: a clean light cut earns one follow-up, not a full chain.
    f.aerial = false;
    this.pickRoute(i);
    f.short = f.install <= 0; // transformed, a light cut opens a whole sequence
    const alive = this.land(i, j, 'light', 1, 'ground', this.edge(i) * LIGHT_DAMAGE, ux, uy);
    // A heavy swing already under way shrugs the cut off and comes down on its owner.
    f.chainNext = alive && d.state !== 'heavy';
    if (!f.chainNext) f.after = LIGHT_RECOVER;
    else f.after = 0.07;
  }

  /** How long fighter i's heavy swing takes to wind up, charged to a level. */
  heavyWind(i: Side, tier: number): number {
    return (HEAVY_WINDUP / (1 + (this.speed(i) - 1) * 0.25)) * (1 + 0.1 * this.has(i, 'weighted')) * this.slow(i) * SMASH_HOLD[tier - 1];
  }

  /** `tier` is how far to charge it, 1 to 3; left out, the fighter decides. Linked out of a cut it is never charged. */
  private startHeavy(i: Side, linked = false, tier = 0): void {
    const f = this.fighters[i];
    const d = this.fighters[1 - i];
    if (linked) tier = 1;
    else if (tier === 0) {
      // Mostly the quick one. The big ones are for when there is room to get them off.
      const r = this.rng.next();
      tier = r < 0.56 ? 1 : r < 0.86 ? 2 : 3;
    }
    // Linked out of a cut it comes down in half the time, and nobody is offered a read on it.
    this.enter(f, 'heavy', this.heavyWind(i, tier) * (linked ? 0.5 : 1));
    f.rt.riser = 0;
    f.smash = tier;
    f.sweep = this.rng.sign();
    f.linked = linked;
    f.combo = 1;
    // Fix the swing's direction now, leading a runner slightly: the cone on the ground is the truth.
    const lead = d.state === 'run' ? d.speed * f.dur * 0.5 : 0;
    f.heading = f.facing = Math.atan2(d.y + Math.sin(d.heading) * lead - f.y, d.x + Math.cos(d.heading) * lead - f.x);
    f.locked = true;
    this.events.push({ type: 'move', step: this.stepCount, fighter: i, move: 'heavy' });
    this.events.push({
      type: 'warn', step: this.stepCount, fighter: i, shape: 'cone',
      x0: f.x, y0: f.y, x1: f.x, y1: f.y, r: this.heavyR(i) + SMASH_REACH[tier - 1], dur: f.dur, ult: tier >= 3, track: true,
      ang: f.heading, spread: SMASH_SPREAD[tier - 1],
    });
    if (linked) return;
    // The other fighter sees the cone: roll out of it, rush in to stop it, or get caught.
    if (d.state !== 'run' || d.dazed > 0) return;
    const r = this.rng.next();
    if (r < 0.32) {
      d.react = 'dodge';
      d.reactAt = f.dur * 0.5;
    } else if (r < 0.46) {
      d.intent = 'charge';
      d.chargeT = 0;
      d.plan = 'lunge';
    }
  }

  // --- resolving a pass -----------------------------------------------------

  /**
   * Whether fighter i's attack, already on target, actually reaches fighter j. A roll's
   * first instant lets it pass through, and that is noted: once per roll, and loudly if
   * the attack would have hurt.
   */
  private open(i: Side, j: Side, base: number): boolean {
    const d = this.fighters[j];
    if (this.has(j, 'tiny') && d.state !== 'held' && this.rng.next() < 0.12) {
      this.events.push({ type: 'mod', step: this.stepCount, fighter: j, mod: 'tiny', x: d.x, y: d.y });
      return false;
    }
    if (d.state === 'dodge' && d.t < DODGE_IFRAME) {
      if (!d.slipped) {
        d.slipped = true;
        const damage = base * DAMAGE * this.damageRamp();
        this.events.push({ type: 'evade', step: this.stepCount, fighter: j, attacker: i, damage, x: d.x, y: d.y, big: damage >= EVADE_BIG });
        d.meter = Math.min(100, d.meter + 8);
      }
      return false;
    }
    return this.hittable(d);
  }

  /**
   * Fighter j is in flight and about to be hit again. They may turn it aside: the attack is
   * spent, its owner is thrown back off it, and they drop out of the flight onto their feet.
   */
  private flightParry(i: Side, j: Side, kind: AttackKind, base: number): boolean {
    const f = this.fighters[i];
    const d = this.fighters[j];
    if (d.state !== 'launched' || d.dazed > 0 || d.z < 40 || this.winner !== null) return false;
    if (this.rng.next() >= P_FLIGHT_PARRY) return false;
    let ux = d.x - f.x;
    let uy = d.y - f.y;
    const ul = Math.sqrt(ux * ux + uy * uy);
    if (ul > 1) {
      ux /= ul;
      uy /= ul;
    } else {
      ux = Math.cos(f.heading);
      uy = Math.sin(f.heading);
    }
    const shot = kind === 'wave';
    if (!shot && f.z > 20 && Math.abs(f.z - d.z) < 260 && ul < 420 && (kind !== 'aoe' || this.carried)) {
      // Met in the air by someone who came up after them: caught, held, and spiked like any cut stopped up there.
      this.airCatch(i, j, kind, ux, uy);
      return true;
    }
    const damage = shot ? 0 : Math.max(0, Math.min(f.hp - 1, base * DAMAGE * this.damageRamp() * PARRY_REFLECT));
    f.hp -= damage;
    if (!shot) {
      f.safe = false;
      if (f.z > 0) {
        // Met in the air: knocked out of it, back the way they came.
        this.enter(f, 'launched', 0);
        f.vx = -ux * 480;
        f.vy = -uy * 480;
        f.vz = 260;
        f.skips = 0;
        f.rt.chased = 1;
        f.rt.met = 2;
      } else {
        this.enter(f, 'reel', 0.9);
        f.vx = -ux * 300;
        f.vy = -uy * 300;
        f.facing = Math.atan2(uy, ux);
        f.dazed = PARRY_STUN * 0.6;
      }
    }
    const z = d.z;
    // Out of the flight, but not out of its momentum: they come down still travelling.
    let kx = d.vx * 0.45 + ux * 220;
    let ky = d.vy * 0.45 + uy * 220;
    const ks = Math.sqrt(kx * kx + ky * ky);
    if (ks > 700) {
      kx *= 700 / ks;
      ky *= 700 / ks;
    }
    this.enter(d, 'fall', 0);
    d.z = z;
    d.vz = 320;
    d.vx = d.vy = 0;
    d.skips = 0;
    d.otg = false;
    d.rt.loft = d.rt.loose = d.rt.tech = d.rt.trail = d.rt.bell = d.rt.geyser = 0;
    d.rt.carryX = kx;
    d.rt.carryY = ky;
    d.invuln = 0.45;
    d.facing = d.heading = Math.atan2(-uy, -ux);
    d.meter = Math.min(100, d.meter + 10);
    this.events.push({ type: 'parry', step: this.stepCount, fighter: j, attacker: i, kind, damage, x: d.x, y: d.y, air: false, flight: true });
    return true;
  }

  /**
   * The defender, on their feet and free, may turn the attack back. Returns true if they
   * did: the attack is spent, its owner is dazed and takes a share of it themselves.
   */
  /**
   * Two fighters in the air, and j has stopped i's attack: both hang where they met, blades
   * locked, and then j answers with a spike that drives i down, or across.
   */
  private airCatch(i: Side, j: Side, kind: AttackKind, ux: number, uy: number): void {
    const f = this.fighters[i];
    const d = this.fighters[j];
    {
      // The catch: both hang where they met, blades locked, and then the one who stopped
      // the cut spikes its owner back down.
      // The attacker was cutting through: put them back on the side they came from, a
      // sword's length off and level, so the blades meet between the two instead of the
      // bodies overlapping.
      const toward = Math.atan2(-uy, -ux);
      f.x = d.x + Math.cos(toward) * 124;
      f.y = d.y + Math.sin(toward) * 124;
      f.z = d.z;
      f.facing = toward + Math.PI;
      const cx = (f.x + d.x) / 2;
      const cy = (f.y + d.y) / 2;
      this.events.push({ type: 'clash', step: this.stepCount, x: cx, y: cy });
      this.events.push({ type: 'parry', step: this.stepCount, fighter: j, attacker: i, kind, damage: 0, x: cx, y: cy, air: true });
      this.enter(d, 'throw', 0);
      d.resolved = true;
      d.locked = true;
      d.combo = 1;
      d.mark = d.hitsLanded;
      d.heading = d.facing = toward;
      // Driven back the way they came, give or take.
      d.after = toward + this.rng.range(-0.7, 0.7);
      // They do not stop dead in the air: the pair drift on the way the catcher was flying and the cut was going.
      {
        let cx2 = d.vx * 0.4 + ux * 170;
        let cy2 = d.vy * 0.4 + uy * 170;
        const cs = Math.sqrt(cx2 * cx2 + cy2 * cy2);
        if (cs > 560) {
          cx2 *= 560 / cs;
          cy2 *= 560 / cs;
        }
        d.rt.carryX = cx2;
        d.rt.carryY = cy2;
      }
      d.vx = d.vy = d.vz = 0;
      d.speed = 0;
      d.invuln = AIR_HOLD + 0.3;
      d.meter = Math.min(100, d.meter + 10);
      this.enter(f, 'held', AIR_HOLD + 0.3);
      f.vx = f.vy = f.vz = 0;
    }
    f.safe = false;
    d.skips = 0;
    d.rt.loft = d.rt.loose = d.rt.tech = d.rt.trail = d.rt.bell = d.rt.geyser = 0;
  }

  /**
   * Fighter j is in the air and about to be hit. Once each time they are up there they may
   * dodge it: a tuck and a sharp slip sideways that nothing can touch, and then they drop out of
   * the string. It costs them the landing: they come down stuck for a moment, open to anything.
   */
  private airDodge(i: Side, j: Side, kind: AttackKind, ux: number, uy: number): boolean {
    const f = this.fighters[i];
    const d = this.fighters[j];
    if (kind === 'ult' || kind === 'throw' || d.rt.airDodged || d.dazed > 0 || d.z < 60 || this.winner !== null) return false;
    if (d.state !== 'air' && d.state !== 'launched') return false;
    // Gone up after once already, they are ready for the next one.
    const wise = f.state === 'follow' ? LEAP_WISE * Math.max(0, (d.rt.upped || 1) - 1) : 0;
    // The trick wears thin: every one already made this fight halves the chance of the next.
    const worn = AIR_DODGE_WEAR ** (d.rt.airDodges || 0);
    if (this.rng.next() >= Math.min(0.5, P_AIR_DODGE + AIR_DODGE_GROW * Math.max(0, f.chain - 1) + wise) * worn) return false;
    // Sideways off the line of the attack, to whichever side has more room, and a little away from it.
    const cx = d.x - CENTER;
    const cy = d.y - CENTER;
    const side = (-uy * cx + ux * cy) > 0 ? -1 : 1;
    let gx = -uy * side * 0.92 + ux * 0.4;
    let gy = ux * side * 0.92 + uy * 0.4;
    const gl = Math.sqrt(gx * gx + gy * gy) || 1;
    gx /= gl;
    gy /= gl;
    this.slip(j, gx, gy, false);
    d.meter = Math.min(100, d.meter + 6);
    f.safe = false;
    return true;
  }

  /**
   * The air dodge itself, whatever it was for. Untouchable for the turn; then falling, open to
   * anything that can reach, and able to do nothing until they land, stuck, a moment later.
   */
  private slip(j: Side, gx: number, gy: number, greedy: boolean): void {
    const d = this.fighters[j];
    const z = d.z;
    d.rt.airDodged = 1;
    d.rt.airDodges = (d.rt.airDodges || 0) + 1;
    this.events.push({ type: 'airdodge', step: this.stepCount, fighter: j, attacker: (1 - j) as Side, x: d.x, y: d.y, z, ang: Math.atan2(gy, gx), greedy });
    this.enter(d, 'fall', 0);
    d.z = z;
    d.vz = greedy ? -520 : 240; // dodging a blow hops out of it; dodging nothing is aimed at the ground
    d.vx = d.vy = 0;
    d.skips = 0;
    d.otg = false;
    d.rt.loft = d.rt.loose = d.rt.tech = d.rt.trail = d.rt.bell = d.rt.geyser = 0;
    d.rt.carryX = gx * AIR_DODGE_SPEED * (greedy ? 0.8 : 1);
    d.rt.carryY = gy * AIR_DODGE_SPEED * (greedy ? 0.8 : 1);
    d.rt.adT = AIR_DODGE_TIME;
    d.rt.adLag = greedy ? 2 : 1;
    d.rt.adRead = 0;
    d.invuln = AIR_DODGE_SAFE;
    d.facing = d.heading = Math.atan2(gy, gx);
  }

  private parries(i: Side, j: Side, kind: AttackKind, base: number, ux: number, uy: number): boolean {
    const f = this.fighters[i];
    const d = this.fighters[j];
    if (d.state === 'sig' && d.guard > 0 && kind !== 'throw' && kind !== 'ult') {
      // Struck while holding a guard: the blow is turned, its owner left dazed, and the answer lands at once.
      const power = d.guard === 1 ? 0.9 + 0.15 * d.sigLv : 0.45;
      d.guard = 0;
      d.after = d.t - 99; // the stance is over
      f.dazed = PARRY_STUN;
      f.safe = false;
      this.events.push({ type: 'parry', step: this.stepCount, fighter: j, attacker: i, kind, damage: 0, x: (f.x + d.x) / 2, y: (f.y + d.y) / 2, air: false });
      const was = this.casting;
      this.casting = true;
      this.land(j, i, 'heavy', 0, 'heavy', this.edge(j) * HEAVY_DAMAGE * power, -ux, -uy);
      this.casting = was;
      return true;
    }
    if (this.airDodge(i, j, kind, ux, uy)) return true;
    if (d.state === 'launched' && d.rt.loose && kind !== 'ult' && kind !== 'throw' && !this.waveHit && this.flightParry(i, j, kind, base)) return true;
    // Anything its owner carries into them up there can be caught the same way: a cut, a stab, a spin.
    const met = kind === 'pass' || (this.casting && (kind === 'light' || this.carried));
    if (met && (d.state === 'air' || (d.state === 'launched' && !d.rt.loft)) && d.z > 20 && f.z > 0 && d.dazed <= 0) {
      // Juggled, and catching the next cut: the combo is broken and its owner is thrown down.
      if (this.rng.next() >= Math.min(0.5, AIR_BREAK + AIR_BREAK_GROW * Math.max(0, f.chain - 1))) return false;
      this.airCatch(i, j, kind, ux, uy);
      return true;
    }
    if (this.waveHit) return false; // a projectile: its parry was already tried, as a deflection
    if (kind === 'ult' || kind === 'throw' || d.state !== 'run' || d.dazed > 0 || d.z > 0) return false;
    const k = (f.uses[kind] ?? 0) + 1;
    f.uses[kind] = k;
    const mirror = this.has(j, 'mirror');
    if (this.rng.next() >= Math.min(0.6, PARRY_TRY + PARRY_TRY_GROW * (k - 1) + 0.25 * mirror)) return false;
    const x = (f.x + d.x) / 2;
    const y = (f.y + d.y) / 2;
    if (this.rng.next() >= Math.min(0.95, PARRY_OK + PARRY_OK_GROW * (k - 1))) {
      this.events.push({ type: 'parry_fail', step: this.stepCount, fighter: j, x: d.x, y: d.y });
      return false;
    }
    const damage = Math.min(f.hp - 1, base * DAMAGE * this.damageRamp() * PARRY_REFLECT * (1 + 0.5 * mirror));
    f.hp -= Math.max(0, damage);
    f.dazed = PARRY_STUN;
    f.safe = false;
    f.uses[kind] = k * 0.5; // caught out: the habit is half broken
    // Close by and on the ground, the attacker is thrown back off their blade.
    const near = f.z <= 0 && (f.state === 'run' || f.state === 'slash' || f.state === 'light' || f.state === 'heavy' || f.state === 'sig' || f.state === 'charge' || f.state === 'aoe');
    if (near) {
      this.enter(f, 'reel', 0.9);
      f.vx = -ux * 300;
      f.vy = -uy * 300;
      f.facing = Math.atan2(uy, ux);
    }
    d.meter = Math.min(100, d.meter + 12);
    d.ultMeter = Math.min(100, d.ultMeter + 8);
    d.react = null;
    d.intent = 'charge'; // the riposte
    d.plan = this.kits[j].moves.includes('light') ? 'light' : 'lunge';
    d.chargeT = 0;
    this.events.push({ type: 'parry', step: this.stepCount, fighter: j, attacker: i, kind, damage: Math.max(0, damage), x, y, air: false });
    return true;
  }

  /**
   * A projectile has reached fighter j, who is on their feet and free: they may bat it back.
   * Returns true if they did. The wave changes hands and flies at whoever sent it, who can
   * try to return it in turn.
   */
  private deflects(w: Wave, j: Side): boolean {
    const i = w.owner;
    const f = this.fighters[i];
    const d = this.fighters[j];
    if (d.state !== 'run' || d.dazed > 0 || d.z > 0) return false;
    const nick = w.move === 'nick';
    const k = (f.uses.wave ?? 0) + (nick ? 0.34 : 1);
    f.uses.wave = k;
    const mirror = this.has(j, 'mirror');
    if (this.rng.next() >= Math.min(0.6, (nick ? DEFLECT_TRY_NICK : DEFLECT_TRY) + PARRY_TRY_GROW * (k - 1) + 0.25 * mirror)) return false;
    if (this.rng.next() >= Math.min(0.95, DEFLECT_OK + PARRY_OK_GROW * (k - 1))) {
      this.events.push({ type: 'parry_fail', step: this.stepCount, fighter: j, x: d.x, y: d.y });
      return false;
    }
    f.uses.wave = k * 0.5;
    d.meter = Math.min(100, d.meter + (nick ? 3 : 10));
    d.ultMeter = Math.min(100, d.ultMeter + (nick ? 2 : 6));
    const from = w.id;
    const rally = (w.rally ?? 0) + 1;
    if (w.back) {
      // A thrown sword is knocked home without cutting.
      this.turnBack(w);
      this.events.push({ type: 'deflect', step: this.stepCount, fighter: j, attacker: i, from, id: from, kind: w.kind, x: d.x, y: d.y, small: false, home: true, rally });
      return true;
    }
    const ox = f.x - d.x;
    const oy = f.y - d.y;
    const len = Math.sqrt(ox * ox + oy * oy) || 1;
    w.id = this.nextWave++;
    w.owner = j;
    w.rally = rally;
    w.dx = ox / len;
    w.dy = oy / len;
    w.x = d.x + w.dx * 50;
    w.y = d.y + w.dy * 50;
    w.left = Math.max(WAVE_RANGE, len + 200);
    w.power *= DEFLECT_GAIN * (1 + 0.5 * mirror);
    w.speed *= DEFLECT_GAIN;
    w.turn = Math.min(w.turn, 0.6);
    w.bounces = 0;
    w.kind = w.kind === 'fire' ? 'slash' : w.kind; // it no longer lays its sender's fire
    this.events.push({ type: 'deflect', step: this.stepCount, fighter: j, attacker: i, from, id: w.id, kind: w.kind, x: d.x, y: d.y, small: nick, home: false, rally });
    return true;
  }

  private hittable(d: DuelFighter): boolean {
    if (d.invuln > 0) return false;
    // An art or an ultimate can find someone in flight; nothing else can until they bounce.
    if (this.casting && d.state === 'launched' && d.z > 0 && !d.rt.loft) return true;
    if (d.state === 'fall' && d.rt.adLag) return d.z < AIR_DODGE_REACH; // falling out of an air dodge, the turn over
    if (d.otg && (d.state === 'launched' || d.state === 'down')) return d.z < 260;
    if (d.state === 'sig') return !d.safe;
    if (d.state === 'dodge') return d.t >= DODGE_IFRAME;
    return (
      d.state === 'run' || d.state === 'reel' || d.state === 'slash' || d.state === 'air' ||
      d.state === 'aoe' || d.state === 'charge' || d.state === 'light' || d.state === 'heavy' || d.state === 'throw'
    );
  }

  private resolvePass(i: Side, ult: boolean): void {
    const j = (1 - i) as Side;
    const f = this.fighters[i];
    const d = this.fighters[j];
    const lx = f.x1 - f.x0;
    const ly = f.y1 - f.y0;
    const len = Math.sqrt(lx * lx + ly * ly) || 1;
    const ux = lx / len;
    const uy = ly / len;
    // Distance from the defender to the line of the pass.
    const t = clamp(((d.x - f.x0) * ux + (d.y - f.y0) * uy) / len, 0, 1);
    const px = f.x0 + lx * t;
    const py = f.y0 + ly * t;
    const off = Math.sqrt((d.x - px) ** 2 + (d.y - py) ** 2);
    if (off > BODY_R + 30 + this.bladeLength(i) * 0.35) return;
    // An opening lunge is worth the whole chain it would have started.
    if (!this.open(i, j, this.edge(i) * (ult ? ULT_DAMAGE : f.combo === 1 ? 1.2 : 0.3))) return;

    if (!ult) {
      // Both committed: the blades meet and throw the fighters apart.
      if (this.clashable(d)) {
        const mx = (f.x + d.x) / 2;
        const my = (f.y + d.y) / 2;
        for (const [g, s] of [[f, -1], [d, 1]] as const) {
          this.enter(g, 'reel', 0.36);
          g.vx = ux * s * 560;
          g.vy = uy * s * 560;
          g.facing = Math.atan2(-uy * s, -ux * s);
          g.meter = Math.min(100, g.meter + 5);
        }
        this.events.push({ type: 'clash', step: this.stepCount, x: mx, y: my });
        return;
      }
    }

    const n = f.combo;
    if (ult) {
      d.bigLaunch = true;
      this.land(i, j, 'ult', 0, 'ult', this.edge(i) * ULT_DAMAGE, ux, uy);
      return;
    }
    // The first cut that lands decides the whole combo: how long it runs, whether it goes
    // up, and how it ends.
    if (n === 1) this.pickRoute(i);
    // Between links, the one caught may get out.
    if (n >= 2 && this.breaks(i, j, n, 0, ux, uy)) return;
    const link = n === 1 ? 'ground' : (f.route[n - 2] ?? 'finisher');
    // A link that should have been another move but could not be (no energy left for the art) ends it with a cut.
    const move: Move = link === 'art' || link === 'heavy' || link === 'throw' ? 'finisher' : link;
    // Cuts meant for someone in the air need them to still be there.
    if ((move === 'air' || move === 'spike') && d.state !== 'air') return;
    const alive = this.land(i, j, 'pass', n, move, this.edge(i) * MOVE_DAMAGE[move as keyof typeof MOVE_DAMAGE] * f.routeScale, ux, uy);
    f.chainNext = alive && move !== 'finisher' && move !== 'spike' && n - 1 < f.route.length && !f.short;
  }

  /** Someone has just been slammed into the ground. Their attacker may get the chance to go on. */
  private offerPickUp(i: Side, victim: DuelFighter): void {
    const f = this.fighters[i];
    if (this.winner !== null || f.state === 'dead' || f.dazed > 0) return;
    if (this.rng.next() >= P_EXTEND * EXTEND_FADE ** f.extended) return;
    victim.otg = true;
    f.extendT = EXTEND_WINDOW;
  }

  /** Reach the slammed opponent and start again: a cut that pops them back up, and whatever follows. */
  private pickUp(i: Side, o: DuelFighter): void {
    const f = this.fighters[i];
    f.extendT = 0;
    f.extended++;
    const routes: Link[][] = [['launcher', 'spike'], ['launcher', 'air', 'spike'], ['launcher', 'air', 'air', 'spike'], ['launcher', 'juggle', 'homer'], ['ground', 'finisher']];
    f.route = routes[Math.floor(this.rng.next() * routes.length)];
    f.routeScale = 1;
    f.short = false;
    this.events.push({ type: 'pickup_combo', step: this.stepCount, fighter: i, x: o.x, y: o.y, n: f.chain });
    this.startSlash(i, 2, false);
  }

  /** Seconds until a fighter who is down or thrown can be hit again, if they stand where they land. */
  private wakeIn(o: DuelFighter): number {
    const up = GETUP_TIME + 0.2;
    if (o.state === 'run') return Math.max(0, o.invuln);
    if (o.state === 'getup') return Math.max(0, o.dur - o.t) + 0.2;
    if (o.state === 'down') return Math.max(0, o.dur - o.t) + up;
    const fall = (o.vz + Math.sqrt(Math.max(0, o.vz * o.vz + 2 * GRAVITY * Math.max(0, o.z)))) / GRAVITY;
    return fall + (o.skips > 0 ? 0.5 * o.skips : 0) + DOWN_TIME + up;
  }

  /** Whether there is time to fetch a pickup and still be back on the opponent as they rise. */
  private inTime(f: DuelFighter, o: DuelFighter, orb: Pickup, eta: number): boolean {
    const go = Math.sqrt((orb.x - f.x) ** 2 + (orb.y - f.y) ** 2) / 560;
    const back = Math.max(0, Math.sqrt((orb.x - o.x) ** 2 + (orb.y - o.y) ** 2) - 260) / CHARGE_SPEED;
    return go + back < eta - FOLLOW_MARGIN;
  }

  /** What to do about an opponent who has just gone down: something on the stage first if there is time, then one of the things this sword can do. */
  private chooseFollow(i: Side, dist: number, eta: number, errands: boolean): NonNullable<DuelFighter['follow']> {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    const kit = this.kits[i];
    if (errands) {
      let best: Pickup | undefined;
      let bestD = Infinity;
      for (const orb of this.pickups) {
        const d = Math.sqrt((orb.x - f.x) ** 2 + (orb.y - f.y) ** 2);
        if (d < bestD && this.inTime(f, o, orb, eta)) {
          bestD = d;
          best = orb;
        }
      }
      if (best) {
        f.followOrb = best.id;
        return 'orb';
      }
    }
    const art = kit.art[0] !== '' && f.cdSig < eta;
    const options: [NonNullable<DuelFighter['follow']>, number][] = [
      ['heavy', kit.moves.includes('heavy') ? 1.3 * this.swords[i].weight : 0],
      ['throw', 0.65],
      ['sig', art && f.meter >= kit.cost ? 1.5 : 0],
      ['ult', art && f.ultMeter >= 100 ? 2.4 : 0],
      ['shot', kit.moves.includes('shot') && f.cdWave <= 0 && dist > 380 && o.state !== 'getup' ? 1.1 : 0],
    ];
    let total = 0;
    for (const [, w] of options) total += w;
    let r = this.rng.next() * total;
    for (const [what, w] of options) {
      r -= w;
      if (r <= 0) return what;
    }
    return 'throw';
  }

  /**
   * How the swing that ends a juggle sends them, sword by sword. Most swords bat them flat
   * across the clearing or pop them up to bounce; the ones in OWN_FINISH do it their own way.
   */
  private finishOwn(i: Side, j: Side, ux: number, uy: number, throwAway: (speed: number, up: number) => void): void {
    const f = this.fighters[i];
    const d = this.fighters[j];
    const drive = () => {
      throwAway(HOMER_SPEED, HOMER_UP);
      d.skips = HOMER_SKIPS;
      d.bounce = DRIVE_BOUNCE;
    };
    const pop = () => {
      throwAway(POP_SPEED, POP_UP);
      d.skips = POP_SKIPS;
      d.bounce = POP_BOUNCE;
    };
    // Everyone is sent the same two ways. What a sword adds comes after.
    if (this.rng.next() < P_HOMER_POP) pop();
    else drive();
    switch (this.swords[i].id) {
      case 'bellhammer':
        // Bell Ringer: it rings off the ground at every bounce.
        d.rt.bell = 1;
        break;
      case 'old-patience': {
        // Blade Storm: every spirit blade it has goes after them in the air.
        d.otg = true; // within reach of the blades as they fly
        const blades = Math.max(3, Math.min(7, f.orbs));
        f.orbs = 0;
        for (let k = 0; k < blades; k++) {
          this.after(0.1 + k * 0.07, () => {
            if (this.winner !== null) return;
            const a = Math.atan2(d.y - f.y, d.x - f.x) + (k - (blades - 1) / 2) * 0.16;
            this.pushWave(i, f.x, f.y, a, { kind: 'blade', power: 0.2, half: 55, speed: 2900, turn: 6, move: 'nick', left: 2600 });
          });
        }
        break;
      }
      case 'barracuda':
        // Breach: the sea comes up where they come down.
        d.rt.geyser = 1;
        break;
      default:
        break;
    }
  }

  /** What a sword of its own adds where an air combo's spike comes down: `fall` is how long they take to get there. */
  private spikeOwn(i: Side, tx: number, ty: number, fall: number): void {
    const wait = Math.max(0.05, fall);
    switch (this.swords[i].id) {
      case 'bellhammer':
        this.schedule(i, tx, ty, 260, 0, wait, 0.45, 'thunder', 'ground');
        break;
      case 'lighthouse':
        this.schedule(i, tx, ty, 220, 0, wait, 0.45, 'moon', 'ground');
        break;
      case 'barracuda':
        this.schedule(i, tx, ty, 220, 0, wait + 0.05, 0.4, 'geyser', 'ground');
        break;
      case 'old-patience':
        this.after(wait, () => {
          if (this.winner !== null) return;
          for (let q = 0; q < 5; q++) {
            const a = (q / 5) * Math.PI * 2;
            this.pushWave(i, tx + Math.cos(a) * 320, ty + Math.sin(a) * 320, a + Math.PI, { kind: 'blade', power: 0.2, half: 55, speed: 2200, move: 'nick', left: 420 });
          }
        });
        break;
      default:
        break;
    }
  }

  /**
   * Half-way through a wind-up, the chance to drop it. Returns true if it was dropped: the
   * fighter is back on their feet with something else in mind, and the other may have
   * dodged at nothing.
   */
  private tryFeint(i: Side, j: Side, ux: number, uy: number): boolean {
    const f = this.fighters[i];
    const o = this.fighters[j];
    if (f.feintSeen || f.t < f.dur * 0.5) return false;
    f.feintSeen = true;
    if ((f.rt.feintAt ?? -99) > this.time - FEINT_EVERY || f.z > 0) return false;
    const same =
      (f.state === 'slash' && o.state === 'slash' && o.combo === 1 && !o.travelling) ||
      (f.state === 'heavy' && o.state === 'heavy' && !o.resolved) ||
      (f.state === 'throw' && o.state === 'throw' && !o.resolved);
    const read = o.react === 'dodge';
    if (this.rng.next() >= (same || read ? P_FEINT_READ : P_FEINT_COLD)) return false;
    f.rt.feintAt = this.time;
    // The one who had read it either holds their nerve, or goes through with the roll and is caught out.
    const bit = read && this.rng.next() < P_BITE;
    if (bit) this.startDodge(j, ux, uy, false, false);
    else o.react = null;
    this.events.push({ type: 'feint', step: this.stepCount, fighter: i, x: f.x, y: f.y, bit });
    const was = f.state;
    this.enter(f, 'run', 0);
    f.speed = 200;
    this.settle(f);
    // Straight into the next thing, and not the thing that was dropped.
    f.intent = 'charge';
    f.chargeT = 0;
    f.tempo = 0;
    const dist = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2);
    f.plan = bit ? 'throw' : was === 'throw' ? 'lunge' : this.choosePlan(i, dist);
    if (!bit && ((was === 'slash' && f.plan === 'lunge') || (was === 'heavy' && f.plan === 'heavy'))) f.plan = 'throw';
    return true;
  }

  /** Send them straight up, and set the one who did it to follow. */
  private loft(i: Side, j: Side, ux: number, uy: number): void {
    const f = this.fighters[i];
    const d = this.fighters[j];
    d.z = Math.max(d.z, 60);
    d.vx = ux * LOFT_DRIFT;
    d.vy = uy * LOFT_DRIFT;
    d.vz = LOFT_VZ;
    d.skips = 0;
    d.rt.loft = 1;
    this.events.push({ type: 'followup', step: this.stepCount, fighter: i, stage: 'loft', x: d.x, y: d.y });
    this.after(FOLLOW_AFTER, () => {
      // Only if the one below is still free to: otherwise it was just a very high launch.
      const free = (f.state === 'bat' || f.state === 'heavy' || f.state === 'run') && f.z <= 0;
      if (this.winner !== null || d.state !== 'launched' || !d.rt.loft || !free) {
        d.rt.loft = 0;
        return;
      }
      const n = f.combo;
      d.rt.upped = (d.rt.upped || 0) + 1;
      this.enter(f, 'follow', 0);
      f.combo = n;
      f.rt.fw = FOLLOW_WATCH;
      f.rt.fc = FOLLOW_CROUCH;
    });
  }

  /** Stay on the ground under someone just popped up, to juggle them. */
  private startBat(i: Side, n: number): void {
    const f = this.fighters[i];
    this.enter(f, 'bat', 0);
    f.combo = n;
    f.bats = 0;
    f.batDash = this.rng.next() < P_BAT_DASH;
    f.z = f.vz = 0;
  }

  /**
   * Go on to the next link of the sequence. Most are cuts; some strings turn into the
   * heavy swing, a grab or the sword's art, started faster than they would be cold.
   */
  private nextLink(i: Side): void {
    const f = this.fighters[i];
    const n = f.combo + 1;
    const link = f.route[n - 2];
    const j = (1 - i) as Side;
    const o = this.fighters[j];
    const ux = o.x - f.x;
    const uy = o.y - f.y;
    const dist = Math.sqrt(ux * ux + uy * uy) || 1;
    if (link === 'juggle' || link === 'homer') {
      this.startBat(i, n);
      return;
    }
    if (link === 'heavy' || link === 'throw' || link === 'art') {
      // The slower the move, the better the chance to get out before it lands.
      this.breaks(i, j, n, BREAK_SLOW, ux / dist, uy / dist);
      if (link === 'art' && f.meter >= this.kits[i].cost && f.cdSig <= 0) {
        this.startSig(i);
        f.linked = true;
        return;
      }
      if (link === 'heavy') {
        this.startHeavy(i, true);
        return;
      }
      if (link === 'throw') {
        this.startThrow(i, true);
        return;
      }
    }
    this.startSlash(i, n, false);
  }

  /**
   * The one caught in a sequence may roll clear before its next link lands. Returns true
   * if they did. Someone dazed cannot, and nor can someone already in the air (they have
   * their own way out there).
   */
  private breaks(i: Side, j: Side, n: number, extra: number, ux: number, uy: number): boolean {
    const d = this.fighters[j];
    if (d.state !== 'reel' || d.dazed > 0 || this.fighters[i].short) return false;
    if (this.rng.next() >= Math.min(0.45, BREAK_BASE + BREAK_GROW * (n - 2) + extra)) return false;
    this.events.push({ type: 'break', step: this.stepCount, fighter: j, x: d.x, y: d.y, n });
    this.startDodge(j, ux, uy, false, true);
    d.meter = Math.min(100, d.meter + 6);
    return true;
  }

  /**
   * Choose the combo that follows a first cut. Every sword can throw any of them, but each
   * leans its own way: quick swords run long strings, heavy ones end it early and hard,
   * and every sword has one route it favours above the rest, so a matchup has a look.
   */
  private pickRoute(i: Side): void {
    const f = this.fighters[i];
    const sword = this.swords[i];
    const quick = sword.spin / 5.5;
    const heft = sword.weight;
    const long = quick ** 2.2 / heft;
    const short = heft ** 1.6 / quick;
    const options: [Link[], number][] = COMBOS.map((route, k) => {
      const len = route.length;
      const up = route.includes('launcher');
      const end = route[len - 1];
      // A sword can only link into what it has: no heavy swing without one, no art without the energy.
      if (end === 'heavy' && !this.kits[i].moves.includes('heavy')) return [route, 0];
      if (end === 'art' && (this.kits[i].art[0] === '' || f.meter < this.kits[i].cost || f.cdSig > 0)) return [route, 0];
      // Two or three cuts suit the heavy; five and more suit the quick.
      const fit = len <= 2 ? short : len >= 5 ? long : 1;
      // The sword's favourite, by its name.
      const favourite = (hashString(sword.id) + k * 7) % COMBOS.length === 0 ? 3.2 : 1;
      const juggle = route.includes('homer');
      const share = juggle ? P_JUGGLE / JUGGLE_ROUTES : up ? P_AERIAL / AIR_ROUTES : end === 'finisher' ? (1 - P_AERIAL) / 8 : ((1 - P_AERIAL) / 8) * (end === 'art' ? 1.6 : end === 'heavy' ? 0.9 * heft : 0.9);
      return [route, fit * favourite * share];
    });
    let total = 0;
    for (const [, w] of options) total += w;
    let r = this.rng.next() * total;
    let chosen: Link[] = options[0][0];
    for (const [route, w] of options) {
      r -= w;
      if (r <= 0) {
        chosen = route;
        break;
      }
    }
    f.route = chosen;
    // However many cuts it takes, a combo on the ground or in the air is worth the same in all.
    // The moves a string can end in carry their own weight, roughly: a heavy swing, a throw, an art.
    const OTHER: Partial<Record<Link, number>> = { heavy: 1.0, throw: 0.9, art: 0.8 };
    const worth = (route: readonly Link[]) => MOVE_DAMAGE.ground + route.reduce((sum, m) => sum + (OTHER[m] ?? MOVE_DAMAGE[m as keyof typeof MOVE_DAMAGE]), 0);
    f.routeScale = (chosen.includes('launcher') ? worth(COMBOS[AIR_STANDARD]) : worth(COMBOS[GROUND_STANDARD])) / worth(chosen);
  }

  /** Apply a clean hit. Returns false if it killed. */
  private land(i: Side, j: Side, kind: AttackKind, n: number, move: Move, base: number, ux: number, uy: number): boolean {
    const f = this.fighters[i];
    const d = this.fighters[j];
    if (this.parries(i, j, kind, base, ux, uy)) return true;
    // Caught after an air dodge, in the fall or stuck on the landing: it costs more than the blow dodged would have.
    let caught = false;
    if (d.state === 'fall' && d.rt.adLag) {
      caught = true;
      const z = d.z;
      d.rt.adLag = d.rt.carryX = d.rt.carryY = 0;
      this.enter(d, z > 40 ? 'air' : 'reel', z > 40 ? 0 : 0.2);
      d.z = z > 40 ? z : 0;
      d.vz = 0;
    } else if (d.state === 'reel' && d.rt.adStunT > 0) {
      caught = true;
      d.rt.adStunT = 0;
    }
    if (caught) this.events.push({ type: 'punish', step: this.stepCount, fighter: i, x: d.x, y: d.y });
    if (d.rt.loose && d.state === 'launched') {
      // Caught on the bounce: once a flight.
      d.rt.loose = 0;
      d.rt.punished = 1;
      this.events.push({ type: 'intercept', step: this.stepCount, fighter: i, x: d.x, y: d.y, z: d.z });
    }
    let damage = base * DAMAGE * this.damageRamp() * (this.has(j, 'glass') ? GLASS_TAKEN : 1) * (this.has(j, 'giant') ? 0.86 : 1);
    // A long combo wears out: every hit past the third does a little less than the one before.
    damage *= Math.max(COMBO_FLOOR, 1 - COMBO_FADE * Math.max(0, f.chain - COMBO_FREE + 1));
    if (caught) damage *= AIR_DODGE_PUNISH;
    if (f.surge > 0 && d.hp < LAST_STAND_HP) damage *= ULT_SURGE;
    if (d.brace > 0) damage *= WAKE_BRACE;
    // Caught recovering from a grab that missed.
    if (d.state === 'throw' && d.resolved && !d.locked && d.hitsLanded === d.mark && d.z <= 0) {
      damage *= WHIFF_PUNISH;
      this.events.push({ type: 'punish', step: this.stepCount, fighter: i, x: d.x, y: d.y });
    }
    // Iron Knuckle: every fourth hit lands for double.
    if (this.has(i, 'knuckle') && ++f.knuck >= 4) {
      f.knuck = 0;
      damage *= 2;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'knuckle', x: d.x, y: d.y });
    }
    const sky = this.has(i, 'skyward');
    if (sky && (move === 'air' || move === 'spike' || move === 'launcher')) damage *= 1 + 0.4 * sky;
    const luck = this.has(i, 'lucky');
    if (luck && this.rng.next() < 0.15 * luck) {
      damage *= 2;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'lucky', x: d.x, y: d.y });
    }
    d.hp -= damage;
    d.rt.tech = 0; // too late to roll out from under it
    const thrown = move === 'finisher' || move === 'heavy' || move === 'throw' || move === 'blast' || move === 'wave' || move === 'spike';
    // Thunder Drum: every hit goes off like a charge.
    if (this.has(i, 'behemoth')) {
      d.hp -= damage * 0.25;
      this.events.push({ type: 'aoe', step: this.stepCount, fighter: i, x: d.x, y: d.y, r: 150, kind: 'ember' });
    }
    // Fox Rocket: every third hit sends one after them.
    if (this.has(i, 'missile') && (f.rt.rocket = (f.rt.rocket ?? 0) + 1) >= 3) {
      f.rt.rocket = 0;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'missile', x: f.x, y: f.y });
      this.pushWave(i, f.x, f.y, Math.atan2(uy, ux) + (this.rng.next() < 0.5 ? 1.4 : -1.4), { kind: 'blade', power: 0.5, half: 55, speed: 1250, turn: 4.5, move: 'ground', left: 2200, boom: true });
    }
    // Burr Bomb: one hit in three leaves a bomb stuck to them.
    if (this.has(i, 'sticky') && d.fuse <= 0 && this.rng.next() < 0.33) {
      d.fuse = 1.2;
      d.fusePow = 0.45;
      d.fuseN = 1;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'sticky', x: d.x, y: d.y });
    }
    // The two rings: a hit that throws them leaves fire, or freezes them where they land. Each takes time to be ready again.
    if (thrown && this.has(i, 'fireband') && (f.rt.fireT ?? 0) <= 0) {
      f.rt.fireT = 7;
      this.addZone(i, 'fire', d.x, d.y, 200, 3.5, 2);
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'fireband', x: d.x, y: d.y });
    }
    if (thrown && this.has(i, 'iceband') && (f.rt.iceT ?? 0) <= 0) {
      f.rt.iceT = 7;
      d.dazed = Math.max(d.dazed, 1.6);
      d.chill = 3.5;
      d.hp -= damage * 0.3;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'iceband', x: d.x, y: d.y });
    }
    // Bramble Coat: struck, it throws thorns that hunt the one who struck.
    if (this.has(j, 'bramble') && (d.rt.thornT ?? 0) <= 0) {
      d.rt.thornT = 1.4;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: j, mod: 'bramble', x: d.x, y: d.y });
      for (const a of [-1.2, 0, 1.2]) this.pushWave(j, d.x, d.y, Math.atan2(-uy, -ux) + a, { kind: 'blade', power: 0.2, half: 40, speed: 1300, turn: 4, move: 'nick', left: 900 });
    }
    // Phoenix Feather: the blow that would have finished them does not.
    if (d.hp <= 0 && this.has(j, 'phoenix') && !d.rose) {
      d.rose = true;
      d.hp = 20;
      d.invuln = 0.8;
      this.events.push({ type: 'mod', step: this.stepCount, fighter: j, mod: 'phoenix', x: d.x, y: d.y });
      this.schedule(j, d.x, d.y, 320, 0, 0.05, 1.1, 'ember', 'blast');
    }
    this.earn(i, damage);
    f.hitsLanded++;
    f.chain++;
    f.ultMeter = Math.min(100, f.ultMeter + ULT_PER_HIT);
    d.ultMeter = Math.min(100, d.ultMeter + ULT_PER_BLOW);
    f.meter = Math.min(100, f.meter + ENERGY_HIT * (1 + 0.6 * this.has(i, 'hungry')));
    if (this.kits[j].element === 'stone' && d.orbs < this.maxOrbs(j)) d.orbs++; // every blow it takes tempers another blade
    d.safe = false;
    const leech = this.has(i, 'leech');
    if (leech) f.hp = Math.min(MAX_HP, f.hp + damage * 0.3 * leech);
    const fire = this.has(i, 'burning');
    if (fire) {
      d.burn = 3;
      d.burnDps = this.edge(i) * BURN_RATE * fire;
    }
    // Some swords leave something behind with every hit, whatever modifiers they carry.
    const leaves = this.kits[i].hit;
    if (leaves === 'burn') {
      d.burn = Math.max(d.burn, 1.6);
      d.burnDps = Math.max(d.burnDps, this.edge(i) * 0.03);
    } else if (leaves === 'chill') d.chill = Math.max(d.chill, 1.1);
    const frost = this.has(i, 'frost');
    if (frost) {
      // Frozen Tear: the third hit on someone already chilled freezes them where they stand.
      if (d.chill > 0 && ++d.chillHits >= 3) {
        d.chillHits = 0;
        d.dazed = Math.max(d.dazed, 1.3);
        this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'frost', x: d.x, y: d.y });
      }
      d.chill = 2.5;
    }
    d.meter = Math.min(100, d.meter + ENERGY_BLOW);
    d.react = null;
    d.parry = false;
    const dies = d.hp <= 0;
    const launch = move === 'finisher' || move === 'ult' || move === 'blast' || move === 'wave' || move === 'heavy' || move === 'throw' || move === 'homer' || move === 'midair' || dies;
    // A spike is driven along the line of the cut, or straight down a quarter of the time.
    let spikeDrive = 0;
    let tx = d.x;
    let ty = d.y;
    const across = move === 'spike' && !dies && f.rt.side === 2;
    if (move === 'spike') {
      f.rt.wasFlat = f.rt.side === 2 ? 1 : 0; // for the follow-through
      f.rt.side = 0; // used: the next one is decided afresh
    }
    if (across) {
      tx = d.x + ux * 900;
      ty = d.y + uy * 900;
    } else if (move === 'spike' && !dies) {
      spikeDrive = this.rng.next() < 0.25 ? 0 : this.rng.range(1000, 1700);
      const fall = d.z / -SPIKE_VZ;
      tx = d.x + ux * spikeDrive * fall;
      ty = d.y + uy * spikeDrive * fall;
      const er = Math.sqrt((tx - CENTER) ** 2 + (ty - CENTER) ** 2);
      const lim = RADIUS - BODY_R;
      if (er > lim) {
        tx = CENTER + ((tx - CENTER) / er) * lim;
        ty = CENTER + ((ty - CENTER) / er) * lim;
      }
    }
    this.events.push({ type: 'hit', step: this.stepCount, attacker: i, kind, n, damage, hp: d.hp, x: d.x, y: d.y, z: d.z, move, launch: launch || across, chain: f.chain, tx, ty, flat: across });
    if (move === 'spike' && !dies && !across && kind === 'pass') this.spikeOwn(i, tx, ty, d.z / -SPIKE_VZ);

    const trait = this.swords[i].growth;
    if (trait === 'edge') f.bonusEdge += 0.4;
    else if (trait === 'spin') f.bonusSpin += 0.16;
    else if (trait === 'reach') f.bonusReach += 4;
    else if (trait === 'heal') f.hp = Math.min(MAX_HP, f.hp + 1.7);
    else if (trait === 'stun') d.dazed = 2.2; // a dazed fighter cannot counter, parry or dodge
    if (trait !== 'tempered') this.events.push({ type: 'growth', step: this.stepCount, fighter: i, trait });
    if (this.swords[j].growth === 'tempered') {
      d.bonusEdge += 0.4;
      this.events.push({ type: 'growth', step: this.stepCount, fighter: j, trait: 'tempered' });
    }

    const k = clamp(this.swords[i].weight / this.swords[j].weight, 0.7, 1.4) * (1 + 0.3 * this.has(i, 'weighted'));
    const lift = 1 + 0.12 * sky;
    // An art or an ultimate adds to the way its target was already going. It does not replace it.
    const art = this.casting && move !== 'throw' && !d.rt.loft;
    const flying = d.state === 'air' || d.state === 'launched' || d.state === 'spiked';
    const up = d.z > 20;
    const wasLaunched = d.state === 'launched';
    const wasBig = d.bigLaunch;
    const pvx = flying || d.state === 'reel' ? d.vx : d.state === 'run' ? Math.cos(d.heading) * d.speed : 0;
    const pvy = flying || d.state === 'reel' ? d.vy : d.state === 'run' ? Math.sin(d.heading) * d.speed : 0;
    const pvz = flying && up ? d.vz : 0;
    const carry = () => {
      if (!art) return;
      // Struck along their flight they go further; struck across it they are turned.
      d.vx += pvx * CARRY;
      d.vy += pvy * CARRY;
      const sp = Math.sqrt(d.vx * d.vx + d.vy * d.vy);
      if (sp > CARRY_MAX) {
        d.vx *= CARRY_MAX / sp;
        d.vy *= CARRY_MAX / sp;
      }
      if (up && d.state !== 'reel') d.vz = clamp(d.vz + pvz * (pvz > 0 ? 0.5 : 0.25), d.vz * 0.6, 2100);
    };
    d.facing = Math.atan2(-uy, -ux); // thrown backwards, still looking at the attacker
    d.crashed = false;
    d.wallHits = 0;
    d.landed = false;
    if (move !== 'ult') d.bigLaunch = false;
    const throwAway = (speed: number, up: number) => {
      d.vx = ux * speed * k;
      d.vy = uy * speed * k;
      d.vz = up;
    };
    if (dies) {
      throwAway(LAUNCH_SPEED, 680);
      carry();
      this.enter(d, 'dead', 0);
      this.finish(i, 'hp');
      return false;
    }
    let floated = false;
    // Any light cut that finds someone well off the ground does the same, art or not: a stagger is
    // something that happens on your feet, and one begun in the air left them standing on nothing.
    if (up && move === 'ground' && (art || d.z > 100)) {
      // A light cut taken in the air: they stay up there, nudged along it, and hang a moment longer.
      floated = true;
      if (wasLaunched) d.bigLaunch = wasBig;
      else this.enter(d, 'air', 0);
      d.vx = pvx + ux * AIR_NUDGE * k;
      d.vy = pvy + uy * AIR_NUDGE * k;
      const cap = Math.max(1500, Math.sqrt(pvx * pvx + pvy * pvy));
      const sp = Math.sqrt(d.vx * d.vx + d.vy * d.vy);
      if (sp > cap) {
        d.vx *= cap / sp;
        d.vy *= cap / sp;
      }
      d.vz = Math.max(pvz * 0.5, 0) + AIR_POP;
    }
    if (!floated) switch (move) {
      case 'ground':
        // Armour: a fighter winding up a heavy swing takes a light cut without flinching.
        if (kind === 'light' && d.state === 'heavy' && !d.resolved) break;
        this.enter(d, 'reel', REEL_TIME);
        d.vx = ux * 300 * k;
        d.vy = uy * 300 * k;
        d.z = d.vz = 0; // knocked out of a low bounce onto their feet
        d.skips = 0;
        break;
      case 'launcher': {
        this.enter(d, 'air', 0);
        // About to be juggled from the ground: a lower pop, with no float, so the first hit comes quickly.
        const next = n >= 2 ? f.route[n - 1] : undefined;
        if (next === 'juggle' || next === 'homer') {
          throwAway(50, (next === 'homer' ? BAT_SETUP : BAT_POP) * lift);
          d.t = JUGGLE_HANG;
        } else throwAway(70, POP_VZ * lift);
        break;
      }
      case 'juggle':
        // Batted back up from below. The hit before the last swing goes higher.
        this.enter(d, 'air', 0);
        throwAway(110, (f.route[n - 1] === 'homer' ? BAT_SETUP : BAT_VZ * BAT_FADE ** f.bats) * lift);
        d.t = JUGGLE_HANG;
        break;
      case 'homer':
        // The baseball swing: flat, fast, and skipping off the ground on the way.
        this.enter(d, 'launched', 0);
        d.z = Math.max(d.z, 60);
        d.rt.bell = d.rt.trail = d.rt.geyser = 0;
        d.bigLaunch = true;
        if (this.rng.next() < P_LOFT_HOMER) {
          // Up, not away: the start of a midair followup.
          this.loft(i, j, ux, uy);
          break;
        }
        this.finishOwn(i, j, ux, uy, throwAway);
        // What its user is carrying goes with them.
        if (this.has(i, 'emberboots')) d.rt.trail = 1; // Ember Boots: the ground burns under the whole flight
        if (this.has(i, 'missile')) {
          // Fox Rocket: one goes after them and finds them where they come down.
          this.events.push({ type: 'mod', step: this.stepCount, fighter: i, mod: 'missile', x: f.x, y: f.y });
          this.after(0.4, () => {
            if (this.winner === null) this.schedule(i, d.x, d.y, 180, 0, 0.3, 0.6, 'ember', 'ground');
          });
        }
        break;
      case 'midair':
        // Hit out of the sky: across the whole clearing and down into it.
        this.enter(d, 'launched', 0);
        d.rt.loft = 0;
        d.rt.chased = 1; // once is enough
        d.vx = ux * MIDAIR_SPEED * k;
        d.vy = uy * MIDAIR_SPEED * k;
        d.vz = -MIDAIR_DOWN;
        d.skips = 2;
        d.bounce = DRIVE_BOUNCE;
        d.bigLaunch = true;
        break;
      case 'air':
        this.enter(d, 'air', 0);
        throwAway(AIR_DRIFT, JUGGLE_VZ * lift);
        break;
      case 'spike':
        if (across) {
          // Across, not down: flat and fast along the line of the cut.
          this.enter(d, 'launched', 0);
          d.vx = ux * SIDE_SPEED * k;
          d.vy = uy * SIDE_SPEED * k;
          d.vz = SIDE_UP;
          d.skips = 2;
          d.bounce = DRIVE_BOUNCE;
          d.bigLaunch = true;
          break;
        }
        this.enter(d, 'spiked', 0);
        d.vx = ux * spikeDrive;
        d.vy = uy * spikeDrive;
        d.vz = SPIKE_VZ;
        break;
      case 'throw':
        // Hurled at the ground at an angle: it lands hard and skips on, the way a spike does.
        this.enter(d, 'spiked', 0);
        d.z = Math.max(d.z, 120);
        d.vx = ux * THROW_SPEED * k;
        d.vy = uy * THROW_SPEED * k;
        d.vz = d.z > 220 ? -1900 : -700;
        break;
      case 'finisher':
        this.enter(d, 'launched', 0);
        throwAway(LAUNCH_SPEED, 620);
        break;
      case 'heavy': {
        // Thrown as far as the swing was charged.
        const tier = kind === 'heavy' ? clamp(f.smash, 1, SMASH_TIERS) : 1;
        this.enter(d, 'launched', 0);
        if (tier >= SMASH_TIERS && kind === 'heavy' && this.rng.next() < P_LOFT_SMASH) {
          // A full charge can send them up instead, and then it is followed.
          d.bigLaunch = true;
          this.loft(i, j, ux, uy);
          break;
        }
        throwAway(SMASH_THROW[tier - 1], SMASH_LIFT[tier - 1]);
        if (tier >= 2) {
          d.skips = tier - 1;
          d.bounce = DRIVE_BOUNCE;
          d.bigLaunch = true;
        }
        break;
      }
      case 'wave':
        this.enter(d, 'launched', 0);
        throwAway(760, 640);
        break;
      case 'blast':
        this.enter(d, 'launched', 0);
        throwAway(820, 780);
        break;
      case 'ult':
        this.enter(d, 'launched', 0);
        throwAway(ULT_LAUNCH, 980);
        break;
    }
    if (!floated && !d.rt.loft && (d.state === 'launched' || d.state === 'air' || d.state === 'reel')) carry();
    // Butcher's Hook: one hit in five drags them back within reach, still staggered.
    if (this.has(i, 'hook') && d.state === 'reel' && this.rng.next() < 0.2) {
      const [hx, hy] = this.keepIn(f.x + ux * 130, f.y + uy * 130);
      this.events.push({ type: 'tether', step: this.stepCount, fighter: i, x0: f.x, y0: f.y, x1: d.x, y1: d.y, hit: true });
      d.x = hx;
      d.y = hy;
      d.vx = d.vy = 0;
    }
    return true;
  }

  // --- movement helpers -----------------------------------------------------

  /** Integrate ground knockback with friction. */
  private slide(f: DuelFighter, _i: Side, friction: number): void {
    const k = Math.exp(-friction * DT);
    f.vx *= k;
    f.vy *= k;
    f.x += f.vx * DT;
    f.y += f.vy * DT;
  }

  /**
   * Ballistic flight for a fighter thrown clear. A fast flyer reaching the treeline
   * crashes into it and drops. Returns true on the step it lands.
   */
  private fly(f: DuelFighter, i: Side): boolean {
    const windy = this.rule === 'windy';
    f.vz -= GRAVITY * (windy ? WIND_FLOAT : 1) * DT;
    if (windy) {
      f.vx += this.wind.x * WIND_PUSH * DT;
      f.vy += this.wind.y * WIND_PUSH * DT;
    }
    f.z += f.vz * DT;
    f.x += f.vx * DT;
    f.y += f.vy * DT;
    const cx = f.x - CENTER;
    const cy = f.y - CENTER;
    const r = Math.sqrt(cx * cx + cy * cy);
    const lim = RADIUS - BODY_R;
    if (r > lim) {
      const nx = cx / r;
      const ny = cy / r;
      f.x = CENTER + nx * lim;
      f.y = CENTER + ny * lim;
      const into = f.vx * nx + f.vy * ny; // speed straight into the wall
      if (into > WALL_MIN) {
        // A crash: it costs health in proportion to how hard they met the wall, and they come
        // back off it. What was along the wall mostly carries on; what was into it is turned round.
        const hard = clamp(into / 1500, 0.35, 1.8);
        let damage = 0;
        if (f.state === 'launched' && f.wallHits < WALL_HITS) {
          damage = CRASH_DAMAGE * hard * 0.6 ** f.wallHits * DAMAGE * this.damageRamp();
          f.hp = Math.max(1, f.hp - damage); // the treeline never finishes a fight
        }
        f.crashed = true;
        f.wallHits++;
        const keep = WALL_KEEP[0] + (WALL_KEEP[1] - WALL_KEEP[0]) * clamp((into - WALL_MIN) / 2000, 0, 1);
        const ax = f.vx - into * nx;
        const ay = f.vy - into * ny;
        f.vx = ax * WALL_SLIDE - nx * into * keep;
        f.vy = ay * WALL_SLIDE - ny * into * keep;
        // Trees are not a flat wall: they come off it a little to one side or the other, so a
        // fighter batted between two sides of the clearing does not fly the same line each time.
        // Which way is settled per fighter and per bounce, not rolled on the spot, so the one
        // waiting for them can read the whole flight ahead of time.
        if (!f.rt.kickSeed) f.rt.kickSeed = 1 + this.rng.next() * 97;
        f.rt.kickN = (f.rt.kickN || 0) + 1;
        const kick = wallKick(f.rt.kickSeed, f.rt.kickN);
        const kc = Math.cos(kick);
        const ks = Math.sin(kick);
        const bx = f.vx * kc - f.vy * ks;
        const by = f.vx * ks + f.vy * kc;
        const out = bx * nx + by * ny;
        // Never back into the trees: whatever of it points outward is taken off.
        f.vx = bx - Math.max(0, out) * nx;
        f.vy = by - Math.max(0, out) * ny;
        f.vz = Math.max(f.vz, 240 + into * 0.14); // and up: nobody slides down a wall
        this.events.push({ type: 'crash', step: this.stepCount, fighter: i, x: f.x, y: f.y, damage, hp: f.hp, speed: into, bounce: true, nx, ny });
        this.loosen(f);
      } else if (into > 0) {
        // Too gentle to bounce: they run along it.
        f.vx -= into * nx;
        f.vy -= into * ny;
      }
    }
    if (f.z <= 0 && f.rt.tech && f.state === 'launched' && this.winner === null) {
      // Something is timed for where they are about to be. They hit the grass rolling instead.
      const a = this.fighters[1 - i];
      const l = Math.sqrt((a.x - f.x) ** 2 + (a.y - f.y) ** 2) || 1;
      f.z = f.vz = 0;
      f.skips = 0;
      f.otg = false;
      f.rt.tech = f.rt.loose = f.rt.trail = f.rt.bell = f.rt.geyser = 0;
      this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: false, slam: false });
      this.events.push({ type: 'tech', step: this.stepCount, fighter: i, x: f.x, y: f.y });
      this.startDodge(i, (a.x - f.x) / l, (a.y - f.y) / l, true);
      return false;
    }
    if (f.z <= 0) {
      const speed = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
      if (f.skips > 0 && speed > 350) {
        // Batted: skip off the ground like a stone, losing some of it each time. A high
        // bounce keeps more of its speed across the ground than a flat skip does.
        f.skips--;
        f.z = 0;
        f.vz = f.bounce;
        // Bellhammer's finisher: every bounce rings.
        if (f.rt.bell) this.events.push({ type: 'aoe', step: this.stepCount, fighter: (1 - i) as Side, x: f.x, y: f.y, r: 230, kind: 'thunder' });
        const keep = f.bounce > 600 ? 0.74 : 0.6;
        f.bounce *= BOUNCE_KEEP;
        f.vx *= keep;
        f.vy *= keep;
        // A skip, not a slam: it kicks up dust but nothing stops for it.
        this.events.push({ type: 'land', step: this.stepCount, fighter: i, x: f.x, y: f.y, big: true, slam: false });
        this.loosen(f);
        return false;
      }
      f.skips = 0;
      f.z = f.vz = f.vx = f.vy = 0;
      return true;
    }
    return false;
  }

  /** Off a wall or a skip they are within reach again, once: the other fighter may time something for it. */
  private loosen(f: DuelFighter): void {
    if (f.state !== 'launched' || f.rt.punished || f.rt.loft) return;
    f.otg = true;
    f.rt.loose = 1;
  }

  /**
   * The opponent is bouncing: off the treeline, or skipping across the grass. Pick something
   * (a heavy swing, a quick cut, the art, the ultimate) and let it go when it will arrive
   * where they are about to be, while they are low enough to reach.
   */
  private bouncePunish(i: Side, dist: number): boolean {
    const f = this.fighters[i];
    const o = this.fighters[1 - i];
    const kit = this.kits[i];
    const art = kit.art[0] !== '' && f.cdSig <= 0;
    if (!f.rt.punish) {
      const options: [number, number][] = [
        [1, kit.moves.includes('heavy') ? 1.3 : 0],
        [2, 1],
        [3, art && f.meter >= kit.cost ? 1.2 : 0],
        [4, art && f.ultMeter >= 100 ? 2 : 0],
      ];
      let r = this.rng.next() * options.reduce((a, [, w]) => a + w, 0);
      f.rt.punish = 2;
      for (const [what, w] of options) {
        r -= w;
        if (r <= 0) {
          f.rt.punish = what;
          break;
        }
      }
      f.rt.punishLv = this.rng.next() < 0.6 ? 1 : 2;
    }
    // Where they will be, and how high, a moment from now.
    const ahead = (t: number) => {
      let x = o.x + o.vx * t;
      let y = o.y + o.vy * t;
      const cx = x - CENTER;
      const cy = y - CENTER;
      const r = Math.sqrt(cx * cx + cy * cy);
      const lim = RADIUS - BODY_R;
      if (r > lim) {
        x = CENTER + (cx / r) * lim;
        y = CENTER + (cy / r) * lim;
      }
      const z = Math.max(0, o.z + o.vz * t - 0.5 * GRAVITY * t * t);
      return { x, y, z, d: Math.sqrt((x - f.x) ** 2 + (y - f.y) ** 2) };
    };
    // Knocked about up where no swing from the ground will reach, and staying there: steel timed for
    // the grass would wait for ever. Aim the art up at them if it is ready, or go up after them.
    const lift = CHASE_WATCH + CHASE_CROUCH + FOLLOW_LEAP;
    const high = ahead(lift);
    if (high.z > 230 && o.z > 150) {
      if (this.airCast(i, dist, false) || this.airCast(i, dist, true)) {
        f.rt.punish = 0;
        return true;
      }
      if (high.d < 800 && (o.rt.upped || 0) < LEAPS_MAX) {
        f.rt.punish = 0;
        o.rt.loft = 1;
        o.rt.upped = (o.rt.upped || 0) + 1;
        o.rt.loose = 0;
        o.rt.chased = 1;
        o.otg = false;
        this.enter(f, 'follow', 0);
        f.combo = 1;
        f.rt.fw = CHASE_WATCH;
        f.rt.fc = CHASE_CROUCH;
        return true;
      }
      return false;
    }
    switch (f.rt.punish) {
      case 1: {
        const tier = f.rt.punishLv;
        const at = ahead(this.heavyWind(i, tier));
        if (at.z < 130 && at.d < this.heavyR(i) + SMASH_REACH[tier - 1] - 50) {
          f.rt.punish = 0;
          this.startHeavy(i, false, tier);
          // Swung at where they are going to be, and the cone on the ground says so.
          f.heading = f.facing = Math.atan2(at.y - f.y, at.x - f.x);
          for (let n = this.events.length - 1; n >= Math.max(0, this.events.length - 6); n--) {
            const e = this.events[n];
            if (e.type === 'warn' && e.fighter === i) {
              e.ang = f.heading;
              break;
            }
          }
          return true;
        }
        return false;
      }
      case 3:
      case 4: {
        const ult = f.rt.punish === 4;
        if (ult ? this.ultReady(i, dist) : this.sigReady(i, dist)) {
          f.rt.punish = 0;
          this.startSig(i, ult);
          return true;
        }
        f.rt.punish = 2; // not placed for it, or not ready: steel instead
        return false;
      }
      default: {
        if (kit.moves.includes('light')) {
          const at = ahead(0.12);
          if (at.z < 170 && at.d < this.lightRange(i) - 10) {
            f.rt.punish = 0;
            this.startLight(i, false);
            return true;
          }
          // Skipping past too fast to get that close: the lunge covers the ground instead.
          if (at.d < 260) return false;
        }
        const at = ahead(PASS_WINDUP[0]);
        if (at.z < 220 && dist < 620) {
          f.rt.punish = 0;
          this.startSlash(i, 1, false);
          return true;
        }
        return false;
      }
    }
  }

  private contain(f: DuelFighter): void {
    const cx = f.x - CENTER;
    const cy = f.y - CENTER;
    const r = Math.sqrt(cx * cx + cy * cy);
    const lim = RADIUS - BODY_R;
    if (r > lim) {
      f.x = CENTER + (cx / r) * lim;
      f.y = CENTER + (cy / r) * lim;
    }
  }

  private separate(): void {
    const [a, b] = this.fighters;
    if (a.state !== 'run' || b.state !== 'run') return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy;
    const min = BODY_R * 2;
    if (d2 >= min * min || d2 < 1e-9) return;
    const d = Math.sqrt(d2);
    const push = (min - d) / 2;
    a.x -= (dx / d) * push;
    a.y -= (dy / d) * push;
    b.x += (dx / d) * push;
    b.y += (dy / d) * push;
  }

  private finish(winner: Side, cause: 'hp' | 'timeout'): void {
    this.winner = winner;
    this.endStep = this.stepCount;
    const w = this.fighters[winner];
    if (w.state !== 'run') {
      this.enter(w, 'run', 0);
      w.speed = 300;
    }
    w.intent = 'circle';
    this.events.push({ type: 'death', step: this.stepCount, fighter: (1 - winner) as Side, winner, cause });
  }
}

export interface DuelResult {
  seed: number;
  winner: Side;
  cause: 'hp' | 'timeout';
  duration: number;
  hits: [number, number];
  finalHp: [number, number];
  leadChanges: number;
  counts: Record<string, number>;
  events: DuelEvent[];
}

/** Run a duel to completion, headless. */
export function runDuel(
  seed: number, a: SwordDef, b: SwordDef,
  mods: readonly [readonly ModId[], readonly ModId[]] = [[], []],
  tiers: readonly [Tier, Tier] = [1, 1],
  orbs = true,
): DuelResult {
  const d = new Duel(seed, [a, b], mods, tiers, orbs);
  let leader = 0;
  let leadChanges = 0;
  while (d.winner === null) {
    d.step();
    const diff = d.fighters[0].hp - d.fighters[1].hp;
    const now = diff > 0 ? 1 : diff < 0 ? -1 : 0;
    if (now !== 0 && now !== leader) {
      if (leader !== 0) leadChanges++;
      leader = now;
    }
  }
  const counts: Record<string, number> = {};
  for (const e of d.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  const last = d.events[d.events.length - 1];
  return {
    seed,
    winner: d.winner,
    cause: last.type === 'death' ? last.cause : 'hp',
    duration: d.time,
    hits: [d.fighters[0].hitsLanded, d.fighters[1].hitsLanded],
    finalHp: [d.fighters[0].hp, d.fighters[1].hp],
    leadChanges,
    counts,
    events: d.events,
  };
}
