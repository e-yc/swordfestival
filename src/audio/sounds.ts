/**
 * Every sound the fight makes: what it should sound like, and how long.
 *
 * This list is the brief for generating the files and the index for playing them. Each
 * sound lives at public/audio/<id>-<take>.mp3, takes numbered from 1; a sound with several
 * takes plays a different one each time so a run of hits never sounds like a loop.
 * A file that is missing is simply silent, so the list can be filled in a few at a time.
 *
 * The look is blocky and bright with manga impact frames, so the sounds are the anime
 * fighting-game kind: tight, punchy, a little larger than life, never gory.
 */
export interface SoundSpec {
  /** What to ask a sound generator for. */
  prompt: string;
  /** Length to generate, in seconds. */
  seconds: number;
  /** How many different takes to keep. */
  takes: number;
  /** Loudness against the others, 1 being an ordinary hit. */
  gain: number;
}

const STYLE = 'Anime fighting game sound effect, clean, punchy, dry, no music, no voice.';

export const SOUNDS = {
  // Blades moving and landing.
  swing: { prompt: `A quick light sword swing whoosh through the air. ${STYLE}`, seconds: 0.5, takes: 3, gain: 0.45 },
  swing_heavy: { prompt: `A heavy two-handed sword swing, a deep slow whoosh with weight. ${STYLE}`, seconds: 0.8, takes: 2, gain: 0.6 },
  hit_light: { prompt: `A sharp light sword slash hitting cloth and body, a crisp short cut with a small thud. ${STYLE}`, seconds: 0.5, takes: 4, gain: 0.8 },
  hit_heavy: { prompt: `A heavy sword blow landing hard, a meaty thud with a bright slicing edge and a short bass punch. ${STYLE}`, seconds: 0.8, takes: 3, gain: 1 },
  hit_launch: { prompt: `A huge uppercut impact that launches someone into the air, deep bass punch then a rising whoosh. ${STYLE}`, seconds: 1, takes: 2, gain: 1.1 },
  hit_spike: { prompt: `A brutal downward smash hit in mid-air, a cracking impact with a falling whistle. ${STYLE}`, seconds: 0.9, takes: 2, gain: 1.1 },
  land_slam: { prompt: `A body slamming into the ground, a heavy earth thud with a burst of dust and small debris. ${STYLE}`, seconds: 0.9, takes: 2, gain: 0.95 },
  crash: { prompt: `A body crashing through wooden fences and branches, splintering wood and a thud. ${STYLE}`, seconds: 1, takes: 2, gain: 0.9 },
  // Defence.
  parry: { prompt: `A perfect sword parry, a bright ringing metal clang with a sharp shimmering ping. ${STYLE}`, seconds: 0.9, takes: 2, gain: 1.05 },
  clash: { prompt: `Two swords clashing head on, a loud metal-on-metal crash with sparks and a short ring. ${STYLE}`, seconds: 0.9, takes: 3, gain: 1 },
  deflect: { prompt: `A sword batting a magic projectile back, a metallic ping followed by a reversed energy zip. ${STYLE}`, seconds: 0.8, takes: 2, gain: 1 },
  dodge: { prompt: `A fast dodge roll, a short soft cloth swish and a light foot scuff. ${STYLE}`, seconds: 0.5, takes: 2, gain: 0.4 },
  evade: { prompt: `A perfect last-instant dodge, a quick airy whoosh with a bright sparkling chime. ${STYLE}`, seconds: 0.7, takes: 1, gain: 0.8 },
  breakout: { prompt: `Breaking free of a combo, a sudden burst of air and a short shockwave pop. ${STYLE}`, seconds: 0.7, takes: 1, gain: 0.9 },
  // Grabs.
  grab: { prompt: `Grabbing an opponent by the collar, a quick cloth snatch and grip. ${STYLE}`, seconds: 0.5, takes: 1, gain: 0.7 },
  throw: { prompt: `Throwing someone hard, a strained whoosh of a body flung through the air. ${STYLE}`, seconds: 0.7, takes: 2, gain: 0.8 },
  // Projectiles and blasts.
  shot: { prompt: `Firing a crescent energy slash from a sword, a sharp charged release with a fast slicing whoosh. ${STYLE}`, seconds: 0.8, takes: 2, gain: 0.85 },
  blast: { prompt: `A magic explosion on the ground, a punchy boom with a short crackling tail. ${STYLE}`, seconds: 1, takes: 3, gain: 0.95 },
  // The big moves.
  art: { prompt: `A special sword technique activating, a quick rising energy charge ending in a bright flare. ${STYLE}`, seconds: 1, takes: 2, gain: 0.95 },
  ult: { prompt: `An ultimate attack unleashed, a dramatic deep power-up swell that bursts into a huge shimmering impact. ${STYLE}`, seconds: 1.8, takes: 1, gain: 1.2 },
  awaken: { prompt: `A sword awakening to a stronger form, a rising magical shimmer with a resonant metallic bloom. ${STYLE}`, seconds: 1.4, takes: 1, gain: 0.95 },
  last_stand: { prompt: `A desperate second wind, a single deep heartbeat thump then a fierce rising flame-like surge. ${STYLE}`, seconds: 1.5, takes: 1, gain: 1.1 },
  // Pickups.
  pickup_relic: { prompt: `Picking up a magic relic, a short bright arcade power-up jingle of three rising notes. Game sound effect, clean, no voice.`, seconds: 0.8, takes: 1, gain: 0.8 },
  pickup_heal: { prompt: `A healing pickup, a soft warm chime with a gentle sparkle. Game sound effect, clean, no voice.`, seconds: 0.8, takes: 1, gain: 0.7 },
  // The combo counter climbing through its tiers.
  combo_up: { prompt: `A combo counter levelling up, a short punchy arcade stinger, one bright rising blip with a snap. Game sound effect, clean, no voice.`, seconds: 0.5, takes: 1, gain: 0.75 },
  // The end.
  finish: { prompt: `The final killing blow of a duel, an enormous slow-motion sword impact, deep sub bass boom with a long ringing metal tail. ${STYLE}`, seconds: 2.2, takes: 1, gain: 1.3 },
  victory: { prompt: `A short triumphant victory fanfare with taiko drum and bright brass, festive, three seconds, ending on a held note.`, seconds: 3, takes: 1, gain: 0.9 },
  // The versus card.
  vs_slash: { prompt: `A single razor-fast sword slash across the screen, a sharp slicing shing. ${STYLE}`, seconds: 0.5, takes: 1, gain: 1 },
  vs_slam: { prompt: `A versus title card slamming onto the screen, a huge cinematic boom with a metallic clang and a taiko drum hit. No voice.`, seconds: 1.4, takes: 1, gain: 1.2 },
  vs_open: { prompt: `Two heavy stone doors sliding apart fast, a grinding whoosh ending in a round-start gong hit. No voice.`, seconds: 1.2, takes: 1, gain: 1 },
} as const satisfies Record<string, SoundSpec>;

export type SoundId = keyof typeof SOUNDS;
export const SOUND_IDS = Object.keys(SOUNDS) as SoundId[];
/** Where a take's file is served from. */
export const soundFile = (id: SoundId, take: number): string => `audio/${id}-${take}.mp3`;
