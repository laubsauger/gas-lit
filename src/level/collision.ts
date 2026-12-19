import type { Vec2, WallRect } from '../core/types';

export interface DoorColliderSegment {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  active: boolean;
}

/**
 * Resolves a circle entity against axis-aligned walls and active swinging door segments.
 */
export function resolveCircleWorldCollision(
  pos: Vec2,
  radius: number,
  walls: readonly WallRect[],
  doors: readonly DoorColliderSegment[],
): boolean {
  let collided = false;

  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const halfW = w.w * 0.5;
    const halfD = w.d * 0.5;
    const minX = w.x - halfW;
    const maxX = w.x + halfW;
    const minZ = w.z - halfD;
    const maxZ = w.z + halfD;

    const closestX = Math.max(minX, Math.min(pos.x, maxX));
    const closestZ = Math.max(minZ, Math.min(pos.z, maxZ));
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const d2 = dx * dx + dz * dz;

    if (d2 < radius * radius) {
      collided = true;
      if (d2 > 1e-6) {
        const dist = Math.sqrt(d2);
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Inside AABB fallback: push out along shortest axis
        const penL = Math.abs(pos.x - minX);
        const penR = Math.abs(maxX - pos.x);
        const penU = Math.abs(pos.z - minZ);
        const penD = Math.abs(maxZ - pos.z);
        const minPen = Math.min(penL, penR, penU, penD);
        if (minPen === penL) pos.x = minX - radius;
        else if (minPen === penR) pos.x = maxX + radius;
        else if (minPen === penU) pos.z = minZ - radius;
        else pos.z = maxZ + radius;
      }
    }
  }

  for (let i = 0; i < doors.length; i++) {
    const seg = doors[i];
    if (!seg.active) continue;
    const vx = seg.x1 - seg.x0;
    const vz = seg.z1 - seg.z0;
    const len2 = vx * vx + vz * vz;
    if (len2 < 1e-5) continue;
    const t = Math.max(0, Math.min(1, ((pos.x - seg.x0) * vx + (pos.z - seg.z0) * vz) / len2));
    const cx = seg.x0 + vx * t;
    const cz = seg.z0 + vz * t;
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const doorHalfThick = 0.14;
    const minDist = radius + doorHalfThick;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDist * minDist && d2 > 1e-6) {
      collided = true;
      const dist = Math.sqrt(d2);
      const push = minDist - dist;
      pos.x += (dx / dist) * push;
      pos.z += (dz / dist) * push;
    }
  }

  return collided;
}
