import { CENTER, DT, Duel, RADIUS, RULES, type DuelEvent, type Rule } from './sim/duel';
import { kitFor } from './sim/kits';
import { MODS, RELIC_IDS, type ModId } from './sim/mods';
import { ROSTER } from './sim/roster';
import { DuelRenderer, VS_CUES } from './render/duelRenderer';
import { DuelAudio } from './audio/duelAudio';
import { CRAWL, feelLength, hitFeel } from './render/hitfeel';
import { loadRelicArt, loadSwordArt } from './render/swordArt';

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
const swordsEl = $<HTMLDivElement>('swords');

for (const sel of [selA, selB]) {
  for (const s of ROSTER) sel.add(new Option(`${s.name} (${kitFor(s.id).art[0]})`, s.id));
}

const params = new URLSearchParams(location.search);
const known = (id: string | null, fallback: number) => (ROSTER.some((s) => s.id === id) ? id! : ROSTER[fallback].id);
let seed = Math.max(0, Math.floor(Number(params.get('seed') ?? 1)) || 0);
// The stage menus start from ?stage=, ?hour= and ?rule= when the address names them.
const selPlace = $<HTMLSelectElement>('place');
const selHour = $<HTMLSelectElement>('hour');
const selRule = $<HTMLSelectElement>('rule');
const selFx = $<HTMLSelectElement>('fx');
selRule.add(new Option('From the seed', ''));
for (const [id, r] of Object.entries(RULES)) selRule.add(new Option(`${r.name}: ${r.text}`, id));
const preset = (sel: HTMLSelectElement, v: string | null) => {
  if (v && [...sel.options].some((o) => o.value === v)) sel.value = v;
};
preset(selPlace, params.get('stage'));
preset(selHour, params.get('hour'));
preset(selRule, params.get('rule'));
selA.value = known(params.get('a'), 0);
selB.value = known(params.get('b'), 1);
// For reviewing an ending: ?speed=4 runs the fight fast, ?once stops it replaying, and
// ?endpause=0.8 pauses that many real seconds after the last blow.
if ([...speedSel.options].some((o) => o.value === params.get('speed'))) speedSel.value = params.get('speed')!;
if (params.has('once')) autoplay.checked = false;
// ?relics=phoenix,giant starts both fighters already wearing those, to look at how they sit on the body.
const startRelics = (params.get('relics') ?? '').split(',').filter((id): id is ModId => id in MODS);
const endPause = params.has('endpause') ? Number(params.get('endpause')) : -1;
let endPaused = false;
// ?pauseat=12.4 pauses when the fight reaches that many seconds, to look at one moment.
const pauseAt = params.has('pauseat') ? Number(params.get('pauseat')) : -1;
let pausedAt = false;
// Looking at one effect. ?at=12.4 starts the fight a moment before that time instead of at the
// beginning, and ?loop=2 plays that many seconds from there over and over. The Moment menu sets
// both from a list of where every kind of effect first happens (npm run vfx-index).
const LEAD = params.has('lead') ? Number(params.get('lead')) : 0.7; // seconds of fight shown before the moment
// ?sheet=12 lays that many frames of the moment side by side, ?every=0.1 seconds apart, to judge an effect's whole life at a glance.
const sheetN = params.has('sheet') ? Number(params.get('sheet')) || 12 : 0;
const sheetEvery = params.has('every') ? Number(params.get('every')) : 0.1;
let sheeting = false;
let jumpAt = params.has('at') ? Number(params.get('at')) : -1;
let loopFor = params.has('loop') ? Number(params.get('loop')) : 0;
let stepOnce = 0; // fight seconds to advance while paused: one press of the full stop key

