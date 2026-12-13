import { DT, Match, type SimEvent } from './sim/match';
import { ROSTER } from './sim/roster';
import { MatchRenderer } from './render/renderer';
import { MatchRenderer3D } from './render/renderer3d';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('stage');
const seedInput = $<HTMLInputElement>('seed');
const selA = $<HTMLSelectElement>('a');
const selB = $<HTMLSelectElement>('b');
const speedSel = $<HTMLSelectElement>('speed');
const autoplay = $<HTMLInputElement>('autoplay');
const pauseBtn = $<HTMLButtonElement>('pause');
const readout = $<HTMLPreElement>('readout');
const logEl = $<HTMLPreElement>('log');

for (const sel of [selA, selB]) {
  for (const s of ROSTER) sel.add(new Option(`${s.name} (${s.growth})`, s.id));
}

const params = new URLSearchParams(location.search);
const known = (id: string | null, fallback: number) => (ROSTER.some((s) => s.id === id) ? id! : ROSTER[fallback].id);
let seed = Math.max(0, Math.floor(Number(params.get('seed') ?? 1)) || 0);
selA.value = known(params.get('a'), 0);
selB.value = known(params.get('b'), 1);

const view = params.get('view') === '2d' ? '2d' : '3d';
const viewSel = $<HTMLSelectElement>('view');
viewSel.value = view;
const renderer = view === '2d' ? new MatchRenderer(canvas) : new MatchRenderer3D(canvas);
let match!: Match;
let cursor = 0; // events already shown
let acc = 0;
let paused = false;
let sinceEnd = -1; // real seconds since the deciding hit, -1 while the fight is live
let hitstop = 0; // real seconds the world stays frozen after an impact (3D view only)
let logLines: string[] = [];

function start(): void {
  const a = ROSTER.find((s) => s.id === selA.value)!;
  const b = ROSTER.find((s) => s.id === selB.value)!;
  match = new Match(seed, [a, b]);
  renderer.setMatch(match);
  cursor = 0;
  acc = 0;
  sinceEnd = -1;
  hitstop = 0;
  logLines = [];
  seedInput.value = String(seed);
  history.replaceState(null, '', `?seed=${seed}&a=${a.id}&b=${b.id}&view=${view}`);
}

function describe(e: SimEvent): string {
  const t = (e.step * DT).toFixed(2).padStart(5);
  const name = (i: number) => match.swords[i].name;
  if (e.type === 'hit') return `${t}  ${name(e.attacker)} hits for ${e.damage.toFixed(1)} → ${Math.max(0, e.hp).toFixed(0)} hp`;
  if (e.type === 'parry') return `${t}  parry`;
  if (e.type === 'growth') return `${t}  ${name(e.fighter)} grows (${e.trait})`;
  return `${t}  ${name(e.winner)} wins (${e.cause})`;
}

let last = performance.now();
function frame(now: number): void {
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;

  // Brief slow motion on the final hit.
  const slow = sinceEnd >= 0 && sinceEnd < 1.5 ? 0.18 : 1;
  const frozen = hitstop > 0;
  if (frozen && !paused) hitstop -= real;
  const dt = paused || frozen ? 0 : real * Number(speedSel.value) * slow;

  acc += dt;
  while (acc >= DT) {
    match.step();
    acc -= DT;
    if (match.winner !== null && sinceEnd < 0) {
      sinceEnd = 0;
      break; // let slow motion apply from the very next frame
    }
  }
  if (sinceEnd === 0) acc = 0;

  for (; cursor < match.events.length; cursor++) {
    const e = match.events[cursor];
    renderer.onEvent(e, match);
    if (view === '3d') {
      // Hit-stop: a few frozen frames sell the impact. Longer for harder hits and the kill.
      if (e.type === 'hit') hitstop = Math.max(hitstop, Math.min(0.11, 0.035 + e.damage * 0.0025));
      else if (e.type === 'death') hitstop = 0.3;
    }
    if (e.type !== 'growth') logLines.push(describe(e));
  }

  if (sinceEnd >= 0 && !paused) {
    sinceEnd += real;
    if (sinceEnd > (view === '3d' ? 2.2 : 0.7)) renderer.showEndCard(match);
    if (sinceEnd > (view === '3d' ? 5.5 : 4) && autoplay.checked) {
      seed++;
      start();
    }
  }

  renderer.draw(match, dt, paused ? 0 : real);

  const t = (match.endStep ?? match.stepCount) * DT;
  const [f0, f1] = match.fighters;
  readout.textContent =
    `time   ${t.toFixed(1)}s   ramp ×${match.damageRamp().toFixed(2)}\n` +
    `${match.swords[0].name.padEnd(13)} hp ${Math.max(0, f0.hp).toFixed(0).padStart(3)}  hits ${f0.hitsLanded}  edge ${match.edge(0).toFixed(1)}  spin ${match.spin(0).toFixed(1)}  reach ${match.reach(0).toFixed(0)}\n` +
    `${match.swords[1].name.padEnd(13)} hp ${Math.max(0, f1.hp).toFixed(0).padStart(3)}  hits ${f1.hitsLanded}  edge ${match.edge(1).toFixed(1)}  spin ${match.spin(1).toFixed(1)}  reach ${match.reach(1).toFixed(0)}`;
  logEl.textContent = logLines.slice(-14).join('\n');

  requestAnimationFrame(frame);
}

function setSeed(n: number): void {
  seed = Math.max(0, Math.floor(n) || 0);
  start();
}

function togglePause(): void {
  paused = !paused;
  pauseBtn.textContent = paused ? 'Play' : 'Pause';
}

$('prev').onclick = () => setSeed(seed - 1);
$('next').onclick = () => setSeed(seed + 1);
$('restart').onclick = () => start();
pauseBtn.onclick = togglePause;
seedInput.onchange = () => setSeed(Number(seedInput.value));
selA.onchange = selB.onchange = () => start();
viewSel.onchange = () => {
  // One WebGL context per canvas, so switching views reloads the page.
  const p = new URLSearchParams(location.search);
  p.set('view', viewSel.value);
  location.search = p.toString();
};

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'ArrowRight') setSeed(seed + 1);
  else if (e.code === 'ArrowLeft') setSeed(seed - 1);
  else if (e.code === 'KeyR') start();
});

start();
requestAnimationFrame(frame);
