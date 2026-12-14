import { DT, Duel, MAX_HP, type DuelEvent } from './sim/duel';
import { kitFor, type Tier } from './sim/kits';
import { RELIC_IDS } from './sim/mods';
import { ROSTER } from './sim/roster';
import { DuelRenderer } from './render/duelRenderer';
import { loadRelicArt, loadSwordArt } from './render/swordArt';

/**
 * A testing ground for the art animations. One sword performs its art on request, or on
 * a loop, against an opponent who is kept alive and never attacks. Everything shown is
 * the real fight code: the sim runs as usual and is only told when to start the art.
 */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const swordSel = $<HTMLSelectElement>('sword');
const foeSel = $<HTMLSelectElement>('foe');
const formSel = $<HTMLSelectElement>('form');
const speedSel = $<HTMLSelectElement>('speed');
const loopSel = $<HTMLSelectElement>('loop');
const closeup = $<HTMLInputElement>('closeup');
const pauseBtn = $<HTMLButtonElement>('pause');
const readout = $<HTMLPreElement>('readout');
const logEl = $<HTMLPreElement>('log');
const info = $<HTMLDivElement>('swords');

for (const s of ROSTER) {
  swordSel.add(new Option(`${s.name} (${kitFor(s.id).art[0]} / ${kitFor(s.id).ult[0]})`, s.id));
  foeSel.add(new Option(s.name, s.id));
}
const params = new URLSearchParams(location.search);
if (ROSTER.some((s) => s.id === params.get('sword'))) swordSel.value = params.get('sword')!;
foeSel.value = ROSTER[4].id;
// For reviewing a single frame: ?loop=ult chooses what repeats, ?form=3 the form, and
// ?hold=0.5 pauses the page that many real seconds after an art begins.
if ([...loopSel.options].some((o) => o.value === params.get('loop'))) loopSel.value = params.get('loop')!;
if (['1', '2', '3'].includes(params.get('form') ?? '')) formSel.value = params.get('form')!;
const airUp = params.has('air') ? Number(params.get('air')) || 1500 : 0;
const airOut = params.has('out') ? Number(params.get('out')) : 350;
const holdAt = params.has('hold') ? Number(params.get('hold')) : -1;
let sinceArt = -1;
// ?sheet=10 plays the chosen art once and lays frames from it out in a grid: one just after each thing
// that happens and one every ?every=0.35 seconds otherwise. ?closeup=0 keeps the steady camera;
// ?stage= and ?hour= choose where.
const sheetN = params.has('sheet') ? Number(params.get('sheet')) || 10 : 0;
const sheetEvery = params.has('every') ? Number(params.get('every')) : 0.35;
let sheeting = false;
if (params.get('closeup') === '0') closeup.checked = false;

const renderer = new DuelRenderer(canvas);
renderer.stagePick = { scene: params.get('stage'), hour: params.get('hour') };
let duel!: Duel;
let cursor = 0;
let acc = 0;
let paused = false;
let hitstop = 0;
let seed = 1;
/** What to play once the fighters have settled, and how long to wait after it finishes. */
let queued: 'basic' | 'ult' | null = null;
let idle = 0; // real seconds since the sword was last busy
let turn = 0; // counts repeats, to alternate
let logLines: string[] = [];

function hitstopFor(e: DuelEvent): number {
  switch (e.type) {
    case 'hit':
      return e.launch || e.move === 'spike' ? 0.16 : e.move === 'launcher' ? 0.11 : 0.06;
    case 'land':
      return e.slam ? 0.1 : 0;
    case 'aoe':
      return e.kind === 'thunder' || e.kind === 'geyser' ? 0.12 : 0.08;
    default:
      return 0;
  }
}

