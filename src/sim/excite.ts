/**
 * How good a fight is to watch, from its event log: used to pick which seeds to show.
 *
 * A fight scores well when it runs about a minute, the lead changes hands late, the winner
 * had to come from behind, it ends close and on an ultimate, and nothing in it drags.
 */
import { DT, MAX_HP, type DuelResult } from './duel';

export interface Excitement {
  /** 0 to 100. */
  score: number;
  /** Seconds. */
  length: number;
  leadChanges: number;
  /** When the lead last changed hands, as a fraction of the fight. */
  lastChange: number;
  /** How far behind the winner fell at worst. */
  deficit: number;
  winnerHp: number;
  /** The longest stretch in which nothing landed, in seconds. */
  quiet: number;
  /** Whether the last blow came while the winner's ultimate was still going. */
  ultFinish: boolean;
  ults: number;
}

const ACTION = new Set(['hit', 'parry', 'deflect', 'clash', 'sig', 'throw', 'crash', 'evade', 'break']);
/** How long after an ultimate starts a kill still counts as its doing. */
const ULT_WINDOW = 7;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function excitement(r: DuelResult): Excitement {
  const length = r.duration;
  const hp = [MAX_HP, MAX_HP];
  let leader = 0;
  let leadChanges = 0;
  let lastChange = 0;
  let deficit = 0;
  let quiet = 0;
  let prev = 0;
  let ults = 0;
  let lastUlt = -Infinity;
  for (const e of r.events) {
    const t = e.step * DT;
    if (ACTION.has(e.type)) {
      quiet = Math.max(quiet, t - prev);
      prev = t;
    }
    if (e.type === 'sig' && e.ult) {
      ults++;
      if (e.fighter === r.winner) lastUlt = t;
    }
    if (e.type === 'hit') hp[1 - e.attacker] = e.hp;
    else if (e.type === 'crash') hp[e.fighter] = e.hp;
    else continue;
    const diff = hp[0] - hp[1];
    const now = diff > 0 ? 1 : diff < 0 ? -1 : 0;
    if (now !== 0 && now !== leader) {
      if (leader !== 0) {
        leadChanges++;
        lastChange = t / length;
      }
      leader = now;
    }
    deficit = Math.max(deficit, r.winner === 0 ? -diff : diff);
  }
  const winnerHp = Math.max(0, r.finalHp[r.winner]);
  const ultFinish = length - lastUlt <= ULT_WINDOW;

  // Each part is 0 to 1; the weights add to 100.
  const parts =
    22 * clamp01(1 - Math.abs(length - 64) / 22) + // about a minute, and no shorter than 42 s
    20 * clamp01(1 - winnerHp / 60) + // a close finish
    16 * clamp01(deficit / 40) + // a comeback
    14 * clamp01((lastChange - 0.4) / 0.5) + // the lead still changing hands late
    8 * clamp01(leadChanges / 5) +
    12 * (ultFinish ? 1 : 0) +
    8 * clamp01((7 - quiet) / 3.5); // no dead air
  return { score: r.cause === 'timeout' ? parts * 0.5 : parts, length, leadChanges, lastChange, deficit, winnerHp, quiet, ultFinish, ults };
}
