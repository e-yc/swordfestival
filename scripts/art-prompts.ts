/**
 * Writes art/prompts.json: one image prompt for every sword, one for the fighter who
 * carries it, and one for every relic. The fighter's description is read off the same
 * look the game draws (hat, hair, costume, face), so image and model agree.
 *
 *   npx tsx scripts/art-prompts.ts
 */
import { writeFileSync } from 'node:fs';
import { describe, lookFor } from '../src/render/fighter';
import { kitFor } from '../src/sim/kits';
import { MODS, RELIC_IDS } from '../src/sim/mods';
import { ROSTER } from '../src/sim/roster';

const STYLE =
  'Pixel art, crisp hard-edged pixels, no anti-aliasing, bold dark-plum outline, three-tone cel shading with the light from the upper left, ' +
  'chunky blocky forms as if built from painted wooden blocks, warm festival palette, transparent background, single subject centred, no text.';

/** The sword itself, described closely enough to model from: silhouette first, then materials, then what makes it this sword. */
const SWORD: Record<string, string> = {
  emberline: 'A long sword whose blade is a single tongue of flame: it wavers left then right three times and thins to a sharp point. Deep orange at the edges, a bright yellow-white core running up the middle, small sparks breaking off the tip. Plain leather-wrapped grip, a blocky gold crossguard and pommel, scorched black where blade meets guard.',
  quickwater: 'A slender, narrow sword made of clear running water held in the shape of a blade: pale aqua, almost see-through, with three bright foam-white ripple bands crossing it and a drop falling from the tip. Thin silver crossguard shaped like a wave crest, grip wrapped in teal cord.',
  longmercy: 'A very long, pale crescent blade that starts straight at the guard and curves away like a quarter moon toward a fine point. Soft lilac-white, glowing faintly along the inner edge, a thin violet stripe near the base. Small round guard like a full moon, dark indigo grip, a silver tassel.',
  'kindly-wren': 'A sword that is a living branch: a straight brown bough with rough bark, four broad green leaves growing alternately from its sides, and a single pink blossom open at the very tip. A knot in the wood serves as the guard; the grip is the same branch wrapped in green twine.',
  bellhammer: 'A sword with a hammer for a head: a short thick steel shaft ending in a wide, heavy, square hammer block twice as broad as the shaft, banded with a bright blue stripe, its face dented from use. Stout wooden grip bound in blue cloth, iron ring pommel.',
  'old-patience': 'A plain, broad slab of grey stone carved into a sword: thick, flat, square-tipped with worn chipped corners, a thin pink inlay line running down its centre. No real guard, only a shoulder cut into the stone; the grip is wrapped in faded pink ribbon.',
  barracuda: 'A sword shaped exactly like a long silver fish held by its tail: forked dark-blue tail fin at the hilt, a narrow body swelling toward the head, a pointed snout for the tip, one round black eye, a blue lateral stripe, a small dark fin on the back and belly. Scales suggested by lighter pixels. The grip emerges from between the tail fins.',
  lumba: 'A sword that is a great log: a thick round length of brown timber with three darker rings of bark around it, the cut end pale with growth rings at the tip, and one small green leafy twig sprouting from the side. Twice as thick as an ordinary blade. A short stub of branch for a grip, wrapped in rope.',
  whirligig: 'A sword whose head is a wooden spinning top: a thin dowel grip and shaft leading to a wide striped top, magenta and teal bands, tapering to a dark metal point at the tip, with motion lines suggesting it turns.',
  porcupine: 'A sword that is a fistful of quills: a short wooden handle from which five long cream-coloured quills fan forward, the middle one longest, each tipped dark brown, bound at the base with a leather band.',
  scotchbonnet: 'A sword that is a red chilli pepper on its stalk: a short green curled stalk at the hilt, a plump glossy scarlet pepper swelling then tapering to a wrinkled point that bends slightly to one side, a white highlight down its length, heat shimmer above it.',
  dragonfly: 'A sword shaped like a dragonfly: a long thin segmented sky-blue body for the blade ending in a bright tip, and two pairs of pale translucent wings spread out to either side near the middle like a crossguard set too far forward.',
  skillet: 'A cast-iron frying pan held as a sword: a long flat black handle with a hole in the end, a wide round heavy pan for the blade, its inside glowing orange-hot, a rim of grey steel.',
  toadstool: 'A sword that is a toadstool: a thick pale cream stalk for the shaft, and at the end a broad domed red cap with white spots, three steps wide, a frill of gills showing underneath.',
  candlewick: 'A tall cream-coloured candle held as a sword: a straight waxy column with drips running down one side, a short black wick, and a steady orange teardrop flame at the tip with a yellow core. A brass candle-cup for a guard.',
  peacock: 'A sword that is a single peacock feather: a fine pale quill for the shaft, widening into a broad fan of teal fronds at the end, with the round eye of the feather in violet, blue and gold at its centre.',
  harpoon: 'A barbed whaling harpoon: a long weathered bone-white shaft, a steel head with two swept-back barbs, and a loop of pale blue rope coiled from the middle of the shaft and trailing.',
  buzzsaw: 'A circular saw blade on a pole: a wooden pole ending in a wide round steel disc edged with square teeth all the way round, an orange hub at its centre, sawdust flecks around it.',
  snowglobe: 'A snow globe on a brass stand held as a sword: a short brass handle and collar, and a large clear glass globe at the end, pale blue inside with white flakes swirling and a tiny white pine tree at its centre.',
  hummingbird: 'A sword shaped like a hummingbird flying beak-first: a plump emerald body near the hilt with a rose-pink throat, one small wing raised in a blur, and a very long needle-thin dark beak for the blade.',
  lighthouse: 'A sword that is a lighthouse: a tapering tower in broad red and white stripes, a dark gallery rail near the top, and a glowing pale-yellow lamp room at the tip throwing two short beams of light.',
};