function reset(): void {
  const sword = ROSTER.find((s) => s.id === swordSel.value)!;
  const foe = ROSTER.find((s) => s.id === foeSel.value)!;
  const form = Number(formSel.value) as Tier;
  duel = new Duel(seed++, [sword, foe], [[], []], [form, 1], false);
  renderer.setDuel(duel);
  cursor = 0;
  acc = 0;
  hitstop = 0;
  idle = 0;
  logLines = [];
  const kit = kitFor(sword.id);
  info.innerHTML = '';
  const p = document.createElement('p');
  const b1 = document.createElement('b');
  b1.textContent = `${kit.art[form - 1]}: `;
  const b2 = document.createElement('b');
  b2.textContent = `${kit.ult[0]}: `;
  p.append(`${kit.shape}. `, b1, `${kit.text[form - 1]} `, b2, kit.ult[1]);
  info.append(p);
  history.replaceState(null, '', `?sword=${sword.id}`);
}

function play(which: 'basic' | 'ult'): void {
  queued = which;
}

/** Keep the test honest but calm: nobody dies, and nobody does anything but the art. */
function hold(): void {
  for (const f of duel.fighters) {
    f.hp = MAX_HP;
    if (f.state === 'run') {
      f.tempo = 99;
      f.intent = 'circle';
    }
    f.burn = 0;
  }
}

let last = performance.now();
function frame(now: number): void {
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;
  renderer.closeUps = closeup.checked;

  const frozen = hitstop > 0;
  if (frozen && !paused) hitstop -= real;
  const dt = paused || frozen ? 0 : real * Number(speedSel.value) * renderer.timeScale();
  acc += dt;
  let stop = false;
  while (acc >= DT && !stop) {
    hold();
    // ?air: the opponent is thrown into the air first, and the art is aimed up at them.
    if (queued && airUp > 0) duel.forceLaunch(1, airOut, airUp);
    if (queued && duel.forceArt(0, queued === 'ult')) queued = null;
    duel.step();
    acc -= DT;
    for (let k = cursor; k < duel.events.length; k++) if (hitstopFor(duel.events[k]) > 0) stop = true;
  }
  if (stop) acc = 0;
  for (; cursor < duel.events.length; cursor++) {
    const e = duel.events[cursor];
    renderer.onDuelEvent(e, duel);
    hitstop = Math.max(hitstop, hitstopFor(e));
    if (e.type === 'sig') sinceArt = 0;
    if (e.type === 'sig') logLines.push(`${(e.step * DT).toFixed(2).padStart(6)}  ${e.ult ? 'ultimate' : 'basic art'}: ${e.name}`);
    else if (e.type === 'hit') logLines.push(`${(e.step * DT).toFixed(2).padStart(6)}  hit, ${e.damage.toFixed(1)} damage (${e.move})`);
  }

  // Repeat: once the sword has been free for a moment, go again.
  const me = duel.fighters[0];
  const busy = me.state !== 'run' || duel.fighters[1].state !== 'run' || duel.waves.length > 0 || queued !== null;
  idle = busy || paused ? 0 : idle + real;
  const loop = loopSel.value;
  if (loop !== 'off' && idle > 1.4) {
    idle = 0;
    if (loop === 'all') {
      // Each sword shows its basic art, then its ultimate, then hands over to the next.
      if (turn % 2 === 0 && turn > 0) {
        swordSel.selectedIndex = (swordSel.selectedIndex + 1) % ROSTER.length;
        reset();
      }
      play(turn % 2 === 0 ? 'basic' : 'ult');
    } else play(loop === 'both' ? (turn % 2 === 0 ? 'basic' : 'ult') : (loop as 'basic' | 'ult'));
    turn++;
  }

  if (sinceArt >= 0 && !paused) {
    sinceArt += real;
    if (holdAt >= 0 && sinceArt >= holdAt) {
      sinceArt = -1;
      togglePause();
    }
  }
  renderer.drawDuel(duel, dt, paused ? 0 : real);
  const doing = me.state === 'sig' ? (me.t < me.dur ? `winding up (${me.t.toFixed(2)}s of ${me.dur.toFixed(2)}s)` : 'art in progress') : me.state;
  readout.textContent = `${duel.swords[0].name}: ${doing}\ntime scale ×${renderer.timeScale().toFixed(2)}`;
  logEl.textContent = logLines.slice(-10).join('\n');
  if (!sheeting) requestAnimationFrame(frame);
}

