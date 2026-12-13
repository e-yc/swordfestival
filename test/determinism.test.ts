import { describe, expect, it } from 'vitest';
import { Match, runMatch } from '../src/sim/match';
import { ROSTER } from '../src/sim/roster';

describe('simulation determinism', () => {
  it('produces an identical event log for the same seed and swords', () => {
    for (const seed of [1, 2, 3, 77, 4242]) {
      const a = runMatch(seed, ROSTER[0], ROSTER[1]);
      const b = runMatch(seed, ROSTER[0], ROSTER[1]);
      expect(JSON.stringify(b.events)).toBe(JSON.stringify(a.events));
      expect(b.finalHp).toEqual(a.finalHp);
      expect(b.steps).toBe(a.steps);
    }
  });

  it('produces identical per-step state', () => {
    const a = new Match(9, [ROSTER[2], ROSTER[4]]);
    const b = new Match(9, [ROSTER[2], ROSTER[4]]);
    for (let i = 0; i < 2000; i++) {
      a.step();
      b.step();
      expect(b.fighters).toEqual(a.fighters);
    }
  });

  it('differs across seeds and across matchups', () => {
    const base = JSON.stringify(runMatch(1, ROSTER[0], ROSTER[1]).events);
    expect(JSON.stringify(runMatch(2, ROSTER[0], ROSTER[1]).events)).not.toBe(base);
    expect(JSON.stringify(runMatch(1, ROSTER[0], ROSTER[2]).events)).not.toBe(base);
  });
});

describe('match rules', () => {
  it('every pairing ends with a winner, on time, with finite state', () => {
    // The bouncing prototype was only ever tuned for the first six swords.
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        if (i === j) continue;
        for (let seed = 1; seed <= 10; seed++) {
          const r = runMatch(seed, ROSTER[i], ROSTER[j]);
          expect(r.winner === 0 || r.winner === 1).toBe(true);
          expect(r.duration).toBeLessThanOrEqual(45);
          expect(Number.isFinite(r.finalHp[0]) && Number.isFinite(r.finalHp[1])).toBe(true);
          expect(r.events[r.events.length - 1].type).toBe('death');
        }
      }
    }
  });
});
