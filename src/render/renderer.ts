/**
 * Draws a Match from simulation state only. Everything, text included,
 * goes into the one 1080x1920 canvas so capture needs a single surface.
 */
import * as THREE from 'three';
import { ARENA, FIGHTER_R, MAX_HP, type Match, type Side, type SimEvent } from '../sim/match';
import { Rng } from '../sim/rng';

export const WIDTH = 1080;
export const HEIGHT = 1920;
const AX = 40; // arena origin on the canvas, y up
const AY = 420;

const INK = 0x12101a;
const FLOOR = 0x1d1a28;
const GOLD = 0xe8b04a;
const CREAM = 0xf3ead7;
const STEEL = 0xdfe6ee;
const NAME_FONT = 'Georgia, "Times New Roman", serif';
const NUM_FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';

const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Everything is transparent with depth testing off, so renderOrder alone decides layering. */
function flat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false });
}

function mesh(geo: THREE.BufferGeometry, material: THREE.Material, order: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.renderOrder = order;
  return m;
}

/** A canvas-backed text plane, one canvas pixel per world unit. */
class Label {
  readonly mesh: THREE.Mesh;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;

  constructor(
    private readonly w: number,
    private readonly h: number,
    order: number,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    this.ctx = canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false });
    this.mesh = mesh(new THREE.PlaneGeometry(w, h), material, order);
  }

  paint(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void {
    this.ctx.clearRect(0, 0, this.w, this.h);
    draw(this.ctx, this.w, this.h);
    this.tex.needsUpdate = true;
  }
}

interface FighterViz {
  body: THREE.Group;
  disc: THREE.MeshBasicMaterial;
  color: THREE.Color;
  hp: Label;
  shownHp: number;
  sword: THREE.Group;
  blade: THREE.Mesh;
  bladeMat: THREE.MeshBasicMaterial;
  flash: number;
}

interface Spark {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

const WHITE = new THREE.Color(0xffffff);

export class MatchRenderer {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, WIDTH, HEIGHT, 0, -10, 10);
  private readonly matchRoot = new THREE.Group();
  private readonly header = new Label(1000, 170, 20);
  private readonly endCard = new Label(1000, 300, 40);
  private readonly sparks: Spark[] = [];
  private fighters: FighterViz[] = [];
  private shake = 0;
  /** Render-side randomness is seeded too, so a replayed match draws identically. */
  private fx = new Rng(1);

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.gl.setPixelRatio(1);
    this.gl.setSize(WIDTH, HEIGHT, false);
    this.gl.setClearColor(INK);
    this.buildArena();
    this.scene.add(this.matchRoot);

    this.header.mesh.position.set(WIDTH / 2, AY + ARENA + 120, 0);
    this.endCard.mesh.position.set(WIDTH / 2, AY + ARENA * 0.72, 0);
    this.endCard.mesh.visible = false;
    this.scene.add(this.header.mesh, this.endCard.mesh);

