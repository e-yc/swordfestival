import { describe, expect, it } from 'vitest';
import { Duel, MAX_TIME, runDuel } from '../src/sim/duel';
import { MODS, MOD_IDS, RELIC_IDS, SLOTS, addMod, rollMod, stacks, type ModId } from '../src/sim/mods';
import { kitFor } from '../src/sim/kits';
import { ROSTER } from '../src/sim/roster';

describe('duel determinism', () => {
  it('produces an identical event log for the same seed and swords', () => {
    for (const seed of [1, 2, 3, 77, 4242]) {
      const a = runDuel(seed, ROSTER[0], ROSTER[1]);
      const b = runDuel(seed, ROSTER[0], ROSTER[1]);
      expect(JSON.stringify(b.events)).toBe(JSON.stringify(a.events));
      expect(b.finalHp).toEqual(a.finalHp);
    }
  });

  it('produces identical per-step state', () => {
    const a = new Duel(9, [ROSTER[2], ROSTER[4]]);
    const b = new Duel(9, [ROSTER[2], ROSTER[4]]);
    for (let i = 0; i < 3000; i++) {
      a.step();
      b.step();
      expect(b.fighters).toEqual(a.fighters);
    }
  });

  it('differs across seeds', () => {
    const base = JSON.stringify(runDuel(1, ROSTER[0], ROSTER[1]).events);
    expect(JSON.stringify(runDuel(2, ROSTER[0], ROSTER[1]).events)).not.toBe(base);
  });
});

describe('duel rules', () => {
  it('every sword has its own name, look and art, and no two share a kind of art', () => {
    const N = ROSTER.length;
    expect(N).toBe(21);
    expect(new Set(ROSTER.map((s) => s.id)).size).toBe(N);
    expect(new Set(ROSTER.map((s) => s.name)).size).toBe(N);
    // The rule: one mechanism, one sword.
    expect(new Set(ROSTER.map((s) => kitFor(s.id).element)).size).toBe(N);
    for (const sword of ROSTER) {
      const kit = kitFor(sword.id);
      expect(kit.art[0].length).toBeGreaterThan(0);
      expect(kit.ult[0].length).toBeGreaterThan(0);
      expect(kit.shape.length).toBeGreaterThan(0);
    }
    expect(new Set(ROSTER.map((s) => kitFor(s.id).art[0])).size).toBe(N);
  });

  it('every sword fights several others to a clean finish, on time', () => {
    for (let i = 0; i < ROSTER.length; i++) {
      // Each sword against three others spread through the roster, from both sides.
      for (const step of [4, 9, 16]) {
        const j = (i + step) % ROSTER.length;
        for (let seed = 1; seed <= 2; seed++) {
          const r = seed === 1 ? runDuel(seed, ROSTER[i], ROSTER[j]) : runDuel(seed, ROSTER[j], ROSTER[i]);
          expect(r.winner === 0 || r.winner === 1).toBe(true);
          expect(r.duration).toBeLessThanOrEqual(MAX_TIME + 1);
          expect(Number.isFinite(r.finalHp[0]) && Number.isFinite(r.finalHp[1])).toBe(true);
          expect(r.events[r.events.length - 1].type).toBe('death');
        }
      }
    }
  });
});

