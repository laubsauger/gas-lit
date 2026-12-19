import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import type { SeededRng } from '../core/rng';
import type { MaterialLibrary } from './materials';
import type { FluidSolver } from '../sim/fluid-solver';

interface ParticleChunk {
  active: boolean;
  kind: 'gib' | 'bone' | 'spark' | 'smoke' | 'hat';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  scale: number;
  life: number;
  maxLife: number;
  settled: boolean;
}

export interface SeveredFlamingHand {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  rotY: number;
  spin: number;
  burnLife: number;
  mesh: THREE.Group;
  light: THREE.PointLight;
}

/**
 * High-fidelity comedic gore & persistent crime-scene floor decal system:
 *  - Persistent 1024x680 floor canvas accumulates glossy crimson splatters, ragdoll smears,
 *    scorch craters, and Wile-E-Coyote blast silhouettes across instant retries!
 *  - GPU-instanced physics chunks: glossy gibs, white bones, sparks, smoke puffs, hardhats
 *  - Severed Flaming Hand: pops off on detonation and skids across the floor carrying a live match!
 */
export class GoreVfxSystem {
  readonly group = new THREE.Group();

  private readonly worldWidth: number;
  private readonly worldDepth: number;

  private readonly decalCanvas: HTMLCanvasElement;
  private readonly decalCtx: CanvasRenderingContext2D;
  private readonly decalTexture: THREE.CanvasTexture;
  private readonly decalMesh: THREE.Mesh;
  private readonly decalMat: MeshPhysicalNodeMaterial;
  private decalDirty = false;

  private readonly maxGibs = 80;
  private readonly maxBones = 36;
  private readonly maxSparks = 110;
  private readonly maxSmoke = 64;

  private readonly gibInst: THREE.InstancedMesh;
  private readonly boneInst: THREE.InstancedMesh;
  private readonly sparkInst: THREE.InstancedMesh;
  private readonly smokeInst: THREE.InstancedMesh;

  private readonly chunks: ParticleChunk[] = [];
  private readonly dummy = new THREE.Object3D();

  readonly severedHand: SeveredFlamingHand;
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  activeChunkCount = 0;

