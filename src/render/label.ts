import * as THREE from 'three';

/** A canvas-backed text plane for the overlay pass, one canvas pixel per world unit. */
export class Label {
  readonly mesh: THREE.Mesh;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;

  constructor(
    private readonly w: number,
    private readonly h: number,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    this.ctx = canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  }

  paint(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void {
    this.ctx.clearRect(0, 0, this.w, this.h);
    draw(this.ctx, this.w, this.h);
    this.tex.needsUpdate = true;
  }
}

export const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
