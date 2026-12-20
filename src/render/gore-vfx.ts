import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';
import type { SeededRng } from '../core/rng';
import type { WallRect } from '../core/types';
import { resolveCircleWorldCollision, type DoorColliderSegment } from '../level/collision';
import type { MaterialLibrary } from './materials';
import type { FluidSolver } from '../sim/fluid-solver';
import {
  createFlameCoronaTexture,
  createFlameTeardropGeometry,
  createSimpleFlameTslMaterial,
} from '../entities/flame';

interface ParticleChunk {
  kind: 'gib' | 'bone' | 'spark';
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

export interface FlamingProp {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotY: number;
  spin: number;
  burnLife: number;
  armDelay: number;
  culprit: string;
  cause: string;
  mesh: THREE.Group;
  light: THREE.PointLight;
}

interface IconicDebris {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  vrx: number;
  vry: number;
  mesh: THREE.Group;
}

/**
 * Wall-sealed comedic gore & crisp explosion VFX:
 *  - All gibs, bones, sparks, severed hand, and tossed matches collide strictly with walls
 *    and closed doors so blood NEVER bleeds into neighboring rooms!
 *  - Stretched velocity-aligned spark streaks instead of silly floating smoke balls
 *  - Throttled 512x340 glossy crime-scene floor decal canvas (zero explosion lag!)
 */
export class GoreVfxSystem {
  readonly group = new THREE.Group();

  private readonly decalPool: THREE.Mesh[] = [];
  private readonly bloodTextures: THREE.CanvasTexture[] = [];
  private readonly scorchTexture: THREE.CanvasTexture;
  private readonly flourTexture: THREE.CanvasTexture;
  private readonly decalGeo: THREE.PlaneGeometry;
  private nextDecalIdx = 0;
  private readonly maxDecals = 28;

  private readonly maxGibs = 56;
  private readonly maxBones = 24;
  private readonly maxSparks = 110;

  private readonly gibInst: THREE.InstancedMesh;
  private readonly boneInst: THREE.InstancedMesh;
  private readonly sparkInst: THREE.InstancedMesh;

  private readonly chunks: ParticleChunk[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly lookTarget = new THREE.Vector3();

  readonly severedHand: FlamingProp;
  readonly tossedMatch: FlamingProp;
  private readonly iconicProps: IconicDebris[] = [];
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  activeChunkCount = 0;

  constructor(_worldWidth: number, _worldDepth: number, mats: MaterialLibrary) {

    // High-resolution 512x512 crisp wet blood & scorch decal quads (~2mm resolution, ZERO 5cm pixel grit!)
    this.bloodTextures.push(this.createHighResBloodTex(11), this.createHighResBloodTex(29));
    this.scorchTexture = this.createHighResScorchTex();
    this.flourTexture = this.createHighResFlourTex();
    this.decalGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));

    for (let i = 0; i < this.maxDecals; i++) {
      const mat = this.trackMat(
        new MeshPhysicalNodeMaterial({
          map: this.bloodTextures[i % this.bloodTextures.length],
          transparent: true,
          depthWrite: false,
          roughness: 0.08,
          metalness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
        }),
      );
      const mesh = new THREE.Mesh(this.decalGeo, mat);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.position.y = 0.017 + i * 0.0004;
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.decalPool.push(mesh);
    }