  constructor(worldWidth: number, worldDepth: number, mats: MaterialLibrary) {
    this.worldWidth = worldWidth;
    this.worldDepth = worldDepth;

    // 1. Persistent Crime-Scene Decal Overlay (glossy clearcoat so firelight glints off splatter!)
    this.decalCanvas = document.createElement('canvas');
    this.decalCanvas.width = 1024;
    this.decalCanvas.height = 684;
    const ctx = this.decalCanvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D context for crime-scene decal canvas');
    this.decalCtx = ctx;

    this.decalTexture = new THREE.CanvasTexture(this.decalCanvas);
    this.decalTexture.colorSpace = THREE.SRGBColorSpace;
    this.decalTexture.anisotropy = 4;

    this.decalMat = new MeshPhysicalNodeMaterial({
      map: this.decalTexture,
      transparent: true,
      depthWrite: false,
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
    });
    const decalGeo = this.trackGeo(new THREE.PlaneGeometry(worldWidth, worldDepth));
    this.decalMesh = new THREE.Mesh(decalGeo, this.decalMat);
    this.decalMesh.rotation.x = -Math.PI * 0.5;
    this.decalMesh.position.y = 0.018;
    this.decalMesh.renderOrder = 3;
    this.group.add(this.decalMesh);

    // 2. Instanced physics pools
    const gibGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.14, 0));
    this.gibInst = new THREE.InstancedMesh(gibGeo, mats.goreGloss, this.maxGibs);
    this.gibInst.castShadow = true;
    this.gibInst.frustumCulled = false;
    this.group.add(this.gibInst);

    const boneGeo = this.trackGeo(new THREE.CapsuleGeometry(0.05, 0.24, 4, 8));
    this.boneInst = new THREE.InstancedMesh(boneGeo, mats.boneClean, this.maxBones);
    this.boneInst.castShadow = true;
    this.boneInst.frustumCulled = false;
    this.group.add(this.boneInst);

    const sparkMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xffd166,
        emissive: 0xff8c1a,
        emissiveIntensity: 3.4,
        roughness: 0.2,
      }),
    );
    const sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.075, 0));
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkInst.frustumCulled = false;
    this.group.add(this.sparkInst);

    const smokeMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0x262428,
        roughness: 0.95,
        metalness: 0.02,
      }),
    );
    const smokeGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.28, 1));
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, this.maxSmoke);
    this.smokeInst.castShadow = true;
    this.smokeInst.frustumCulled = false;
    this.group.add(this.smokeInst);

    this.hideAllInstances();

    // 3. Severed Flaming Hand comedy prop!
    const handGroup = new THREE.Group();
    const gloveMat = this.trackMat(
      new MeshStandardNodeMaterial({ color: 0xf4c542, roughness: 0.6 }),
    );
    const palm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.18, 0.1, 0.22)), gloveMat);
    handGroup.add(palm);

    const stump = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8)), mats.goreGloss);
    stump.rotation.x = Math.PI * 0.5;
    stump.position.z = -0.14;
    handGroup.add(stump);

    const stick = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.42, 6)), mats.crateWood);
    stick.rotation.x = Math.PI * 0.42;
    stick.position.set(0, 0.08, 0.22);
    handGroup.add(stick);

    const tipMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xfff0a8,
        emissive: 0xff6a00,
        emissiveIntensity: 3.6,
        roughness: 0.2,
      }),
    );
    const tip = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.075, 0.22, 8)), tipMat);
    tip.position.set(0, 0.24, 0.36);
    handGroup.add(tip);

    const handLight = new THREE.PointLight(0xff7722, 0, 5.5, 2.0);
    handLight.position.set(0, 0.4, 0.35);
    handGroup.add(handLight);

    handGroup.visible = false;
    this.group.add(handGroup);

    this.severedHand = {
      active: false,
      x: 0,
      y: 0.12,
      z: 0,
      vx: 0,
      vz: 0,
      rotY: 0,
      spin: 0,
      burnLife: 0,
      mesh: handGroup,
      light: handLight,
    };
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeo.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMat.push(m);
    return m;
  }

  private hideAllInstances(): void {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxGibs; i++) this.gibInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < this.maxBones; i++) this.boneInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < this.maxSparks; i++) this.sparkInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < this.maxSmoke; i++) this.smokeInst.setMatrixAt(i, this.dummy.matrix);
    this.gibInst.instanceMatrix.needsUpdate = true;
    this.boneInst.instanceMatrix.needsUpdate = true;
    this.sparkInst.instanceMatrix.needsUpdate = true;
    this.smokeInst.instanceMatrix.needsUpdate = true;
  }

  clearPersistentCrimeScene(): void {
    this.decalCtx.clearRect(0, 0, this.decalCanvas.width, this.decalCanvas.height);
    this.decalTexture.needsUpdate = true;
    this.decalDirty = false;
  }

  clearTransientParticles(): void {
    this.chunks.length = 0;
    this.severedHand.active = false;
    this.severedHand.mesh.visible = false;
    this.severedHand.light.intensity = 0;
    this.hideAllInstances();
  }

  private worldToCanvas(wx: number, wz: number): { cx: number; cy: number } {
    const u = (wx + this.worldWidth * 0.5) / this.worldWidth;
    const v = (wz + this.worldDepth * 0.5) / this.worldDepth;
    return {
      cx: u * this.decalCanvas.width,
      cy: v * this.decalCanvas.height,
    };
  }

  stampScorchCrater(wx: number, wz: number, radiusWorld: number, rng: SeededRng): void {
    const { cx, cy } = this.worldToCanvas(wx, wz);
    const rPx = (radiusWorld / this.worldWidth) * this.decalCanvas.width;
    const ctx = this.decalCtx;

    const grad = ctx.createRadialGradient(cx, cy, rPx * 0.12, cx, cy, rPx);
    grad.addColorStop(0, 'rgba(10, 9, 12, 0.92)');
    grad.addColorStop(0.55, 'rgba(24, 18, 16, 0.64)');
    grad.addColorStop(1, 'rgba(24, 18, 16, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
    ctx.fill();

    // Jagged cartoon scorch rays
    ctx.strokeStyle = 'rgba(12, 10, 12, 0.72)';
    for (let i = 0; i < 10; i++) {
      const a = rng.range(0, Math.PI * 2);
      const len = rPx * rng.range(0.65, 1.25);
      ctx.lineWidth = rng.range(2, 6);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
    this.decalDirty = true;
  }

  stampBloodSplatter(wx: number, wz: number, radiusWorld: number, rng: SeededRng, streakDirX = 0, streakDirZ = 0): void {
    const { cx, cy } = this.worldToCanvas(wx, wz);
    const rPx = Math.max(8, (radiusWorld / this.worldWidth) * this.decalCanvas.width);
    const ctx = this.decalCtx;

    ctx.fillStyle = 'rgba(148, 10, 20, 0.88)';
    ctx.beginPath();
    ctx.arc(cx, cy, rPx * 0.55, 0, Math.PI * 2);
    ctx.fill();

    // Organic satellite droplets
    for (let i = 0; i < 12; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const dist = rPx * rng.range(0.35, 1.5);
      const bx = cx + Math.cos(ang) * dist + streakDirX * rPx * 0.7;
      const by = cy + Math.sin(ang) * dist + streakDirZ * rPx * 0.7;
      const dr = rPx * rng.range(0.08, 0.28);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(195, 16, 28, 0.85)' : 'rgba(125, 6, 16, 0.92)';
      ctx.beginPath();
      ctx.ellipse(bx, by, dr * 1.4, dr * 0.8, ang, 0, Math.PI * 2);
      ctx.fill();
    }
    this.decalDirty = true;
  }

  stampFlourRing(wx: number, wz: number, radiusWorld: number): void {
    const { cx, cy } = this.worldToCanvas(wx, wz);
    const rPx = (radiusWorld / this.worldWidth) * this.decalCanvas.width;
    const ctx = this.decalCtx;
    const g = ctx.createRadialGradient(cx, cy, rPx * 0.1, cx, cy, rPx);
    g.addColorStop(0, 'rgba(242, 236, 218, 0.65)');
    g.addColorStop(1, 'rgba(242, 236, 218, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
    ctx.fill();
    this.decalDirty = true;
  }

  spawnExplosionVfx(wx: number, wz: number, intensity: number, rng: SeededRng): void {
    this.stampScorchCrater(wx, wz, Math.min(3.4, 1.3 + intensity * 0.12), rng);

    const sparkCount = Math.min(44, Math.floor(18 + intensity * 1.8));
    for (let i = 0; i < sparkCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(4, 16);
      this.pushChunk({
        active: true,
        kind: 'spark',
        x: wx + rng.signed() * 0.3,
        y: rng.range(0.3, 1.1),
        z: wz + rng.signed() * 0.3,
        vx: Math.cos(a) * spd,
        vy: rng.range(3.5, 11.0),
        vz: Math.sin(a) * spd,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: rng.signed() * 14,
        vry: rng.signed() * 14,
        vrz: rng.signed() * 14,
        scale: rng.range(0.65, 1.55),
        life: rng.range(0.45, 1.15),
        maxLife: 1.15,
        settled: false,
      });
    }

    const smokeCount = Math.min(20, Math.floor(8 + intensity * 0.7));
    for (let i = 0; i < smokeCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(1.2, 6.5);
      this.pushChunk({
        active: true,
        kind: 'smoke',
        x: wx + rng.signed() * 0.5,
        y: rng.range(0.4, 1.2),
        z: wz + rng.signed() * 0.5,
        vx: Math.cos(a) * spd,
        vy: rng.range(1.4, 3.8),
        vz: Math.sin(a) * spd,
        rx: rng.range(0, 6),
        ry: rng.range(0, 6),
        rz: 0,
        vrx: rng.signed() * 2,
        vry: rng.signed() * 2,
        vrz: 0,
        scale: rng.range(0.7, 1.8),
        life: rng.range(0.9, 1.8),
        maxLife: 1.8,
        settled: false,
      });
    }
  }

  /**
   * Comedic visceral gib explosion when a character catches a direct blast!
   */
  spawnComedicGibs(
    wx: number,
    wz: number,
    blastDirX: number,
    blastDirZ: number,
    wasHoldingLitMatch: boolean,
    fluid: FluidSolver,
    rng: SeededRng,
  ): void {
    this.stampBloodSplatter(wx, wz, 1.45, rng, blastDirX, blastDirZ);
    fluid.injectCrimsonMist(wx, wz, 2.2, 1.35);

    // Chunky glossy gore gibs
    for (let i = 0; i < 20; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(3.5, 11.5);
      this.pushChunk({
        active: true,
        kind: 'gib',
        x: wx + rng.signed() * 0.25,
        y: rng.range(0.5, 1.3),
        z: wz + rng.signed() * 0.25,
        vx: Math.cos(a) * spd + blastDirX * 5.5,
        vy: rng.range(4.2, 10.5),
        vz: Math.sin(a) * spd + blastDirZ * 5.5,
        rx: rng.range(0, 6),
        ry: rng.range(0, 6),
        rz: rng.range(0, 6),
        vrx: rng.signed() * 14,
        vry: rng.signed() * 14,
        vrz: rng.signed() * 14,
        scale: rng.range(0.65, 1.45),
        life: rng.range(5.5, 9.0),
        maxLife: 9.0,
        settled: false,
      });
    }

    // Cartoon-clean white bones/ribs popping out
    for (let i = 0; i < 8; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(3.0, 9.5);
      this.pushChunk({
        active: true,
        kind: 'bone',
        x: wx,
        y: rng.range(0.6, 1.4),
        z: wz,
        vx: Math.cos(a) * spd + blastDirX * 4.2,
        vy: rng.range(5.5, 11.0),
        vz: Math.sin(a) * spd + blastDirZ * 4.2,
        rx: rng.range(0, 6),
        ry: rng.range(0, 6),
        rz: rng.range(0, 6),
        vrx: rng.signed() * 16,
        vry: rng.signed() * 16,
        vrz: rng.signed() * 16,
        scale: rng.range(0.85, 1.25),
        life: rng.range(6.5, 10.0),
        maxLife: 10.0,
        settled: false,
      });
    }

    // Launch the severed hand STILL clutching the lit match!
    if (wasHoldingLitMatch) {
      const a = Math.atan2(blastDirZ, blastDirX) + rng.signed() * 0.6;
      const spd = rng.range(6.5, 10.5);
      this.severedHand.active = true;
      this.severedHand.x = wx;
      this.severedHand.y = 0.25;
      this.severedHand.z = wz;
      this.severedHand.vx = Math.cos(a) * spd;
      this.severedHand.vz = Math.sin(a) * spd;
      this.severedHand.rotY = a;
      this.severedHand.spin = rng.signed() * 11;
      this.severedHand.burnLife = 3.2;
      this.severedHand.mesh.visible = true;
      this.severedHand.light.intensity = 6.5;
    }
  }

  private pushChunk(chunk: ParticleChunk): void {
    if (this.chunks.length > 260) {
      this.chunks.shift();
    }
    this.chunks.push(chunk);
  }

  update(dt: number, fluid: FluidSolver, rng: SeededRng): void {
    let gibIdx = 0;
    let boneIdx = 0;
    let sparkIdx = 0;
    let smokeIdx = 0;

    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.chunks.splice(i, 1);
        continue;
      }

      if (c.kind === 'smoke') {
        const probe = fluid.probe(c.x, c.z);
        c.vx += (probe.vx * 0.8 - c.vx) * Math.min(1, dt * 3);
        c.vz += (probe.vz * 0.8 - c.vz) * Math.min(1, dt * 3);
        c.x += c.vx * dt;
        c.y += c.vy * dt * 0.5;
        c.z += c.vz * dt;
        c.scale += dt * 0.85;
      } else if (!c.settled) {
        c.vy -= 21 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rx += c.vrx * dt;
        c.ry += c.vry * dt;
        c.rz += c.vrz * dt;

        // Bounce off floor and paint blood smears on gib landing!
        if (c.y < 0.1) {
          c.y = 0.1;
          if (Math.abs(c.vy) > 2.2) {
            c.vy = Math.abs(c.vy) * 0.36;
            c.vx *= 0.62;
            c.vz *= 0.62;
            c.vrx *= 0.6;
            c.vry *= 0.6;
            if (c.kind === 'gib') {
              this.stampBloodSplatter(c.x, c.z, 0.38, rng, c.vx * 0.08, c.vz * 0.08);
            }
          } else {
            c.settled = true;
            c.vy = 0;
            c.vx = 0;
            c.vz = 0;
          }
        }

        // Clamp within room bounds
        const maxX = this.worldWidth * 0.5 - 0.5;
        const maxZ = this.worldDepth * 0.5 - 0.5;
        if (Math.abs(c.x) > maxX) {
          c.x = Math.sign(c.x) * maxX;
          c.vx *= -0.5;
        }
        if (Math.abs(c.z) > maxZ) {
          c.z = Math.sign(c.z) * maxZ;
          c.vz *= -0.5;
        }
      }

      const fade = c.kind === 'smoke' || c.kind === 'spark' ? Math.min(1, c.life / (c.maxLife * 0.45)) : Math.min(1, c.life);
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(c.rx, c.ry, c.rz);
      this.dummy.scale.setScalar(Math.max(0.001, c.scale * fade));
      this.dummy.updateMatrix();

      if (c.kind === 'gib' && gibIdx < this.maxGibs) {
        this.gibInst.setMatrixAt(gibIdx++, this.dummy.matrix);
      } else if (c.kind === 'bone' && boneIdx < this.maxBones) {
        this.boneInst.setMatrixAt(boneIdx++, this.dummy.matrix);
      } else if (c.kind === 'spark' && sparkIdx < this.maxSparks) {
        this.sparkInst.setMatrixAt(sparkIdx++, this.dummy.matrix);
      } else if (c.kind === 'smoke' && smokeIdx < this.maxSmoke) {
        this.smokeInst.setMatrixAt(smokeIdx++, this.dummy.matrix);
      }
    }

    // Zero out unused instance slots
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = gibIdx; i < this.maxGibs; i++) this.gibInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = boneIdx; i < this.maxBones; i++) this.boneInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = sparkIdx; i < this.maxSparks; i++) this.sparkInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = smokeIdx; i < this.maxSmoke; i++) this.smokeInst.setMatrixAt(i, this.dummy.matrix);

    this.gibInst.instanceMatrix.needsUpdate = true;
    this.boneInst.instanceMatrix.needsUpdate = true;
    this.sparkInst.instanceMatrix.needsUpdate = true;
    this.smokeInst.instanceMatrix.needsUpdate = true;
    this.activeChunkCount = gibIdx + boneIdx + sparkIdx + smokeIdx;

    // Update Severed Flaming Hand skidding across floor & potentially igniting another puddle!
    if (this.severedHand.active) {
      const h = this.severedHand;
      h.burnLife -= dt;
      h.vx *= Math.exp(-dt * 2.1);
      h.vz *= Math.exp(-dt * 2.1);
      h.x = THREE.MathUtils.clamp(h.x + h.vx * dt, -this.worldWidth * 0.46, this.worldWidth * 0.46);
      h.z = THREE.MathUtils.clamp(h.z + h.vz * dt, -this.worldDepth * 0.46, this.worldDepth * 0.46);
      h.rotY += h.spin * dt;
      h.spin *= Math.exp(-dt * 2.4);

      if (Math.hypot(h.vx, h.vz) > 1.2 && rng.next() < 0.35) {
        this.stampBloodSplatter(h.x, h.z, 0.25, rng);
      }

      h.mesh.position.set(h.x, h.y, h.z);
      h.mesh.rotation.y = h.rotY;

      if (h.burnLife > 0) {
        h.light.intensity = 5.0 + Math.sin(h.burnLife * 32) * 1.4;
        fluid.injectHeat(
          h.x,
          h.z,
          0.65,
          1.35,
          'Your Own Severed Hand',
          'A detached flaming hand skidded directly into another gasoline puddle',
        );
      } else {
        h.light.intensity = 0;
        if (h.burnLife < -4) {
          h.active = false;
          h.mesh.visible = false;
        }
      }
    }

    if (this.decalDirty) {
      this.decalTexture.needsUpdate = true;
      this.decalDirty = false;
    }
  }

  dispose(): void {
    this.decalTexture.dispose();
    this.decalMat.dispose();
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
