/**
 * Seed browser and balance check for the duel sim.
 *
 *   npm run duel-seeds -- --a emberline --b quickwater --n 20
 *   npm run duel-seeds -- --all --n 100
 *   npm run duel-seeds -- --best --n 40            the best fight of every pairing, ranked
 *   npm run duel-seeds -- --best --a emberline --b quickwater --n 200   the best seeds of one pairing
 */
import { runDuel } from '../src/sim/duel';
import { ROSTER, findSword } from '../src/sim/roster';
import { excitement } from '../src/sim/excite';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const n = Number(opt('n', '20'));
const from = Number(opt('from', '1'));

if (flag('best')) {
  // Which fights to show: every candidate is scored on how it plays out (src/sim/excite.ts).
  const one = args.includes('--a') || args.includes('--b');
  const pairs = one
    ? [[findSword(opt('a', ROSTER[0].id)), findSword(opt('b', ROSTER[1].id))] as const]
    : ROSTER.flatMap((a) => ROSTER.filter((b) => b !== a).map((b) => [a, b] as const));
  const found = [];
  for (const [a, b] of pairs) {
    const scored = [];
    for (let seed = from; seed < from + n; seed++) {
      const r = runDuel(seed, a, b);
      scored.push({ a, b, seed, r, x: excitement(r) });
    }
    scored.sort((p, q) => q.x.score - p.x.score);
    found.push(...scored.slice(0, one ? Number(opt('top', '15')) : 1));
  }
  found.sort((p, q) => q.x.score - p.x.score);
  console.table(
    found.slice(0, Number(opt('top', '30'))).map(({ a, b, seed, r, x }) => ({
      score: Math.round(x.score),
      fight: `${a.name} vs ${b.name}`,
      winner: r.winner === 0 ? a.name : b.name,
      's': Math.round(x.length),
      'winner hp': Math.round(x.winnerHp),
      'was behind by': Math.round(x.deficit),
      'lead changes': x.leadChanges,
      'last change %': Math.round(x.lastChange * 100),
      'ult finish': x.ultFinish ? 'yes' : '',
      url: `?seed=${seed}&a=${a.id}&b=${b.id}`,
    })),
  );
} else if (flag('all')) {
  const wins = new Map<string, number>(ROSTER.map((s) => [s.id, 0]));
  const games = new Map<string, number>(ROSTER.map((s) => [s.id, 0]));
  const totals: Record<string, number> = {};
  let total = 0;
  let durSum = 0;
  let durMax = 0;
  let durMin = Infinity;
  let timeouts = 0;
  for (const a of ROSTER) {
    for (const b of ROSTER) {
      if (a === b) continue;
      for (let seed = from; seed < from + n; seed++) {
        const r = runDuel(seed, a, b);
        const w = r.winner === 0 ? a : b;
        wins.set(w.id, wins.get(w.id)! + 1);
        games.set(a.id, games.get(a.id)! + 1);
        games.set(b.id, games.get(b.id)! + 1);
        total++;
        durSum += r.duration;
        durMax = Math.max(durMax, r.duration);
        durMin = Math.min(durMin, r.duration);
        if (r.cause === 'timeout') timeouts++;
        for (const [k, v] of Object.entries(r.counts)) totals[k] = (totals[k] ?? 0) + v;
      }
    }
  }
  console.log(`${total} duels, avg ${(durSum / total).toFixed(1)}s, shortest ${durMin.toFixed(1)}s, longest ${durMax.toFixed(1)}s, timeouts ${timeouts}`);
  console.log('events per duel:', Object.entries(totals).map(([k, v]) => `${k} ${(v / total).toFixed(1)}`).join(', '));
  console.table(
    ROSTER.map((s) => ({
      sword: s.name,
      growth: s.growth,
      'win %': Number(((100 * wins.get(s.id)!) / games.get(s.id)!).toFixed(1)),
    })),
  );
} else {
  const a = findSword(opt('a', ROSTER[0].id));
  const b = findSword(opt('b', ROSTER[1].id));
  const rows = [];
  let aWins = 0;
  for (let seed = from; seed < from + n; seed++) {
    const r = runDuel(seed, a, b);
    if (r.winner === 0) aWins++;
    rows.push({
      seed,
      winner: r.winner === 0 ? a.name : b.name,
      'duration s': Number(r.duration.toFixed(1)),
      hits: `${r.hits[0]}-${r.hits[1]}`,
      'lead changes': r.leadChanges,
      'winner hp': Number(Math.max(r.finalHp[0], r.finalHp[1]).toFixed(0)),
      ults: r.counts.ult_start ?? 0,
      parries: r.counts.parry ?? 0,
      dodges: r.counts.dodge ?? 0,
      clashes: r.counts.clash ?? 0,
    });
  }
  console.log(`${a.name} vs ${b.name}`);
  console.table(rows);
  console.log(`${a.name} won ${aWins}/${n}`);
}
