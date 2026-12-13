/**
 * The air between the lens and the scene, as one pass over the finished picture.
 *
 * Two things, both worked out at half size from the scene's depth and then laid over it:
 *
 * Contact shade. Where surfaces meet (a foot and the ground, a trunk and the grass, the
 * inside of a fold) less of the sky reaches, so it is darker there, and toward the colour
 * of the shade rather than black. Found by looking at a ring of points round each pixel
 * and asking how many of them stand above its surface.
 *
 * Light in the air. The line from the lens to each pixel is walked in steps, and at each
 * step the sun's shadow map is asked whether the sun reaches that point. Lit stretches
 * glow, shaded ones do not: where leaves break the light, it comes down in beams.
 */
import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const AIR = /* glsl */ `
precision highp sampler2DShadow;
uniform sampler2D tDepth;
uniform sampler2DShadow tShadow;
uniform mat4 projInv;
uniform mat4 proj;
uniform mat4 camWorld;
uniform mat4 shadowMat;
uniform vec3 camPos;
uniform vec3 sunDir;
uniform vec2 px;
uniform float radius;
uniform float reach;
uniform float density;
uniform float shadowOn;
varying vec2 vUv;

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 vpos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}

void main() {
  float d = texture2D(tDepth, vUv).x;
  float n = ign(gl_FragCoord.xy);
  vec3 P = vpos(vUv);
  float ao = 1.0;
  if (d < 0.99995) {
    // The surface's facing, from its neighbours: on each axis the nearer-in-depth of the two, so an edge does not bend it.
    vec3 xa = vpos(vUv + vec2(px.x, 0.0));
    vec3 xb = vpos(vUv - vec2(px.x, 0.0));
    vec3 ya = vpos(vUv + vec2(0.0, px.y));
    vec3 yb = vpos(vUv - vec2(0.0, px.y));
    vec3 dx = abs(xa.z - P.z) < abs(P.z - xb.z) ? xa - P : P - xb;
    vec3 dy = abs(ya.z - P.z) < abs(P.z - yb.z) ? ya - P : P - yb;
    vec3 N = normalize(cross(dx, dy));
    vec2 r = min(vec2(proj[0][0], proj[1][1]) * 0.5 * radius / max(1.0, -P.z), vec2(0.1));
    float occ = 0.0;
    for (int i = 0; i < TAPS; i++) {
      float a = float(i) * 2.399963 + n * 6.2832;
      vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / float(TAPS));
      vec3 v = (vpos(vUv + o * r) - P) / radius;
      float vv = dot(v, v);
      float f = max(1.0 - vv, 0.0);
      occ += f * f * f * max((dot(v, N) - 0.09) / (vv + 0.02), 0.0);
    }
    ao = clamp(1.0 - occ * (3.4 / float(TAPS)), 0.0, 1.0);
  }
  float beam = 0.0;
  if (shadowOn > 0.5) {
    vec3 W = (camWorld * vec4(P, 1.0)).xyz;
    vec3 ray = W - camPos;
    float len = min(length(ray), reach);
    vec3 dir = normalize(ray);
    float st = len / float(STEPS);
    float sum = 0.0;
    for (int i = 0; i < STEPS; i++) {
      vec3 s = camPos + dir * st * (float(i) + n);
      vec4 sc = shadowMat * vec4(s, 1.0);
      sc.xyz /= sc.w;
      float lit = 1.0;
      if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) lit = texture(tShadow, vec3(sc.xy, sc.z - 0.0015));
      // The haze lies low: thick near the ground, gone well above the trees.
      sum += lit * exp(-max(s.y, 0.0) / 650.0) * st;
    }
    // Brightest looking toward the sun, where the light is coming straight down the line of sight.
    float toward = max(dot(dir, sunDir), 0.0);
    beam = (1.0 - exp(-sum * density)) * (0.4 + 0.6 * toward * toward);
  }
  gl_FragColor = vec4(ao, beam, 0.0, 1.0);
}`;

