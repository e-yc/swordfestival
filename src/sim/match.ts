/**
 * Deterministic match simulation. No rendering imports, no Math.random,
 * no wall-clock time: the outcome is a pure function of (seed, swordA, swordB).
 *
 * Coordinates: arena is [0, ARENA] x [0, ARENA], y up. Angles in radians.
 */
import { Rng, hashString } from './rng';

export const DT = 1 / 120;
export const ARENA = 1000;
export const FIGHTER_R = 62;
export const BLADE_HALF_WIDTH = 8;
export const MAX_HP = 100;

const CRUISE_SPEED = 430; // fighters relax toward this speed
const CRUISE_RELAX = 2.5; // per second
const TURN_BASE = 1.0; // rad/s the heading turns toward the opponent
const TURN_IDLE = 2.5; // extra rad/s per second without a hit, so no fight stalls
const TURN_IDLE_AFTER = 1; // seconds without a hit before the extra turn kicks in
const TURN_MAX = 6;
const WALL_DEFLECT = 0.25; // max random rotation on a wall bounce, radians
const HIT_IFRAMES = 0.35; // seconds a fighter cannot be hit again
const PARRY_LOCK = 0.2; // seconds a parried blade cannot parry or hit
const PARRY_PUSH = 260;
const KNOCKBACK = 300;
const RAMP_START = 25; // seconds; damage ramps after this
const RAMP_RATE = 0.5; // extra damage multiplier per second past RAMP_START
const MAX_TIME = 60; // hard stop; higher HP wins
const SPIN_CAP = 15;
const REACH_CAP = 380;

const GROW_EDGE = 1.5;
const GROW_SPIN = 0.6;
const GROW_REACH = 16;
const GROW_HEAL = 6;
const GROW_STUN = 0.7; // seconds the struck fighter's blade stops spinning
const GROW_TEMPERED = 1.8; // edge gained when the wielder is struck

export type GrowthTrait = 'edge' | 'spin' | 'reach' | 'heal' | 'stun' | 'tempered';

export interface SwordDef {
  id: string;
  name: string;
  /** The fighter's colour, 0xRRGGBB. Data only; the sim never reads it. */
  color: number;
  /** Blade length in arena units. */
  reach: number;
  /** Knockback dealt, body mass, and resistance to being pushed in a parry. */
  weight: number;
  /** Rotation speed, radians per second. */
  spin: number;
  /** Damage per hit. */
  edge: number;
  growth: GrowthTrait;
}

export interface FighterState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spinDir: 1 | -1;
  hp: number;
  iframes: number;
  parryLock: number;
  stun: number;
  bonusEdge: number;
  bonusSpin: number;
  bonusReach: number;
  hitsLanded: number;
}

export type Side = 0 | 1;

export type SimEvent =
  | { type: 'hit'; step: number; attacker: Side; damage: number; hp: number; x: number; y: number }
  | { type: 'parry'; step: number; x: number; y: number }
  | { type: 'growth'; step: number; fighter: Side; trait: GrowthTrait }
  | { type: 'death'; step: number; fighter: Side; winner: Side; cause: 'hp' | 'timeout' };

export interface Blade {
  bx: number;
  by: number;
  tx: number;
  ty: number;
}

export class Match {
  readonly fighters: [FighterState, FighterState];
  readonly events: SimEvent[] = [];
  stepCount = 0;
  winner: Side | null = null;
  /** Step on which the match was decided. */
  endStep: number | null = null;
  private readonly rng: Rng;
  private lastHitStep = 0;

  constructor(
    readonly seed: number,
    readonly swords: readonly [SwordDef, SwordDef],
  ) {
    this.rng = new Rng(hashString(`${swords[0].id}|${swords[1].id}`, seed >>> 0));
    const spawn = (x: number): FighterState => {
      const dir = this.rng.range(0, Math.PI * 2);
      return {
        x,
        y: ARENA / 2,
        vx: Math.cos(dir) * CRUISE_SPEED,
        vy: Math.sin(dir) * CRUISE_SPEED,
        angle: this.rng.range(0, Math.PI * 2),
        spinDir: this.rng.sign(),
        hp: MAX_HP,
        iframes: 0,
        parryLock: 0,
        stun: 0,
        bonusEdge: 0,
        bonusSpin: 0,
        bonusReach: 0,
        hitsLanded: 0,
      };
    };
    this.fighters = [spawn(ARENA * 0.25), spawn(ARENA * 0.75)];
  }