const renderer = new DuelRenderer(canvas);
if (params.has('nointro')) renderer.introCard = false; // ?nointro skips the versus card
if (params.get('closeup') === '0') renderer.closeUps = false; // ?closeup=0 keeps the steady camera through an art
if (params.has('introat')) renderer.introHold = Number(params.get('introat')); // ?introat=1.2 holds it that far in
const audio = new DuelAudio();
// Sound needs a click or a key press first: the browser allows none before that.
for (const kind of ['pointerdown', 'keydown'] as const) addEventListener(kind, () => audio.unlock());
let duel!: Duel;
let cursor = 0;
let acc = 0;
let paused = false;
let sinceEnd = -1; // real seconds since the deciding hit
// The hold on a hit: a run of stops with slivers of movement between them (see hitfeel.ts),
// and how far through it the fight is, in real seconds.
let beats: number[] = [];
let beatT = 0;
// After the freeze on the swing that ends a juggle, time does not snap back: it starts almost
// still and runs up to speed, so they peel off the blade and then go.
const RELEASE = 0.3; // real seconds that run-up takes
let release = 0; // real seconds of it left
let logLines: string[] = [];

/** Every fight starts fresh: first form, no modifiers. Everything else is picked up on the stage. */
function start(): void {
  const a = ROSTER.find((s) => s.id === selA.value)!;
  const b = ROSTER.find((s) => s.id === selB.value)!;
  // The place, the hour and the day's rule: each from its menu, or left to the seed.
  const rule = selRule.value;
  renderer.stagePick = { scene: selPlace.value || null, hour: selHour.value || null };
  duel = new Duel(seed, [a, b], [startRelics, startRelics], [1, 1], true, rule in RULES ? (rule as Rule) : undefined);
  if (jumpAt >= 0) renderer.introCard = false; // no versus card when going straight to a moment
  renderer.setDuel(duel);
  audio.begin(renderer.introCard && renderer.introHold < 0 ? VS_CUES : null);
  cursor = 0;
  acc = 0;
  sinceEnd = -1;
  beats = [];
  beatT = 0;
  release = 0;
  logLines = [];
  showSwords();
  seedInput.value = String(seed);
  history.replaceState(null, '', `?seed=${seed}&a=${a.id}&b=${b.id}${jumpAt >= 0 ? `&at=${jumpAt}${loopFor > 0 ? `&loop=${loopFor}` : ''}` : ''}`);
  if (jumpAt >= 0) skipTo(Math.max(0, jumpAt - LEAD));
}

/** Run the fight forward to a time without drawing it: everything that happens is still told to the picture, so it arrives in the right state. */
function skipTo(t: number): void {
  renderer.introCard = false;
  renderer.dry = true;
  let n = 0;
  while (duel.time < t && duel.endStep === null) {
    duel.step();
    for (; cursor < duel.events.length; cursor++) {
      renderer.onDuelEvent(duel.events[cursor], duel);
      const line = describe(duel.events[cursor]);
      if (line) logLines.push(line);
    }
    if (++n % 4 === 0) renderer.drawDuel(duel, DT * 4, DT * 4);
  }
  renderer.dry = false;
  showSwords();
}

/** The side panel: each sword's art as it stands now, and the modifiers it has gathered. */
function showSwords(): void {
  swordsEl.replaceChildren(
    ...([0, 1] as const).map((i) => {
      const sword = duel.swords[i];
      const kit = kitFor(sword.id);
      const form = duel.tiers[i];
      const box = document.createElement('section');
      const title = document.createElement('h2');
      title.textContent = sword.name;
      title.style.color = `#${sword.color.toString(16).padStart(6, '0')}`;
      const art = document.createElement('p');
      const artName = document.createElement('b');
      artName.textContent = `${kit.art[form - 1]} (${form >= 3 ? 'Awoken' : `Level ${form}`}, ${kit.cost}% energy)`;
      const next = form < 3 ? ` Sword energy: ${Math.floor((100 * duel.wake[i]) / duel.wakeNeed(i))}% toward the next level.` : ' Awoken: as far as it goes.';
      const ultName = document.createElement('b');
      ultName.textContent = `Ultimate: ${kit.ult[0]}.`;
      art.append(`${kit.shape}. `, artName, ` ${kit.text[form - 1]}${next} `, ultName, ` ${kit.ult[1]}`);
      const list = document.createElement('ul');
      const mods = duel.mods[i];
      mods.forEach((id, k) => {
        const li = document.createElement('li');
        const name = document.createElement('b');
        name.textContent = MODS[id].name;
        li.append(name, ` ${MODS[id].text}`);
        if (k === mods.length - 1) li.className = 'new';
        list.append(li);
      });
      if (mods.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No relics yet.';
        list.append(li);
      }
      box.append(title, art, list);
      return box;
    }),
  );
}