/** Each relic as an object you could pick up. */
const RELIC: Record<string, string> = {
  phoenix: 'a single long feather, flame-orange fading to gold at the tip, edges curling like fire, a few embers drifting up from it',
  giant: 'a wide brown leather belt with an oversized square brass buckle stamped with a mountain',
  tiny: 'a small pointed mint-green cap with a bell on its tip, far too small for anyone',
  leech: 'a curved white fang hung on a red cord, a single drop of red at its point',
  bramble: 'a small coat woven from dark green thorny vines, a few red berries among the thorns',
  moonshard: 'a jagged sliver of pale lilac crystal, crescent-shaped, glowing softly, with two tiny motes orbiting it',
  missile: 'a small toy rocket with an orange nose-cone, a fox face painted on its side and a lit fuse for a tail',
  ghost: 'a white paper mask with two round eye holes and a simple smiling mouth, a faint pale double of it just behind',
  frostaura: 'a heart carved from blue ice, frost crystals growing from its surface, cold mist falling from it',
  nova: 'a small corked glass bottle holding a swirling pink-white breath of light, cracks spreading across the glass',
  stormjar: 'a squat clay jar with a rope-tied lid, a yellow lightning bolt crackling out from under the lid',
  emberboots: 'a pair of sturdy leather boots, soles glowing red-hot, small flames licking from the heels',
  powderkeg: 'a small wooden barrel bound with iron hoops, a red skull mark on its side, a fizzing fuse on top',
  behemoth: 'a round war drum with a red body and gold studs, a lightning bolt painted on its skin, a shockwave ring leaving it',
  sticky: 'a spiky green burr the size of a fist with a short lit fuse, sticky strands hanging off it',
  fireband: 'a thick finger ring of dark iron set with a glowing orange ember, a thread of flame rising from it',
  iceband: 'a thick finger ring of pale silver set with a chip of blue ice, frost spreading across the band',
  hook: 'a heavy iron butcher’s hook on a short length of chain',
  knuckle: 'a blocky iron knuckle-duster with four rounded studs, scuffed and dented',
  burning: 'a branding iron with a long handle, its end glowing orange in the shape of a flame',
  frost: 'a single large teardrop of solid blue ice with a white highlight',
  glass: 'a heart blown from clear rose-tinted glass, a hairline crack running across it',
  redmask: 'a scarlet festival mask with angry slanted eye holes and two short horns',
  skull: 'a small yellowed skull with glowing violet eye sockets and violet smoke rising from the crown',
  twin: 'a shard of mirror, triangular, showing a second smaller shard reflected inside it',
  homing: 'a single eyeball of amber glass with a slit pupil, set in a brass ring',
  ricochet: 'a short stubby sword made of pink rubber, bent as if it has just bounced',
  spellblade: 'a gold finger ring whose setting is a tiny silver sword blade standing upright',
  aftershock: 'a small hand drum with two ripple rings spreading out from its skin',
};