  get time(): number {
    return this.stepCount * DT;
  }

  reach(i: Side): number {
    return Math.min(REACH_CAP, this.swords[i].reach + this.fighters[i].bonusReach);
  }

  spin(i: Side): number {
    return Math.min(SPIN_CAP, this.swords[i].spin + this.fighters[i].bonusSpin);
  }

  edge(i: Side): number {
    return this.swords[i].edge + this.fighters[i].bonusEdge;
  }

  damageRamp(): number {
    const t = this.time;
    return t < RAMP_START ? 1 : 1 + (t - RAMP_START) * RAMP_RATE;
  }

  blade(i: Side): Blade {
    const f = this.fighters[i];
    const c = Math.cos(f.angle);
    const s = Math.sin(f.angle);
    const r0 = FIGHTER_R * 0.9;
    const r1 = FIGHTER_R + this.reach(i);
    return { bx: f.x + c * r0, by: f.y + s * r0, tx: f.x + c * r1, ty: f.y + s * r1 };
  }

  /** Advance one fixed timestep. After the match is decided, only the winner keeps moving. */
  step(): void {
    this.stepCount++;
    const [a, b] = this.fighters;
    const over = this.winner !== null;

    for (const i of [0, 1] as const) {
      if (over && i !== this.winner) continue;
      const f = this.fighters[i];
      const o = this.fighters[1 - i];
      if (!over) {
        const dx = o.x - f.x;
        const dy = o.y - f.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const v = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
        if (d > 1e-6 && v > 1e-6) {
          // Turn the heading toward the opponent without adding speed: accelerate
          // along the part of the opponent direction perpendicular to the velocity.
          // A central pull would let the pair settle into an orbit out of blade reach.
          const idle = (this.stepCount - this.lastHitStep) * DT;
          const rate = Math.min(TURN_MAX, TURN_BASE + TURN_IDLE * Math.max(0, idle - TURN_IDLE_AFTER));
          const ux = dx / d;
          const uy = dy / d;
          const along = (ux * f.vx + uy * f.vy) / v;
          f.vx += (ux - (along * f.vx) / v) * rate * v * DT;
          f.vy += (uy - (along * f.vy) / v) * rate * v * DT;
        }
      }
      const sp = Math.sqrt(f.vx * f.vx + f.vy * f.vy);
      if (sp > 1e-6) {
        const k = (sp + (CRUISE_SPEED - sp) * CRUISE_RELAX * DT) / sp;
        f.vx *= k;
        f.vy *= k;
      }
      f.x += f.vx * DT;
      f.y += f.vy * DT;
      this.bounceWalls(f);

      if (f.stun > 0) f.stun = Math.max(0, f.stun - DT);
      else f.angle += f.spinDir * this.spin(i) * DT;
      if (f.iframes > 0) f.iframes = Math.max(0, f.iframes - DT);
      if (f.parryLock > 0) f.parryLock = Math.max(0, f.parryLock - DT);
    }
    if (over) return;

    this.collideBodies(a, b);

    const blades = [this.blade(0), this.blade(1)] as const;

    // Parry: blades cross, both spins reverse, heavier blade shoves the lighter fighter.
    if (a.parryLock <= 0 && b.parryLock <= 0) {
      const c = segSeg(blades[0], blades[1]);
      const lim = BLADE_HALF_WIDTH * 2;
      if (c.d2 < lim * lim) {
        a.spinDir = a.spinDir === 1 ? -1 : 1;
        b.spinDir = b.spinDir === 1 ? -1 : 1;
        a.parryLock = b.parryLock = PARRY_LOCK;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const wa = this.swords[0].weight;
        const wb = this.swords[1].weight;
        const total = wa + wb;
        a.vx -= (dx / d) * PARRY_PUSH * (wb / total) * 2;
        a.vy -= (dy / d) * PARRY_PUSH * (wb / total) * 2;
        b.vx += (dx / d) * PARRY_PUSH * (wa / total) * 2;
        b.vy += (dy / d) * PARRY_PUSH * (wa / total) * 2;
        this.events.push({ type: 'parry', step: this.stepCount, x: c.x, y: c.y });
      }
    }

    // Hits. Both sides resolve in the same step so a trade is possible.
    const ramp = this.damageRamp();
    for (const i of [0, 1] as const) {
      const j = (1 - i) as Side;
      const att = this.fighters[i];
      const def = this.fighters[j];
      if (def.iframes > 0 || att.parryLock > 0) continue;
      const bl = blades[i];
      const p = closestOnSeg(def.x, def.y, bl.bx, bl.by, bl.tx, bl.ty);
      const lim = FIGHTER_R + BLADE_HALF_WIDTH;
      if (p.d2 >= lim * lim) continue;

      const damage = this.edge(i) * ramp;
      def.hp -= damage;
      def.iframes = HIT_IFRAMES;
      att.hitsLanded++;
      this.lastHitStep = this.stepCount;
      const dx = def.x - att.x;
      const dy = def.y - att.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const kb = (KNOCKBACK * this.swords[i].weight) / this.swords[j].weight;
      def.vx += (dx / d) * kb;
      def.vy += (dy / d) * kb;
      this.events.push({ type: 'hit', step: this.stepCount, attacker: i, damage, hp: def.hp, x: p.x, y: p.y });

      const trait = this.swords[i].growth;
      if (trait === 'edge') att.bonusEdge += GROW_EDGE;
      else if (trait === 'spin') att.bonusSpin += GROW_SPIN;
      else if (trait === 'reach') att.bonusReach += GROW_REACH;
      else if (trait === 'heal') att.hp = Math.min(MAX_HP, att.hp + GROW_HEAL);
      else if (trait === 'stun') def.stun = GROW_STUN;
      if (trait !== 'tempered') this.events.push({ type: 'growth', step: this.stepCount, fighter: i, trait });
      if (this.swords[j].growth === 'tempered') {
        def.bonusEdge += GROW_TEMPERED;
        this.events.push({ type: 'growth', step: this.stepCount, fighter: j, trait: 'tempered' });
      }
    }

    const dead0 = a.hp <= 0;
    const dead1 = b.hp <= 0;
    if (dead0 || dead1) {
      let winner: Side;
      if (dead0 && dead1) winner = a.hp === b.hp ? (this.rng.next() < 0.5 ? 0 : 1) : a.hp > b.hp ? 0 : 1;
      else winner = dead0 ? 1 : 0;
      this.finish(winner, 'hp');
    } else if (this.time >= MAX_TIME) {
      const winner: Side = a.hp === b.hp ? (this.rng.next() < 0.5 ? 0 : 1) : a.hp > b.hp ? 0 : 1;
      this.finish(winner, 'timeout');
    }
  }