function describe(e: DuelEvent): string | null {
  const t = (e.step * DT).toFixed(2).padStart(6);
  const name = (i: number) => duel.swords[i].name;
  switch (e.type) {
    case 'hit': {
      const what =
        e.move === 'throw' ? 'throw' : e.kind === 'light' ? 'light cut' : e.move === 'heavy' ? 'heavy swing'
        : e.move === 'ground' ? `cut ${e.n}` : e.move === 'air' ? 'air cut' : e.move === 'juggle' ? 'juggle' : e.move === 'homer' ? 'home-run swing' : e.move === 'midair' ? 'midair followup' : e.move;
      return `${t}  ${name(e.attacker)} ${what} ${e.damage.toFixed(1)} → ${Math.max(0, e.hp).toFixed(0)} hp`;
    }
    case 'tech':
      return `${t}  ${name(e.fighter)} hits the ground rolling, out from under it`;
    case 'parry':
      return e.flight ? `${t}  ${name(e.fighter)} turns it aside in the air and lands on their feet` : e.air
        ? `${t}  ${name(e.fighter)} stops the air cut blade on blade`
        : `${t}  ${name(e.fighter)} parries: ${name(e.attacker)} stunned, takes ${e.damage.toFixed(1)}`;
    case 'pickup_combo':
      return `${t}  ${name(e.fighter)} picks them up off the ground: the combo goes on from ${e.n} hits`;
    case 'break':
      return `${t}  ${name(e.fighter)} breaks out after ${e.n - 1} hits`;
    case 'grab':
      return `${t}  ${name(e.fighter)} ${e.dash ? 'dashes in and grabs' : 'grabs'}`;
    case 'skeet':
      return e.aim ? `${t}  ${name(e.fighter)} takes aim at them in the air` : e.hit ? `${t}  ${name(e.fighter)} shoots them out of the air` : `${t}  ${name(e.fighter)} shoots and misses`;
    case 'rule':
      return e.rule === 'calm' ? null : `${t}  ${RULES[e.rule].name}: ${RULES[e.rule].text}`;
    case 'bolt':
      return `${t}  Lightning is coming down`;
    case 'intercept':
      return `${t}  ${name(e.fighter)} catches them on the bounce`;
    case 'followup':
      return e.stage === 'loft' ? `${t}  ${name(e.fighter)} sends them straight up` : e.stage === 'crouch' ? `${t}  ${name(e.fighter)} gathers for the midair followup` : `${t}  ${name(e.fighter)} leaves the ground`;
    case 'riser':
      return e.stage === 'cut' ? `${t}  ${name(e.fighter)} cuts upward ${e.hit ? 'and catches them in the air' : 'at them and misses'}` : null;
    case 'smash':
      return e.tier > 1 ? `${t}  ${name(e.fighter)} lands a ${e.tier === 3 ? 'fully charged' : 'charged'} swing: they leave at ${Math.round(e.speed)}` : null;
    case 'crash':
      return `${t}  ${name(e.fighter)} hits the treeline at ${Math.round(e.speed)}${e.bounce ? ' and bounces off' : ''}`;
    case 'whiff':
      return `${t}  ${name(e.fighter)} ${e.dash ? 'dashes in to grab and' : 'grabs at nothing and'} is left open`;
    case 'punish':
      return `${t}  ${name(e.fighter)} punishes the missed grab`;
    case 'feint':
      return `${t}  ${name(e.fighter)} feints${e.bit ? ' and draws the dodge' : ''}`;
    case 'throw':
      return `${t}  ${name(e.fighter)} ${e.up ? 'tosses' : 'throws'} ${name(e.victim)}${e.up ? ' into the air' : ''}`;
    case 'deflect':
      return e.home
        ? `${t}  ${name(e.fighter)} knocks the thrown sword home`
        : `${t}  ${name(e.fighter)} deflects the ${e.small ? 'shard' : 'shot'} back at ${name(e.attacker)}${e.rally > 1 ? ` (return ${e.rally})` : ''}`;
    case 'parry_fail':
      return `${t}  ${name(e.fighter)} tries to parry, too slow`;
    case 'evade':
      return `${t}  ${name(e.fighter)} rolls through ${e.damage.toFixed(1)} damage${e.big ? ' (perfect dodge)' : ''}`;
    case 'airdodge':
      return `${t}  ${name(e.fighter)} air dodges out of it`;
    case 'dodge':
      return `${t}  ${name(e.fighter)} dodges`;
    case 'clash':
      return `${t}  clash`;
    case 'wave':
      return e.kind === 'slash' ? `${t}  ${name(e.fighter)} fires a charged slash` : null;
    case 'aoe':
      return e.kind === 'burst' ? `${t}  ${name(e.fighter)} releases a burst` : null;
    case 'sig':
      return `${t}  ${name(e.fighter)} ${e.ult ? 'unleashes' : 'uses'} ${e.name}`;
    case 'pickup':
      if (e.kind === 'mod' && e.mod) return `${t}  ${name(e.fighter)} picks up ${MODS[e.mod].name}`;
      return `${t}  ${name(e.fighter)} heals ${e.heal.toFixed(0)}`;
    case 'last_stand':
      return `${t}  ${name(e.fighter)} makes a last stand: ultimate ready`;
    case 'awaken':
      return `${t}  ${name(e.fighter)} reaches ${e.form >= 3 ? 'Awoken' : `Level ${e.form}`}: ${kitFor(duel.swords[e.fighter].id).art[e.form - 1]}`;
    case 'mod':
      return e.mod === 'ricochet' ? null : `${t}  ${name(e.fighter)}: ${MODS[e.mod].name}`;
    case 'death':
      return `${t}  ${name(e.winner)} wins (${e.cause})`;
    default:
      return null;
  }
}

