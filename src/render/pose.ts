/**
 * A fighter's pose: one number per joint, and the one place that turns those numbers
 * into the figure's rotations. The fight renderer and the pose sheet both go through
 * here, so a pose looks the same in both.
 *
 * Angles in radians. The figure faces +x with +z to its right.
 */
import type { FighterParts } from './fighter';

export interface Pose {
  lean: number; // forward bend of the whole body
  roll: number; // tip to the side
  twist: number; // upper body yaw; > 0 turns toward the fighter's left
  armR: number; // sword arm swing: 0 hangs, PI/2 points forward, PI points up
  wrist: number; // extra sword angle past the forearm
  armL: number;
  legL: number;
  legR: number;
  bodyY: number; // hips up or down from standing
  head: number; // nod: > 0 looks up
  elbowR: number; // bend: > 0 folds the forearm forward and up
  elbowL: number;
  kneeL: number; // bend: > 0 folds the shin back
  kneeR: number;
  armRx: number; // arm lifted out to its own side
  armLx: number;
  legLx: number; // leg splayed out to its own side
  legRx: number;
  headY: number; // head turn, on top of what the shoulders do; > 0 toward the fighter's left
  wristX: number; // blade swung sideways, toward the fighter's left
}

export const POSE_KEYS = [
  'lean', 'roll', 'twist', 'armR', 'wrist', 'armL', 'legL', 'legR', 'bodyY', 'head',
  'elbowR', 'elbowL', 'kneeL', 'kneeR', 'armRx', 'armLx', 'legLx', 'legRx', 'headY', 'wristX',
] as const;

/** Standing easy, sword held ahead. Every pose starts from this and changes what it needs to. */
export const REST: Pose = {
  lean: 0.1, roll: 0, twist: 0, armR: 0.55, wrist: 0.85, armL: 0.6, legL: 0.2, legR: -0.2, bodyY: -3, head: 0,
  elbowR: 0, elbowL: 0, kneeL: 0, kneeR: 0, armRx: 0, armLx: 0, legLx: 0, legRx: 0, headY: 0, wristX: 0,
};

export function applyPose(parts: FighterParts, p: Pose): void {
  parts.body.position.y = parts.hip + p.bodyY;
  parts.body.rotation.z = -p.lean;
  parts.body.rotation.x = p.roll;
  parts.upper.rotation.y = p.twist;
  parts.head.rotation.z = p.head;
  parts.head.rotation.y = p.twist * 0.5 + p.headY;
  parts.armR.rotation.z = p.armR;
  parts.armR.rotation.x = -p.armRx;
  parts.armL.rotation.z = p.armL;
  parts.armL.rotation.x = p.armLx;
  parts.elbowR.rotation.z = p.elbowR;
  parts.elbowL.rotation.z = p.elbowL;
  parts.wrist.rotation.z = p.wrist;
  parts.wrist.rotation.x = p.wristX;
  parts.legL.rotation.z = p.legL;
  parts.legL.rotation.x = p.legLx;
  parts.legR.rotation.z = p.legR;
  parts.legR.rotation.x = -p.legRx;
  parts.kneeL.rotation.z = -p.kneeL;
  parts.kneeR.rotation.z = -p.kneeR;
}