function contactSheet(): void {
  const cols = 5;
  const tw = 432;
  const CROP = [0.08, 0.7]; // the part of the picture the fight is in: from this far down, this much of it
  const th = Math.round((tw * canvas.height * CROP[1]) / canvas.width);
  const sheet = document.createElement('canvas');
  sheet.width = cols * tw;
  sheet.height = th * Math.ceil(sheetN / cols);
  sheet.style.cssText = 'position:absolute;left:0;top:0;width:100vw;z-index:99;background:#000';
  const ctx = sheet.getContext('2d')!;
  ctx.font = '700 24px sans-serif';
  const loud = new Set(['hit', 'aoe', 'beam', 'zone', 'blink', 'wave', 'bolt', 'tether', 'smash', 'wave_end', 'pass', 'sig', 'warn']);
  sheeting = true;
  paused = false;
  play(loopSel.value === 'ult' ? 'ult' : 'basic');
  let n = 0;
  let due = -1; // frames until the next picture
  let quiet = 0; // frames since the last one
  let why = '';
  let began = -1;
  for (let k = 0; k < 60 * 14 && n < sheetN; k++) {
    const was = cursor;
    frame(last + 1000 / 60);
    for (let c = was; c < cursor; c++) {
      const e = duel.events[c];
      if (e.type === 'sig') began = duel.time;
      if (began >= 0 && loud.has(e.type) && due < 0 && quiet > 8) {
        due = 4;
        why = e.type === 'aoe' || e.type === 'zone' || e.type === 'wave' ? `${e.type} ${e.kind}` : e.type;
      }
    }
    if (began < 0) continue;
    quiet++;
    if (due < 0 && quiet >= Math.round(sheetEvery * 60)) {
      due = 0;
      why = '';
    }
    if (due-- !== 0) continue;
    const x = (n % cols) * tw;
    const y = Math.floor(n / cols) * th;
    ctx.drawImage(canvas, 0, canvas.height * CROP[0], canvas.width, canvas.height * CROP[1], x, y, tw, th);
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, 200, 30);
    ctx.fillStyle = '#fff';
    ctx.fillText(`+${(duel.time - began).toFixed(2)} ${why}`, x + 6, y + 23);
    n++;
    quiet = 0;
  }
  sheeting = false;
  paused = true;
  last = performance.now();
  document.body.append(sheet);
  document.documentElement.style.overflow = document.body.style.overflow = 'auto';
  document.title = 'sheet ready';
  requestAnimationFrame(frame);
}

function togglePause(): void {
  paused = !paused;
  pauseBtn.textContent = paused ? 'Play' : 'Pause';
}

$('basic').onclick = () => play('basic');
$('ult').onclick = () => play('ult');
pauseBtn.onclick = togglePause;
swordSel.onchange = foeSel.onchange = formSel.onchange = () => {
  turn = 0;
  reset();
};
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'KeyB') play('basic');
  else if (e.code === 'KeyU') play('ult');
});

// The swords are modelled from their pictures, so fetch those before the first fight is built.
void Promise.all([loadSwordArt(ROSTER.map((s) => s.id)), loadRelicArt(RELIC_IDS)]).then(() => {
  reset();
  requestAnimationFrame(frame);
  if (sheetN > 0) {
    loopSel.value = params.get('loop') === 'ult' ? 'ult' : 'basic';
    const which = loopSel.value;
    loopSel.value = 'off';
    setTimeout(() => {
      loopSel.value = which;
      contactSheet();
      loopSel.value = 'off';
    }, 3500); // once the place has finished building
  }
});