let last = performance.now();
function frame(now: number): void {
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;

  // The last blow plays slow, then eases back up to speed instead of snapping.
  const slow = sinceEnd < 0 ? 1 : sinceEnd < 1.1 ? 0.18 : sinceEnd < 2 ? 0.18 + 0.82 * ((sinceEnd - 1.1) / 0.9) ** 2 : 1;
  // Where in the hold this frame falls: stopped, crawling between two stops, or past it.
  let frozen = false;
  let crawl = 1;
  if (beats.length) {
    let t = beatT;
    let k = 0;
    while (k < beats.length && t >= beats[k]) t -= beats[k++];
    if (k >= beats.length) beats = [];
    else if (k % 2 === 0) frozen = true;
    else crawl = CRAWL;
    if (!paused) beatT += real;
  }
  let ease = 1;
  if (!paused && !frozen && release > 0) {
    const k = 1 - release / RELEASE;
    ease = 0.05 + 0.95 * k * k * k; // slow to start, then all at once
    release -= real;
  }
  const dt = stepOnce > 0 ? stepOnce : paused || frozen ? 0 : real * ease * crawl * (sinceEnd >= 0 ? Math.min(1, Number(speedSel.value)) : Number(speedSel.value)) * slow * renderer.timeScale();

  stepOnce = 0;
  acc += dt;
  let stop = false;
  while (acc >= DT && !stop) {
    duel.step();
    acc -= DT;
    // Stop stepping the moment something lands, so the freeze starts on the impact itself.
    for (let k = cursor; k < duel.events.length; k++) if (hitFeel(duel.events[k]).beats.length) stop = true;
  }
  if (stop) acc = 0;
  if (pauseAt >= 0 && !pausedAt && duel.time >= pauseAt) {
    pausedAt = true;
    if (!paused) togglePause();
  }

  for (; cursor < duel.events.length; cursor++) {
    const e = duel.events[cursor];
    renderer.onDuelEvent(e, duel);
    audio.onEvent(e, 'x' in e && typeof e.x === 'number' ? (e.x - CENTER) / RADIUS : 0);
    const feel = hitFeel(e);
    // A new hit takes over the hold only if it asks for more than is left of the one under way.
    if (feel.beats.length && feelLength(feel) > feelLength({ beats, shake: 0 }) - beatT) {
      beats = feel.beats;
      beatT = 0;
    }
    if ((e.type === 'hit' && e.move === 'homer') || (e.type === 'smash' && e.tier >= 3)) release = RELEASE;
    if (e.type === 'death') sinceEnd = 0;
    if (e.type === 'pickup' || e.type === 'awaken') showSwords();
    const line = describe(e);
    if (line) logLines.push(line);
  }

  if (sinceEnd >= 0 && !paused) {
    sinceEnd += real;
    if (endPause >= 0 && !endPaused && sinceEnd >= endPause) {
      endPaused = true;
      togglePause();
    }
    if (sinceEnd > 2.4) renderer.showDuelEnd(duel);
    if (sinceEnd > 6 && autoplay.checked) {
      seed++;
      start();
    }
  }

  renderer.drawDuel(duel, dt, paused ? (dt > 0 ? dt : 0) : real);
  // A looped moment starts over once its stretch has played (or the fight ended inside it).
  if (jumpAt >= 0 && loopFor > 0 && !paused && (duel.time >= jumpAt + loopFor || sinceEnd > 1.5)) start();

  const t = (duel.endStep ?? duel.stepCount) * DT;
  const row = (i: 0 | 1) => {
    const f = duel.fighters[i];
    const doing =
      f.state === 'run' ? (f.intent === 'charge' ? `closing in (${f.plan})` : 'circling')
      : f.state === 'charge' ? 'charging shot'
      : f.state === 'aoe' ? 'charging burst'
      : f.state === 'sig' ? 'using its art'
      : f.state;
    return `${duel.swords[i].name.padEnd(13)} hp ${Math.max(0, f.hp).toFixed(0).padStart(3)}  ult ${f.ultMeter.toFixed(0).padStart(3)}%  art ${f.meter.toFixed(0).padStart(3)}%  ${doing}`;
  };
  readout.textContent = `${renderer.stageCaption}
time   ${t.toFixed(1)}s   orbs on stage ${duel.pickups.length}\n${row(0)}\n${row(1)}`;
  logEl.textContent = logLines.slice(-14).join('\n');

  if (!sheeting) requestAnimationFrame(frame);
}

