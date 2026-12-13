/**
 * Seed browser and quick balance check.
 *
 *   npm run seeds -- --a emberline --b quickwater --n 20 --from 1
 *   npm run seeds -- --all --n 100
 */
import { runMatch } from '../src/sim/match';
import { ROSTER, findSword } from '../src/sim/roster';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const n = Number(opt('n', '20'));
const from = Number(opt('from', '1'));

if (flag('all')) {
  const wins = new Map<string, number>(ROSTER.map((s) => [s.id, 0]));
  const games = new Map<string, number>(ROSTER.map((s) => [s.id, 0]));
  let total = 0;
  let durSum = 0;
  let durMax = 0;
  let timeouts = 0;
  for (const a of ROSTER) {
    for (const b of ROSTER) {
      if (a === b) continue;
      for (let seed = from; seed < from + n; seed++) {
        const r = runMatch(seed, a, b);
        const w = r.winner === 0 ? a : b;
        wins.set(w.id, wins.get(w.id)! + 1);
        games.set(a.id, games.get(a.id)! + 1);
        games.set(b.id, games.get(b.id)! + 1);
        total++;
        durSum += r.duration;
        durMax = Math.max(durMax, r.duration);
        if (r.cause === 'timeout') timeouts++;
      }
    }
  }
  console.log(`${total} matches, avg ${(durSum / total).toFixed(1)}s, longest ${durMax.toFixed(1)}s, timeouts ${timeouts}`);
  console.table(
    ROSTER.map((s) => ({
      sword: s.name,
      growth: s.growth,
      games: games.get(s.id),
      'win %': Number(((100 * wins.get(s.id)!) / games.get(s.id)!).toFixed(1)),
    })),
  );
} else {
  const a = findSword(opt('a', ROSTER[0].id));
  const b = findSword(opt('b', ROSTER[1].id));
  const rows = [];
  let aWins = 0;
  for (let seed = from; seed < from + n; seed++) {
    const r = runMatch(seed, a, b);
    if (r.winner === 0) aWins++;
    rows.push({
      seed,
      winner: r.winner === 0 ? a.name : b.name,
      'duration s': Number(r.duration.toFixed(1)),
      hits: `${r.hits[0]}-${r.hits[1]}`,
      'lead changes': r.leadChanges,
      'winner hp left': Number(Math.max(r.finalHp[0], r.finalHp[1]).toFixed(1)),
      parries: r.events.filter((e) => e.type === 'parry').length,
    });
  }
  console.log(`${a.name} vs ${b.name}`);
  console.table(rows);
  console.log(`${a.name} won ${aWins}/${n}`);
}