    const sparkGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 180; i++) {
      const mat = flat(0xffffff);
      const m = mesh(sparkGeo, mat, 30);
      m.visible = false;
      this.scene.add(m);
      this.sparks.push({ mesh: m, mat, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1 });
    }
  }

  private buildArena(): void {
    const cx = AX + ARENA / 2;
    const cy = AY + ARENA / 2;
    const border = mesh(new THREE.PlaneGeometry(ARENA + 16, ARENA + 16), flat(GOLD), 0);
    const floor = mesh(new THREE.PlaneGeometry(ARENA, ARENA), flat(FLOOR), 1);
    const ring = mesh(new THREE.RingGeometry(318, 322, 96), flat(CREAM, 0.12), 2);
    const inner = mesh(new THREE.RingGeometry(88, 90, 64), flat(CREAM, 0.1), 2);
    for (const m of [border, floor, ring, inner]) {
      m.position.set(cx, cy, 0);
      this.scene.add(m);
    }
    // Corner lantern marks.
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const d = mesh(new THREE.CircleGeometry(7, 4), flat(GOLD, 0.55), 2);
      d.position.set(cx + sx * (ARENA / 2 - 34), cy + sy * (ARENA / 2 - 34), 0);
      this.scene.add(d);
    }
  }

  setMatch(match: Match): void {
    this.matchRoot.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.MeshBasicMaterial;
        m.map?.dispose();
        m.dispose();
      }
    });
    this.matchRoot.clear();
    this.fighters = [];
    this.fx = new Rng(match.seed ^ 0x5f0d);
    this.shake = 0;
    this.endCard.mesh.visible = false;
    for (const s of this.sparks) {
      s.life = 0;
      s.mesh.visible = false;
    }

    for (const i of [0, 1] as const) {
      const sword = match.swords[i];
      const color = new THREE.Color(sword.color);
      const dark = color.clone().multiplyScalar(0.45);

      const body = new THREE.Group();
      const disc = flat(sword.color);
      body.add(mesh(new THREE.CircleGeometry(FIGHTER_R, 48), disc, 12));
      body.add(mesh(new THREE.RingGeometry(FIGHTER_R - 7, FIGHTER_R, 48), flat(dark.getHex()), 13));
      const hp = new Label(128, 128, 14);
      body.add(hp.mesh);

      const swordGroup = new THREE.Group();
      const shape = new THREE.Shape();
      shape.moveTo(0, -8);
      shape.lineTo(0.88, -7);
      shape.lineTo(1, 0);
      shape.lineTo(0.88, 7);
      shape.lineTo(0, 8);
      shape.closePath();
      const bladeMat = flat(STEEL);
      const blade = mesh(new THREE.ShapeGeometry(shape), bladeMat, 10);
      blade.position.x = FIGHTER_R + 2;
      const fuller = mesh(new THREE.PlaneGeometry(0.7, 2.5), flat(0x6f7a8c, 0.8), 11);
      fuller.position.x = 0.42;
      blade.add(fuller);
      const guard = mesh(new THREE.PlaneGeometry(10, 44), flat(GOLD), 11);
      guard.position.x = FIGHTER_R + 5;
      const grip = mesh(new THREE.PlaneGeometry(FIGHTER_R * 0.5, 9), flat(dark.getHex()), 9);
      grip.position.x = FIGHTER_R * 0.85;
      swordGroup.add(grip, blade, guard);

      this.matchRoot.add(swordGroup, body);
      this.fighters.push({ body, disc, color, hp, shownHp: -1, sword: swordGroup, blade, bladeMat, flash: 0 });
    }

    const [a, b] = match.swords;
    this.header.paint((ctx, w, h) => {
      ctx.textBaseline = 'middle';
      const side = (x: number, align: CanvasTextAlign, title: string, name: string, color: number) => {
        ctx.textAlign = align;
        ctx.fillStyle = css(color);
        ctx.font = `700 58px ${NAME_FONT}`;
        ctx.fillText(title.toUpperCase(), x, h * 0.36, w * 0.42);
        ctx.fillStyle = css(CREAM);
        ctx.globalAlpha = 0.8;
        ctx.font = `italic 34px ${NAME_FONT}`;
        ctx.fillText(name, x, h * 0.74, w * 0.42);
        ctx.globalAlpha = 1;
      };
      side(0, 'left', a.name, '', a.color);
      side(w, 'right', b.name, '', b.color);
      ctx.textAlign = 'center';
      ctx.fillStyle = css(GOLD);
      ctx.font = `italic 30px ${NAME_FONT}`;
      ctx.fillText('vs', w / 2, h * 0.4);
    });
  }

  onEvent(e: SimEvent, match: Match): void {
    if (e.type === 'hit') {
      const victim = this.fighters[1 - e.attacker];
      victim.flash = 0.14;
      this.shake = Math.max(this.shake, Math.min(26, 4 + e.damage * 1.3));
      this.burst(e.x, e.y, Math.min(40, Math.round(6 + e.damage)), match.swords[e.attacker].color, 520 + e.damage * 18);
    } else if (e.type === 'parry') {
      this.burst(e.x, e.y, 9, CREAM, 420);
      this.burst(e.x, e.y, 4, GOLD, 300);
    } else if (e.type === 'death') {
      const f = match.fighters[e.fighter];
      this.burst(f.x, f.y, 70, match.swords[e.fighter].color, 900);
      this.shake = 30;
    }
  }

  showEndCard(match: Match): void {
    if (match.winner === null || this.endCard.mesh.visible) return;
    const w = match.swords[match.winner];
    this.endCard.paint((ctx, cw, ch) => {
      ctx.fillStyle = 'rgba(18, 16, 26, 0.86)';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = css(GOLD);
      ctx.fillRect(0, 0, cw, 4);
      ctx.fillRect(0, ch - 4, cw, 4);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = css(w.color);
      ctx.font = `700 92px ${NAME_FONT}`;
      ctx.fillText(w.name, cw / 2, ch * 0.38, cw - 80);
      ctx.fillStyle = css(CREAM);
      ctx.font = `italic 40px ${NAME_FONT}`;
      ctx.fillText('takes the match', cw / 2, ch * 0.75, cw - 80);
    });
    this.endCard.mesh.visible = true;
  }

  /** Sync visuals to the match and draw. `dt` is elapsed presentation time, already slow-mo scaled. */
  draw(match: Match, dt: number, _real?: number): void {
    for (const i of [0, 1] as const) {
      const f = match.fighters[i];
      const v = this.fighters[i];
      const alive = match.winner === null || match.winner === i;
      v.body.visible = v.sword.visible = alive;
      if (!alive) continue;

      const x = AX + f.x;
      const y = AY + f.y;
      v.body.position.set(x, y, 0);
      v.sword.position.set(x, y, 0);
      v.sword.rotation.z = f.angle;
      v.blade.scale.x = match.reach(i as Side) - 2;
      v.bladeMat.color.setHex(f.stun > 0 ? 0x7f95c4 : STEEL);

      v.flash = Math.max(0, v.flash - dt);
      v.disc.color.copy(v.color).lerp(WHITE, Math.min(1, v.flash / 0.14));

      const hp = Math.max(0, Math.ceil(f.hp));
      if (hp !== v.shownHp) {
        v.shownHp = hp;
        v.hp.paint((ctx, w, h) => {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `800 ${hp >= MAX_HP ? 50 : 58}px ${NUM_FONT}`;
          ctx.lineWidth = 7;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(18, 16, 26, 0.9)';
          ctx.strokeText(String(hp), w / 2, h / 2 + 2);
          ctx.fillStyle = css(CREAM);
          ctx.fillText(String(hp), w / 2, h / 2 + 2);
        });
      }
    }

    for (const s of this.sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      const drag = Math.max(0, 1 - 3.5 * dt);
      s.vx *= drag;
      s.vy *= drag;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      const k = s.life / s.maxLife;
      s.mesh.scale.setScalar(Math.max(0.01, s.size * k));
      s.mat.opacity = Math.min(1, k * 1.6);
    }

    this.shake *= Math.exp(-9 * dt);
    const sx = this.shake > 0.3 ? this.fx.range(-1, 1) * this.shake : 0;
    const sy = this.shake > 0.3 ? this.fx.range(-1, 1) * this.shake : 0;
    this.camera.position.set(sx, sy, 0);
    this.gl.render(this.scene, this.camera);
  }

  private burst(simX: number, simY: number, count: number, color: number, speed: number): void {
    let n = count;
    for (const s of this.sparks) {
      if (n <= 0) break;
      if (s.life > 0) continue;
      n--;
      const a = this.fx.range(0, Math.PI * 2);
      const v = speed * this.fx.range(0.25, 1);
      s.vx = Math.cos(a) * v;
      s.vy = Math.sin(a) * v;
      s.maxLife = s.life = this.fx.range(0.25, 0.6);
      s.size = this.fx.range(7, 16);
      s.mat.color.setHex(color);
      s.mat.opacity = 1;
      s.mesh.position.set(AX + simX, AY + simY, 0);
      s.mesh.rotation.z = a;
      s.mesh.scale.setScalar(s.size);
      s.mesh.visible = true;
    }
  }
}