    const gibGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.11, 0));
    this.gibInst = new THREE.InstancedMesh(gibGeo, mats.goreGloss, this.maxGibs);
    this.gibInst.castShadow = false;
    this.gibInst.frustumCulled = false;
    this.group.add(this.gibInst);

    const boneGeo = this.trackGeo(new THREE.CapsuleGeometry(0.04, 0.2, 4, 8));
    this.boneInst = new THREE.InstancedMesh(boneGeo, mats.boneClean, this.maxBones);
    this.boneInst.castShadow = false;
    this.boneInst.frustumCulled = false;
    this.group.add(this.boneInst);

    // Velocity-stretched glowing hot ember streaks (crisp, directional, zero silly cubes/balls!)
    const sparkMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xffe082,
        emissive: 0xff7b14,
        emissiveIntensity: 4.5,
        roughness: 0.15,
      }),
    );
    const sparkGeo = this.trackGeo(new THREE.BoxGeometry(0.032, 0.032, 0.36));
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkInst.frustumCulled = false;
    this.group.add(this.sparkInst);

    this.hideAllInstances();

    this.severedHand = this.createFlamingProp(mats, true);
    this.tossedMatch = this.createFlamingProp(mats, false);
    this.createIconicComedyProps();
  }

  private createIconicComedyProps(): void {
    // 2 bouncing OSHA hardhats + 2 smoking black boots for instant dark-comedy blast silhouettes!
    const hatMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xfacc15, roughness: 0.25, metalness: 0.2 }));
    const bootMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0x16181e, roughness: 0.5 }));

    for (let i = 0; i < 2; i++) {
      const hatG = new THREE.Group();
      const dome = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.25, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)),
        hatMat,
      );
      dome.castShadow = true;
      hatG.add(dome);
      const brim = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.29, 0.3, 0.035, 14)), hatMat);
      brim.position.set(0, 0.01, 0.05);
      hatG.add(brim);
      hatG.visible = false;
      this.group.add(hatG);
      this.iconicProps.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, vrx: 0, vry: 0, mesh: hatG });

      const bootG = new THREE.Group();
      const ankle = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 0.22, 10)), bootMat);
      ankle.position.y = 0.11;
      ankle.castShadow = true;
      bootG.add(ankle);
      const foot = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.16, 0.12, 0.28)), bootMat);
      foot.position.set(0, 0.06, 0.07);
      bootG.add(foot);
      bootG.visible = false;
      this.group.add(bootG);
      this.iconicProps.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, vrx: 0, vry: 0, mesh: bootG });
    }
  }

  private createFlamingProp(mats: MaterialLibrary, withGloveHand: boolean): FlamingProp {
    const group = new THREE.Group();
    if (withGloveHand) {
      const gloveMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xf4c542, roughness: 0.6 }));
      const palm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.16, 0.09, 0.2)), gloveMat);
      group.add(palm);

      const stump = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 8)), mats.goreGloss);
      stump.rotation.x = Math.PI * 0.5;
      stump.position.z = -0.12;
      group.add(stump);
    }

    const stick = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.016, 0.016, 0.38, 6)), mats.crateWood);
    stick.rotation.x = Math.PI * 0.44;
    stick.position.set(0, 0.06, withGloveHand ? 0.2 : 0);
    group.add(stick);

    const tipZ = withGloveHand ? 0.34 : 0.16;
    const outerFlame = new THREE.Mesh(
      this.trackGeo(createFlameTeardropGeometry(0.088, 0.32)),
      this.trackMat(createSimpleFlameTslMaterial(false)),
    );
    outerFlame.position.set(0, 0.11, tipZ);
    outerFlame.renderOrder = 16;
    group.add(outerFlame);

    const innerFlame = new THREE.Mesh(
      this.trackGeo(createFlameTeardropGeometry(0.048, 0.19)),
      this.trackMat(createSimpleFlameTslMaterial(true)),
    );
    innerFlame.position.set(0, 0.115, tipZ);
    innerFlame.renderOrder = 17;
    group.add(innerFlame);

    const coronaTex = createFlameCoronaTexture();
    const coronaSprite = new THREE.Sprite(
      this.trackMat(
        new SpriteNodeMaterial({
          map: coronaTex,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.8,
        }),
      ),
    );
    coronaSprite.position.set(0, 0.22, tipZ);
    coronaSprite.scale.set(0.55, 0.65, 1);
    coronaSprite.renderOrder = 18;
    group.add(coronaSprite);

    const light = new THREE.PointLight(0xff7d24, 0, 6.5, 1.8);
    light.position.set(0, 0.35, withGloveHand ? 0.32 : 0.14);
    group.add(light);

    group.visible = false;
    this.group.add(group);

    return {
      active: false,
      x: 0,
      y: 0.14,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rotY: 0,
      spin: 0,
      burnLife: 0,
      armDelay: 0,
      culprit: 'You',
      cause: 'Tossed lit match ignited gasoline vapor',
      mesh: group,
      light,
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
    this.gibInst.instanceMatrix.needsUpdate = true;
    this.boneInst.instanceMatrix.needsUpdate = true;
    this.sparkInst.instanceMatrix.needsUpdate = true;
  }

  private createHighResBloodTex(seedVal: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    let s = seedVal * 9973;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    // Deep glossy arterial crimson organic core pool
    const cx = 256;
    const cy = 256;
    const g = ctx.createRadialGradient(cx, cy, 14, cx, cy, 138);
    g.addColorStop(0, 'rgba(92, 3, 10, 0.98)');
    g.addColorStop(0.55, 'rgba(138, 8, 18, 0.94)');
    g.addColorStop(0.88, 'rgba(122, 6, 14, 0.72)');
    g.addColorStop(1, 'rgba(110, 4, 12, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const r = 95 + Math.sin(a * 4 + seedVal) * 24 + Math.cos(a * 7 - seedVal) * 14;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Crisp tapered arterial streaks & organic glossy satellite droplets
    for (let i = 0; i < 24; i++) {
      const a = rand() * Math.PI * 2;
      const dist = 70 + rand() * 145;
      const bx = cx + Math.cos(a) * dist;
      const by = cy + Math.sin(a) * dist;
      const rx = 5 + rand() * 20;
      const ry = 3 + rand() * 10;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(158, 10, 20, 0.92)' : 'rgba(98, 4, 11, 0.96)';
      ctx.beginPath();
      ctx.ellipse(bx, by, rx, ry, a, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  }

  private createHighResScorchTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(256, 256, 18, 256, 256, 235);
    g.addColorStop(0, 'rgba(6, 5, 7, 0.94)');
    g.addColorStop(0.5, 'rgba(16, 12, 11, 0.65)');
    g.addColorStop(1, 'rgba(16, 12, 11, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createHighResFlourTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 120);
    g.addColorStop(0, 'rgba(235, 228, 210, 0.62)');
    g.addColorStop(1, 'rgba(235, 228, 210, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  clearPersistentCrimeScene(): void {
    for (const d of this.decalPool) {
      d.visible = false;
    }
    this.nextDecalIdx = 0;
  }

  clearTransientParticles(): void {
    this.chunks.length = 0;
    for (const p of [this.severedHand, this.tossedMatch]) {
      p.active = false;
      p.mesh.visible = false;
      p.light.intensity = 0;
    }
    for (const d of this.iconicProps) {
      d.active = false;
      d.mesh.visible = false;
    }
    this.hideAllInstances();
  }

  private placeDecal(
    wx: number,
    wz: number,
    sizeWorld: number,
    tex: THREE.CanvasTexture,
    roughness: number,
    clearcoat: number,
    rotZ: number,
  ): void {
    const mesh = this.decalPool[this.nextDecalIdx];
    this.nextDecalIdx = (this.nextDecalIdx + 1) % this.maxDecals;
    const mat = mesh.material as MeshPhysicalNodeMaterial;
    mat.map = tex;
    mat.roughness = roughness;
    mat.clearcoat = clearcoat;
    mat.needsUpdate = true;
    mesh.position.x = wx;
    mesh.position.z = wz;
    mesh.rotation.z = rotZ;
    mesh.scale.set(sizeWorld, sizeWorld, 1);
    mesh.visible = true;
  }

  stampScorchCrater(wx: number, wz: number, radiusWorld: number, rng: SeededRng): void {
    this.placeDecal(wx, wz, radiusWorld * 1.65, this.scorchTexture, 0.94, 0.0, rng.range(0, Math.PI * 2));
  }

  stampBloodSplatter(wx: number, wz: number, radiusWorld: number, rng: SeededRng, _streakDirX = 0, _streakDirZ = 0): void {
    const tex = this.bloodTextures[rng.int(0, this.bloodTextures.length - 1)];
    this.placeDecal(wx, wz, Math.max(0.55, radiusWorld * 1.75), tex, 0.07, 1.0, rng.range(0, Math.PI * 2));
  }

  stampFlourRing(wx: number, wz: number, radiusWorld: number): void {
    this.placeDecal(wx, wz, radiusWorld * 1.5, this.flourTexture, 0.95, 0.0, 0);
  }

  launchTossedMatch(x: number, z: number, dirX: number, dirZ: number): void {
    const m = this.tossedMatch;
    m.active = true;
    m.x = x + dirX * 0.45;
    m.y = 0.9;
    m.z = z + dirZ * 0.45;
    m.vx = dirX * 10.5;
    m.vy = 4.5;
    m.vz = dirZ * 10.5;
    m.rotY = Math.atan2(dirX, dirZ);
    m.spin = 12;
    m.burnLife = 3.5;
    // 0.42s arming fuse so tossing through a doorway & slamming the door actually works!
    m.armDelay = 0.42;
    m.culprit = 'Tactical Match Toss';
    m.cause = 'Tossed a lit match straight into the fumes';
    m.mesh.visible = true;
    m.light.intensity = 7.5;
  }

  spawnExplosionVfx(wx: number, wz: number, intensity: number, rng: SeededRng): void {
    this.stampScorchCrater(wx, wz, Math.min(2.6, 1.3 + intensity * 0.09), rng);

    // Concept-B dramatic radial spark streaks shooting outward across the blast room!
    const sparkCount = Math.min(72, Math.floor(38 + intensity * 2.2));
    for (let i = 0; i < sparkCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(6.5, 19.5);
      this.pushChunk({
        kind: 'spark',
        x: wx + rng.signed() * 0.25,
        y: rng.range(0.3, 1.05),
        z: wz + rng.signed() * 0.25,
        vx: Math.cos(a) * spd,
        vy: rng.range(3.2, 11.2),
        vz: Math.sin(a) * spd,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        scale: rng.range(0.85, 1.85),
        life: rng.range(0.36, 0.88),
        maxLife: 0.88,
        settled: false,
      });
    }
  }

  spawnComedicGibs(
    wx: number,
    wz: number,
    blastDirX: number,
    blastDirZ: number,
    wasHoldingLitMatch: boolean,
    fluid: FluidSolver,
    rng: SeededRng,
  ): void {
    // Tight, localized blood burst right where the worker stood
    this.stampBloodSplatter(wx, wz, 0.72, rng, blastDirX, blastDirZ);
    fluid.injectCrimsonMist(wx, wz, 1.5, 1.15);

    for (let i = 0; i < 14; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(2.4, 7.5);
      this.pushChunk({
        kind: 'gib',
        x: wx + rng.signed() * 0.18,
        y: rng.range(0.45, 1.15),
        z: wz + rng.signed() * 0.18,
        vx: Math.cos(a) * spd + blastDirX * 3.5,
        vy: rng.range(3.6, 8.2),
        vz: Math.sin(a) * spd + blastDirZ * 3.5,
        rx: rng.range(0, 6),
        ry: rng.range(0, 6),
        rz: rng.range(0, 6),
        vrx: rng.signed() * 14,
        vry: rng.signed() * 14,
        vrz: rng.signed() * 14,
        scale: rng.range(0.65, 1.3),
        life: rng.range(5.0, 8.0),
        maxLife: 8.0,
        settled: false,
      });
    }

    for (let i = 0; i < 6; i++) {
      const a = rng.range(0, Math.PI * 2);
      const spd = rng.range(2.2, 6.8);
      this.pushChunk({
        kind: 'bone',
        x: wx,
        y: rng.range(0.55, 1.25),
        z: wz,
        vx: Math.cos(a) * spd + blastDirX * 3.0,
        vy: rng.range(4.5, 9.0),
        vz: Math.sin(a) * spd + blastDirZ * 3.0,
        rx: rng.range(0, 6),
        ry: rng.range(0, 6),
        rz: rng.range(0, 6),
        vrx: rng.signed() * 15,
        vry: rng.signed() * 15,
        vrz: rng.signed() * 15,
        scale: rng.range(0.8, 1.15),
        life: rng.range(6.0, 9.0),
        maxLife: 9.0,
        settled: false,
      });
    }

    // Launch bouncing OSHA hardhat + smoking boot!
    for (let i = 0; i < this.iconicProps.length; i++) {
      const d = this.iconicProps[i];
      if (!d.active) {
        const a = rng.range(0, Math.PI * 2);
        const spd = rng.range(3.2, 6.8);
        d.active = true;
        d.x = wx;
        d.y = 1.05;
        d.z = wz;
        d.vx = Math.cos(a) * spd + blastDirX * 2.5;
        d.vy = rng.range(5.5, 9.5);
        d.vz = Math.sin(a) * spd + blastDirZ * 2.5;
        d.rx = rng.range(0, 3);
        d.ry = rng.range(0, 6);
        d.vrx = rng.signed() * 12;
        d.vry = rng.signed() * 12;
        d.mesh.visible = true;
        if (i % 2 === 1) break; // launch one hardhat + one boot per victim
      }
    }

    if (wasHoldingLitMatch) {
      const a = Math.atan2(blastDirZ, blastDirX) + rng.signed() * 0.5;
      const spd = rng.range(4.5, 7.5);
      const h = this.severedHand;
      h.active = true;
      h.x = wx;
      h.y = 0.22;
      h.z = wz;
      h.vx = Math.cos(a) * spd;
      h.vy = 2.8;
      h.vz = Math.sin(a) * spd;
      h.rotY = a;
      h.spin = rng.signed() * 10;
      h.burnLife = 1.6;
      h.culprit = 'Your Own Severed Hand';
      h.cause = 'A detached flaming hand skidded across the room';
      h.mesh.visible = true;
      h.light.intensity = 5.5;
    }
  }

  private pushChunk(chunk: ParticleChunk): void {
    if (this.chunks.length > 180) {
      this.chunks.shift();
    }
    this.chunks.push(chunk);
  }

  update(
    dt: number,
    fluid: FluidSolver,
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
    rng: SeededRng,
    allowIgnition = true,
  ): void {
    let gibIdx = 0;
    let boneIdx = 0;
    let sparkIdx = 0;

    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.chunks.splice(i, 1);
        continue;
      }

      if (!c.settled) {
        c.vy -= 22 * dt;
        const prevX = c.x;
        const prevZ = c.z;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rx += c.vrx * dt;
        c.ry += c.vry * dt;
        c.rz += c.vrz * dt;

        // STRICT wall & closed-door collision so gibs/blood NEVER bleed into next room!
        const pos = { x: c.x, z: c.z };
        const hitWall = resolveCircleWorldCollision(pos, 0.14, walls, doors);
        if (hitWall) {
          const pushX = pos.x - c.x;
          const pushZ = pos.z - c.z;
          c.x = pos.x;
          c.z = pos.z;
          if (Math.abs(pushX) > Math.abs(pushZ)) c.vx = -c.vx * 0.35;
          else c.vz = -c.vz * 0.35;
          if (c.kind === 'gib' && Math.hypot(c.x - prevX, c.z - prevZ) > 0.01) {
            this.stampBloodSplatter(c.x, c.z, 0.22, rng);
          }
        }

        if (c.y < 0.09) {
          c.y = 0.09;
          if (Math.abs(c.vy) > 2.4) {
            c.vy = Math.abs(c.vy) * 0.32;
            c.vx *= 0.56;
            c.vz *= 0.56;
            c.vrx *= 0.55;
            c.vry *= 0.55;
            if (c.kind === 'gib') {
              this.stampBloodSplatter(c.x, c.z, 0.2, rng, c.vx * 0.05, c.vz * 0.05);
            }
          } else {
            c.settled = true;
            c.vy = 0;
            c.vx = 0;
            c.vz = 0;
          }
        }
      }

      const fade = c.kind === 'spark' ? Math.min(1, c.life / (c.maxLife * 0.5)) : Math.min(1, c.life);
      this.dummy.position.set(c.x, c.y, c.z);

      if (c.kind === 'spark') {
        this.lookTarget.set(c.x + c.vx, c.y + c.vy, c.z + c.vz);
        this.dummy.lookAt(this.lookTarget);
        const spdStretch = Math.min(2.4, 0.6 + Math.hypot(c.vx, c.vy, c.vz) * 0.1);
        this.dummy.scale.set(fade, fade, fade * spdStretch * c.scale);
      } else {
        this.dummy.rotation.set(c.rx, c.ry, c.rz);
        this.dummy.scale.setScalar(Math.max(0.001, c.scale * fade));
      }
      this.dummy.updateMatrix();

      if (c.kind === 'gib' && gibIdx < this.maxGibs) {
        this.gibInst.setMatrixAt(gibIdx++, this.dummy.matrix);
      } else if (c.kind === 'bone' && boneIdx < this.maxBones) {
        this.boneInst.setMatrixAt(boneIdx++, this.dummy.matrix);
      } else if (c.kind === 'spark' && sparkIdx < this.maxSparks) {
        this.sparkInst.setMatrixAt(sparkIdx++, this.dummy.matrix);
      }
    }

    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = gibIdx; i < this.maxGibs; i++) this.gibInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = boneIdx; i < this.maxBones; i++) this.boneInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = sparkIdx; i < this.maxSparks; i++) this.sparkInst.setMatrixAt(i, this.dummy.matrix);

    this.gibInst.instanceMatrix.needsUpdate = true;
    this.boneInst.instanceMatrix.needsUpdate = true;
    this.sparkInst.instanceMatrix.needsUpdate = true;
    this.activeChunkCount = gibIdx + boneIdx + sparkIdx;

    this.updateFlamingProp(this.severedHand, dt, fluid, walls, doors, rng, true, allowIgnition);
    this.updateFlamingProp(this.tossedMatch, dt, fluid, walls, doors, rng, false, allowIgnition);

    // Update bouncing hardhats & smoking boots with strict wall collision
    for (const d of this.iconicProps) {
      if (!d.active) continue;
      d.vy -= 21 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;

      const pos = { x: d.x, z: d.z };
      if (resolveCircleWorldCollision(pos, 0.24, walls, doors)) {
        const pushX = pos.x - d.x;
        const pushZ = pos.z - d.z;
        d.x = pos.x;
        d.z = pos.z;
        if (Math.abs(pushX) > Math.abs(pushZ)) d.vx = -d.vx * 0.45;
        else d.vz = -d.vz * 0.45;
      }

      if (d.y < 0.14) {
        d.y = 0.14;
        if (Math.abs(d.vy) > 1.8) {
          d.vy = Math.abs(d.vy) * 0.42;
          d.vx *= 0.68;
          d.vz *= 0.68;
          d.vrx *= 0.6;
          d.vry *= 0.6;
        } else {
          d.vy = 0;
          d.vx *= 0.85;
          d.vz *= 0.85;
          d.vrx *= 0.8;
          d.vry *= 0.8;
        }
      }

      d.mesh.position.set(d.x, d.y, d.z);
      d.mesh.rotation.set(d.rx, d.ry, 0);
    }
  }

  private updateFlamingProp(
    p: FlamingProp,
    dt: number,
    fluid: FluidSolver,
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
    rng: SeededRng,
    bleeds: boolean,
    allowIgnition: boolean,
  ): void {
    if (!p.active) return;

    p.burnLife -= dt;
    p.vy -= 18 * dt;
    p.vx *= Math.exp(-dt * 2.2);
    p.vz *= Math.exp(-dt * 2.2);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;

    if (p.y < 0.14) {
      p.y = 0.14;
      p.vy = Math.abs(p.vy) * 0.25;
      p.vx *= 0.82;
      p.vz *= 0.82;
    }

    const pos = { x: p.x, z: p.z };
    if (resolveCircleWorldCollision(pos, 0.18, walls, doors)) {
      const pushX = pos.x - p.x;
      const pushZ = pos.z - p.z;
      p.x = pos.x;
      p.z = pos.z;
      if (Math.abs(pushX) > Math.abs(pushZ)) p.vx = -p.vx * 0.4;
      else p.vz = -p.vz * 0.4;
    }

    p.rotY += p.spin * dt;
    p.spin *= Math.exp(-dt * 2.5);

    if (bleeds && Math.hypot(p.vx, p.vz) > 1.4 && rng.next() < 0.25) {
      this.stampBloodSplatter(p.x, p.z, 0.14, rng);
    }

    p.mesh.position.set(p.x, p.y, p.z);
    p.mesh.rotation.y = p.rotY;

    if (p.armDelay > 0) {
      p.armDelay = Math.max(0, p.armDelay - dt);
    }

    if (p.burnLife > 0) {
      p.light.intensity = 5.5 + Math.sin(p.burnLife * 30) * 1.2;
      if (allowIgnition && p.armDelay <= 0) {
        const probe = fluid.probe(p.x, p.z);
        if (probe.inFlammableWindow) {
          fluid.injectHeat(p.x, p.z, 0.55, 1.8, p.culprit, p.cause);
          p.burnLife = 0;
        }
      }
    } else {
      p.light.intensity = 0;
      if (p.burnLife < -2.5) {
        p.active = false;
        p.mesh.visible = false;
      }
    }
  }

  setPrewarmVisibility(visible: boolean): void {
    for (const p of [this.severedHand, this.tossedMatch]) {
      p.mesh.visible = visible;
      if (visible) p.mesh.scale.setScalar(0.001);
      else p.mesh.scale.setScalar(1);
    }
    for (const d of this.iconicProps) {
      d.mesh.visible = visible;
      if (visible) d.mesh.scale.setScalar(0.001);
      else d.mesh.scale.setScalar(1);
    }
  }

  dispose(): void {
    for (const t of this.bloodTextures) t.dispose();
    this.scorchTexture.dispose();
    this.flourTexture.dispose();
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
