import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { ModelLibrary } from '../assets/model-library';
import type { FluidSolver } from '../sim/fluid-solver';
import { raycastWorldSegment, resolveCircleWorldCollision, type DoorColliderSegment } from '../level/collision';
import type { WallRect } from '../core/types';
import { FlameEntity, type FlameUpdateResult } from './flame';

export interface CharacterConfig {
  name: string;
  suitColor: number;
  hatColor: number;
  castFlameShadow: boolean;
}

/**
 * Authored stylized cartoon-brutal OSHA worker with cleaner sturdy proportions,
 * animated striding boots, spring-physics flailing arms (that actually fan real air!),
 * wall-retracting match arm, and panic/telegraph visuals.
 */
export class WorkerCharacter {
  readonly name: string;
  readonly group = new THREE.Group();
  readonly flame: FlameEntity;

  x = 0;
  z = 0;
  vx = 0;
  vz = 0;
  yaw = 0;
  alive = true;
  escaped = false;
  ghostMode = false;

  handWorldX = 0;
  handWorldZ = 0;
  handVx = 0;
  handVz = 0;
  probeWorldX = 0;
  probeWorldZ = 0;
  probing = false;

  private readonly bodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly flameArmPivot = new THREE.Group();
  private readonly freeArmPivot = new THREE.Group();
  private readonly probeGroup = new THREE.Group();
  private readonly probeLedMat: MeshStandardNodeMaterial;
  private readonly probeRing: THREE.Mesh;
  private readonly panicBadge: THREE.Mesh;
  private readonly suitMat: MeshStandardNodeMaterial;
  private readonly ghostableMats: THREE.MeshStandardMaterial[] = [];
  private workerMesh: THREE.Group | null = null;
  private readonly cfg: CharacterConfig;

  private walkPhase = 0;
  private slapAnim = 0;
  private panicLevel = 0;
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  readonly radius = 0.44;

