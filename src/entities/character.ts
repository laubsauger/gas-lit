import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { FluidSolver } from '../sim/fluid-solver';
import type { DoorColliderSegment } from '../level/collision';
import { resolveCircleWorldCollision } from '../level/collision';
import type { WallRect } from '../core/types';
import { FlameEntity, type FlameUpdateResult } from './flame';

export interface CharacterConfig {
  name: string;
  suitColor: number;
  hatColor: number;
  castFlameShadow: boolean;
}

/**
 * Authored stylized cartoon-brutal worker with spring-physics flailing arms,
 * expressive panic eyes, hardhat, squash-and-stretch locomotion, and Soot Ghost mode.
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

  // Spring-physics hand world coordinates (reaches smoothly toward cursor/target)
  handWorldX = 0;
  handWorldZ = 0;
  handVx = 0;
  handVz = 0;

  private readonly bodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly flameArmPivot = new THREE.Group();
  private readonly freeArmPivot = new THREE.Group();
  private readonly leftEyeWhite: THREE.Mesh;
  private readonly rightEyeWhite: THREE.Mesh;
  private readonly suitMat: MeshStandardNodeMaterial;
  private readonly hatMat: MeshStandardNodeMaterial;
  private readonly skinMat: MeshStandardNodeMaterial;

  private walkPhase = 0;
  private slapAnim = 0;
  private panicLevel = 0;
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  readonly radius = 0.46;

  constructor(cfg: CharacterConfig) {
    this.name = cfg.name;

    this.suitMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: cfg.suitColor, roughness: 0.62, metalness: 0.08 }),
    );
    this.hatMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: cfg.hatColor, roughness: 0.28, metalness: 0.18 }),
    );
    this.skinMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf6cba8, roughness: 0.65 }),
    );
    const bootMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x1e1f24, roughness: 0.55 }),
    );
    const gloveMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf2c94c, roughness: 0.55 }),
    );
    const eyeWhiteMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xffffff, emissive: 0x222222, emissiveIntensity: 0.4, roughness: 0.2 }),
    );
    const pupilMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x0b0b0e, roughness: 0.2 }),
    );

    this.group.add(this.bodyPivot);

    // Chunky boots
    const bootGeo = this.trackGeo(new THREE.CapsuleGeometry(0.11, 0.12, 4, 8));
    for (const bx of [-0.15, 0.15]) {
      const boot = new THREE.Mesh(bootGeo, bootMat);
      boot.position.set(bx, 0.12, 0.04);
      boot.castShadow = true;
      this.bodyPivot.add(boot);
    }

    // Torso (chunky OSHA boiler jumpsuit + reflective hi-vis belt)
    const torso = new THREE.Mesh(this.trackGeo(new THREE.CapsuleGeometry(0.28, 0.34, 6, 12)), this.suitMat);
    torso.position.y = 0.54;
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyPivot.add(torso);

    const beltMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xe6f235, emissive: 0x5c660e, emissiveIntensity: 0.5, roughness: 0.35 }),
    );
    const belt = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.295, 0.295, 0.09, 14)), beltMat);
    belt.position.y = 0.48;
    this.bodyPivot.add(belt);

    // Expressive oversized cartoon head + OSHA hardhat
    this.headGroup.position.set(0, 1.02, 0);
    this.bodyPivot.add(this.headGroup);

    const head = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.25, 14, 12)), this.skinMat);
    head.castShadow = true;
    this.headGroup.add(head);

    const hatDome = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.275, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      this.hatMat,
    );
    hatDome.position.y = 0.05;
    hatDome.castShadow = true;
    this.headGroup.add(hatDome);

    const brim = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.32, 0.33, 0.04, 14)), this.hatMat);
    brim.position.set(0, 0.06, 0.05);
    this.headGroup.add(brim);

    // Big expressive eyes (scale up in panic right before detonation!)
    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.068, 10, 8));
    const pupilGeo = this.trackGeo(new THREE.SphereGeometry(0.032, 8, 6));

    this.leftEyeWhite = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    this.leftEyeWhite.position.set(-0.09, 0.0, 0.21);
    const lp = new THREE.Mesh(pupilGeo, pupilMat);
    lp.position.z = 0.055;
    this.leftEyeWhite.add(lp);
    this.headGroup.add(this.leftEyeWhite);

    this.rightEyeWhite = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    this.rightEyeWhite.position.set(0.09, 0.0, 0.21);
    const rp = new THREE.Mesh(pupilGeo, pupilMat);
    rp.position.z = 0.055;
    this.rightEyeWhite.add(rp);
    this.headGroup.add(this.rightEyeWhite);

    // Right arm: spring-mounted Flame Arm!
    this.flameArmPivot.position.set(0.3, 0.72, 0.04);
    this.bodyPivot.add(this.flameArmPivot);

    const armGeo = this.trackGeo(new THREE.CapsuleGeometry(0.075, 0.36, 4, 8));
    const rArm = new THREE.Mesh(armGeo, this.suitMat);
    rArm.rotation.x = Math.PI * 0.5;
    rArm.position.set(0, 0, 0.22);
    rArm.castShadow = true;
    this.flameArmPivot.add(rArm);

    const rGlove = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.095, 10, 8)), gloveMat);
    rGlove.position.set(0, 0, 0.44);
    this.flameArmPivot.add(rGlove);

    this.flame = new FlameEntity(cfg.castFlameShadow);
    this.flame.group.position.set(0, 0, 0.44);
    this.flameArmPivot.add(this.flame.group);

    // Left arm: flailing slap/shove arm!
    this.freeArmPivot.position.set(-0.3, 0.72, 0.04);
    this.bodyPivot.add(this.freeArmPivot);
    const lArm = new THREE.Mesh(armGeo, this.suitMat);
    lArm.rotation.x = Math.PI * 0.5;
    lArm.position.set(0, 0, 0.22);
    lArm.castShadow = true;
    this.freeArmPivot.add(lArm);

    const lGlove = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.095, 10, 8)), gloveMat);
    lGlove.position.set(0, 0, 0.44);
    this.freeArmPivot.add(lGlove);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeo.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMat.push(m);
    return m;
  }

  spawnAt(x: number, z: number, startLit: boolean, burnSec = 18): void {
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

    this.group.visible = true;
    this.bodyPivot.scale.set(1, 1, 1);
    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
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
    this.setGhostVisuals(true);
    this.syncTransform();
  }

  private setGhostVisuals(ghost: boolean): void {
    for (const m of [this.suitMat, this.hatMat, this.skinMat]) {
      m.transparent = ghost;
      m.opacity = ghost ? 0.38 : 1.0;
      m.emissive.setHex(ghost ? 0x35d6c8 : 0x000000);
      m.emissiveIntensity = ghost ? 0.55 : 0;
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
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
    fluid: FluidSolver,
  ): { flameResult: FlameUpdateResult; speed: number; handSpeed: number } {
    const accel = this.ghostMode ? 24 : 34;
    const maxSpeed = this.ghostMode ? 6.8 : 5.4;

    this.vx += moveX * accel * dt;
    this.vz += moveZ * accel * dt;
    const drag = Math.exp(-dt * (this.ghostMode ? 4.5 : 8.2));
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
      // Ghosts still stay inside outer facility bounds
      this.x = THREE.MathUtils.clamp(this.x, -11.2, 11.2);
      this.z = THREE.MathUtils.clamp(this.z, -7.2, 7.2);
    }

    // Face smoothly toward mouse cursor / aim target
    const dx = aimX - this.x;
    const dz = aimZ - this.z;
    const targetYaw = Math.atan2(dx, dz);
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * Math.min(1, dt * 14);

    // Spring-physics hand reaching toward cursor (clamped to realistic arm reach)
    const reachMax = shielding ? 0.52 : 1.18;
    const aimDist = Math.hypot(dx, dz);
    const clampedDist = Math.min(reachMax, aimDist);
    const desiredHandX = this.x + (aimDist > 0.01 ? (dx / aimDist) * clampedDist : Math.sin(this.yaw) * 0.7);
    const desiredHandZ = this.z + (aimDist > 0.01 ? (dz / aimDist) * clampedDist : Math.cos(this.yaw) * 0.7);

    const springK = 140;
    const springDamp = 15;
    this.handVx += ((desiredHandX - this.handWorldX) * springK - this.handVx * springDamp) * dt;
    this.handVz += ((desiredHandZ - this.handWorldZ) * springK - this.handVz * springDamp) * dt;
    this.handWorldX += this.handVx * dt;
    this.handWorldZ += this.handVz * dt;
    const handSpeed = Math.hypot(this.handVx, this.handVz);

    // Fast mouse/arm flailing physically fans the gas in the 2D fluid solver!
    if (handSpeed > 3.2 && (this.alive || this.ghostMode)) {
      const fanMult = this.ghostMode ? 0.25 : 0.42;
      fluid.injectImpulse(
        this.handWorldX,
        this.handWorldZ,
        1.45,
        this.handVx * fanMult * dt * 16,
        this.handVz * fanMult * dt * 16,
      );
    }

    // Body locomotion wobble & comedic flail
    if (spd > 0.3) {
      this.walkPhase += dt * spd * 3.1;
    }
    const bob = this.ghostMode ? 0.38 + Math.sin(elapsed * 4.5) * 0.14 : Math.abs(Math.sin(this.walkPhase)) * 0.09;
    const lean = this.ghostMode ? 0.08 : Math.sin(this.walkPhase) * 0.09 * Math.min(1, spd / 4);
    this.bodyPivot.position.y = bob;
    this.bodyPivot.rotation.z = lean;

    // Position right (flame) arm & left (slap/flail) arm
    this.flame.shielded = shielding;
    const shieldPull = shielding ? -0.32 : 0;
    const flailSwing = THREE.MathUtils.clamp((this.handVx * Math.cos(this.yaw) - this.handVz * Math.sin(this.yaw)) * 0.07, -0.65, 0.65);
    this.flameArmPivot.rotation.set(shielding ? 0.35 : -0.1, flailSwing + shieldPull, 0);

    if (this.slapAnim > 0) {
      this.slapAnim = Math.max(0, this.slapAnim - dt * 5.2);
    }
    const slapRot = Math.sin(this.slapAnim * Math.PI) * 1.15;
    this.freeArmPivot.rotation.set(-0.2 - slapRot * 0.4, -flailSwing * 1.2 + slapRot, -0.25);

    this.syncTransform();
    this.group.updateMatrixWorld(true);

    const flameResult = this.flame.update(dt, elapsed, fluid, handSpeed, this.name);

    // Expressive cartoon panic eyes when LEL gets scary!
    this.panicLevel += (THREE.MathUtils.clamp((flameResult.lelRatio - 0.45) / 0.55, 0, 1) - this.panicLevel) * Math.min(1, dt * 10);
    const eyeScale = 1 + this.panicLevel * 0.65;
    this.leftEyeWhite.scale.setScalar(eyeScale);
    this.rightEyeWhite.scale.setScalar(eyeScale);
    this.headGroup.rotation.z = Math.sin(elapsed * 42) * 0.07 * this.panicLevel;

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
