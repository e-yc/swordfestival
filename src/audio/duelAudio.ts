/**
 * The fight's sound: turns the sim's events into sound effects.
 *
 * Browsers only allow sound after the viewer has clicked or pressed a key, so nothing is
 * heard until `unlock` has been called from such an event.
 */
import type { DuelEvent } from '../sim/duel';
import { SOUNDS, SOUND_IDS, soundFile, type SoundId } from './sounds';

/** The same sound is never started twice within this many seconds: stacked copies only get louder, not better. */
const MIN_GAP = 0.045;
/** Hit counts at which the combo counter changes colour, and the counter sounds. */
const COMBO_STEPS = [5, 8, 12, 16];
/** Every take is brought to this peak, so loudness is set by the sound list and not by how a file happened to come out. */
const PEAK = 0.8;

/** A take ready to play: where its sound really starts, and what to multiply it by. */
interface Take {
  buf: AudioBuffer;
  from: number;
  norm: number;
}

/** Generated clips often open with a tenth of a second of near silence, which would put every hit late. */
function measure(buf: AudioBuffer): Take {
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  let first = 0;
  while (first < d.length && Math.abs(d[first]) < peak * 0.1) first++;
  return { buf, from: Math.max(0, first / buf.sampleRate - 0.005), norm: peak > 0.01 ? Math.min(8, PEAK / peak) : 1 };
}

export class DuelAudio {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private readonly takes = new Map<SoundId, Take[]>();
  private readonly lastAt = new Map<SoundId, number>();
  private readonly lastTake = new Map<SoundId, number>();
  private readonly timers: number[] = [];
  private chain = [0, 0];
  muted = false;

  /** Call from a click or key press. Safe to call every time. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    // Everything goes through one compressor so a pile-up of hits does not clip.
    const squash = ctx.createDynamicsCompressor();
    squash.threshold.value = -14;
    squash.ratio.value = 5;
    squash.attack.value = 0.003;
    squash.release.value = 0.18;
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    this.out.connect(squash).connect(ctx.destination);
    for (const id of SOUND_IDS) {
      for (let take = 1; take <= SOUNDS[id].takes; take++) void this.load(id, take);
    }
  }

  private async load(id: SoundId, take: number): Promise<void> {
    try {
      const res = await fetch(soundFile(id, take));
      // The dev server answers a missing file with the page itself, which is not sound.
      if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('audio')) return;
      const buf = await this.ctx!.decodeAudioData(await res.arrayBuffer());
      const list = this.takes.get(id) ?? [];
      list.push(measure(buf));
      this.takes.set(id, list);
    } catch {
      // Not made yet, or not decodable: that sound stays silent.
    }
  }

  /** How many of the listed sounds have at least one take loaded. */
  loaded(): number {
    return this.takes.size;
  }