  constructor(cfg: CharacterConfig) {
    this.name = cfg.name;
    this.cfg = cfg;

    this.suitMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: cfg.suitColor, roughness: 0.56, metalness: 0.1 }),
    );
    const gloveMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf4c542, roughness: 0.48 }),
    );

    this.group.add(this.bodyPivot);

    // Soft grounded foot contact shadow
    const shadowMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.65,
        roughness: 1.0,
        depthWrite: false,
      }),
    );
    const footShadow = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(0.46, 16)), shadowMat);
    footShadow.rotation.x = -Math.PI * 0.5;
    footShadow.position.y = 0.017;
    this.group.add(footShadow);

    this.headGroup.position.set(0, 1.08, 0);
    this.bodyPivot.add(this.headGroup);

    // Floating panic "!" diamond above head when clutch ignition fuse is burning!
    const panicMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x38d9ff, emissive: 0x0ea5e9, emissiveIntensity: 3.5, roughness: 0.2 }),
    );
    this.panicBadge = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.11, 0)), panicMat);
    this.panicBadge.position.set(0, 0.56, 0);
    this.panicBadge.visible = false;
    this.headGroup.add(this.panicBadge);

    // Right arm: spring-mounted Flame Arm
    this.flameArmPivot.position.set(0.32, 0.74, 0.04);
    this.bodyPivot.add(this.flameArmPivot);

    const armGeo = this.trackGeo(new THREE.CapsuleGeometry(0.072, 0.3, 4, 8));
    const rArm = new THREE.Mesh(armGeo, this.suitMat);
    rArm.rotation.x = Math.PI * 0.5;
    rArm.position.set(0, 0, 0.19);
    rArm.castShadow = true;
    this.flameArmPivot.add(rArm);

    const rGlove = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.088, 10, 8)), gloveMat);
    rGlove.position.set(0, 0, 0.37);
    this.flameArmPivot.add(rGlove);

    this.flame = new FlameEntity(cfg.castFlameShadow);
    this.flame.group.position.set(0, 0, 0.38);
    this.flameArmPivot.add(this.flame.group);

    // Left arm: flailing slap/fan/shove arm
    this.freeArmPivot.position.set(-0.32, 0.74, 0.04);
    this.bodyPivot.add(this.freeArmPivot);
    const lArm = new THREE.Mesh(armGeo, this.suitMat);
    lArm.rotation.x = Math.PI * 0.5;
    lArm.position.set(0, 0, 0.19);
    lArm.castShadow = true;
    this.freeArmPivot.add(lArm);

    const lGlove = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.088, 10, 8)), gloveMat);
    lGlove.position.set(0, 0, 0.37);
    this.freeArmPivot.add(lGlove);

    // Handheld Industrial LEL Gas Probe Wand (extends forward when holding Space!)
    const handleMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xf4b91a, roughness: 0.42, metalness: 0.15 }));
    const rodMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0x3b4252, roughness: 0.38, metalness: 0.78 }));
    this.probeLedMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      }),
    );

    const probeBody = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 0.08, 0.22)), handleMat);
    probeBody.position.set(0, 0.02, 0.1);
    this.probeGroup.add(probeBody);

    const probeRod = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.016, 0.02, 0.78, 8)), rodMat);
    probeRod.rotation.x = Math.PI * 0.5;
    probeRod.position.set(0, 0.02, 0.56);
    this.probeGroup.add(probeRod);

    const probeTip = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.048, 10, 8)), this.probeLedMat);
    probeTip.position.set(0, 0.02, 0.96);
    this.probeGroup.add(probeTip);

    // Subtle tiny diegetic intake halo right around the probe tip while actively sampling
    const ringMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xffe4a0,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.8,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
    );
    this.probeRing = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.11, 0.012, 8, 20)), ringMat);
    this.probeRing.rotation.x = Math.PI * 0.5;
    this.probeRing.position.set(0, 0.02, 0.96);
    this.probeRing.visible = false;
    this.probeGroup.add(this.probeRing);

    this.probeGroup.position.set(0, 0, 0.37);
    this.probeGroup.visible = false;
    this.freeArmPivot.add(this.probeGroup);
  }

  /** Attaches the sculpted beveled Blender 5.1.2 worker.glb body & head mesh! */
  attachBlenderModel(models: ModelLibrary): void {
    if (this.workerMesh) {
      this.bodyPivot.remove(this.workerMesh);
    }
    const { root, tintableMaterials } = models.cloneWorker(this.cfg.suitColor, this.cfg.hatColor);
    // Blender +Y forward maps to -Z in glTF Y-up export, so rotate Y by PI to face +Z!
    root.rotation.y = Math.PI;
    this.workerMesh = root;
    this.ghostableMats.length = 0;
    this.ghostableMats.push(...tintableMaterials);
    this.bodyPivot.add(root);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeo.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMat.push(m);
    return m;
  }

  spawnAt(x: number, z: number, startLit: boolean, burnSec = 22): void {
    this.x = x;
    this.z = z;
    this.vx = 0;
    this.vz = 0;
    this.yaw = 0;
    this.alive = true;
    this.escaped = false;
    this.ghostMode = false;
    this.panicLevel = 0;
    this.handWorldX = x + 0.8;
    this.handWorldZ = z;
    this.handVx = 0;
    this.handVz = 0;
    this.probeWorldX = x;
    this.probeWorldZ = z;
    this.probing = false;
    this.probeGroup.visible = false;

    this.group.visible = true;
    this.bodyPivot.scale.set(1, 1, 1);
    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.panicBadge.visible = false;
    this.setGhostVisuals(false);

    if (startLit) {
      this.flame.strike(burnSec);
    } else {
      this.flame.extinguish();
    }
    this.syncTransform();
  }

  enterGhostMode(x: number, z: number): void {
    this.x = x;
    this.z = z;
    this.alive = false;
    this.ghostMode = true;
    this.group.visible = true;
    this.flame.extinguish();
    this.panicBadge.visible = false;
    this.setGhostVisuals(true);
    this.syncTransform();
  }

  private setGhostVisuals(ghost: boolean): void {
    this.suitMat.transparent = ghost;
    this.suitMat.opacity = ghost ? 0.36 : 1.0;
    this.suitMat.emissive.setHex(ghost ? 0x35d6c8 : 0x000000);
    this.suitMat.emissiveIntensity = ghost ? 0.6 : 0;
    for (const m of this.ghostableMats) {
      m.transparent = ghost;
      m.opacity = ghost ? 0.36 : 1.0;
      m.emissive.setHex(ghost ? 0x35d6c8 : 0x000000);
      m.emissiveIntensity = ghost ? 0.5 : 0;
    }
  }

  killHide(): void {
    this.alive = false;
    this.flame.extinguish();
    this.group.visible = false;
  }

  triggerSlap(): void {
    this.slapAnim = 1.0;
  }

  applyKnockback(kx: number, kz: number): void {
    this.vx += kx;
    this.vz += kz;
  }

  update(
    dt: number,
    elapsed: number,
    moveX: number,
    moveZ: number,
    aimX: number,
    aimZ: number,
    shielding: boolean,
    creeping: boolean,
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
    fluid: FluidSolver,
    probing = false,
  ): { flameResult: FlameUpdateResult; speed: number; handSpeed: number } {
    const accel = this.ghostMode ? 24 : 34;
    const maxSpeed = this.ghostMode ? 6.8 : creeping ? 2.1 : 5.2;

    this.vx += moveX * accel * dt;
    this.vz += moveZ * accel * dt;
    const drag = Math.exp(-dt * (this.ghostMode ? 4.5 : 8.5));
    this.vx *= drag;
    this.vz *= drag;

    const spd = Math.hypot(this.vx, this.vz);
    if (spd > maxSpeed) {
      this.vx = (this.vx / spd) * maxSpeed;
      this.vz = (this.vz / spd) * maxSpeed;
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    if (!this.ghostMode) {
      const pos = { x: this.x, z: this.z };
      resolveCircleWorldCollision(pos, this.radius, walls, doors);
      this.x = pos.x;
      this.z = pos.z;
    } else {
      this.x = THREE.MathUtils.clamp(this.x, -11.2, 11.2);
      this.z = THREE.MathUtils.clamp(this.z, -7.2, 7.2);
    }

    const dx = aimX - this.x;
    const dz = aimZ - this.z;
    const targetYaw = Math.atan2(dx, dz);
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * Math.min(1, dt * 15);

    // Spring-physics hand reaching toward cursor
    const reachMax = shielding ? 0.5 : 1.15;
    const aimDist = Math.hypot(dx, dz);
    const clampedDist = Math.min(reachMax, aimDist);
    const desiredHandX = this.x + (aimDist > 0.01 ? (dx / aimDist) * clampedDist : Math.sin(this.yaw) * 0.7);
    const desiredHandZ = this.z + (aimDist > 0.01 ? (dz / aimDist) * clampedDist : Math.cos(this.yaw) * 0.7);

    const springK = 150;
    const springDamp = 14;
    this.handVx += ((desiredHandX - this.handWorldX) * springK - this.handVx * springDamp) * dt;
    this.handVz += ((desiredHandZ - this.handWorldZ) * springK - this.handVz * springDamp) * dt;
    this.handWorldX += this.handVx * dt;
    this.handWorldZ += this.handVz * dt;
    const handSpeed = Math.hypot(this.handVx, this.handVz);

    // Gentle natural mouse-arm air wake only on deliberate fast sweeps (no erratic twitchy blasts!)
    if (handSpeed > 4.5 && (this.alive || this.ghostMode)) {
      const fanMult = this.ghostMode ? 0.65 : 0.72;
      fluid.injectImpulse(
        this.handWorldX,
        this.handWorldZ,
        1.55,
        this.handVx * fanMult * dt * 10,
        this.handVz * fanMult * dt * 10,
      );
    }

    // Grounded waddle bob & tilt
    if (spd > 0.25) {
      this.walkPhase += dt * spd * 3.4;
    }
    const stride = Math.sin(this.walkPhase) * Math.min(1, spd / 3.5);
    const bob = this.ghostMode ? 0.38 + Math.sin(elapsed * 4.5) * 0.14 : Math.abs(stride) * 0.08;
    this.bodyPivot.position.y = bob;
    this.bodyPivot.rotation.z = this.ghostMode ? 0.06 : stride * 0.085;

    // Wall-retracted flame arm (translates shoulder/elbow cleanly instead of squashing geometry!)
    this.flame.shielded = shielding;
    const shieldPull = shielding ? -0.28 : 0;
    const flailSwing = THREE.MathUtils.clamp((this.handVx * Math.cos(this.yaw) - this.handVz * Math.sin(this.yaw)) * 0.07, -0.55, 0.55);

    const maxArmReach = 0.9;
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const wallFrac = this.ghostMode
      ? 1.0
      : raycastWorldSegment(
          this.x,
          this.z,
          this.x + fwdX * maxArmReach,
          this.z + fwdZ * maxArmReach,
          walls,
          doors,
          0.22,
        );
    const retractZ = (1 - Math.max(0.2, wallFrac)) * -0.42;
    this.flameArmPivot.position.set(0.28, 0.74, 0.04 + retractZ);
    this.flameArmPivot.rotation.set(shielding ? 0.32 : -0.05, flailSwing + shieldPull, 0);

    if (this.slapAnim > 0) {
      this.slapAnim = Math.max(0, this.slapAnim - dt * 5.2);
    }
    const slapRot = Math.sin(this.slapAnim * Math.PI) * 1.15;

    // Physical Handheld Gas Probe Wand (hold Space to extend up to 1.85m forward, wall-clamped!)
    this.probing = probing && this.alive && !this.ghostMode;
    const maxProbeReach = 1.85;
    const probeFrac = this.probing
      ? raycastWorldSegment(
          this.x,
          this.z,
          this.x + fwdX * maxProbeReach,
          this.z + fwdZ * maxProbeReach,
          walls,
          doors,
          0.14,
        )
      : 0;
    const clampedProbeDist = this.probing ? Math.max(0.42, maxProbeReach * probeFrac) : 0.45;
    this.probeWorldX = this.x + fwdX * clampedProbeDist;
    this.probeWorldZ = this.z + fwdZ * clampedProbeDist;

    this.probeGroup.visible = this.probing;
    this.probeRing.visible = this.probing;
    if (this.probing) {
      const probeStretch = THREE.MathUtils.clamp((clampedProbeDist - 0.35) / 1.35, 0.35, 1.2);
      this.freeArmPivot.position.set(-0.26, 0.74, 0.18);
      this.freeArmPivot.rotation.set(-0.04, 0.14, 0);
      this.probeGroup.scale.set(1, 1, probeStretch);
      const sampled = fluid.probe(this.probeWorldX, this.probeWorldZ);
      const pulse = 0.65 + Math.sin(elapsed * (sampled.lelRatio > 0.5 ? 28 : 10)) * 0.35;
      if (sampled.lelRatio >= 0.65) {
        this.probeLedMat.color.setHex(0xff2233);
        this.probeLedMat.emissive.setHex(0xff1122);
        this.probeLedMat.emissiveIntensity = 4.2 * pulse;
      } else if (sampled.lelRatio >= 0.16) {
        this.probeLedMat.color.setHex(0xf59e0b);
        this.probeLedMat.emissive.setHex(0xf59e0b);
        this.probeLedMat.emissiveIntensity = 3.0 * pulse;
      } else {
        this.probeLedMat.color.setHex(0x22c55e);
        this.probeLedMat.emissive.setHex(0x22c55e);
        this.probeLedMat.emissiveIntensity = 2.1;
      }
      this.probeRing.scale.setScalar(0.85 + Math.sin(elapsed * 12) * 0.2);
    } else {
      this.freeArmPivot.position.set(-0.32, 0.74, 0.04);
      this.freeArmPivot.rotation.set(-0.18 - slapRot * 0.35, -flailSwing * 1.3 + slapRot, -0.2);
    }

    this.syncTransform();
    this.group.updateMatrixWorld(true);

    const flameResult = this.flame.update(dt, elapsed, fluid, handSpeed, this.name);

    const targetPanic = Math.max(
      THREE.MathUtils.clamp((flameResult.lelRatio - 0.4) / 0.6, 0, 1),
      flameResult.ignitionCharge,
    );
    this.panicLevel += (targetPanic - this.panicLevel) * Math.min(1, dt * 14);
    this.bodyPivot.rotation.x = Math.sin(elapsed * 42) * 0.04 * this.panicLevel;

    this.panicBadge.visible = flameResult.ignitionCharge > 0.05;
    if (this.panicBadge.visible) {
      this.panicBadge.rotation.y = elapsed * 14;
      this.panicBadge.scale.setScalar(0.85 + flameResult.ignitionCharge * 0.9);
    }

    return { flameResult, speed: spd, handSpeed };
  }

  private syncTransform(): void {
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.yaw;
  }

  dispose(): void {
    this.flame.dispose();
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