  private finish(winner: Side, cause: 'hp' | 'timeout'): void {
    this.winner = winner;
    this.endStep = this.stepCount;
    this.events.push({ type: 'death', step: this.stepCount, fighter: (1 - winner) as Side, winner, cause });
  }

  private bounceWalls(f: FighterState): void {
    const lo = FIGHTER_R;
    const hi = ARENA - FIGHTER_R;
    if (f.x < lo) {
      f.x = lo;
      f.vx = Math.abs(f.vx);
      this.deflect(f, 1, 0);
    } else if (f.x > hi) {
      f.x = hi;
      f.vx = -Math.abs(f.vx);
      this.deflect(f, -1, 0);
    }
    if (f.y < lo) {
      f.y = lo;
      f.vy = Math.abs(f.vy);
      this.deflect(f, 0, 1);
    } else if (f.y > hi) {
      f.y = hi;
      f.vy = -Math.abs(f.vy);
      this.deflect(f, 0, -1);
    }
  }

  /** Rotate the outgoing velocity slightly; (nx, ny) is the inward wall normal. */
  private deflect(f: FighterState, nx: number, ny: number): void {
    const a = this.rng.range(-WALL_DEFLECT, WALL_DEFLECT);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const vx = f.vx * c - f.vy * s;
    const vy = f.vx * s + f.vy * c;
    f.vx = vx;
    f.vy = vy;
    const vn = f.vx * nx + f.vy * ny;
    if (vn < 0) {
      f.vx -= 2 * vn * nx;
      f.vy -= 2 * vn * ny;
    }
  }

