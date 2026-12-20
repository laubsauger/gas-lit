import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { WallRect } from '../core/types';
import { resolveCircleWorldCollision, type DoorColliderSegment } from '../level/collision';

export type GearItemKind = 'matches' | 'meter' | 'wrench';

export interface DroppedGearItem {
  kind: GearItemKind;
  ownerName: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotY: number;
  active: boolean;
  mesh: THREE.Group;
}

/**
 * Physically skittering 3D dropped gear (Gas Meter, Matchbook, Heavy Wrench) when a crew member
 * blows up in Asymmetric Party mode — survivors scramble through the dark to loot their dead
 * coworker's tools!
 */
export class DroppedGearSystem {
  readonly group = new THREE.Group();
  readonly items: DroppedGearItem[] = [];
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeo.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMat.push(m);
    return m;
  }

  clear(): void {
    for (const item of this.items) {
      this.group.remove(item.mesh);
    }
    this.items.length = 0;
  }

  dropGear(kind: GearItemKind, ownerName: string, x: number, z: number, dirX: number, dirZ: number): void {
    const g = new THREE.Group();

    if (kind === 'meter') {
      const box = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.28, 0.14, 0.34)),
        this.trackMat(new MeshStandardNodeMaterial({ color: 0xf4b91a, emissive: 0x6a4a06, emissiveIntensity: 0.7, roughness: 0.35 })),
      );
      box.castShadow = true;
      g.add(box);
      const dial = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 14)),
        this.trackMat(new MeshStandardNodeMaterial({ color: 0x161c24, emissive: 0x38f28b, emissiveIntensity: 1.4, roughness: 0.2 })),
      );
      dial.position.set(0, 0.08, 0.02);
      g.add(dial);
    } else if (kind === 'matches') {
      const book = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.24, 0.07, 0.3)),
        this.trackMat(new MeshStandardNodeMaterial({ color: 0x8b2323, emissive: 0x5c1808, emissiveIntensity: 0.85, roughness: 0.6 })),
      );
      book.castShadow = true;
      g.add(book);
      const headMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xff3b3b, emissive: 0xff6a00, emissiveIntensity: 1.2 }));
      for (let i = -1; i <= 1; i++) {
        const tip = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.032, 8, 6)), headMat);
        tip.position.set(i * 0.06, 0.05, -0.11);
        g.add(tip);
      }
    } else {
      const wrench = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.1, 0.06, 0.56)),
        this.trackMat(new MeshStandardNodeMaterial({ color: 0x94a3b8, emissive: 0x334155, emissiveIntensity: 0.6, metalness: 0.85, roughness: 0.3 })),
      );
      wrench.castShadow = true;
      g.add(wrench);
    }

    // Subtle tiny diegetic beacon light so dropped gear glints in a pitch-black room!
    const beaconCol = kind === 'meter' ? 0xfacc15 : kind === 'matches' ? 0xff7b24 : 0x94a3b8;
    const beacon = new THREE.PointLight(beaconCol, 1.8, 2.8, 2.0);
    beacon.position.y = 0.25;
    g.add(beacon);

    g.position.set(x, 0.45, z);
    this.group.add(g);

    this.items.push({
      kind,
      ownerName,
      x,
      y: 0.45,
      z,
      vx: dirX * 4.5,
      vy: 3.4,
      vz: dirZ * 4.5,
      rotY: Math.atan2(dirX, dirZ),
      active: true,
      mesh: g,
    });
  }

  update(
    dt: number,
    elapsed: number,
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
  ): void {
    for (const item of this.items) {
      if (!item.active) continue;
      item.vy -= 14.0 * dt;
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      item.z += item.vz * dt;

      const pos = { x: item.x, z: item.z };
      if (resolveCircleWorldCollision(pos, 0.22, walls, doors)) {
        item.x = pos.x;
        item.z = pos.z;
        item.vx *= -0.45;
        item.vz *= -0.45;
      }

      if (item.y <= 0.1) {
        item.y = 0.1;
        item.vy = Math.abs(item.vy) > 0.8 ? Math.abs(item.vy) * 0.36 : 0;
        item.vx *= Math.exp(-dt * 6.5);
        item.vz *= Math.exp(-dt * 6.5);
      } else {
        item.rotY += dt * 7.5;
      }

      const bob = item.vy === 0 ? Math.sin(elapsed * 4.5 + item.x) * 0.04 : 0;
      item.mesh.position.set(item.x, item.y + bob, item.z);
      item.mesh.rotation.y = item.rotY + (item.vy === 0 ? elapsed * 0.9 : 0);
    }
  }

  tryPickup(playerX: number, playerZ: number): DroppedGearItem | null {
    for (const item of this.items) {
      if (!item.active) continue;
      if (Math.hypot(playerX - item.x, playerZ - item.z) < 1.15) {
        item.active = false;
        item.mesh.visible = false;
        return item;
      }
    }
    return null;
  }

  dispose(): void {
    this.clear();
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
