/**
 * A bench for choosing the relic card: the designs side by side, each on a strip of the
 * fight screen's bottom edge, all showing the same relic turning.
 *
 *   /cards.html                 all ten
 *   /cards.html?relic=phoenix   starting on that relic
 *
 * The relic is drawn once a frame by one small WebGL canvas and copied into every card.
 */
import * as THREE from 'three';
import { MODS, RELIC_IDS, rarityOf, type ModId } from './sim/mods';
import { buildRelicArt, loadRelicArt } from './render/swordArt';

const RARITY: Record<string, string> = { common: '#d5dbe3', rare: '#58b0ff', epic: '#c77dff', legendary: '#ffa62b' };

/** Each design: its number, what it is, and the markup inside the card. `well` is where the relic turns. */
const well = '<div class="well"><canvas class="model" width="200" height="200"></canvas></div>';
const words = '<div class="words"><div class="kicker">Relic</div><div class="name"></div><div class="desc"></div></div>';
const DESIGNS: { name: string; note: string; html: string; glass?: boolean }[] = [
  { name: 'As it is now', note: 'Dark panel, border in the rarity colour, the relic in a lit well.', html: well + words },
  { name: 'Slanted banner', note: 'Cut on the same slant as the health bars; the relic breaks out over the top edge.', html: `<div class="strip"></div>${well}${words}` },
  { name: 'Collectible card', note: 'Upright, like a card dealt onto the screen. Takes less width, more height.', html: `<div class="kicker">Relic</div>${well}<div class="name"></div><div class="desc"></div>` },
  { name: 'Festival tag', note: 'A paper price tag on a string. Light on dark ground, so it reads at a glance.', html: well + words },
  { name: 'No panel (chosen)', note: 'Outlined lettering straight on the scene over a soft dark patch, with the rarity on a tag underneath.', html: well + words },
  { name: 'Comic caption', note: 'A caption box with a hard shadow and screentone, in the language of the impact frames.', html: well + words },
  { name: 'Votive plaque', note: 'A wooden shrine plaque on a red cord. The most "festival" of the ten.', html: `<div class="board">${well}${words}</div>` },
  { name: 'Medallion', note: 'The relic in a ringed disc, its name on a pill in the rarity colour.', html: `${well}<div class="name"></div><div class="desc"></div>` },
  { name: 'Lower third', note: 'A broadcast strip the full width of the frame. One card at a time only.', html: well + words },
  { name: 'Sticker', note: 'A die-cut sticker slapped on at an angle, white edge and all.', html: `<div class="inner">${well}<div class="name"></div><div class="desc"></div></div>` },
  { name: 'Clear frost', note: 'Frosted glass: a pale sheet with a white edge, the fight blurred behind it.', html: well + words, glass: true },
  { name: 'Smoked glass', note: 'The same sheet, dark, with the rarity colour glowing along its edge.', html: well + words, glass: true },
  { name: 'Stained glass', note: 'The sheet itself tinted in the rarity colour.', html: well + words, glass: true },
  { name: 'Frosted pill', note: 'One long capsule of frosted glass, the relic in a glass bubble at its end.', html: well + words, glass: true },
];

const grid = document.getElementById('grid')!;
const select = document.getElementById('relic') as HTMLSelectElement;
const rarityNote = document.getElementById('rarity')!;

DESIGNS.forEach((d, k) => {
  const fig = document.createElement('figure');
  const cap = document.createElement('figcaption');
  const num = document.createElement('b');
  num.textContent = String(k + 1);
  const what = document.createElement('span');
  const strong = document.createElement('strong');
  strong.textContent = d.name + '. ';
  what.append(strong, d.note);
  cap.append(num, what);
  const stage = document.createElement('div');
  stage.className = d.glass ? 'stage busy' : 'stage';
  const card = document.createElement('div');
  card.className = `card v${k + 1}${d.glass ? ' glass' : ''}`;
  card.innerHTML = d.html;
  stage.append(card);
  fig.append(cap, stage);
  grid.append(fig);
});

for (const id of RELIC_IDS) select.add(new Option(MODS[id].name, id));
const asked = new URLSearchParams(location.search).get('relic');
select.value = asked && RELIC_IDS.includes(asked as ModId) ? asked : 'leech';

// One small scene: the relic, turning, lit by nothing (its shading is painted on).
const gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
gl.setSize(200, 200, false);
gl.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-80, 80, 80, -80, -400, 400);
const spin = new THREE.Group();
spin.rotation.x = 0.22;
scene.add(spin);

function play(): void {
  grid.classList.remove('go');
  void grid.offsetWidth; // restart the animation
  grid.classList.add('go');
}

function show(id: ModId): void {
  const rarity = rarityOf(id);
  document.documentElement.style.setProperty('--rarity', RARITY[rarity]);
  rarityNote.textContent = `${rarity[0].toUpperCase()}${rarity.slice(1)}: the colour each design takes from the relic.`;
  rarityNote.style.color = RARITY[rarity];
  for (const el of document.querySelectorAll('.name')) el.textContent = MODS[id].name;
  for (const el of document.querySelectorAll('.desc')) el.textContent = MODS[id].text;
  // Number 5 carries the rarity in its tag; the rest just say what the thing is.
  for (const el of document.querySelectorAll('.v5 .kicker')) el.textContent = `${rarity[0].toUpperCase()}${rarity.slice(1)}`;
  spin.clear();
  const model = buildRelicArt(id, 124, true);
  if (model) spin.add(model);
  play();
}

await loadRelicArt(RELIC_IDS);
show(select.value as ModId);
select.onchange = () => show(select.value as ModId);
document.getElementById('replay')!.onclick = play;

const targets = [...document.querySelectorAll<HTMLCanvasElement>('canvas.model')].map((c) => c.getContext('2d')!);
let last = performance.now();
function frame(now: number): void {
  spin.rotation.y += Math.min(0.05, (now - last) / 1000) * 2.4;
  last = now;
  gl.render(scene, camera);
  for (const ctx of targets) {
    ctx.clearRect(0, 0, 200, 200);
    ctx.drawImage(gl.domElement, 0, 0, 200, 200);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
