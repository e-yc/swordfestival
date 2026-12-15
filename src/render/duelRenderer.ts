/**
 * Cinematic 3D view of a Duel, staged in a grass clearing at golden hour.
 * Reuses the voxel renderer's plumbing (bloom, sparks, overlay, effect list)
 * and replaces the stage, the fighters and the camera.
 *
 * Reads simulation state and events only. `dt` is world time (frozen in hit-stop,
 * scaled in slow motion); `real` is presentation time.
 */
import * as THREE from 'three';
import { AirPass } from './airPass';
import { Puffs } from './puffs';
import { Sky } from './sky';
import { TILE_TIME, bandColor, columnFx, crescentFx, starFx, streakFx, tileMaterial } from './fxKit';
import { groundMaterial, groundStyle } from './ground';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { MatchRenderer3D } from './renderer3d';
import { Label, css } from './label';
import { buildFighter, lookFor, type FighterParts } from './fighter';
import { POSE_KEYS, REST, applyPose, type Pose } from './pose';
import { display, loadType, text } from './type';
import { stageFor, type StageSpec } from './stage';
import { Scenery } from './scenery';
import { RULES, type Rule, AIR_CLASH, AIR_DODGE_TIME, BAT_LEAD, DASH_LEAD, FOLLOW_CROUCH, FOLLOW_LEAP, FOLLOW_WATCH, CENTER, FLOURISH, FLOURISH_ULT, MAX_HP, RADIUS, type BlastKind, type Duel, type DuelEvent, type DuelFighter, type Pickup, type Side, type Zone } from '../sim/duel';
import { kitFor, type Element } from '../sim/kits';
import { SHAPES } from './swordShapes';
import { buildRelicArt, buildSwordArt, hasSwordArt } from './swordArt';
import { MODS, rarityOf, type ModId } from '../sim/mods';
import { feelLength, hitFeel } from './hitfeel';
import { Rng } from '../sim/rng';

const WIDTH = 1080;
const HEIGHT = 1920;
const HALF = CENTER; // sim (x, y) -> world (x - HALF, 0, HALF - y)

// Light wraps a little way round everything: a face turned just past the sun is dim, not black,
// so forms stay readable on their shaded side.
THREE.ShaderChunk.lights_lambert_pars_fragment = THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
  'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
  'float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.3 ) / 1.3 );',
);
const GOLD = 0xf2b84b;
const CREAM = 0xf6ecd6;
const INK = 0x1a1626;
const STEEL = 0xe6edf5;
const SKY = 0xf3c79a;

const TAN_V = Math.tan((32 / 2) * (Math.PI / 180));
const TAN_H = TAN_V * (WIDTH / HEIGHT);
const ELEV = 0.78; // high enough to read the paths the fighters trace
const CHEST = 100;
const NEAR = 100; // the camera's usual near plane
// The art close-up. The fighter starts its flourish at full speed; a moment later the camera
// goes in and time slows, so the middle of the flourish plays out in the close shot.
/**
 * Each sword's art pose, and the gather that comes before it. The gather is deliberately
 * the pose's opposite (low before high, back before forward) so the snap between them reads.
 * Arms: 0 hangs down, 1.57 points forward, 3 is overhead. Wrist bends the sword further the same way.
 */
const OWN_POSES = {
  spin: {
    // The spinner: winds the whole body up to one side, then flings both arms out wide and goes.
    gather: { lean: 0.3, twist: -1.5, armR: 0.9, elbowR: 1.2, wrist: 0, armL: 0.9, elbowL: 1.3, legL: 0.6, kneeL: 0.9, legR: -0.4, kneeR: 0.7, bodyY: -18 },
    strike: { lean: 0.05, twist: 1.2, armR: 1.57, armRx: 0.9, wrist: 0, armL: 1.57, armLx: 1.0, legL: 0.25, legR: 0.25, legLx: 0.45, legRx: 0.45, kneeL: 0.35, kneeR: 0.35, bodyY: -8, head: 0.1 },
  },

  // Emberline, the torchbearer: coils low with the sword behind, then a deep lunge with the
  // blade thrust high and the free arm thrown back and wide.
  fire: {
    gather: { lean: 0.45, twist: -1.1, armR: -0.9, wrist: -0.6, elbowR: 0.2, armL: 1.2, elbowL: 0.6, legL: 0.7, kneeL: 1.2, legR: -0.3, kneeR: 1.0, bodyY: -14 },
    strike: { lean: -0.1, twist: 0.7, armR: 2.3, elbowR: 0.2, wrist: 0, armRx: 0.25, armL: -0.9, armLx: 0.7, elbowL: 0.4, legL: 1.0, kneeL: 1.0, legR: -0.6, bodyY: -18, head: 0.2, headY: -0.3 },
  },
  // Quickwater, the quick draw: stands tall with the sword high, then drops almost to the
  // ground, one knee down, blade up behind like a scorpion's tail, free hand reaching forward.
  water: {
    gather: { lean: -0.1, twist: 0.6, armR: 2.6, elbowR: 0.3, wrist: 0, armL: 0.2, elbowL: 0.4, legL: 0.2, legR: -0.2, bodyY: 6 },
    strike: { lean: 0.55, twist: -0.6, armR: -0.7, elbowR: 0.3, wrist: -1.6, armL: 1.1, elbowL: 0.5, armLx: 0.3, legL: 1.1, kneeL: 1.5, legR: -0.5, kneeR: 1.3, legLx: 0.35, legRx: 0.35, bodyY: -24, head: 0.35, headY: 0.3 },
  },
  // Longmercy, the crane: bows with the sword swept back, then rises onto one leg, knee
  // drawn up, the blade level over the head and the free palm pushed out ahead.
  moon: {
    gather: { lean: 0.5, twist: -0.4, armR: -0.5, wrist: -0.9, armL: 0.5, elbowL: 0.5, legL: 0.5, kneeL: 0.6, legR: -0.4, kneeR: 0.4, bodyY: -14, head: -0.3 },
    strike: { lean: -0.05, twist: 0.35, armR: 2.9, elbowR: 0.5, wrist: -1.6, armL: 1.4, elbowL: 0.2, armLx: 0.2, legL: 1.3, kneeL: 1.6, legR: 0, bodyY: 4, head: 0.15, headY: -0.15 },
  },
  // Kindly Wren, the gardener: lifts the branch high, then drops to one knee and plants it,
  // both hands on it, head bowed.
  bloom: {
    gather: { lean: -0.15, twist: 0.3, armR: 2.7, elbowR: 0.2, wrist: 0, armL: 2.2, elbowL: 0.3, legL: 0.3, legR: -0.3, bodyY: 6, head: 0.25 },
    strike: { lean: 0.25, twist: 0, armR: 2.2, elbowR: 0.2, wrist: -1.8, armL: 2.0, elbowL: 0.3, legL: 1.5, kneeL: 1.7, legR: -0.1, kneeR: 1.5, bodyY: -36, head: -0.2 },
  },
  // Bellhammer, the champion: winds the hammer far back, then stands wide and square with
  // it held straight up in one hand and the other fist on the hip.
  thunder: {
    gather: { lean: 0.3, twist: -1.2, armR: -1.2, wrist: -0.8, elbowR: 0.3, armL: 0.8, elbowL: 0.7, legL: 0.7, kneeL: 0.9, legR: -0.5, kneeR: 0.6, bodyY: -12 },
    strike: { lean: -0.15, twist: 0.5, armR: 2.9, elbowR: 0.1, wrist: 0.1, armRx: 0.15, armL: 0.3, armLx: 0.7, elbowL: 1.9, legL: 0.25, legR: 0.25, kneeL: 0.5, kneeR: 0.5, legLx: 0.55, legRx: 0.55, bodyY: -12, head: 0.15, headY: -0.2 },
  },
  // Old Patience, the master: sword back at the hip, then perfectly still and upright, the
  // slab held level across the body and two fingers raised before the face.
  stone: {
    gather: { lean: 0.15, twist: -0.6, armR: -0.3, wrist: -1.0, armL: 0.3, elbowL: 0.4, legL: 0.3, kneeL: 0.3, legR: -0.3, kneeR: 0.2, bodyY: -6 },
    strike: { lean: 0, twist: -0.25, armR: 1.0, elbowR: 1.0, wrist: 0, wristX: 1.4, armRx: 0.2, armL: 1.2, elbowL: 1.5, legL: 0.06, legR: -0.06, bodyY: 0, head: 0.05, headY: 0.1 },
  },
  // Barracuda, the diver: hops with both arms up, then lands in a sprinter's crouch, one
  // hand to the ground, the sword up behind like a fin, eyes on the target.
  dive: {
    gather: { lean: -0.2, twist: 0, armR: 2.8, wrist: 0, armL: 2.6, legL: 0.9, kneeL: 1.2, legR: 0.5, kneeR: 1.0, bodyY: 26 },
    strike: { lean: 0.95, twist: 0.2, armR: -1.0, wrist: -0.9, armL: 1.3, legL: 1.5, kneeL: 1.7, legR: -0.3, kneeR: 1.3, bodyY: -34, head: 0.6 },
  },
  // Lumba, the lumberjack: drags the log low behind in a deep squat, then stands wide with
  // it slung over the shoulder and the free arm pointing straight at the opponent.
  log: {
    gather: { lean: 0.5, twist: -0.8, armR: -0.7, wrist: -0.5, armL: 0.6, elbowL: 0.6, legL: 1.0, kneeL: 1.4, legR: -0.3, kneeR: 1.2, bodyY: -26 },
    strike: { lean: -0.15, twist: -0.35, armR: 2.9, elbowR: 0.5, wrist: 0.6, armL: 1.45, armLx: 0.1, legL: 0.18, legR: 0.18, kneeL: 0.35, kneeR: 0.35, legLx: 0.45, legRx: 0.45, bodyY: -9, head: 0.1, headY: 0.35 },
  },
};
/**
 * The mark that flares behind a blade on its biggest swing, one per family of sword, drawn
 * in white so it can be tinted to the sword.
 */
type Emblem = 'flare' | 'cross' | 'crescent' | 'flower' | 'ripple' | 'pinwheel' | 'star';
const EMBLEM: Record<Element, Emblem> = {
  fire: 'flare', rekka: 'flare', install: 'flare',
  thunder: 'cross', beam: 'cross', flurry: 'cross',
  moon: 'crescent', reflect: 'crescent', counter: 'crescent',
  bloom: 'flower', summon: 'flower', trap: 'flower',
  water: 'ripple', dive: 'ripple', field: 'ripple',
  spin: 'pinwheel', boomerang: 'pinwheel', tether: 'pinwheel',
  stone: 'star', log: 'star', mark: 'star',
};
function drawEmblem(kind: Emblem): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'miter';
  const spikes = (n: number, outer: number, inner: number, turn = 0) => {
    ctx.beginPath();
    for (let k = 0; k < n * 2; k++) {
      const a = turn + (k * Math.PI) / n;
      const r = k % 2 === 0 ? outer : inner;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  };
  switch (kind) {
    case 'flare': // a ragged sunburst, long and short points
      spikes(8, 122, 44, 0.2);
      spikes(8, 84, 40, 0.2 + Math.PI / 8);
      break;
    case 'cross': // an X of two thin blades over a small plus
      spikes(2, 124, 13, Math.PI / 4);
      spikes(2, 124, 13, -Math.PI / 4);
      spikes(4, 62, 12, 0);
      break;
    case 'crescent': // two moons back to back
      for (const side of [1, -1]) {
        ctx.save();
        ctx.scale(side, 1);
        ctx.beginPath();
        ctx.arc(18, 0, 104, -Math.PI / 2, Math.PI / 2);
        ctx.arc(-30, 0, 122, 1.02, -1.02, true);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    case 'flower': // six petals round a heart
      for (let k = 0; k < 6; k++) {
        ctx.save();
        ctx.rotate((k * Math.PI) / 3);
        ctx.beginPath();
        ctx.ellipse(0, -70, 30, 52, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'ripple': // rings spreading, and four drops thrown off them
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.arc(0, 0, 104, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(0, 0, 64, 0, Math.PI * 2);
      ctx.stroke();
      spikes(4, 40, 9, Math.PI / 4);
      break;
    case 'pinwheel': // four swept blades
      for (let k = 0; k < 4; k++) {
        ctx.save();
        ctx.rotate((k * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(60, -20, 122, -64);
        ctx.quadraticCurveTo(70, 26, 0, 30);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    case 'star': // a hard four-pointed star with a diamond set in it
      spikes(4, 124, 22, 0);
      spikes(4, 62, 30, Math.PI / 4);
      break;
  }
  return canvas;
}

/**
 * How a fighter carries their sword between exchanges. Not everyone trails it behind them:
 * the heavy things ride on a shoulder, the quick ones are kept low and pointed at the
 * opponent, and the ones that are really a lamp or a flower are held up in front like one.
 * Only the sword arm changes; the rest of the run is the same for everybody.
 */
export type Carry = 'trail' | 'shoulder' | 'low' | 'upright';
export const CARRY: Record<Carry, Partial<Pose>> = {
  trail: { armR: -0.75, elbowR: 0.25, wrist: 0.5 },
  // Hand in front of the shoulder, the weight lying back over it.
  shoulder: { armR: 0.5, elbowR: 2.2, wrist: 1.3 },
  // A fencer's guard: point forward at the hip.
  low: { armR: 0.7, elbowR: 0.4, wrist: 0.5 },
  // Carried upright ahead of them, the way you carry a candle.
  upright: { armR: 0.9, elbowR: 0.9, wrist: 1.2 },
};
const CARRIED: Record<string, Carry> = {
  bellhammer: 'shoulder', lumba: 'shoulder', 'old-patience': 'shoulder', skillet: 'shoulder', toadstool: 'shoulder', buzzsaw: 'shoulder', snowglobe: 'shoulder',
  quickwater: 'low', barracuda: 'low', hummingbird: 'low', dragonfly: 'low', harpoon: 'low',
  candlewick: 'upright', 'kindly-wren': 'upright', peacock: 'upright', whirligig: 'upright', lighthouse: 'upright',
};
/** A sword not listed goes by its build: heavy on the shoulder, quick held low, the rest trailed. */
export function carryOf(sword: { id: string; weight: number; spin: number }): Carry {
  return CARRIED[sword.id] ?? (sword.weight >= 1.3 ? 'shoulder' : sword.spin >= 6 ? 'low' : 'trail');
}

/**
 * The juggle. Each juggle hit is a crouch under them, eyes up, then a rising cut. The last
 * swing is a batter's: coiled back on the rear leg with the front knee lifted and the blade
 * cocked over the shoulder; then the stride and the blade levelled through them; then the
 * whole body wound round after it.
 */
export const BAT_POSES: Record<'wait' | 'cut' | 'stance' | 'sweep' | 'swing' | 'follow' | 'ready' | 'lunge' | 'dash' | 'skid', Partial<Pose>> = {
  wait: { lean: 0.28, twist: -0.7, armR: -0.75, elbowR: 0.35, wrist: 0.4, armL: 0.9, elbowL: 0.6, legL: 0.95, kneeL: 1.25, legR: -0.3, kneeR: 0.95, bodyY: -19, head: 0.55 },
  cut: { lean: -0.28, twist: 0.75, armR: 2.75, wrist: 0.2, armL: -0.6, legL: 0.3, legR: -0.5, bodyY: 7, head: 0.5 },
  stance: { lean: -0.2, twist: -1.3, armR: 2.6, armRx: 0.9, elbowR: 0.3, wrist: 0, wristX: -1.6, armL: 1.3, armLx: -0.4, elbowL: 1.5, legL: 1.3, kneeL: 1.7, legR: -0.15, kneeR: 0.4, bodyY: -8, headY: 1.3, head: 0.4 },
  // Half-way round: the stride down, the hips opening, the blade flat and out to the side it came from.
  sweep: { lean: 0.05, twist: -0.55, armR: 1.5, armRx: 0.5, elbowR: 0.1, wrist: 0.05, wristX: -1.3, armL: 1.3, armLx: -0.5, elbowL: 1.0, legL: 0.95, kneeL: 0.7, legR: -0.5, kneeR: 0.5, bodyY: -11, headY: 0.9 },
  swing: { lean: 0.25, twist: 0.35, armR: 1.5, elbowR: 0.05, wrist: 0.1, wristX: 0.15, armL: 1.35, armLx: -0.5, elbowL: 0.5, legL: 0.75, kneeL: 0.35, legR: -0.75, kneeR: 0.5, bodyY: -12, headY: -0.1 },
  // The other way to end it: dropped low like a sprinter with the blade back at the hip, then
  // flat out through them with the cut going across, then skidding to a stop past them.
  ready: { lean: 0.62, twist: -0.75, armR: -0.85, elbowR: 0.3, wrist: -0.35, armL: 1.15, elbowL: 0.9, legL: 1.05, kneeL: 1.4, legR: -0.55, kneeR: 1.05, bodyY: -24, head: 0.45 },
  // Off the mark: flat out and low, the blade still trailing at the hip, the free hand reaching.
  lunge: { lean: 0.95, twist: -0.55, armR: -1.0, elbowR: 0.2, wrist: -0.3, armL: 1.0, elbowL: 0.45, legL: 1.25, kneeL: 0.25, legR: -1.15, kneeR: 0.35, bodyY: -18, head: 0.6 },
  dash: { lean: 0.85, twist: 0.9, armR: 1.55, wrist: 0.05, wristX: 0.9, armL: -0.9, elbowL: 0.3, legL: 1.0, kneeL: 0.3, legR: -1.0, kneeR: 0.5, bodyY: -14, head: 0.5 },
  skid: { lean: 0.35, twist: 1.5, armR: 1.2, wrist: 0.3, wristX: 1.5, armL: 0.9, elbowL: 0.7, legL: 0.9, kneeL: 1.0, legR: -0.8, kneeR: 0.4, bodyY: -20, headY: -1.2 },
  follow: { lean: 0.2, twist: 1.7, armR: 1.7, wrist: 0.2, wristX: 1.3, armL: 1.5, armLx: -0.6, elbowL: 0.9, legL: 0.6, kneeL: 0.3, legR: -0.9, kneeR: 0.9, bodyY: -9, headY: -2.0 },
};

// How the swing that ends a juggle is played. It is one movement from the wind-up to the end
// of the follow-through, and the blow lands part-way along it, at the moment the blade is
// moving fastest: a swing that reaches its last pose as it connects looks stopped, not struck.
export const SWING_CONTACT = 0.64; // how far along the whole arc the blow lands
// The dash that can end a juggle instead is three beats: off the mark at once, flat out across
// the ground, and only over the last of the way does the cut come round, slowed, to meet them.
export const DASH_KEYS = [BAT_POSES.ready, BAT_POSES.lunge, BAT_POSES.dash, BAT_POSES.skid];
export const DASH_AT = [0, 0.3, SWING_CONTACT, 1];
const DASH_BURST = 0.6; // how much of the dash is the run, at speed, before the cut is slowed and shot close
const DASH_CUT_IN = 1.6;
export const dashArc = (k: number): number =>
  k < 0.22 ? DASH_AT[1] * (clamp(k, 0, 1) / 0.22) : k < DASH_BURST ? DASH_AT[1] : DASH_AT[1] + (SWING_CONTACT - DASH_AT[1]) * clamp((k - DASH_BURST) / (1 - DASH_BURST), 0, 1) ** DASH_CUT_IN;
const SWING_IN = 2.6; // the wind-up eases in this steeply: slow, then all at once
const SWING_OUT = 0.17; // seconds from the blow to the end of the follow-through
// The body does not move as one piece. The legs and hips go first, the shoulders after
// them, the arm after those, and the blade last, each a little later and faster than the
// one before: how far ahead of the blade each joint runs, in parts of the arc.
const SWING_LEAD: Partial<Record<(typeof POSE_KEYS)[number], number>> = {
  legL: 0.16, legR: 0.16, kneeL: 0.16, kneeR: 0.16, legLx: 0.16, legRx: 0.16, bodyY: 0.14, lean: 0.12, roll: 0.12,
  twist: 0.08, head: 0.06, headY: 0.06, armL: 0.05, armLx: 0.05, elbowL: 0.05, armR: 0.03, armRx: 0.03, elbowR: 0.02,
};

/**
 * A pose somewhere along a run of key poses, each set at a point between 0 and 1. The path
 * through them is curved, not a line from one to the next, so nothing changes speed or
 * direction at a key.
 */
export function alongPoses(out: Pose, keys: readonly Partial<Pose>[], at: readonly number[], arc: number): void {
  for (const key of POSE_KEYS) {
    // Running ahead most in the middle of the swing, and not at all at either end of it.
    const u = clamp(arc + (SWING_LEAD[key] ?? 0) * Math.sin(Math.PI * clamp(arc, 0, 1)), 0, 1);
    let i = 0;
    while (i < at.length - 2 && u > at[i + 1]) i++;
    const v = (k: number) => keys[clamp(k, 0, keys.length - 1)][key] ?? REST[key];
    const slope = (k: number) => {
      const a = Math.max(0, k - 1);
      const b = Math.min(keys.length - 1, k + 1);
      return (v(b) - v(a)) / (at[b] - at[a]);
    };
    const span = at[i + 1] - at[i];
    const t = (u - at[i]) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    out[key] = (2 * t3 - 3 * t2 + 1) * v(i) + (t3 - 2 * t2 + t) * span * slope(i) + (-2 * t3 + 3 * t2) * v(i + 1) + (t3 - t2) * span * slope(i + 1);
  }
}

/** What is shouted when a sword ends a juggle its own way; everyone else gets HOME RUN. */
const FINISH_CALL: Record<string, string> = {
  bellhammer: 'BELL RINGER!', 'old-patience': 'BLADE STORM!', barracuda: 'BREACH!',
};

/** What a sword's level is called: it has three, and the last is not a number. */
export const levelName = (tier: number): string => (tier >= 3 ? 'Awoken' : `Level ${tier}`);

/** How both fighters stand on the versus card: feet planted wide, blade levelled at the other. */
const VS_POSE: Partial<Pose> = { lean: 0.22, twist: -0.35, armR: 1.45, wrist: 0.12, elbowR: 0.1, armL: -0.7, elbowL: 0.9, legL: 0.62, kneeL: 0.55, legR: -0.6, kneeR: 0.1, bodyY: -9, head: 0.08 };
const VS_READY: Partial<Pose> = { lean: 0.3, twist: 0.5, armR: -0.6, wrist: 0.6, armL: 0.5, legL: 0.3, kneeL: 0.5, legR: -0.3, kneeR: 0.4, bodyY: -14 };
// The versus card that opens a fight. The frame is cut in two on a diagonal; each half is one
// fighter's colour with that fighter posed in it, and the halves part to show the stage.
const VS_ANGLE = 0.4; // the cut's slope, radians above level
const VS_SLASH = 0.14; // real seconds: the cut itself is drawn across a black frame...
const VS_SNAP = 0.4; // ...both halves are in and the fighters strike their poses...
const VS_HOLD = 2.3; // ...they hold until here, then the halves part...
const VS_OPEN = 0.45; // ...over this long, and the fight is already moving behind them
const VS_PART = 1500; // how far each half travels to clear the frame
/** When the card's three sounds fall, in real seconds from the start of a fight. */
export const VS_CUES = { slash: 0, slam: VS_SNAP, open: VS_HOLD };
const VERSUS = {
  uniforms: {
    tA: { value: null as THREE.Texture | null },
    tB: { value: null as THREE.Texture | null },
    colA: { value: new THREE.Color() },
    colB: { value: new THREE.Color() },
    time: { value: 0 },
    slash: { value: 0 }, // 0 to 1: the cut drawn across
    enter: { value: 0 }, // 0 to 1: the halves sliding in
    slide: { value: 0 }, // 1 to 0: how far the fighters still have to come
    part: { value: 0 }, // 0 to 1: the halves parting
    flash: { value: 0 },
    atA: { value: new THREE.Vector2() },
    atB: { value: new THREE.Vector2() },
    // The two swords, each drawn alone and large, and where each lies in its half.
    tSwA: { value: null as THREE.Texture | null },
    tSwB: { value: null as THREE.Texture | null },
    swA: { value: new THREE.Vector2() },
    swB: { value: new THREE.Vector2() },
    glint: { value: 0 }, // 0 to 1: a streak of light running the length of each blade, once
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tA;
    uniform sampler2D tB;
    uniform sampler2D tSwA;
    uniform sampler2D tSwB;
    uniform vec3 colA;
    uniform vec3 colB;
    uniform float time;
    uniform float slash;
    uniform float enter;
    uniform float slide;
    uniform float part;
    uniform float flash;
    uniform float glint;
    uniform vec2 atA;
    uniform vec2 atB;
    uniform vec2 swA;
    uniform vec2 swB;
    varying vec2 vUv;
    const vec2 RES = vec2(${WIDTH}.0, ${HEIGHT}.0);
    const vec2 U = vec2(${Math.cos(VS_ANGLE).toFixed(5)}, ${Math.sin(VS_ANGLE).toFixed(5)});
    const vec2 N = vec2(${(-Math.sin(VS_ANGLE)).toFixed(5)}, ${Math.cos(VS_ANGLE).toFixed(5)});
    const vec3 INK = vec3(0.012, 0.009, 0.02);

    float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
    float grain(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

    vec4 pic(sampler2D t, vec2 px) {
      vec2 uv = px / RES + 0.5;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
      return texture2D(t, uv);
    }

    // One half: dark, lit in its own colour along the cut and falling away to near black at
    // the far edge, with a few thin streaks running along the cut and a little grain.
    vec3 ground(vec3 col, vec2 p, float d, float dir) {
      float near = exp(-d / 340.0);
      vec3 c = mix(col * 0.06 + vec3(0.012, 0.01, 0.02), col * 0.6, near);
      c += col * 0.5 * exp(-d / 60.0);
      float along = dot(p, U);
      float lane = floor(dot(p, N) / 13.0);
      float r = hash(lane);
      float s = fract(along / (900.0 + 1400.0 * r) + r * 9.0 - dir * time * (0.35 + 0.9 * r));
      float streak = step(0.8, r) * smoothstep(0.0, 0.03, s) * smoothstep(0.5, 0.06, s);
      c += col * streak * 0.2 * (0.35 + near);
      c += (grain(p + fract(time) * 91.0) - 0.5) * 0.03;
      vec2 q = p / (RES * 0.5);
      return c * (1.0 - 0.22 * dot(q, q));
    }

    // The sword, large: its glow in the half's colour, a shadow under it, the blade itself,
    // and once a streak of light running its length.
    vec3 blade(sampler2D t, vec3 base, vec3 col, vec2 px) {
      float halo = 0.0;
      for (int k = 0; k < 12; k++) {
        float a = float(k) * 0.5236;
        vec2 o = vec2(cos(a), sin(a));
        halo += pic(t, px + o * 38.0).a + pic(t, px + o * 18.0).a;
      }
      base += col * (halo / 24.0) * 0.85;
      base = mix(base, INK, pic(t, px - vec2(20.0, -24.0)).a * 0.5);
      vec4 f = pic(t, px);
      vec3 lit = f.rgb / max(f.a, 0.001);
      float run = dot(px, U) - mix(-760.0, 760.0, glint);
      lit += vec3(1.0) * exp(-run * run / 5200.0) * 0.75 * step(0.001, glint) * step(glint, 0.999);
      return mix(base, lit, f.a);
    }

    // A fighter over its half: a shadow, a thin ink outline, then the figure itself.
    vec3 figure(sampler2D t, vec3 base, vec3 col, vec2 px) {
      base = mix(base, INK, pic(t, px - vec2(16.0, -18.0)).a * 0.55);
      float ring = 0.0;
      for (int k = 0; k < 8; k++) {
        float a = float(k) * 0.7854;
        ring = max(ring, pic(t, px + vec2(cos(a), sin(a)) * 4.5).a);
      }
      base = mix(base, INK, ring);
      vec4 f = pic(t, px);
      return mix(base, f.rgb / max(f.a, 0.001), f.a);
    }

    void main() {
      vec2 p = vUv * RES - RES * 0.5;
      float d0 = dot(p, N);
      float gap = part * ${VS_PART}.0;
      float along = dot(p, U);
      vec3 c = INK;
      vec3 own = vec3(0.0);
      float alpha = 1.0;
      float dA = d0 - gap;
      float dB = -d0 - gap;
      if (dA > 0.0) {
        vec2 q = p - N * gap;
        own = colA;
        // The upper half comes in from the left, the lower from the right.
        if (along < mix(-1300.0, 1300.0, enter)) {
          c = ground(colA, q, dA, 1.0);
          c = blade(tSwA, c, colA, q - swA + U * slide * 1500.0);
          c = figure(tA, c, colA, q - atA + U * slide * 900.0);
        }
      } else if (dB > 0.0) {
        vec2 q = p + N * gap;
        own = colB;
        if (along > mix(1300.0, -1300.0, enter)) {
          c = ground(colB, q, dB, -1.0);
          c = blade(tSwB, c, colB, q - swB - U * slide * 1500.0);
          c = figure(tB, c, colB, q - atB - U * slide * 900.0);
        }
      } else {
        alpha = 0.0;
      }
      // The cut: a thin white line with each half's colour burning off its own side of it.
      float edge = min(abs(dA), abs(dB));
      float drawn = step(along, mix(-1300.0, 1300.0, slash));
      if (alpha > 0.0) {
        c += (own * 1.2 + 0.25) * exp(-edge / 10.0) * drawn;
        c = mix(c, vec3(1.0), step(edge, 4.0) * drawn);
      }
      c = mix(c, vec3(1.0), flash);
      gl_FragColor = vec4(c, alpha);
      #include <colorspace_fragment>
    }`,
};

// Turning a blow back on the ground. The fight is slowed to a crawl for the close-up, so these are short in fight time.
const PARRY_HOLD = 0.035; // the catch is held this long
const PARRY_POSE = 0.3; // and the shove is over by here
/** The catch: square on, knees bent, the sword a bar across the body in both hands. */
const PARRY_CATCH: Partial<Pose> = { lean: -0.12, twist: 0, armR: 1.5, elbowR: 0.5, wrist: 0, wristX: 1.5, armL: 1.5, elbowL: 0.5, legL: 0.35, legR: 0.35, legLx: 0.5, legRx: 0.5, kneeL: 0.55, kneeR: 0.55, bodyY: -14, head: 0.1 };
/** The shove: weight thrown forward off the back foot, the sword arm driven out and across, the free arm flung back. */
const PARRY_SHOVE: Partial<Pose> = { lean: 0.42, twist: 0.9, armR: 1.55, elbowR: 0.1, wrist: 0.5, wristX: 0.5, armL: -0.7, elbowL: 0.3, legL: 0.9, kneeL: 0.9, legR: -0.6, kneeR: 0.2, bodyY: -12, head: 0.2 };
/** Arts whose sword points at the target: aimed into the air, the arm follows. */
const AIMED = new Set<Element>(['fire', 'stone', 'mark', 'tether', 'boomerang', 'flurry', 'beam', 'log']);
const NEWER = new Set<Element>(['counter', 'install', 'rekka', 'reflect', 'trap', 'mark', 'summon', 'tether', 'boomerang', 'field', 'flurry', 'beam']);
type ArtPose = { gather: Partial<Pose>; strike: Partial<Pose> };
/** The pose for every kind of art. The newer kinds have their own below. */
export const ART_POSES: Record<Element, ArtPose> = {
  ...OWN_POSES,
  // The guard: side-on, sword held upright before the body, free hand behind the blade.
  counter: {
    gather: { lean: 0.2, twist: -0.8, armR: 0.4, elbowR: 0.6, armL: 0.5, legL: 0.5, kneeL: 0.6, legR: -0.4, kneeR: 0.5, bodyY: -8 },
    strike: { lean: -0.05, twist: 0.9, armR: 1.3, elbowR: 0.9, wrist: 0.9, armL: 1.5, elbowL: 1.1, legL: 0.5, kneeL: 0.7, legR: -0.5, kneeR: 0.5, bodyY: -10, headY: -0.6 },
  },
  // Taking it on: hunched in, then thrown open, chest out, arms low and wide, head back.
  install: {
    gather: { lean: 0.7, armR: 0.9, elbowR: 1.6, armL: 0.9, elbowL: 1.6, legL: 0.6, kneeL: 1.1, legR: 0.6, kneeR: 1.1, bodyY: -16, head: -0.4 },
    strike: { lean: -0.3, armR: 0.5, armRx: 0.9, wrist: 0.6, armL: 0.5, armLx: 0.9, legL: 0.2, legR: 0.2, legLx: 0.4, legRx: 0.4, bodyY: 4, head: 0.5 },
  },
  // Set to run: low over the front knee, sword held back along the forearm.
  rekka: {
    gather: { lean: -0.1, twist: 0.5, armR: 2.2, elbowR: 0.6, armL: 0.4, legL: 0.2, legR: -0.2, bodyY: 4 },
    strike: { lean: 0.75, twist: -0.3, armR: -0.6, elbowR: 0.3, wrist: -0.8, armL: 1.2, elbowL: 0.8, legL: 1.2, kneeL: 1.5, legR: -0.6, kneeR: 0.6, bodyY: -22, head: 0.4 },
  },
  // The turning guard: sword flat across the body in both hands, like a bar.
  reflect: {
    gather: { lean: 0.2, twist: -0.6, armR: 0.3, wrist: 0.4, armL: 0.4, legL: 0.4, kneeL: 0.5, legR: -0.4, kneeR: 0.4, bodyY: -8 },
    strike: { lean: 0, twist: 0, armR: 1.5, elbowR: 0.3, wrist: 0, wristX: 1.5, armL: 1.5, elbowL: 0.3, legL: 0.3, legR: 0.3, legLx: 0.45, legRx: 0.45, kneeL: 0.4, kneeR: 0.4, bodyY: -10 },
  },
  // Planting: down on one knee, free hand flat to the ground, sword laid back over the shoulder.
  trap: {
    gather: { lean: -0.1, armR: 2.4, armL: 2.0, legL: 0.3, legR: -0.3, bodyY: 4 },
    strike: { lean: 0.6, twist: 0.3, armR: 3.3, elbowR: 0.6, wrist: 0.4, armL: 1.0, legL: 1.5, kneeL: 1.7, legR: -0.1, kneeR: 1.5, bodyY: -36, head: 0.2 },
  },
  // The jab: drawn back, then a long straight thrust with the free arm flung behind.
  mark: {
    gather: { lean: 0.1, twist: -1.1, armR: 0.6, elbowR: 1.7, wrist: 0, armL: 1.2, legL: 0.4, kneeL: 0.5, legR: -0.5, kneeR: 0.4, bodyY: -8 },
    strike: { lean: 0.5, twist: 0.8, armR: 1.57, wrist: 0, armL: -1.0, legL: 1.0, kneeL: 1.0, legR: -0.7, bodyY: -18 },
  },
  // Calling: head bowed over the sword, then both arms lifted wide to the sky.
  summon: {
    gather: { lean: 0.4, armR: 1.2, elbowR: 1.2, armL: 1.2, elbowL: 1.2, legL: 0.2, legR: -0.2, bodyY: -4, head: -0.5 },
    strike: { lean: -0.2, armR: 2.7, armRx: 0.7, wrist: 0, armL: 2.7, armLx: 0.7, legL: 0.15, legR: -0.15, bodyY: 6, head: 0.4 },
  },
  // The cast: arm right back over the shoulder, then the whole body thrown forward after the line.
  tether: {
    gather: { lean: -0.3, twist: -0.9, armR: 3.5, elbowR: 0.8, armL: 1.3, legL: 0.5, kneeL: 0.3, legR: -0.5, kneeR: 0.6, bodyY: -6 },
    strike: { lean: 0.6, twist: 1.0, armR: 1.4, wrist: 0, armL: -0.7, legL: 1.0, kneeL: 1.0, legR: -0.7, bodyY: -18, head: 0.2 },
  },
  // The throw: wound right round to the back, then released side-arm, arm out flat.
  boomerang: {
    gather: { lean: 0.2, twist: -1.6, armR: 1.4, armRx: -0.3, elbowR: 1.0, armL: 1.3, armLx: 0.5, legL: 0.6, kneeL: 0.8, legR: -0.4, kneeR: 0.5, bodyY: -12 },
    strike: { lean: 0.3, twist: 1.4, armR: 1.5, armRx: 1.0, wrist: 0, armL: 0.3, armLx: 0.6, legL: 0.9, kneeL: 0.9, legR: -0.6, bodyY: -16 },
  },
  // Changing the weather: sword lifted in one hand, then driven point-first into the ground.
  field: {
    gather: { lean: -0.2, armR: 3.0, armL: 0.6, armLx: 0.6, legL: 0.2, legR: -0.2, bodyY: 6, head: 0.4 },
    strike: { lean: 0.35, armR: 2.2, elbowR: 0.2, wrist: -2.0, armL: 2.0, elbowL: 0.3, legL: 0.5, legR: 0.5, legLx: 0.5, legRx: 0.5, kneeL: 0.9, kneeR: 0.9, bodyY: -22, head: -0.2 },
  },
  // Gathering: coiled tight around the sword hand, point levelled at the opponent, trembling.
  flurry: {
    gather: { lean: 0.2, twist: -0.7, armR: 0.3, elbowR: 0.8, armL: 0.6, legL: 0.5, kneeL: 0.6, legR: -0.4, kneeR: 0.5, bodyY: -8 },
    strike: { lean: 0.45, twist: -1.2, armR: 0.5, elbowR: 1.7, wrist: -0.6, armL: 1.5, elbowL: 0.2, legL: 0.95, kneeL: 1.25, legR: -0.25, kneeR: 0.95, bodyY: -17, head: 0.2 },
  },
  // Bracing for the beam: feet wide, sword held out level in both hands at arm's length.
  beam: {
    gather: { lean: 0.3, twist: -0.5, armR: 0.4, elbowR: 1.0, armL: 0.6, elbowL: 1.0, legL: 0.4, kneeL: 0.6, legR: -0.4, kneeR: 0.5, bodyY: -10 },
    strike: { lean: -0.15, twist: 0, armR: 1.57, wrist: 0, armL: 1.57, armLx: -0.15, legL: 0.6, kneeL: 0.5, legR: -0.6, kneeR: 0.2, legLx: 0.3, legRx: 0.3, bodyY: -12, head: 0.05 },
  },
};
const ATTACK_DAMP = 46; // ordinary attacks overshoot less than the art pose does
const POSE_SPRING = 1500; // stiffness of the snap into the pose
const POSE_DAMP = 34; // low enough to overshoot once, high enough not to wobble
/** The colour of a sword at a given heat: cold blue, then violet, orange, and near white when it is about to wake. */
function heatColour(k: number): string {
  const stops: [number, number, number][] = [[80, 120, 255], [190, 110, 255], [255, 140, 50], [255, 236, 170]];
  const t = Math.max(0, Math.min(0.999, k)) * (stops.length - 1);
  const a = stops[Math.floor(t)];
  const b = stops[Math.floor(t) + 1];
  const mix = (x: number, y: number) => Math.round(x + (y - x) * (t % 1));
  return `rgb(${mix(a[0], b[0])}, ${mix(a[1], b[1])}, ${mix(a[2], b[2])})`;
}

/**
 * Where each relic is worn. A relic is not carried in a pocket: it goes on the body, where
 * it can be seen. Each names the part of the fighter it is fixed to, where on that part
 * (forward, up, to the fighter's right), how it is turned, and how big it is.
 */
type Wear = { on: 'head' | 'upper' | 'armL' | 'elbowL' | 'elbowR' | 'kneeL' | 'kneeR'; at: [number, number, number]; turn?: [number, number, number]; size: number };
const WORN: Record<string, Wear> = {
  phoenix: { on: 'head', at: [-12, 52, 10], turn: [0.3, 0, -0.35], size: 46 }, // a plume behind the hat
  tiny: { on: 'head', at: [0, 50, 0], size: 30 }, // perched on top
  ghost: { on: 'head', at: [2, 22, -23], turn: [0, Math.PI / 2, 0], size: 28 }, // pushed round to the side of the head
  redmask: { on: 'head', at: [20, 19, 0], size: 30 }, // over the face
  skull: { on: 'head', at: [-4, 22, 23], turn: [0, Math.PI / 2, 0], size: 22 },
  homing: { on: 'head', at: [20, 30, 0], size: 14 }, // a third eye
  giant: { on: 'upper', at: [15, 12, 0], size: 46 }, // the buckle, front and centre
  leech: { on: 'upper', at: [14, 36, 0], size: 24 }, // hung at the throat
  frostaura: { on: 'upper', at: [14, 28, 6], size: 22 }, // over the heart
  glass: { on: 'upper', at: [14, 28, -6], size: 20 },
  frost: { on: 'upper', at: [14, 22, 8], size: 14 },
  bramble: { on: 'upper', at: [-15, 26, 0], size: 52 }, // across the back
  stormjar: { on: 'upper', at: [-19, 30, 8], size: 36 }, // slung on the back
  powderkeg: { on: 'upper', at: [-20, 24, -8], size: 34 },
  behemoth: { on: 'upper', at: [-20, 30, 0], size: 40 },
  burning: { on: 'upper', at: [-16, 34, 14], turn: [0.5, 0, 0], size: 46 },
  missile: { on: 'upper', at: [-6, 56, 22], turn: [0, 0, -0.4], size: 40 }, // on the shoulder, ready
  moonshard: { on: 'upper', at: [-4, 66, -32], size: 28 }, // floating over the other shoulder
  sticky: { on: 'upper', at: [0, 50, -24], size: 20 },
  nova: { on: 'upper', at: [6, 6, -26], size: 20 }, // a bottle at the hip
  hook: { on: 'upper', at: [4, 4, 26], size: 26 },
  twin: { on: 'upper', at: [-2, 60, 30], size: 20 },
  ricochet: { on: 'upper', at: [-18, 20, 14], turn: [0.6, 0, 0], size: 30 },
  aftershock: { on: 'upper', at: [8, 6, 24], size: 22 },
  fireband: { on: 'elbowL', at: [0, -32, 0], size: 16 }, // rings, on the free hand
  iceband: { on: 'elbowL', at: [0, -24, 0], size: 16 },
  spellblade: { on: 'elbowR', at: [0, -24, 0], size: 14 },
  knuckle: { on: 'elbowL', at: [4, -34, 0], size: 20 },
  emberboots: { on: 'kneeL', at: [6, -24, 0], size: 26 }, // on the feet; the right boot is added too
  leechX: { on: 'upper', at: [0, 0, 0], size: 0 },
};

/** What to call an attack on the card, from what its owner is doing. */
const ATTACK_NAME: Partial<Record<string, string>> = {
  slash: 'the lunge', light: 'the light cut', heavy: 'the heavy swing', charge: 'the slash wave', aoe: 'the burst', sig: 'the art',
};
const EDGE = 16; // clear margin at the left and right of a text panel
// The card at the bottom of the frame that says what was just picked up, or what a sword
// has just become: the thing itself turning slowly, its name, and what it does.
const CARD_W = 508;
const CARD_H = 196;
const CARD_Y = 152; // its middle, from the bottom of the frame: low, where the fight seldom is
const CARD_HOLD = 3.6; // real seconds it stays, slide in and out included
const NOTICE_HOLD = 3.2; // real seconds a pickup's description stays up, fade included
const POSE_AT = 0.3; // how far through the flourish the pose is struck
const ART_WAIT = 0.14; // real seconds of flourish before the camera moves
const ART_HOLD = 0.7; // real seconds the close shot holds for a basic art...
const ART_HOLD_ULT = 1.25; // ...and for an ultimate
const ART_SLOW = 0.2; // how fast the fight runs meanwhile
// The two bars are cut on a slant, both leaning the same way like two backslashes, but not
// parallel: heights of each edge at the left and right of the frame.
// The grade: the last thing done to the picture before it is put on screen. Shadows are
// pushed one way and highlights the other (cool and warm by day), colour is lifted a
// little, contrast is added about middle grey, and the corners are let fall off.
// How the picture's range is folded into the screen's. Darks and middles pass straight
// through; brights bend over a long shoulder, each colour on its own, so what the sun
// hits goes toward clean white instead of a flat clipped patch, and the shade keeps its colour.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  'vec3 CustomToneMapping( vec3 color ) { return color; }',
  `vec3 CustomToneMapping( vec3 color ) {
    vec3 x = max(color, 0.0) * toneMappingExposure;
    return x / pow(pow(x, vec3(3.0)) + 1.0, vec3(1.0 / 3.0));
  }`,
);
const GRADE = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    low: { value: new THREE.Vector3(0.94, 0.98, 1.06) }, high: { value: new THREE.Vector3(1.03, 1.02, 0.98) },
    sat: { value: 1.05 }, contrast: { value: 1.06 }, vig: { value: 0.3 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 low; uniform vec3 high; uniform float sat; uniform float contrast; uniform float vig; varying vec2 vUv;
    void main() {
      vec3 c = max(texture2D(tDiffuse, vUv).rgb, 0.0);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(low, high, smoothstep(0.04, 0.7, l));
      // Colour: dull things are lifted more than things that are already vivid, so nothing goes garish.
      float spread = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c = mix(vec3(l), c, sat + 0.22 * (1.0 - clamp(spread / max(l, 0.05), 0.0, 1.0)));
      // Deep shade gives up some of its colour to the shade's own tint.
      float deep = smoothstep(0.2, 0.015, l) * 0.3;
      c = mix(c, l * low * 1.08, deep);
      c = 0.18 * pow(max(c, 0.0) / 0.18 + 1e-5, vec3(contrast));
      // The corners fall off, but only where the picture is not bright: a lit sky or a flash stays whole.
      vec2 d = (vUv - 0.5) * vec2(0.8, 1.0);
      c *= 1.0 - vig * smoothstep(0.3, 0.86, length(d)) * (1.0 - 0.75 * clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0));
      gl_FragColor = vec4(c, 1.0);
    }`,
};
/** Shadows and highlights for each hour: [low, high, saturation, contrast]. */
const GRADES: Record<string, [[number, number, number], [number, number, number], number, number]> = {
  dawn: [[0.93, 0.96, 1.07], [1.06, 1.0, 0.96], 1.04, 1.05],
  midday: [[0.94, 0.98, 1.07], [1.03, 1.01, 0.97], 1.1, 1.1],
  'golden hour': [[0.92, 0.94, 1.08], [1.07, 1.01, 0.93], 1.04, 1.07],
  dusk: [[0.9, 0.92, 1.1], [1.08, 0.98, 0.95], 1.05, 1.08],
  night: [[0.88, 0.94, 1.12], [0.96, 1.0, 1.08], 1.04, 1.1],
  overcast: [[0.98, 0.99, 1.02], [1.0, 1.0, 1.0], 0.96, 1.03],
};
// Every cut-in, the first as much as the repeats: no bars. The frame above and below a slanted
// band through the fighter goes soft and darker, the way a tilt-shift lens leaves one strip sharp.
const TILT = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, amt: { value: 0 }, px: { value: new THREE.Vector2(1 / 1080, 1 / 1920) }, at: { value: new THREE.Vector2(0.5, 0.53) }, along: { value: new THREE.Vector2(0.966, -0.258) }, band: { value: 0.15 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float amt; uniform vec2 px; uniform vec2 at; uniform vec2 along; uniform float band; varying vec2 vUv;
    void main() {
      // Distance from the sharp band: a strip through 'at' running along 'along', measured in screen heights.
      vec2 q = (vUv - at) * vec2(0.5625, 1.0);
      float k = smoothstep(band, band + 0.27, abs(q.x * along.y - q.y * along.x)) * amt;
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (k > 0.002) {
        float w = 1.0;
        for (int i = 0; i < 28; i++) {
          float a = float(i) * 2.39996;
          float r = sqrt((float(i) + 0.5) / 28.0) * 24.0 * k;
          c += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * r * px).rgb;
          w += 1.0;
        }
        c /= w;
      }
      gl_FragColor = vec4(c * (1.0 - 0.5 * k), 1.0);
    }`,
};
const ART_TOP: [number, number] = [1690, 1400];
const ART_BOTTOM: [number, number] = [560, 400];
const TINT_GLASS = new THREE.Color(1.35, 1.05, 1.5);
const TINT_RAGE = new THREE.Color(1.7, 0.6, 0.55);
const TINT_BURN = new THREE.Color(1.5, 0.78, 0.45);
const TINT_CHILL = new THREE.Color(0.6, 0.92, 1.5);
const FIRE = 0xff7a1f;
const FROST = 0xa8e4ff;
const LEAF = 0x58d868;
const WAKE = 0xc77dff; // awakening orbs
const PETAL = 0xff9ac8;
/** A colour for each modifier, for the motes that stream off a sword that holds it. */
/** The colour a relic's name is written in, by how rare it is. */
const RARITY_COLOUR = { common: 0xd5dbe3, rare: 0x58b0ff, epic: 0xc77dff, legendary: 0xffa62b } as const;
// The air dodge: pulled in tight for the turn, then thrown open at the end of it.
const DODGE_TUCK: Partial<Pose> = { armR: 1.9, wrist: 1.1, armL: 1.9, elbowR: 0.9, elbowL: 0.9, legL: 1.5, kneeL: 1.6, legR: 1.3, kneeR: 1.7, head: -0.3 };
const DODGE_OPEN: Partial<Pose> = { armR: 2.5, armRx: 1.0, wrist: 0.2, armL: 2.4, armLx: 1.0, elbowR: 0, elbowL: 0, legL: 0.9, kneeL: 0.3, legLx: 0.35, legR: -0.7, kneeR: 0.6, legRx: 0.35, head: 0.2 };
const HUD_CHUNK = 0.6; // seconds a piece knocked out of the health bar takes to drop away
const HUD_LOW = 30; // health under which the bar pulses red
const MOD_WAVE_HOP = 0.15; // seconds one letter of a relic's name takes to hop when the relic goes off
const MOD_WAVE_LAG = 0.018; // and how long after the letter before it
const WORN_SCALE = 1.9; // worn relics are drawn this much bigger than their place says: they have to read at fight distance
const WORN_MIN = 34; // and none smaller than this
const WORN_GLOW = 1.3; // how bright a worn relic is at rest: just over the bloom's threshold
const WORN_POP = 0.45; // seconds a worn relic swells and flashes for when it goes off or is first put on
const rarityColour = (id: string): number => (id in MODS ? RARITY_COLOUR[rarityOf(id as ModId)] : CREAM);
const MOD_COLOUR: Record<string, number> = {
  twin: 0xfff2a8, homing: 0xff7ad8, ricochet: 0x9affc8, wide: 0xffc04a, quickdraw: 0xffffff, spellblade: 0xb48aff,
  crosscut: 0x8ad8ff, aftershock: 0xffa04a, burning: FIRE, frost: FROST, leech: 0x7aff7a, lucky: GOLD, keen: 0xffffff,
  weighted: 0xb0b8c4, skyward: 0x9ad0ff, hungry: 0xff5a7a, mirror: 0xd8f4ff, glass: 0xff4ad8,
  phoenix: 0xff8a2a, giant: 0xd8a86a, tiny: 0x9affd8, bramble: 0x6ab84a, moonshard: 0xd0c8ff, stormjar: 0xffe14a,
  emberboots: 0xff5a1a, powderkeg: 0xff4a3a, knuckle: 0xc8ccd8, redmask: 0xff3a3a, skull: 0xb8a0d8, lodestone: 0x8ab8ff, idol: 0xffd24a,
  missile: 0xff9a3a, ghost: 0xe8e4ff, frostaura: 0x8ad8ff, nova: 0xff5a8a, behemoth: 0xffc84a, sticky: 0xb8e04a, fireband: 0xff6a1a, iceband: 0x6ac8ff, hook: 0xc8a08a,
};
const TRAIL_N = 14;
const PATH_N = 40;
const TAIL_SEG = 24; // length of one link in a headband tail

/** One streamer: a chain of links that follows the back of the head. */
interface Tail {
  side: number;
  meshes: THREE.Mesh[];
  pts: Float32Array;
  init: boolean;
}
const ROCKS = 200;
const EARTH = [0x6b4a32, 0x7d5a3c, 0x5c4029, 0x4f7a3a];
const HEMI = 1.35;
const SUN = 2.5;

/** The colour highlights are given in place of pure white: a warm cream. */
const HOT = 0xffd6a0;
/** The two fixed colours of an impact frame: ink and paper. */

/** How long each drawing of an impact cut is held, in real seconds: three frames, as on film shot "on threes". */
/** The hit counter's colours, light at the top of each letter and deep at the foot, and its praise, by count. */
const COMBO_TIERS = [
  { from: 2, top: '#ffffff', low: '#b9c4e6', word: '' },
  { from: 5, top: '#bfe0ff', low: '#3d6bff', word: '' },
  { from: 8, top: '#ffe98a', low: '#ff8a1c', word: 'FEVER!' },
  { from: 12, top: '#ffc0a8', low: '#ff2d3d', word: 'BLAZING!' },
  { from: 16, top: '#ffd9f4', low: '#e11fd0', word: 'UNSTOPPABLE!' },
];
const CUT_HOLD = 1 / 24; // drawings change at film rate, whatever the screen's
// Which drawings a hit gets (see TORN). Only the first three kinds are flashes.
const CUT_LIGHT = [3];
const CUT_MID = [1, 2, 3];
const CUT_BIG = [0, 1, 2, 3, 3];
// The swing that ends a juggle is the one place the starkest drawing is held, and its
// pacing is deliberately uneven: a held drawing only reads as a hit if what follows it is
// quick. So the black frame with the two figures cut out of it sits for five drawings, the
// blow itself, held; then its negative and the cut-out again go by faster each time; then
// the ink panel and the bridge back to colour let it go.
const CUT_HOMER = [0, 0, 0, 0, 0, 2, 0, 0, 2, 0, 1, 1, 3, 3];
// The midair followup has two runs of drawings. The first is the instant before the leap:
// the fighter cut out of a black frame, outlined, once and again as its negative. The second
// is the blow in the air, as long as the swing that ends a juggle.
const CUT_TAKEOFF = [0, 0, 2];
const CUT_MIDAIR = [0, 2, 3]; // three drawings and out: the swing itself is the thing to see
// The charged heavy swing, by how far it was charged. A plain one has no drawings at all. The
// second level gets a short run. The third is the biggest thing in the fight and is played
// in stages: the black frame held on the blow, then held again longer as its negative, a
// rattle between the two that speeds up, the ink panel, and a long bridge back to colour.
const CUT_SMASH: number[][] = [
  [],
  [0, 0, 0, 2, 0, 3, 3],
  [0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 2, 2, 0, 0, 2, 0, 2, 0, 1, 1, 1, 1, 3, 3, 3, 3],
];
const FLASHES_A_SECOND = 3; // past this, a hit gets the bridge frame only

/**
 * Impact frames. Four drawings, all cut from the frame as it stood so the stage never drops
 * out from under the eye:
 *   0  the opener for the biggest hits: the world black, the fighters and the hit's effects flat
 *      white, the one struck in a flat colour
 *   1  the ink frame: the picture as a manga panel. Its tones are sorted into black, two weights
 *      of screentone and white paper, the fighters get an ink outline, and focus lines and a
 *      star burst run out from the point of impact
 *   2  the ink frame inverted, its edges split into colour
 *   3  the bridge back: the real colours again, a little drained, split at the edges, under
 *      white focus lines. It is not a flash, so light hits may use it alone
 * `tWho` and `tHit` are the two fighters drawn alone, and `tFx` the effects drawn alone on black.
 */
const TORN = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tWho: { value: null as THREE.Texture | null },
    tHit: { value: null as THREE.Texture | null },
    tFx: { value: null as THREE.Texture | null },
    mode: { value: 0 },
    accent: { value: new THREE.Color(0xff3020) },
    centre: { value: new THREE.Vector2(0.5, 0.5) },
    heavy: { value: 0 },
    seed: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform sampler2D tWho; uniform sampler2D tHit; uniform sampler2D tFx;
    uniform float mode; uniform vec3 accent; uniform vec2 centre; uniform float heavy; uniform float seed;
    varying vec2 vUv;
    const vec3 W = vec3(1.0, 0.985, 0.95);
    const vec3 B = vec3(0.015, 0.012, 0.02);
    const vec2 PX = vec2(1.0 / 1080.0, 1.0 / 1920.0);
    float mean;
    float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
    float hash(float n) { return fract(sin(n * 91.345 + seed) * 43758.5453); }
    // Lines running in toward the centre: thin wedges that stop some way short of it.
    float rays(float a, float r, float n, float fill, float from) {
      float u = a / 6.2832 * n; float id = floor(u);
      float wide = fill * (0.35 + 0.65 * hash(id + n));
      return step(abs(fract(u) - 0.5), wide * 0.5) * smoothstep(from, from + 0.25 + hash(id * 1.7 + n) * 0.35, r);
    }
    float focus(vec2 uv, float from) {
      vec2 p = (uv - centre) * vec2(0.5625, 1.0);
      float r = length(p); float a = atan(p.y, p.x) + 3.1416;
      return max(rays(a, r, 150.0, 0.5, from), rays(a, r, 61.0, 0.35, from + 0.08));
    }
    float dots(vec2 uv, float tone) {
      vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * (uv / PX) / 9.0;
      return step(length(fract(q) - 0.5), sqrt(tone) * 0.6);
    }
    // The ink frame, as how much ink there is at a point: 1 is black.
    float ink(vec2 uv) {
      float l = luma(texture2D(tDiffuse, uv).rgb) / max(0.08, mean * 2.0);
      float v = l < 0.2 ? 1.0 : l < 0.42 ? dots(uv, 0.62) : l < 0.72 ? dots(uv, 0.2) : 0.0;
      float who = texture2D(tWho, uv).a; float hit = texture2D(tHit, uv).a;
      float body = max(who, hit);
      // Fighters stay light inside a firm outline, so they read against the toned ground.
      float ring = 0.0;
      for (int k = 0; k < 8; k++) { float t = float(k) * 0.7854; vec2 o = vec2(cos(t), sin(t)) * PX * 5.0; ring = max(ring, max(texture2D(tWho, uv + o).a, texture2D(tHit, uv + o).a)); }
      if (body > 0.5) v = l < 0.3 ? 1.0 : 0.0;
      v = max(v, step(0.5, ring) * (1.0 - step(0.5, body)));
      v = max(v, focus(uv, mix(0.2, 0.25, heavy)));
      // A star of clear paper at the impact, edged in ink.
      vec2 p = (uv - centre) * vec2(0.5625, 1.0); float r = length(p); float a = atan(p.y, p.x);
      float spikes = 11.0 + 5.0 * heavy;
      float star = mix(0.05, 0.085, heavy) * (0.55 + 0.45 * pow(abs(sin(a * spikes * 0.5 + seed)), 0.6));
      if (body < 0.5) { v = mix(v, 1.0, step(r, star + 0.006)); v = mix(v, 0.0, step(r, star)); }
      v = mix(v, 0.0, smoothstep(0.16, 0.3, luma(texture2D(tFx, uv).rgb)));
      return v;
    }
    void main() {
      mean = 0.0;
      for (int i = 0; i < 5; i++) for (int j = 0; j < 5; j++) mean += luma(texture2D(tDiffuse, vec2(0.1 + 0.2 * float(i), 0.1 + 0.2 * float(j))).rgb);
      mean /= 25.0;
      float hit = texture2D(tHit, vUv).a;
      vec2 p = (vUv - centre) * vec2(0.5625, 1.0);
      float r = length(p);
      vec2 dir = r > 0.0 ? (vUv - centre) / r : vec2(0.0);
      vec3 c;
      if (mode < 0.5) {
        float who = texture2D(tWho, vUv).a;
        float fx = smoothstep(0.16, 0.3, luma(texture2D(tFx, vUv).rgb));
        c = mix(B, W, max(fx, step(0.5, who)));
        // A black line round both figures, so they still read where the effects behind them are white too.
        float near = 0.0;
        for (int k = 0; k < 8; k++) {
          float ang = float(k) * 0.7854;
          vec2 o = vec2(cos(ang), sin(ang)) * vec2(7.0 / ${WIDTH}.0, 7.0 / ${HEIGHT}.0);
          near = max(near, max(texture2D(tWho, vUv + o).a, texture2D(tHit, vUv + o).a));
        }
        if (near > 0.5 && who < 0.5 && hit < 0.5) c = B;
        if (hit > 0.5) c = accent;
      } else if (mode < 1.5) {
        c = mix(W, B, ink(vUv));
        if (hit > 0.5 && c.r > 0.5) c = mix(W, accent, 0.85);
      } else if (mode < 2.5) {
        vec2 d = dir * (0.003 + 0.004 * heavy) * smoothstep(0.0, 0.6, r) * 0.5625;
        c = vec3(ink(vUv + d), ink(vUv), ink(vUv - d));
        c = mix(B, W, c);
        if (hit > 0.5 && c.g < 0.5) c = accent;
      } else {
        vec2 d = dir * (0.004 + 0.005 * heavy) * smoothstep(0.0, 0.7, r) * 0.5625;
        c = vec3(texture2D(tDiffuse, vUv + d).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - d).b);
        c = mix(c, vec3(luma(c)), 0.4) * 0.94;
        c = mix(c, W, focus(vUv, 0.32) * (0.45 + 0.3 * heavy));
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
};

const lambert = (color: number, emissive = 0x000000) => new THREE.MeshLambertMaterial({ color, emissive });

/**
 * The blade of each sword, one unit long (it is stretched to the sword's reach), flat
 * side up. Each is its own thing: a flame, a fish, a log.
 */
export function swordShape(id: string, steel: THREE.Material, stripe: THREE.Material): THREE.Mesh[] {
  // A sword with a picture is modelled from the picture, pixel for pixel.
  const drawn = buildSwordArt(id);
  if (drawn) return [drawn];
  const lit = (color: number, glow = 1.4) => new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow });
  switch (id) {
    case 'emberline': {
      // A tongue of flame: it wavers from side to side and thins to a point.
      const flame = lit(0xff6a1a, 1.8);
      const core = lit(0xffe27a, 2.6);
      return [
        box(0.3, 7, 24, flame, 0.15, 0, 0), box(0.26, 7, 20, flame, 0.42, 0, 6), box(0.22, 7, 15, flame, 0.65, 0, -5),
        box(0.14, 7, 9, flame, 0.83, 0, 4), box(0.08, 7, 5, flame, 0.95, 0, 0), box(0.7, 9, 6, core, 0.38, 0, 1),
      ];
    }
    case 'quickwater': {
      // A thin blade of clear water with ripples along it.
      const water = lit(0x4fd8ff, 1.6);
      const foam = lit(0xe8fbff, 2.2);
      return [
        box(0.96, 5, 11, water, 0.48, 0, 0), box(0.05, 6, 5, water, 0.975, 0, 0),
        box(0.05, 8, 17, foam, 0.25, 0, 0), box(0.05, 8, 15, foam, 0.5, 0, 0), box(0.05, 8, 13, foam, 0.75, 0, 0),
      ];
    }
    case 'longmercy': {
      // A long crescent, curving away toward the tip.
      const moon = lit(0xd9c4ff, 1.5);
      return [
        box(0.28, 7, 16, moon, 0.14, 0, 0), box(0.26, 7, 16, moon, 0.4, 0, 5), box(0.22, 7, 14, moon, 0.63, 0, 14),
        box(0.16, 7, 11, moon, 0.81, 0, 26), box(0.1, 7, 7, moon, 0.93, 0, 38), box(0.5, 9, 4, stripe, 0.3, 0, 2),
      ];
    }
    case 'kindly-wren': {
      // A living branch, still in leaf.
      const bark = lambert(0x7a5230);
      const leaf = lit(LEAF, 0.9);
      return [
        box(0.98, 9, 10, bark, 0.49, 0, 0), box(0.14, 5, 16, leaf, 0.3, 0, 12), box(0.14, 5, 16, leaf, 0.5, 0, -12),
        box(0.14, 5, 16, leaf, 0.7, 0, 12), box(0.12, 5, 14, leaf, 0.88, 0, -10), box(0.06, 12, 12, lit(PETAL, 1.2), 0.97, 0, 0),
      ];
    }
    case 'bellhammer':
      // A sword with a hammer for a head.
      return [
        box(0.76, 8, 10, steel, 0.38, 0, 0), box(0.26, 22, 50, steel, 0.86, 0, 0),
        box(0.06, 24, 54, stripe, 0.86, 0, 0), box(0.5, 10, 4, stripe, 0.3, 0, 0),
      ];
    case 'old-patience': {
      // A plain slab of stone, worn at the edges.
      const stone = lambert(0x8f8a92);
      return [box(0.94, 11, 32, stone, 0.47, 0, 0), box(0.06, 11, 22, stone, 0.97, 0, 0), box(0.6, 13, 5, stripe, 0.36, 0, 0)];
    }
    case 'barracuda': {
      // A long silver fish, nose to the front, tail at the hilt.
      const scale = lit(0xc8d8e4, 0.5);
      const dark = lambert(0x3f6a8a);
      return [
        box(0.1, 7, 38, dark, 0.05, 0, 0), // tail fin
        box(0.12, 9, 14, scale, 0.16, 0, 0),
        box(0.46, 12, 24, scale, 0.45, 0, 0),
        box(0.18, 11, 18, scale, 0.77, 0, 0),
        box(0.12, 8, 10, scale, 0.92, 0, 0), // snout
        box(0.2, 6, 12, dark, 0.42, 0, 17), // back fin
        box(0.1, 6, 8, dark, 0.5, 0, -15),
        box(0.035, 14, 6, lambert(0x101018), 0.8, 0, 4), // eye, through both sides
        box(0.5, 13, 3, stripe, 0.48, 0, 0),
      ];
    }
    case 'lumba': {
      // A great log, bark and all.
      const wood = lambert(0x8a5a32);
      const bark = lambert(0x5a3a22);
      const ring = lambert(0xe2c79a);
      return [
        box(0.98, 26, 26, wood, 0.49, 0, 0), box(0.07, 29, 29, bark, 0.2, 0, 0), box(0.07, 29, 29, bark, 0.5, 0, 0),
        box(0.07, 29, 29, bark, 0.8, 0, 0), box(0.02, 20, 20, ring, 0.99, 0, 0), box(0.08, 6, 14, lit(LEAF, 0.8), 0.66, 0, 20),
      ];
    }
    default: {
      // A sword from the table: its boxes, in its own two colours.
      const boxes = SHAPES[id];
      if (boxes) {
        const kit = kitFor(id);
        const mats = {
          p: lit(kit.color, 1.2), q: lit(kit.tint ?? kit.color, 0.35), s: steel,
          d: lambert(0x2a2630), w: lambert(0xf4ead2), k: stripe,
        };
        return boxes.map(([len, thick, wide, m, x, z]) => box(len, thick, wide, mats[m], x, 0, z));
      }
      return [
        box(0.84, 7, 20, steel, 0.42, 0, 0), box(0.09, 7, 13, steel, 0.885, 0, 0),
        box(0.07, 7, 6, steel, 0.965, 0, 0), box(0.72, 9, 5, stripe, 0.4, 0, 0),
      ];
    }
  }
}

function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const smooth = (x: number) => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Joint angles for the rig. lean > 0 tips forward; arm/leg angles > 0 swing forward. */
interface Rig {
  /** How this figure is turning over in the air on its current flight: rates about three axes, and a phase for the limbs. */
  tum?: { pitch: number; roll: number; yaw: number; ph: number; t: number; on: boolean };
  /** An air dodge in progress: the pose the figure was in when it went out, and where its flip and its roll are to end. */
  dodge?: { from: Pose; leanTo: number; rollTo: number };
  parts: FighterParts;
  root: THREE.Group;
  body: THREE.Group;
  upper: THREE.Group;
  head: THREE.Group;
  armR: THREE.Group;
  armL: THREE.Group;
  wrist: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  blade: THREE.Group;
  bladeMat: THREE.MeshLambertMaterial;
  tip: THREE.Object3D;
  mid: THREE.Object3D;
  eyes: THREE.Object3D[];
  glow: THREE.MeshBasicMaterial[];
  halo: THREE.Mesh;
  trail: THREE.Mesh;
  trailMat: THREE.MeshBasicMaterial;
  trailPts: Float32Array;
  trailInit: boolean;
  trailGain: number;
  pose: Pose;
  face: number | null;
  color: number;
  flash: number;
  stride: number; // run-cycle phase, advanced by distance covered so feet never slide
  ghostT: number;
  /** Fight seconds since this fighter turned a blow back on their feet; large when they have not lately. */
  parryT: number;
  /** The shake of a hit: real seconds it has run, how long it lasts, and how far it throws them at first. */
  shakeT: number;
  shakeLen: number;
  shakeAmp: number;
  dustT: number;
  auraT: number;
  mark: THREE.Mesh;
  tether: THREE.Mesh;
  path: THREE.Mesh;
  pathPts: Float32Array;
  pathT: number;
  pathInit: boolean;
  tag: THREE.Sprite;
  brows: THREE.Mesh[];
  mouth: THREE.Object3D;
  tails: Tail[];
  tailAnchor: THREE.Object3D | null;
  mood: number;
  browY: number;
  hip: number;
  gatherT: number;
  pulseT: number;
  rockT: number;
  aura: THREE.Sprite;
  px: number;
  pz: number;
  speed: number;
}

export class DuelRenderer extends MatchRenderer3D {
  private rigs: Rig[] = [];
  // Both panels carry a margin at each side: text set flush to the edge of a canvas has
  // half its outline, and any overhang of the letters, shaved off.
  private readonly hud = new Label(1000 + EDGE * 2, 188); // tall enough for descenders on the last line
  private hudKey = '';
  private readonly ultCard = new Label(1000, 260);
  private ultCine = 0; // real seconds left in the ultimate cut-in
  private ultBy: Side = 0;
  private dim = 0;
  private impact = 0; // real seconds of impact frames left
  /** The cut in progress: how long it has run, the colour it is drawn in, and the camera move it snaps to. */
  private cut = { on: false, t: 0, struck: 0, heavy: 0, script: CUT_LIGHT };
  private flashLog: number[] = [];
  /** A run of drawings asked for by name, for the next cut to play whatever the ration says. */
  private cutForce: number[] | null = null;
  private readonly flatMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  private readonly whoRT = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { samples: 4 });
  private readonly hitRT = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { samples: 4 });
  private readonly fxRT = new THREE.WebGLRenderTarget(WIDTH / 2, HEIGHT / 2);
  /** The midair followup: whether its gathering is under way (the fight runs slow), which stage the camera is on, and the spark clock. */
  private midSlow = false;
  /** The blow of a midair followup is coming round, or has just landed: slow, and close. */
  private midSwing = false;
  private midStage = '';
  /** The blow of a midair followup: how long its close shot has left, where it landed and which way they were sent. */
  private midHit = 0;
  /** Lightning: drawn bolts (a sheet of eight, rendered in Blender) stood between two points for an instant. */
  private bolts: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; life: number; len: number }[] = [];
  private boltTex: THREE.Texture | null = null;

  /** One bolt from a point in the air to a point on the ground, facing the lens. Sim coordinates. */
  private bolt(x0: number, y0: number, z0: number, x1: number, y1: number, color: number, life: number, fat = 1): void {
    if (!this.boltTex) {
      this.boltTex = new THREE.TextureLoader().load('/vfx/bolts.png');
      this.boltTex.colorSpace = THREE.SRGBColorSpace;
    }
    let b = this.bolts.find((q) => q.life <= 0);
    if (!b) {
      if (this.bolts.length >= 28) return;
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.translate(0, -0.5, 0); // hung from its top
      const mat = new THREE.ShaderMaterial({
        uniforms: { map: { value: this.boltTex }, frame: { value: 0 }, flip: { value: 1 }, tint: { value: new THREE.Color() }, alpha: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform sampler2D map; uniform float frame; uniform float flip; uniform vec3 tint; uniform float alpha; varying vec2 vUv;
          void main() {
            float u = flip > 0.0 ? vUv.x : 1.0 - vUv.x;
            float v = texture2D(map, vec2((frame + u) / 8.0, vUv.y)).r;
            // The halo takes the sword's colour; the core burns out to white.
            vec3 c = tint * smoothstep(0.05, 0.5, v) * 0.75 + vec3(1.0) * smoothstep(0.6, 0.95, v) * 0.7;
            gl_FragColor = vec4(c * alpha, 1.0);
          }`,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, transparent: true,
      });
      b = { mesh: new THREE.Mesh(geo, mat), mat, life: 0, len: 1 };
      b.mesh.frustumCulled = false;
      b.mesh.renderOrder = 2;
      this.scene.add(b.mesh);
      this.bolts.push(b);
    }
    const top = this.tmpV.set(x0 - HALF, z0, HALF - y0);
    const foot = this.tmpV2.set(x1 - HALF, 2, HALF - y1);
    const down = foot.clone().sub(top);
    const len = down.length() || 1;
    down.divideScalar(len);
    // Stood along the line and turned about it to face the lens as nearly as it can.
    const toCam = this.camera.position.clone().sub(top).normalize();
    const right = new THREE.Vector3().crossVectors(toCam, down).normalize();
    const face = new THREE.Vector3().crossVectors(right, down.clone().negate()).normalize();
    b.mesh.matrixAutoUpdate = false;
    b.mesh.matrix.makeBasis(right.multiplyScalar(len * 0.5 * fat), down.clone().negate().multiplyScalar(len), face).setPosition(top);
    b.mat.uniforms.frame.value = Math.floor(this.rng.range(0, 8)) % 8;
    b.mat.uniforms.flip.value = this.rng.next() < 0.5 ? 1 : -1;
    (b.mat.uniforms.tint.value as THREE.Color).set(color);
    b.mat.uniforms.alpha.value = 1;
    b.life = b.len = life;
    b.mesh.visible = true;
  }
  private midAt = new THREE.Vector3();
  private midLine = 0;
  private sparkT = 0;
  /** Whether someone is in the middle of the swing that ends a juggle. */
  private batSlow = false;
  /** The close low shot on that swing: who it is on, real seconds it lingers after the blow, and how long it has run. */
  private batBy: Side = 0;
  private batHold = 0;
  private batScale = 0.28;
  // The dash that ends a juggle: where it set off from, the way it goes, where it lands, and whether the shot has cut to the blow yet.
  private dashShot = false;
  private dashStrike = false;
  private dashLine = 0;
  private dashFrom = new THREE.Vector2();
  private dashAt = new THREE.Vector2();
  private laneT = 0;
  private batT = 0;
  private readonly emblems = new Map<Emblem, THREE.CanvasTexture>();
  /** The versus card: real seconds it has run, and whether it is still up. */
  private vs = { on: false, t: 0 };
  /** Set false to start fights without the versus card. */
  introCard = true;
  /** For looking at the card: hold it at this many seconds in. Negative lets it play. */
  introHold = -1;
  private readonly vsMat = new THREE.ShaderMaterial({ ...VERSUS, uniforms: THREE.UniformsUtils.clone(VERSUS.uniforms), transparent: true, depthTest: false, depthWrite: false });
  private readonly vsQuad = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), this.vsMat);
  private readonly vsCam = new THREE.PerspectiveCamera(26, WIDTH / HEIGHT, 10, 6000);
  private readonly vsNames = [new Label(1000, 260), new Label(1000, 260)];
  private readonly vsMark = new Label(520, 360);
  private readonly vsBox = new THREE.Box3();
  private readonly vsBall = new THREE.Sphere();
  /** The two swords shown large on the card: a scene for them alone, a flat camera, and a picture of each. */
  private readonly vsSwordScene = new THREE.Scene();
  private readonly vsSwordCam = new THREE.OrthographicCamera(-WIDTH / 2, WIDTH / 2, HEIGHT / 2, -HEIGHT / 2, -2000, 2000);
  private readonly vsSwordRT = [0, 1].map(() => new THREE.WebGLRenderTarget(WIDTH / 2, HEIGHT / 2, { samples: 4 }));
  private vsSwords: { turn: THREE.Group; roll: THREE.Group }[] = [];
  private airCam = 0; // real seconds the low air-combo camera stays engaged
  private fov = 32;
  private roll = 0;
  private yawHome = 0; // the direction the steady camera looks from; an orbit leaves it wherever it ended
  private lowT = 0; // real seconds the air-combo camera has been engaged
  private lowVictim: Side = 0;
  private readonly tagRoot = new THREE.Group(); // name tags: sprites, so kept out of impact frames
  // Flat shapes for ground warnings: a unit strip running along +x, a unit disc and a thin unit ring.
  private readonly laneGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
  private readonly discGeo = new THREE.CircleGeometry(1, 56).rotateX(-Math.PI / 2);
  private readonly rimGeo = new THREE.RingGeometry(0.975, 1, 72).rotateX(-Math.PI / 2);
  private readonly bitGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly starGeo = new THREE.PlaneGeometry(1, 1);
  /** The colour of the blow being drawn: its star takes it. */
  private hitColor = CREAM;
  private readonly hslTmp = { h: 0, s: 0, l: 0 };
  private readonly waveViz = new Map<number, THREE.Group>(); // projectiles in flight, by wave id
  private combo = [{ n: 0, t: 0 }, { n: 0, t: 0 }];
  /** The hit counter, standing in the scene beside whoever is on the attack. */
  private readonly comboRoot = new THREE.Group();
  private readonly comboViz = [0, 1].map(() => {
    const mat = new THREE.SpriteMaterial({ depthTest: false, transparent: true, fog: false });
    // A wave runs through the lettering, and a band of light sweeps along it.
    const wave = { t: { value: 0 }, amp: { value: 0 }, shine: { value: 0 } };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uWaveT = wave.t;
      sh.uniforms.uWaveAmp = wave.amp;
      sh.uniforms.uShine = wave.shine;
      sh.fragmentShader = 'uniform float uWaveT; uniform float uWaveAmp; uniform float uShine;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
        vec2 wuv = vMapUv;
        wuv.y += uWaveAmp * sin(wuv.x * 15.0 - uWaveT);
        vec4 sampledDiffuseColor = texture2D(map, wuv);
        float lit = step(0.4, dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114)));
        float sweep = fract(uWaveT * 0.07) * 1.7 - 0.35;
        sampledDiffuseColor.rgb += lit * uShine * smoothstep(0.09, 0.0, abs(wuv.x + (wuv.y - 0.5) * 0.3 - sweep));
        diffuseColor *= sampledDiffuseColor;`);
    };
    const barMat = new THREE.SpriteMaterial({ depthTest: false, transparent: true, fog: false });
    const sprite = new THREE.Sprite(mat);
    const bar = new THREE.Sprite(barMat);
    bar.center.set(0, 0.5); // drains toward its left end
    sprite.renderOrder = 11;
    bar.renderOrder = 11;
    sprite.visible = bar.visible = false;
    return { sprite, bar, mat, barMat, wave, shown: 0, age: 0, tilt: 0, dx: 0, dy: 0, side: 0, placed: false };
  });
  private lag = [MAX_HP, MAX_HP]; // HP as the bar shows it: trails the real value after a hit
  private lagHold = [0, 0];
  /** What the bars are reacting to, by side: the last hit taken, the pieces of health knocked out and still falling, the last energy gained. */
  private hudFx = [0, 1].map(() => ({ hit: 9, dmg: 0, hp: MAX_HP, gain: 9, got: 0, meter: 0, chunks: [] as { a: number; b: number; t: number }[] }));
  /** Where the art close-up is looking, eased so a blink is swung to and not cut to. */
  private readonly artAt = new THREE.Vector3();
  private catchUp = 0; // 1 just after the low shot ends, fading out: lets the steady camera pull back quickly
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly tornPass: ShaderPass;
  private readonly tiltPass: ShaderPass;
  private readonly gradePass: ShaderPass;
  /** Light from behind, opposite the sun: it picks the fighters' edges out of the ground. */
  private readonly rim = new THREE.DirectionalLight(0xbfd4ff, 0);
  private rimBase = 0;
  /** Two lights that flare where blows land and die away at once. */
  private readonly flares = [0, 1].map(() => new THREE.PointLight(0xffffff, 0, 1300, 1));
  private flareNext = 0;
  /** How much light a hit throws on the ground here: far less on sand and snow, which have no room to get brighter. */
  private flareGain = 1;
  private readonly cutAim = new THREE.Vector3();
  private readonly cutA = new THREE.Vector3();
  private readonly cutB = new THREE.Vector3();
  private readonly starTex: THREE.CanvasTexture;
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private motes: { s: THREE.Sprite; x: number; y: number; z: number; p: number }[] = [];
  /** Everything that makes up the stage, rebuilt for each fight. */
  private readonly stageRoot = new THREE.Group();
  /** The modelled trees, rocks and water round the clearing. */
  private readonly scenery = new Scenery();
  private readonly puffs = new Puffs();
  private readonly sky = new Sky(matchMedia('(pointer: coarse)').matches ? 4 : 5);
  /** The haze: the place's own colour (if it has one), how much of it is kept against the sky's, and where it starts and ends. */
  private readonly hazeOwn = new THREE.Color();
  private hazeKeep = 0;
  private readonly hazeNow = new THREE.Color();
  private readonly lookDir = new THREE.Vector3();
  /** The place and the hour, when they are named by hand (the page's menus, or ?stage= and ?hour=); empty leaves each to the seed. */
  stagePick: { scene?: string | null; hour?: string | null } = {};
  private air!: AirPass;
  private fxLevel: 'off' | 'low' | 'high' = 'high';
  /** How much is spent on the air: contact shade and light shafts. */
  get effects(): 'off' | 'low' | 'high' {
    return this.fxLevel;
  }
  set effects(level: 'off' | 'low' | 'high') {
    if (level === this.fxLevel) return;
    this.fxLevel = level;
    const at = this.composer.passes.indexOf(this.air);
    this.air.dispose();
    this.composer.removePass(this.air);
    this.air = new AirPass(this.camera, this.sun, WIDTH, HEIGHT, level === 'high' ? 12 : 7, level === 'high' ? 14 : 7);
    this.air.enabled = level !== 'off';
    this.composer.insertPass(this.air, at < 0 ? 1 : at);
  }
  private readonly wideView = Number(new URLSearchParams(location.search).get('wide') ?? 0);
  private readonly wideTilt = Number(new URLSearchParams(location.search).get('low') ?? 0.32);
  private skyColor = SKY;
  private hemiBase = HEMI;
  private sunBase = SUN;
  private moteFall = 0; // how fast what is in the air falls; negative rises
  private moteSway = 60;
  /** The day's rule, as it shows: which it is, and which way and how hard the air is moving (world x, z). */
  private rule: Rule = 'calm';
  private readonly blow = { x: 0, z: 0 };
  // What impacts on this stage look like: the colour of the dust, of what is kicked up,
  // and of the lumps of ground torn out by a slam.
  private dustColor = 0xe6d2a8;
  private kicked: number[] = [0x6faa50];
  private earth: number[] = EARTH;
  /** What this fight's stage is, in words. */
  stageCaption = '';

  private readonly rockMesh: THREE.InstancedMesh;
  private readonly rk = {
    kind: new Uint8Array(ROCKS), // 0 free, 1 crater, 2 debris
    pos: new Float32Array(ROCKS * 3),
    vel: new Float32Array(ROCKS * 3),
    rot: new Float32Array(ROCKS * 3),
    size: new Float32Array(ROCKS * 3),
    age: new Float32Array(ROCKS),
    life: new Float32Array(ROCKS),
  };

  constructor(canvas: HTMLCanvasElement) {
    super(canvas);
    this.hemi = this.scene.children.find((o) => o instanceof THREE.HemisphereLight) as THREE.HemisphereLight;
    this.sun = this.scene.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight;

    // Golden hour: a low warm sun, long shadows, hazy distance.
    this.gl.setClearColor(SKY);
    this.scene.fog = new THREE.Fog(SKY, 5200, 11000);
    this.hemi.color.setHex(0xd6e6ff);
    this.hemi.groundColor.setHex(0x5a7a3a);
    this.hemi.intensity = HEMI;
    this.sun.color.setHex(0xffd9a6);
    this.sun.intensity = SUN;
    this.sun.position.set(-1500, 1700, 900);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -2000;
    sc.right = sc.top = 2000;
    sc.near = 200;
    sc.far = 6000;
    sc.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(4096, 4096);

    // Daylight is already bright, so only the very hottest pixels should bloom.
    const bloom = this.composer.passes[1] as unknown as { threshold: number; strength: number };
    bloom.threshold = 1.18;
    bloom.strength = 0.3;
    (bloom as unknown as { radius: number }).radius = 0.72;
    this.tornPass = new ShaderPass(TORN);
    this.tornPass.uniforms.tWho.value = this.whoRT.texture;
    this.tornPass.uniforms.tHit.value = this.hitRT.texture;
    this.tornPass.uniforms.tFx.value = this.fxRT.texture;
    this.tornPass.enabled = false;
    this.composer.addPass(this.tornPass);
    // --- the light, refreshed -------------------------------------------------
    // Highlights roll off instead of clipping, without washing the colours out.
    this.gl.toneMapping = THREE.CustomToneMapping;
    this.gl.toneMappingExposure = 0.9;
    // Shadows at a size a phone can afford.
    const phone = matchMedia('(pointer: coarse)').matches;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Soft edges: five taps on a disc turned differently at every pixel, this many texels wide.
    this.sun.shadow.radius = phone ? 3 : 4.5;
    this.sun.shadow.normalBias = 2.5;
    this.sun.shadow.mapSize.set(phone ? 2048 : 4096, phone ? 2048 : 4096);
    this.scene.add(this.rim, ...this.flares);
    this.gradePass = new ShaderPass(GRADE);
    this.composer.insertPass(this.gradePass, 2); // after the glow, before the picture is turned into screen colours
    // Contact shade and light in the air, straight after the scene is drawn. ?fx=off|low|high, or by the device.
    const fx = new URLSearchParams(location.search).get('fx');
    this.fxLevel = fx === 'off' || fx === 'low' || fx === 'high' ? fx : phone ? 'low' : 'high';
    this.air = new AirPass(this.camera, this.sun, WIDTH, HEIGHT, this.fxLevel === 'high' ? 12 : 7, this.fxLevel === 'high' ? 14 : 7);
    this.air.enabled = this.fxLevel !== 'off';
    this.composer.insertPass(this.air, 1);
    this.scene.add(this.puffs.mesh, this.sky.mesh);
    this.tiltPass = new ShaderPass(TILT);
    this.tiltPass.enabled = false;
    this.composer.addPass(this.tiltPass);

    this.scene.add(this.stageRoot, this.scenery.root);

    this.rockMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lambert(0xffffff), ROCKS);
    this.rockMesh.castShadow = this.rockMesh.receiveShadow = true;
    this.rockMesh.frustumCulled = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < ROCKS; i++) {
      this.rockMesh.setMatrixAt(i, this.dummy.matrix);
      this.rockMesh.setColorAt(i, this.tmpColor.setHex(EARTH[0]));
    }
    this.dummy.scale.setScalar(1);

    this.scene.add(this.rockMesh, this.tagRoot, this.comboRoot);
    for (const v of this.comboViz) this.comboRoot.add(v.bar, v.sprite);

    this.starTex = canvasTexture(128, 128, (ctx) => {
      ctx.translate(64, 64);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 40);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-64, -64, 128, 128);
      ctx.fillStyle = '#ffffff';
      for (const [len, wid, rot] of [[62, 7, 0], [62, 7, Math.PI / 2], [34, 5, Math.PI / 4], [34, 5, -Math.PI / 4]]) {
        ctx.save();
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.moveTo(-len, 0);
        ctx.lineTo(0, -wid);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, wid);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });

    this.vsMat.uniforms.tA.value = this.whoRT.texture;
    this.vsMat.uniforms.tB.value = this.hitRT.texture;
    this.vsMat.uniforms.tSwA.value = this.vsSwordRT[0].texture;
    this.vsMat.uniforms.tSwB.value = this.vsSwordRT[1].texture;
    this.vsQuad.position.set(WIDTH / 2, HEIGHT / 2, 0);
    this.vsQuad.renderOrder = 30;
    this.vsQuad.visible = false;
    this.overlay.add(this.vsQuad);
    for (const l of [...this.vsNames, this.vsMark]) {
      l.mesh.renderOrder = 31;
      l.mesh.visible = false;
      this.overlay.add(l.mesh);
    }
    this.vsMark.mesh.renderOrder = 32;
    this.vsMark.paint((ctx, w, h) => {
      // Level, steel-white, edged in ink: lettering off a fight poster, not a cartoon title.
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = display(168);
      ctx.lineJoin = 'round';
      ctx.translate(w / 2, h / 2);
      ctx.strokeStyle = css(INK);
      ctx.lineWidth = 18;
      ctx.strokeText('VS', 0, 0);
      const g = ctx.createLinearGradient(0, -74, 0, 74);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#e9edf6');
      g.addColorStop(0.56, '#b9c1d6');
      g.addColorStop(1, '#eef1f8');
      ctx.fillStyle = g;
      ctx.fillText('VS', 0, 0);
    });

    this.ultCard.mesh.position.set(WIDTH / 2, 560, 0);
    this.ultCard.mesh.renderOrder = 7;
    this.ultCard.mesh.visible = false;
    this.overlay.add(this.ultCard.mesh);
    this.header.mesh.visible = false; // the duel draws its own
    this.cards.forEach((card, i) => {
      const x = i === 0 ? 20 + CARD_W / 2 : WIDTH - 20 - CARD_W / 2;
      card.label.mesh.position.set(x, CARD_Y, 0);
      card.label.mesh.renderOrder = 3.2; // under the black bars of a cut, which are drawn at 4 and 6
      card.label.mesh.visible = false;
      card.spin.position.set(x - CARD_W / 2 + 92, CARD_Y, 0);
      card.spin.visible = false;
      this.overlay.add(card.label.mesh, card.spin);
    });
    this.hud.mesh.position.set(WIDTH / 2, 1695 - 94, 0);
    this.hud.mesh.renderOrder = 5;
    this.overlay.add(this.hud.mesh);
    // Text drawn before the typefaces arrive is in the fallback; redraw once they are in.
    void loadType().then(() => {
      this.hudKey = '';
      this.repaintMods();
    });
    // Two black panels cut on a slant, closing toward the middle of the frame.
    const barMat = new THREE.MeshBasicMaterial({ color: 0x05040a, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false }); // drawn in order with the rest of the overlay, so it covers what is listed under it
    const SLIDE = 900;
    const panel = (edge: [number, number], above: boolean) => {
      const slope = (edge[1] - edge[0]) / WIDTH;
      const at = (x: number) => edge[0] + slope * x;
      const x0 = -200;
      const x1 = WIDTH + 200;
      const far = above ? HEIGHT + 1200 : -1200;
      const shape = new THREE.Shape([[x0, at(x0)], [x1, at(x1)], [x1, far], [x0, far]].map(([x, y]) => new THREE.Vector2(x, y)));
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), barMat);
      mesh.renderOrder = 6;
      mesh.visible = false;
      this.overlay.add(mesh);
      // The top one drops in from the top edge, the bottom one rises from the bottom edge.
      this.artBars.push({ mesh, dx: 0, dy: above ? SLIDE : -SLIDE });
    };
    panel(ART_TOP, true);
    panel(ART_BOTTOM, false);
    this.artCard.mesh.position.set(WIDTH / 2, 166, 0);
    this.artCard.mesh.renderOrder = 7;
    this.artCard.mesh.visible = false;
    this.overlay.add(this.artCard.mesh);
    this.modCard.mesh.position.set(WIDTH / 2, 1507 - 115, 0); // its top edge sits just under the names
    this.modCard.mesh.renderOrder = 5;
    this.overlay.add(this.modCard.mesh);
    this.endCard.mesh.position.y = 430;
  }

  // The indoor arena and its crowd are replaced wholesale by the clearing.
  protected override buildArena(): void {}
  protected override buildCrowd(): void {}

  // --- the clearing ---------------------------------------------------------

  /** Build this fight's stage: ground, trees, rocks, lanterns, sky, light, and what is in the air. */
  private buildField(spec: StageSpec): void {
    // Clear the last one away.
    this.stageRoot.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
        for (const m of [o.material].flat() as (THREE.Material & { map?: THREE.Texture | null })[]) {
          if (m.map && m.map !== this.glowTex) m.map.dispose();
          m.dispose();
        }
      }
    });
    this.stageRoot.clear();
    this.motes = [];
    this.stageCaption = spec.caption;
    // Impacts are made of the place: dust the colour of its ground, lumps of its ground and
    // ring torn up, and whatever lies on it thrown into the air.
    {
      const g = this.tmpColor.setHex(spec.ground[0]);
      const lum = 0.2126 * g.r + 0.7152 * g.g + 0.0722 * g.b; // linear
      this.flareGain = clamp(1.15 - lum * 1.9, 0.2, 1);
    }
    this.dustColor = this.tmpColor.setHex(spec.ground[0]).lerp(new THREE.Color(0xffffff), 0.45).getHex();
    this.kicked = spec.kick;
    this.earth = [spec.ring[0], spec.ring[1], spec.ground[1], spec.stones[0], this.tmpColor.setHex(spec.ground[1]).multiplyScalar(0.7).getHex()];

    const rng = new Rng(spec.scatter);
    const add = (o: THREE.Object3D) => this.stageRoot.add(o);
    const place = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0) => {
      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(0, ry, 0);
      this.dummy.scale.set(sx, sy, sz);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    };
    const tint = (mesh: THREE.InstancedMesh, i: number, hex: number, jitter = 0.05) =>
      mesh.setColorAt(i, this.tmpColor.setHex(hex).multiplyScalar(1 + rng.range(-jitter, jitter)));
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(rng.next() * list.length)];
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const { hour } = spec;
    const glowing = (spec.lit ?? 0) * (0.4 + 0.6 * hour.dark);

    // Sky and light for the hour.
    this.skyColor = hour.sky[2];
    this.gl.setClearColor(this.skyColor);
    // The distance thins into the sky behind it: enough to set the fighters off from what is behind them.
    this.scene.fog = new THREE.Fog(this.skyColor, 2600, 12000);
    this.hazeKeep = 0;
    this.hemi.color.setHex(hour.hemi.sky);
    this.hemi.groundColor.setHex(hour.hemi.ground);
    this.hemiBase = this.hemi.intensity = hour.hemi.power;
    this.sun.color.setHex(hour.sun.color);
    this.sunBase = this.sun.intensity = hour.sun.power;
    if (hour.dark < 0.5) {
      // By day the sun is warm and what fills the shade is the sky: shadows go blue, not grey.
      // And further apart in strength than they were: what the sun hits is far brighter than what it misses.
      const grey = hour.name === 'overcast';
      this.sun.color.lerp(new THREE.Color(0xffc890), 0.22);
      this.hemi.color.lerp(new THREE.Color(0x78a8ff), grey ? 0.15 : 0.5);
      this.sunBase = this.sun.intensity = hour.sun.power * (grey ? 1.1 : 1.2);
      this.hemiBase = this.hemi.intensity = hour.hemi.power * (grey ? 1 : 0.8);
    }
    this.sun.position.set(Math.cos(hour.sun.angle) * 1900, 900 + 1100 * hour.sun.height, Math.sin(hour.sun.angle) * 1900);
    // The rim: from the far side of the sky, lower, and the colour the sky is overhead.
    this.rim.position.set(-Math.cos(hour.sun.angle) * 1900, 700, -Math.sin(hour.sun.angle) * 1900);
    this.rim.color.setHex(hour.sky[0]).lerp(new THREE.Color(0xffffff), 0.45);
    this.rimBase = this.rim.intensity = hour.sun.power * 0.2;
    // What comes up off the ground is the colour of the ground: sand throws warm light back, snow white, lava red.
    this.hemi.groundColor.setHex(hour.hemi.ground).lerp(new THREE.Color(spec.ground[0]).multiplyScalar(0.7), 0.4);
    const g = GRADES[hour.name] ?? GRADES.midday;
    const gu = this.gradePass.uniforms;
    (gu.low.value as THREE.Vector3).set(...g[0]);
    (gu.high.value as THREE.Vector3).set(...g[1]);
    gu.sat.value = g[2];
    gu.contrast.value = g[3];
    this.sky.set(hour, this.sun.position, spec.scatter);

    const far = new THREE.Mesh(new THREE.CircleGeometry(11000, 48), lambert(spec.far));
    far.rotation.x = -Math.PI / 2;
    far.position.y = -2;
    far.receiveShadow = true;
    add(far);

    // The ground, in slabs. Inside the clearing it carries a two-tone pattern, which gives
    // the eye something to read speed and distance against; a worn ring marks the edge.
    const N = 52;
    const tiles = new THREE.InstancedMesh(unit, groundMaterial(groundStyle(spec.scene, spec.tufts[0], spec.blooms[0], spec.stones[0]), spec.scatter, RADIUS), N * N);
    tiles.receiveShadow = true;
    const tone = (i: number, j: number, x: number, z: number, r: number): number => {
      switch (spec.pattern) {
        case 'rings': return Math.floor(r / 200) % 2;
        case 'stripes': return Math.floor((i + j) / 3) % 2;
        case 'spiral': return Math.floor((r + Math.atan2(z, x) * 190) / 260) % 2 === 0 ? 0 : 1;
        case 'cross': return Math.abs(x) < 150 || Math.abs(z) < 150 ? 1 : 0;
        case 'plain': return 0;
        default: return (i + j) % 2;
      }
    };
    let n = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const x = (i - N / 2 + 0.5) * 100;
        const z = (j - N / 2 + 0.5) * 100;
        const r = Math.sqrt(x * x + z * z);
        place(tiles, n, x, -10, z, 100, 20, 100);
        if (r < RADIUS - 30) tint(tiles, n, spec.ground[tone(i, j, x, z, r)], spec.pattern === 'plain' ? 0.05 : 0.025);
        else if (r < RADIUS + 60) tint(tiles, n, spec.ring[(i + j) % 2], 0.05);
        else tint(tiles, n, spec.outer[(i + j) % 2], 0.07);
        n++;
      }
    }
    add(tiles);

    // Tall growth and flowers around the edge; a little short growth inside.
    const tufts = new THREE.InstancedMesh(unit, lambert(0xffffff), 760);
    const blooms = new THREE.InstancedMesh(unit, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: glowing * 0.9 }), 200);
    for (let i = 0; i < 760; i++) {
      const inside = i < 70;
      const a = rng.range(0, Math.PI * 2);
      const r = inside ? rng.range(0, RADIUS - 60) : rng.range(RADIUS + 70, 2700);
      const h = inside ? rng.range(6, 12) : rng.range(18, 46);
      // None round a beach, where half of it is sea: those are put out of sight under the ground.
      // (Not scaled to nothing: a flattened box has no normals, and one bad pixel blooms across the frame.)
      const sunk = !inside && spec.scene === 'beach' ? -900 : 0;
      place(tufts, i, Math.cos(a) * r, h / 2 + sunk, Math.sin(a) * r, rng.range(6, 12), h, rng.range(6, 12), rng.range(0, 3));
      tint(tufts, i, pick(spec.tufts), 0.08);
    }
    for (let i = 0; i < 200; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(RADIUS + 70, 2300);
      const sz = rng.range(10, 16);
      place(blooms, i, Math.cos(a) * r, rng.range(16, 30) + (spec.scene === 'beach' ? -900 : 0), Math.sin(a) * r, sz, sz, sz, rng.range(0, 3));
      tint(blooms, i, pick(spec.blooms), 0.03);
    }
    add(tufts);
    add(blooms);

    // The modelled surroundings, where the place has them.
    this.scenery.clear();
    if (spec.scene) {
      // How much light hangs in the air: most under trees and when the sun is low, a little by moonlight.
      const wooded = ({ forest: 1, bamboo: 0.9, autumn: 0.75, sakura: 0.65, ruins: 0.6, snow: 0.4, crystal: 0.5 } as Record<string, number>)[spec.scene] ?? 0.3;
      const low = hour.dark > 0.5 ? 0.3 : 0.16 + 0.34 * (1 - clamp(hour.sun.height, 0, 1));
      this.air.beamColor.copy(this.sun.color).multiplyScalar(wooded * low);
      this.air.shade.copy(this.hemi.color).multiplyScalar(0.42);
      // Dust is lit by the place it is in: bright at noon, dim and blue by night.
      this.puffs.light.copy(this.hemi.color).multiplyScalar(this.hemi.intensity * 0.3).add(this.tmpColor.copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.22));
      this.scenery.cards = this.fxLevel === 'off'; // the painted beams stand in only when the real ones are off
      this.scenery.build(spec.scene, spec.scatter, RADIUS, hour.dark, this.sun.position.clone().normalize());
      if (spec.scene === 'lava' || spec.scene === 'crystal') {
        // Lit from underneath by what is there.
        this.hemi.groundColor.setHex(spec.scene === 'lava' ? 0xff5a1a : 0x5ac8ff);
        this.hemiBase = this.hemi.intensity = this.hemiBase * 1.25;
      }
      if (this.scenery.fog) {
        // A place with air of its own keeps half of it; the rest is the sky's.
        this.hazeOwn.setHex(this.scenery.fog.color);
        this.hazeKeep = 0.5;
        this.scene.fog = new THREE.Fog(this.scenery.fog.color, this.scenery.fog.near, this.scenery.fog.far);
      }
    }
    if (!spec.scene) {
    // What stands around the clearing: each kind of tree is a trunk and up to three boxes
    // of canopy, [width, height, how high]. They stand well back, the nearest kept short,
    // so the high camera sees over them from any direction.
    const TREES: Record<StageSpec['tree'], { trunk: [number, number]; top: [number, number, number][] }> = {
      pine: { trunk: [46, 180], top: [[250, 150, 230], [190, 130, 300], [120, 110, 420]] },
      round: { trunk: [50, 200], top: [[300, 220, 300], [220, 150, 420], [150, 100, 250]] },
      blossom: { trunk: [40, 170], top: [[320, 150, 260], [240, 130, 350], [200, 90, 190]] },
      palm: { trunk: [30, 380], top: [[340, 26, 400], [26, 340, 400], [120, 60, 420]] },
      bare: { trunk: [40, 320], top: [[150, 22, 250], [22, 120, 300], [90, 18, 330]] },
      cactus: { trunk: [70, 300], top: [[190, 50, 190], [50, 120, 250], [50, 90, 150]] },
      crystal: { trunk: [70, 60], top: [[90, 420, 220], [60, 280, 150], [50, 200, 110]] },
      mushroom: { trunk: [60, 260], top: [[360, 70, 300], [260, 60, 350], [150, 50, 390]] },
      bamboo: { trunk: [22, 520], top: [[120, 60, 480], [90, 50, 380], [70, 40, 560]] },
    };
    const kind = TREES[spec.tree];
    const spots: { x: number; z: number; s: number }[] = [];
    const want = spec.tree === 'bamboo' ? 300 : spec.tree === 'bare' || spec.tree === 'cactus' ? 110 : 180;
    const gap = spec.tree === 'bamboo' ? 110 : 170;
    for (let tries = 0; tries < 1400 && spots.length < want; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(RADIUS + 600, 4300);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (spots.some((sp) => (sp.x - x) ** 2 + (sp.z - z) ** 2 < gap * gap)) continue;
      spots.push({ x, z, s: r < RADIUS + 1150 ? rng.range(0.55, 0.8) : rng.range(0.8, 1.5) });
    }
    const trunks = new THREE.InstancedMesh(unit, lambert(0xffffff), spots.length);
    const leaves = new THREE.InstancedMesh(unit, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: glowing * 0.7 }), spots.length * 3);
    trunks.castShadow = leaves.castShadow = true;
    spots.forEach((t, i) => {
      const sc = t.s;
      const ry = rng.range(0, 1.5);
      place(trunks, i, t.x, (kind.trunk[1] / 2) * sc, t.z, kind.trunk[0] * sc, kind.trunk[1] * sc, kind.trunk[0] * sc, ry);
      tint(trunks, i, spec.trunk, 0.08);
      const g = pick(spec.leaves);
      kind.top.forEach(([w, h, y], k) => {
        // A palm's fronds and a bare tree's branches are crossed planks, not stacked blocks.
        const crossed = (spec.tree === 'palm' || spec.tree === 'bare') && k === 1;
        place(leaves, i * 3 + k, t.x + rng.range(-12, 12) * sc, y * sc, t.z + rng.range(-12, 12) * sc, (crossed ? 26 : w) * sc, (crossed ? 26 : h) * sc, (crossed ? h : w) * sc, ry);
        tint(leaves, i * 3 + k, g, 0.06);
        leaves.getColorAt(i * 3 + k, this.tmpColor);
        leaves.setColorAt(i * 3 + k, this.tmpColor.multiplyScalar(0.9 + k * 0.1));
      });
    });
    add(trunks);
    add(leaves);

    // Boulders on the ring.
    const stones = new THREE.InstancedMesh(unit, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: glowing * 0.35 }), 26);
    stones.castShadow = stones.receiveShadow = true;
    for (let i = 0; i < 26; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = RADIUS + rng.range(50, 190);
      const sz = rng.range(34, 90);
      place(stones, i, Math.cos(a) * r, sz * 0.3, Math.sin(a) * r, sz * rng.range(0.9, 1.5), sz * rng.range(0.6, 0.9), sz, rng.range(0, 3));
      tint(stones, i, i % 5 === 0 ? spec.stones[1] : spec.stones[0], 0.07);
    }
    add(stones);
    }

    // Festival lanterns on stakes around the ring: more of them, and brighter, after dark.
    const wood = lambert(0x6b4a3a);
    const paper = new THREE.MeshLambertMaterial({ color: spec.lantern, emissive: spec.lantern, emissiveIntensity: 1.4 + 2.2 * hour.dark });
    for (let i = 0; i < (spec.scene && ['sakura', 'bamboo', 'ruins', 'crystal', 'lava'].includes(spec.scene) ? 0 : spec.lanterns); i++) { // some places have their own light, or none
      const a = (i / spec.lanterns) * Math.PI * 2 + 0.2;
      const x = Math.cos(a) * (RADIUS + 26);
      const z = Math.sin(a) * (RADIUS + 26);
      add(box(14, 150, 14, wood, x, 75, z));
      add(box(34, 40, 34, paper, x, 170, z));
      add(box(40, 8, 40, wood, x, 194, z));
    }

    // What is in the air.
    const AIR: Record<StageSpec['air'], { count: number; color: number; size: [number, number]; fall: number; sway: number; opacity: number }> = {
      pollen: { count: 44, color: 0xffe6a0, size: [10, 24], fall: 0, sway: 60, opacity: 0.7 },
      fireflies: { count: 70, color: 0xd8ff6a, size: [10, 20], fall: 0, sway: 110, opacity: 0.95 },
      spores: { count: 90, color: 0xc8a0ff, size: [10, 26], fall: -14, sway: 70, opacity: 0.75 },
      snow: { count: 180, color: 0xffffff, size: [10, 20], fall: 70, sway: 40, opacity: 0.9 },
      petals: { count: 120, color: 0xffb8d0, size: [12, 22], fall: 46, sway: 90, opacity: 0.9 },
      leaves: { count: 100, color: 0xe8862a, size: [14, 24], fall: 54, sway: 100, opacity: 0.9 },
      ash: { count: 130, color: 0x9a9498, size: [8, 18], fall: 30, sway: 50, opacity: 0.7 },
      embers: { count: 110, color: 0xff7a2a, size: [8, 18], fall: -60, sway: 50, opacity: 0.95 },
      rain: { count: 200, color: 0xa8d0ff, size: [6, 12], fall: 420, sway: 8, opacity: 0.6 },
      sand: { count: 120, color: 0xe8c88a, size: [8, 16], fall: 12, sway: 190, opacity: 0.55 },
    };
    // The rule brings its own weather: rain under a storm, and under a wind whatever was in the air is blown flat across it.
    const air = { ...AIR[this.rule === 'storm' ? 'rain' : spec.air] };
    if (this.rule === 'windy') {
      air.count = Math.round(air.count * 1.6);
      air.sway *= 0.4;
    }
    if (this.rule === 'storm') {
      // Under cloud: less light, and none of it warm.
      this.hemiBase = this.hemi.intensity = this.hemiBase * 0.72;
      this.sunBase = this.sun.intensity = this.sunBase * 0.5;
      this.sun.color.setHex(0xb8c4e0);
    }
    this.scenery.gust = this.rule === 'windy' ? 3.2 : this.rule === 'storm' ? 1.8 : 1;
    if (this.rule !== 'calm') this.stageCaption += ` · ${RULES[this.rule].name}: ${RULES[this.rule].text}`;
    this.moteFall = air.fall;
    this.moteSway = air.sway;
    for (let i = 0; i < air.count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.glowTex, color: air.color, transparent: true, opacity: air.opacity,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      });
      const sp = new THREE.Sprite(mat);
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(0, RADIUS + 300);
      sp.scale.setScalar(rng.range(air.size[0], air.size[1]));
      this.motes.push({ s: sp, x: Math.cos(a) * r, y: rng.range(40, 520), z: Math.sin(a) * r, p: rng.range(0, 6) });
      add(sp);
    }
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(1);
  }

  // --- per duel -------------------------------------------------------------

  /** Per-fighter effect bookkeeping that the rig itself does not carry. */
  private fxState = [0, 1].map(() => ({ sink: 0, moteT: 0, moteN: 0, burn: false, chill: false, ringT: 0, big: 1, posing: false, pulseAt: 0, pop: 0, phase: '', swingT: 0, auraT: 0, fused: false, size: 1, vel: {} as Record<string, number> }));
  private orbViz: THREE.Mesh[][] = [[], []];
  /** One small glowing block per relic held, circling over the fighter's head: what they carry, at a glance. */
  private relicViz: THREE.Mesh[][] = [[], []];
  /** The relics fixed to each fighter's body, and the list they were built for. */
  private worn: { key: string; items: THREE.Object3D[] }[] = [{ key: '', items: [] }, { key: '', items: [] }];
  /** The same relics as their pictures, for those that have one: a small card that always faces the camera. */
  private relicIcon: THREE.Sprite[][] = [[], []];
  private readonly relicArt = new Map<string, THREE.Texture | null>();
  private readonly zoneViz = new Map<number, { g: THREE.Group; mats: THREE.MeshBasicMaterial[]; kind: Zone['kind']; color: number; tint: number }>();
  private zoneT = 0;
  private readonly pickupViz = new Map<number, { g: THREE.Group; orb: THREE.Object3D; mats: THREE.Material[]; kind: Pickup['kind']; age: number }>();
  private repaintMods: () => void = () => {};
  /** Relics that have just gone off, by side: seconds since. Their names ripple in the row under the fighter. */
  private modFired: Record<string, number>[] = [{}, {}];
  // What a fighter has just picked up, spelled out under their list for a moment before it
  // fades and leaves only the name in the list.
  private notice: ({ where: 'mod' | 'art' | 'own'; title: string; text: string; color: number } | null)[] = [null, null];
  /** The bottom cards, one a side: the panel, the model turning in it, and how long each has been up. */
  private readonly cards = [0, 1].map(() => ({ label: new Label(CARD_W, CARD_H), spin: new THREE.Group(), t: CARD_HOLD, mats: [] as THREE.Material[], away: 0 }));
  private noticeT = [0, 0];
  private readonly modCard = new Label(1000 + EDGE * 2, 230);
  // The art cut-in: a close, low, tilted shot of the fighter, black bars closing in to a V, the art named below.
  private artCine = 0;
  private artWait = 0;
  private artLen = ART_HOLD;
  private artUlt = false;
  /** The close-up is of an exchange between the two, not of one fighter: frame both, hide neither. */
  private artDuo = false;
  /** The close-up is of an air dodge: the way they are slipping (the fight's own angle), or null. */
  private artSlip: number | null = null;
  private artSlow = ART_SLOW; // how fast the fight runs during this close-up
  private artBy: Side = 0;
  private artOn = false;
  private artYaw = 0;
  private artDir = 1;
  private readonly artHold = { focus: new THREE.Vector3(), dist: 0, elev: 0, yaw: 0 };
  private readonly artBars: { mesh: THREE.Mesh; dx: number; dy: number }[] = [];
  private artBlend = 0; // 0 the steady shot, 1 the cut-in; eased both ways
  /** Arts already shown in full this fight (by fighter and kind), and whether the close-up now playing is the short one for a repeat. */
  private readonly artSeen = new Set<string>();
  private artQuick = false;
  /** The tilt-shift: how far in the art's cut-in is, how far in the other close shots are, and the sharp band's place and direction as eased. */
  private artKNow = 0;
  /** The winner's shot at the end: 0 until the loser is down and the pose begins, then up to 1 as the lens comes in. */
  private winK = 0;
  private endK = 0; // the victory card coming up, 0 to 1
  /** A repeat's card stays up a moment after its short close-up is over, to be read: how long it will, and how long it has left. */
  private cardStay = 0;
  private cardLeft = 0;
  private cineK = 0;
  private readonly tiltAt = new THREE.Vector2(0.5, 0.53);
  private readonly tiltAlong = new THREE.Vector2(0.966, -0.258);
  /** How far open the soft, dark edges are, and whether they are closing to come back at a new slant. */
  private tiltOpen = 1;
  private tiltShut = false;
  private readonly artShot = { focus: new THREE.Vector3(), dist: 0, elev: 0, yaw: 0 };
  /** Materials made see-through so they do not hide the fighter in a cut-in, with what they were before. */
  private readonly ghosted = new Map<THREE.Material, { transparent: boolean; opacity: number; depthWrite: boolean }>();
  private readonly artCard = new Label(1000, 300);

  setDuel(d: Duel): void {
    this.puffs.clear();
    this.matchRoot.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        // Painted blocks carry one material per face; their textures belong to a shared cache.
        for (const m of [o.material].flat() as (THREE.Material & { map?: THREE.Texture | null })[]) {
          if (!m.userData.sharedMap) m.map?.dispose();
          m.dispose();
        }
      }
    });
    this.matchRoot.clear();
    for (const f of this.fx) {
      this.fxRoot.remove(f.obj);
      f.dispose();
    }
    this.fx = [];
    this.rng = new Rng(d.seed ^ 0x7a11);
    this.clock = this.wall = 0;
    this.shake = this.cheer = this.flash = this.speedLines = this.letterbox = this.kick = 0;
    this.ultCine = this.dim = this.impact = this.airCam = this.roll = this.yawHome = this.lowT = 0;
    this.artCine = this.artBlend = this.artWait = 0;
    this.artSeen.clear();
    this.artQuick = false;
    this.noticeT = [0, 0];
    this.notice = [null, null];
    this.modFired = [{}, {}];
    for (const card of this.cards) {
      card.t = CARD_HOLD;
      card.label.mesh.visible = card.spin.visible = false;
    }
    this.artOn = false;
    this.ghosted.clear(); // those materials went with the last fight
    this.intro = 1;
    this.sinceKill = -1;
    this.winK = this.endK = 0;
    this.camReady = false;
    this.hudKey = '';
    this.combo = [{ n: 0, t: 0 }, { n: 0, t: 0 }];
    for (const v of this.comboViz) {
      v.sprite.visible = v.bar.visible = false;
      v.shown = 0;
      v.placed = false;
    }
    this.lag = [MAX_HP, MAX_HP];
    this.lagHold = [0, 0];
    this.hudFx = [0, 1].map(() => ({ hit: 9, dmg: 0, hp: MAX_HP, gain: 9, got: 0, meter: 0, chunks: [] }));
    for (const o of this.tagRoot.children) {
      const m = (o as THREE.Sprite).material;
      if (!m.userData.sharedMap) m.map?.dispose();
      m.dispose();
    }
    this.tagRoot.clear();
    for (const g of this.waveViz.values()) this.dropWave(g);
    this.waveViz.clear();
    this.endCard.mesh.visible = false;
    this.ultCard.mesh.visible = false;
    this.sp.life.fill(0);
    this.rk.kind.fill(0);
    this.rule = d.rule;
    this.blow.x = d.wind.x;
    this.blow.z = -d.wind.y;
    this.buildField(stageFor(d.seed, d.swords[0].id, d.swords[1].id, this.stagePick));
    this.rigs = [
      this.buildRig(d.swords[0].color, d.swords[0].name, d.swords[0]),
      this.buildRig(d.swords[1].color, d.swords[1].name, d.swords[1]),
    ];
    this.worn = [{ key: '', items: [] }, { key: '', items: [] }]; // the old fighters, and what they wore, are gone
    this.vs = { on: this.introCard, t: 0 };
    // The swords as the card shows them: each lying along the cut, far bigger than its fighter.
    for (const old of this.vsSwords) this.vsSwordScene.remove(old.turn);
    this.vsSwords = ([0, 1] as const).map((i) => {
      const turn = new THREE.Group();
      const roll = new THREE.Group();
      turn.rotation.z = VS_ANGLE + (i === 0 ? 0 : Math.PI); // each points at the other's half
      const blade = buildSwordArt(d.swords[i].id);
      if (blade) {
        // The blade runs along x over one unit and is drawn to be stretched: stretch it to size and centre it.
        const long = new THREE.Group();
        const L = 640;
        long.scale.set(L, L / 139, L / 139);
        long.position.x = -0.42 * L;
        long.add(blade);
        roll.add(long);
      }
      turn.add(roll);
      this.vsSwordScene.add(turn);
      return { turn, roll };
    });
    this.vsQuad.visible = false;
    for (const i of [0, 1] as const) {
      const sword = d.swords[i];
      const tone = (this.vsMat.uniforms[i === 0 ? 'colA' : 'colB'].value as THREE.Color).setHex(sword.color);
      if (i === 1) {
        // Two swords of one colour would make one flat card: the lower half goes to the deep end of it.
        const a = { h: 0, s: 0, l: 0 };
        const b = { h: 0, s: 0, l: 0 };
        this.tmpColor.setHex(d.swords[0].color).getHSL(a);
        tone.getHSL(b);
        const apart = Math.min(Math.abs(a.h - b.h), 1 - Math.abs(a.h - b.h));
        if (apart < 0.07 && Math.abs(a.l - b.l) < 0.2) tone.setHSL((b.h + 0.94) % 1, b.s, b.l * 0.42);
      }
      this.vsNames[i].mesh.visible = false;
      const artName = d.kits[i].art[0];
      const glow = '#' + new THREE.Color(d.kits[i].color).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
      this.vsNames[i].paint((ctx, w, h) => {
        ctx.textAlign = i === 0 ? 'left' : 'right';
        const x = i === 0 ? 44 : w - 44;
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        let size = 112;
        ctx.font = display(size);
        const wide = ctx.measureText(sword.name).width;
        if (wide > 740) ctx.font = display((size = Math.floor((size * 740) / wide)));
        const y = h / 2 + (i === 0 ? 22 : -4);
        ctx.strokeStyle = css(INK);
        ctx.lineWidth = 14;
        ctx.strokeText(sword.name, x, y);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(sword.name, x, y);
        // Under it, small, what the sword does: the name of its art, in the colour of its light.
        if (artName) {
          ctx.font = text(40, 900);
          ctx.lineWidth = 10;
          // On the side away from the cut, so it never runs under the VS.
          const at = i === 0 ? y - size * 0.5 - 34 : y + size * 0.5 + 34;
          ctx.strokeText(artName, x + (i === 0 ? 6 : -6), at);
          ctx.fillStyle = glow;
          ctx.fillText(artName, x + (i === 0 ? 6 : -6), at);
        }
      });
    }
    this.vsMark.mesh.visible = false;
    this.fxState = [0, 1].map(() => ({ sink: 0, moteT: 0, moteN: 0, burn: false, chill: false, ringT: 0, big: 1, posing: false, pulseAt: 0, pop: 0, phase: '', swingT: 0, auraT: 0, fused: false, size: 1, vel: {} as Record<string, number> }));
    for (const v of this.zoneViz.values()) {
      this.fxRoot.remove(v.g);
      for (const m of v.mats) m.dispose();
    }
    this.zoneViz.clear();
    this.relicViz = [0, 1].map(() =>
      Array.from({ length: 6 }, () => {
        const m = new THREE.Mesh(this.bitGeo, this.hdr(0xffffff, 0.8, 0.2));
        m.scale.setScalar(22);
        m.visible = false;
        this.matchRoot.add(m);
        return m;
      }),
    );
    this.relicIcon = [0, 1].map(() =>
      Array.from({ length: 6 }, () => {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, fog: false }));
        sp.scale.setScalar(74);
        sp.visible = false;
        sp.renderOrder = 11;
        this.tagRoot.add(sp);
        return sp;
      }),
    );
    // Spirit blades: up to seven small swords that circle the fighter who has gathered them.
    this.orbViz = [0, 1].map((i) =>
      Array.from({ length: 7 }, () => {
        // Bright enough to read as spirit blades, not so bright that they bloom into blobs.
        const m = new THREE.Mesh(this.bitGeo, this.hdr(d.kits[i].color, 0.55, 0.15));
        m.scale.set(7, 52, 14);
        m.visible = false;
        this.matchRoot.add(m);
        return m;
      }),
    );
    // Under the names: each sword's art and the modifiers it carries.
    for (const v of this.pickupViz.values()) this.dropPickup(v);
    this.pickupViz.clear();
    // Under the names: each sword's art and the modifiers it carries, set as running text.
    // Something just picked up is spelled out on a new line of its own; the description
    // fades, and a modifier's name then takes its place in the row with the others.
    this.repaintMods = () => this.modCard.paint((ctx, full) => {
      const w = full - EDGE * 2;
      ctx.save();
      ctx.translate(EDGE, 0);
      type Bit = { text: string; color: number; alpha: number; font: string; width: number; gap: number; chip?: boolean; fired?: number };
      const ART = display(28);
      const NAME = text(24, 700);
      const SAY = text(22, 500);
      for (const i of [0, 1] as const) {
        const left = i === 0;
        const kit = d.kits[i];
        const tier = d.tiers[i];
        const note = this.noticeT[i] > 0 ? this.notice[i] : null;
        const fade = Math.min(1, this.noticeT[i] / 0.7);
        const rows: Bit[][] = [];
        let row: Bit[] = [];
        const bit = (text: string, color: number, font: string, alpha = 1, gap = 14, chip = false): void => {
          ctx.font = font;
          const width = ctx.measureText(text).width + (chip ? 24 : 0);
          const used = row.reduce((sum, b) => sum + b.width + b.gap, 0);
          if (used + width > 480 && row.length > 0) {
            rows.push(row);
            row = [];
          }
          row.push({ text, color, alpha, font, width, gap, chip });
        };
        const say = (text: string): void => {
          for (const word of text.split(' ')) bit(word, CREAM, SAY, fade, 7);
        };
        const breakRow = (): void => {
          if (row.length > 0) rows.push(row);
          row = [];
        };
        if (kit.art[0]) bit(kit.art[tier - 1] + (tier > 1 ? `  · ${levelName(tier)}` : ''), kit.color, ART);
        breakRow();
        // The modifier just picked up is held back from the row while it is being described.
        const mods = note?.where === 'mod' ? d.mods[i].slice(0, -1) : d.mods[i];
        // Each relic's name is written in the colour of its rarity.
        for (const id of mods) {
          bit(MODS[id].name, rarityColour(id), NAME);
          if (this.modFired[i][id] !== undefined) row[row.length - 1].fired = this.modFired[i][id];
        }
        breakRow();
        if (note) {
          // Always on a line of its own: the name, then what it does. A modifier's name
          // stays solid, since it is about to rejoin the row above; the rest fades.
          bit(note.title, note.color, NAME, note.where === 'mod' ? 1 : fade);
          say(note.text);
          breakRow();
        }
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = css(INK);
        let y = 24;
        for (const line of rows.slice(0, 7)) {
          const total = line.reduce((sum, b) => sum + b.width + b.gap, 0) - line[line.length - 1].gap;
          let x = left ? 0 : w - total;
          for (const b of line) {
            ctx.font = b.font;
            ctx.globalAlpha = b.alpha;
            if (b.chip) {
              ctx.beginPath();
              ctx.roundRect(x, y - 15, b.width, 30, 8);
              ctx.fillStyle = 'rgba(12, 10, 24, 0.86)';
              ctx.fill();
              ctx.lineWidth = 2.5;
              ctx.strokeStyle = css(b.color);
              ctx.stroke();
              ctx.strokeStyle = css(INK);
              ctx.fillStyle = css(b.color);
              ctx.fillText(b.text, x + 12, y + 1);
            } else if (b.fired !== undefined) {
              // Gone off: the letters hop one after another, left to right, each flashing white at the top.
              ctx.lineWidth = 6;
              let lx = x;
              let n = 0;
              for (const ch of b.text) {
                const up = Math.sin(Math.PI * clamp((b.fired - n * MOD_WAVE_LAG) / MOD_WAVE_HOP, 0, 1));
                ctx.strokeText(ch, lx, y - 12 * up);
                ctx.fillStyle = css(new THREE.Color(b.color).lerp(new THREE.Color(0xffffff), up * 0.75).getHex());
                ctx.fillText(ch, lx, y - 12 * up);
                lx += ctx.measureText(ch).width;
                n++;
              }
            } else {
              ctx.lineWidth = b.font === ART ? 8 : 6;
              ctx.strokeText(b.text, x, y);
              ctx.fillStyle = css(b.color);
              ctx.fillText(b.text, x, y);
            }
            x += b.width + b.gap;
          }
          y += line[0].font === ART ? 40 : line[0].chip ? 36 : 29;
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    });
    this.repaintMods();
  }

  /** Blocky humanoid facing local +x, y up, +z to its right. Sword in the right hand. */
  private buildRig(color: number, name: string, def: { id: string; color: number; weight: number; spin: number; reach: number }): Rig {
    const c = new THREE.Color(color);
    const light = c.clone().lerp(new THREE.Color(0xffffff), 0.42).getHex();
    const gold = lambert(GOLD);
    const quick = clamp((def.spin - 4.6) / 1.8, 0, 1);

    // The creature itself. Its ears, hat, earring, belly, face and the rest come from the blade.
    const parts = buildFighter(lookFor(def));
    const { root, body, upper, head, armR, armL, wrist, legL, legR, eyes, brows, mouth, glow, tailAnchor, scarfColour, mood, browY, hip } = parts;
    const scarfMat = lambert(scarfColour);

    // Headband tails: two streamers that trail behind a moving fighter. Quick blades wear them long.
    const tails: Tail[] = [];
    const segs = 4 + Math.round(quick * 3);
    for (const side of tailAnchor ? [-1, 1] : []) {
      const meshes: THREE.Mesh[] = [];
      for (let k = 0; k < segs; k++) {
        const m = new THREE.Mesh(this.bitGeo, k === segs - 1 ? gold : scarfMat);
        m.castShadow = true;
        m.scale.set(TAIL_SEG, 3, 13 - k * 1.1);
        meshes.push(m);
        this.matchRoot.add(m);
      }
      tails.push({ side, meshes, pts: new Float32Array((segs + 1) * 3), init: false });
    }

    // Sword continues the arm: built along +x, then turned to point down the arm.
    const sword = new THREE.Group();
    sword.rotation.z = -Math.PI / 2;
    wrist.add(sword);
    // A drawn sword brings its own handle; the others get the stock grip, guard and pommel.
    if (!hasSwordArt(def.id)) sword.add(box(12, 12, 12, gold, -18, 0, 0), box(26, 8, 8, lambert(0x4a2f25), 0, 0, 0), box(10, 14, 46, gold, 18, 0, 0));
    const blade = new THREE.Group(); // unit length, scaled to the blade's reach
    blade.position.x = 24;
    const bladeMat = lambert(STEEL, 0x30363f);
    const stripe = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 2.6 });
    blade.add(...swordShape(def.id, bladeMat, stripe));
    const tip = new THREE.Object3D();
    tip.position.x = 1;
    const mid = new THREE.Object3D();
    mid.position.x = 0.2;
    blade.add(tip, mid);
    sword.add(blade);

    const halo = this.floorGlow(color, 320, 0.75);

    // Spectator aids. A solid ring marks where the fighter is on the ground at all times,
    // and a tether joins it to them when they are in the air, so height is never ambiguous.
    const flatMat = (opacity: number) =>
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: false });
    const mark = new THREE.Mesh(new THREE.RingGeometry(60, 72, 40), flatMat(0.95));
    mark.rotation.x = -Math.PI / 2;
    const tether = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 5), flatMat(0.55));
    tether.visible = false;

    // The path just run, drawn on the grass: the loops and passes become visible shapes.
    const pathGeo = new THREE.BufferGeometry();
    const pathCol = new Float32Array(PATH_N * 6);
    const pathIdx: number[] = [];
    for (let k = 0; k < PATH_N; k++) {
      const fade = Math.pow(1 - k / (PATH_N - 1), 1.5) * 0.8;
      for (let v = 0; v < 2; v++) pathCol.set([c.r * fade, c.g * fade, c.b * fade], (k * 2 + v) * 3);
      if (k < PATH_N - 1) {
        const a = k * 2;
        pathIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATH_N * 6), 3));
    pathGeo.setAttribute('color', new THREE.BufferAttribute(pathCol, 3));
    pathGeo.setIndex(pathIdx);
    const path = new THREE.Mesh(
      pathGeo,
      new THREE.MeshBasicMaterial({
        vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      }),
    );
    path.frustumCulled = false;

    // Name tag: a fixed size on screen however far the camera pulls back.
    const tagTex = canvasTexture(256, 96, (ctx) => {
      ctx.lineJoin = 'round';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = text(40, 800);
      ctx.lineWidth = 10;
      ctx.strokeStyle = css(INK);
      ctx.strokeText(name.toUpperCase(), 128, 30, 240);
      ctx.fillStyle = css(light);
      ctx.fillText(name.toUpperCase(), 128, 30, 240);
      ctx.beginPath();
      ctx.moveTo(108, 58);
      ctx.lineTo(148, 58);
      ctx.lineTo(128, 88);
      ctx.closePath();
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.fillStyle = css(color);
      ctx.fill();
    });
    const tag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tagTex, depthTest: false, transparent: true, sizeAttenuation: false, fog: false }),
    );
    tag.scale.set(0.052, 0.0195, 1);
    tag.center.set(0.5, 0);
    tag.renderOrder = 13;
    this.tagRoot.add(tag);
    // Glow that swells around a fighter charging a burst or a projectile.
    const aura = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }),
    );
    aura.material.userData.sharedMap = true;
    aura.visible = false;
    this.tagRoot.add(aura);

    const geo = new THREE.BufferGeometry();
    const colors = new Float32Array(TRAIL_N * 6);
    const idx: number[] = [];
    for (let k = 0; k < TRAIL_N; k++) {
      const fade = Math.pow(1 - k / (TRAIL_N - 1), 2);
      for (let v = 0; v < 2; v++) colors.set([c.r * fade, c.g * fade, c.b * fade], (k * 2 + v) * 3);
      if (k < TRAIL_N - 1) {
        const a = k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const trailPts = new Float32Array(TRAIL_N * 6);
    geo.setAttribute('position', new THREE.BufferAttribute(trailPts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(idx);
    const trailMat = new THREE.MeshBasicMaterial({
      vertexColors: true, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const trail = new THREE.Mesh(geo, trailMat);
    trail.frustumCulled = false;

    this.matchRoot.add(halo, path, mark, tether, root, trail);
    return {
      parts, root, body, upper, head, armR, armL, wrist, legL, legR, blade, bladeMat, tip, mid, eyes,
      glow, halo, trail, trailMat, trailPts, trailInit: false, trailGain: 0.3,
      pose: { ...REST },
      face: null, color, flash: 0, stride: 0, ghostT: 0, parryT: 9, shakeT: 0, shakeLen: 0, shakeAmp: 0, dustT: 0, auraT: 0, px: 0, pz: 0, speed: 0,
      mark, tether, path, pathPts: new Float32Array(PATH_N * 2), pathT: 0, pathInit: false, tag,
      brows, mouth, tails, tailAnchor,
      mood, browY,
      hip,
      gatherT: 0, pulseT: 0, rockT: 0, aura,
    };
  }

  // --- events ---------------------------------------------------------------

  /** A word over a fighter's head: a modifier gained, or some other news about them. */
  announce(d: Duel, side: Side, text: string, scale = 0.8, lift = 240): void {
    const f = d.fighters[side];
    this.callout(text.toUpperCase(), f.x, f.y, d.swords[side].color, scale, lift);
  }

  /** Whether an art gets its close-up and slow motion. */
  closeUps = true;

  /**
   * A short close-up of an exchange between the two fighters, a parry or a great escape,
   * using the art close-up's camera, bars and card.
   */
  private moment(by: Side, title: string, name: string, color: number, says: string, hold: number, slow = ART_SLOW): void {
    if (!this.closeUps || this.artCine > 0 || this.artWait > 0) return; // never cut across an art's own close-up
    this.artSlow = slow;
    this.artQuick = false;
    this.cardStay = 0;
    this.artWait = 0.01;
    this.artCine = 0;
    this.artLen = hold;
    this.artUlt = false;
    this.artDuo = true;
    this.artSlip = null;
    this.artBy = by;
    this.artCard.paint((ctx, w) => {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.font = text(26, 800);
      ctx.fillStyle = css(CREAM);
      ctx.lineWidth = 6;
      ctx.strokeStyle = css(INK);
      ctx.strokeText(name, w / 2, 26);
      ctx.fillText(name, w / 2, 26);
      ctx.font = display(71);
      ctx.lineWidth = 12;
      ctx.strokeStyle = css(INK);
      ctx.strokeText(title, w / 2, 94, w - 80);
      ctx.fillStyle = css(color);
      ctx.fillText(title, w / 2, 94, w - 80);
      ctx.font = text(30, 500);
      ctx.fillStyle = css(CREAM);
      const lines: string[] = [];
      let line = '';
      for (const word of says.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (ctx.measureText(next).width > 720 && line) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      lines.push(line);
      ctx.lineWidth = 7;
      ctx.strokeStyle = css(INK);
      lines.slice(0, 3).forEach((t, k) => {
        ctx.strokeText(t, w / 2, 164 + k * 36);
        ctx.fillText(t, w / 2, 164 + k * 36);
      });
    });
  }

  /** Spell out what a fighter just picked up: beside its name in their list if it has one there, else on a line of its own. */
  /** A sword stood on its point for a card: about 130 units tall, turning about its own length. */
  private swordForCard(id: string): THREE.Object3D | null {
    const blade = buildSwordArt(id);
    if (!blade) return null;
    // The blade runs along x over one unit, drawn to be stretched to a sword's length: stretch it, centre it, stand it up.
    const long = new THREE.Group();
    long.scale.set(128, 0.92, 0.92);
    long.position.x = -0.42 * 128;
    long.add(blade);
    const up = new THREE.Group();
    up.rotation.z = Math.PI / 2 - 0.35;
    up.add(long);
    return up;
  }

  /**
   * Put up the bottom card on one side: a name in its own colour, what it does, a tag under
   * that saying what kind of thing it is, and the thing itself turning beside the words.
   */
  private showCard(side: Side, heading: string, title: string, body: string, color: number, model: THREE.Object3D | null): void {
    const card = this.cards[side];
    card.t = 0;
    for (const m of card.mats) m.dispose();
    card.mats = [];
    card.spin.clear();
    card.spin.rotation.set(0.22, 0, 0);
    if (model) {
      // Drawn with the panels, not before them, so it sits on its card and not under it.
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = (mesh.material as THREE.Material).clone();
        mat.transparent = true;
        mat.depthTest = true;
        mat.depthWrite = true;
        mesh.material = mat;
        mesh.renderOrder = 3.4;
        mesh.castShadow = false;
        card.mats.push(mat);
      });
      card.spin.add(model);
    }
    const inset = model ? 172 : 28;
    card.label.paint((ctx, w, h) => {
      // No panel: the words sit straight on the fight, outlined, over a soft dark patch that
      // is strongest behind them and gone by the edges, just enough to read against any ground.
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(1, h / w);
      const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, w / 2);
      shade.addColorStop(0, 'rgba(10, 8, 20, 0.62)');
      shade.addColorStop(0.55, 'rgba(10, 8, 20, 0.36)');
      shade.addColorStop(1, 'rgba(10, 8, 20, 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(-w / 2, -w / 2, w, w);
      ctx.restore();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = css(INK);
      const room = w - inset - 16;
      // What it does, wrapped to the room there is: at most three lines.
      ctx.font = text(21, 800);
      const lines: string[] = [];
      let line = '';
      for (const word of body.split(' ')) {
        const tried = line ? line + ' ' + word : word;
        if (ctx.measureText(tried).width > room && line) {
          lines.push(line);
          line = word;
        } else line = tried;
      }
      if (line) lines.push(line);
      if (lines.length > 3) lines.splice(2, lines.length - 2, lines[2].replace(/W*w+$/, '') + '…');
      // Name, words and tag are set as one block, centred in the height of the card.
      const tall = 40 + lines.length * 25 + 38;
      let y = (h - tall) / 2 + 34;
      ctx.font = display(37);
      ctx.lineWidth = 10;
      ctx.strokeText(title, inset, y, room);
      ctx.fillStyle = css(color);
      ctx.fillText(title, inset, y, room);
      ctx.font = text(21, 800);
      ctx.lineWidth = 7;
      ctx.fillStyle = css(CREAM);
      for (const l of lines) {
        y += 25;
        ctx.strokeText(l, inset, y);
        ctx.fillText(l, inset, y);
      }
      // The tag under them: a slab of its own colour with the lettering cut out of it in ink.
      ctx.font = text(19, 900);
      const tagW = ctx.measureText(heading).width + 24;
      y += 14;
      ctx.beginPath();
      ctx.roundRect(inset, y, tagW, 28, 6);
      ctx.fillStyle = css(color);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = css(INK);
      ctx.textBaseline = 'middle';
      ctx.fillText(heading, inset + 12, y + 15);
    });
  }

  /** `cut` is how far an art's cut-in has come in, 0 to 1: the cards give way to it. */
  private updateCards(real: number, cut: number): void {
    // A close shot has the frame to itself. A card that is up when one starts drops out of the
    // way and stops its clock; when the shot is over it comes back up and is given its time again.
    const busy = cut > 0.05;
    for (const card of this.cards) {
      if (card.t >= CARD_HOLD) {
        card.label.mesh.visible = card.spin.visible = false;
        card.away = 0;
        continue;
      }
      card.away += ((busy ? 1 : 0) - card.away) * (1 - Math.exp(-(busy ? 14 : 9) * real));
      if (busy) card.t = Math.min(card.t, CARD_HOLD - 1.8); // at least this long to be read once it is back
      else card.t += real;
      // Up from under the frame, hold, and back down.
      const k = Math.min(1, card.t / 0.25, (CARD_HOLD - card.t) / 0.3);
      const e = 1 - (1 - Math.max(0, k)) ** 3;
      const here = e * (1 - card.away);
      const y = CARD_Y - (1 - here) * (CARD_H + 60);
      card.label.mesh.visible = true;
      card.label.mesh.position.y = y;
      (card.label.mesh.material as THREE.MeshBasicMaterial).opacity = here;
      for (const m of card.mats) m.opacity = 1 - card.away;
      card.spin.visible = card.away < 0.9;
      card.spin.position.y = y;
      card.spin.rotation.y += real * 2.4;
      // It lands a little big and settles.
      card.spin.scale.setScalar(1 + Math.max(0, 1 - card.t / 0.35) * 0.35);
    }
  }

  private showNotice(side: Side, title: string, text: string, color: number, where: 'mod' | 'art' | 'own' = 'own'): void {
    this.notice[side] = { where, title, text, color };
    this.noticeT[side] = NOTICE_HOLD;
    this.repaintMods();
  }

  /** How fast the fight should run right now: slowed while an art's close-up is on screen. */
  timeScale(): number {
    if (this.vs.on && this.vs.t < VS_HOLD) return 0; // nobody moves until the card parts
    if (this.batSlow) return this.batScale; // the last swing of a juggle comes round slowly
    if (this.midSwing) return 0.2; // the blade coming round in the air, and going on through
    if (this.midSlow) return 0.5; // gathering for the midair followup: slow, until the leap
    if (this.artCine <= 0) return 1;
    // A repeat eases the fight down and back up over longer than the introduction's hard stop.
    const edge = this.artQuick ? Math.min(1, (this.artLen - this.artCine) / 0.22, this.artCine / 0.3) : Math.min(1, (this.artLen - this.artCine) / 0.1, this.artCine / 0.12);
    return 1 - (1 - this.artSlow) * edge;
  }

  onDuelEvent(e: DuelEvent, d: Duel): void {
    // The colour a sword's blows are drawn in: its own, unless that is a grey, in which case its art's.
    const col = (i: Side) => {
      const c = d.swords[i].color;
      this.tmpColor.setHex(c).getHSL(this.hslTmp);
      return this.hslTmp.s < 0.22 ? d.kits[i].color : c;
    };
    // Whoever a hit lands on shakes for the length of its hold; whoever landed it shakes a little too.
    const feel = hitFeel(e);
    if (feel.shake > 0 && this.rigs.length >= 2) {
      const len = feelLength(feel) + 0.05;
      const start = (side: Side, amp: number) => {
        const rig = this.rigs[side];
        if (amp * 0.5 < rig.shakeAmp * Math.max(0, 1 - rig.shakeT / Math.max(1e-3, rig.shakeLen)) ** 2) return; // a harder one is still going
        rig.shakeT = 0;
        rig.shakeLen = len;
        rig.shakeAmp = amp;
      };
      if (e.type === 'hit') {
        start((1 - e.attacker) as Side, feel.shake);
        start(e.attacker, feel.shake * 0.3);
      } else if (e.type === 'parry') {
        start(e.attacker, feel.shake);
        start(e.fighter, feel.shake * 0.4);
      } else if (e.type === 'clash') {
        start(0, feel.shake * 0.7);
        start(1, feel.shake * 0.7);
      } else if (e.type === 'land' || e.type === 'crash' || e.type === 'death') start(e.fighter, feel.shake);
    }
    switch (e.type) {
      case 'pickup': {
        // An orb taken: say what it was, in its own colour, over the fighter who took it.
        const f = d.fighters[e.fighter];
        const color = e.kind === 'mod' ? MOD_COLOUR[e.mod ?? ''] ?? GOLD : LEAF;
        this.ring(e.x, e.y, color, 260);
        this.burst(e.x, e.y, 60, 22, color, 700);
        this.star(e.x, e.y, 70, 260, color);
        if (e.kind === 'mod' && e.mod) {
          this.callout(`+ ${MODS[e.mod].name.toUpperCase()}`, f.x, f.y, rarityColour(e.mod), 0.75, 240);
          if (e.pop) {
            // Knocked into it: the box bursts open round them.
            this.callout('POP!', e.x, e.y, GOLD, 0.8, 150);
            this.burst(e.x, e.y, 70, 26, GOLD, 900);
            this.ring(e.x, e.y, GOLD, 320);
            this.debris(e.x, e.y, 8, 520);
          }
          this.showCard(e.fighter, `${rarityOf(e.mod)[0].toUpperCase()}${rarityOf(e.mod).slice(1)}`, MODS[e.mod].name, MODS[e.mod].text, rarityColour(e.mod), buildRelicArt(e.mod, 124, true));
        } else {
          this.callout(`+${Math.round(e.heal)} HP`, f.x, f.y, LEAF, 0.75, 240);
          this.showNotice(e.fighter, 'Healing', `Restores ${Math.round(e.heal)} health.`, LEAF);
        }
        this.repaintMods();
        break;
      }
      case 'awaken': {
        // Enough damage dealt: the sword's art wakes to its next form.
        const f = d.fighters[e.fighter];
        const kit = d.kits[e.fighter];
        this.showCard(e.fighter, levelName(e.form), kit.art[e.form - 1], kit.text[e.form - 1], kit.color, this.swordForCard(d.swords[e.fighter].id));
        this.repaintMods();
        this.callout(e.form >= 3 ? `${d.swords[e.fighter].name.toUpperCase()} AWOKEN!` : `LEVEL ${e.form}!`, f.x, f.y, kit.color, 1, 280);
        this.ring(f.x, f.y, kit.color, 520);
        this.ring(f.x, f.y, WAKE, 320);
        this.burst(f.x, f.y, CHEST, 30, kit.color, 900);
        this.flash = Math.max(this.flash, 0.2);
        this.hudKey = '';
        break;
      }
      case 'last_stand': {
        // Nearly beaten: the ultimate fills at once, and the fight says so.
        const f = d.fighters[e.fighter];
        this.callout('LAST STAND!', f.x, f.y, col(e.fighter), 1.15, 300);
        this.ring(f.x, f.y, col(e.fighter), 620);
        this.ring(f.x, f.y, CREAM, 380);
        this.burst(f.x, f.y, CHEST, 36, col(e.fighter), 1000);
        this.flash = Math.max(this.flash, 0.25);
        this.shake = Math.max(this.shake, 18);
        this.hudKey = '';
        break;
      }
      case 'sig': {
        // The sword's own art: its name, in its element's colour, and a flare where it starts.
        const f = d.fighters[e.fighter];
        const color = d.kits[e.fighter].color;
        // Cut in close on the fighter, and name the art and what it does along the bottom.
        if (!this.closeUps) {
          // The test page can switch the close-up off to see the art from the steady camera.
          this.callout(e.name.toUpperCase(), f.x, f.y, color, 1, 300);
          this.ring(f.x, f.y, color, 300);
          break;
        }
        this.artSlip = null;
        this.artWait = ART_WAIT;
        this.artCine = 0;
        // The first time a fighter uses their art (and their ultimate) it is introduced: the bars, its name, what it
        // does, held long enough to read. After that the same card is shown, but only for the short, gentler close-up.
        // Once a fight each, whatever level the sword has reached since: the card at the bottom already announces a new level.
        const key = `${e.fighter}:${e.ult ? 'u' : 'a'}`;
        const quick = this.artSeen.has(key);
        this.artSeen.add(key);
        this.artQuick = quick;
        this.cardStay = quick ? 1.1 : 0;
        this.artLen = quick ? (e.ult ? 1.05 : 0.85) : e.ult ? ART_HOLD_ULT : ART_HOLD;
        this.artUlt = e.ult;
        this.artDuo = false;
        this.artSlow = quick ? 0.3 : ART_SLOW;
        this.artBy = e.fighter;
        const kit = d.kits[e.fighter];
        const title = e.name + (!e.ult && e.tier > 1 ? `  · ${levelName(e.tier)}` : '');
        this.artCard.paint((ctx, w) => {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.font = text(26, 800);
          ctx.fillStyle = css(CREAM);
          const head = e.ult ? `${d.swords[e.fighter].name}, ultimate art` : `${d.swords[e.fighter].name}, ${kit.cost}% energy`;
          ctx.lineWidth = 6;
          ctx.strokeStyle = css(INK);
          ctx.strokeText(head, w / 2, 26);
          ctx.fillText(head, w / 2, 26);
          ctx.font = display(71);
          ctx.lineWidth = 12;
          ctx.strokeStyle = css(INK);
          ctx.strokeText(title, w / 2, 94, w - 80);
          ctx.fillStyle = css(color);
          ctx.fillText(title, w / 2, 94, w - 80);
          // The description, wrapped to two or three short lines.
          ctx.font = text(30, 500);
          ctx.fillStyle = css(CREAM);
          const words = (e.ult ? kit.ult[1] : kit.text[e.tier - 1]).split(' ');
          const lines: string[] = [];
          let line = '';
          for (const word of words) {
            const next = line ? `${line} ${word}` : word;
            if (ctx.measureText(next).width > 720 && line) {
              lines.push(line);
              line = word;
            } else line = next;
          }
          lines.push(line);
          // On the picture now, not on a black bar: outlined so it reads over anything.
          ctx.lineWidth = 7;
          ctx.strokeStyle = css(INK);
          lines.slice(0, 3).forEach((text, k) => {
            ctx.strokeText(text, w / 2, 164 + k * 36);
            ctx.fillText(text, w / 2, 164 + k * 36);
          });
        });
        if (e.ult) {
          this.flash = Math.max(this.flash, 0.15);
          this.ring(f.x, f.y, CREAM, 520);
          this.burst(f.x, f.y, CHEST, 14, color, 1000);
        }
        this.ring(f.x, f.y, color, 300);
        this.burst(f.x, f.y, CHEST, 8, color, 700);
        break;
      }
      case 'blink': {
        // Gone from one place, there in another: an afterimage, a streak between, a splash on arrival.
        const color = d.kits[e.fighter].color;
        const z0 = CHEST + (e.z0 ?? 0);
        const z1 = CHEST + (e.z1 ?? 0); // it may be to somewhere in the air
        // Gone and somewhere else: the steady camera goes after them at once instead of drifting over.
        this.catchUp = Math.max(this.catchUp, 1.2);
        // In the close-up, a blink to the opponent's side makes it a shot of the two of them.
        if (this.artOn && e.fighter === this.artBy) this.artDuo = true;
        this.ghost(this.rigs[e.fighter], 0.8);
        this.streak(e.x0, e.y0, z0, e.x1, e.y1, z1, color, 46);
        this.star(e.x1, e.y1, z1, 240, CREAM);
        this.burst(e.x0, e.y0, z0, 10, color, 420);
        this.burst(e.x1, e.y1, z1, 10, color, 420);
        break;
      }
      case 'zone': {
        const color = d.kits[e.fighter].color; // the trail or the patch is made of whatever the sword's art is
        // A field covers the whole clearing, so it is only a wash; a trap is small and plain to see.
        const mats = [this.warnMat(bandColor(color, 'body').getHex(), e.kind === 'fire' ? 0.5 : e.kind === 'field' ? 0.12 : e.kind === 'trap' ? 0.45 : 0.4, e.kind === 'fire' ? 1 : e.kind === 'trap' ? 0.4 : 0), this.warnMat(e.kind === 'fire' ? 0xffd24a : e.kind === 'trap' ? CREAM : color, 0.9)];
        const g = new THREE.Group();
        const disc = new THREE.Mesh(this.discGeo, mats[0]);
        const rim = new THREE.Mesh(this.rimGeo, mats[1]);
        disc.scale.setScalar(e.r);
        rim.scale.setScalar(e.r);
        g.add(disc, rim);
        if (e.kind === 'grove') {
          // Flowers through the grass, so the grove still reads when the sparks thin out.
          for (let k = 0; k < 16; k++) {
            const a = this.rng.range(0, Math.PI * 2);
            const rr = Math.sqrt(this.rng.next()) * e.r * 0.9;
            const m = new THREE.Mesh(this.bitGeo, k % 3 ? mats[1] : this.hdrShared(d.kits[e.fighter].tint ?? PETAL));
            m.scale.set(14, 20 + this.rng.range(0, 16), 14);
            m.position.set(Math.cos(a) * rr, 12, Math.sin(a) * rr);
            g.add(m);
          }
          this.ring(e.x, e.y, color, e.r * 2);
          this.burst(e.x, e.y, 30, 30, color, 600);
        }
        g.position.set(e.x - HALF, 5, HALF - e.y);
        this.fxRoot.add(g);
        this.zoneViz.set(e.id, { g, mats, kind: e.kind, color, tint: d.kits[e.fighter].tint ?? PETAL });
        break;
      }
      case 'mod': {
        if (d.mods[e.fighter].includes(e.mod as ModId)) this.modFired[e.fighter][e.mod] = 0;
        // A sword modifier going off: name it where it happened.
        const color = col(e.fighter);
        if (e.mod === 'ricochet') {
          this.star(e.x, e.y, CHEST, 260, CREAM);
          this.burst(e.x, e.y, CHEST, 12, color, 520);
        } else if (e.mod === 'iceband') {
          // Ring of Rime: a blast of ice, and they are frozen where they stand.
          this.callout('FROZEN!', e.x, e.y, 0x6ac8ff, 1, 240);
          this.blastShape('moon', e.x, e.y, 260, 0x9ae0ff);
          this.ring(e.x, e.y, 0xffffff, 520);
          this.burst(e.x, e.y, CHEST, 50, 0xffffff, 900);
          this.shake = Math.max(this.shake, 24);
        } else if (e.mod === 'fireband') {
          // Ring of Cinders: a pillar of fire where they stood.
          this.callout('CINDERS!', e.x, e.y, 0xff6a1a, 0.9, 240);
          this.blastShape('geyser', e.x, e.y, 260, 0xff6a1a);
          this.burst(e.x, e.y, 80, 50, 0xffd24a, 900);
          this.shake = Math.max(this.shake, 20);
        } else if (e.mod === 'nova') {
          this.callout('LAST BREATH', e.x, e.y, 0xff5a8a, 1.1, 280);
          this.ring(e.x, e.y, 0xff5a8a, 960);
          this.star(e.x, e.y, CHEST, 700, 0xffffff);
          this.flash = Math.max(this.flash, 0.3);
        } else if (e.mod === 'missile') {
          this.callout('ROCKET!', e.x, e.y, 0xff9a3a, 0.7, 230);
          this.burst(e.x, e.y, CHEST + 40, 16, 0xffd24a, 700);
          this.dust(e.x, e.y, 3);
        } else if (e.mod === 'sticky') {
          this.callout('STUCK', e.x, e.y, 0xb8e04a, 0.6, 200);
          this.star(e.x, e.y, CHEST, 200, 0xb8e04a);
        } else if (e.mod === 'ghost') {
          this.star(e.x, e.y, CHEST, 300, 0xe8e4ff);
          this.burst(e.x, e.y, CHEST, 14, 0xe8e4ff, 500);
        } else if (e.mod === 'phoenix') {
          // Back from the last blow: a column of flame and the word for it.
          this.callout('PHOENIX!', e.x, e.y, 0xff8a2a, 1.1, 280);
          this.blastShape('geyser', e.x, e.y, 320, 0xff8a2a);
          this.ring(e.x, e.y, 0xffd24a, 520);
          this.flash = Math.max(this.flash, 0.4);
          this.shake = Math.max(this.shake, 30);
        } else if (e.mod === 'tiny') {
          this.callout('MISSED', e.x, e.y, 0x9affd8, 0.5, 150);
        } else if (e.mod === 'bramble') {
          this.burst(e.x, e.y, CHEST, 10, 0x6ab84a, 520);
        } else if (e.mod === 'moonshard') {
          this.star(e.x, e.y, CHEST, 240, 0xd0c8ff);
        } else if (e.mod === 'knuckle') {
          this.callout('DOUBLE!', e.x, e.y, 0xc8ccd8, 0.8, 200);
          this.star(e.x, e.y, CHEST, 380, 0xffffff);
        } else if (e.mod === 'frost') {
          this.callout('FROZEN!', e.x, e.y, FROST, 0.9, 220);
          this.ring(e.x, e.y, FROST, 260);
          this.burst(e.x, e.y, CHEST, 30, 0xffffff, 500);
        } else if (e.mod === 'lucky') {
          this.callout('LUCKY!', e.x, e.y, GOLD, 0.8, 200);
          this.star(e.x, e.y, CHEST, 380, GOLD);
        } else {
          this.callout(MODS[e.mod].name.toUpperCase() + '!', e.x, e.y, color, 0.7, 210);
        }
        break;
      }
      case 'pass': {
        this.streak(e.x0, e.y0, e.z0, e.x1, e.y1, e.z1, col(e.fighter), e.ult ? 50 : e.n === 6 ? 38 : 26);
        if (e.z0 <= 0) {
          this.dust(e.x0, e.y0, 4);
          this.burst(e.x0, e.y0, 12, 5, this.kicked[0], 320); // the ground kicked up at the push-off
          if (e.z1 > 60) this.ring(e.x0, e.y0, CREAM, 220); // leaving the ground
        }
        this.kick = Math.max(this.kick, 0.04);
        break;
      }
      case 'hit': {
        if (d.has(e.attacker, 'leech')) {
          // Leech: the life visibly runs back along a green thread.
          const a = d.fighters[e.attacker];
          this.streak(e.x, e.y, CHEST + e.z, a.x, a.y, CHEST + a.z, 0x7aff7a, 26);
          this.burst(a.x, a.y, CHEST + a.z, 8, 0x7aff7a, 300);
        }
        if (e.move === 'launcher' && d.has(e.attacker, 'skyward')) this.callout('SKYWARD!', e.x, e.y, 0x9ad0ff, 0.7, 260);
        const victim = (1 - e.attacker) as Side;
        const color = col(e.attacker);
        this.hitColor = color;
        this.rigs[victim].flash = 0.16;
        this.cheer = Math.min(2, this.cheer + 0.4 + e.damage / 30);
        const y = e.z + CHEST; // where the cut lands, in the air or on the ground
        if (e.move === 'launcher' || e.move === 'air' || e.move === 'spike') this.roll = (e.n % 2 === 0 ? 1 : -1) * (e.move === 'spike' ? 0.07 : 0.04);
        const heavy = e.launch || e.move === 'spike';
        // Only the big hits get a number; the HP bar and the combo counter carry the rest.
        if (heavy) this.damageNumber(e.x, e.y, e.damage, color, true, 1, e.z);
        this.combo[e.attacker] = { n: e.chain, t: 1.5 };
        this.lagHold[victim] = 0.6;
        // The cut itself: a crescent across the victim. Launchers, spikes and finishers
        // cut in a vertical plane; the rest sweep flat.
        const a = d.fighters[e.attacker];
        const vertical = e.move === 'launcher' || e.move === 'spike' || e.move === 'finisher' || e.move === 'juggle';
        const yaw = a.heading + (e.n % 2 === 0 ? -0.5 : 0.5);
        this.arc(e.x - HALF, y, HALF - e.y, heavy ? 230 : 170, color, (h, m) => {
          h.rotation.y = vertical ? a.heading : yaw;
          if (vertical) m.rotation.z = e.move === 'spike' ? -0.7 : 0.7;
          else m.rotation.x = -Math.PI / 2;
        }, 0.22);
        if (e.move === 'launcher') {
          // Up they go: a column of light from the ground and a ring where they stood.
          this.streak(e.x, e.y, -60, e.x, e.y, 520, color, 12);
          this.star(e.x, e.y, y, 320, CREAM);
          this.burst(e.x, e.y, CHEST, 16, color, 620);
          this.ring(e.x, e.y, color, 300);
          this.debris(e.x, e.y, 6, 480);
          this.dust(e.x, e.y, 5);
          this.shake = Math.max(this.shake, 22);
          this.kick = Math.max(this.kick, 0.08);
          this.flash = Math.max(this.flash, 0.18);
        } else if (e.move === 'air') {
          this.star(e.x, e.y, y, 260, CREAM);
          this.burst(e.x, e.y, y, 10, color, 520);
          this.ring(e.x, e.y, color, 190, y); // a ring hanging in the air at the point of contact
          this.shake = Math.max(this.shake, 13);
          this.kick = Math.max(this.kick, 0.05);
          if (e.chain === 4) this.callout('AIR COMBO!', e.x, e.y, GOLD, 0.6, e.z + 190);
        } else if (e.move === 'spike' && e.flat) {
          // The spike that goes across: a level line of light the way they leave, and no crater under it.
          const v = d.fighters[victim];
          const sp = Math.sqrt(v.vx * v.vx + v.vy * v.vy) || 1;
          this.star(e.x, e.y, y, 480, CREAM);
          this.burst(e.x, e.y, y, 28, color, 900);
          this.ring(e.x, e.y, CREAM, 380, y);
          this.streak(e.x, e.y, e.z, e.x + (v.vx / sp) * 1300, e.y + (v.vy / sp) * 1300, e.z + 20, color, 24);
          this.callout('LINE DRIVE!', e.x, e.y, color, 1.05, e.z + 220);
          this.shake = Math.max(this.shake, 34);
          this.kick = Math.max(this.kick, 0.14);
          this.flash = Math.max(this.flash, 0.45);
          this.speedLines = Math.max(this.speedLines, 0.9);
          this.impact = Math.max(this.impact, 0.09);
        } else if (e.move === 'spike') {
          this.star(e.x, e.y, y, 420, CREAM);
          this.burst(e.x, e.y, y, 22, color, 760);
          this.ring(e.x, e.y, CREAM, 300, y);
          this.streak(e.x, e.y, e.z, e.tx, e.ty, -80, color, 20); // the line they are driven down
          this.shake = Math.max(this.shake, 26);
          this.kick = Math.max(this.kick, 0.1);
          this.flash = Math.max(this.flash, 0.3);
          this.speedLines = Math.max(this.speedLines, 0.3);
          this.impact = Math.max(this.impact, 0.09);
        } else if (e.move === 'juggle') {
          // Batted back up: a flash at the blade and a line of light the way they go.
          this.star(e.x, e.y, y, 300, CREAM);
          this.burst(e.x, e.y, y, 12, color, 560);
          this.ring(e.x, e.y, color, 210, y);
          this.streak(e.x, e.y, e.z + 20, e.x, e.y, e.z + 380, color, 10);
          this.shake = Math.max(this.shake, 15);
          this.kick = Math.max(this.kick, 0.06);
          this.roll = (e.n % 2 === 0 ? 1 : -1) * 0.04;
          if (a.bats === 1) this.callout('JUGGLE!', a.x, a.y, GOLD, 0.7, 250); // over the one on the ground, clear of the bars
        } else if (e.move === 'homer') {
          // The baseball swing: everything at once, and a line across the clearing the way they went.
          const v = d.fighters[victim];
          const sp = Math.sqrt(v.vx * v.vx + v.vy * v.vy) || 1;
          this.star(e.x, e.y, y, 600, CREAM);
          this.burst(e.x, e.y, y, 44, color, 1000);
          this.ring(e.x, e.y, CREAM, 560, y);
          this.ring(e.x, e.y, color, 360);
          this.streak(e.x, e.y, y, e.x + (v.vx / sp) * 1500, e.y + (v.vy / sp) * 1500, y + 120, color, 26);
          this.debris(e.x, e.y, 14, 560);
          this.dust(e.x, e.y, 8);
          const own = FINISH_CALL[d.swords[e.attacker].id];
          // Sent up for a midair followup, it has its own word (see 'followup'), not this one.
          if (!v.rt.loft) this.callout(own ?? 'HOME RUN!', a.x, a.y, own ? d.kits[e.attacker].color : GOLD, 1.25, 300);
          // The sword's mark again, this time thrown outward from the blow, and the batter's
          // own aura bursting off them twice over.
          this.emblem(e.attacker, d.kits[e.attacker].element, color, d.kits[e.attacker].color, true);
          this.pulseShell(this.rigs[e.attacker], color, 2.2);
          this.pulseShell(this.rigs[e.attacker], CREAM, 1.5);
          this.ring(e.x, e.y, CREAM, 820, y);
          this.ring(a.x, a.y, color, 520);
          this.crater(a.x, a.y, 110, 2, 1.6); // the ground gives under the planted foot
          this.debris(a.x, a.y, 16, 640);
          this.fxState[e.attacker].pop = 1;
          this.shake = Math.max(this.shake, 60);
          this.kick = Math.max(this.kick, 0.22);
          this.flash = Math.max(this.flash, 0.9);
          this.speedLines = Math.max(this.speedLines, 1.3);
          this.cutForce = CUT_HOMER;
          this.impact = Math.max(this.impact, CUT_HOMER.length * CUT_HOLD);
        } else if (e.move === 'midair') {
          // The midair followup lands: the biggest single blow there is, high over the clearing.
          const v = d.fighters[victim];
          const sp = Math.sqrt(v.vx * v.vx + v.vy * v.vy) || 1;
          this.star(e.x, e.y, y, 760, CREAM);
          this.burst(e.x, e.y, y, 60, color, 1200);
          this.ring(e.x, e.y, CREAM, 760, y);
          this.ring(e.x, e.y, color, 1300, y);
          this.streak(e.x, e.y, y, e.x + (v.vx / sp) * 1900, e.y + (v.vy / sp) * 1900, 40, color, 34);
          this.emblem(e.attacker, d.kits[e.attacker].element, color, d.kits[e.attacker].color, true);
          this.pulseShell(this.rigs[e.attacker], color, 2.6);
          this.callout('MIDAIR FOLLOWUP!', e.x, e.y, GOLD, 1.35, e.z + 240);
          this.cheer = 2;
          this.shake = Math.max(this.shake, 70);
          this.kick = Math.max(this.kick, 0.26);
          this.flash = Math.max(this.flash, 1);
          this.speedLines = Math.max(this.speedLines, 1.5);
          this.midHit = 0.34; // held close, and slow, long enough to see the blade go through // the close shot holds for the freeze and most of its drawings
          this.midLine = Math.atan2(v.vx, -v.vy);
          this.cutForce = CUT_MIDAIR;
          this.impact = Math.max(this.impact, CUT_MIDAIR.length * CUT_HOLD);
        } else if (e.kind === 'ult') {
          this.star(e.x, e.y, CHEST, 520, CREAM);
          this.flurry(e.x, e.y, color);
          this.burst(e.x, e.y, CHEST, 40, color, 900);
          this.ring(e.x, e.y, CREAM, 560);
          this.debris(e.x, e.y, 26, 620);
          this.crater(e.x, e.y, 120, 2, 2.2);
          this.shake = 46;
          this.kick = 0.16;
          this.flash = 0.9;
          this.speedLines = 0.9;
          this.impact = 0.2;
        } else if (e.launch) {
          this.star(e.x, e.y, CHEST, 400, CREAM);
          this.burst(e.x, e.y, CHEST, 24, color, 780);
          this.ring(e.x, e.y, color, 380);
          this.debris(e.x, e.y, 8, 420);
          this.dust(e.x, e.y, 5);
          this.shake = Math.max(this.shake, 28);
          this.kick = Math.max(this.kick, 0.11);
          this.flash = Math.max(this.flash, 0.3);
          this.speedLines = Math.max(this.speedLines, 0.3);
          this.impact = Math.max(this.impact, 0.09);
        } else {
          this.star(e.x, e.y, CHEST, 240, CREAM);
          this.burst(e.x, e.y, CHEST, 10, color, 520);
          this.shake = Math.max(this.shake, 13);
          this.kick = Math.max(this.kick, 0.05);
        }
        break;
      }
      case 'beam': {
        // The beam itself: a bar of light down the lane, white at the core, shaking while it burns.
        const color = d.kits[e.fighter].color;
        const pitch = e.pitch ?? 0;
        // Two crossed ribbons down the lane in the three bands: dark edges, the art's colour, a white-hot
        // middle. It shudders while it burns, then is eaten away from the end it was fired from.
        {
          const fx = streakFx(this.soft(color));
          const geo = new THREE.PlaneGeometry(1, 1);
          const flat = new THREE.Mesh(geo, fx.mat);
          flat.rotation.x = -Math.PI / 2;
          const g = new THREE.Group();
          g.add(flat, new THREE.Mesh(geo, fx.mat));
          const run = (e.len / 2 + 60) * Math.cos(pitch);
          g.position.set(e.x - HALF + Math.cos(e.ang) * run, CHEST + (e.len / 2 + 60) * Math.sin(pitch), HALF - e.y - Math.sin(e.ang) * run);
          g.rotation.y = e.ang;
          g.rotation.z = pitch; // tilted up at whoever it was aimed at
          const tail = 0.3;
          this.addFx(g, e.dur + tail, false, (k) => {
            const t = k * (e.dur + tail);
            const live = t < e.dur;
            const pulse = live ? 1 + Math.sin(this.wall * 70) * 0.1 : 1 - 0.5 * ((t - e.dur) / tail);
            g.scale.set(e.len, 120 * pulse, e.half * 2.3 * pulse);
            fx.at(live ? Math.min(0.1, t) : 0.1 + 0.9 * ((t - e.dur) / tail));
          }, () => {
            geo.dispose();
            fx.mat.dispose();
          });
        }
        this.star(e.x, e.y, CHEST, 700, CREAM);
        this.ring(e.x, e.y, color, 420);
        for (let k = 1; k <= 6; k++) this.burst(e.x + Math.cos(e.ang) * k * 280 * Math.cos(pitch), e.y + Math.sin(e.ang) * k * 280 * Math.cos(pitch), 60 + k * 280 * Math.sin(pitch), 14, color, 800);
        this.shake = Math.max(this.shake, 40);
        this.flash = Math.max(this.flash, 0.4);
        this.kick = Math.max(this.kick, 0.1);
        this.speedLines = Math.max(this.speedLines, 0.5);
        break;
      }
      case 'tether': {
        // The line: taut and bright if it caught, slack and fading if it did not.
        const color = d.kits[e.fighter].color;
        const top = CHEST + (e.z1 ?? 0); // the line goes up to them if that is where they are
        this.streak(e.x0, e.y0, CHEST, e.x1, e.y1, top, color, e.hit ? 34 : 18);
        this.streak(e.x0, e.y0, CHEST, e.x1, e.y1, top, CREAM, e.hit ? 12 : 6);
        if (e.hit) {
          this.callout('HOOKED!', e.x1, e.y1, color, 0.8, 220 + (e.z1 ?? 0));
          this.star(e.x1, e.y1, top, 300, CREAM);
          this.ring(e.x1, e.y1, color, 220, top > CHEST + 60 ? top : 3);
        }
        break;
      }
      case 'pickup_combo': {
        // Got there in time: the combo goes on.
        const color = col(e.fighter);
        this.callout('PICK UP!', e.x, e.y, GOLD, 0.9, 200);
        this.ring(e.x, e.y, color, 260);
        this.star(e.x, e.y, 40, 320, CREAM);
        this.dust(e.x, e.y, 4);
        this.speedLines = Math.max(this.speedLines, 0.25);
        break;
      }
      case 'break': {
        // Out of the sequence: a burst where they were, and the word for it.
        const color = col(e.fighter);
        this.callout('BREAK!', e.x, e.y, color, 0.85, 230);
        this.ring(e.x, e.y, CREAM, 300);
        this.ring(e.x, e.y, color, 200);
        this.star(e.x, e.y, CHEST, 320, CREAM);
        this.burst(e.x, e.y, CHEST, 16, color, 700);
        this.ghost(this.rigs[e.fighter], 0.7);
        this.flash = Math.max(this.flash, 0.12);
        break;
      }
      case 'grab': {
        // Hands on: a ring closes on the victim.
        this.callout(e.dash ? 'DASH GRAB!' : 'GRAB!', e.x, e.y, col(e.fighter), e.dash ? 0.95 : 0.75, 220);
        if (e.dash) {
          this.burst(e.x, e.y, CHEST, 18, col(e.fighter), 700);
          this.shake = Math.max(this.shake, 20);
          this.kick = Math.max(this.kick, 0.07);
        }
        this.ring(e.x, e.y, col(e.fighter), 220);
        this.star(e.x, e.y, CHEST, 260, CREAM);
        this.shake = Math.max(this.shake, 10);
        break;
      }
      case 'throw': {
        // The release: a streak along the line they are sent down, and the ground kicked up behind.
        const color = col(e.fighter);
        const far = 520;
        if (e.up) {
          // Straight up: a column of streaks, and the ground kicked out all round.
          this.callout('TOSS!', e.x, e.y, color, 0.95, 300 + e.z);
          this.streak(e.x, e.y, CHEST + e.z, e.x, e.y, CHEST + e.z + 700, color, 80);
          this.streak(e.x, e.y, CHEST + e.z, e.x, e.y, CHEST + e.z + 700, CREAM, 30);
          this.ring(e.x, e.y, CREAM, 340);
          this.burst(e.x, e.y, CHEST + e.z, 24, color, 900);
          this.dust(e.x, e.y, 6);
          this.shake = Math.max(this.shake, 18);
          break;
        }
        this.callout('THROW!', e.x, e.y, color, 0.95, 260 + e.z);
        this.streak(e.x, e.y, CHEST + e.z, e.x + Math.cos(e.ang) * far, e.y + Math.sin(e.ang) * far, 40, color, 70);
        this.streak(e.x, e.y, CHEST + e.z, e.x + Math.cos(e.ang) * far, e.y + Math.sin(e.ang) * far, 40, CREAM, 26);
        this.ring(e.x, e.y, CREAM, 300, 20 + e.z);
        this.burst(e.x, e.y, CHEST + e.z, 24, color, 900);
        this.dust(e.x, e.y, 5);
        this.shake = Math.max(this.shake, 22);
        this.kick = Math.max(this.kick, 0.08);
        this.speedLines = Math.max(this.speedLines, 0.3);
        break;
      }
      case 'parry_fail': {
        this.callout('TOO SLOW', e.x, e.y, 0xb8b0c4, 0.5, 200);
        break;
      }
      case 'whiff': {
        // A grab that closed on nothing: said over the one left standing there with empty hands.
        this.callout(e.dash ? 'WHIFFED!' : 'MISSED', e.x, e.y, 0xb8b0c4, e.dash ? 0.7 : 0.5, 210);
        this.dust(e.x, e.y, e.dash ? 7 : 3);
        break;
      }
      case 'punish': {
        this.callout('PUNISH!', e.x, e.y, GOLD, 0.9, 260);
        this.star(e.x, e.y, CHEST, 380, CREAM);
        this.flash = Math.max(this.flash, 0.3);
        this.shake = Math.max(this.shake, 24);
        break;
      }
      case 'feint': {
        // A wind-up dropped: a small word over the one who dropped it, a bigger one if it drew the roll.
        this.callout(e.bit ? 'FAKED OUT!' : 'FEINT', e.x, e.y, e.bit ? GOLD : col(e.fighter), e.bit ? 0.8 : 0.5, 210);
        this.dust(e.x, e.y, 3);
        break;
      }
      case 'evade': {
        // An attack passed clean through the start of a roll.
        const who = d.swords[e.fighter];
        if (!e.big) {
          this.callout('SLIPPED', e.x, e.y, col(e.fighter), 0.55, 200);
          break;
        }
        this.star(e.x, e.y, CHEST, 420, CREAM);
        this.ring(e.x, e.y, col(e.fighter), 320);
        this.ghost(this.rigs[e.fighter], 0.9);
        this.moment(e.fighter, 'Perfect Dodge', who.name, who.color, `Rolls clean through ${ATTACK_NAME[d.fighters[e.attacker].state] ?? 'the attack'}: ${e.damage.toFixed(0)} damage avoided.`, 0.6);
        break;
      }
      case 'parry': {
        {
          // Close in on the moment the attack is turned back.
          const who = d.swords[e.fighter];
          const from = d.swords[e.attacker];
          const what = e.kind === 'pass' ? 'the lunge' : e.kind === 'light' ? 'the light cut' : e.kind === 'heavy' ? 'the heavy swing' : e.kind === 'wave' ? 'the slash wave' : 'the blast';
          // Long enough, and slow enough, to watch the whole reversal: the catch, the grip, the turn, the throw.
          if (e.flight) this.moment(e.fighter, 'Air Parry', who.name, who.color, e.kind === 'wave' ? `Knocks the shot aside in the air and lands on their feet.` : `Turns the blow aside in the air and lands on their feet. ${from.name} is thrown back off it.`, 0.7);
          else if (e.air) this.moment(e.fighter, 'Air Break', who.name, who.color, d.fighters[e.fighter].rt.side === 2 ? `Stops the cut blade on blade, then bats ${from.name} away across the clearing.` : `Stops the cut blade on blade, then spikes ${from.name} back down.`, 1.15, 0.4);
          else this.moment(e.fighter, 'Parry', who.name, who.color, `Turns back ${what}. ${from.name} is stunned and takes ${e.damage.toFixed(0)} of it.`, 0.7);
          this.streak(e.x, e.y, CHEST, d.fighters[e.attacker].x, d.fighters[e.attacker].y, CHEST, CREAM, 40);
        }
        if (!e.air && !e.flight) {
          // The catch is a pose of its own, and it is there on the frame the blades meet, not eased into.
          const rig = this.rigs[e.fighter];
          rig.parryT = 0;
          Object.assign(rig.pose, REST, PARRY_CATCH);
        }
        this.callout('PARRY!', e.x, e.y, CREAM, 1);
        this.star(e.x, e.y, CHEST, 300, col(e.fighter));
        this.ring(e.x, e.y, CREAM, 300, CHEST);
        this.burst(e.x, e.y, CHEST, 18, CREAM, 700);
        this.shake = Math.max(this.shake, 18);
        this.flash = Math.max(this.flash, 0.3);
        this.impact = Math.max(this.impact, 0.06);
        break;
      }
      case 'tech': {
        this.callout('ROLLS OUT!', e.x, e.y, CREAM, 0.7, 200);
        this.dust(e.x, e.y, 5);
        this.ring(e.x, e.y, CREAM, 200);
        break;
      }
      case 'clash': {
        this.callout('CLASH!', e.x, e.y, GOLD, 1);
        this.star(e.x, e.y, CHEST, 500, GOLD);
        this.ring(e.x, e.y, CREAM, 360, CHEST);
        this.ring(e.x, e.y, GOLD, 300);
        this.burst(e.x, e.y, CHEST, 28, GOLD, 860);
        this.shake = Math.max(this.shake, 24);
        this.flash = Math.max(this.flash, 0.28);
        this.kick = Math.max(this.kick, 0.09);
        this.impact = Math.max(this.impact, 0.05);
        break;
      }
      case 'warn': {
        if (e.shape === 'lane') this.warnLane(d, e.fighter, e.x0, e.y0, e.x1, e.y1, e.r, e.dur, col(e.fighter), e.ult, e.track);
        else if (e.shape === 'ring') this.warnRing(d, e.fighter, e.x0, e.y0, e.r, e.dur, col(e.fighter));
        else {
          // A cone for the heavy swing; for the light cut only a faint fan and a glint off the blade.
          const quick = e.shape === 'arc';
          this.warnCone(d, e.fighter, e.r, e.spread, e.dur, col(e.fighter), quick);
          if (quick) this.star(e.x0, e.y0, 112, 150, CREAM);
        }
        break;
      }
      case 'riser': {
        const color = col(e.fighter);
        if (e.stage === 'wind') {
          // Where they will be met: a mark on the grass under it, and a line up from it.
          this.ring(e.tx, e.ty, color, 190);
          this.streak(e.tx, e.ty, 30 - CHEST, e.tx, e.ty, e.tz + 40, color, 5);
          this.dust(e.x, e.y, 2);
          break;
        }
        // The blade's path: a tall crescent standing on the line to them, opening upward.
        const ang = Math.atan2(e.ty - e.y, e.tx - e.x);
        for (const [r, life] of [[230, 0.24], [300, 0.3]] as const) {
          this.arc(e.x - HALF, CHEST + 70, HALF - e.y, r, r > 250 ? CREAM : color, (h, m) => {
            h.rotation.y = ang;
            m.rotation.z = 1.0;
          }, life);
        }
        this.streak(e.x, e.y, 0, e.x + Math.cos(ang) * 90, e.y + Math.sin(ang) * 90, 520, color, 12);
        this.dust(e.x, e.y, 4);
        this.debris(e.x, e.y, 4, 420);
        this.fxState[e.fighter].pop = Math.max(this.fxState[e.fighter].pop, 0.8);
        this.shake = Math.max(this.shake, 14);
        if (e.hit) {
          this.callout('RISING CUT!', e.x, e.y, color, 0.85, 280);
          this.star(e.tx, e.ty, e.tz + CHEST, 420, CREAM);
          this.burst(e.tx, e.ty, e.tz + CHEST, 26, color, 820);
          this.ring(e.tx, e.ty, CREAM, 380, e.tz + CHEST);
          this.streak(e.tx, e.ty, e.tz, e.tx + Math.cos(ang) * 260, e.ty + Math.sin(ang) * 260, e.tz + 620, color, 18); // the way they are sent
          this.shake = Math.max(this.shake, 30);
          this.kick = Math.max(this.kick, 0.12);
          this.flash = Math.max(this.flash, 0.35);
          this.roll = 0.06;
        }
        break;
      }
      case 'heavy': {
        // The swing lands: the whole cone flashes, and the ground along its edge is torn up.
        const color = col(e.fighter);
        const geo = new THREE.CircleGeometry(1, 20, -e.spread, e.spread * 2).rotateX(-Math.PI / 2);
        const mat = this.hdr(color, 0.9, 0.35);
        const fan = new THREE.Mesh(geo, mat);
        fan.position.set(e.x - HALF, 8, HALF - e.y);
        fan.rotation.y = e.ang;
        this.addFx(fan, 0.24, false, (k) => {
          fan.scale.setScalar(e.r * (0.9 + k * 0.15));
          mat.opacity = 1 - k;
        }, () => {
          geo.dispose();
          mat.dispose();
        });
        for (const a of [-e.spread * 0.7, 0, e.spread * 0.7]) {
          const px = e.x + Math.cos(e.ang + a) * e.r * 0.8;
          const py = e.y + Math.sin(e.ang + a) * e.r * 0.8;
          this.dust(px, py, 2);
          this.debris(px, py, 3, 420);
        }
        this.burst(e.x + Math.cos(e.ang) * 120, e.y + Math.sin(e.ang) * 120, 30, 14, color, 620);
        // The blade's path across the cone: a flat crescent that opens from the side it started on.
        this.arc(e.x - HALF, CHEST, HALF - e.y, e.r * (0.72 + 0.1 * e.tier), color, (h, m) => {
          h.rotation.y = e.ang;
          m.rotation.x = -Math.PI / 2;
          m.scale.z *= e.sweep;
        }, 0.2 + 0.05 * e.tier);
        if (e.tier >= 2) {
          this.ring(e.x, e.y, color, e.r * 1.6);
          this.debris(e.x + Math.cos(e.ang) * e.r * 0.5, e.y + Math.sin(e.ang) * e.r * 0.5, 6 * e.tier, 600);
        }
        this.shake = Math.max(this.shake, 14 + 8 * e.tier);
        this.kick = Math.max(this.kick, 0.05 + 0.03 * e.tier);
        break;
      }
      case 'followup': {
        const f = d.fighters[e.fighter];
        const color = col(e.fighter);
        if (e.stage === 'loft') {
          // Up they go: a column of light where they left the ground.
          this.streak(e.x, e.y, 0, e.x, e.y, 900, color, 22);
          this.ring(e.x, e.y, CREAM, 420);
          this.callout('SKY HIGH!', e.x, e.y, color, 1, 260);
        } else if (e.stage === 'crouch') {
          this.ring(f.x, f.y, color, 320);
        } else {
          // The instant before the leap: the fighter cut out of a black frame, and the ground letting go.
          const victim = (1 - e.fighter) as Side;
          this.rigs[victim].flash = Math.max(this.rigs[victim].flash, 0.12);
          this.rigs[e.fighter].flash = 0;
          this.cutForce = CUT_TAKEOFF;
          this.impact = Math.max(this.impact, CUT_TAKEOFF.length * CUT_HOLD);
          this.crater(f.x, f.y, 130, 2, 1.8);
          this.ring(f.x, f.y, CREAM, 520);
          this.ring(f.x, f.y, color, 900);
          this.debris(f.x, f.y, 16, 700);
          this.dust(f.x, f.y, 10);
          this.streak(f.x, f.y, 20, f.x, f.y, 700, color, 18);
          // The charge lets go all at once: a crown of bolts out along the ground.
          for (let n = 0; n < 9; n++) {
            const a = (n / 9) * Math.PI * 2 + this.rng.range(-0.2, 0.2);
            const far = this.rng.range(200, 360);
            this.bolt(f.x, f.y, this.rng.range(150, 260), f.x + Math.cos(a) * far, f.y + Math.sin(a) * far, n % 2 ? color : CREAM, this.rng.range(0.14, 0.22), 0.8);
          }
          this.shake = Math.max(this.shake, 34);
          this.kick = Math.max(this.kick, 0.12);
          this.flash = Math.max(this.flash, 0.5);
          this.speedLines = Math.max(this.speedLines, 1);
        }
        break;
      }
case 'skeet': {
        const color = col(e.fighter);
        if (e.aim) {
          this.ring(e.x0, e.y0, color, 260);
          break;
        }
        // The shot: a hard line of light from the blade to where it goes.
        this.streak(e.x0, e.y0, 70, e.x1, e.y1, e.z1, CREAM, 14);
        this.streak(e.x0, e.y0, 70, e.x1, e.y1, e.z1, color, 30);
        this.star(e.x0, e.y0, 150, 260, CREAM);
        if (e.hit) {
          this.star(e.x1, e.y1, e.z1 + CHEST, 460, CREAM);
          this.burst(e.x1, e.y1, e.z1 + CHEST, 26, color, 900);
          this.ring(e.x1, e.y1, color, 420, e.z1 + CHEST);
          this.callout('SHOT DOWN!', e.x1, e.y1, GOLD, 1.1, e.z1 + 230);
          this.shake = Math.max(this.shake, 30);
          this.flash = Math.max(this.flash, 0.4);
          this.cheer = Math.max(this.cheer, 1);
        } else this.callout('MISSED', e.x0, e.y0, CREAM, 0.7, 240);
        break;
      }
case 'rule': {
        // Said once, large, as the fight opens.
        if (e.rule !== 'calm') {
          this.callout(RULES[e.rule].name.toUpperCase() + '!', CENTER, CENTER, GOLD, 1.5, 420);
          this.showNotice(0, RULES[e.rule].name, RULES[e.rule].text, GOLD);
          this.showNotice(1, RULES[e.rule].name, RULES[e.rule].text, GOLD);
        }
        break;
      }
      case 'bolt': {
        // The sky lights before it lands.
        this.flash = Math.max(this.flash, 0.22);
        break;
      }
      case 'intercept': {
        // Caught on the bounce.
        this.star(e.x, e.y, e.z + CHEST, 360, CREAM);
        this.ring(e.x, e.y, col(e.fighter), 420, e.z + CHEST);
        this.callout('ON THE BOUNCE!', e.x, e.y, GOLD, 1.05, e.z + 230);
        this.cheer = Math.max(this.cheer, 1);
        break;
      }
      case 'smash': {
        // A charged swing has landed. What it gets depends on how far it was charged, and
        // within a level on how fast they left and how much it cost them.
        const color = col(e.fighter);
        const victim = (1 - e.fighter) as Side;
        const force = clamp(e.speed / 2400, 0.3, 1.2) * (0.8 + Math.min(1, e.damage / 18) * 0.4);
        const dx = Math.cos(e.ang);
        const dy = Math.sin(e.ang);
        if (e.tier === 1) break; // the plain swing is carried by the hit itself
        // Both charged levels: the line they are sent down, a ring, and drawn frames.
        this.streak(e.x, e.y, CHEST, e.x + dx * 1500, e.y + dy * 1500, CHEST + 90, color, 14 + 10 * e.tier);
        this.ring(e.x, e.y, CREAM, 380 + 240 * e.tier);
        this.star(e.x, e.y, CHEST, 380 + 160 * e.tier, CREAM);
        this.burst(e.x, e.y, CHEST, 20 + 16 * e.tier, color, 800 + 200 * e.tier);
        this.debris(e.x, e.y, 8 + 8 * e.tier, 520 + 120 * e.tier);
        this.rigs[victim].flash = Math.max(this.rigs[victim].flash, 0.2);
        this.cutForce = CUT_SMASH[e.tier - 1];
        this.impact = Math.max(this.impact, this.cutForce.length * CUT_HOLD);
        this.speedLines = Math.max(this.speedLines, 0.6 + 0.5 * e.tier * force);
        this.shake = Math.max(this.shake, (26 + 20 * e.tier) * (0.7 + force * 0.5));
        this.kick = Math.max(this.kick, 0.08 + 0.07 * e.tier);
        this.flash = Math.max(this.flash, 0.3 + 0.3 * e.tier);
        if (e.tier === 2) {
          this.callout('SMASH!', e.x, e.y, color, 1.1, 260);
          break;
        }
        // Fully charged: the sword's mark thrown off the blow, its user's aura bursting, the
        // ground giving way where they stood, a second ring after the first, and its own shout.
        this.emblem(e.fighter, d.kits[e.fighter].element, color, d.kits[e.fighter].color, true);
        this.pulseShell(this.rigs[e.fighter], color, 2.6);
        this.pulseShell(this.rigs[e.fighter], CREAM, 1.7);
        this.crater(e.x, e.y, 150, 3, 2.4);
        this.ring(e.x, e.y, color, 1500);
        this.dust(e.x, e.y, 12);
        this.fxState[e.fighter].pop = 1;
        this.cheer = 2;
        this.callout('OBLITERATED!', e.x, e.y, GOLD, 1.45, 320);
        break;
      }
      case 'aoe': {
        const color = e.kind === 'burst' ? col(e.fighter) : d.kits[e.fighter].color;
        // One blast gets the lot. When they come in a volley, each one after the first throws up
        // less earth and dust, so the fighters are never buried under it.
        const crowd = 1 / (1 + this.blastHeat * 3);
        this.blastHeat += 1;
        const high = e.z ?? 0;
        if (e.air) {
          // Carried into the air by whoever set it off: all of it happens up there, and nothing touches the ground.
          if (crowd > 0.3) this.ring(e.x, e.y, color, e.r, high + CHEST);
          this.star(e.x, e.y, high + CHEST, 520, CREAM);
          this.burst(e.x, e.y, high + CHEST, Math.round(36 * crowd), color, 820);
        } else {
          this.blastShape(e.kind, e.x, e.y, e.r, color, crowd, high);
          if (crowd > 0.3) this.ring(e.x, e.y, color, e.r);
          this.star(e.x, e.y, 40, 520, CREAM);
          this.burst(e.x, e.y, 30, Math.round(30 * crowd), color, 820);
          this.debris(e.x, e.y, Math.round(12 * crowd), 560);
          if (crowd > 0.6) this.crater(e.x, e.y, 150, 1, 1.4);
          this.dust(e.x, e.y, Math.round(8 * crowd));
          if (high > 60) {
            // It reached up and caught someone: the burst is where they were.
            this.ring(e.x, e.y, color, e.r * 0.7, high + CHEST);
            this.star(e.x, e.y, high + CHEST, 420, CREAM);
            this.burst(e.x, e.y, high + CHEST, Math.round(24 * crowd), color, 700);
          }
        }
        this.shake = Math.max(this.shake, 26);
        this.kick = Math.max(this.kick, 0.08);
        this.flash = Math.max(this.flash, 0.22);
        break;
      }
      case 'airdodge': {
        // Gone from where the blow lands: a copy left hanging there, a flash, and a streak off to the side.
        const who = d.swords[e.fighter];
        {
          // It starts from however the figure is at this instant, and goes on the way it was already
          // turning: over backward if they were on their back, forward if not, and rolling toward
          // the side they are slipping to.
          const rig = this.rigs[e.fighter];
          const from: Pose = { ...rig.pose, lean: wrap(rig.pose.lean), roll: wrap(rig.pose.roll) };
          const back = from.lean < -0.2;
          const side = Math.sin(e.ang - (rig.face ?? e.ang)) >= 0 ? 1 : -1;
          rig.dodge = { from, leanTo: 0.15 + (back ? -1 : 1) * Math.PI * 2, rollTo: -side * Math.PI * 2 };
          rig.pose.lean = from.lean;
          rig.pose.roll = from.roll;
        }
        this.ghost(this.rigs[e.fighter], 0.95);
        this.ring(e.x, e.y, col(e.fighter), 300, e.z + CHEST);
        this.burst(e.x, e.y, e.z + CHEST, 10, col(e.fighter), 520);
        this.star(e.x, e.y, e.z + CHEST, 300, CREAM);
        this.streak(e.x, e.y, e.z + CHEST, e.x + Math.cos(e.ang) * 260, e.y + Math.sin(e.ang) * 260, e.z + CHEST, col(e.fighter), 30);
        this.callout('AIR DODGE', e.x, e.y, col(e.fighter), 0.7, e.z + 140);
        if (e.greedy) this.moment(e.fighter, 'Air Dodge', who.name, who.color, `Nothing was coming. Dodges anyway to get down sooner, and is wide open on the way.`, 0.6, 0.35);
        else this.moment(e.fighter, 'Air Dodge', who.name, who.color, `Slips sideways out of the string in mid-air. ${d.swords[e.attacker].name} cuts through nothing.`, 0.85, 0.3);
        // On the one who got out, alone: close, at their height, for the length of the tuck and turn.
        if (this.artBy === e.fighter && this.artWait > 0) {
          this.artDuo = false;
          this.artSlip = e.ang;
        }
        break;
      }
      case 'dodge': {
        const f = d.fighters[e.fighter];
        if (!e.wake) this.callout('DODGE', f.x, f.y, col(e.fighter), 0.6);
        this.dust(f.x, f.y, 3);
        break;
      }
      case 'ult_start': {
        const s = d.swords[e.fighter];
        this.ultCine = 0.75;
        this.ultBy = e.fighter;
        this.speedLines = Math.max(this.speedLines, 0.75);
        this.flash = Math.max(this.flash, 0.35);
        this.ultCard.paint((ctx, w, h) => {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.font = display(34);
          ctx.lineWidth = 8;
          ctx.strokeStyle = css(INK);
          ctx.strokeText(s.name, w / 2, h * 0.2);
          ctx.fillStyle = css(CREAM);
          ctx.fillText(s.name, w / 2, h * 0.2);
          ctx.font = display(91);
          ctx.lineWidth = 18;
          ctx.strokeText(s.name, w / 2, h * 0.6, w - 60);
          ctx.fillStyle = css(s.color);
          ctx.fillText(s.name, w / 2, h * 0.6, w - 60);
        });
        break;
      }
      case 'crash': {
        // Into the treeline: earth, leaves and a shudder.
        // Sized by how hard they met it: a clip barely rustles the leaves, a full-speed hit shakes the frame.
        const hard = clamp(e.speed / 1600, 0.3, 1.4);
        this.callout(hard > 1 ? 'WALL SPLAT!' : hard > 0.6 ? 'CRASH!' : 'BONK', e.x, e.y, CREAM, 0.55 + 0.45 * hard);
        this.star(e.x, e.y, CHEST, 220 + 240 * hard, CREAM);
        this.debris(e.x, e.y, Math.round(5 + 14 * hard), 380 + 260 * hard);
        this.burst(e.x, e.y, 160, Math.round(10 + 24 * hard), this.scenery.leafColor, 500 + 300 * hard);
        this.scenery.shake(e.x - HALF, HALF - e.y, hard);
        this.dust(e.x, e.y, Math.round(3 + 6 * hard));
        // Thrown back off it: a ring flat against the wall and a line the way they leave.
        if (e.bounce) {
          this.ring(e.x, e.y, CREAM, 200 + 260 * hard, 90);
          const v = d.fighters[e.fighter];
          const sp = Math.sqrt(v.vx * v.vx + v.vy * v.vy);
          if (sp > 300) this.streak(e.x, e.y, CHEST, e.x + (v.vx / sp) * 420 * hard, e.y + (v.vy / sp) * 420 * hard, CHEST + 60, CREAM, 10 + 8 * hard);
        }
        if (e.damage > 0) this.damageNumber(e.x, e.y, e.damage, CREAM, false, 0.7);
        this.shake = Math.max(this.shake, 12 + 30 * hard);
        break;
      }
      case 'land': {
        if (e.slam) {
          // Spiked into the ground: the biggest landing in the fight.
          this.callout('SLAM!', e.x, e.y, CREAM, 1);
          this.star(e.x, e.y, 40, 420, CREAM);
          this.debris(e.x, e.y, 14, 620);
          this.burst(e.x, e.y, 20, 18, this.kicked[0], 620);
          this.ring(e.x, e.y, CREAM, 520);
          this.shake = Math.max(this.shake, 36);
          this.kick = Math.max(this.kick, 0.1);
          this.flash = Math.max(this.flash, 0.3);
          this.impact = Math.max(this.impact, 0.08);
        }
        this.crater(e.x, e.y, e.big ? 150 : 115, e.big ? 2 : 1, e.big ? 2.6 : 1.6);
        this.debris(e.x, e.y, e.big ? 14 : 6, 380);
        this.dust(e.x, e.y, e.big ? 8 : 5);
        this.ring(e.x, e.y, CREAM, e.big ? 380 : 240);
        this.shake = Math.max(this.shake, e.big ? 22 : 12);
        break;
      }
      case 'death': {
        const f = d.fighters[e.fighter];
        this.burst(f.x, f.y, CHEST, 60, col(e.fighter), 900);
        this.ring(f.x, f.y, CREAM, 520);
        this.shake = 46;
        this.cheer = 2;
        this.flash = 0.95;
        this.speedLines = 1.3;
        this.impact = 0.2;
        this.sinceKill = 0;
        break;
      }
      case 'wave': {
        const color = e.kind === 'slash' ? col(e.fighter) : d.kits[e.fighter].color;
        this.makeWave(e.id, color);
        this.waveViz.get(e.id)!.userData.kind = e.kind;
        if (e.kind === 'blade') {
          // A spirit blade leaving the halo: a glint, not a cannon shot.
          this.star(e.x, e.y, CHEST, 200, color);
          break;
        }
        this.star(e.x, e.y, CHEST, 420, CREAM);
        this.ring(e.x, e.y, color, 260);
        this.burst(e.x, e.y, 14, 10, this.kicked[0], 420);
        this.dust(e.x, e.y, 5);
        this.shake = Math.max(this.shake, 14);
        this.kick = Math.max(this.kick, 0.07);
        this.flash = Math.max(this.flash, 0.15);
        break;
      }
      case 'deflect': {
        // A projectile batted back: it leaves in the colour of whoever returned it.
        const color = col(e.fighter);
        if (!e.home) {
          const old = this.waveViz.get(e.from);
          if (old) {
            this.dropWave(old);
            this.waveViz.delete(e.from);
          }
          this.makeWave(e.id, color);
          this.waveViz.get(e.id)!.userData.kind = e.kind;
        }
        this.star(e.x, e.y, CHEST, e.small ? 220 : 460, CREAM);
        this.ring(e.x, e.y, color, e.small ? 160 : 300, CHEST);
        this.burst(e.x, e.y, CHEST, e.small ? 6 : 18, CREAM, e.small ? 400 : 700);
        if (e.small) {
          this.callout('DEFLECT', e.x, e.y, CREAM, 0.5, 200);
          break;
        }
        this.callout(e.rally > 1 ? `RETURN ×${e.rally}!` : 'DEFLECT!', e.x, e.y, CREAM, 1);
        this.streak(e.x, e.y, CHEST, d.fighters[e.attacker].x, d.fighters[e.attacker].y, CHEST, color, 40);
        if (e.rally === 1) {
          const who = d.swords[e.fighter];
          const from = d.swords[e.attacker];
          this.moment(e.fighter, 'Deflect', who.name, who.color, e.home ? `Knocks ${from.name}'s thrown sword back out of the air.` : `Bats the shot straight back at ${from.name}.`, 0.5);
        }
        this.shake = Math.max(this.shake, 16);
        this.flash = Math.max(this.flash, 0.25);
        this.impact = Math.max(this.impact, 0.05);
        break;
      }
      case 'wave_end': {
        const g = this.waveViz.get(e.id);
        if (g) {
          if (!e.hit) {
            // Ran out of clearing: it breaks up in a puff, and the trees it reached feel it.
            this.scenery.shake(e.x - HALF, HALF - e.y, 0.55);
            this.burst(e.x, e.y, CHEST, 14, g.userData.color as number, 520);
            this.dust(e.x, e.y, 4);
          }
          this.dropWave(g);
          this.waveViz.delete(e.id);
        }
        break;
      }
      default:
        break;
    }
  }

  showDuelEnd(d: Duel): void {
    if (d.winner === null || this.endCard.mesh.visible) return;
    const w = d.swords[d.winner];
    // Set like an art's card, with no box behind it: the soft, darkened picture is the backing.
    const left = Math.max(1, Math.ceil(d.fighters[d.winner].hp));
    this.endCard.paint((ctx, cw) => {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = css(INK);
      // A gold rule either side of the sword's name.
      ctx.font = text(30, 800);
      const nameW = ctx.measureText(w.name).width;
      for (const side of [-1, 1]) {
        const x0 = cw / 2 + side * (nameW / 2 + 22);
        ctx.beginPath();
        ctx.moveTo(x0, 30);
        ctx.lineTo(x0 + side * 150, 30);
        ctx.lineWidth = 9;
        ctx.strokeStyle = css(INK);
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.strokeStyle = css(GOLD);
        ctx.stroke();
      }
      ctx.strokeStyle = css(INK);
      ctx.lineWidth = 6;
      ctx.fillStyle = css(CREAM);
      ctx.strokeText(w.name, cw / 2, 30);
      ctx.fillText(w.name, cw / 2, 30);
      ctx.font = display(118);
      ctx.lineWidth = 16;
      ctx.strokeText('VICTORY', cw / 2, 128, cw - 80);
      ctx.fillStyle = css(w.color);
      ctx.fillText('VICTORY', cw / 2, 128, cw - 80);
      ctx.font = text(32, 700);
      ctx.lineWidth = 7;
      const says = `${left} health left  ·  ${Math.round(d.time)} seconds`;
      ctx.strokeText(says, cw / 2, 232);
      ctx.fillStyle = css(CREAM);
      ctx.fillText(says, cw / 2, 232);
    });
    this.endK = 0;
    (this.endCard.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
    this.endCard.mesh.visible = true;
  }

  // --- effects --------------------------------------------------------------

  /**
   * Pure white reads as a hole in the picture. A highlight asked for in white is given in a warm
   * cream instead, a little under full strength.
   */
  private soft(color: number): number {
    return color === 0xffffff ? HOT : color;
  }

  protected override ring(simX: number, simY: number, color: number, size: number, y = 3): void {
    super.ring(simX, simY, this.soft(color), size, y);
  }

  protected override burst(simX: number, simY: number, height: number, count: number, color: number, speed: number): void {
    super.burst(simX, simY, height, count, this.soft(color), speed);
  }

  private hdr(color: number, gain: number, white = 0.4): THREE.MeshBasicMaterial {
    color = this.soft(color);
    const m = new THREE.MeshBasicMaterial({
      color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    // Lightened toward cream, not white, and never driven far past full.
    m.color.lerp(this.tmpColor.setHex(HOT), white * 0.7).multiplyScalar(Math.min(gain, 1) * 0.9);
    return m;
  }

  /** A crescent of light; `orient` places it in the plane of the cut. */
  private arc(
    x: number, y: number, z: number, radius: number, color: number,
    orient: (holder: THREE.Group, mesh: THREE.Mesh) => void, life = 0.2, real = false, delay = 0,
  ): void {
    const fx = crescentFx(color);
    const mesh = new THREE.Mesh(this.crescentGeo, fx.mat);
    const holder = new THREE.Group();
    holder.add(mesh);
    holder.position.set(x, y, z);
    orient(holder, mesh);
    life = Math.max(life, 0.2) * 1.15; // long enough to see it break up
    const total = life + delay;
    this.addFx(holder, total, real, (k) => {
      const t = (k * total - delay) / life;
      holder.visible = t >= 0;
      if (t < 0) return;
      // Full size at once, a little overshoot, and no growing after: it breaks up where it is.
      holder.scale.setScalar(radius * (0.94 + Math.min(1, t / 0.15) * 0.12));
      fx.at(t);
    }, () => fx.mat.dispose());
  }

  /** The ultimate: a burst of crossing slashes over the victim, played through the hit-stop. */
  private flurry(simX: number, simY: number, color: number): void {
    for (let n = 0; n < 8; n++) {
      const rx = this.rng.range(-1.2, 1.2);
      const ry = this.rng.range(0, Math.PI * 2);
      const rz = this.rng.range(0, Math.PI * 2);
      this.arc(simX - HALF, CHEST, HALF - simY, this.rng.range(170, 260), n % 3 === 0 ? CREAM : color,
        (h, m) => {
          h.rotation.set(rx, ry, 0);
          m.rotation.z = rz;
        }, 0.16, true, n * 0.035);
    }
  }

  /**
   * The sword's own mark, flaring behind its blade for the length of a big swing: it snaps
   * open, turns slowly, and goes. It keeps to the blade as the swing carries it round, and
   * runs on real time so slow motion and the freeze on impact do not stall it.
   */
  private emblem(by: Side, element: Element, color: number, accent: number, burst = false): void {
    const kind = EMBLEM[element];
    let tex = this.emblems.get(kind);
    if (!tex) {
      tex = new THREE.CanvasTexture(drawEmblem(kind));
      tex.colorSpace = THREE.SRGBColorSpace;
      this.emblems.set(kind, tex);
    }
    const rig = this.rigs[by];
    const turn = this.rng.range(0, Math.PI);
    const layers = [
      { tint: new THREE.Color(accent).lerp(new THREE.Color(color), 0.35), size: 1, spin: 0.9, back: 170 },
      { tint: new THREE.Color(CREAM), size: 0.5, spin: -1.6, back: 160 },
    ].map((l) => {
      const mat = new THREE.SpriteMaterial({ map: tex, color: l.tint, transparent: true, depthWrite: false, fog: false, rotation: turn });
      const sprite = new THREE.Sprite(mat);
      sprite.renderOrder = 3;
      return { ...l, mat, sprite };
    });
    const group = new THREE.Group();
    for (const l of layers) group.add(l.sprite);
    const at = new THREE.Vector3();
    const away = new THREE.Vector3();
    this.addFx(group, burst ? 0.5 : 0.85, true, (k) => {
      // Behind the blade as the lens sees it, so the sword is drawn across it.
      rig.mid.getWorldPosition(at);
      away.copy(at).sub(this.camera.position).normalize();
      // Flaring: snaps open and holds. Bursting: thrown outward, twice the size, thinning as it goes.
      const open = burst ? 0.9 + 1.9 * (1 - (1 - k) ** 3) : k < 0.14 ? 1.25 * (1 - (1 - k / 0.14) ** 3) : 1.25 - 0.25 * Math.min(1, (k - 0.14) / 0.1);
      for (const l of layers) {
        l.sprite.position.copy(at).addScaledVector(away, l.back);
        l.sprite.scale.setScalar(430 * l.size * open);
        l.mat.rotation = turn + k * l.spin;
        l.mat.opacity = burst ? (1 - k) ** 1.6 * 0.9 : Math.min(1, (1 - k) / 0.25) * 0.92;
      }
    }, () => {
      for (const l of layers) l.mat.dispose();
    });
  }

  private star(simX: number, simY: number, y: number, size: number, color: number): void {
    // The flash is a light as well as a picture: it falls on the ground and on whoever is near.
    const fl = this.flares[this.flareNext++ % this.flares.length];
    fl.position.set(simX - HALF, y + 70, HALF - simY);
    fl.color.setHex(color).lerp(new THREE.Color(0xffffff), 0.35);
    fl.intensity = Math.max(fl.intensity, 520 * this.flareGain * clamp(size / 400, 0.35, 1.8));
    // The hit: a stepped four-pointed star in the colour of whoever struck, square to the lens.
    const fx = starFx(color === CREAM ? this.hitColor : color, this.rng.next() < 0.5 ? 0 : 0.4);
    const s = new THREE.Mesh(this.starGeo, fx.mat);
    s.position.set(simX - HALF, y, HALF - simY);
    s.renderOrder = 9;
    // On the wall clock: it plays through the freeze on a hit and is gone in a fifth of a second, and
    // a slowed close-up cannot hold it over the fighters.
    this.addFx(s, 0.2, true, (k) => {
      s.quaternion.copy(this.camera.quaternion);
      s.scale.setScalar(size * 0.62);
      fx.at(k);
    }, () => fx.mat.dispose());
  }

  /** The line a pass cut through the air: what makes a zigzag chain readable. */
  private streak(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, width: number): void {
    // Sim (x, y, height) to world, at chest level.
    const a = this.tmpV.set(x0 - HALF, z0 + CHEST - 20, HALF - y0);
    const b = this.tmpV2.set(x1 - HALF, z1 + CHEST - 20, HALF - y1);
    const len = a.distanceTo(b) || 1;
    const fx = streakFx(color);
    const mat = fx.mat;
    // Two crossed ribbons along the line, so it reads from any angle, including straight up.
    const geo = new THREE.PlaneGeometry(1, 1);
    const flat = new THREE.Mesh(geo, mat);
    flat.rotation.x = -Math.PI / 2;
    const g = new THREE.Group();
    g.add(flat, new THREE.Mesh(geo, mat));
    g.position.copy(a).add(b).multiplyScalar(0.5);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize());
    this.addFx(g, 0.42, false, (k) => {
      const w = width * (1 - 0.6 * k);
      g.scale.set(len, w, w);
      fx.at(k);
    }, () => {
      geo.dispose();
      mat.dispose();
    });
  }

  /**
   * Charge-up dressing shared by the burst and the projectile: motes spiralling in to the
   * blade, a swelling glow, and for the burst, closing rings and stones lifting off the ground.
   * `p` is progress 0..1 through the wind-up, or negative when not charging.
   */
  private chargeUp(f: DuelFighter, rig: Rig, p: number, dt: number): void {
    rig.aura.visible = p >= 0;
    if (p < 0 || dt <= 0) return;
    const x = f.x - HALF;
    const z = HALF - f.y;
    const burst = f.state === 'aoe';
    const reach = burst ? 380 : 240;

    rig.aura.position.set(x, 110, z);
    rig.aura.scale.setScalar(160 + 420 * p + Math.sin(this.clock * 40) * 14);
    rig.aura.material.opacity = 0.25 + 0.45 * p;

    // Motes: start out on a wide circle and spiral in to the blade, faster as the charge builds.
    rig.gatherT -= dt;
    if (rig.gatherT <= 0) {
      rig.gatherT = 0.04 - 0.02 * p;
      const mat = this.hdr(this.rng.next() < 0.35 ? CREAM : rig.color, 1.15, 0.45);
      const bit = new THREE.Mesh(this.bitGeo, mat);
      const a0 = this.rng.range(0, Math.PI * 2);
      const r0 = reach * this.rng.range(0.55, 1);
      const y0 = this.rng.range(10, 240);
      const size = this.rng.range(9, 18);
      this.addFx(bit, 0.4, false, (k) => {
        const e = k * k; // slow off the mark, quick at the end
        const a = a0 + e * 2.4;
        const r = r0 * (1 - e);
        bit.position.set(f.x - HALF + Math.cos(a) * r, mix(y0, 112, e), HALF - f.y + Math.sin(a) * r);
        bit.scale.setScalar(size * (1 - e * 0.7));
        bit.rotation.set(a, a * 2, 0);
        mat.opacity = Math.min(1, k * 6);
      }, () => mat.dispose());
    }
    if (!burst) return;

    // Rings closing in on the fighter.
    rig.pulseT -= dt;
    if (rig.pulseT <= 0) {
      rig.pulseT = 0.17;
      const mat = this.warnMat(CREAM, 0);
      const ring = new THREE.Mesh(this.rimGeo, mat);
      this.addFx(ring, 0.34, false, (k) => {
        ring.position.set(f.x - HALF, 7, HALF - f.y);
        ring.scale.setScalar(reach * (1 - 0.88 * k));
        mat.opacity = 0.2 + 0.7 * k;
      }, () => mat.dispose());
    }
    // Stones shaken loose and hanging in the air until the release.
    rig.rockT -= dt;
    if (rig.rockT <= 0) {
      rig.rockT = 0.07;
      const mat = lambert(EARTH[Math.floor(this.rng.next() * EARTH.length)]);
      const rock = new THREE.Mesh(this.bitGeo, mat);
      rock.castShadow = true;
      const a = this.rng.range(0, Math.PI * 2);
      const r = reach * this.rng.range(0.2, 0.9);
      const rx = x + Math.cos(a) * r;
      const rz = z + Math.sin(a) * r;
      const top = this.rng.range(40, 170);
      const s = this.rng.range(12, 34);
      const spin = this.rng.range(-3, 3);
      rock.scale.set(s, s * this.rng.range(0.5, 1), s);
      const life = Math.max(0.12, f.dur - f.t);
      this.addFx(rock, life, false, (k) => {
        rock.position.set(rx, -10 + top * (1 - (1 - k) * (1 - k)) + Math.sin(k * 9 + a) * 4, rz);
        rock.rotation.set(k * spin, k * spin * 0.7, 0);
      }, () => mat.dispose());
    }
  }

  /** How many blasts have gone off lately; it runs down by itself. */
  private blastHeat = 0;
  private shared = new Map<number, THREE.MeshBasicMaterial>();
  /** A glowing material that is kept and reused, for small permanent bits. */
  private hdrShared(color: number): THREE.MeshBasicMaterial {
    let m = this.shared.get(color);
    if (!m) {
      m = this.hdr(color, 1.1, 0.3);
      m.userData.sharedMap = true;
      this.shared.set(color, m);
    }
    return m;
  }

  /** What makes one kind of blast look unlike another: a pillar of light, a bolt, a column of water. */
  private blastShape(kind: BlastKind, x: number, y: number, r: number, color: number, crowd = 1, high = 0): void {
    const wx = x - HALF;
    const wz = HALF - y;
    // One banded pillar: hot down the middle, the art's colour, dark at the sides. It is there at once
    // (a pillar from the sky) or shoots up in a few frames (out of the ground), then comes apart in blocks.
    const column = (radius: number, height: number, life: number, grow: boolean) => {
      const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0);
      const fx = columnFx(this.soft(color), Math.max(6, Math.round(height / 42)));
      const m = new THREE.Mesh(geo, fx.mat);
      m.position.set(wx, 0, wz);
      this.addFx(m, life, false, (k) => {
        const w = radius * (grow ? 0.7 + 0.3 * Math.min(1, k * 5) : 1 - 0.45 * k);
        m.scale.set(w, height, w);
        fx.rise(grow ? Math.min(1, 0.15 + k * 6) : 1);
        fx.at(k);
      }, () => {
        geo.dispose();
        fx.mat.dispose();
      });
    };
    switch (kind) {
      case 'moon':
        // A pillar of light from the sky.
        column(r * 0.5, 2200, 0.55, false);
        this.star(x, y, 30, r * 2.4, 0xffffff);
        this.flash = Math.max(this.flash, 0.2);
        break;
      case 'thunder': {
        // A jagged bolt, sky to ground, drawn twice.
        for (let b = 0; b < 2; b++) {
          const mat = this.band(color, b ? 'hot' : 'body');
          const g = new THREE.Group();
          let px = this.rng.range(-200, 200);
          let pz = this.rng.range(-200, 200);
          const steps = 8;
          for (let k = 0; k < steps; k++) {
            const last = k === steps - 1;
            const nx = last ? 0 : px * 0.7 + this.rng.range(-110, 110);
            const nz = last ? 0 : pz * 0.7 + this.rng.range(-110, 110);
            const y0 = 1700 * (1 - k / steps);
            const y1 = 1700 * (1 - (k + 1) / steps);
            const a = new THREE.Vector3(px, y0, pz);
            const c = new THREE.Vector3(nx, y1, nz);
            const seg = new THREE.Mesh(this.bitGeo, mat);
            seg.position.copy(a).add(c).multiplyScalar(0.5);
            seg.scale.set(b ? 14 : 38, a.distanceTo(c), b ? 14 : 38);
            seg.renderOrder = b;
            seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.clone().sub(a).normalize());
            g.add(seg);
            px = nx;
            pz = nz;
          }
          g.position.set(wx, 0, wz);
          this.addFx(g, 0.26 + b * 0.1, false, (k) => {
            mat.opacity = k < 0.5 ? 1 : (1 - k) * 2;
            g.visible = k < 0.15 || k > 0.25; // one flicker
          }, () => mat.dispose());
        }
        this.ring(x, y, color, r * 2.6);
        this.burst(x, y, 40, 40, color, 1100);
        this.flash = Math.max(this.flash, 0.4);
        this.shake = Math.max(this.shake, 34);
        break;
      }
      case 'geyser':
        // A column of water bursting up out of the ground.
        // In a volley each column is slimmer and shorter, so a line of them is a row of spouts and not a wall.
        column(r * (0.24 + 0.14 * crowd), Math.max(460 + 240 * crowd, high + 300), 0.45 + 0.15 * crowd, true);
        this.burst(x, y, 60, Math.round(50 * crowd), color, 1000);
        this.burst(x, y, 200, Math.round(30 * crowd), 0xe8fbff, 700);
        break;
      case 'ember':
        if (high > 60) column(r * 0.22, high + 200, 0.4, true); // a tongue of it goes up after whoever is overhead
        if (crowd > 0.5) this.ring(x, y, 0xffd24a, r * 2.4);
        this.burst(x, y, 60, Math.round(60 * crowd), FIRE, 1000);
        this.burst(x, y, 60, Math.round(30 * crowd), 0xffd24a, 700);
        this.star(x, y, 60, r * 2, 0xffd24a);
        break;
      case 'bloom':
        if (high > 60) column(r * 0.2, high + 200, 0.4, true);
        this.burst(x, y, 40, 50, LEAF, 800);
        this.burst(x, y, 60, 40, PETAL, 900);
        break;
      case 'burst':
        if (high > 60) column(r * 0.2, high + 200, 0.35, true);
        break;
    }
  }

  private dropPickup(v: { g: THREE.Group; mats: THREE.Material[] }): void {
    this.fxRoot.remove(v.g);
    v.g.traverse((o) => {
      // A relic's box: its faces and the picture on them.
      (o.userData.tex as THREE.Texture | undefined)?.dispose();
      (o.userData.side as THREE.Material | undefined)?.dispose();
      (o.userData.box as THREE.Mesh | undefined)?.geometry.dispose();
      if (o instanceof THREE.Sprite) o.material.dispose();
    });
    for (const m of v.mats) m.dispose();
  }

  /**
   * Orbs lying on the stage. Each kind has its own shape and colour so it reads from the
   * high camera: a gold question mark for a modifier, a green cross for healing. Each sits
   * over a ring on the grass and bobs.
   */
  private updatePickups(d: Duel, dt: number): void {
    const live = new Set<number>();
    for (const p of d.pickups) {
      live.add(p.id);
      let v = this.pickupViz.get(p.id);
      if (!v) {
        const color = p.kind === 'mod' ? GOLD : LEAF;
        const glow = this.hdr(color, 0.9, 0.35);
        const ground = this.warnMat(color, 0.28);
        const rim = this.warnMat(CREAM, 0.8);
        const g = new THREE.Group();
        const disc = new THREE.Mesh(this.discGeo, ground);
        const edge = new THREE.Mesh(this.rimGeo, rim);
        disc.scale.setScalar(78);
        edge.scale.setScalar(78);
        const orb = new THREE.Group();
        if (p.kind === 'heal') {
          const a = new THREE.Mesh(this.bitGeo, glow);
          const b = new THREE.Mesh(this.bitGeo, glow);
          a.scale.set(22, 66, 22);
          b.scale.set(66, 22, 22);
          orb.add(a, b);
        } else {
          // A relic is a mystery until it is taken: a gold box turning on one corner, a
          // question mark on every side, with light coming off it.
          const tex = canvasTexture(128, 128, (ctx) => {
            const face = ctx.createLinearGradient(0, 0, 0, 128);
            face.addColorStop(0, '#ffe08a');
            face.addColorStop(1, '#e8961c');
            ctx.fillStyle = face;
            ctx.fillRect(0, 0, 128, 128);
            ctx.lineWidth = 14;
            ctx.strokeStyle = '#8a4a12';
            ctx.strokeRect(7, 7, 114, 114);
            ctx.fillStyle = '#fff6d0';
            for (const [x, y] of [[20, 20], [108, 20], [20, 108], [108, 108]]) ctx.fillRect(x - 5, y - 5, 10, 10); // rivets
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = display(88);
            ctx.lineJoin = 'round';
            ctx.lineWidth = 12;
            ctx.strokeStyle = '#8a4a12';
            ctx.strokeText('?', 64, 70);
            ctx.fillStyle = '#fffbe6';
            ctx.fillText('?', 64, 70);
          });
          tex.magFilter = THREE.NearestFilter;
          const side = new THREE.MeshBasicMaterial({ map: tex, fog: false });
          const box = new THREE.Mesh(new THREE.BoxGeometry(58, 58, 58), side);
          box.rotation.set(0.62, 0, 0.62); // stood on a corner
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.starTex, color: GOLD, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
          halo.scale.setScalar(210);
          halo.userData.shared = true;
          orb.add(halo, box);
          orb.userData.tex = tex;
          orb.userData.box = box;
          orb.userData.side = side;
        }
        g.add(disc, edge, orb);
        g.position.set(p.x - HALF, 5, HALF - p.y);
        this.fxRoot.add(g);
        v = { g, orb, mats: [glow, ground, rim], kind: p.kind, age: 0 };
        this.pickupViz.set(p.id, v);
        this.ring(p.x, p.y, color, 200);
      }
      v.age += dt;
      v.orb.position.y = 95 + Math.sin(v.age * 3 + p.id) * 14;
      v.orb.rotation.y = v.age * 2.2;
      v.g.scale.setScalar(Math.min(1, v.age * 5));
      // About to fade: it blinks.
      v.g.visible = p.left > 3 || Math.sin(this.clock * 22) > -0.2;
      if (dt > 0 && this.rng.next() < 0.12) {
        const color = v.kind === 'mod' ? GOLD : LEAF;
        this.burst(p.x + this.rng.range(-50, 50), p.y + this.rng.range(-50, 50), 20, 1, color, 220);
      }
    }
    for (const [id, v] of this.pickupViz) {
      if (live.has(id)) continue;
      this.dropPickup(v);
      this.pickupViz.delete(id);
    }
  }

  /** Burning ground and groves: keep each one alive with sparks, fade it out, drop it when the sim does. */
  private updateZones(d: Duel, dt: number): void {
    this.zoneT -= dt;
    const tick = dt > 0 && this.zoneT <= 0;
    if (tick) this.zoneT = 0.07;
    const live = new Set<number>();
    for (const z of d.zones) {
      live.add(z.id);
      const v = this.zoneViz.get(z.id);
      if (!v) continue;
      const fade = Math.min(1, z.left / 0.5, (z.dur - z.left) / 0.2);
      v.g.scale.setScalar(0.6 + 0.4 * Math.min(1, (z.dur - z.left) / 0.2));
      v.g.visible = fade > 0.02;
      if (v.kind === 'fire') v.mats[0].opacity = fade * 0.5;
      if (!tick) continue;
      const a = this.rng.range(0, Math.PI * 2);
      const rr = Math.sqrt(this.rng.next()) * z.r;
      const px = z.x + Math.cos(a) * rr;
      const py = z.y + Math.sin(a) * rr;
      if (v.kind === 'fire') this.burst(px, py, 10, 3, this.rng.next() < 0.6 ? v.color : CREAM, 420);
      else {
        this.burst(px, py, 10, 2, v.color, 260);
        if (this.rng.next() < 0.3) this.burst(px, py, 30, 1, v.tint, 200);
      }
    }
    for (const [id, v] of this.zoneViz) {
      if (live.has(id)) continue;
      this.fxRoot.remove(v.g);
      for (const m of v.mats) m.dispose();
      this.zoneViz.delete(id);
    }
  }

  /** The projectile itself: a wide crescent lying flat, a taller one standing through it, a white core. */
  private makeWave(id: number, color: number): void {
    const g = new THREE.Group();
    // Two of the same banded crescent a cut leaves, held in its colours for as long as it flies: one lying flat, one standing through it.
    const mats = [crescentFx(color), crescentFx(color)].map((fx) => {
      fx.at(0.2);
      return fx.mat;
    });
    const s = 150;
    const part = (m: THREE.Material, scale: number, flat: boolean) => {
      const c = new THREE.Mesh(this.crescentGeo, m);
      c.scale.setScalar(scale);
      c.position.x = -scale * 0.9; // put the leading edge of the arc at the wave's position
      if (flat) c.rotation.x = -Math.PI / 2;
      return c;
    };
    g.add(part(mats[0], s, true), part(mats[1], s * 0.9, false));
    g.userData = { mats, color, age: 0, trailT: 0, lx: NaN, ly: NaN };
    g.visible = false;
    this.fxRoot.add(g);
    this.waveViz.set(id, g);
  }

  private dropWave(g: THREE.Group): void {
    this.fxRoot.remove(g);
    for (const m of g.userData.mats as THREE.Material[]) m.dispose();
  }

  private updateWaveViz(d: Duel, dt: number): void {
    for (const w of d.waves) {
      const g = this.waveViz.get(w.id);
      if (!g) continue;
      const u = g.userData;
      g.visible = true;
      g.position.set(w.x - HALF, CHEST - 10 + w.z, HALF - w.y);
      g.rotation.y = Math.atan2(w.dy, w.dx);
      // Aimed into the air it flies nose-up, and comes back level when it does.
      if (dt > 0) {
        const climb = u.lz === undefined ? 0 : Math.atan2(w.z - u.lz, Math.max(1, w.speed * dt));
        u.pitch = (u.pitch ?? 0) + (climb - (u.pitch ?? 0)) * Math.min(1, dt * 14);
        u.lz = w.z;
      }
      g.rotation.z = u.pitch ?? 0;
      u.age += dt;
      g.scale.setScalar(Math.min(1, 0.4 + u.age * 8) * (1 + Math.sin(u.age * 60) * 0.05) * (w.half / 110));
      // Leave a fading ribbon and torn-up grass behind it.
      u.trailT -= dt;
      if (dt > 0 && u.trailT <= 0) {
        u.trailT = 0.03;
        if (!Number.isNaN(u.lx)) this.streak(u.lx, u.ly, -30 + (u.tz ?? 0), w.x, w.y, -30 + w.z, u.color, 60);
        u.lx = w.x;
        u.ly = w.y;
        u.tz = w.z;
        if (u.kind === 'fire') this.burst(w.x, w.y, 40 + w.z, 5, this.rng.next() < 0.5 ? u.color : CREAM, 380);
        else if (u.kind === 'blade') this.burst(w.x, w.y, CHEST + w.z, 1, u.color, 160);
        else if (w.z < 80) {
          this.burst(w.x, w.y, 10, 2, this.kicked[0], 260);
          if (this.rng.next() < 0.5) this.dust(w.x, w.y, 1);
        }
      }
    }
  }

  /**
   * Everything a fighter carries that should be seen at a glance: fire and frost on the
   * body, the colours of its modifiers streaming off the sword, spirit blades circling,
   * the ripple of a diver under the ground, the bulk of a grown sword.
   */
  private fighterFx(d: Duel, i: Side, f: DuelFighter, rig: Rig, under: boolean, dt: number): void {
    const st = this.fxState[i];
    const kit = d.kits[i];
    const gone = f.state === 'dead';

    // Blades locked in mid-air: sparks pour off the point where they meet.
    if (f.state === 'throw' && f.locked && f.z > 0 && f.t < AIR_CLASH) {
      const other = d.fighters[1 - i];
      st.swingT -= dt;
      if (st.swingT <= 0) {
        st.swingT = 0.03;
        const mx = (f.x + other.x) / 2;
        const my = (f.y + other.y) / 2;
        this.burst(mx, my, CHEST + 40 + f.z, 5, CREAM, 700);
        this.burst(mx, my, CHEST + 40 + f.z, 3, GOLD, 500);
        if (this.rng.next() < 0.4) this.star(mx, my, CHEST + 40 + f.z, 220, 0xffffff);
      }
    }
    // What an art leaves on a fighter, shown for as long as it lasts.
    st.auraT -= dt;
    if (st.auraT <= 0 && !gone) {
      st.auraT = 0.12;
      const foe = d.kits[1 - i].color;
      if (f.guard > 0) {
        // Holding a guard: a bright shell that keeps re-forming.
        this.ring(f.x, f.y, f.guard === 1 ? kit.color : CREAM, 190);
        this.burst(f.x, f.y, CHEST, 3, CREAM, 260);
      }
      if (f.install > 0) {
        // Transformed: the sword's colour pouring off the whole body.
        for (let k = 0; k < 5; k++) this.burst(f.x + this.rng.range(-40, 40), f.y + this.rng.range(-40, 40), 30 + f.z + this.rng.range(0, 150), 2, kit.color, 360);
        if (this.rng.next() < 0.35) this.ring(f.x, f.y, kit.color, 150);
      }
      if (f.fuse > 0) {
        // A charge stuck on them: a ring that tightens and quickens as it runs down.
        this.ring(f.x, f.y, foe, 90 + 160 * Math.min(1, f.fuse / 2));
        this.burst(f.x, f.y, CHEST + 60 + f.z, 2, foe, 300);
      }
      if (d.has(i, 'frostaura')) {
        // Winter's Heart: a ring of frost that goes where they go.
        if (this.rng.next() < 0.14) this.ring(f.x, f.y, 0x8ad8ff, 540); // now and then, or the rings pile up into a white-out
        for (let k = 0; k < 5; k++) {
          const a = this.rng.range(0, Math.PI * 2);
          this.burst(f.x + Math.cos(a) * 265, f.y + Math.sin(a) * 265, 20 + this.rng.range(0, 80), 2, this.rng.next() < 0.5 ? 0x8ad8ff : 0xffffff, 160);
        }
      }
      if (d.has(i, 'ghost')) {
        // Paper Mask: a pale double, a step behind.
        if (this.rng.next() < 0.3) this.ghost(rig, 0.28);
      }
      if (d.has(i, 'glass')) this.burst(f.x + this.rng.range(-40, 40), f.y + this.rng.range(-40, 40), 40 + f.z + this.rng.range(0, 140), 2, 0xff4ad8, 180);
      if (d.has(i, 'moonshard')) {
        // The Moon Shard: a pale sliver that keeps its circle.
        const a = -this.clock * 3.1;
        const sx = f.x + Math.cos(a) * 150;
        const sy = f.y + Math.sin(a) * 150;
        this.burst(sx, sy, 110 + f.z, 5, 0xd0c8ff, 160);
        this.burst(sx, sy, 110 + f.z, 2, 0xffffff, 90);
      }
      if (d.has(i, 'skull')) this.burst(f.x, f.y, 190 + f.z, 2, 0xb8a0d8, 220); // the curse, smoking off the head
      if (d.has(i, 'emberboots') && f.state === 'run') this.burst(f.x, f.y, 10, 3, 0xff5a1a, 260);
      if (f.summon > 0) {
        // The familiar: a knot of light that circles overhead.
        const a = this.clock * 2.4;
        const sx = f.x + Math.cos(a) * 95;
        const sy = f.y + Math.sin(a) * 95;
        this.burst(sx, sy, 210 + f.z, 4, kit.color, 200);
        this.burst(sx, sy, 210 + f.z, 1, CREAM, 120);
        if (this.rng.next() < 0.3) this.star(sx, sy, 210 + f.z, 150, kit.color);
      }
    }
    if (f.fuse > 0 && !st.fused) this.callout('MARKED', f.x, f.y, d.kits[1 - i].color, 0.7, 220);
    st.fused = f.fuse > 0;
    // Fire and frost: named when they take hold, then flames or ice for as long as they last.
    const burn = f.burn > 0 && !gone;
    const chill = f.chill > 0 && !gone;
    if (burn && !st.burn) this.callout('BURNING', f.x, f.y, FIRE, 0.6, 200);
    if (chill && !st.chill) this.callout('CHILLED', f.x, f.y, FROST, 0.6, 200);
    st.burn = burn;
    st.chill = chill;
    st.ringT -= dt;
    if ((burn || chill) && st.ringT <= 0) {
      st.ringT = 0.35;
      this.ring(f.x, f.y, burn ? FIRE : FROST, 150);
    }
    st.moteT -= dt;
    if (st.moteT > 0) return void this.orbit(d, i, f);
    st.moteT = 0.05;
    const jx = f.x + this.rng.range(-38, 38);
    const jy = f.y + this.rng.range(-38, 38);
    if (burn) {
      this.burst(jx, jy, 40 + f.z + this.rng.range(0, 130), 4, this.rng.next() < 0.6 ? FIRE : 0xffd24a, 320);
    }
    if (chill) this.burst(jx, jy, 30 + f.z + this.rng.range(0, 140), 3, this.rng.next() < 0.5 ? FROST : 0xffffff, 140);

    // A diver under the ground: a ripple that runs along above it.
    if (under) {
      this.ring(f.x, f.y, kit.color, 130);
      this.burst(f.x, f.y, 20, 6, kit.color, 520);
      this.burst(f.x, f.y, 30, 2, 0xe8fbff, 380);
      this.dust(f.x, f.y, 1);
    }

    // The sword sheds its colours: its element, then each modifier it holds, in turn.
    if (!gone && !under) {
      const colours = [kit.color, ...d.mods[i].map((id) => MOD_COLOUR[id] ?? CREAM)];
      const tip = rig.tip.getWorldPosition(this.tmpV);
      const mid = rig.mid.getWorldPosition(this.tmpV2);
      const t = this.rng.next();
      const color = colours[st.moteN++ % colours.length];
      this.burst(mid.x + (tip.x - mid.x) * t + HALF, HALF - (mid.z + (tip.z - mid.z) * t), mid.y + (tip.y - mid.y) * t, f.big > 0 ? 3 : 1, color, 150);
    }
    this.orbit(d, i, f);
  }

  /** Fix the fighter's relics to their body. Rebuilt only when the list changes. */
  private wear(d: Duel, i: Side): void {
    const key = d.mods[i].join(',');
    const w = this.worn[i];
    const rig = this.rigs[i];
    if (!rig) return;
    if (w.key === key && (w.items.length === 0 || w.items[0].parent !== null) && (w.items.length > 0 || key === '')) return;
    for (const o of w.items) {
      o.parent?.remove(o);
      for (const m of o.userData.mats as THREE.Material[]) m.dispose();
    }
    // A relic just put on swells and flashes once, and its name ripples in the row.
    const had = w.key.split(',');
    if (w.key !== '' || key.split(',').length === 1) for (const id of d.mods[i]) if (!had.includes(id)) this.modFired[i][id] = 0;
    w.items = [];
    w.key = key;
    for (const id of d.mods[i]) {
      const place = WORN[id];
      if (!place || place.size === 0) continue;
      const spots: [THREE.Object3D, number][] = [[rig.parts[place.on], 1]];
      if (id === 'emberboots') spots.push([rig.parts.kneeR, 1]);
      for (const [part] of spots) {
        // Its picture if it has one, otherwise a plain block in its colour.
        const tall = Math.max(WORN_MIN, place.size * WORN_SCALE);
        let made: THREE.Object3D | null = buildRelicArt(id, tall);
        if (!made) {
          made = new THREE.Mesh(this.bitGeo, new THREE.MeshBasicMaterial({ color: MOD_COLOUR[id] ?? CREAM }));
          made.scale.setScalar(tall * 0.5);
        }
        // Its own paint, so it can flash by itself.
        const mats: THREE.MeshBasicMaterial[] = [];
        made.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const own = (m.material as THREE.MeshBasicMaterial).clone();
          m.material = own;
          mats.push(own);
        });
        const item = new THREE.Group();
        item.add(made);
        item.userData = { id, mats, base: mats.map((m) => m.color.clone()) };
        // Bigger, so further out from the body: it should stand proud of it, not sink in.
        const out = 1 + (tall - place.size) / 90;
        item.position.set(place.at[0] * out, place.at[1], place.at[2] * out);
        if (place.turn) item.rotation.set(...place.turn);
        part.add(item);
        w.items.push(item);
      }
    }
  }

  /** A relic's picture, fetched the first time it is wanted. Null while loading, or if it has none. */
  private relicPicture(id: string): THREE.Texture | null {
    if (!this.relicArt.has(id)) {
      this.relicArt.set(id, null);
      new THREE.TextureLoader().load(
        `/art/relics/${id}.png`,
        (tex) => {
          tex.magFilter = tex.minFilter = THREE.NearestFilter; // pixel art stays crisp
          tex.colorSpace = THREE.SRGBColorSpace;
          this.relicArt.set(id, tex);
        },
        undefined,
        () => undefined, // no picture for this one: it keeps its block
      );
    }
    return this.relicArt.get(id) ?? null;
  }

  /** Spirit blades circling their fighter, points up. */
  private orbit(d: Duel, i: Side, f: DuelFighter): void {
    this.wear(d, i);
    // A worn relic that has just gone off, or just been put on, swells and flashes white.
    for (const item of this.worn[i].items) {
      const t = this.modFired[i][item.userData.id as string];
      const k = t === undefined ? 0 : Math.max(0, 1 - t / WORN_POP);
      item.scale.setScalar(1 + 0.9 * k * k);
      const mats = item.userData.mats as THREE.MeshBasicMaterial[];
      const base = item.userData.base as THREE.Color[];
      mats.forEach((m, n) => m.color.copy(base[n]).multiplyScalar(WORN_GLOW + 3 * k * k).addScalar(0.6 * k));
    }
    // (Relics used to circle overhead; they are worn on the body now, so nothing circles.)
    const held: typeof d.mods[0] = [];
    const size = this.fxState[i].size;
    this.relicViz[i].forEach((m, k) => {
      const icon = this.relicIcon[i][k];
      m.visible = k < held.length;
      icon.visible = false;
      if (!m.visible) return;
      // A relic with a picture is shown as its picture; the rest stay as blocks in their colour.
      const art = this.relicPicture(held[k]);
      if (art) {
        if (icon.material.map !== art) {
          icon.material.map = art;
          icon.material.needsUpdate = true;
        }
        const a2 = this.clock * 1.4 + (k / held.length) * Math.PI * 2;
        icon.position.set(f.x - HALF + Math.cos(a2) * 78, f.z + 280 * size + Math.sin(this.clock * 3 + k) * 6, HALF - f.y + Math.sin(a2) * 78);
        icon.visible = true;
        m.visible = false;
        return;
      }
      const a = this.clock * 1.4 + (k / held.length) * Math.PI * 2;
      m.position.set(f.x - HALF + Math.cos(a) * 62, f.z + 262 * size + Math.sin(this.clock * 3 + k) * 6, HALF - f.y + Math.sin(a) * 62);
      m.rotation.set(this.clock * 2 + k, this.clock * 1.6, 0);
      (m.material as THREE.MeshBasicMaterial).color.setHex(MOD_COLOUR[held[k]] ?? CREAM).multiplyScalar(1.5);
    });
    const blades = this.orbViz[i];
    const n = f.state === 'dead' ? 0 : f.orbs;
    for (let k = 0; k < blades.length; k++) {
      const m = blades[k];
      m.visible = k < n;
      if (!m.visible) continue;
      const a = this.clock * 2.6 + (k / Math.max(1, n)) * Math.PI * 2;
      m.position.set(f.x - HALF + Math.cos(a) * 135, f.z + 150 + Math.sin(this.clock * 4 + k) * 12, HALF - f.y + Math.sin(a) * 135);
      m.rotation.y = -a;
    }
  }

  /** Brows and mouth: a scowl on the attack, a wince when struck, otherwise calm. */
  private express(f: DuelFighter, rig: Rig, struck: boolean, over: boolean): void {
    const attacking =
      !over &&
      (f.state === 'slash' || f.state === 'light' || f.state === 'heavy' || f.state === 'charge' ||
        f.state === 'aoe' || f.state === 'ult' || (f.state === 'run' && f.intent === 'charge'));
    const hurt = struck || f.state === 'reel' || f.state === 'air' || f.state === 'spiked' || f.state === 'launched';
    // Positive tilt drops the inner ends of the brows (a scowl); negative lifts them (a wince).
    const tilt = (hurt ? -0.5 : attacking ? 0.5 : 0) + rig.mood;
    const lift = hurt ? 4 : attacking ? -3 : 0;
    rig.brows[0].rotation.x += (tilt - rig.brows[0].rotation.x) * 0.35;
    rig.brows[1].rotation.x = -rig.brows[0].rotation.x;
    for (const b of rig.brows) b.position.y += (rig.browY + lift - b.position.y) * 0.35;
    // Mouth: open in a shout or a yelp, a flat line otherwise.
    const open = hurt ? 3.2 : attacking ? 2.2 : 1;
    rig.mouth.scale.y += (open - rig.mouth.scale.y) * 0.4;
    rig.mouth.scale.z += ((hurt ? 0.8 : attacking ? 1.3 : 1) - rig.mouth.scale.z) * 0.4;
  }

  /**
   * Headband tails. Each link simply follows the one before it at a fixed length, with a
   * little weight and flutter, so the pair streams out behind a moving fighter and hangs
   * when they stop.
   */
  private updateTails(rig: Rig, dt: number): void {
    rig.root.updateMatrixWorld(true);
    if (!rig.tailAnchor) return; // no scarf, no streamers
    const a = rig.tailAnchor.getWorldPosition(this.tmpV);
    const back = this.tmpV2.set(-1, 0, 0).transformDirection(rig.head.matrixWorld);
    const side = new THREE.Vector3(0, 0, 1).transformDirection(rig.head.matrixWorld);
    const up = new THREE.Vector3(1, 0, 0);
    const dir = new THREE.Vector3();
    for (const tail of rig.tails) {
      const p = tail.pts;
      const n = tail.meshes.length;
      const ox = a.x + side.x * tail.side * 7;
      const oy = a.y;
      const oz = a.z + side.z * tail.side * 7;
      if (!tail.init) {
        for (let k = 0; k <= n; k++) p.set([ox + back.x * TAIL_SEG * k, oy - k * 4, oz + back.z * TAIL_SEG * k], k * 3);
        tail.init = true;
      }
      p[0] = ox;
      p[1] = oy;
      p[2] = oz;
      for (let k = 1; k <= n; k++) {
        const j = k * 3;
        // Weight pulls each link down; a ripple runs along the length.
        p[j + 1] -= 190 * dt;
        p[j + 1] += Math.sin(this.clock * 11 + k * 1.3 + tail.side) * 0.9;
        p[j] += Math.cos(this.clock * 7 + k) * tail.side * 0.5;
        dir.set(p[j] - p[j - 3], p[j + 1] - p[j - 2], p[j + 2] - p[j - 1]);
        if (dir.lengthSq() < 1e-6) dir.copy(back);
        dir.normalize();
        p[j] = p[j - 3] + dir.x * TAIL_SEG;
        p[j + 1] = Math.max(5, p[j - 2] + dir.y * TAIL_SEG);
        p[j + 2] = p[j - 1] + dir.z * TAIL_SEG;
        const m = tail.meshes[k - 1];
        m.position.set((p[j] + p[j - 3]) / 2, (p[j + 1] + p[j - 2]) / 2, (p[j + 2] + p[j - 1]) / 2);
        dir.set(p[j] - p[j - 3], p[j + 1] - p[j - 2], p[j + 2] - p[j - 1]).normalize();
        m.quaternion.setFromUnitVectors(up, dir);
      }
    }
  }

  /** A mark on the ground. The fills are a flickering mosaic of ground squares; outlines are solid. */
  private warnMat(color: number, opacity: number, heat = 0): THREE.MeshBasicMaterial {
    return tileMaterial(color, opacity, opacity < 0.6 ? 0.55 : 0, heat);
  }

  /** A flat, unlit colour from the three bands every effect is drawn in. */
  private band(color: number, which: 'hot' | 'body' | 'deep'): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({ color: bandColor(this.soft(color), which), transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  }

  /**
   * Ground warning for a lunge: the exact strip it will cut, outlined on the grass and
   * filling from the attacker's end over the wind-up. It strikes when the fill reaches
   * the far end. Vanishes at once if the attacker is knocked out of the move.
   */
  private warnLane(
    d: Duel, who: Side, x0: number, y0: number, x1: number, y1: number,
    half: number, dur: number, color: number, ult: boolean, track = false,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const edge = ult ? GOLD : CREAM;
    const mats = [this.warnMat(color, 0.16), this.warnMat(color, 0.36), this.warnMat(edge, 0.9), this.warnMat(0xffffff, 0.95)];
    const part = (m: THREE.Material, sx: number, sz: number, x = 0, z = 0) => {
      const p = new THREE.Mesh(this.laneGeo, m);
      p.scale.set(sx, 1, sz);
      p.position.set(x, 0, z);
      return p;
    };
    const fill = part(mats[1], 1, half * 2);
    const lead = part(mats[3], 12, half * 2);
    const g = new THREE.Group();
    g.add(
      part(mats[0], len, half * 2), fill, lead,
      part(mats[2], len, 7, 0, half), part(mats[2], len, 7, 0, -half), part(mats[2], 7, half * 2, len - 7, 0),
    );
    g.position.set(x0 - HALF, 6, HALF - y0);
    g.rotation.y = Math.atan2(dy, dx);
    const life = dur + 0.12;
    const f = d.fighters[who];
    this.addFx(g, life, false, (k) => {
      const t = k * life;
      const p = Math.min(1, t / dur);
      // Still winding up this same move? Otherwise the threat is gone, or already under way.
      const live = track ? f.state === 'charge' && !f.resolved : (f.state === 'slash' || f.state === 'ult') && f.locked;
      g.visible = live || t > dur - 0.05;
      if (track) {
        // A charged shot: the lane swings with the aim, then turns red the moment it locks.
        g.position.set(f.x - HALF, 6, HALF - f.y);
        g.rotation.y = f.heading;
        mats[2].color.setHex(f.locked ? 0xff5540 : edge);
        mats[0].color.setHex(f.locked ? 0xff5540 : color);
      }
      fill.scale.x = Math.max(1, len * p);
      lead.position.x = len * p;
      lead.visible = p < 1;
      const out = t > dur ? 1 - (t - dur) / 0.12 : 1;
      mats[0].opacity = 0.16 * out;
      mats[1].opacity = (0.3 + 0.2 * p + (ult ? Math.sin(t * 40) * 0.08 : 0)) * out;
      mats[2].opacity = 0.9 * out;
    }, () => mats.forEach((m) => m.dispose()));
  }

  /**
   * Ground warning for a swing: the wedge it will sweep, fixed to the fighter and filling
   * outward. `quick` draws it faint and brief, for a cut that is meant to be hard to read.
   */
  private warnCone(d: Duel, who: Side, r: number, spread: number, dur: number, color: number, quick: boolean): void {
    const sector = new THREE.CircleGeometry(1, 20, -spread, spread * 2).rotateX(-Math.PI / 2);
    const arc = new THREE.RingGeometry(0.97, 1, 20, 1, -spread, spread * 2).rotateX(-Math.PI / 2);
    const dim = quick ? 0.55 : 1;
    const mats = [this.warnMat(color, 0.16 * dim), this.warnMat(color, 0.36 * dim), this.warnMat(CREAM, 0.9 * dim)];
    const base = new THREE.Mesh(sector, mats[0]);
    const fill = new THREE.Mesh(sector, mats[1]);
    const rim = new THREE.Mesh(arc, mats[2]);
    base.scale.setScalar(r);
    rim.scale.setScalar(r);
    const g = new THREE.Group();
    g.add(base, fill, rim);
    for (const s of [-1, 1]) {
      const edge = new THREE.Mesh(this.laneGeo, mats[2]);
      edge.scale.set(r, 1, quick ? 4 : 7);
      edge.rotation.y = s * spread;
      g.add(edge);
    }
    const life = dur + 0.1;
    const f = d.fighters[who];
    const state = quick ? 'light' : 'heavy';
    // The heavy swing comes across, and its warning says which way: a bright line crosses the
    // cone from the side the blade starts on, with a long fading wake behind it.
    const sw = f.sweep >= 0 ? 1 : -1;
    const N = 28;
    const slices: { geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial }[] = [];
    let lead: THREE.Mesh | null = null;
    if (!quick) {
      const w = (spread * 2) / N;
      for (let k = 0; k < N; k++) {
        const geo = new THREE.CircleGeometry(1, 3, sw > 0 ? -spread + k * w : spread - (k + 1) * w, w).rotateX(-Math.PI / 2);
        const mat = this.warnMat(color, 0);
        const m = new THREE.Mesh(geo, mat);
        m.scale.setScalar(r);
        m.position.y = 0.5;
        g.add(m);
        slices.push({ geo, mat });
      }
      lead = new THREE.Mesh(this.laneGeo, mats[2]);
      lead.scale.set(r, 1, 16);
      lead.position.y = 1;
      g.add(lead);
      fill.visible = false;
    }
    this.addFx(g, life, false, (k) => {
      const t = k * life;
      const p = Math.min(1, t / dur);
      g.visible = (f.state === state && !f.resolved) || t > dur - 0.04;
      g.position.set(f.x - HALF, 6, HALF - f.y);
      g.rotation.y = f.heading;
      fill.scale.setScalar(Math.max(1, r * p));
      const out = t > dur ? 1 - (t - dur) / 0.1 : 1;
      for (let k = 0; k < slices.length; k++) {
        // Behind the line: a long soft tail, fading the further back it is.
        const behind = p - (k + 0.5) / N;
        slices[k].mat.opacity = behind < 0 ? 0 : 0.6 * Math.exp(-behind * 5) * out;
      }
      if (lead) lead.rotation.y = sw * (-spread + 2 * spread * p);
      mats[0].opacity = 0.16 * dim * out;
      mats[1].opacity = (0.3 + 0.22 * p) * dim * out;
      mats[2].opacity = 0.9 * dim * out;
    }, () => {
      sector.dispose();
      arc.dispose();
      mats.forEach((m) => m.dispose());
      slices.forEach((q) => (q.geo.dispose(), q.mat.dispose()));
    });
  }

  /** Ground warning for a burst: the ring it will fill, with a disc growing out to meet it. */
  private warnRing(d: Duel, who: Side, x: number, y: number, r: number, dur: number, color: number): void {
    const mats = [this.warnMat(color, 0.14), this.warnMat(color, 0.34), this.warnMat(CREAM, 0.9)];
    const base = new THREE.Mesh(this.discGeo, mats[0]);
    const fill = new THREE.Mesh(this.discGeo, mats[1]);
    const rim = new THREE.Mesh(this.rimGeo, mats[2]);
    base.scale.setScalar(r);
    rim.scale.setScalar(r);
    const g = new THREE.Group();
    // Two dashed circles turning against each other: reads as something being wound up.
    const dashes = (count: number, at: number, m: THREE.Material) => {
      const ring = new THREE.Group();
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2;
        const s = new THREE.Mesh(this.laneGeo, m);
        s.scale.set(0.11, 1, 0.022);
        s.position.set(Math.cos(a) * at, 0, Math.sin(a) * at);
        s.rotation.y = Math.PI / 2 - a;
        ring.add(s);
      }
      ring.scale.setScalar(r);
      return ring;
    };
    const outer = dashes(20, 0.9, mats[2]);
    const inner = dashes(12, 0.58, mats[1]);
    g.add(base, fill, rim, outer, inner);
    g.position.set(x - HALF, 6, HALF - y);
    const life = dur + 0.12;
    const f = d.fighters[who];
    this.addFx(g, life, false, (k) => {
      const t = k * life;
      const p = Math.min(1, t / dur);
      g.visible = f.state === 'aoe' || t > dur - 0.05;
      g.position.set(f.x - HALF, 6, HALF - f.y); // the ring travels with the fighter charging it
      outer.rotation.y = t * 1.6;
      inner.rotation.y = -t * 2.4;
      fill.scale.setScalar(Math.max(1, r * p));
      const out = t > dur ? 1 - (t - dur) / 0.12 : 1;
      mats[0].opacity = 0.14 * out;
      mats[1].opacity = (0.28 + 0.22 * p) * out;
      mats[2].opacity = (0.75 + Math.sin(t * 30) * 0.15) * out;
    }, () => mats.forEach((m) => m.dispose()));
  }

  private dust(simX: number, simY: number, count: number): void {
    // Whatever lies on this ground goes up with the dust.
    if (count >= 2) this.burst(simX, simY, 16, Math.min(14, count * 2), this.kicked[Math.floor(this.rng.next() * this.kicked.length)], 380);
    for (let n = 0; n < count; n++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(10, 70);
      const size = this.rng.range(90, 170);
      const life = this.rng.range(0.55, 0.95);
      // Thrown outward hard and stopped by the air: it gets most of the way in the first instant, then hangs.
      const out = (this.rng.range(60, 150) * 2.2) / (1 - Math.exp(-2.2 * life));
      this.puffs.emit(simX - HALF + Math.cos(a) * r, this.rng.range(16, 30), HALF - simY + Math.sin(a) * r, Math.cos(a) * out, this.rng.range(40, 110), Math.sin(a) * out, life, size * 0.45, size * 1.15, this.dustColor, 0.55, this.rng.next());
    }
  }

  /** Floating word: the fight's commentary. */
  private callout(word: string, simX: number, simY: number, color: number, scale: number, lift = 0): void {
    const tex = canvasTexture(640, 160, (ctx) => {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = display(70);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 16;
      ctx.strokeStyle = css(INK);
      ctx.strokeText(word, 320, 84, 590);
      ctx.fillStyle = css(color);
      ctx.fillText(word, 320, 84, 590);
    });
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, fog: false });
    const s = new THREE.Sprite(mat);
    s.renderOrder = 12;
    const x = simX - HALF;
    const z = HALF - simY;
    const w = 480 * scale;
    this.addFx(s, 0.9, true, (k) => {
      const pop = k < 0.12 ? 1.6 - (k / 0.12) * 0.6 : 1;
      s.scale.set(w * pop, (w / 4) * pop, 1);
      s.position.set(x, 260 + lift + k * 60, z);
      mat.opacity = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
    }, () => {
      tex.dispose();
      mat.dispose();
    });
  }

  /**
   * The hit counter, in the manner of anime fighting games: one line of slanted lettering,
   * tilted up to the right, on a smear of ink. It does not idle. Every hit throws the old
   * count away and slams a new one in: from almost nothing to a little over size in three
   * frames, then settled and still, each time at a slightly different spot and tilt. The
   * lettering climbs through colours and grows as the count does, and a word of praise joins
   * it at the higher counts. A thin bar under it shows how long the combo has left; when it
   * runs out the count shrinks away.
   */
  private updateCombo(i: Side, real: number): void {
    const v = this.comboViz[i];
    const c = this.combo[i];
    const rig = this.rigs[i];
    const other = this.rigs[1 - i];
    if (!(c.t > 0 && c.n >= 2) || !rig || !other) {
      v.sprite.visible = v.bar.visible = false;
      v.shown = 0;
      v.placed = false;
      return;
    }
    const tier = COMBO_TIERS.reduce((best, t) => (c.n >= t.from ? t : best), COMBO_TIERS[0]);
    if (v.shown !== c.n) {
      v.shown = c.n;
      v.age = 0;
      v.tilt = this.rng.range(0.07, 0.15);
      v.dx = this.rng.range(-0.035, 0.035);
      v.dy = this.rng.range(-0.025, 0.025);
      v.mat.map?.dispose();
      const blots = [0, 1, 2, 3, 4].map(() => [this.rng.range(-230, 230), this.rng.range(20, 70), this.rng.range(120, 230), this.rng.range(14, 34)]);
      v.mat.map = canvasTexture(768, 384, (ctx) => {
        ctx.translate(384, 170);
        // The smear of ink it sits on.
        ctx.fillStyle = 'rgba(8, 6, 14, 0.5)';
        for (const [x, y, w, h] of blots) {
          ctx.beginPath();
          ctx.ellipse(x, y, w, h, -0.06, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.transform(1, 0, -0.24, 1, 0, 0); // slanted
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        const put = (word: string, size: number, y: number, top: string, low: string) => {
          ctx.font = display(size);
          ctx.fillStyle = ctx.strokeStyle = css(INK);
          ctx.lineWidth = size * 0.16;
          ctx.strokeText(word, 9, y + 11, 660); // a hard shadow, down and to the right
          ctx.strokeText(word, 0, y, 660);
          const g = ctx.createLinearGradient(0, y - size * 0.42, 0, y + size * 0.42);
          g.addColorStop(0, top);
          g.addColorStop(0.5, top);
          g.addColorStop(1, low);
          ctx.fillStyle = g;
          ctx.fillText(word, 0, y, 660);
        };
        put(`${c.n} HITS`, 150, tier.word ? -22 : 0, tier.top, tier.low);
        if (tier.word) put(tier.word, 62, 96, '#fff6dc', tier.top);
      });
      v.mat.needsUpdate = true;
      v.barMat.color.set(tier.low);
    }
    v.age += real;
    // The wave is always there, gentle at low counts and rolling at high ones; each new hit
    // throws a big ripple through it that settles.
    const rank = COMBO_TIERS.indexOf(tier);
    v.wave.t.value += real * (6 + 1.6 * rank);
    v.wave.amp.value = 0.012 + 0.006 * rank + 0.05 * Math.exp(-v.age * 7);
    v.wave.shine.value = 0.25 + 0.12 * rank;

    // One spot at the side of the screen for the whole combo, at the attacker's depth.
    const cam = this.camera;
    const me = this.tmpV.copy(rig.root.position);
    me.y += 70;
    const far = me.distanceTo(cam.position);
    me.project(cam);
    const them = this.tmpV2.copy(other.root.position).project(cam);
    if (!v.placed) v.side = me.x === them.x ? (i ? 1 : -1) : me.x > them.x ? 1 : -1;
    v.placed = true;
    const tall = 2 * far * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2); // what the screen's height spans at that depth

    // The slam: 0.15 of full size to 1.14 in a tenth of a second, back to 1 in the next twentieth.
    const k = v.age / 0.1;
    const slam = k < 1 ? 0.15 + (1.14 - 0.15) * (1 - (1 - k) * (1 - k)) : 1 + 0.14 * Math.max(0, 1 - (v.age - 0.1) / 0.05);
    const leave = Math.min(1, c.t / 0.15); // shrinks away at the end
    const grow = 1 + 0.4 * Math.min(1, (c.n - 2) / 18);
    const full = tall * 0.085 * grow;
    const size = full * slam * leave;
    // Kept clear of the edge of the screen, however large it has grown.
    const half = (full * 2) / (tall * cam.aspect);
    const at = this.tmpV2.set(v.side * Math.min(0.46, 0.99 - half) + v.dx, 0.16 + v.dy, me.z).unproject(cam);
    v.sprite.position.copy(at);
    v.sprite.scale.set(size * 2, size, 1);
    v.mat.rotation = v.tilt;
    v.sprite.visible = true;

    // How long the combo has left, under the lettering and along its tilt.
    const right = this.tmpV.setFromMatrixColumn(cam.matrixWorld, 0);
    const up = this.tmpV3.setFromMatrixColumn(cam.matrixWorld, 1);
    const wide = size * 1.1;
    const cos = Math.cos(v.tilt);
    const sin = Math.sin(v.tilt);
    v.bar.position.copy(at)
      .addScaledVector(right, -wide * 0.5 * cos + size * 0.5 * sin)
      .addScaledVector(up, -wide * 0.5 * sin - size * 0.5 * cos);
    v.bar.scale.set(wide * Math.min(1, c.t / 1.5), size * 0.035, 1);
    v.barMat.rotation = v.tilt;
    v.bar.visible = slam >= 1 && leave >= 1;
  }

  /** A translucent copy of the fighter left behind at speed. */
  private ghost(rig: Rig, strength: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: rig.color, transparent: true, opacity: strength, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    // Kept in the fighter's own colour and dim: several overlap, and light adds up to white.
    mat.color.multiplyScalar(0.55);
    const copy = rig.root.clone(true);
    copy.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = mat;
        if (o.userData.outline) o.visible = false; // no ink shells on an afterimage
        o.castShadow = false;
      }
    });
    this.addFx(copy, 0.3, false, (k) => {
      mat.opacity = strength * (1 - k);
    }, () => mat.dispose());
  }

  /** A bright copy of the figure that swells outward from the chest and fades: one pulse of an aura. */
  private pulseShell(rig: Rig, color: number, grow: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const copy = rig.root.clone(true);
    copy.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = mat;
        if (o.userData.outline) o.visible = false;
        o.castShadow = false;
      }
    });
    const baseY = copy.position.y;
    // Runs on real time, so it keeps pulsing while the fight is slowed.
    this.addFx(copy, 0.4, true, (k) => {
      copy.scale.setScalar(1 + grow * k);
      copy.position.y = baseY - grow * k * CHEST; // swell about the chest, not the feet
      mat.opacity = 0.28 * (1 - k) ** 1.5;
    }, () => mat.dispose());
  }

  private allocRock(): number {
    for (let i = 0; i < ROCKS; i++) if (this.rk.kind[i] === 0) return i;
    return -1;
  }

  /**
   * Ring of earth slabs that punch up out of the ground, lean outward, hold, then
   * sink. Extra rows widen the ring and carry more slabs.
   */
  private crater(simX: number, simY: number, radius: number, rows: number, hold: number): void {
    const r = this.rk;
    for (let row = 0; row < rows; row++) {
      const R = radius + row * 75;
      const count = (7 + Math.floor(this.rng.next() * 4)) * (row + 1);
      for (let k = 0; k < count; k++) {
        const ang = (k / count) * Math.PI * 2 + this.rng.range(-0.15, 0.15);
        const x = simX - HALF + Math.cos(ang) * R;
        const z = HALF - simY + Math.sin(ang) * R;
        const i = this.allocRock();
        if (i < 0) return;
        const g = 1 + row * 0.15;
        r.kind[i] = 1;
        r.size.set([this.rng.range(55, 90) * g, this.rng.range(34, 52) * g, this.rng.range(34, 70) * g], i * 3);
        r.pos.set([x, r.size[i * 3 + 1] * 0.15, z], i * 3);
        r.rot.set([this.rng.range(0.3, 0.6), Math.PI / 2 - ang, this.rng.range(-0.2, 0.2)], i * 3);
        r.age[i] = 0;
        r.life[i] = 0.2 + hold + this.rng.range(0, 0.5) + 0.8;
        this.rockMesh.setColorAt(i, this.tmpColor.setHex(this.earth[Math.floor(this.rng.next() * this.earth.length)]));
      }
    }
    this.rockMesh.instanceColor!.needsUpdate = true;
  }

  /** Clods kicked up and outward: mostly cubes, one in five a flat slab. */
  private debris(simX: number, simY: number, count: number, speed: number): void {
    const r = this.rk;
    for (let n = 0; n < count; n++) {
      const i = this.allocRock();
      if (i < 0) break;
      const s = this.rng.range(12, 38);
      const slab = this.rng.next() < 0.2;
      const a = this.rng.range(0, Math.PI * 2);
      const v = speed * this.rng.range(0.3, 1);
      r.kind[i] = 2;
      r.size.set(slab ? [s * 2, s * 0.3, s * 2] : [s, s, s], i * 3);
      r.pos.set([simX - HALF, 20, HALF - simY], i * 3);
      r.vel.set([Math.cos(a) * v, speed * this.rng.range(0.7, 1.5), Math.sin(a) * v], i * 3);
      r.rot.set([this.rng.range(0, 6), this.rng.range(0, 6), this.rng.range(0, 6)], i * 3);
      r.age[i] = 0;
      r.life[i] = this.rng.range(1.3, 2);
      this.rockMesh.setColorAt(i, this.tmpColor.setHex(this.earth[Math.floor(this.rng.next() * this.earth.length)]));
    }
    this.rockMesh.instanceColor!.needsUpdate = true;
  }

  private updateRocks(dt: number): void {
    const r = this.rk;
    const d = this.dummy;
    for (let i = 0; i < ROCKS; i++) {
      if (r.kind[i] === 0) continue;
      const j = i * 3;
      r.age[i] += dt;
      const age = r.age[i];
      let scale = 1;
      if (age >= r.life[i]) {
        r.kind[i] = 0;
        scale = 0;
      } else if (r.kind[i] === 1) {
        const depth = r.size[j + 1] + 20;
        const sink = (age - (r.life[i] - 0.8)) / 0.8;
        const up = 0.5 - 0.5 * Math.cos(Math.min(1, age / 0.2) * Math.PI); // sine in-out rise
        const off = sink > 0 ? depth * sink : depth * (1 - up);
        if (sink > 0) scale = 1 - sink * 0.6;
        d.position.set(r.pos[j], r.pos[j + 1] - off, r.pos[j + 2]);
        d.rotation.set(r.rot[j], r.rot[j + 1], r.rot[j + 2], 'YXZ');
      } else {
        r.vel[j + 1] -= 1900 * dt;
        r.pos[j] += r.vel[j] * dt;
        r.pos[j + 1] += r.vel[j + 1] * dt;
        r.pos[j + 2] += r.vel[j + 2] * dt;
        const half = r.size[j + 1] / 2;
        if (r.pos[j + 1] < half) {
          r.pos[j + 1] = half;
          r.vel[j + 1] *= -0.35;
          r.vel[j] *= 0.6;
          r.vel[j + 2] *= 0.6;
        } else {
          r.rot[j] += dt * 7;
          r.rot[j + 2] += dt * 5;
        }
        const left = r.life[i] - age;
        if (left < 0.4) scale = left / 0.4;
        d.position.set(r.pos[j], r.pos[j + 1], r.pos[j + 2]);
        d.rotation.set(r.rot[j], r.rot[j + 1], r.rot[j + 2], 'XYZ');
      }
      d.scale.set(r.size[j] * scale, r.size[j + 1] * scale, r.size[j + 2] * scale);
      d.updateMatrix();
      this.rockMesh.setMatrixAt(i, d.matrix);
    }
    d.rotation.set(0, 0, 0, 'XYZ');
    d.scale.setScalar(1);
    this.rockMesh.instanceMatrix.needsUpdate = true;
  }

  // --- animation ------------------------------------------------------------

  /** Target joint angles for a fighter's current state, and how fast to blend to them. */
  private poseFor(d: Duel, i: Side, f: DuelFighter, rig: Rig, victory: boolean): { p: Pose; rate: number } {
    const c = this.clock;
    const o = d.fighters[1 - i];
    const p: Pose = { ...REST };
    let rate = 16;
    if (victory) {
      Object.assign(p, { lean: 0, armR: 3.0, wrist: 0, armL: 0.4, legL: 0, legR: 0 });
      p.bodyY = Math.abs(Math.sin(c * 7)) * 34;
      return { p, rate };
    }
    // Thrown through the air they turn over the way they were hit: the top of the body goes
    // the way the body is going. Sent straight back (or forward) that is end over end; sent
    // out to one side it is a cartwheel; anything between is both at once, a diagonal tumble.
    // Fixed at the start of each flight from which way they left relative to which way they faced.
    const air = f.state === 'launched' || (f.state === 'dead' && !f.landed);
    if (air && (!rig.tum || !rig.tum.on || f.t < rig.tum.t)) {
      const fast = clamp(Math.sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) / 1400, 0.75, 1.5);
      const flatSpeed = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
      const face = rig.face ?? f.facing;
      // Along the figure's own forward axis, and out to its side.
      let fwd = -1;
      let side = 0;
      if (flatSpeed > 120) {
        fwd = (f.vx * Math.cos(face) + f.vy * Math.sin(face)) / flatSpeed;
        side = (f.vx * Math.sin(face) - f.vy * Math.cos(face)) / flatSpeed;
      }
      rig.tum = { pitch: 11 * fast * fwd, roll: 11 * fast * side, yaw: 3 * fast * side * Math.abs(fwd), ph: this.rng.range(0, 6.28), t: f.t, on: true };
    }
    if (rig.tum) {
      rig.tum.on = air;
      if (air) rig.tum.t = f.t;
    }
    const tm = rig.tum ?? { pitch: -11, roll: 0, yaw: 0, ph: 0 };
    const tn = Math.sqrt(tm.pitch * tm.pitch + tm.roll * tm.roll) || 1;
    const ft = f.t;
    const flying = {
      lean: (tm.pitch / tn) * 0.6 + ft * tm.pitch, roll: wrap((tm.roll / tn) * 0.6 + ft * tm.roll),
      armR: 2.0 + Math.sin(ft * 9 + tm.ph) * 0.6, armRx: 0.4 + 0.4 * Math.sin(ft * 7 + tm.ph * 2), wrist: 0.2,
      armL: 2.0 + Math.sin(ft * 8 + tm.ph + 2) * 0.6, armLx: 0.4 + 0.4 * Math.sin(ft * 6.5 + tm.ph),
      legL: 0.5 + Math.sin(ft * 10 + tm.ph) * 0.5, kneeL: 0.5 + 0.4 * Math.sin(ft * 11 + tm.ph),
      legR: -0.3 + Math.sin(ft * 9 + tm.ph + 1.7) * 0.5, kneeR: 0.5 + 0.4 * Math.sin(ft * 10 + tm.ph + 1), bodyY: 0,
    };
    const flat = { lean: -Math.PI / 2, armR: 0.4, wrist: 0.3, armL: 0.4, legL: 0.1, legR: -0.1, bodyY: 14 - rig.hip };

    // A blow just turned back: the catch, sword across the body in both hands, then the shove
    // that throws its owner off. It gives way the moment the riposte starts.
    if (f.state === 'run' && rig.parryT < PARRY_POSE) {
      Object.assign(p, rig.parryT < PARRY_HOLD ? PARRY_CATCH : PARRY_SHOVE);
      return { p, rate: rig.parryT < PARRY_HOLD ? 60 : 34 };
    }

    switch (f.state) {
      case 'run': {
        // The run cycle is driven by ground covered, so stride length always matches speed.
        const k = clamp(f.speed / 400, 0, 1.5);
        const s = Math.sin(rig.stride);
        const charge = f.intent === 'charge';
        p.lean = 0.14 + 0.2 * k + (charge ? 0.14 : 0);
        p.legL = s * (0.35 + 0.5 * k);
        p.legR = -p.legL;
        // The trailing leg folds at the knee; the arms carry a little bend.
        p.kneeL = Math.max(0, -s) * 1.1 * k + 0.15;
        p.kneeR = Math.max(0, s) * 1.1 * k + 0.15;
        p.elbowL = 0.5 * k;
        p.elbowR = 0.25;
        p.armL = -s * 0.75 * k;
        p.bodyY = Math.abs(Math.cos(rig.stride)) * 7 * k - 4;
        p.roll = clamp(f.turn * 0.085, -0.42, 0.42); // bank into the turn
        // Keep the eyes and shoulders on the opponent while the legs go where they go.
        const look = clamp(wrap(Math.atan2(o.y - f.y, o.x - f.x) - f.heading), -1.15, 1.15);
        p.twist = look * 0.55;
        p.head = 0;
        if (charge) {
          p.armR = 1.2; // blade forward: this one is coming
          p.wrist = 0.45;
          p.twist = look * 0.4 - 0.35;
        } else {
          // Carried the way this sword is carried: trailed, shouldered, low or upright.
          const carry = carryOf(d.swords[i]);
          Object.assign(p, CARRY[carry]);
          // What rides on a shoulder bounces there with the stride; what is held up sways.
          if (carry === 'shoulder') p.wrist += Math.abs(Math.cos(rig.stride)) * 0.08 * k;
          else if (carry === 'upright') p.wrist += s * 0.06 * k;
        }
        break;
      }
      case 'slash':
      case 'ult': {
        rate = 42;
        const odd = f.combo % 2 === 1;
        const slash = f.state === 'slash';
        const now = f.combo >= 2 ? f.route[f.combo - 2] : undefined; // what this cut of the combo is
        const rising = slash && now === 'launcher'; // an upward cut
        const flatCut = slash && now === 'spike' && (f.resolved ? f.rt.wasFlat === 1 : f.rt.side === 2); // the spike that goes across: wound round to one side, level
        const chop = slash && !flatCut && (now === 'spike' || now === 'finisher'); // spike or finisher: overhead
        const inAir = f.z > 10;
        if (!f.travelling) {
          if (f.state === 'ult') {
            Object.assign(p, { lean: -0.1, armR: 3.0, wrist: 0, armL: 0.3, legL: 0.1, legR: -0.1 });
            p.bodyY = 26 + Math.sin(c * 30) * 2;
          } else if (flatCut) {
            Object.assign(p, BAT_POSES.stance, { bodyY: -6 });
          } else if (chop) {
            Object.assign(p, { lean: inAir ? -0.3 : 0.2, twist: 0, armR: 3.1, wrist: 0.15, armL: 2.6, legL: 0.7, legR: -0.7, bodyY: -10 });
          } else if (rising) {
            Object.assign(p, { lean: 0.6, twist: -0.4, armR: -0.6, wrist: 0.2, armL: 0.2, legL: 0.9, legR: -0.8, bodyY: -22 });
          } else {
            Object.assign(p, { lean: 0.5, twist: odd ? -1.3 : 1.3, armR: 1.5, wrist: 0.15, armL: 0.2, legL: 0.75, legR: -0.75, bodyY: -18 });
          }
          if (inAir) Object.assign(p, { legL: 0.9, legR: 0.5 }); // knees tucked while hanging
        } else if (slash && now === 'spike' && (f.resolved ? f.rt.wasFlat === 1 : f.rt.side === 2)) {
          // Coming through level: the batting swing, then its follow-through once it has landed.
          Object.assign(p, f.resolved ? BAT_POSES.follow : BAT_POSES.swing);
        } else if (chop) {
          Object.assign(p, { lean: 0.85, twist: 0, armR: 0.5, wrist: 0.15, armL: 0.6, legL: 0.8, legR: -0.6, bodyY: -8 });
        } else if (rising) {
          Object.assign(p, { lean: 0.1, twist: 0.3, armR: 3.0, wrist: 0, armL: -0.6, legL: 0.5, legR: -0.5, bodyY: 10 });
        } else {
          Object.assign(p, { lean: 0.7, twist: odd ? 1.3 : -1.3, armR: 1.5, wrist: 0.1, armL: -0.9, legL: 0.8, legR: -0.6, bodyY: -8 });
        }
        break;
      }
      case 'sig': {
        const el = d.kits[i].element;
        const wind = f.t < f.dur;
        const flourish = f.rt.fl ?? (f.sigUlt ? FLOURISH_ULT : FLOURISH);
        if (f.t < flourish) {
          // A quick gather, then a struck pose held while the close-up plays: sword to the sky
          // for the swords that call something down, levelled at the opponent for the ones that go in.
          // A gather that goes the opposite way first, then the pose, held while the close-up
          // plays. Every sword has its own pair.
          Object.assign(p, REST, f.t < flourish * POSE_AT ? ART_POSES[el].gather : ART_POSES[el].strike);
          rate = 36;
          break;
        }
        if (f.sigUlt) {
          // The ultimate is cast the same way by everyone: blade to the sky as it gathers, then brought down at them.
          if (!f.resolved) Object.assign(p, { lean: -0.15, twist: 0, armR: 3.05, wrist: 0.1, armL: 2.6, legL: 0.5, legR: -0.5, bodyY: -10 + Math.sin(c * 34) * 1.5 });
          else Object.assign(p, { lean: 0.5, twist: 0.5, armR: 1.35, wrist: 0.1, armL: -0.7, legL: 0.9, kneeL: 0.5, legR: -0.7, bodyY: -14 });
          rate = 40;
          break;
        }
        const raised = { lean: -0.12, twist: 0, armR: 3.0, wrist: 0.1, armL: 2.8, legL: 0.5, legR: -0.5, bodyY: -12 + Math.sin(c * 34) * 1.5 };
        // The wind-up after the pose. Each kind of art has its own, and all of them stand on
        // bent knees: a body dropped onto straight, splayed legs reads as sinking into the ground.
        const low = { legL: 0.95, kneeL: 1.25, legR: -0.25, kneeR: 0.95, bodyY: -17 };
        const WIND: Partial<Record<Element, Partial<Pose>>> = {
          // Sword drawn right back at the hip, side-on, free hand out ahead.
          fire: { lean: 0.3, twist: -1.3, armR: -0.5, elbowR: 0.4, wrist: 0.3, armL: 0.9, elbowL: 0.5, ...low },
          // Set like a sprinter, blade low behind.
          water: { lean: 0.5, twist: -0.4, armR: -0.9, wrist: -0.6, armL: 1.0, elbowL: 0.6, ...low },
          // Coiled to jump: both knees deep, arms tucked.
          thunder: { lean: 0.35, armR: 0.3, elbowR: 1.2, wrist: 0.4, armL: 0.3, elbowL: 1.2, legL: 0.7, kneeL: 1.4, legR: 0.7, kneeR: 1.4, bodyY: -22 },
          // A diver's set: both arms up and over, sword pointing where it is going.
          dive: { lean: 0.6, armR: 2.6, wrist: 0, armL: 2.6, ...low },
          // Wound up to one side, arms folded in, ready to unwind.
          spin: { lean: 0.2, twist: -1.5, armR: 1.0, elbowR: 1.3, wrist: 0, armL: 1.0, elbowL: 1.3, ...low },
        };
        const crouch = WIND[el] ?? WIND.fire!;
        const cut = { lean: 0.6, twist: 1.3, armR: 1.5, wrist: 0.1, armL: -0.8, legL: 0.8, legR: -0.6, bodyY: -10 };
        const slam = { lean: 0.9, twist: 0, armR: 0.5, wrist: 0.15, armL: 0.6, legL: 0.8, legR: -0.6, bodyY: -18 };
        if (el === 'fire') Object.assign(p, wind ? crouch : cut);
        else if (el === 'water') Object.assign(p, wind ? crouch : f.sigN % 2 ? cut : { ...cut, twist: -1.3 });
        else if (el === 'dive') Object.assign(p, f.resolved ? { ...raised, bodyY: 20 } : crouch);
        else if (el === 'thunder') Object.assign(p, wind ? crouch : f.resolved ? slam : { ...raised, legL: 0.9, legR: 0.5 });
        else if (el === 'log') Object.assign(p, wind ? { ...raised, lean: -0.3, armR: 3.2 } : slam); // the log comes down
        else if (el === 'spin') Object.assign(p, wind ? crouch : ART_POSES.spin.strike);
        else if (el === 'flurry' && !wind) {
          // The stabs: the sword arm pistons out and back, too fast to follow.
          const jab = Math.sin(c * 90) > 0;
          Object.assign(p, REST, ART_POSES.flurry.strike, jab ? { armR: 1.57, elbowR: 0, twist: 0.6 } : {});
          rate = 90;
        } else if (el === 'beam' && !wind) Object.assign(p, REST, ART_POSES.beam.strike, { lean: -0.3, bodyY: -14 + Math.sin(c * 60) * 2 }); // leaning back against it
        else if (NEWER.has(el)) Object.assign(p, REST, ART_POSES[el].strike); // these hold the pose they struck // arms out; the body itself is turned below
        else Object.assign(p, raised);
        rate = 45;
        // Aimed into the air: the sword arm comes up to where they are and the body leans back under it.
        if (AIMED.has(el) && (f.t < f.dur || !f.resolved || el === 'beam' || el === 'flurry')) {
          const o = d.fighters[1 - i];
          const gap = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2);
          const up = el === 'beam' ? f.rt.pitch ?? 0 : clamp(Math.atan2(o.z - f.z, Math.max(120, gap)), 0, 1.2);
          if (up > 0.12) {
            p.armR = Math.min(3.0, (p.armR ?? 0) + up * (p.armR !== undefined && p.armR > 0.8 ? 0.9 : 1.6));
            p.lean = (p.lean ?? 0) - up * 0.45;
          }
        }
        break;
      }
      case 'throw':
        // Reach with both hands; then the lift, arms locked overhead; then the heave.
        if (!f.resolved && f.dashGrab) {
          // The dash grab: coiled with the free hand drawn back, then flat out, hand first.
          if (f.t < f.dur * 0.3) Object.assign(p, { lean: 0.5, twist: 0.5, armR: -0.7, wrist: 0.4, armL: -0.6, elbowL: 1.2, legL: 0.95, kneeL: 1.3, legR: -0.4, kneeR: 1.0, bodyY: -20 });
          else Object.assign(p, { lean: 0.95, twist: -0.5, armR: -0.9, wrist: 0.3, armL: 1.6, elbowL: 0.05, legL: 1.0, kneeL: 0.3, legR: -1.0, kneeR: 0.6, bodyY: -12, head: 0.4 });
          rate = 40;
        } else if (!f.resolved) Object.assign(p, { lean: 0.45, armR: 1.3, elbowR: 0.3, wrist: -0.6, armL: 1.5, elbowL: 0.2, legL: 0.7, kneeL: 0.5, legR: -0.6, bodyY: -10 });
        else if (f.locked && f.z > 0 && f.t < AIR_CLASH) {
          // The catch: sword thrown up across the body to meet the cut, braced with the free hand.
          Object.assign(p, { lean: -0.2, twist: 0.5, armR: 1.9, elbowR: 0.5, wrist: -1.0, wristX: 0.9, armL: 1.5, elbowL: 0.9, legL: 0.9, kneeL: 1.2, legR: 0.3, kneeR: 0.9, bodyY: 0, head: 0.1 });
        } else if (f.locked && f.z > 0 && f.rt.side === 2) {
          // The answer, when it is going across: wound round to one side with the blade level.
          Object.assign(p, BAT_POSES.stance, { legL: 0.9, kneeL: 1.2, legR: 0.4, kneeR: 1.0, bodyY: 0 });
        } else if (f.locked && f.z > 0) {
          // The answer: sword hauled up overhead in both hands, body arched back under it.
          Object.assign(p, { lean: -0.4, twist: 0, armR: 3.15, wrist: 0.2, armL: 2.7, legL: 0.9, kneeL: 1.2, legR: 0.4, kneeR: 1.0, bodyY: 0, head: 0.2 });
        } else if (f.locked) Object.assign(p, { lean: -0.18, armR: 3.0, wrist: 1.2, armL: 3.0, legL: 0.2, legR: 0.2, legLx: 0.4, legRx: 0.4, kneeL: 0.45, kneeR: 0.45, bodyY: -12, head: 0.2 });
        else if (f.z > 0 && f.rt.wasFlat === 1) {
          // And across: the whole body turned through after the blade.
          Object.assign(p, BAT_POSES.follow, { legL: 0.8, kneeL: 0.9, legR: -0.5, kneeR: 0.4, bodyY: 0 });
        } else if (f.z > 0) {
          // And down: the whole body folds over the blade as it comes through.
          Object.assign(p, { lean: 1.0, twist: 0, armR: 0.45, wrist: 0.15, armL: 0.6, legL: 0.8, kneeL: 0.9, legR: -0.5, kneeR: 0.4, bodyY: 0, head: -0.2 });
        } else Object.assign(p, { lean: 0.95, armR: 0.7, wrist: 0.2, armL: 0.7, legL: 0.9, kneeL: 0.6, legR: -0.6, bodyY: -18 });
        rate = 45;
        break;
      case 'held':
        // Lifted flat overhead, limbs loose.
        if (o.z > 0 && f.t < AIR_CLASH) {
          // Blade stopped dead against the other's: still driving forward, weight behind the cut.
          Object.assign(p, { lean: 0.45, twist: -0.6, armR: 1.75, elbowR: 0.2, wrist: 0.15, armL: 1.3, elbowL: 0.6, legL: 0.4, kneeL: 0.5, legR: -0.7, kneeR: 0.9, bodyY: 0, head: 0 });
        } else if (o.z > 0) {
          // Thrown off the blade: reeling back, arms flung wide, as the other's sword comes up.
          Object.assign(p, { lean: -0.6, twist: 0.4, armR: 2.2, armRx: 0.8, wrist: 0.6, armL: 2.0, armLx: 0.9, legL: 0.6, kneeL: 0.5, legR: -0.3, kneeR: 0.7, bodyY: 0, head: 0.35 });
        } else Object.assign(p, flat, { bodyY: 20, armL: 1.6, armR: 1.4, legL: 0.5, legR: -0.4 });
        rate = 60;
        break;
      case 'light':
        // A short snap across the body: barely a wind-up at all.
        if (!f.resolved) Object.assign(p, { lean: 0.35, twist: -0.8, armR: 1.5, wrist: 0.1, armL: 0.3, legL: 0.6, legR: -0.5, bodyY: -8 });
        else Object.assign(p, { lean: 0.5, twist: 0.9, armR: 1.5, wrist: 0.1, armL: -0.6, legL: 0.7, legR: -0.5, bodyY: -8 });
        rate = 60;
        break;
      case 'heavy':
        if (f.rt.riser) {
          // The rising cut: sunk low with the blade trailing down behind and the eyes up, then
          // the whole body thrown up after the blade, onto the toes, arm straight overhead.
          if (!f.resolved) Object.assign(p, { lean: 0.32, twist: -0.95, armR: -0.8, elbowR: 0.3, wrist: 0.5, armL: 0.9, elbowL: 0.6, legL: 0.95, kneeL: 1.25, legR: -0.4, kneeR: 1.0, bodyY: -21 + Math.sin(c * 30) * 1.2, head: 0.65 });
          else Object.assign(p, { lean: -0.38, twist: 0.9, armR: 2.95, wrist: 0.15, armL: -0.75, elbowL: 0.2, legL: 0.25, legR: -0.6, kneeR: 0.25, bodyY: 18, head: 0.7 });
          rate = 50;
          break;
        }
        // Wound right round to one side with the blade level behind, sinking lower the longer
        // it is charged; then the whole body comes round with it to the other side.
        if (!f.resolved) {
          const deep = (f.smash - 1) * 0.5;
          Object.assign(p, { lean: 0.2 + 0.12 * deep, twist: -1.25 * f.sweep, armR: 1.5, armRx: 0.2, wrist: 0.05, wristX: -1.3 * f.sweep, armL: 1.3, armLx: -0.4, elbowL: 0.9, legL: 0.85, kneeL: 0.6 + 0.5 * deep, legR: -0.6, kneeR: 0.5 + 0.5 * deep });
          p.bodyY = -10 - 9 * deep + Math.sin(c * (26 + 8 * f.smash)) * (1.2 + 0.8 * deep);
        } else Object.assign(p, { lean: 0.35, twist: 1.5 * f.sweep, armR: 1.6, wrist: 0.1, wristX: 1.25 * f.sweep, armL: 1.4, armLx: -0.5, elbowL: 0.8, legL: 0.9, kneeL: 0.5, legR: -0.85, kneeR: 0.6, bodyY: -12 });
        rate = 42;
        break;
      case 'follow': {
        // The midair followup. Watching them go, blade loose at the side. Then down into a
        // crouch, turned side-on, the blade held back behind in both hands near the hilt,
        // sinking the whole time. Then up: arched, blade coming over the top.
        if (!f.locked) {
          Object.assign(p, { lean: -0.12, armR: 0.25, wrist: 0.7, armL: 0.15, legL: 0.25, legR: -0.25, bodyY: -3, head: 0.75 });
          rate = 14;
        } else if (!f.travelling) {
          const deep = clamp((f.t - (f.rt.fw ?? FOLLOW_WATCH)) / (f.rt.fc ?? FOLLOW_CROUCH), 0, 1);
          const e2 = 1 - (1 - deep) ** 2;
          // Down on three points, like a sprinter or a shinobi: knees folded right under, the chest
          // almost level with the ground, the free hand planted in front, and the blade held out
          // behind in the other, pointing back and a little up past the shoulder.
          Object.assign(p, {
            lean: 0.3 + 0.7 * e2, twist: -0.4, armR: -1.2, elbowR: 0.4, wrist: -0.2, wristX: 0,
            armL: 0.3 + 0.5 * e2, armLx: 0, elbowL: 0.15, legL: 0.9 + 1.0 * e2, kneeL: 1.0 + 1.3 * e2, legR: 0.2 + 0.6 * e2, kneeR: 0.6 + 1.4 * e2,
            bodyY: -10 - 34 * e2 + Math.sin(c * 40) * (0.3 + 0.8 * deep), head: 0.15, headY: 0,
          });
          rate = 30;
        } else {
          const q = clamp((f.t - f.dur) / FOLLOW_LEAP, 0, 1);
          const sw = clamp((q - 0.4) / 0.6, 0, 1) ** 2; // held back on the way up, then all of it at once
          Object.assign(p, { lean: -0.35 + 0.9 * sw, twist: -0.9 + 1.7 * sw, armR: -0.9 + 3.6 * sw, wrist: -0.6 + 0.8 * sw, armL: -0.4 + 2.6 * sw, legL: 0.5, kneeL: 1.1, legR: -0.4, kneeR: 0.7, bodyY: 0, head: 0.6 });
          rate = 1000;
        }
        break;
      }
      case 'bat': {
        // Juggling from the ground. Each hit is a crouch under them, eyes up, then a rising cut;
        // the last is a batter's stance, blade cocked behind the shoulder, then the whole body through it.
        const homer = f.route[f.combo - 2] === 'homer';
        const swung = f.travelling || f.resolved;
        if (homer) {
          // The last swing is played by the clock, not sprung: it starts slow, is at full
          // speed as it meets them, and only then goes on into the follow-through.
          const keys = f.batDash ? DASH_KEYS : [BAT_POSES.stance, BAT_POSES.sweep, BAT_POSES.swing, BAT_POSES.follow];
          const at = f.batDash ? DASH_AT : [0, 0.36, SWING_CONTACT, 1];
          if (!swung) {
            Object.assign(p, keys[0]);
            p.bodyY += Math.sin(c * 16) * 1.6; // the little bounce of someone waiting on a pitch
            if (!f.batDash) p.wristX += Math.sin(c * 11) * 0.1; // and the blade circling over the shoulder
            rate = 24;
          } else {
            // Up to the blow the arc is eased in; after it, eased out from the same speed, so
            // the blade goes through them without a hitch and only then slows.
            let arc: number;
            if (!f.resolved) arc = f.batDash ? dashArc(f.t / DASH_LEAD) : SWING_CONTACT * clamp(f.t / BAT_LEAD, 0, 1) ** SWING_IN;
            else {
              const speed = f.batDash ? ((SWING_CONTACT - DASH_AT[1]) * DASH_CUT_IN) / ((1 - DASH_BURST) * DASH_LEAD) : (SWING_CONTACT * SWING_IN) / BAT_LEAD;
              const out = speed * SWING_OUT / (1 - SWING_CONTACT); // the curve that leaves at the speed the blow arrived at
              arc = SWING_CONTACT + (1 - SWING_CONTACT) * (1 - (1 - clamp(f.t / SWING_OUT, 0, 1)) ** out);
            }
            alongPoses(p, keys, at, arc);
            rate = 1000;
          }
        } else {
          Object.assign(p, swung ? BAT_POSES.cut : BAT_POSES.wait);
          rate = swung ? 55 : 30;
        }
        break;
      }
      case 'charge':
        // Blade drawn back at the hip while the shot gathers, then a full cut across.
        if (f.rt.skeet) {
          // Shooting at someone in the air: squared up to them, blade levelled up the line of the aim
          // in both hands, tracking; then thrown back by the shot.
          if (!f.resolved) Object.assign(p, { lean: -0.12, twist: -0.25, armR: 2.0, elbowR: 0.1, wrist: 0.05, armL: 1.7, elbowL: 0.5, legL: 0.6, kneeL: 0.5, legR: -0.55, kneeR: 0.45, bodyY: -9 + Math.sin(c * 34) * 1.2 });
          else Object.assign(p, { lean: -0.3, twist: 0.1, armR: 2.5, elbowR: 0.3, wrist: 0.3, armL: 1.2, elbowL: 0.7, legL: 0.4, kneeL: 0.3, legR: -0.7, kneeR: 0.6, bodyY: -6 });
          rate = 30;
          break;
        }
        if (!f.resolved) {
          Object.assign(p, { lean: 0.35, twist: -1.35, armR: -0.5, elbowR: 0.4, wrist: 0.3, armL: 0.6, legL: 0.95, kneeL: 1.25, legR: -0.25, kneeR: 0.95 });
          p.bodyY = -17 + Math.sin(c * 34) * 1.5;
        } else Object.assign(p, { lean: 0.6, twist: 1.3, armR: 1.5, wrist: 0.1, armL: -0.8, legL: 0.8, legR: -0.6, bodyY: -10 });
        rate = 45;
        break;
      case 'aoe':
        // Blade raised in both hands while the ring fills, then driven into the ground.
        if (f.t < f.dur) {
          Object.assign(p, { lean: -0.12, twist: 0, armR: 3.0, wrist: 0.1, armL: 2.8, legL: 0.5, legR: -0.5 });
          p.bodyY = -12 + Math.sin(c * 34) * 1.5;
        } else Object.assign(p, { lean: 0.55, twist: 0, armR: 0.45, wrist: 0.1, armL: 0.6, legL: 0.8, legR: -0.7, bodyY: -26 });
        rate = 40;
        break;
      case 'air':
        // Hanging in the air on their back, limbs loose, turning slowly.
        Object.assign(p, {
          lean: -1.15 + Math.sin(f.t * 7) * 0.12, roll: Math.sin(f.t * 5) * 0.25, armR: 2.3, wrist: 0.4, armL: 2.4,
          legL: 0.6, legR: 0.2, head: 0.3, bodyY: 0,
        });
        rate = 30;
        break;
      case 'spiked':
        Object.assign(p, { lean: -2.5, armR: 2.8, wrist: 0.2, armL: 2.8, legL: 0.3, legR: -0.2, bodyY: 0 });
        rate = 60;
        break;
      case 'fall':
        if (f.rt.adT > 0 && rig.dodge) {
          // The air dodge. From the pose they were caught in, the limbs snap in tight; the body
          // goes over once and rolls once, fast at first and settling; and at the end they throw
          // themselves open, sword out, before the drop.
          const q = clamp(1 - f.rt.adT / AIR_DODGE_TIME, 0, 1);
          const { from, leanTo, rollTo } = rig.dodge;
          const tuck = smooth(clamp(q / 0.18, 0, 1));
          const open = smooth(clamp((q - 0.62) / 0.38, 0, 1));
          for (const k of POSE_KEYS) {
            const tight = DODGE_TUCK[k] ?? REST[k];
            const held = from[k] + (tight - from[k]) * tuck;
            p[k] = held + ((DODGE_OPEN[k] ?? held) - held) * open;
          }
          const e = 1 - (1 - q) ** 2.4;
          p.lean = from.lean + (leanTo - from.lean) * e;
          p.roll = from.roll + (rollTo - from.roll) * e;
          p.bodyY = 0;
          rate = 1000;
          break;
        }
        if (f.rt.carryX || f.rt.carryY) {
          // After the midair followup: the cut carried all the way through, body turned over it
          // and legs trailing, opening out again as the ground comes up.
          const open = clamp(f.t / 0.7, 0, 1);
          Object.assign(p, { lean: 0.75 - 0.6 * open, twist: 1.2 - 1.0 * open, armR: 2.9 - 1.3 * open, wrist: 0.4, armL: 1.6 - 0.6 * open, legL: -0.5 + 1.0 * open, kneeL: 0.9 - 0.5 * open, legR: -0.9 + 1.0 * open, kneeR: 1.2 - 0.8 * open, bodyY: 0 });
          rate = 18;
          break;
        }
        Object.assign(p, { lean: 0.15, armR: 2.2, wrist: 0.6, armL: 2.0, legL: 0.7, legR: 0.3, bodyY: 0 });
        rate = 24;
        break;
      case 'dodge':
        // A dive roll: one full forward turn over the length of the dodge, hips lifting through the middle.
        Object.assign(p, {
          lean: smooth(f.t / f.dur) * Math.PI * 2, twist: 0, armR: 1.9, wrist: 1.0, armL: 1.9, legL: 1.4, legR: 1.2,
          bodyY: -20 + Math.sin((f.t / f.dur) * Math.PI) * 85,
        });
        rate = 1000;
        break;
      case 'reel':
        // Skidding backwards on braced legs.
        Object.assign(p, {
          lean: -0.42 + Math.min(0.3, f.t * 0.5), twist: Math.sin(c * 20) * 0.08, armR: -0.5, wrist: 0.5, armL: -0.7,
          legL: 0.55, legR: -0.35, head: 0.3, bodyY: -10,
        });
        rate = 34;
        break;
      case 'launched':
        Object.assign(p, flying);
        rate = 1000;
        break;
      case 'dead':
        if (!f.landed) {
          Object.assign(p, flying);
          rate = 1000;
        } else Object.assign(p, flat);
        break;
      case 'down':
        Object.assign(p, flat);
        break;
      case 'getup': {
        const k = smooth(f.t / f.dur);
        p.lean = mix(-Math.PI / 2, 0.1, k);
        p.bodyY = mix(14 - rig.hip, -3, k);
        rate = 60;
        break;
      }
    }
    return { p, rate };
  }

  // --- frame ----------------------------------------------------------------

  drawDuel(d: Duel, dt: number, real: number): void {
    this.clock += dt;
    this.puffs.now = this.clock;
    // The sky follows the lens, and the haze takes the colour of the sky the lens is pointed at.
    this.sky.update(this.camera, this.clock);
    if (this.scene.fog) {
      this.camera.getWorldDirection(this.lookDir);
      this.sky.horizon(this.lookDir.x, this.lookDir.z, this.hazeNow);
      if (this.hazeKeep > 0) this.hazeNow.lerp(this.hazeOwn, this.hazeKeep);
      this.scene.fog.color.copy(this.hazeNow);
    }
    this.wall += real;
    const over = d.winner !== null;
    const wasBatSlow = this.batSlow;
    const swingBy = over ? undefined : d.fighters.find((f) => f.state === 'bat' && f.travelling && !f.resolved && f.route[f.combo - 2] === 'homer');
    this.batSlow = !!swingBy;
    // A batter's swing is slow all the way round. A dash is not: the run is at speed, and only the cut arriving is slowed.
    this.batScale = swingBy?.batDash ? (swingBy.t / DASH_LEAD < DASH_BURST ? 0.9 : 0.2) : 0.28;
    // Down on the mark, waiting: the lane they will go down flickers on the grass, and dust lifts off the back foot.
    const marker = over ? undefined : d.fighters.find((f) => f.state === 'bat' && f.batDash && !f.travelling && !f.resolved && f.speed === 0 && f.route[f.combo - 2] === 'homer');
    if (marker) {
      this.laneT -= real;
      if (this.laneT <= 0) {
        this.laneT = 0.11;
        const i = d.fighters.indexOf(marker);
        const o = d.fighters[1 - i];
        const a = Math.atan2(o.y - marker.y, o.x - marker.x);
        const from = this.rng.range(40, 200);
        const to = from + this.rng.range(120, 260);
        const off = this.rng.range(-26, 26);
        const px = -Math.sin(a) * off;
        const py = Math.cos(a) * off;
        this.streak(marker.x + Math.cos(a) * from + px, marker.y + Math.sin(a) * from + py, 30 - CHEST, marker.x + Math.cos(a) * to + px, marker.y + Math.sin(a) * to + py, 30 - CHEST, this.rng.next() < 0.5 ? d.kits[i].color : CREAM, 4);
        this.dust(marker.x - Math.cos(a) * 34, marker.y - Math.sin(a) * 34, 1);
      }
    } else this.laneT = 0;
    this.midSlow = !over && d.fighters.some((f) => (f.state === 'follow' && f.locked && !f.travelling) || (f.state === 'charge' && f.rt.skeet && !f.resolved));
    // The last of the way up is slowed and shot close, so the cut is seen arriving and not just its flash.
    const swinger = over ? -1 : d.fighters.findIndex((f) => f.state === 'follow' && f.travelling && !f.resolved && (f.t - f.dur) / FOLLOW_LEAP >= 0.4);
    if (swinger >= 0) {
      const v = d.fighters[1 - swinger];
      this.midAt.set(v.x - HALF, v.z + CHEST - 20, HALF - v.y);
      this.midLine = Math.atan2(CENTER - v.x, -(CENTER - v.y));
    }
    this.midSwing = !over && (swinger >= 0 || this.midHit > 0);
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= real;
      b.mat.uniforms.alpha.value = b.life / b.len > 0.5 ? 1 : 0.55; // on, dimmer for a frame, gone: no fade
      if (b.life <= 0) b.mesh.visible = false;
    }
    // Gathering: electricity runs between the fighter and the ground, more of it as the crouch deepens.
    for (const i of [0, 1] as const) {
      const f = d.fighters[i];
      if (over || f.state !== 'follow' || !f.locked || f.travelling) continue;
      const deep = clamp((f.t - (f.rt.fw ?? FOLLOW_WATCH)) / (f.rt.fc ?? FOLLOW_CROUCH), 0, 1);
      this.sparkT -= real;
      if (this.sparkT > 0) continue;
      this.sparkT = 0.085 - 0.03 * deep;
      // The fighter is down on three points, low: the charge runs out along the ground from under
      // them, not down from where a standing body would be. One or two arcs at a time, crawling
      // further out as it builds, each held for a few frames so it reads as a line and not a flicker.
      const count = deep > 0.6 ? 2 : 1;
      for (let n = 0; n < count; n++) {
        const a = this.rng.range(0, Math.PI * 2);
        const from = this.rng.range(20, 46);
        const far = this.rng.range(110, 170 + 190 * deep);
        this.bolt(f.x + Math.cos(a) * from, f.y + Math.sin(a) * from, this.rng.range(10, 26), f.x + Math.cos(a + this.rng.range(-0.25, 0.25)) * far, f.y + Math.sin(a + this.rng.range(-0.25, 0.25)) * far, n === 0 ? d.kits[i].color : CREAM, this.rng.range(0.09, 0.15), 0.42 + 0.2 * deep);
      }
      // And now and then one short one up off the blade, held out behind.
      if (this.rng.next() < 0.3) {
        const back = f.heading + Math.PI + this.rng.range(-0.5, 0.5);
        this.bolt(f.x + Math.cos(back) * 70, f.y + Math.sin(back) * 70, this.rng.range(90, 130), f.x + Math.cos(back) * this.rng.range(90, 140), f.y + Math.sin(back) * this.rng.range(90, 140), CREAM, 0.07, 0.3);
      }
      if (this.rng.next() < 0.18) this.ring(f.x, f.y, d.kits[i].color, 150 + 160 * deep);
    }

    if (this.batSlow && !wasBatSlow) {
      const by = d.fighters.findIndex((f) => f.state === 'bat' && f.travelling) as Side;
      // The batter's mark opens round them as the swing starts. A dash has the lens right behind it: nothing is put in the way.
      if (by >= 0 && !d.fighters[by].batDash) this.emblem(by, d.kits[by].element, d.swords[by].color, d.kits[by].color);
      if (by >= 0 && d.fighters[by].batDash) {
        // Off the mark: the ground kicks back.
        const f = d.fighters[by];
        this.dust(f.x, f.y, 5);
        this.speedLines = Math.max(this.speedLines, 0.5);
        this.shake = Math.max(this.shake, 12);
      }
    }

    for (const i of [0, 1] as const) {
      const f = d.fighters[i];
      const rig = this.rigs[i];
      const x = f.x - HALF;
      const z = HALF - f.y;
      if (dt > 0) {
        const step = Math.sqrt((x - rig.px) ** 2 + (z - rig.pz) ** 2);
        rig.speed += (step / dt - rig.speed) * 0.5;
        if (f.state === 'run') rig.stride += step / 46;
      }
      rig.px = x;
      rig.pz = z;

      // Height off the ground while flying; below it while a diver is under.
      const st = this.fxState[i];
      const kit = d.kits[i];
      const under = kit.element === 'dive' && f.state === 'sig' && !f.sigUlt && !f.resolved && f.t > f.dur * 0.4;
      st.sink += ((under ? 330 : 0) - st.sink) * Math.min(1, dt * (under ? 14 : 30));
      const h = f.z - st.sink;

      const victory = over && d.winner === i && this.sinceKill > 1.6 && f.z <= 0;
      const want = victory ? this.camYaw - Math.PI / 2 : f.facing;
      if (rig.face === null) rig.face = want;
      else rig.face += wrap(want - rig.face) * Math.min(1, dt * (f.state === 'run' ? 16 : 26));

      rig.parryT += dt;
      if (rig.dodge && !(f.state === 'fall' && f.rt.adT > 0)) {
        // The air dodge is over: a whole turn is no turn, so the figure does not unwind it.
        rig.pose.lean = wrap(rig.pose.lean);
        rig.pose.roll = wrap(rig.pose.roll);
        rig.dodge = undefined;
      }
      const { p: target, rate } = this.poseFor(d, i, f, rig, victory);
      const cur = rig.pose;
      if (Math.abs(target.lean + Math.PI / 2) < 0.01 && cur.lean < -3) cur.lean = -Math.PI / 2; // stop tumbling flat
      if (cur.lean > Math.PI && target.lean < 1) cur.lean -= Math.PI * 2; // a finished roll is already upright
      const a = Math.min(1, dt * rate);
      const flourishing = f.state === 'sig' && f.t < (f.rt.fl ?? (f.sigUlt ? FLOURISH_ULT : FLOURISH));
      // Every attack is two poses, a wind-up and a strike, and the change between them is a
      // snap that overshoots and settles, not a glide.
      const attacking = f.state === 'slash' || f.state === 'light' || f.state === 'heavy' || f.state === 'charge' || f.state === 'aoe' || f.state === 'sig'
        || (f.state === 'bat' && f.route[f.combo - 2] !== 'homer'); // the last swing of a juggle is timed, not sprung
      const struck = attacking && (f.travelling || f.resolved || (f.state === 'aoe' && f.t >= f.dur));
      const phase = attacking ? `${f.state}|${f.combo}|${struck}` : '';
      if (phase !== st.phase) {
        if (struck && !flourishing) st.pop = Math.max(st.pop, f.state === 'light' ? 0.3 : 0.55);
        st.phase = phase;
      }
      const damp = flourishing ? POSE_DAMP : ATTACK_DAMP;
      if (attacking && dt > 0) {
        // The struck pose is sprung, not eased: it snaps past where it is going and settles
        // back, the way a hand-keyed pose overshoots and then holds.
        const steps = Math.max(1, Math.ceil(dt / 0.004));
        const h = dt / steps;
        for (const k of POSE_KEYS) {
          let v = st.vel[k] ?? 0;
          for (let n = 0; n < steps; n++) {
            v += ((target[k] - cur[k]) * POSE_SPRING - v * damp) * h;
            cur[k] += v * h;
          }
          st.vel[k] = v;
        }
        // A held pose is never quite still: it breathes.
        if (flourishing) cur.bodyY += Math.sin(this.wall * 9) * 0.5;
      } else {
        if (!attacking) st.vel = {};
        for (const k of POSE_KEYS) cur[k] += (target[k] - cur[k]) * a;
      }
      // The snap into the pose stretches the whole figure for an instant, then it settles.
      st.pop *= Math.exp(-11 * dt);
      // The Giant's Belt and the Shrinking Cap show: the fighter really is that size.
      st.size += ((d.has(i, 'giant') ? 1.35 : d.has(i, 'tiny') ? 0.68 : 1) - st.size) * Math.min(1, dt * 6);
      rig.root.scale.set((1 - 0.06 * st.pop) * st.size, (1 + 0.16 * st.pop) * st.size, (1 - 0.06 * st.pop) * st.size);

      rig.root.position.set(x, h, z);
      // Struck: shaking on the spot for as long as the hit holds the fight, hard at first and
      // settling. Side to side as the lens sees it on the ground, up and down in the air.
      if (rig.shakeT < rig.shakeLen) {
        rig.shakeT += real;
        const left = Math.max(0, 1 - rig.shakeT / rig.shakeLen);
        const off = Math.sin(this.wall * 2 * Math.PI * 26 + i) * rig.shakeAmp * left * left;
        if (f.z > 40) rig.root.position.y += off;
        else {
          rig.root.position.x += Math.cos(this.camYaw) * off;
          rig.root.position.z -= Math.sin(this.camYaw) * off;
        }
      }
      rig.root.rotation.y = rig.face;
      // Part of the tumble is about the upright axis: the flat spin.
      if (rig.tum?.on && rig.tum.yaw) rig.root.rotation.y += f.t * rig.tum.yaw;
      // A spinning art turns the whole figure, fast.
      if (f.state === 'sig' && kit.element === 'spin' && f.t >= f.dur && !f.resolved) rig.root.rotation.y += this.clock * 24;
      applyPose(rig.parts, cur);
      rig.blade.scale.x = d.bladeLength(i);
      // A grown sword swells as well as lengthens.
      st.big += ((f.big > 0 ? 2.1 : 1) - st.big) * Math.min(1, dt * 8);
      rig.blade.scale.y = rig.blade.scale.z = st.big;
      rig.mark.visible = rig.mark.visible && !under;
      if (dt > 0) this.fighterFx(d, i, f, rig, under, dt);
      rig.bladeMat.color.setHex(f.dazed > 0 ? 0x86a0d8 : STEEL);
      rig.halo.position.set(x, 2, z);

      // Ground marker, height tether and name tag.
      const gone = f.state === 'dead' && f.landed;
      const charging0 = f.state === 'run' && f.intent === 'charge' && !over;
      rig.mark.position.set(x, 4, z);
      rig.mark.scale.setScalar(charging0 ? 1.22 + Math.sin(this.wall * 22) * 0.08 : 1); // pulses when about to strike
      rig.mark.visible = !gone;
      rig.tether.visible = h > 30;
      rig.tether.position.set(x, h / 2, z);
      rig.tether.scale.y = Math.max(1, h);
      rig.tag.position.set(x, h + 240, z);
      rig.tag.visible = !gone;

      if (dt > 0) {
        // Lay down the path: a new sample every 30 ms, the head always under the fighter.
        const pts = rig.pathPts;
        rig.pathT -= dt;
        if (!rig.pathInit) {
          for (let k = 0; k < PATH_N; k++) pts.set([x, z], k * 2);
          rig.pathInit = true;
        } else if (rig.pathT <= 0) {
          rig.pathT = 0.03;
          pts.copyWithin(2, 0, (PATH_N - 1) * 2);
        }
        pts[0] = x;
        pts[1] = z;
        const pos = rig.path.geometry.attributes.position as THREE.BufferAttribute;
        let px = 0;
        let pz = 0;
        for (let k = 0; k < PATH_N; k++) {
          const n = Math.min(k + 1, PATH_N - 1);
          const dx = pts[k * 2] - pts[n * 2];
          const dz = pts[k * 2 + 1] - pts[n * 2 + 1];
          const len = Math.sqrt(dx * dx + dz * dz);
          if (len > 0.01) {
            px = (-dz / len) * 9;
            pz = (dx / len) * 9;
          }
          pos.setXYZ(k * 2, pts[k * 2] + px, 5, pts[k * 2 + 1] + pz);
          pos.setXYZ(k * 2 + 1, pts[k * 2] - px, 5, pts[k * 2 + 1] - pz);
        }
        pos.needsUpdate = true;
      }

      rig.flash = Math.max(0, rig.flash - dt);
      const k = rig.flash / 0.16;
      // The fighter charging an ultimate glows against the dimmed clearing.
      // An art gathers its motes only after the pose: the close-up is kept clear for the figure.
      const posed = f.rt.fl ?? (f.sigUlt ? FLOURISH_ULT : FLOURISH);
      const winding =
        f.state === 'sig'
          ? f.t >= posed && f.t < f.dur ? (f.t - posed) / (f.dur - posed) : -1
          : (f.state === 'aoe' || f.state === 'charge' || f.state === 'heavy') && f.t < f.dur ? f.t / f.dur : -1;
      // A hit flashes white; a charge makes the fighter glow in its own colours, so it brightens
      // without washing out to grey.
      const selfGlow = Math.max(f.state === 'ult' ? 0.45 : 0, winding >= 0 ? 0.12 + 0.4 * winding : 0);
      // The figure is unlit, so it flashes by over-driving its painted colours toward white.
      // A hit lifts them toward a warm light, short of bleaching them.
      for (const m of rig.glow) m.color.setRGB(1 + selfGlow * 0.9 + k * 0.95, 1 + selfGlow * 0.9 + k * 0.8, 1 + selfGlow * 0.9 + k * 0.55);
      // Posing before an art: the element's colour pulses over the whole figure, and bright
      // outlines of it swell outward and fade, one after another.
      const flourish = f.rt.fl ?? (f.sigUlt ? FLOURISH_ULT : FLOURISH);
      const posing = f.state === 'sig' && f.t >= flourish * POSE_AT && f.t < flourish;
      if (posing) {
        const beat = 0.5 + 0.5 * Math.sin(this.wall * 20);
        // Kept light: the figure must stay readable through it.
        this.tmpColor.setHex(kit.color).multiplyScalar(1.2 + 0.5 * beat);
        for (const m of rig.glow) m.color.lerp(this.tmpColor, 0.1 + 0.2 * beat);
        if (!st.posing) {
          st.pop = 1;
          // One frame of pure black and white as the pose lands, for the ultimate only.
          if (f.sigUlt) this.impact = Math.max(this.impact, 0.05);
          this.star(f.x, f.y, CHEST, f.sigUlt ? 360 : 240, kit.color);
          this.ring(f.x, f.y, kit.color, f.sigUlt ? 420 : 280);
          st.pulseAt = this.wall;
        }
        if (this.wall >= st.pulseAt) {
          st.pulseAt = this.wall + (f.sigUlt ? 0.22 : 0.3);
          this.pulseShell(rig, kit.color, f.sigUlt ? 0.36 : 0.26);
        }
      }
      st.posing = posing;
      // Glass Heart: the figure goes pale and bright, like something that would shatter.
      if (d.has(i, 'glass')) for (const m of rig.glow) m.color.multiply(TINT_GLASS);
      // Red Mask, once it wakes: the whole figure runs red.
      if (d.has(i, 'redmask') && f.hp < 40 && f.state !== 'dead') for (const m of rig.glow) m.color.multiply(TINT_RAGE);
      // On fire or chilled, the whole figure takes the colour.
      if (f.burn > 0) for (const m of rig.glow) m.color.multiply(TINT_BURN);
      else if (f.chill > 0) for (const m of rig.glow) m.color.multiply(TINT_CHILL);
      this.chargeUp(f, rig, winding, dt);
      const shut = f.state === 'down' || f.state === 'dead' || f.state === 'air' || f.state === 'spiked' || k > 0;
      const blink = (this.clock * 0.6 + i * 1.7) % 2.6 < 0.07;
      for (const eye of rig.eyes) eye.scale.y = shut ? 0.22 : blink ? 0.15 : 1;
      this.express(f, rig, k > 0, over);
      if (dt > 0) this.updateTails(rig, dt);

      const lunging = ((f.state === 'slash' || f.state === 'ult') && f.travelling) || (f.state === 'follow' && f.travelling) || (f.state === 'throw' && f.dashGrab && !f.resolved && f.t > f.dur * 0.3);
      const charging = f.state === 'run' && f.intent === 'charge' && !over;

      if (dt > 0) {
        // Afterimages: thick on a pass or dodge, faint on the charge that precedes one.
        // Someone batted away leaves a trail of themselves across the clearing.
        const batted = (f.state === 'launched' && f.vx * f.vx + f.vy * f.vy > 900 * 900) || (f.state === 'bat' && f.batDash && f.travelling);
        if (batted) {
          rig.ghostT -= dt;
          if (rig.ghostT <= 0) {
            rig.ghostT = 0.028;
            this.ghost(rig, 0.5);
          }
        } else if (lunging || f.state === 'dodge' || charging || (f.state === 'fall' && f.rt.adT > 0)) {
          rig.ghostT -= dt;
          if (rig.ghostT <= 0) {
            const slipping = f.state === 'fall'; // the air dodge: copies close together, each one a different point of the turn
            const rolling = f.state === 'dodge';
            rig.ghostT = charging ? 0.07 : rolling ? 0.06 : slipping ? 0.032 : 0.022;
            this.ghost(rig, charging ? 0.22 : rolling ? 0.28 : slipping ? 0.34 : 0.55);
          }
        } else rig.ghostT = 0;
        // Skid dust while being driven back.
        if (f.state === 'reel' && rig.speed > 140) {
          rig.dustT -= dt;
          if (rig.dustT <= 0) {
            rig.dustT = 0.07;
            this.dust(f.x, f.y, 1);
          }
        }
        if (f.state === 'ult' && !f.travelling) {
          rig.auraT -= dt;
          if (rig.auraT <= 0) {
            rig.auraT = 0.04;
            this.burst(f.x + this.rng.range(-50, 50), f.y + this.rng.range(-50, 50), 10, 2, rig.color, 300);
          }
        }
        // The swing that ends a juggle draws its whole arc behind the blade.
        const batting = f.state === 'bat' && f.travelling && f.route[f.combo - 2] === 'homer';
        this.pushTrailFrom(rig, lunging || batting ? 1.6 : charging || f.state === 'slash' ? 0.9 : 0.3, dt);
      }
    }

    this.updateZones(d, dt);
    this.updatePickups(d, dt);
    this.updateWaveViz(d, dt);
    this.updateRocks(dt);
    this.updateFx(dt, real);
    this.updateSparks(dt);
    this.cheer *= Math.exp(-1.6 * dt); // nobody stands round the ring any more; the trees do the reacting
    this.scenery.update(dt, this.clock);
    for (const i of [0, 1] as const) {
      const hp = Math.max(0, d.fighters[i].hp);
      this.combo[i].t -= real;
      this.updateCombo(i, real);
      if (this.lagHold[i] > 0) this.lagHold[i] -= real;
      else this.lag[i] = Math.max(hp, this.lag[i] - 45 * real);
      if (hp > this.lag[i]) this.lag[i] = hp;
      // What the bars have to react to. A slow drain is not a hit; anything of half a point or more is.
      const fx = this.hudFx[i];
      fx.hit += real;
      fx.gain += real;
      for (const c of fx.chunks) c.t += real;
      if (fx.chunks.length && fx.chunks[0].t >= HUD_CHUNK) fx.chunks = fx.chunks.filter((c) => c.t < HUD_CHUNK);
      if (hp < fx.hp - 0.5) {
        fx.dmg = fx.hit < 0.5 ? fx.dmg + (fx.hp - hp) : fx.hp - hp; // quick hits one after another add up into one number
        fx.chunks.push({ a: hp, b: fx.hp, t: 0 });
        fx.hit = 0;
        fx.hp = hp;
      } else if (hp > fx.hp || fx.hit > 0.3) fx.hp = hp;
      const energy = d.fighters[i].meter;
      if (energy > fx.meter + 0.5) {
        fx.got = energy - fx.meter;
        fx.gain = 0;
      }
      fx.meter = energy;
    }
    this.updateHud(d);
    for (const m of this.motes) {
      const t = this.wall * 0.25 + m.p;
      // Drifting things bob where they are; falling and rising things loop through the height of the air.
      const y = this.moteFall === 0 ? m.y + Math.sin(t * 1.7) * 30 : ((((m.y - this.wall * this.moteFall) % 520) + 520) % 520) + 10;
      // In a wind everything in the air streams across the clearing and comes round again.
      const span = RADIUS + 300;
      const gx = this.rule === 'windy' ? ((((m.x + this.blow.x * this.wall * 520 + span) % (span * 2)) + span * 2) % (span * 2)) - span : m.x;
      const gz = this.rule === 'windy' ? ((((m.z + this.blow.z * this.wall * 520 + span) % (span * 2)) + span * 2) % (span * 2)) - span : m.z;
      m.s.position.set(gx + Math.sin(t) * this.moteSway, y, gz + Math.cos(t * 0.8) * this.moteSway);
    }

    // Ultimate cut-in: dim the clearing, slam the blade's name on screen.
    const ulting = d.fighters.some((f) => f.state === 'ult');
    this.dim += ((ulting ? 1 : this.artCine > 0 ? (this.artQuick ? 0.5 : 0.7) : 0) - this.dim) * (1 - Math.exp(-14 * real));
    this.hemi.intensity = this.hemiBase * (1 - 0.55 * this.dim);
    this.sun.intensity = this.sunBase * (1 - 0.45 * this.dim);
    this.rim.intensity = this.rimBase * (1 - 0.3 * this.dim);
    for (const l of this.flares) l.intensity *= Math.exp(-11 * real);
    if (this.ultCine > 0) {
      const age = 0.75 - this.ultCine;
      this.ultCine -= real;
      this.ultCard.mesh.visible = this.ultCine > 0;
      this.ultCard.mesh.scale.setScalar(1 + Math.max(0, 1 - age / 0.12) * 0.6);
      (this.ultCard.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, this.ultCine / 0.12);
    }

    // Art cut-in: the bars slide in along their slant, hold, and slide out again.
    if (this.artWait > 0) {
      this.artWait -= real;
      if (this.artWait <= 0) this.artCine = this.artLen;
    } else if (this.artCine > 0) this.artCine = Math.max(0, this.artCine - real);
    const artAge = this.artLen - this.artCine;
    const artIn = 1 - (1 - Math.min(1, artAge / 0.22)) ** 3;
    const artK = this.artCine > 0 ? Math.min(artIn, 1 - (1 - Math.min(1, this.artCine / 0.2)) ** 2) : 0;
    for (const bar of this.artBars) {
      bar.mesh.visible = false; // the tilt-shift pass does their job now
      bar.mesh.position.set(bar.dx * (1 - artK), bar.dy * (1 - artK), 0);
    }
    // The card goes with the close-up, except a repeat's: that one lingers after the camera has gone back, then fades.
    if (this.artCine > 0) this.cardLeft = this.cardStay;
    else this.cardLeft = Math.max(0, this.cardLeft - real);
    const cardK = this.artCine > 0 && artK > 0 ? Math.max(artK, this.cardStay > 0 && artAge > 0.3 ? 1 : 0) : Math.min(1, this.cardLeft / 0.3);
    this.artCard.mesh.visible = cardK > 0;
    (this.artCard.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, cardK * 1.5);
    this.artCard.mesh.position.y = 166 - (1 - cardK) * 60;
    this.header.mesh.visible = false;
    this.hud.mesh.visible = this.modCard.mesh.visible = (artK < 0.3 || this.artQuick) && this.winK < 0.25;
    // The victory card rises into place under the winner and stays.
    if (this.endCard.mesh.visible) {
      this.endK = Math.min(1, this.endK + real / 0.45);
      const k = 1 - (1 - this.endK) ** 3;
      (this.endCard.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 1.5);
      this.endCard.mesh.position.y = 250 - (1 - k) * 70;
    }
    this.updateCards(real, Math.max(artK, this.cineK, cardK));
    this.artKNow = artK;
    // A pickup's description: held, then faded out, which means repainting the card as it goes.
    for (const i of [0, 1]) {
      let rippling = false;
      for (const id of Object.keys(this.modFired[i])) {
        rippling = true;
        this.modFired[i][id] += real;
        if (this.modFired[i][id] > MOD_WAVE_HOP + MOD_WAVE_LAG * 24) delete this.modFired[i][id];
      }
      if (rippling && this.noticeT[i] <= 0) this.repaintMods();
      if (this.noticeT[i] <= 0) continue;
      this.noticeT[i] = Math.max(0, this.noticeT[i] - real);
      this.repaintMods();
    }

    this.updateDuelCamera(d, real);
    this.updateOverlay(real, over || this.ultCine > 0);
    // The whole-screen flash is a warm wash, and never a white-out.
    this.flashMat.opacity = Math.min(0.1 + 0.14 * this.flareGain, this.flashMat.opacity); // light added to sand or snow has very little room
    this.render(real, d);
  }

  /**
   * Impact frames. On a hit the picture is replaced by a short run of drawings (see TORN),
   * each held for a twenty-fourth of a second, from the camera as it stood. A light hit gets
   * only the bridge frame, which keeps its colours. A solid hit gets the ink frame, its
   * inverse, then the bridge back to colour; the biggest open on a black silhouette frame.
   */
  /**
   * The versus card. Each fighter is drawn alone, posed, by a camera of its own, and the
   * card is put together from the two pictures on a quad over everything else.
   */
  private drawVersus(d: Duel, real: number): void {
    const vs = this.vs;
    vs.t = this.introHold >= 0 ? this.introHold : vs.t + real;
    const t = vs.t;
    if (t >= VS_HOLD + VS_OPEN) {
      vs.on = false;
      this.vsQuad.visible = false;
      for (const l of [...this.vsNames, this.vsMark]) l.mesh.visible = false;
      return;
    }
    const u = this.vsMat.uniforms;
    const out = (x: number) => 1 - (1 - clamp(x, 0, 1)) ** 3;
    const enter = out((t - VS_SLASH * 0.6) / (VS_SNAP - VS_SLASH * 0.6));
    const part = clamp((t - VS_HOLD) / VS_OPEN, 0, 1) ** 2;
    u.time.value = t;
    u.slash.value = clamp(t / VS_SLASH, 0, 1);
    u.enter.value = enter;
    u.slide.value = (1 - out((t - VS_SLASH) / (VS_SNAP + 0.08 - VS_SLASH))) * 1;
    u.part.value = part;
    u.flash.value = Math.max(0, 1 - Math.abs(t - VS_SNAP) / 0.07) * 0.6;
    u.glint.value = clamp((t - VS_SNAP - 0.12) / 0.55, 0, 1);
    // Where each figure stands in its half, from the middle of the frame; both drift a little along the cut.
    const cs = Math.cos(VS_ANGLE);
    const sn = Math.sin(VS_ANGLE);
    const drift = (t - VS_SNAP) * 14;
    // The fighter stands out toward the far corner of its half; the sword lies across the middle of it.
    (u.atA.value as THREE.Vector2).set(-sn * 720 + cs * (-60 + drift), cs * 720 + sn * (-60 + drift));
    (u.atB.value as THREE.Vector2).set(sn * 720 - cs * (-60 + drift), -cs * 720 - sn * (-60 + drift));
    (u.swA.value as THREE.Vector2).set(-sn * 470 + cs * (70 - drift * 0.6), cs * 470 + sn * (70 - drift * 0.6));
    (u.swB.value as THREE.Vector2).set(sn * 470 - cs * (70 - drift * 0.6), -cs * 470 - sn * (70 - drift * 0.6));

    // The two swords: turning over about their own length, each the opposite way, so the light runs along them.
    const gl = this.gl;
    gl.setClearColor(0x000000, 0);
    this.vsSwords.forEach((sw, i) => {
      sw.roll.rotation.x = -Math.PI / 2 + (i === 0 ? 1 : -1) * t * 4.2 + i * 1.3;
      for (const other of this.vsSwords) other.turn.visible = other === sw;
      gl.setRenderTarget(this.vsSwordRT[i]);
      gl.clear();
      gl.render(this.vsSwordScene, this.vsSwordCam);
    });
    // The two fighters.
    const scene = this.scene;
    const fog = scene.fog;
    scene.fog = null;
    const top = scene.children;
    const topWas = top.map((o) => o.visible);
    const kids = this.matchRoot.children;
    const kidsWas = kids.map((o) => o.visible);
    gl.setClearColor(0x000000, 0);
    for (const o of top) o.visible = o === this.matchRoot || o instanceof THREE.Light;
    const struck = clamp((t - VS_SNAP + 0.1) / 0.1, 0, 1);
    for (const i of [0, 1] as const) {
      const rig = this.rigs[i];
      // Blade drawn back as the halves come in, levelled as they land, with a breath of life after.
      const from: Pose = { ...REST, ...VS_READY };
      const to: Pose = { ...REST, ...VS_POSE };
      const pose = { ...to };
      const k = struck + Math.sin(struck * Math.PI) * 0.18; // a little past the pose, then back
      for (const key of POSE_KEYS) pose[key] = from[key] + (to[key] - from[key]) * k;
      pose.bodyY += Math.sin(t * 3.2 + i) * 1.2;
      // The lower fighter is seen from its other side, so it opens its shoulders the other way.
      if (i === 1) {
        pose.twist = -pose.twist;
        pose.headY = -0.35;
      }
      applyPose(rig.parts, pose);
      rig.root.updateMatrixWorld(true);
      this.vsBox.setFromObject(rig.body).getBoundingSphere(this.vsBall);
      const r = Math.max(60, this.vsBall.radius);
      const dist = (r / Math.tan((this.vsCam.fov * Math.PI) / 360)) * 2.35; // smaller than the sword: the sword is the headline
      // From the fighter's own front quarter: one looks right across the frame, the other left.
      const yaw = rig.root.rotation.y + (i === 0 ? -1 : 1) * 0.95;
      this.vsCam.position.set(
        this.vsBall.center.x + Math.sin(yaw + Math.PI / 2) * dist * 0.98,
        this.vsBall.center.y - dist * 0.12,
        this.vsBall.center.z + Math.cos(yaw + Math.PI / 2) * dist * 0.98,
      );
      this.vsCam.lookAt(this.vsBall.center);
      this.vsCam.updateMatrixWorld();
      for (const o of kids) o.visible = o === rig.root;
      gl.setRenderTarget(i === 0 ? this.whoRT : this.hitRT);
      gl.clear();
      gl.render(scene, this.vsCam);
      applyPose(rig.parts, rig.pose);
    }
    gl.setRenderTarget(null);
    kids.forEach((o, k) => (o.visible = kidsWas[k]));
    top.forEach((o, k) => (o.visible = topWas[k]));
    scene.fog = fog;
    gl.setClearColor(this.skyColor, 1);

    // The lettering rides on the halves and leaves with them.
    this.vsQuad.visible = true;
    const gap = part * VS_PART;
    const slam = (at: number) => 1 + Math.max(0, 1 - (t - at) / 0.12) * 1.4;
    for (const i of [0, 1] as const) {
      const m = this.vsNames[i].mesh;
      const side = i === 0 ? 1 : -1;
      const at = VS_SNAP + 0.08 + i * 0.1;
      m.visible = t >= at;
      // Set level, not along the cut: the upper name flush left above it, the lower flush right below it.
      const slip = side * Math.max(0, 1 - (t - at) / 0.16) ** 2 * -520;
      m.position.set(WIDTH / 2 + slip - side * sn * gap, HEIGHT / 2 + side * (268 + cs * gap), 0);
      m.rotation.z = 0;
    }
    const mark = this.vsMark.mesh;
    mark.visible = t >= VS_SNAP;
    mark.position.set(WIDTH / 2, HEIGHT / 2, 0);
    mark.rotation.z = 0;
    mark.scale.setScalar(slam(VS_SNAP) * (1 + part * 1.5) * (1 + Math.sin(t * 5) * 0.012));
    (mark.material as THREE.MeshBasicMaterial).opacity = 1 - clamp(part * 2.5, 0, 1);
  }

  /** Set while a fight is being run forward unseen: everything is kept up to date but nothing is drawn. */
  dry = false;
  private render(real: number, d: Duel): void {
    if (this.dry) return;
    if (this.vs.on && this.rigs.length >= 2) this.drawVersus(d, real);
    // The drawn impact frames belong to one moment only, the swing that ends a juggle, which
    // asks for them by name. Every other hit keeps its flash, shake and stutter and no more.
    if (!this.cut.on && !this.cutForce) this.impact = 0;
    if (this.impact > 0 && this.rigs.length >= 2) {
      const cut = this.cut;
      if (!cut.on) {
        // Whoever is flashing from a blow is the one struck.
        cut.struck = (this.rigs[1].flash ?? 0) > (this.rigs[0].flash ?? 0) ? 1 : 0;
        cut.on = true;
        cut.t = 0;
        cut.heavy = this.impact >= 0.13 ? 1 : 0;
        let script = this.impact < 0.085 ? CUT_LIGHT : cut.heavy ? CUT_BIG : CUT_MID;
        // Stark frames are rationed: too many in a second and they stop reading as hits and start to strobe.
        const flashes = script.filter((m) => m < 3).length;
        this.flashLog = this.flashLog.filter((t) => Math.abs(this.wall - t) < 1);
        if (this.cutForce) {
          script = this.cutForce;
          this.cutForce = null;
          cut.heavy = 1;
          for (const m of script) if (m < 3) this.flashLog.push(this.wall);
        } else if (flashes && this.flashLog.length + flashes > FLASHES_A_SECOND + (cut.heavy ? 1 : 0)) script = CUT_LIGHT;
        else for (let k = 0; k < flashes; k++) this.flashLog.push(this.wall);
        cut.script = script;
        // A run of drawings always plays through to its bridge frame.
        if (script !== CUT_LIGHT) this.impact = Math.max(this.impact, script.length * CUT_HOLD - 0.004);
      }
      const drawing = Math.floor(cut.t / CUT_HOLD);
      cut.t += real;
      this.impact -= real;
      const hitRig = this.rigs[cut.struck];
      const whoRig = this.rigs[1 - cut.struck];
      const u = this.tornPass.uniforms;
      u.mode.value = cut.script[drawing % cut.script.length];
      u.heavy.value = cut.heavy;
      u.seed.value = drawing * 17.3 + 1;
      const hsl = { h: 0, s: 0, l: 0 };
      this.tmpColor.setHex(hitRig.color).getHSL(hsl);
      (u.accent.value as THREE.Color).setHSL(hsl.h, Math.max(0.85, hsl.s), 0.52);
      // The point of impact on screen: between the two, at chest height.
      const a = whoRig.root.getWorldPosition(this.cutA);
      const b = hitRig.root.getWorldPosition(this.cutB);
      const at = this.cutAim.addVectors(a, b).multiplyScalar(0.5);
      at.y += 55;
      at.project(this.camera);
      (u.centre.value as THREE.Vector2).set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5);

      // Each fighter alone, and the effects alone, for the drawings to be cut from.
      const gl = this.gl;
      const scene = this.scene;
      const fog = scene.fog;
      scene.fog = null;
      const top = scene.children;
      const topWas = top.map((o) => o.visible);
      const kids = this.matchRoot.children;
      const kidsWas = kids.map((o) => o.visible);
      gl.setClearColor(0x000000, 0);
      scene.overrideMaterial = this.flatMat;
      for (const o of top) o.visible = o === this.matchRoot || o instanceof THREE.Light;
      for (const [rig, target] of [[whoRig, this.whoRT], [hitRig, this.hitRT]] as const) {
        for (const o of kids) o.visible = o === rig.root;
        rig.root.visible = true;
        gl.setRenderTarget(target);
        gl.clear();
        gl.render(scene, this.camera);
      }
      scene.overrideMaterial = null;
      kids.forEach((o, k) => (o.visible = kidsWas[k]));
      for (const o of top) o.visible = o === this.fxRoot || o === this.sparkMesh;
      gl.setRenderTarget(this.fxRT);
      gl.clear();
      gl.render(scene, this.camera);
      gl.setRenderTarget(null);
      top.forEach((o, k) => (o.visible = topWas[k]));
      scene.fog = fog;
      gl.setClearColor(this.skyColor, 1);

      this.tornPass.enabled = true;
      this.linesMat.opacity = 0; // the drawings carry their own lines
      this.flashMat.opacity = 0;
      this.composer.render();
      this.tornPass.enabled = false;
      gl.clearDepth();
      gl.toneMapping = THREE.NoToneMapping; // the lettering keeps the colours it was drawn in
      gl.render(this.overlay, this.overlayCam);
      gl.toneMapping = THREE.CustomToneMapping;
      return;
    }
    this.cut.on = false;
    this.composer.render();
    this.gl.clearDepth();
    this.gl.toneMapping = THREE.NoToneMapping; // the lettering keeps the colours it was drawn in
    this.gl.render(this.overlay, this.overlayCam);
    this.gl.toneMapping = THREE.CustomToneMapping;
  }

  /** Play an impact cut on demand, for looking at one: it is over in a blink in a fight. */
  previewCut(seconds: number): void {
    this.cutForce = seconds > 1 ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3] : CUT_HOMER;
    this.impact = Math.max(this.impact, seconds);
  }

  private pushTrailFrom(rig: Rig, gain: number, dt: number): void {
    rig.root.updateMatrixWorld(true);
    const a = rig.mid.getWorldPosition(this.tmpV);
    const b = rig.tip.getWorldPosition(this.tmpV2);
    const p = rig.trailPts;
    if (!rig.trailInit) {
      for (let k = 0; k < TRAIL_N; k++) p.set([a.x, a.y, a.z, b.x, b.y, b.z], k * 6);
      rig.trailInit = true;
    } else {
      p.copyWithin(6, 0, (TRAIL_N - 1) * 6);
      p.set([a.x, a.y, a.z, b.x, b.y, b.z], 0);
    }
    rig.trail.geometry.attributes.position.needsUpdate = true;
    rig.trailGain += (gain - rig.trailGain) * Math.min(1, dt * 14);
    rig.trailMat.color.setScalar(rig.trailGain);
  }

  /** Fighting-game bars: HP and ultimate meter for each sword, in its fighter's colour. */
  private updateHud(d: Duel): void {
    const [a, b] = d.fighters;
    const hits = (i: number) => (this.combo[i].t > 0 ? this.combo[i].n : 0);
    const part = (i: Side) => {
      const f = d.fighters[i];
      const need = d.wakeNeed(i);
      return [Math.ceil(f.hp), Math.round(this.lag[i]), Math.floor(f.meter / 2), Math.floor(f.ultMeter / 2), d.tiers[i], need ? Math.floor((d.wake[i] / need) * 60) : 60, hits(i)].join(',');
    };
    const key = `${part(0)}|${part(1)}`;
    void this.hudKey;
    this.hudKey = key; // the bars move between changes now (a sheen, a pulse, pieces falling), so they are drawn every frame
    void a;
    void b;
    this.hud.paint((ctx, full) => {
      const w = full - EDGE * 2;
      ctx.save();
      ctx.translate(EDGE, 0);
      const bw = 452;
      const side = (i: Side, left: boolean) => {
        const f = d.fighters[i];
        const s = d.swords[i];
        const kit = d.kits[i];
        const x0 = left ? 0 : w - bw;
        /**
         * One bar: a slanted slab that fills from the centre of the screen outward, with a
         * sheen along the top, a cream edge, and optionally a notch at some mark along it.
         */
        const at = (x: number, wide: number, k: number) => (left ? x + wide * (1 - k) : x + wide * k); // where along a bar a fraction sits
        const piece = (x: number, y: number, wide: number, tall: number, from: number, to: number) => {
          const lean = tall * 0.5 * (left ? 1 : -1);
          const p0 = at(x, wide, left ? to : from);
          const p1 = at(x, wide, left ? from : to);
          ctx.beginPath();
          ctx.moveTo(p0 + lean, y);
          ctx.lineTo(p1 + lean, y);
          ctx.lineTo(p1, y + tall);
          ctx.lineTo(p0, y + tall);
          ctx.closePath();
        };
        type BarOpts = { lag?: number; notch?: number; lit?: boolean; notchLit?: boolean; edge?: string; glow?: string; glowSize?: number; over?: (k: number, x: number, wide: number) => void };
        const bar = (x: number, y: number, wide: number, tall: number, frac: number, color: string, opts: BarOpts = {}) => {
          const lean = tall * 0.5 * (left ? 1 : -1);
          const slab = (from: number, to: number) => {
            // from/to are 0..1 along the bar, measured from the centre of the screen outward
            const p0 = left ? x + wide * (1 - to) : x + wide * from;
            const p1 = left ? x + wide * (1 - from) : x + wide * to;
            ctx.beginPath();
            ctx.moveTo(p0 + lean, y);
            ctx.lineTo(p1 + lean, y);
            ctx.lineTo(p1, y + tall);
            ctx.lineTo(p0, y + tall);
            ctx.closePath();
          };
          const k = Math.max(0, Math.min(1, frac));
          slab(0, 1);
          ctx.fillStyle = 'rgba(12, 10, 24, 0.88)';
          ctx.fill();
          if (opts.lag !== undefined && opts.lag > k) {
            slab(k, Math.min(1, opts.lag));
            ctx.fillStyle = '#ffffff';
            ctx.fill();
          }
          if (k > 0.005) {
            slab(0, k);
            ctx.fillStyle = opts.lit ? '#ffffff' : color;
            ctx.fill();
            const sheen = ctx.createLinearGradient(0, y, 0, y + tall);
            sheen.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
            sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
            sheen.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
            ctx.fillStyle = sheen;
            ctx.fill();
            if (opts.over) {
              ctx.save();
              slab(0, k);
              ctx.clip();
              opts.over(k, x, wide);
              ctx.restore();
            }
          }
          if (opts.notch !== undefined) {
            const nx = left ? x + wide * (1 - opts.notch) : x + wide * opts.notch;
            ctx.beginPath();
            ctx.moveTo(nx + lean, y);
            ctx.lineTo(nx, y + tall);
            ctx.strokeStyle = opts.notchLit ? '#ffffff' : css(INK);
            ctx.lineWidth = opts.notchLit ? 4 : 3;
            ctx.stroke();
          }
          if (opts.glow) {
            ctx.save();
            ctx.shadowColor = opts.glow;
            ctx.shadowBlur = opts.glowSize ?? 18;
            slab(0, 1);
            ctx.strokeStyle = opts.glow;
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.restore();
          }
          slab(0, 1);
          ctx.strokeStyle = opts.edge ?? css(CREAM);
          ctx.lineWidth = tall > 20 ? 3 : 2;
          ctx.stroke();
        };
        /**
         * The two meters share one row under the health bar, each with its name written on
         * it: the ultimate by the centre of the screen, the art outside it.
         */
        const gauge = (inner: boolean, name: string, frac: number, color: string, opts: BarOpts = {}, nameColor?: string, nameScale = 1) => {
          const wide = (bw - 16) / 2;
          const x = inner === left ? x0 + wide + 16 : x0;
          const y = 56;
          bar(x, y, wide, 24, frac, color, opts);
          ctx.font = text(19, 800);
          ctx.textBaseline = 'middle';
          ctx.textAlign = left ? 'left' : 'right';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 5;
          ctx.strokeStyle = css(INK);
          const tx = left ? x + 18 : x + wide - 18;
          ctx.save();
          ctx.translate(tx, y + 13);
          ctx.scale(nameScale, nameScale);
          ctx.strokeText(name, 0, 0);
          ctx.fillStyle = nameColor ?? (opts.lit ? '#ffffff' : css(CREAM));
          ctx.fillText(name, 0, 0);
          ctx.restore();
        };

        // Health: the big one. Damage just taken lingers in white before it drains, so the
        // size of a combo is still visible after it lands.
        const hp = Math.max(0, f.hp) / MAX_HP;
        // How it moves: it rattles on a hit; the health knocked out breaks off and drops away; bits
        // fly off the cut end; the damage floats up as a number; a bright edge rides the end of
        // the health and a sheen runs along it; and under 30 it pulses red.
        const fx = this.hudFx[i];
        const t = fx.hit;
        const now = performance.now() / 1000;
        const out = left ? -1 : 1; // which way is away from the centre of the screen
        const lean = left ? 1 : -1;
        const low = f.hp > 0 && f.hp < HUD_LOW;
        const beat = 0.5 + 0.5 * Math.sin(now * 11);
        const top = 8;
        const tall = 38;
        const cut = at(x0, bw, hp) + tall * 0.25 * lean;
        ctx.save();
        if (t < 0.28) ctx.translate(Math.sin(t * 95) * (3 + fx.dmg * 0.4) * (1 - t / 0.28), Math.cos(t * 70) * 1.5 * (1 - t / 0.28));
        bar(x0, top, bw, tall, hp, css(s.color), {
          edge: low ? `rgb(255,${Math.round(90 + 150 * beat)},${Math.round(70 + 150 * beat)})` : undefined,
          glow: low ? '#ff3355' : undefined,
          glowSize: 8 + 16 * beat,
          over: (k) => {
            const band = (bx: number, wide: number, alpha: number) => {
              ctx.fillStyle = `rgba(255,255,255,${alpha})`;
              ctx.beginPath();
              ctx.moveTo(bx + 30, top);
              ctx.lineTo(bx + 30 + wide, top);
              ctx.lineTo(bx - 10 + wide, top + tall);
              ctx.lineTo(bx - 10, top + tall);
              ctx.fill();
            };
            // The standing light on the end of the health.
            const ex = at(x0, bw, k);
            ctx.fillStyle = 'rgba(255,255,255,0.85)';
            ctx.beginPath();
            ctx.moveTo(ex + tall * 0.5 * lean, top);
            ctx.lineTo(ex + tall * 0.5 * lean - out * 7, top);
            ctx.lineTo(ex - out * 7, top + tall);
            ctx.lineTo(ex, top + tall);
            ctx.fill();
            // On a hit, a sheen from the centre out to it; between hits, a faint one drifting by.
            const p = t / 0.4;
            if (p < 1) band(at(x0, bw, k * p), 28, 0.7 * (1 - p * 0.5));
            band(at(x0, bw, (((now * 0.35 + (left ? 0 : 0.5)) % 1) * 1.6 - 0.3)), 18, 0.22);
          },
        });
        for (const c of fx.chunks) {
          // The health just knocked out: it comes loose, tips, and drops out of the bar, gone before it has fallen far.
          const p = c.t / HUD_CHUNK;
          const mid = at(x0, bw, (c.a + c.b) / 2 / MAX_HP);
          ctx.save();
          ctx.translate(mid, top + tall / 2 + 260 * p * p);
          ctx.rotate(out * 0.9 * p);
          ctx.translate(-mid, -(top + tall / 2));
          ctx.globalAlpha = (1 - p) ** 1.8;
          piece(x0, top, bw, tall, c.a / MAX_HP, c.b / MAX_HP);
          ctx.fillStyle = c.t < 0.08 ? '#ffffff' : css(s.color);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fill();
          ctx.strokeStyle = css(CREAM);
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.restore();
        }
        ctx.lineJoin = 'round';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = css(INK);
        ctx.font = text(32, 800);
        ctx.lineWidth = 6;
        ctx.textAlign = left ? 'right' : 'left';
        {
          // The number bumps as it changes, and beats when health is low.
          const bump = t < 0.4 ? 1 + 0.45 * Math.exp(-9 * t) : low ? 1 + 0.12 * beat : 1;
          const nx = left ? x0 + bw - 14 : x0 + 14;
          ctx.save();
          ctx.translate(nx - 22 * lean, 28);
          ctx.scale(bump, bump);
          ctx.strokeText(String(Math.max(0, Math.ceil(f.hp))), 22 * lean, 0);
          ctx.fillStyle = low ? '#ffd0d0' : t < 0.15 ? '#ffffff' : css(CREAM);
          ctx.fillText(String(Math.max(0, Math.ceil(f.hp))), 22 * lean, 0);
          ctx.restore();
        }
        ctx.fillStyle = css(CREAM);
        ctx.font = text(18, 800);
        ctx.lineWidth = 5;
        ctx.textAlign = left ? 'left' : 'right';
        ctx.strokeText('HP', left ? x0 + 30 : x0 + bw - 30, 28);
        ctx.fillText('HP', left ? x0 + 30 : x0 + bw - 30, 28);
        ctx.restore();
        if (t < 0.75 && fx.dmg > 0) {
          // Bits off the cut end, more for a bigger hit.
          const n = 6 + Math.round(fx.dmg * 0.6);
          const hash = (q: number) => {
            const v = Math.sin(q * 127.1 + 311.7) * 43758.5453;
            return v - Math.floor(v);
          };
          for (let q = 0; q < n; q++) {
            const life = 0.4 + hash(q) * 0.35;
            if (t >= life) continue;
            const ang = (hash(q + 30) - 0.5) * 2.2 + (out > 0 ? 0 : Math.PI);
            const v = 120 + hash(q + 60) * 240;
            const px = cut + Math.cos(ang) * v * t;
            const py = top + tall * hash(q + 90) + Math.sin(ang) * v * t * 0.6 - 60 * t + 520 * t * t;
            const sz = (4 + hash(q + 120) * 7) * (1 - t / life);
            ctx.fillStyle = css(INK);
            ctx.fillRect(px - sz / 2 - 1.5, py - sz / 2 - 1.5, sz + 3, sz + 3);
            ctx.fillStyle = q % 3 === 0 ? '#ffffff' : css(s.color);
            ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
          }
        }
        if (t < 0.8 && fx.dmg >= 1) {
          // The damage, floating up under the cut end.
          const p = t / 0.8;
          const grow = 1 + 0.5 * Math.exp(-10 * t);
          ctx.save();
          ctx.globalAlpha = 1 - p * p * p;
          ctx.translate(clamp(cut, x0 + 40, x0 + bw - 40), 114 - 26 * (1 - (1 - p) ** 2));
          ctx.scale(grow, grow);
          ctx.font = display(26);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 7;
          ctx.strokeStyle = css(INK);
          ctx.strokeText(`-${Math.round(fx.dmg)}`, 0, 0);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`-${Math.round(fx.dmg)}`, 0, 0);
          ctx.restore();
        }

        // The three resources, each named: energy (with a notch where the art can be paid
        // for), the ultimate gauge, and progress toward the sword's next form.
        // The meters move too: energy gained flashes in, the art's mark lights once it can be paid
        // for, and a ready ultimate runs with bright bands.
        const can = f.meter >= kit.cost;
        const ready = f.ultMeter >= 100;
        const shine = 0.5 + 0.5 * Math.sin(now * 7);
        gauge(false, 'ART', f.meter / 100, css(GOLD), {
          notch: kit.cost / 100,
          notchLit: can,
          glow: can ? css(GOLD) : undefined,
          glowSize: 6 + 10 * shine,
          over: (k, gx, wide) => {
            if (fx.gain >= 0.45) return;
            const a0 = at(gx, wide, k);
            const a1 = at(gx, wide, Math.max(0, k - fx.got / 100));
            ctx.fillStyle = `rgba(255,255,255,${0.95 * (1 - fx.gain / 0.45)})`;
            ctx.fillRect(Math.min(a0, a1) - 14, 56, Math.abs(a1 - a0) + 28, 24);
          },
        }, can ? '#fff3b0' : undefined, fx.gain < 0.3 ? 1 + 0.18 * (1 - fx.gain / 0.3) : 1);
        gauge(true, ready ? 'ULTIMATE READY' : 'ULTIMATE', f.ultMeter / 100, css(kit.color), {
          glow: ready ? css(kit.color) : undefined,
          glowSize: 10 + 16 * shine,
          over: (_k, gx, wide) => {
            if (!ready) return;
            ctx.fillStyle = 'rgba(255,255,255,0.62)';
            const off = (now * 90) % 44;
            for (let bx = gx - 60 + off; bx < gx + wide + 60; bx += 44) {
              ctx.beginPath();
              ctx.moveTo(bx + 18, 56);
              ctx.lineTo(bx + 38, 56);
              ctx.lineTo(bx + 20, 80);
              ctx.lineTo(bx, 80);
              ctx.fill();
            }
          },
        }, ready ? '#ffffff' : undefined, ready ? 1 + 0.06 * shine : 1);
        const tier = d.tiers[i];
        const need = d.wakeNeed(i);
        const heat = need ? d.wake[i] / need : 1;

        ctx.textBaseline = 'middle';
        ctx.textAlign = left ? 'left' : 'right';
        ctx.strokeStyle = css(INK);
        ctx.lineWidth = 8;
        ctx.font = display(32);
        ctx.strokeText(s.name, left ? 0 : w, 128, bw * 0.7);
        ctx.fillStyle = css(s.color);
        ctx.fillText(s.name, left ? 0 : w, 128, bw * 0.7);
        // The sword's form, as three gems under its name: one lit for each form reached, and
        // the next one filling, cold blue through orange to pale gold, as it charges.
        const named = -14;
        for (let k = 0; k < 3; k++) {
          const gx = left ? named + 26 + k * 26 : w - named - 26 - k * 26;
          const gem = (r: number) => {
            ctx.beginPath();
            ctx.moveTo(gx, 164 - r);
            ctx.lineTo(gx + r, 164);
            ctx.lineTo(gx, 164 + r);
            ctx.lineTo(gx - r, 164);
            ctx.closePath();
          };
          gem(11);
          ctx.fillStyle = 'rgba(12, 10, 24, 0.88)';
          ctx.fill();
          if (k < tier) {
            ctx.fillStyle = css(GOLD);
            ctx.fill();
          } else if (k === tier && heat > 0.02) {
            gem(11 * Math.sqrt(Math.min(1, heat)));
            ctx.fillStyle = heatColour(heat);
            ctx.fill();
            gem(11);
          }
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = css(CREAM);
          ctx.stroke();
        }
      };
      // A soft shade behind the whole block, so it reads over any stage.
      const shade = ctx.createLinearGradient(0, 0, 0, 188);
      shade.addColorStop(0, 'rgba(8, 6, 16, 0.5)');
      shade.addColorStop(0.75, 'rgba(8, 6, 16, 0.28)');
      shade.addColorStop(1, 'rgba(8, 6, 16, 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(-EDGE, 0, full, 188);
      side(0, true);
      side(1, false);
      ctx.restore();
    });
  }

  /**
   * A steady camera. It keeps one direction, looks down from high enough that the
   * paths the fighters trace read as shapes, and only moves in and out to hold both
   * of them in frame. Cut-ins take over for the ultimate and the kill.
   */
  /**
   * Keep the fighter in a cut-in unobscured. Anything standing between the lens and the
   * fighter is cut away by pulling the near plane in, and the opponent, if they are in or
   * near the line of sight, is turned to a faint ghost rather than hidden outright.
   */
  private clearView(d: Duel): void {
    // Measured from where the lens really is (it may have been held inside the ring), and
    // leaving room for the whole figure and the full length of its sword.
    const reach = this.camera.position.distanceTo(this.focus);
    const clip = Math.max(NEAR, reach - 340 - d.bladeLength(this.artBy));
    const near = clip * this.artBlend + NEAR * (1 - this.artBlend);
    if (Math.abs(this.camera.near - near) > 0.5) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    const o = d.fighters[1 - this.artBy];
    const cam = this.camera.position;
    const ox = o.x - HALF - cam.x;
    const oy = 100 + o.z - cam.y;
    const oz = HALF - o.y - cam.z;
    const tx = this.focus.x - cam.x;
    const ty = this.focus.y - cam.y;
    const tz = this.focus.z - cam.z;
    const len = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
    const along = (ox * tx + oy * ty + oz * tz) / len;
    const off = Math.sqrt(Math.max(0, ox * ox + oy * oy + oz * oz - along * along));
    // In front of the fighter and within a body's width or two of the line of sight.
    const blocking = !this.artDuo && this.artBlend > 0.3 && along > 0 && along < len + 60 && off < 60 + along * 0.32;
    if (blocking && this.ghosted.size === 0) {
      // Never touch a material the fighter in shot is also wearing: the two can share paint.
      const keep = new Set<THREE.Material>();
      this.rigs[this.artBy].root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) for (const m of [obj.material].flat() as THREE.Material[]) keep.add(m);
      });
      this.rigs[1 - this.artBy].root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        for (const m of [obj.material].flat() as THREE.Material[]) {
          if (this.ghosted.has(m) || keep.has(m)) continue;
          m.needsUpdate = true;
          this.ghosted.set(m, { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite });
          m.transparent = true;
          m.opacity = 0.05;
          m.depthWrite = false;
        }
      });
    } else if (!blocking && this.ghosted.size > 0) this.unghost();
  }

  private unghost(): void {
    for (const [m, was] of this.ghosted) {
      m.transparent = was.transparent;
      m.opacity = was.opacity;
      m.depthWrite = was.depthWrite;
      m.needsUpdate = true;
    }
    this.ghosted.clear();
  }

  /** The camera yaw that would look a fighter straight in the face, read off the head as it is posed now. */
  private faceYaw(rig: Rig): number {
    rig.head.updateWorldMatrix(true, false);
    const e = rig.head.matrixWorld.elements; // the head's forward (+x) axis in the world is (e0, e1, e2)
    return Math.atan2(e[0], e[2]);
  }

  private updateDuelCamera(d: Duel, real: number): void {
    const [a, b] = d.fighters;
    const ax = a.x - HALF;
    const az = HALF - a.y;
    const bx = b.x - HALF;
    const bz = HALF - b.y;
    const nearest = (yaw: number) => this.camYaw + wrap(yaw - this.camYaw);

    let fx: number;
    let fy = 70;
    let fz: number;
    let dist: number;
    let elev = ELEV;
    let yaw = this.yawHome + Math.sin(this.wall * 0.22) * 0.1;
    let shape = -1; // rate for distance and tilt, when it should differ from the follow rate
    let rate = 2.6;
    let yawRate = 2;

    // Is an air combo in progress? Held briefly after it ends so the slam is seen from below too.
    // The fight is over: count the time since, whichever shot is showing it.
    const done = d.winner !== null && this.sinceKill >= 0;
    if (done) this.sinceKill += real;
    const loser = d.winner !== null ? d.fighters[1 - d.winner] : null;
    // A last blow struck in the air is watched from the low shot it was struck in, all the
    // way down: the camera must not jump away to the overhead view at the best moment.
    const finishAloft = done && loser !== null && !loser.landed && this.sinceKill < 3 && (this.airCam > 0 || loser.z > 220);
    const juggling =
      finishAloft ||
      (d.winner === null &&
        d.fighters.some((f) => f.state === 'air' || (f.state === 'slash' && (f.z > 0 || (f.travelling && f.z1 > 0)))));
    // The spike is the payoff, and it throws the fighters far apart: leave the low shot the
    // instant it lands and go back overhead, where the line they are driven along is clearest.
    const spiking = !finishAloft && d.fighters.some((f) => f.state === 'spiked');
    const wasLow = this.airCam > 0;
    this.airCam = spiking ? 0 : juggling ? 0.25 : Math.max(0, this.airCam - real);
    // The cut-in is a fast move, not a jump: the camera whips in over a few frames and back out again.
    // The introduction whips in and out. A repeat drifts in, and starts back out early, so neither end is a jolt.
    const artLive = this.artCine > (this.artQuick ? 0.34 : 0.14);
    this.artBlend += ((artLive ? (this.artQuick ? 0.78 : 1) : 0) - this.artBlend) * (1 - Math.exp(-(this.artQuick ? (artLive ? 6.5 : 5.5) : artLive ? 16 : 13) * real));
    if (!artLive && this.artBlend < 0.01) this.artBlend = 0;
    const art = this.artBlend > 0;
    // The swing that ends a juggle gets a shot of its own: close, low, side-on to the swing.
    const batter = d.winner === null ? d.fighters.findIndex((f) => f.state === 'bat' && f.route[f.combo - 2] === 'homer' && !f.resolved) : -1;
    const wasBat = this.batHold > 0;
    if (batter >= 0) {
      this.batBy = batter as Side;
      const b = d.fighters[batter];
      const o = d.fighters[1 - batter];
      this.dashShot = b.batDash;
      if (b.batDash) {
        if (!b.travelling) {
          this.dashFrom.set(b.x, b.y);
          this.dashStrike = false;
        }
        const lx = o.x - this.dashFrom.x;
        const ly = o.y - this.dashFrom.y;
        if (lx * lx + ly * ly > 900) this.dashLine = Math.atan2(lx, -ly);
        this.dashAt.set(o.x, o.y);
        const strike = b.travelling && b.t / DASH_LEAD >= DASH_BURST;
        // A cut to the blade arriving. Both shots sit near the ground: rubble still lying about would fill them.
        if ((strike && !this.dashStrike) || !wasBat) for (let n = 0; n < ROCKS; n++) if (this.rk.kind[n] !== 0) this.rk.age[n] = this.rk.life[n];
        if (strike && !this.dashStrike) this.camReady = false;
        this.dashStrike = strike;
      }
      // The shot holds for the freeze and its stark frames, then goes at once: what matters next is where they go.
      // A dash holds a little longer, to see the one who made it carried on through.
      this.batHold = b.batDash ? 0.44 : 0.26;
    } else this.batHold = Math.max(0, this.batHold - real);
    const batCam = this.batHold > 0 && this.ultCine <= 0 && !art;
    this.batT = batCam ? this.batT + real : 0;
    if (wasBat && !batCam) {
      this.yawHome = this.camYaw;
      this.catchUp = 1.8; // pull back at once to follow them across the clearing
    }
    // The midair followup: up with the one sent up, a hard cut down to the one gathering, then out wide for the leap.
    const lofted = d.winner === null ? d.fighters.findIndex((f) => f.state === 'launched' && f.rt.loft) : -1;
    const below = lofted >= 0 ? d.fighters[1 - lofted] : null;
    this.midHit = Math.max(0, this.midHit - real);
    // A shot at someone in the air is watched from behind the shooter's shoulder: the aim coming round, the shot, and a beat after it.
    const aimer = d.winner === null ? d.fighters.findIndex((f) => f.state === 'charge' && f.rt.skeet && f.t < f.dur + 0.16) : -1;
    const shB = aimer >= 0 ? d.fighters[aimer] : below;
    const shV = aimer >= 0 ? d.fighters[1 - aimer] : lofted >= 0 ? d.fighters[lofted] : null;
    const stage = this.midSwing && d.winner === null ? 'strike' : aimer >= 0 ? 'aim' : !below ? '' : below.state === 'follow' && below.locked ? (below.travelling ? 'leap' : 'gather') : 'track';
    const midCam = stage !== '' && this.ultCine <= 0 && !art;
    if (midCam && stage === 'strike' && this.midStage !== 'strike') this.camReady = false; // a cut to the blade arriving
    if (midCam && stage === 'gather' && this.midStage !== 'gather') {
      this.camReady = false; // a cut, not a move
      // The lens is about to sit on the ground beside them: the rubble the blow threw up would fill it.
      for (let n = 0; n < ROCKS; n++) if (this.rk.kind[n] !== 0) this.rk.age[n] = this.rk.life[n];
    }
    if (!midCam && this.midStage !== '') {
      this.yawHome = this.camYaw;
      this.catchUp = 1.8; // and straight after them when it lands
    }
    this.midStage = midCam ? stage : '';
    const lowCam = this.airCam > 0 && this.ultCine <= 0 && !art && !batCam && !midCam;
    if (wasLow && !lowCam && !batCam && !midCam) {
      this.yawHome = this.camYaw; // stay on this side: no swinging back round
      this.catchUp = 1;
    }
    this.catchUp *= Math.exp(-1.6 * real);
    this.lowT = lowCam ? this.lowT + real : 0;
    // A wider lens down low exaggerates the height.
    if (art) this.fov = 32 + 12 * this.artBlend;
    else if (midCam && (stage === 'gather' || stage === 'strike') && !this.camReady) this.fov = stage === 'gather' ? 78 : 60; // the cut takes the lens with it
    else if (batCam && this.dashShot && this.dashStrike && !this.camReady) this.fov = 56;
    else this.fov += ((batCam ? (this.dashShot ? (this.dashStrike ? 56 : 64) : 74) : midCam ? (stage === 'strike' || stage === 'aim' ? 60 : stage === 'track' ? 44 : 78) : lowCam ? 46 : 32) - this.fov) * (1 - Math.exp(-(batCam || midCam ? 10 : this.catchUp > 0.6 ? 16 : 6) * real));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    if (art !== this.artOn) {
      if (art) {
        // Going in: remember the steady shot. Of the two three-quarter views of the fighter's
        // face, take the one the opponent is not standing in.
        this.artHold.focus.copy(this.focus);
        this.artHold.dist = this.camDist;
        this.artHold.elev = this.camElev;
        this.artHold.yaw = this.camYaw;
        const f = d.fighters[this.artBy];
        const o = d.fighters[1 - this.artBy];
        const shown = this.rigs[this.artBy];
        const facing = this.faceYaw(shown) - Math.PI / 2;
        const toOpp = Math.atan2(o.x - f.x, -(o.y - f.y)); // the yaw a camera would have if it stood where the opponent is
        const near = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2) < 900;
        let best = 0;
        let bestScore = -Infinity;
        for (const side of [1, -1]) {
          const q = facing + Math.PI / 2 + side * 0.65;
          const clear = near ? Math.abs(wrap(q - toOpp)) : 1;
          // A lens that would end up out among the trees gets pushed in close and steep: avoid that side.
          const px = f.x - HALF + Math.sin(q) * 1200;
          const pz = HALF - f.y + Math.cos(q) * 1200;
          const outside = Math.max(0, Math.sqrt(px * px + pz * pz) - (RADIUS + 200)) / 200;
          const score = clear * 2 - Math.abs(wrap(q - this.camYaw)) * 0.3 - outside * 3;
          if (score > bestScore) {
            bestScore = score;
            best = side;
          }
        }
        this.artYaw = nearest(facing + Math.PI / 2 + best * 0.65);
        this.artDir = best;
        if (this.artSlip !== null) {
          // An air dodge is watched from beside its path, a little ahead of it, from whichever
          // side the camera is already nearer: they cross the frame and come on toward the lens.
          const a = nearest(this.artSlip + 0.4);
          const b = nearest(this.artSlip + Math.PI - 0.4);
          const near = Math.abs(a - this.camYaw) <= Math.abs(b - this.camYaw);
          this.artYaw = near ? a : b;
          this.artDir = near ? 1 : -1;
        }
      } else {
        this.roll = 0;
        this.unghost();
      }
      this.artOn = art;
    }
    if (art) {
      // Close on the fighter from low and off to one side, pushing in and drifting round a
      // little while the world holds still, with the frame tipped over.
      const f = d.fighters[this.artBy];
      const age = this.artLen - this.artCine;
      const push = 1 - (1 - Math.min(1, age / this.artLen)) ** 2;
      const shot = this.artShot;
      // The fighter may vanish and be somewhere else on the next frame. The lens does not jump
      // with them: it swings across, fast, so each blink is followed and not cut to.
      this.tmpV.set(f.x - HALF, 112 + Math.max(0, f.z), HALF - f.y);
      if (age <= real * 1.5 || this.artAt.distanceTo(this.tmpV) < 60) this.artAt.copy(this.tmpV);
      else this.artAt.lerp(this.tmpV, 1 - Math.exp(-16 * real));
      shot.focus.copy(this.artAt);
      // And the steady shot it goes back to is kept on where the two are now, not where they were when it cut in.
      {
        const o = d.fighters[1 - this.artBy];
        const e = 1 - Math.exp(-5 * real);
        this.artHold.focus.x += ((f.x + o.x) / 2 - HALF - this.artHold.focus.x) * e;
        this.artHold.focus.z += (HALF - (f.y + o.y) / 2 - this.artHold.focus.z) * e;
      }
      let wide = 0;
      const aloftY = (Math.max(0, f.z) + Math.max(0, d.fighters[1 - this.artBy].z)) / 2;
      if (this.artDuo) {
        // An exchange: look between the two if they are close, and stand back far enough for both.
        const o = d.fighters[1 - this.artBy];
        const gap = Math.sqrt((o.x - f.x) ** 2 + (o.y - f.y) ** 2);
        if (gap < 700) {
          this.tmpV.set((f.x + o.x) / 2 - HALF, 112 + aloftY, HALF - (f.y + o.y) / 2);
          if (this.artAt.distanceTo(this.tmpV) < 60) this.artAt.copy(this.tmpV);
          else this.artAt.lerp(this.tmpV, 1 - Math.exp(-16 * real));
          shot.focus.copy(this.artAt);
          wide = gap * 0.55;
        }
      }
      // Far enough back that the whole figure and its raised sword sit inside the band between the bars.
      shot.dist = (this.artUlt ? 900 : 960) - (this.artUlt ? 160 : 110) * push + wide;
      shot.elev = 0.13;
      let tilt = -this.artDir * 0.2;
      const aerial = this.artDuo && aloftY > 60;
      // Stay in front of the face itself, measured off the head, as the body turns into its pose.
      if (aerial) {
        // A reversal in the air is not watched from one spot. The camera starts low and to
        // one side, looking up; sweeps round the pair as they swing; climbs; pushes in on
        // the turn and backs off for the throw; and rolls through level as it goes.
        const u = Math.min(1, age / this.artLen);
        const ease = u * u * (3 - 2 * u);
        shot.yaw = this.artYaw + this.artDir * (-0.55 + 1.5 * ease);
        shot.elev = -0.16 + 0.5 * ease;
        shot.dist = 1060 + wide - 300 * Math.sin(Math.PI * Math.min(1, u * 1.15)) + 220 * Math.max(0, u - 0.8) * 5;
        shot.focus.y += 40 - 110 * ease;
        tilt = this.artDir * (0.3 - 0.55 * ease);
      } else if (this.artSlip !== null) {
        // The figure is turning over and over: the lens does not chase its face. It holds its
        // side of the path, travels with them, and keeps room in the frame ahead of them.
        const u = Math.min(1, age / this.artLen);
        const lead = 130 * this.artBlend;
        shot.focus.set(f.x - HALF + Math.cos(this.artSlip) * lead, 100 + Math.max(0, f.z), HALF - f.y - Math.sin(this.artSlip) * lead);
        shot.yaw = this.artYaw + this.artDir * 0.22 * u; // drifting round toward their front as they come
        shot.dist = 1080 - 120 * push;
        shot.elev = 0.06 + 0.1 * u;
        tilt = this.artDir * 0.14;
      } else {
        const want = this.artYaw + wrap(this.faceYaw(this.rigs[this.artBy]) + this.artDir * 0.6 - this.artYaw);
        this.artYaw += (want - this.artYaw) * (1 - Math.exp(-8 * real));
        shot.yaw = this.artYaw + this.artDir * 0.1 * push;
      }
      // Blend from the shot we left to the close one, and back, on a smooth curve.
      const hold = this.artHold;
      const k = this.artBlend * this.artBlend * (3 - 2 * this.artBlend);
      this.focus.lerpVectors(hold.focus, shot.focus, k);
      this.camDist = hold.dist + (shot.dist - hold.dist) * k;
      this.camElev = hold.elev + (shot.elev - hold.elev) * k;
      this.camYaw = hold.yaw + (shot.yaw - hold.yaw) * k;
      this.roll = tilt * k;
      fx = this.focus.x;
      fy = this.focus.y;
      fz = this.focus.z;
      dist = this.camDist;
      elev = this.camElev;
      yaw = this.camYaw;
    } else if (this.ultCine > 0) {
      // Low hero shot of whoever is about to strike, three-quarter on.
      const f = d.fighters[this.ultBy];
      fx = f.x - HALF;
      fz = HALF - f.y;
      fy = 120;
      dist = 860;
      elev = 0.2;
      // Use the way the figure is actually standing: the world is frozen during the cut-in.
      // Where the face is actually pointing: the body, plus the turn of the shoulders and head.
      const shown = this.rigs[this.ultBy];
      const facing = (shown.face ?? f.facing) + shown.pose.twist * 1.5;
      const q1 = nearest(facing + Math.PI / 2 + 0.9);
      const q2 = nearest(facing + Math.PI / 2 - 0.9);
      yaw = Math.abs(q1 - this.camYaw) <= Math.abs(q2 - this.camYaw) ? q1 : q2;
      rate = yawRate = 12;
    } else if (midCam && stage === 'strike') {
      // The blade arriving: close on the blow, from just under it and side-on to the way they are sent.
      fx = this.midAt.x;
      fy = this.midAt.y;
      fz = this.midAt.z;
      dist = 470;
      elev = -0.3;
      yaw = nearest(this.midLine + Math.PI / 2 - 0.45);
      this.roll = 0.3;
      rate = 20;
    } else if (midCam && shB && shV) {
      const v = shV;
      const aim = stage === 'aim';
      if (stage === 'track') {
        // Going up with them, from underneath and a little behind.
        fx = v.x - HALF;
        fz = HALF - v.y;
        fy = v.z * 0.8 + 90;
        dist = 950 + v.z * 0.35;
        elev = -0.22;
        yaw = this.camYaw;
        rate = 11;
      } else {
        // Behind the one gathering, low over a shoulder, looking up past them at the one in the
        // air. It stays there through the leap: they go up out of the frame's corner at the target.
        const deep = aim ? clamp(shB.t / shB.dur, 0, 1) : shB.travelling ? 1 : clamp((shB.t - (shB.rt.fw ?? FOLLOW_WATCH)) / (shB.rt.fc ?? FOLLOW_CROUCH), 0, 1);
        const bx = !aim && shB.travelling ? shB.x0 : shB.x;
        const by = !aim && shB.travelling ? shB.y0 : shB.y;
        let ux = v.x - bx;
        let uy = v.y - by;
        const ul = Math.sqrt(ux * ux + uy * uy);
        if (ul < 30) {
          ux = Math.cos(shB.heading);
          uy = Math.sin(shB.heading);
        } else {
          ux /= ul;
          uy /= ul;
        }
        // Not square on to their back: round to one side, so the frame has their back quarter, shoulder and blade.
        // For a shot it is higher and closer in behind: over the upper shoulder, down the line of the aim.
        const back = aim ? 400 - 40 * deep : 300 - 40 * deep;
        const side = aim ? 150 : 270 - 30 * deep;
        // In the renderer's ground plane the line to them is (ux, -uy); (uy, ux) is square to it.
        const cx = bx - HALF - ux * back + uy * side;
        const cz = HALF - by + uy * back + ux * side;
        const cy = aim ? 215 : 120;
        // Aim a little way up the line from their head to the target: both stay in the tall frame.
        const t = aim ? 0.5 : 0.14;
        // and off to the far side of them, which leaves the fighter in the near bottom corner.
        fx = bx - HALF + (v.x - bx) * t - uy * 45;
        fz = HALF - by - (v.y - by) * t - ux * 45;
        fy = 150 + (v.z - 150) * t;
        const hx = cx - fx;
        const hz = cz - fz;
        const flat = Math.sqrt(hx * hx + hz * hz);
        dist = Math.sqrt(flat * flat + (cy - fy) ** 2);
        elev = Math.atan2(cy - fy, flat);
        yaw = nearest(Math.atan2(hx, hz));
        this.roll = aim ? -0.08 : -0.22;
        // The shot is swung round to, not cut to: quick, but a move.
        rate = aim ? 6.5 : 9;
        yawRate = aim ? 6.5 : 9;
      }
    } else if (batCam && this.dashShot) {
      // The dash. First from behind the one on the mark, low and off one shoulder, looking down the
      // lane at the one falling into it; the lens stays put as they go, so the run is seen as
      // ground covered. Then a cut to the place they meet, level with the blade and side-on.
      const o = d.fighters[1 - this.batBy];
      const ux = Math.sin(this.dashLine);
      const uy = -Math.cos(this.dashLine);
      if (this.dashStrike) {
        fx = this.dashAt.x - HALF;
        fz = HALF - this.dashAt.y;
        fy = 120;
        dist = 660;
        elev = 0.13;
        yaw = nearest(this.dashLine - Math.PI / 2 + 0.42); // the same side as the shoulder shot, and a little ahead of them: the dasher comes in face on
        this.roll = 0.1;
        rate = yawRate = 20;
      } else {
        const bx = this.dashFrom.x;
        const by = this.dashFrom.y;
        // They set off from the outside of the one falling, so the lens behind them is nearer the
        // trees still: it comes in closer rather than stand among them.
        let back = 500;
        let cx = 0;
        let cz = 0;
        for (; ; back -= 60) {
          cx = bx - HALF - ux * back + uy * 250;
          cz = HALF - by + uy * back + ux * 250;
          if (back <= 260 || cx * cx + cz * cz < (RADIUS + 30) ** 2) break;
        }
        const cy = 170;
        fx = bx - HALF + (o.x - bx) * 0.45 - uy * 30;
        fz = HALF - by - (o.y - by) * 0.45 - ux * 30;
        fy = 150 + (o.z - 150) * 0.45;
        const hx = cx - fx;
        const hz = cz - fz;
        const flat = Math.sqrt(hx * hx + hz * hz);
        dist = Math.sqrt(flat * flat + (cy - fy) ** 2);
        elev = Math.atan2(cy - fy, flat);
        yaw = nearest(Math.atan2(hx, hz));
        this.roll = -0.1;
        rate = yawRate = 8;
      }
    } else if (batCam) {
      // From the grass, close in under the batter and looking steeply up: the batter fills
      // one bottom corner of the frame and whoever is coming down hangs in the sky across
      // from them. A wide lens this close stretches everything toward the corners.
      const b = d.fighters[this.batBy];
      const o = d.fighters[1 - this.batBy];
      const swung = b.travelling || b.resolved;
      const line = Math.atan2(o.x - b.x, -(o.y - b.y));
      // Always from the batter's right, which is the way the wind-up turns their chest: from
      // the other side the shot is of their back.
      const first = true;
      yaw = nearest(line + Math.PI / 2 - 0.35);
      // Look past the batter, up and toward the side the other one is on, which pushes the batter into the opposite corner.
      const side = first ? -1 : 1;
      const across = swung ? 30 : 80;
      dist = swung ? 330 : 450 - 50 * Math.min(1, this.batT / 0.9);
      fx = b.x - HALF + Math.cos(yaw) * side * across;
      fz = HALF - b.y - Math.sin(yaw) * side * across;
      fy = swung ? 190 : 245;
      // Tipped well over, so the line from the batter up to the one falling runs corner to corner.
      this.roll += (side * -0.42 - this.roll) * (1 - Math.exp(-10 * real));
      // The lens itself sits just off the ground.
      elev = -Math.asin(clamp((fy - 48) / dist, 0, 0.9));
      rate = swung ? 20 : 9;
      yawRate = 8;
    } else if (lowCam) {
      // Air combo: the camera drops to the grass, looks up at the pair against the sky
      // and circles them for as long as the juggle lasts. It keeps turning through
      // hit-stop, so each frozen cut is seen from a moving point of view.
      // Remember who is being juggled: once they are spiked and skipping across the grass they
      // are no longer the higher fighter, and the shot must stay with them, not the one falling.
      const vi = d.fighters.findIndex((f) => f.state === 'air' || f.state === 'spiked');
      if (vi >= 0) this.lowVictim = vi as Side;
      const v = d.fighters[this.lowVictim];
      const o = d.fighters[1 - this.lowVictim];
      const flatGap = Math.sqrt((v.x - o.x) ** 2 + (v.y - o.y) ** 2);
      const tallGap = Math.abs(v.z - o.z);
      // On the last blow the loser is flung clear; stay with them and let the winner leave the frame.
      const wv = finishAloft ? 0.9 : 0.6;
      if (finishAloft && loser) this.lowVictim = (1 - d.winner!) as Side;
      fx = v.x * wv + o.x * (1 - wv) - HALF;
      fz = HALF - (v.y * wv + o.y * (1 - wv));
      fy = v.z * wv + o.z * (1 - wv) + 100;
      const eye = 110 + fy * 0.33; // the lens rises with them, so the shot looks up at an angle, not straight up
      // Stand well off to the side, further out as they climb, and back off as far as it takes
      // to hold both in frame when the spike pulls them apart.
      // The frame is tall and narrow, so a sideways gap needs more room than a vertical one.
      const back = finishAloft
        ? Math.max(1000, fy * 1.3) // close on the fall, not stretched to hold a winner who is far behind
        : Math.max(900, fy * 1.15, (flatGap * 0.5 + 230) / 0.2, (tallGap * 0.5 + 230) / 0.36);
      elev = -Math.atan2(fy - eye, back);
      dist = Math.sqrt(back * back + (fy - eye) ** 2);
      // The orbit eases in, then holds a steady pace.
      // The orbit slows right down for the finish, so the slow motion is not undone by a spinning camera.
      yaw = this.camYaw + (real * (finishAloft ? 0.4 : 1.15) * smooth(this.lowT / 0.4)) / Math.max(1e-6, 1 - Math.exp(-yawRate * real));
      rate = v.state === 'spiked' || finishAloft ? 22 : 12; // stay on the fighters, tighter still on the way down...
      shape = 4.5; // ...but sink to the low angle over about half a second, not in a snap
    } else if (this.sinceKill >= 0 && d.winner !== null) {
      const w = d.fighters[d.winner];
      const l = d.fighters[1 - d.winner];
      if (this.sinceKill < 1.6 || !l.landed) {
        // The last blow, on the ground: come down off the overhead view to a low shot from
        // the side, mostly on the one who has been hit, and creep in while turning slowly.
        const gap = Math.sqrt((l.x - w.x) ** 2 + (l.y - w.y) ** 2);
        fx = l.x * 0.72 + w.x * 0.28 - HALF;
        fz = HALF - (l.y * 0.72 + w.y * 0.28);
        fy = 90 + l.z * 0.7;
        dist = clamp(950 + gap * 0.8, 1050, 2200) * (1 - 0.14 * smooth(Math.min(1, this.sinceKill / 1.6)));
        elev = 0.24;
        yaw = this.camYaw + (real * 0.45) / Math.max(1e-6, 1 - Math.exp(-yawRate * real));
        rate = 10;
        shape = 5;
      } else {
        // The winner's shot, in the same style as an art's close-up: the lens comes down and in,
        // and everything off the winner goes soft.
        this.winK = Math.min(1, this.winK + real / 1.1);
        const k = smooth(this.winK);
        fx = w.x - HALF;
        fz = HALF - w.y;
        fy = 110 + w.z + 25 * k;
        dist = 1250 - 370 * k;
        elev = 0.3 - 0.15 * k;
        yaw = this.camYaw + (real * 0.35) / Math.max(1e-6, 1 - Math.exp(-yawRate * real)); // steady orbit
        rate = 3;
      }
    } else {
      // Follow faster while someone is being thrown across the clearing, and just after an air combo.
      const thrown = d.fighters.some((f) => f.state === 'launched' || f.state === 'spiked' || f.state === 'ult');
      rate = Math.max(thrown ? 9 : 2.6, 2.6 + 10 * this.catchUp);
      fx = (ax + bx) / 2;
      fz = (az + bz) / 2;
      // Spread of the pair across and into the frame, for the camera's own direction.
      const cs = Math.cos(this.camYaw);
      const sn = Math.sin(this.camYaw);
      const dx = bx - ax;
      const dz = bz - az;
      const across = Math.abs(dx * cs - dz * sn);
      const into = Math.abs(dx * sn + dz * cs);
      // When someone is in the air, drop the camera toward the horizon so the height
      // reads as height, and make room above for it.
      const top = Math.max(a.z, b.z);
      elev = mix(ELEV, 0.6, clamp(top / 240, 0, 1));
      fy = 70 + top * 0.5;
      dist = Math.max(2300, (across * 0.5 + 300) / TAN_H, (into * 0.5 * Math.sin(elev) + 420 + top * 0.7) / TAN_V);
      if (!this.vs.on || this.vs.t >= VS_HOLD) this.intro = Math.max(0, this.intro - real / 1.8);
      const e = this.intro * this.intro;
      elev -= e * 0.45;
      dist *= 1 - e * 0.35;
      yaw += e * 0.7;
    }

    // ?wide=4200 (a distance) and ?low=0.3 (a tilt) stand the camera back to look at the place itself.
    if (this.wideView > 0) {
      fx = fz = 0;
      fy = Number(new URLSearchParams(location.search).get('up') ?? 160);
      dist = this.wideView;
      elev = this.wideTilt;
    }
    if (art) {
      // Set directly above: nothing eases during a cut-in.
    } else if (!this.camReady) {
      this.focus.set(fx, fy, fz);
      this.camDist = dist;
      this.camElev = elev;
      this.camYaw = yaw;
      this.camReady = true;
    } else {
      const k = 1 - Math.exp(-rate * real);
      this.focus.x += (fx - this.focus.x) * k;
      this.focus.y += (fy - this.focus.y) * k;
      this.focus.z += (fz - this.focus.z) * k;
      const ks = shape > 0 ? 1 - Math.exp(-shape * real) : k;
      this.camDist += (dist - this.camDist) * ks;
      this.camElev += (elev - this.camElev) * ks;
      this.camYaw += (yaw - this.camYaw) * (1 - Math.exp(-yawRate * real));
    }

    this.kick *= Math.exp(-7 * real);
    this.shake *= Math.exp(-9 * real);
    this.blastHeat *= Math.exp(-2.2 * real);
    TILE_TIME.value = this.clock;
    const sx = this.shake > 0.3 ? this.rng.range(-1, 1) * this.shake : 0;
    const sy = this.shake > 0.3 ? this.rng.range(-1, 1) * this.shake : 0;
    const dd = this.camDist * (1 - this.kick);
    const ce = Math.cos(this.camElev);
    this.camera.position.set(
      this.focus.x + Math.sin(this.camYaw) * ce * dd + sx,
      this.focus.y + Math.sin(this.camElev) * dd + sy,
      this.focus.z + Math.cos(this.camYaw) * ce * dd,
    );
    if (this.ultCine > 0 || lowCam || batCam || midCam || art) {
      // Keep the low shots inside the ring so no one in the crowd blocks them.
      const r = Math.sqrt(this.camera.position.x ** 2 + this.camera.position.z ** 2);
      const lim = batCam && this.dashShot ? RADIUS + 40 : lowCam || batCam || midCam || art ? RADIUS + 260 : RADIUS - 20;
      if (r > lim) {
        this.camera.position.x *= lim / r;
        this.camera.position.z *= lim / r;
      }
      this.camera.position.y = Math.max(45, this.camera.position.y);
    }
    this.camera.lookAt(this.focus.x + sx, this.focus.y + sy, this.focus.z);
    this.scenery.lensDistance = this.camera.position.distanceTo(this.focus); // whatever of the scenery is nearer than the fight is cleared from in front of it
    if (art) this.clearView(d);
    else if (this.camera.near !== NEAR) {
      this.camera.near = NEAR;
      this.camera.updateProjectionMatrix();
    }
    // A few degrees of roll on each air cut, settling back level.
    if (!art && !batCam && !(midCam && stage !== 'track')) this.roll *= Math.exp(-(this.catchUp > 0.6 ? 16 : 6) * real);
    if (Math.abs(this.roll) > 0.002) this.camera.rotateZ(this.roll);

    // The tilt-shift. Every close shot has it: the art cut-ins, the swing that ends a juggle,
    // the midair followup, the shot at someone in the air. The sharp band runs through whoever
    // the shot is about: on the cut-in's usual slant for one fighter, and along the line from
    // one to the other when the shot holds both, so neither is lost in the blur.
    const cine = batCam || (midCam && stage !== 'track');
    this.cineK += ((cine ? 1 : 0) - this.cineK) * (1 - Math.exp(-(cine ? 9 : 7) * real));
    if (!cine && this.cineK < 0.01) this.cineK = 0;
    const won = this.winK > 0 && d.winner !== null;
    const amt = Math.max(this.artKNow, this.cineK * 0.9, won ? smooth(this.winK) * 0.9 : 0);
    const u = this.tiltPass.uniforms;
    this.tiltPass.enabled = amt > 0.01;
    if (amt <= 0.01) {
      this.tiltOpen = 1;
      this.tiltShut = false;
    }
    if (amt > 0.01) {
      this.camera.updateMatrixWorld();
      const uv = (f: DuelFighter, out: THREE.Vector3) => {
        out.set(f.x - HALF, Math.max(0, f.z) + 95, HALF - f.y).project(this.camera);
        return out.set(out.x * 0.5 + 0.5, out.y * 0.5 + 0.5, out.z);
      };
      let ax = 0.5;
      let ay = 0.53;
      let dx = 0.966;
      let dy = -0.258;
      let half = 0.15;
      const two = !won && (this.cineK > this.artKNow || (this.artKNow > 0 && this.artDuo));
      if (two) {
        const a = uv(d.fighters[0], this.tmpV);
        const b = uv(d.fighters[1], this.tmpV2);
        const ok = a.z < 1 && b.z < 1; // both in front of the lens
        const ex = (b.x - a.x) * 0.5625;
        const ey = b.y - a.y;
        const el = Math.sqrt(ex * ex + ey * ey);
        if (ok && el > 0.1) {
          ax = clamp((a.x + b.x) / 2, 0.1, 0.9);
          ay = clamp((a.y + b.y) / 2, 0.1, 0.9);
          dx = ex / el;
          dy = ey / el;
          if (dx < 0) {
            dx = -dx; // one line, whichever end it is named from: no flipping as they pass each other
            dy = -dy;
          }
          half = 0.17;
        } else if (ok) {
          ax = clamp((a.x + b.x) / 2, 0.1, 0.9);
          ay = clamp((a.y + b.y) / 2, 0.1, 0.9);
        }
      } else if (this.artKNow > 0 || won) {
        const a = uv(d.fighters[won ? d.winner! : this.artBy], this.tmpV);
        if (a.z < 1) ay = clamp(a.y, 0.3, 0.7);
      }
      // Eased, so the band slides to its place; set outright when the effect is only just starting.
      const e = amt < 0.06 ? 1 : 1 - Math.exp(-10 * real);
      // The band is a line, so either end names it: take the one nearer where it is now.
      if (dx * this.tiltAlong.x + dy * this.tiltAlong.y < 0) {
        dx = -dx;
        dy = -dy;
      }
      // The slant is never seen turning. When it has to change by more than a little, the soft
      // edges close up fast, the band takes its new slant while nothing shows, and they open again.
      const off = Math.abs(dx * this.tiltAlong.y - dy * this.tiltAlong.x); // sine of the angle between them
      if (e < 1 && off > 0.2) this.tiltShut = true;
      if (this.tiltShut) {
        this.tiltOpen *= Math.exp(-34 * real);
        if (this.tiltOpen < 0.05) {
          this.tiltShut = false;
          this.tiltAlong.set(dx, dy);
          this.tiltAt.set(ax, ay);
        }
      } else {
        this.tiltOpen += (1 - this.tiltOpen) * (1 - Math.exp(-14 * real));
        this.tiltAlong.x += (dx - this.tiltAlong.x) * e;
        this.tiltAlong.y += (dy - this.tiltAlong.y) * e;
      }
      this.tiltAt.x += (ax - this.tiltAt.x) * e;
      this.tiltAt.y += (ay - this.tiltAt.y) * e;
      this.tiltAlong.normalize();
      u.amt.value = amt * this.tiltOpen;
      (u.at.value as THREE.Vector2).copy(this.tiltAt);
      (u.along.value as THREE.Vector2).copy(this.tiltAlong);
      u.band.value = half;
    }
  }
}
