import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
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

  private readonly bodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly flameArmPivot = new THREE.Group();
  private readonly freeArmPivot = new THREE.Group();
  private readonly leftBoot: THREE.Mesh;
  private readonly rightBoot: THREE.Mesh;
  private readonly leftEyeWhite: THREE.Mesh;
  private readonly rightEyeWhite: THREE.Mesh;
  private readonly panicBadge: THREE.Mesh;
  private readonly suitMat: MeshStandardNodeMaterial;
  private readonly hatMat: MeshStandardNodeMaterial;
  private readonly skinMat: MeshStandardNodeMaterial;

  private walkPhase = 0;
  private slapAnim = 0;
  private panicLevel = 0;
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  readonly radius = 0.44;

  constructor(cfg: CharacterConfig) {
    this.name = cfg.name;

    this.suitMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: cfg.suitColor, roughness: 0.56, metalness: 0.1 }),
    );
    this.hatMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: cfg.hatColor, roughness: 0.24, metalness: 0.2 }),
    );
    this.skinMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf4c49c, roughness: 0.62 }),
    );
    const bootMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x1a1c22, roughness: 0.45, metalness: 0.15 }),
    );
    const gloveMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf4c542, roughness: 0.48 }),
    );
    const eyeWhiteMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xffffff, emissive: 0x2a2a2e, emissiveIntensity: 0.4, roughness: 0.18 }),
    );
    const pupilMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x0b0b0e, roughness: 0.2 }),
    );

    this.group.add(this.bodyPivot);

    // Soft grounded foot contact shadow so character sits firmly on the concrete tiles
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

    // Animated striding boots
    const bootGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.16, 0.28));
    this.leftBoot = new THREE.Mesh(bootGeo, bootMat);
    this.leftBoot.position.set(-0.15, 0.09, 0.04);
    this.leftBoot.castShadow = true;
    this.bodyPivot.add(this.leftBoot);

    this.rightBoot = new THREE.Mesh(bootGeo, bootMat);
    this.rightBoot.position.set(0.15, 0.09, 0.04);
    this.rightBoot.castShadow = true;
    this.bodyPivot.add(this.rightBoot);

    // Sturdy tapered jumpsuit torso + collar + hi-vis vest stripes
    const torso = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 0.62, 14)), this.suitMat);
    torso.position.y = 0.52;
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyPivot.add(torso);

    const shoulders = new THREE.Mesh(this.trackGeo(new THREE.CapsuleGeometry(0.13, 0.36, 4, 10)), this.suitMat);
    shoulders.rotation.z = Math.PI * 0.5;
    shoulders.position.y = 0.78;
    shoulders.castShadow = true;
    this.bodyPivot.add(shoulders);

    const hiVisMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xd9f932, emissive: 0x5c6d0a, emissiveIntensity: 0.55, roughness: 0.35 }),
    );
    const belt = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.285, 0.295, 0.08, 14)), hiVisMat);
    belt.position.y = 0.44;
    this.bodyPivot.add(belt);

    // Expressive cartoon head + sculpted OSHA hard hat with brim & top ridge
    this.headGroup.position.set(0, 1.08, 0);
    this.bodyPivot.add(this.headGroup);

    const head = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.24, 16, 14)), this.skinMat);
    head.scale.set(1.0, 1.06, 0.96);
    head.castShadow = true;
    this.headGroup.add(head);

    const hatDome = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.265, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54)),
      this.hatMat,
    );
    hatDome.position.y = 0.06;
    hatDome.castShadow = true;
    this.headGroup.add(hatDome);

    const hatRidge = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 0.07, 0.38)), this.hatMat);
    hatRidge.position.set(0, 0.31, 0);
    this.headGroup.add(hatRidge);

    const brim = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.29, 0.3, 0.035, 16)), this.hatMat);
    brim.position.set(0, 0.07, 0.06);
    this.headGroup.add(brim);

    // Big expressive eyes
    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.064, 10, 8));
    const pupilGeo = this.trackGeo(new THREE.SphereGeometry(0.03, 8, 6));

    this.leftEyeWhite = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    this.leftEyeWhite.position.set(-0.088, 0.0, 0.205);
    const lp = new THREE.Mesh(pupilGeo, pupilMat);
    lp.position.z = 0.052;
    this.leftEyeWhite.add(lp);
    this.headGroup.add(this.leftEyeWhite);

    this.rightEyeWhite = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    this.rightEyeWhite.position.set(0.088, 0.0, 0.205);
    const rp = new THREE.Mesh(pupilGeo, pupilMat);
    rp.position.z = 0.052;
    this.rightEyeWhite.add(rp);
    this.headGroup.add(this.rightEyeWhite);

    // Floating panic "!" diamond above head when clutch ignition fuse is burning!
    const panicMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0x38d9ff, emissive: 0x0ea5e9, emissiveIntensity: 3.5, roughness: 0.2 }),
    );
    this.panicBadge = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.11, 0)), panicMat);
    this.panicBadge.position.set(0, 0.62, 0);
    this.panicBadge.visible = false;
    this.headGroup.add(this.panicBadge);

    // Right arm: spring-mounted Flame Arm
    this.flameArmPivot.position.set(0.3, 0.74, 0.04);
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
    this.freeArmPivot.position.set(-0.3, 0.74, 0.04);
    this.bodyPivot.add(this.freeArmPivot);
    const lArm = new THREE.Mesh(armGeo, this.suitMat);
    lArm.rotation.x = Math.PI * 0.5;
    lArm.position.set(0, 0, 0.19);
    lArm.castShadow = true;
    this.freeArmPivot.add(lArm);

    const lGlove = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.088, 10, 8)), gloveMat);
    lGlove.position.set(0, 0, 0.37);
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
    for (const m of [this.suitMat, this.hatMat, this.skinMat]) {
      m.transparent = ghost;
      m.opacity = ghost ? 0.36 : 1.0;
      m.emissive.setHex(ghost ? 0x35d6c8 : 0x000000);
      m.emissiveIntensity = ghost ? 0.6 : 0;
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

    // 5x stronger mouse-fanning impulse so whipping the cursor visibly curls airflow lines!
    if (handSpeed > 2.8 && (this.alive || this.ghostMode)) {
      const fanMult = this.ghostMode ? 1.4 : 2.1;
      fluid.injectImpulse(
        this.handWorldX,
        this.handWorldZ,
        1.7,
        this.handVx * fanMult * dt * 16,
        this.handVz * fanMult * dt * 16,
      );
    }

    // Grounded walk stride + bouncy bob
    if (spd > 0.25) {
      this.walkPhase += dt * spd * 3.4;
    }
    const stride = Math.sin(this.walkPhase) * Math.min(1, spd / 3.5);
    this.leftBoot.position.z = 0.04 + stride * 0.14;
    this.rightBoot.position.z = 0.04 - stride * 0.14;
    this.leftBoot.position.y = 0.09 + Math.max(0, stride) * 0.06;
    this.rightBoot.position.y = 0.09 + Math.max(0, -stride) * 0.06;

    const bob = this.ghostMode ? 0.38 + Math.sin(elapsed * 4.5) * 0.14 : Math.abs(stride) * 0.06;
    this.bodyPivot.position.y = bob;
    this.bodyPivot.rotation.z = this.ghostMode ? 0.06 : stride * 0.06;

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
    this.freeArmPivot.rotation.set(-0.18 - slapRot * 0.35, -flailSwing * 1.3 + slapRot, -0.2);

    this.syncTransform();
    this.group.updateMatrixWorld(true);

    const flameResult = this.flame.update(dt, elapsed, fluid, handSpeed, this.name);

    // Expressive cartoon panic eyes + floating "!" clutch warning during 0.32s ignition fuse!
    const targetPanic = Math.max(
      THREE.MathUtils.clamp((flameResult.lelRatio - 0.4) / 0.6, 0, 1),
      flameResult.ignitionCharge,
    );
    this.panicLevel += (targetPanic - this.panicLevel) * Math.min(1, dt * 14);
    const eyeScale = 1 + this.panicLevel * 0.72;
    this.leftEyeWhite.scale.setScalar(eyeScale);
    this.rightEyeWhite.scale.setScalar(eyeScale);
    this.headGroup.rotation.z = Math.sin(elapsed * 48) * 0.08 * this.panicLevel;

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