const tone = (hex: number): string => {
  const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 28) return max > 190 ? 'pale grey' : max > 90 ? 'grey' : 'charcoal';
  const h = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  const name = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'][Math.round((h / 6) * 8) % 8];
  return `${max > 215 && min > 110 ? 'pale ' : max < 130 ? 'dark ' : ''}${name}`;
};
const hairName: Record<number, string> = { 0x2c2226: 'black', 0x6a4630: 'brown', 0xf4efe4: 'white', 0xb5532f: 'auburn', 0x27324f: 'navy', 0xd9a441: 'blond' };
const skinName: Record<number, string> = { 0xf0c8a0: 'fair', 0xe6b088: 'light tan', 0xc98d5f: 'brown', 0x99623f: 'dark brown' };

const swords = ROSTER.map((s) => {
  const kit = kitFor(s.id);
  const look = lookFor(s);
  const build = look.wide > 1.15 ? 'broad-shouldered and stocky' : look.wide < 1.03 ? 'slight and narrow-shouldered' : 'of ordinary build';
  const character =
    `A small blocky festival swordfighter, about three heads tall with a slightly oversized square head, ${build}, standing in a relaxed ready stance and holding the sword described below in the right hand. ` +
    `Skin: ${skinName[look.skin] ?? 'tan'}. Hair: ${hairName[look.hairColour] ?? 'dark'}, ${look.hair === 'short' ? 'cropped short' : look.hair === 'bob' ? 'a chin-length bob' : 'tied back in a ponytail'}. ` +
    `Headwear: ${look.hat === 'none' ? 'none, hair showing' : `a ${look.hat}`}${look.hat === 'none' ? '' : ` in ${tone(s.color)}`}. ` +
    `Clothes: a plain ${tone(s.color)} tunic with a darker skirt below a brown leather belt, dark indigo trousers and chunky brown boots` +
    `${look.mark === 'plain' ? '' : `; a cream ${look.mark} on the chest`}${look.extra === 'none' ? '' : `; ${look.extra === 'scarf' ? 'a long scarf trailing behind' : `a ${look.extra}`}`}. ` +
    `Face: tall black eyes with a white highlight, small blush marks, ${look.face === 'stern' ? 'low stern brows' : look.face === 'content' ? 'eyes closed in two calm lines' : look.face === 'eyepatch' ? 'a black eyepatch over the left eye' : 'bright open expression'}. ` +
    `Their sword is ${s.name}: ${kit.shape.charAt(0).toLowerCase()}${kit.shape.slice(1)}. Their art is ${kit.art[0]}: ${kit.text[0]}`;
  return {
    id: s.id,
    name: s.name,
    look: describe(look),
    swordPrompt: `${STYLE} A weapon icon, drawn upright with the tip at the top, 64 by 64 pixels. ${SWORD[s.id] ?? kit.shape} Glow accents in ${tone(kit.color)}.`,
    characterPrompt: `${STYLE} A full-body character, three-quarter front view, 64 by 64 pixels. ${character}`,
  };
});

const relics = RELIC_IDS.map((id) => ({
  id,
  name: MODS[id].name,
  effect: MODS[id].text,
  prompt: `${STYLE} An item icon, 32 by 32 pixels, floating with a soft glow beneath it: ${RELIC[id] ?? MODS[id].name}.`,
}));

writeFileSync(new URL('../art/prompts.json', import.meta.url), JSON.stringify({ style: STYLE, swords, relics }, null, 2));
const missing = [...ROSTER.filter((s) => !SWORD[s.id]).map((s) => s.id), ...RELIC_IDS.filter((id) => !RELIC[id])];
console.log(`wrote ${swords.length} swords, ${swords.length} fighters, ${relics.length} relics${missing.length ? `; no hand-written description for: ${missing.join(', ')}` : ''}`);
console.log(swords[6].swordPrompt);
console.log(swords[6].characterPrompt);