/**
 * Play the next stretch frame by frame, at once, and lay frames from it out in a grid over the page:
 * one just after each thing that happens, and one every so often when nothing does.
 */
function contactSheet(): void {
  const cols = 5;
  const tw = 432;
  const CROP = [0.08, 0.7];
  const th = Math.round((tw * canvas.height * CROP[1]) / canvas.width);
  const sheet = document.createElement('canvas');
  sheet.width = cols * tw;
  sheet.height = th * Math.ceil(sheetN / cols);
  sheet.style.cssText = 'position:absolute;left:0;top:0;width:100vw;z-index:99;background:#000';
  const ctx = sheet.getContext('2d')!;
  ctx.font = '700 24px sans-serif';
  const loud = new Set(['hit', 'aoe', 'beam', 'zone', 'blink', 'wave', 'bolt', 'tether', 'smash', 'wave_end', 'pass', 'sig']);
  sheeting = true;
  if (paused) togglePause();
  let n = 0;
  let due = 2; // frames until the next picture
  let quiet = 0; // frames since the last one
  let why = 'start';
  for (let k = 0; k < 60 * 8 && n < sheetN; k++) {
    const was = cursor;
    frame(last + 1000 / 60);
    quiet++;
    for (let c = was; c < cursor; c++) {
      const e = duel.events[c];
      if (loud.has(e.type) && due < 0 && quiet > 3) {
        due = 4;
        why = e.type;
      }
    }
    if (due < 0 && quiet >= Math.round(sheetEvery * 60)) {
      due = 0;
      why = '';
    }
    if (due-- !== 0) continue;
    const x = (n % cols) * tw;
    const y = Math.floor(n / cols) * th;
    ctx.drawImage(canvas, 0, canvas.height * CROP[0], canvas.width, canvas.height * CROP[1], x, y, tw, th);
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, 170, 30);
    ctx.fillStyle = '#fff';
    ctx.fillText(`${duel.time.toFixed(2)} ${why}`, x + 6, y + 23);
    n++;
    quiet = 0;
  }
  sheeting = false;
  togglePause();
  last = performance.now();
  document.body.append(sheet);
  document.title = 'sheet ready';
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
// Sound has a button as well as a key: a phone has no M.
const soundBtn = $<HTMLButtonElement>('sound');
function toggleSound(): void {
  audio.muted = !audio.muted;
  soundBtn.textContent = audio.muted ? 'Sound off' : 'Sound on';
}
soundBtn.onclick = toggleSound;
// Tapping the fight itself pauses and plays it, as the space bar does.
canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'mouse') togglePause();
});
seedInput.onchange = () => setSeed(Number(seedInput.value));
// The Moment menu: every kind of effect, and the fight and second it first turns up in.
const selMoment = $<HTMLSelectElement>('moment');
const loopBox = $<HTMLInputElement>('loopbox');
interface Moment { key: string; seed: number; a: string; b: string; t: number }
void fetch('/vfx-index.json').then((r) => (r.ok ? r.json() : [])).then((list: Moment[]) => {
  for (const m of list) selMoment.add(new Option(m.key, JSON.stringify(m)));
}).catch(() => {});
selMoment.onchange = loopBox.onchange = () => {
  if (!selMoment.value) {
    jumpAt = -1;
    loopFor = 0;
    start();
    return;
  }
  const m = JSON.parse(selMoment.value) as Moment;
  selA.value = m.a;
  selB.value = m.b;
  selPlace.value = selPlace.value; // the place and hour stay as chosen
  seed = m.seed;
  jumpAt = m.t;
  loopFor = loopBox.checked ? 2.4 : 0;
  autoplay.checked = false;
  if (paused) togglePause();
  start();
};
selFx.value = renderer.effects; // what the device was given, or ?fx=
selFx.onchange = () => {
  renderer.effects = selFx.value as 'off' | 'low' | 'high';
  start();
};
selA.onchange = selB.onchange = selPlace.onchange = selHour.onchange = selRule.onchange = () => start();

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'ArrowRight') setSeed(seed + 1);
  else if (e.code === 'ArrowLeft') setSeed(seed - 1);
  else if (e.code === 'KeyR') start();
  else if (e.code === 'KeyM') toggleSound();
  else if (e.code === 'Period') {
    // One frame on, with the fight paused.
    if (!paused) togglePause();
    stepOnce = 1 / 60;
  } else if (e.code === 'Comma') {
    // One step back: the fight is run again from the start to just before here.
    if (!paused) togglePause();
    const was = loopFor;
    jumpAt = Math.max(0, duel.time - 1 / 30) + LEAD;
    loopFor = 0;
    start();
    loopFor = was;
  } else if (e.code === 'KeyI') renderer.previewCut(e.shiftKey ? 2.4 : 0.2); // an impact cut on demand; Shift holds it long enough to study
});

// The swords are modelled from their pictures, so fetch those before the first fight is built.
void Promise.all([loadSwordArt(ROSTER.map((s) => s.id)), loadRelicArt(RELIC_IDS)]).then(() => {
  start();
  requestAnimationFrame(frame);
  if (sheetN > 0) {
    togglePause();
    setTimeout(contactSheet, 3500); // once the place has finished building
  }
});
