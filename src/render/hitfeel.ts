/**
 * How a hit holds the fight for an instant.
 *
 * A hit does not freeze the fight once. It stutters: a short stop, a sliver of movement at
 * a crawl, another stop, each shorter than the last, so the blade seems to catch, drag and
 * tear through. Meanwhile whoever was struck shakes on the spot, hard at first and settling
 * by the time they are let go. The heavier the hit, the more catches and the harder the shake.
 *
 * The shaking follows Masahiro Sakurai's account of hitstop: it is only drawn, never moves
 * the fighter in the fight itself, runs side to side on the ground and up and down in the
 * air (so feet never go through the floor), and dies away over the length of the stop.
 */
import type { DuelEvent } from '../sim/duel';

export interface HitFeel {
  /** Real seconds, alternating: stopped, crawling, stopped, crawling... always starting and ending stopped. */
  beats: number[];
  /** How far the struck fighter is thrown about, in world units, at its strongest. */
  shake: number;
}

/** How fast the fight runs in the slivers of movement between stops. */
export const CRAWL = 0.22;

const NONE: HitFeel = { beats: [], shake: 0 };
const LIGHT: HitFeel = { beats: [0.035], shake: 5 };
const MEDIUM: HitFeel = { beats: [0.045, 0.02, 0.03], shake: 9 };
const HEAVY: HitFeel = { beats: [0.06, 0.02, 0.04, 0.02, 0.025], shake: 14 };
const SLAM: HitFeel = { beats: [0.05, 0.02, 0.03], shake: 10 };
// The swing that ends a juggle and the last blow of a fight are single long holds: each has
// drawings or slow motion of its own playing over it, and a stutter underneath would fight them.
const HOMER: HitFeel = { beats: [0.24], shake: 20 };
const MIDAIR: HitFeel = { beats: [0.06], shake: 28 };
// The instant before the leap of a midair followup: the fight holds while its drawings play.
const TAKEOFF: HitFeel = { beats: [0.09], shake: 0 };
const SMASH_HALF: HitFeel = { beats: [0.14], shake: 16 };
const SMASH_FULL: HitFeel = { beats: [0.42], shake: 26 };
const DEATH: HitFeel = { beats: [0.34], shake: 16 };

export function hitFeel(e: DuelEvent): HitFeel {
  switch (e.type) {
    case 'hit':
      if (e.move === 'homer') return HOMER;
      if (e.move === 'midair') return MIDAIR;
      if (e.launch || e.move === 'spike') return HEAVY;
      if (e.move === 'launcher' || e.move === 'juggle') return MEDIUM;
      return e.damage < 1.5 ? NONE : LIGHT; // a nick does not stop anything
    case 'land':
      return e.slam ? SLAM : NONE;
    case 'parry':
    case 'clash':
      return HEAVY;
    // A blast going off holds nothing by itself: if it catches someone, that hit does. An
    // ultimate lays down a dozen or more, and a stop for each made the fight crawl.
    case 'crash':
      return LIGHT;
    case 'followup':
      return e.stage === 'takeoff' ? TAKEOFF : NONE;
    case 'smash':
      // A charged swing: nothing extra for the plain one, a held beat for the second level,
      // and for the third a long hold under its run of drawings.
      return e.tier >= 3 ? SMASH_FULL : e.tier === 2 ? SMASH_HALF : NONE;
    case 'death':
      return DEATH;
    default:
      return NONE; // an art has no stop: its close-up slows the fight instead
  }
}

/** How long a hit holds the fight in all, in real seconds. */
export const feelLength = (f: HitFeel): number => f.beats.reduce((a, b) => a + b, 0);