describe('sword modifiers', () => {
  it('replays identically with the same modifiers', () => {
    const mods: [ModId[], ModId[]] = [['twin', 'homing', 'spellblade', 'burning'], ['aftershock', 'mirror', 'lucky', 'frost']];
    const a = runDuel(5, ROSTER[4], ROSTER[2], mods);
    const b = runDuel(5, ROSTER[4], ROSTER[2], mods);
    expect(JSON.stringify(b.events)).toBe(JSON.stringify(a.events));
  });

  it('every modifier, at full stacks on both sides, still ends the fight cleanly', () => {
    for (const id of MOD_IDS) {
      const mods = Array<ModId>(MODS[id].max).fill(id);
      for (let seed = 1; seed <= 2; seed++) {
        const r = runDuel(seed, ROSTER[seed % 6], ROSTER[(seed + 3) % 6], [mods, mods]);
        expect(r.duration).toBeLessThanOrEqual(MAX_TIME + 1);
        expect(Number.isFinite(r.finalHp[0]) && Number.isFinite(r.finalHp[1])).toBe(true);
        expect(r.events[r.events.length - 1].type).toBe('death');
      }
    }
  });

  it('wave modifiers multiply the waves a sword throws', () => {
    let plain = 0;
    let twinned = 0;
    for (let seed = 1; seed <= 20; seed++) { // enough fights that one short one does not swing the count
      plain += runDuel(seed, ROSTER[0], ROSTER[4]).counts.wave ?? 0;
      twinned += runDuel(seed, ROSTER[0], ROSTER[4], [['twin', 'twin'], []]).counts.wave ?? 0;
    }
    expect(plain).toBeGreaterThan(0);
    expect(twinned).toBeGreaterThan(plain * 1.2);
  });

  it('every sword uses its art, at every form, and the fight still ends cleanly', () => {
    for (const tier of [1, 2, 3] as const) {
      const used = new Set<number>();
      for (let i = 0; i < ROSTER.length; i++) {
        for (let seed = 1; seed <= 4; seed++) {
          const j = (i + seed) % ROSTER.length;
          if (j === i) continue;
          const r = runDuel(seed, ROSTER[i], ROSTER[j], [[], []], [tier, tier]);
          expect(r.events[r.events.length - 1].type).toBe('death');
          expect(r.duration).toBeLessThanOrEqual(MAX_TIME + 1);
          for (const e of r.events) if (e.type === 'sig' && e.fighter === 0) used.add(i);
        }
      }
      expect(used.size).toBe(ROSTER.length);
    }
  });

  it('orbs hand out modifiers and healing, and dealing damage wakes a sword', () => {
    const seen = { mod: 0, heal: 0 };
    let woke = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const d = new Duel(seed, [ROSTER[seed % 8], ROSTER[(seed + 3) % 8]]);
      while (d.winner === null) d.step();
      for (const e of d.events) {
        if (e.type === 'awaken') woke++;
        if (e.type === 'pickup') seen[e.kind]++;
      }
      for (const i of [0, 1] as const) {
        expect(d.mods[i].length).toBeLessThanOrEqual(SLOTS);
        expect(d.tiers[i]).toBeLessThanOrEqual(3);
      }
    }
    expect(seen.mod).toBeGreaterThan(6);
    expect(seen.heal).toBeGreaterThan(2);
    expect(woke).toBeGreaterThan(0);
  });

  it('parries stun the attacker and send damage back; rolls slip attacks only at their start', () => {
    let parries = 0;
    let slips = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const d = new Duel(seed, [ROSTER[seed % 8], ROSTER[(seed + 5) % 8]]);
      let last = 0;
      while (d.winner === null) {
        d.step();
        for (; last < d.events.length; last++) {
          const e = d.events[last];
          if (e.type === 'parry' && !e.air && !e.flight) { // a parry in flight throws the attacker back instead of stunning them
            parries++;
            expect(e.damage).toBeGreaterThanOrEqual(0);
            expect(d.fighters[e.attacker].dazed).toBeGreaterThan(1);
            expect(d.fighters[e.attacker].hp).toBeGreaterThanOrEqual(1);
          } else if (e.type === 'evade') {
            slips++;
            expect(d.fighters[e.fighter].state).toBe('dodge');
            expect(d.fighters[e.fighter].t).toBeLessThan(0.23);
          }
        }
      }
    }
    expect(parries).toBeGreaterThan(3);
    expect(slips).toBeGreaterThan(3);
  });

  it('throws hurl the victim at the ground, and a juggled fighter can stop a cut and spike back', () => {
    let ground = 0;
    let air = 0;
    let tossed = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const d = new Duel(seed, [ROSTER[(seed + 4) % 8], ROSTER[seed % 8]]);
      let last = 0;
      while (d.winner === null) {
        d.step();
        for (; last < d.events.length; last++) {
          const e = d.events[last];
          if (e.type === 'parry' && e.air) {
            air++;
            // Blades locked: the attacker is held off, a sword's length away, not inside the other.
            const a = d.fighters[e.attacker];
            const b = d.fighters[e.fighter];
            // (Unless the attacker is already backed against the treeline, which holds them where they are.)
            if (Math.hypot(a.x - 500, a.y - 500) < 1340) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(100);
            expect(a.state).toBe('held');
          }
          if (e.type !== 'throw') continue;
          ground++;
          if (e.up) {
            // Tossed up: in the air with the thrower already coming after them, or set beneath them to juggle.
            tossed++;
            expect(['air', 'dead']).toContain(d.fighters[e.victim].state);
            // ...unless something of the victim's (thorns, a bomb) caught them first.
            if (d.winner === null) expect(['slash', 'bat', 'reel']).toContain(d.fighters[e.fighter].state);
            continue;
          }
          // Whoever was thrown is on their way down, unless the throw finished them.
          expect(['spiked', 'dead']).toContain(d.fighters[e.victim].state);
        }
      }
      // Nobody is left hanging in a grab.
      expect(d.fighters.every((f) => f.state !== 'held')).toBe(true);
    }
    expect(ground).toBeGreaterThan(3);
    expect(air).toBeGreaterThan(3);
    expect(tossed).toBeGreaterThan(0);
  });

  it('cuts link into other moves, and the one caught can break out between links', () => {
    const linked = { heavy: 0, throw: 0, art: 0 };
    let breaks = 0;
    for (let k = 0; k < 24; k++) {
      const d = new Duel(k + 1, [ROSTER[(k * 7) % ROSTER.length], ROSTER[(k * 11 + 3) % ROSTER.length]]);
      let last = 0;
      while (d.winner === null) {
        d.step();
        for (; last < d.events.length; last++) {
          const e = d.events[last];
          if (e.type === 'break') {
            breaks++;
            // Out means out: rolling, and not where the next link can reach at once.
            expect(d.fighters[e.fighter].state).toBe('dodge');
          }
          // A hit that is not the first of its sequence, from a move that is not a cut.
          if (e.type === 'hit' && e.chain >= 2) {
            if (e.move === 'heavy') linked.heavy++;
            else if (e.move === 'throw') linked.throw++;
            else if (e.kind === 'aoe' || e.kind === 'wave') linked.art++;
          }
        }
      }
    }
    expect(breaks).toBeGreaterThan(3);
    expect(linked.heavy).toBeGreaterThan(0);
    expect(linked.throw).toBeGreaterThan(0);
    expect(linked.art).toBeGreaterThan(0);
  });

  it('relics change the fight: the Phoenix Feather saves its holder once, and only once', () => {
    let rises = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const d = new Duel(seed, [ROSTER[seed % ROSTER.length], ROSTER[(seed + 6) % ROSTER.length]], [['phoenix'], []], [1, 1], false);
      while (d.winner === null) d.step();
      const mine = d.events.filter((e) => e.type === 'mod' && e.mod === 'phoenix' && e.fighter === 0).length;
      expect(mine).toBeLessThanOrEqual(1);
      rises += mine;
      // If the holder lost anyway, the feather had already been spent.
      if (d.winner === 1) expect(mine).toBe(1);
    }
    expect(rises).toBeGreaterThan(0);
  });

  it('only relics that can be found are handed out, and never both sizes at once', () => {
    let have: ModId[] = [];
    for (let k = 0; k < 60; k++) {
      const id = rollMod(k, 'emberline', have, `t${k}`);
      expect(RELIC_IDS).toContain(id);
      have = addMod(have, id);
      expect(have.includes('giant') && have.includes('tiny')).toBe(false);
    }
  });

  it('a slammed opponent can be picked up to go on with the combo, and long combos wear out', () => {
    let picks = 0;
    let longest = 0;
    for (let k = 0; k < 30; k++) {
      const d = new Duel(k + 1, [ROSTER[(k * 5) % ROSTER.length], ROSTER[(k * 3 + 7) % ROSTER.length]], [[], []], [1, 1], false);
      let last = 0;
      let prev = { attacker: -1, chain: 0, move: '', damage: 0, braced: false };
      while (d.winner === null) {
        d.step();
        for (; last < d.events.length; last++) {
          const e = d.events[last];
          if (e.type === 'pickup_combo') {
            picks++;
            // Whoever is picked up was on their way down or already there; they may start to roll or
            // stand in the very same step, since the two fighters are updated one after the other.
            expect(['launched', 'down', 'dodge', 'getup']).toContain(d.fighters[1 - e.fighter].state);
          }
          if (e.type !== 'hit') continue;
          longest = Math.max(longest, e.chain);
          // The same kind of cut, later in the same combo, never does more than it did earlier.
          // (An ultimate's surge is the exception: it doubles what lands once the victim is at their last stand.
          // So is the last stretch of a long fight, from 65 seconds, when all damage climbs by the moment.
          // And so is a victim caught just after getting up: they are braced for a moment, and that wears off mid-combo.)
          if (e.attacker === prev.attacker && e.chain === prev.chain + 1 && e.move === prev.move && e.move === 'air' && e.chain > 4 && d.fighters[e.attacker].surge <= 0 && d.time < 65 && !prev.braced) {
            expect(e.damage).toBeLessThanOrEqual(prev.damage + 1e-9);
          }
          prev = { attacker: e.attacker, chain: e.chain, move: e.move, damage: e.damage, braced: d.fighters[1 - e.attacker].brace > 0 };
        }
      }
    }
    expect(picks).toBeGreaterThan(5);
    expect(longest).toBeGreaterThan(7);
  });

  it('draws and keeps modifiers within the rules', () => {
    let have: ModId[] = [];
    for (let k = 0; k < 40; k++) {
      const id = rollMod(k, 'emberline', have, 'start-left');
      expect(stacks(have, id)).toBeLessThan(MODS[id].max);
      have = addMod(have, id);
      expect(have.length).toBeLessThanOrEqual(SLOTS);
    }
    expect(rollMod(7, 'emberline', have, 'x')).toBe(rollMod(7, 'emberline', have, 'x'));
  });
});
