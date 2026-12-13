import { kitFor } from './sim/kits';
import { MODS, RELIC_IDS } from './sim/mods';
import { ROSTER } from './sim/roster';

/** A page for looking over the generated pictures: every sword, every relic, and what is still to be made. */
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
};

let made = 0;
let waiting = 0;
const total = ROSTER.length + RELIC_IDS.length;
const note = document.getElementById('count')!;
const tally = () => {
  note.textContent = `${made} of ${total} pictures generated${waiting === 0 ? '' : `, ${waiting} still loading`}. ${total - made - waiting} not made yet.`;
};

function card(src: string, name: string, sub: string, text: string): HTMLElement {
  const fig = el('figure');
  const art = el('div');
  art.className = 'art';
  const img = new Image();
  waiting++;
  img.onload = () => {
    waiting--;
    made++;
    tally();
  };
  img.onerror = () => {
    waiting--;
    fig.classList.add('missing');
    art.replaceChildren(Object.assign(el('span', 'Not generated yet'), { className: 'none' }));
    tally();
  };
  img.alt = name;
  img.src = src;
  art.append(img);
  const cap = el('figcaption');
  cap.append(el('b', name), el('small', sub), el('span', text));
  fig.append(art, cap);
  return fig;
}

/** Two takes on the same sword, side by side: the one in the game on the left, the other generator's on the right. */
function pair(id: string, name: string, sub: string, text: string): HTMLElement {
  const fig = el('figure');
  const row = el('div');
  row.className = 'pair';
  for (const [label, src] of [['PixelLab (in the game)', `/art/swords/${id}.png`], ['MagicPixel', `/art/swords-mp/${id}.png`]] as const) {
    const side = el('div');
    const art = el('div');
    art.className = 'art';
    const img = new Image();
    img.alt = `${name}, ${label}`;
    img.onerror = () => art.replaceChildren(Object.assign(el('span', 'Not generated'), { className: 'none' }));
    img.onload = () => {
      if (label === 'MagicPixel') return;
      made++;
      tally();
    };
    img.src = src;
    art.append(img);
    side.append(art, el('small', label));
    row.append(side);
  }
  const cap = el('figcaption');
  cap.append(el('b', name), el('small', sub), el('span', text));
  fig.append(row, cap);
  return fig;
}

document.getElementById('swords')!.append(
  ...ROSTER.map((s) => {
    const kit = kitFor(s.id);
    return pair(s.id, s.name, `Art: ${kit.art[0]}`, `${kit.shape}.`);
  }),
);
document.getElementById('relics')!.append(...RELIC_IDS.map((id) => card(`/art/relics/${id}.png`, MODS[id].name, 'Relic', MODS[id].text)));
tally();
