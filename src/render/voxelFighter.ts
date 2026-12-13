/**
 * Dresses the game's skeleton in a modelled figure. The model comes as ten parts (head, body,
 * two upper arms, two forearms, two thighs, two shins), each built about its own joint, so the
 * skeleton can pose them exactly as it poses the plain blocks. The face stays the rig's own:
 * eyes, brows and mouth still blink and scowl.
 */
import * as THREE from 'three';
import type { FighterParts } from './fighter';
import { loadParts, voxelize } from './voxelize';

const PARTS = ['head', 'upper', 'armR', 'armL', 'elbowR', 'elbowL', 'legR', 'legL', 'kneeR', 'kneeL'] as const;
/** The edge of one block, in the skeleton's units. The figure stands about 190 tall. */
export const BLOCK = 2;

const cache = new Map<string, Promise<Map<string, THREE.InstancedMesh>>>();

function cut(id: string, block: number): Promise<Map<string, THREE.InstancedMesh>> {
  const key = `${id}@${block}`;
  if (!cache.has(key)) {
    cache.set(
      key,
      loadParts(`/art/models/fighters/${id}.glb`, (mesh) => {
        // Each piece hangs under an empty named <sword>__<part>.
        for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
          const m = /__([A-Za-z]+)$/.exec(o.name);
          if (m && (PARTS as readonly string[]).includes(m[1])) return m[1];
        }
        return null;
      }).then((groups) => new Map([...groups].map(([name, tris]) => [name, voxelize(tris, 0, block)]))),
    );
  }
  return cache.get(key)!;
}

/** Replace a built fighter's blocks with its modelled parts. Returns the number of blocks used. */
export async function dress(parts: FighterParts, id: string, block = BLOCK): Promise<number> {
  const meshes = await cut(id, block);
  const face = new Set<THREE.Object3D>([...parts.eyes, ...parts.brows, parts.mouth]);
  const hide = (o: THREE.Object3D) => {
    if (face.has(o)) return;
    if ((o as THREE.Mesh).isMesh) o.visible = false;
    for (const c of o.children) hide(c);
  };
  hide(parts.root);
  let blocks = 0;
  for (const name of PARTS) {
    const cutMesh = meshes.get(name);
    if (!cutMesh) continue;
    const mesh = cutMesh.clone();
    mesh.scale.setScalar(cutMesh.userData.step);
    mesh.position.copy(cutMesh.userData.centre);
    // The model faces +z with the fighter's left on +x; the skeleton looks along +x with its right on +z.
    const turn = new THREE.Group();
    turn.rotation.y = Math.PI / 2;
    turn.add(mesh);
    parts[name].add(turn);
    blocks += cutMesh.userData.blocks;
  }
  return blocks;
}
