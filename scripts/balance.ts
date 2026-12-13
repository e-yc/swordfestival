/**
 * Balance the roster by playing it against itself.
 *
 *   npx tsx scripts/balance.ts            seven rounds, then write src/sim/tune.ts
 *   npx tsx scripts/balance.ts --check    one round with the current factors, report only
 *
 * Each round every sword fights every other, from both sides, on several seeds: 320 fights
 * a sword, so a win rate is good to about three points. A sword that wins more than half
 * has its damage factor eased down, one that wins less has it eased up, by less each round.
 */
import { writeFileSync } from 'node:fs';
import { runDuel } from '../src/sim/duel';
import { ROSTER } from '../src/sim/roster';
import { TUNE } from '../src/sim/tune';

const check = process.argv.includes('--check');
const SEEDS = 8;

function round(seedBase: number): { rate: number[]; avg: number } {
  const wins = ROSTER.map(() => 0);
  const games = ROSTER.map(() => 0);
  let time = 0;
  let n = 0;
  ROSTER.forEach((a, i) => {
    for (let j = i + 1; j < ROSTER.length; j++) {
      const b = ROSTER[j];
      // From each side, so neither starting position is favoured.
      for (let k = 0; k < SEEDS * 2; k++) {
        const flip = k % 2 === 1;
        const seed = seedBase + k * 977 + i * 31 + j;
        const r = flip ? runDuel(seed, b, a) : runDuel(seed, a, b);
        const aWon = flip ? r.winner === 1 : r.winner === 0;
        wins[aWon ? i : j]++;
        games[i]++;
        games[j]++;
        time += r.duration;
        n++;
      }
    }
  });
  return { rate: wins.map((w, i) => w / games[i]), avg: time / n };
}

const report = (rate: number[], avg: number, label: string) => {
  const sorted = ROSTER.map((s, i) => ({ name: s.name, rate: rate[i] })).sort((x, y) => y.rate - x.rate);
  const spread = sorted.map((s) => `${s.name} ${(s.rate * 100).toFixed(0)}%`);
  console.log(`${label}: avg fight ${avg.toFixed(0)}s; strongest ${spread.slice(0, 4).join(', ')}; weakest ${spread.slice(-4).join(', ')}`);
  const within = rate.filter((r) => r >= 0.4 && r <= 0.6).length;
  console.log(`  ${within} of ${ROSTER.length} swords win between 40% and 60%`);
};

if (check) {
  const { rate, avg } = round(9000011);
  report(rate, avg, 'current');
  console.log('  ' + ROSTER.map((s, i) => `${s.name} ${(rate[i] * 100).toFixed(0)}`).join(', '));
} else {
  for (const s of ROSTER) TUNE[s.id] ??= 1;
  for (let it = 0; it < 7; it++) {
    const { rate, avg } = round(1 + it * 100003);
    report(rate, avg, `round ${it + 1}`);
    ROSTER.forEach((s, i) => {
      const r = Math.min(0.95, Math.max(0.05, rate[i]));
      TUNE[s.id] = Math.min(1.8, Math.max(0.55, TUNE[s.id] * Math.min(1.12, Math.max(0.9, (0.5 / r) ** (0.5 / (1 + it * 0.25))))));
    });
  }
  const lines = ROSTER.map((s) => `  ${JSON.stringify(s.id)}: ${TUNE[s.id].toFixed(3)},`).join('\n');
  writeFileSync(
    new URL('../src/sim/tune.ts', import.meta.url),
    `/**
 * Balance. Each sword's damage is scaled by a factor found by playing the roster against
 * itself (scripts/balance.ts) until every sword wins about half its fights. Generated;
 * rerun the script after changing how any sword plays.
 */
export const TUNE: Record<string, number> = {
${lines}
};
`,
  );
  const { rate, avg } = round(7000003);
  report(rate, avg, 'after, on fresh seeds');
}