  play(id: SoundId, opts: { gain?: number; rate?: number; pan?: number; vary?: number } = {}): void {
    const ctx = this.ctx;
    const list = this.takes.get(id);
    if (!ctx || !this.out || this.muted || !list?.length || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - (this.lastAt.get(id) ?? -1) < MIN_GAP) return;
    this.lastAt.set(id, now);
    // Never the same take twice running, when there is a choice.
    let k = Math.floor(Math.random() * list.length);
    if (list.length > 1 && k === this.lastTake.get(id)) k = (k + 1) % list.length;
    this.lastTake.set(id, k);
    const src = ctx.createBufferSource();
    const take = list[k];
    src.buffer = take.buf;
    const vary = opts.vary ?? 0.05;
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * vary);
    const gain = ctx.createGain();
    gain.gain.value = SOUNDS[id].gain * (opts.gain ?? 1) * take.norm;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.6, Math.min(0.6, opts.pan ?? 0));
    src.connect(gain).connect(pan).connect(this.out);
    src.start(0, take.from);
  }

  /** A new fight: forget the last one, and sound the versus card if it is shown. */
  begin(cues: { slash: number; slam: number; open: number } | null): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.length = 0;
    this.chain = [0, 0];
    if (!cues) return;
    const at = (id: SoundId, s: number) => this.timers.push(window.setTimeout(() => this.play(id, { vary: 0 }), s * 1000));
    at('vs_slash', cues.slash);
    at('vs_slam', cues.slam);
    at('vs_open', cues.open);
  }

  /** `x` is where it happened across the arena, -1 to 1, for a little stereo. */
  onEvent(e: DuelEvent, x = 0): void {
    const pan = x * 0.5;
    switch (e.type) {
      case 'swing':
        this.play('swing', { pan, vary: 0.1 });
        break;
      case 'heavy':
        this.play('swing_heavy', { pan });
        break;
      case 'riser':
        if (e.stage === 'cut') this.play('swing_heavy', { pan, rate: 1.15 });
        break;
      case 'hit': {
        const big = e.launch || e.move === 'launcher';
        const id: SoundId = e.move === 'spike' ? 'hit_spike' : e.move === 'juggle' ? 'hit_heavy' : big || e.move === 'homer' || e.move === 'midair' ? 'hit_launch' : e.kind === 'heavy' || e.move === 'heavy' || e.move === 'finisher' || e.move === 'ult' ? 'hit_heavy' : 'hit_light';
        // Each hit of a combo sits a little higher than the last, so a long one climbs.
        this.play(id, { pan, rate: 1 + Math.min(e.chain, 16) * 0.012, gain: e.move === 'midair' ? 1.5 : e.move === 'homer' ? 1.3 : e.damage < 1.5 ? 0.55 : 1 }); // a nick is quieter
        const was = this.chain[e.attacker];
        this.chain[e.attacker] = e.chain;
        this.chain[1 - e.attacker] = 0;
        const step = COMBO_STEPS.findIndex((n) => was < n && e.chain >= n);
        if (step >= 0) this.play('combo_up', { rate: 1 + step * 0.12, vary: 0 });
        break;
      }
      case 'land':
        if (e.slam || e.big) this.play('land_slam', { pan, gain: e.slam ? 1 : 0.7 });
        break;
      case 'crash':
        this.play('crash', { pan });
        break;
      case 'parry':
        this.play('parry', { pan });
        break;
      case 'clash':
        this.play('clash', { pan });
        break;
      case 'deflect':
        this.play('deflect', { pan, rate: 1 + Math.min(e.rally, 5) * 0.06 });
        break;
      case 'airdodge':
        this.play('dodge', { pan, rate: 1.25 });
        break;
      case 'dodge':
        this.play('dodge', { pan });
        break;
      case 'evade':
        this.play(e.big ? 'evade' : 'dodge', { pan });
        break;
      case 'break':
        this.play('breakout', { pan });
        break;
      case 'grab':
        this.play('grab', { pan });
        break;
      case 'followup':
        if (e.stage === 'crouch') this.play('art', { pan, rate: 0.8 });
        else if (e.stage === 'takeoff') this.play('swing_heavy', { pan, rate: 1.3, gain: 1.3 });
        break;
      case 'whiff':
        this.play('swing', { pan, rate: 0.8 });
        break;
      case 'feint':
        this.play('dodge', { pan, rate: 1.2 });
        break;
      case 'throw':
        this.play('throw', { pan });
        break;
      case 'wave':
        if (e.kind === 'slash') this.play('shot', { pan });
        break;
      case 'aoe':
        this.play('blast', { pan, gain: e.r > 250 ? 1 : 0.7 });
        break;
      case 'sig':
        this.play(e.ult ? 'ult' : 'art', { pan: pan * 0.5 });
        break;
      case 'awaken':
        this.play('awaken');
        break;
      case 'last_stand':
        this.play('last_stand');
        break;
      case 'pickup':
        this.play(e.kind === 'mod' ? 'pickup_relic' : 'pickup_heal', { pan });
        break;
      case 'death':
        this.play('finish', { vary: 0 });
        this.timers.push(window.setTimeout(() => this.play('victory', { vary: 0 }), 2400));
        break;
      default:
        break;
    }
  }
}