  private collideBodies(a: FighterState, b: FighterState): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy;
    const min = FIGHTER_R * 2;
    if (d2 >= min * min || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    const push = (min - d) / 2;
    a.x -= nx * push;
    a.y -= ny * push;
    b.x += nx * push;
    b.y += ny * push;
    const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rel >= 0) return;
    const ma = this.swords[0].weight;
    const mb = this.swords[1].weight;
    const j = (-2 * rel) / (1 / ma + 1 / mb);
    a.vx -= (j / ma) * nx;
    a.vy -= (j / ma) * ny;
    b.vx += (j / mb) * nx;
    b.vy += (j / mb) * ny;
  }
}

export interface MatchResult {
  seed: number;
  winner: Side;
  cause: 'hp' | 'timeout';
  steps: number;
  duration: number;
  hits: [number, number];
  finalHp: [number, number];
  /** Times the HP lead changed hands. */
  leadChanges: number;
  events: SimEvent[];
}

/** Run a match to completion, headless. */
export function runMatch(seed: number, a: SwordDef, b: SwordDef): MatchResult {
  const m = new Match(seed, [a, b]);
  let leader = 0;
  let leadChanges = 0;
  while (m.winner === null) {
    m.step();
    const diff = m.fighters[0].hp - m.fighters[1].hp;
    const now = diff > 0 ? 1 : diff < 0 ? -1 : 0;
    if (now !== 0 && now !== leader) {
      if (leader !== 0) leadChanges++;
      leader = now;
    }
  }
  const last = m.events[m.events.length - 1];
  return {
    seed,
    winner: m.winner,
    cause: last.type === 'death' ? last.cause : 'hp',
    steps: m.stepCount,
    duration: m.time,
    hits: [m.fighters[0].hitsLanded, m.fighters[1].hitsLanded],
    finalHp: [m.fighters[0].hp, m.fighters[1].hp],
    leadChanges,
    events: m.events,
  };
}

// --- geometry ---------------------------------------------------------------

function closestOnSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t;
  const y = ay + dy * t;
  return { x, y, d2: (px - x) * (px - x) + (py - y) * (py - y) };
}

/** Squared distance between two blade segments and a representative contact point. */
function segSeg(p: Blade, q: Blade) {
  const d1x = p.tx - p.bx;
  const d1y = p.ty - p.by;
  const d2x = q.tx - q.bx;
  const d2y = q.ty - q.by;
  const denom = d1x * d2y - d1y * d2x;
  if (denom !== 0) {
    const s = ((q.bx - p.bx) * d2y - (q.by - p.by) * d2x) / denom;
    const u = ((q.bx - p.bx) * d1y - (q.by - p.by) * d1x) / denom;
    if (s >= 0 && s <= 1 && u >= 0 && u <= 1) return { d2: 0, x: p.bx + s * d1x, y: p.by + s * d1y };
  }
  let best = { d2: Infinity, x: 0, y: 0 };
  const tryPoint = (px: number, py: number, s: Blade) => {
    const c = closestOnSeg(px, py, s.bx, s.by, s.tx, s.ty);
    if (c.d2 < best.d2) best = { d2: c.d2, x: (px + c.x) / 2, y: (py + c.y) / 2 };
  };
  tryPoint(p.bx, p.by, q);
  tryPoint(p.tx, p.ty, q);
  tryPoint(q.bx, q.by, p);
  tryPoint(q.tx, q.ty, p);
  return best;
}
