/**
 * Where to find every effect: for each kind of thing that can happen in a fight, the
 * earliest fight and moment it happens in. The fight page reads the list and offers it
 * as a menu, so any effect can be put on screen and looped without waiting for it.
 *
 *   npm run vfx-index            writes public/vfx-index.json
 */
import { writeFileSync } from 'node:fs';
import { DT, Duel, type DuelEvent } from '../src/sim/duel';
import { ROSTER } from '../src/sim/roster';

interface Found { key: string; seed: number; a: string; b: string; t: number }
const found = new Map<string, Found>();

/** What to call an event: its kind, and whatever tells one variety of it from another. */
function keyOf(e: DuelEvent): string {
  const r = e as unknown as Record<string, unknown>;
  const parts: string[] = [e.type];
  for (const k of ['move', 'kind', 'name', 'stage', 'tier', 'cause', 'mod']) {
    const v = r[k];
    if (typeof v === 'string' || typeof v === 'number') parts.push(String(v));
  }
  for (const k of ['air', 'flight', 'ult', 'bounce', 'crit', 'heavy']) if (r[k] === true) parts.push(k);
  return parts.join(' · ');
}

let fights = 0;
for (let seed = 1; seed <= 2; seed++) {
  for (const a of ROSTER) {
    for (const b of ROSTER) {
      if (a === b) continue;
      const duel = new Duel(seed, [a, b], [[], []], [1, 1], true, undefined);
      let cursor = 0;
      while (duel.endStep === null && duel.time < 120) {
        duel.step();
        for (; cursor < duel.events.length; cursor++) {
          const e = duel.events[cursor];
          const t = e.step * DT;
          if (t < 1.2) continue;
          const key = keyOf(e);
          const was = found.get(key);
          if (!was || t < was.t) found.set(key, { key, seed, a: a.id, b: b.id, t: Math.round(t * 100) / 100 });
        }
      }
      fights++;
    }
  }
}
const list = [...found.values()].sort((p, q) => p.key.localeCompare(q.key));
writeFileSync('public/vfx-index.json', JSON.stringify(list));
console.log(`${fights} fights, ${list.length} kinds of moment`);
console.log([...new Set(list.map((q) => q.key.split(' · ')[0]))].join(', '));