const LAY = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tAir;
uniform sampler2D tDepth;
uniform vec2 px;
uniform vec2 nearFar;
uniform vec3 shade;
uniform vec3 beamColor;
uniform float aoK;
varying vec2 vUv;
float lin(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  return nearFar.x * nearFar.y / (nearFar.y - d * (nearFar.y - nearFar.x));
}
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  float z = lin(vUv);
  // Four taps a texel out each way, each already the average of four: the grain of the half-size
  // picture is smoothed away, but not across an edge, where the depths differ.
  vec2 acc = vec2(0.0);
  float ws = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + vec2(i == 0 || i == 2 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0) * px;
    float w = 1.0 / (1.0 + abs(lin(uv) - z) * 0.03);
    acc += texture2D(tAir, uv).rg * w;
    ws += w;
  }
  acc /= ws;
  c.rgb *= mix(vec3(1.0), mix(shade, vec3(1.0), acc.r), aoK);
  c.rgb += beamColor * acc.g;
  if (aoK > 1.5) c.rgb = vec3(acc.r);
  gl_FragColor = c;
}`;

export class AirPass extends Pass {
  /** How strongly the contact shade is laid on: 0 to 1. */
  aoK = new URLSearchParams(location.search).has('aodebug') ? 2 : 0.85;
  /** What shaded places are tinted toward. */
  readonly shade = new THREE.Color(0.3, 0.36, 0.5);
  /** The colour of the light in the air; black turns the beams off. */
  readonly beamColor = new THREE.Color(0, 0, 0);
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly air: THREE.ShaderMaterial;
  private readonly lay: THREE.ShaderMaterial;
  private readonly airQuad: FullScreenQuad;
  private readonly layQuad: FullScreenQuad;

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly sun: THREE.DirectionalLight, width: number, height: number, taps: number, steps: number) {
    super();
    const w = Math.round(width / 2);
    const h = Math.round(height / 2);
    this.rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    this.air = new THREE.ShaderMaterial({
      defines: { TAPS: taps, STEPS: steps },
      uniforms: {
        tDepth: { value: null }, tShadow: { value: null },
        projInv: { value: new THREE.Matrix4() }, proj: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, shadowMat: { value: new THREE.Matrix4() },
        camPos: { value: new THREE.Vector3() }, sunDir: { value: new THREE.Vector3() },
        px: { value: new THREE.Vector2(1 / w, 1 / h) }, radius: { value: 95 }, reach: { value: 5200 }, density: { value: 0.00022 }, shadowOn: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: AIR, depthTest: false, depthWrite: false,
    });
    this.lay = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, tAir: { value: this.rt.texture }, tDepth: { value: null },
        px: { value: new THREE.Vector2(1 / w, 1 / h) }, nearFar: { value: new THREE.Vector2(100, 14000) },
        shade: { value: this.shade }, beamColor: { value: this.beamColor }, aoK: { value: 0.85 },
      },
      vertexShader: VERT, fragmentShader: LAY, depthTest: false, depthWrite: false,
    });
    this.airQuad = new FullScreenQuad(this.air);
    this.layQuad = new FullScreenQuad(this.lay);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const depth = readBuffer.depthTexture;
    const cam = this.camera;
    const a = this.air.uniforms;
    a.tDepth.value = depth;
    (a.projInv.value as THREE.Matrix4).copy(cam.projectionMatrixInverse);
    (a.proj.value as THREE.Matrix4).copy(cam.projectionMatrix);
    (a.camWorld.value as THREE.Matrix4).copy(cam.matrixWorld);
    (a.camPos.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld);
    (a.sunDir.value as THREE.Vector3).copy(this.sun.position).sub(this.sun.target.position).normalize();
    const map = this.sun.shadow.map?.depthTexture ?? null;
    const beams = map !== null && this.sun.castShadow && this.beamColor.r + this.beamColor.g + this.beamColor.b > 0.001;
    a.tShadow.value = map;
    a.shadowOn.value = beams ? 1 : 0;
    if (beams) (a.shadowMat.value as THREE.Matrix4).copy(this.sun.shadow.matrix);
    renderer.setRenderTarget(this.rt);
    this.airQuad.render(renderer);

    const l = this.lay.uniforms;
    l.tDiffuse.value = readBuffer.texture;
    l.tDepth.value = depth;
    (l.nearFar.value as THREE.Vector2).set(cam.near, cam.far);
    l.aoK.value = this.aoK;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.layQuad.render(renderer);
  }

  override dispose(): void {
    this.rt.dispose();
    this.air.dispose();
    this.lay.dispose();
    this.airQuad.dispose();
    this.layQuad.dispose();
  }
}
