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

/**
 * Raycasts a 2D segment (x0,z0) -> (x1,z1) against walls and closed doors, returning
 * the fraction t in [0, 1] of the closest hit (with safety padding so arms/flames
 * NEVER poke through walls or doors!).
 */
export function raycastWorldSegment(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  walls: readonly WallRect[],
  doors: readonly DoorColliderSegment[],
  pad = 0.14,
): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const segLen = Math.hypot(dx, dz);
  if (segLen < 1e-5) return 1;

  let bestT = 1.0;

  // Slab intersection against expanded AABB walls
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const minX = w.x - w.w * 0.5 - pad;
    const maxX = w.x + w.w * 0.5 + pad;
    const minZ = w.z - w.d * 0.5 - pad;
    const maxZ = w.z + w.d * 0.5 + pad;

    let tmin = 0;
    let tmax = bestT;

    if (Math.abs(dx) < 1e-7) {
      if (x0 < minX || x0 > maxX) continue;
    } else {
      let tx1 = (minX - x0) / dx;
      let tx2 = (maxX - x0) / dx;
      if (tx1 > tx2) {
        const tmp = tx1;
        tx1 = tx2;
        tx2 = tmp;
      }
      tmin = Math.max(tmin, tx1);
      tmax = Math.min(tmax, tx2);
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-7) {
      if (z0 < minZ || z0 > maxZ) continue;
    } else {
      let tz1 = (minZ - z0) / dz;
      let tz2 = (maxZ - z0) / dz;
      if (tz1 > tz2) {
        const tmp = tz1;
        tz1 = tz2;
        tz2 = tmp;
      }
      tmin = Math.max(tmin, tz1);
      tmax = Math.min(tmax, tz2);
      if (tmin > tmax) continue;
    }

    if (tmin >= 0 && tmin < bestT) {
      bestT = tmin;
    }
  }

  // Segment-vs-segment intersection against closed doors
  for (let i = 0; i < doors.length; i++) {
    const d = doors[i];
    if (!d.active) continue;
    const rx = dx;
    const rz = dz;
    const sx = d.x1 - d.x0;
    const sz = d.z1 - d.z0;
    const denom = rx * sz - rz * sx;
    if (Math.abs(denom) < 1e-6) continue;
    const qpx = d.x0 - x0;
    const qpz = d.z0 - z0;
    const t = (qpx * sz - qpz * sx) / denom;
    const u = (qpx * rz - qpz * rx) / denom;
    if (t >= 0 && t < bestT && u >= -0.05 && u <= 1.05) {
      bestT = Math.max(0, t - pad / segLen);
    }
  }

  return bestT;
}

/**
 * Checks whether a straight line between two world points is unobstructed by walls or doors.
 */
export function hasLineOfSight(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  walls: readonly WallRect[],
  doors: readonly DoorColliderSegment[],
): boolean {
  return raycastWorldSegment(x0, z0, x1, z1, walls, doors, 0.04) >= 0.99;
}
