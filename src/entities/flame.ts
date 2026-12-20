import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  mix,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  time,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import type { FluidProbeResult } from '../core/types';
import type { FluidSolver } from '../sim/fluid-solver';

export interface FlameUpdateResult {
  lit: boolean;
  blewOut: boolean;
  burnedOut: boolean;
  ignitedGas: boolean;
  ignitionCharge: number;
  lelRatio: number;
  windStress: number;
}

interface FlamePuff {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  life: number;
  maxLife: number;
}

export function createFlameTeardropGeometry(radius: number, height: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = radius * Math.sin(Math.pow(t, 0.65) * Math.PI) * Math.pow(1 - t * 0.55, 0.75);
    pts.push(new THREE.Vector2(Math.max(0.001, r), t * height));
  }
  return new THREE.LatheGeometry(pts, 18);
}

export function createFlameCoronaTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(255, 245, 200, 0.95)');
  g.addColorStop(0.25, 'rgba(255, 160, 48, 0.65)');
  g.addColorStop(0.6, 'rgba(255, 82, 16, 0.18)');
  g.addColorStop(1, 'rgba(255, 60, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSimpleFlameTslMaterial(isCore: boolean): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: isCore ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const fUv = uv();
  const h = clamp(fUv.y, 0.0, 1.0);
  const flutterX = sin(time.mul(18.0).sub(h.mul(10.0))).mul(0.03).mul(h).mul(h);
  const flutterZ = cos(time.mul(15.0).sub(h.mul(9.0))).mul(0.025).mul(h).mul(h);
  mat.positionNode = positionLocal.add(vec3(flutterX, float(0), flutterZ));

  const blueBase = vec3(0.14, 0.48, 1.35);
  const whiteGold = vec3(1.65, 1.38, 0.72);
  const fieryOrange = vec3(1.45, 0.36, 0.03);
  const tipCrimson = vec3(0.95, 0.09, 0.01);
  const c1 = mix(blueBase, whiteGold, smoothstep(float(0.04), float(0.22), h));
  const c2 = mix(c1, fieryOrange, smoothstep(float(0.32), float(0.74), h));
  const col = isCore ? whiteGold : mix(c2, tipCrimson, smoothstep(float(0.72), float(0.98), h));

  const tipNoise = sin(time.mul(22.0).sub(h.mul(14.0)).add(fUv.x.mul(12.56))).mul(0.12);
  const alphaEdge = smoothstep(float(1.0), float(0.68), h.add(tipNoise));
  const baseFade = smoothstep(float(0.0), float(0.08), h);
  mat.colorNode = col;
  mat.opacityNode = clamp(alphaEdge.mul(baseFade).mul(isCore ? 0.95 : 0.9), 0.0, 0.98);
  return mat;
}

/**
 * Hero-grade WebGPU TSL Matchstick & Flame:
 *  - Sculpted teardrop flame with animated TSL upward-licking vertex turbulence + real wind bend
 *  - True blackbody gradient (electric blue base -> white-gold core -> fiery orange tip)
 *    that flares vivid blue as invisible gasoline vapor approaches LEL
 *  - Soft additive glow corona sprite + smoldering red-hot charred ember tip
 *  - Continuous curling micro-smoke trail & popping golden sparks + unmistakable blowout smoke puff!
 */
export class FlameEntity {
  readonly group = new THREE.Group();
  readonly light: THREE.PointLight;

  private readonly stickPivot = new THREE.Group();
  private readonly outerMesh: THREE.Mesh;
  private readonly innerMesh: THREE.Mesh;
  private readonly coronaSprite: THREE.Sprite;
  private readonly headMat: MeshStandardNodeMaterial;

  // TSL uniforms driving live wind bend, gas-halo blue flare, and intensity
  private readonly windBendU = uniform(new THREE.Vector2(0, 0));
  private readonly gasExciteU = uniform(0);
  private readonly flameHeightU = uniform(1);

  // World-space rising smoke wisps & micro-ember sparks emitted from the flame tip
  private readonly smokeGroup = new THREE.Group();
  private readonly maxSmoke = 18;
  private readonly maxEmbers = 14;
  private readonly smokePuffs: FlamePuff[] = [];
  private readonly emberPuffs: FlamePuff[] = [];
  private readonly smokeInst: THREE.InstancedMesh;
  private readonly emberInst: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private smokeSpawnAcc = 0;
  private emberSpawnAcc = 0;
  private smolderRemaining = 0;
  private seededSeq = 1;

  lit = true;
  shielded = false;
  burnRemainingSec = 22;
  maxBurnSec = 22;
  windStress = 0;
  ignitionCharge = 0;

  private readonly worldPos = new THREE.Vector3();
  private readonly invParentMat = new THREE.Matrix4();
  private readonly invFlameQuat = new THREE.Quaternion();
  private readonly windVecLocal = new THREE.Vector3();
  private readonly localPt = new THREE.Vector3();
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];
  private readonly ownedTex: THREE.Texture[] = [];

  constructor(castShadow = true) {
    this.group.add(this.stickPivot);
    this.group.add(this.smokeGroup);

    // Sculpted wooden matchstick shaft + charred tip collar
    const stickGeo = this.trackGeo(new THREE.BoxGeometry(0.032, 0.032, 0.44));
    const stickMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xd4a464, roughness: 0.82 }));
    const stickMesh = new THREE.Mesh(stickGeo, stickMat);
    stickMesh.rotation.x = -0.14;
    stickMesh.position.set(0, 0.05, 0.22);
    this.stickPivot.add(stickMesh);

    const charGeo = this.trackGeo(new THREE.CylinderGeometry(0.022, 0.024, 0.075, 8));
    const charMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0x161416, roughness: 0.94 }));
    const charCollar = new THREE.Mesh(charGeo, charMat);
    charCollar.rotation.x = Math.PI * 0.46;
    charCollar.position.set(0, 0.085, 0.4);
    this.stickPivot.add(charCollar);

    // Match head that glows hot ember-orange while burning and smolders after blowout!
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.038, 12, 10));
    this.headMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0x2a1414,
        emissive: 0xff4500,
        emissiveIntensity: 3.2,
        roughness: 0.72,
      }),
    );
    const head = new THREE.Mesh(headGeo, this.headMat);
    head.scale.set(0.95, 1.0, 1.35);
    head.position.set(0, 0.095, 0.44);
    this.stickPivot.add(head);

    // Sculpted organic teardrop geometry for the outer dancing flame (tall, crisp licking silhouette!)
    const teardropGeo = this.trackGeo(createFlameTeardropGeometry(0.105, 0.48));
    const outerMat = this.trackMat(this.createFlameTslMaterial(false));
    this.outerMesh = new THREE.Mesh(teardropGeo, outerMat);
    this.outerMesh.position.set(0, 0.105, 0.44);
    this.outerMesh.renderOrder = 16;
    this.stickPivot.add(this.outerMesh);

    // Hot incandescent inner white-gold flame tongue
    const innerGeo = this.trackGeo(createFlameTeardropGeometry(0.052, 0.25));
    const innerMat = this.trackMat(this.createFlameTslMaterial(true));
    this.innerMesh = new THREE.Mesh(innerGeo, innerMat);
    this.innerMesh.position.set(0, 0.11, 0.44);
    this.innerMesh.renderOrder = 17;
    this.stickPivot.add(this.innerMesh);

    // Subtle radial additive glow corona sprite (frames the teardrop without blooming it into a white orb)
    const coronaTex = createFlameCoronaTexture();
    this.ownedTex.push(coronaTex);
    const coronaMat = this.trackMat(
      new SpriteNodeMaterial({
        map: coronaTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.42,
      }),
    );
    this.coronaSprite = new THREE.Sprite(coronaMat);
    this.coronaSprite.position.set(0, 0.25, 0.44);
    this.coronaSprite.scale.set(0.56, 0.72, 1);
    this.coronaSprite.renderOrder = 18;
    this.stickPivot.add(this.coronaSprite);

    // Tight, moody Concept-A firelight pool (~7.2m) positioned to richly under-light the worker's face & damp tiles!
    this.light = new THREE.PointLight(0xff9636, 17.5, 7.2, 1.9);
    this.light.position.set(0, 0.42, 0.36);
    this.light.castShadow = castShadow;
    if (castShadow) {
      // Soft 256x256 cubemap over tight 7.2m firelight pool = 4x fewer shadow pixels & lush soft firelight edges!
      this.light.shadow.mapSize.set(256, 256);
      this.light.shadow.radius = 3.6;
      this.light.shadow.bias = -0.0012;
      this.light.shadow.normalBias = 0.022;
      this.light.shadow.camera.near = 0.14;
      this.light.shadow.camera.far = 7.4;
    }
    this.stickPivot.add(this.light);

    // Delicate curling smoke puffs (soft TSL view-fresnel edge fade = zero polygonal edges!)
    const smokeGeo = this.trackGeo(new THREE.SphereGeometry(0.065, 10, 8));
    const smokeMat = this.trackMat(
      new MeshBasicNodeMaterial({
        color: 0xd0d9e4,
        transparent: true,
        depthWrite: false,
      }),
    );
    const softSmokeCore = pow(clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0), float(2.1));
    smokeMat.opacityNode = softSmokeCore.mul(0.36);
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, this.maxSmoke);
    this.smokeInst.frustumCulled = false;
    this.smokeInst.renderOrder = 19;
    this.smokeGroup.add(this.smokeInst);

    const emberGeo = this.trackGeo(new THREE.OctahedronGeometry(0.022, 0));
    const emberMat = this.trackMat(
      new MeshBasicNodeMaterial({
        color: 0xffe484,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.emberInst = new THREE.InstancedMesh(emberGeo, emberMat, this.maxEmbers);
    this.emberInst.frustumCulled = false;
    this.emberInst.renderOrder = 19;
    this.smokeGroup.add(this.emberInst);

    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePuffs.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, scale: 0, life: 0, maxLife: 1 });
    }
    for (let i = 0; i < this.maxEmbers; i++) {
      this.emberPuffs.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, scale: 0, life: 0, maxLife: 1 });
    }
    this.hideParticles();
  }

  private createFlameTslMaterial(isCore: boolean): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: isCore ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    const fUv = uv();
    const h = clamp(fUv.y, 0.0, 1.0); // 0 = bottom base, 1 = sharp tip

    // Upward-scrolling flame dance + live fluid wind bend!
    const flutterX = sin(time.mul(17.0).sub(h.mul(10.0))).mul(0.032).mul(h).mul(h);
    const flutterZ = cos(time.mul(14.5).sub(h.mul(9.2))).mul(0.028).mul(h).mul(h);
    const bendOffset = vec3(
      this.windBendU.x.mul(h).mul(h).add(flutterX),
      float(0),
      this.windBendU.y.mul(h).mul(h).add(flutterZ),
    );
    const stretchedPos = vec3(
      positionLocal.x,
      positionLocal.y.mul(this.flameHeightU),
      positionLocal.z,
    );
    mat.positionNode = stretchedPos.add(bendOffset);

    // True blackbody fire gradient: crisp blue base -> golden core -> rich orange tongue -> crimson tip
    const blueBase = vec3(0.14, 0.48, 1.35);
    const whiteGold = vec3(1.65, 1.38, 0.72);
    const fieryOrange = vec3(1.45, 0.36, 0.03);
    const tipCrimson = vec3(0.95, 0.09, 0.01);

    // As gasExciteU rises (gasoline fumes!), the electric blue Davy-lamp halo overtakes the flame!
    const blueHeight = mix(float(0.18), float(0.88), this.gasExciteU);
    const c1 = mix(blueBase, whiteGold, smoothstep(float(0.04), blueHeight, h));
    const c2 = mix(c1, fieryOrange, smoothstep(float(0.32), float(0.74), h));
    const normalFlameCol = mix(c2, tipCrimson, smoothstep(float(0.72), float(0.98), h));
    const gasBlueFlame = mix(vec3(0.25, 0.82, 2.5), vec3(1.6, 2.2, 2.8), smoothstep(float(0.1), float(0.7), h));
    const finalCol = isCore
      ? mix(whiteGold, gasBlueFlame, this.gasExciteU.mul(0.75))
      : mix(normalFlameCol, gasBlueFlame, this.gasExciteU.mul(0.78));

    // Flickering organic alpha dissolve at the top tip
    const tipNoise = sin(time.mul(22.0).sub(h.mul(14.0)).add(fUv.x.mul(12.56))).mul(0.12);
    const alphaEdge = smoothstep(float(1.0), float(0.68), h.add(tipNoise));
    const baseFade = smoothstep(float(0.0), float(0.08), h);

    mat.colorNode = finalCol;
    mat.opacityNode = clamp(alphaEdge.mul(baseFade).mul(isCore ? 0.96 : 0.92), 0.0, 0.98);
    return mat;
  }

  private nextRand(): number {
    this.seededSeq = (this.seededSeq * 1664525 + 1013904223) >>> 0;
    return this.seededSeq / 4294967296;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeo.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMat.push(m);
    return m;
  }

  private hideParticles(): void {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxSmoke; i++) this.smokeInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < this.maxEmbers; i++) this.emberInst.setMatrixAt(i, this.dummy.matrix);
    this.smokeInst.instanceMatrix.needsUpdate = true;
    this.emberInst.instanceMatrix.needsUpdate = true;
  }

  private spawnSmokeBurst(wx: number, wy: number, wz: number, count: number, spread = 0.25): void {
    let spawned = 0;
    for (let i = 0; i < this.maxSmoke && spawned < count; i++) {
      const p = this.smokePuffs[i];
      if (!p.active) {
        p.active = true;
        p.x = wx + (this.nextRand() - 0.5) * 0.06;
        p.y = wy + 0.08 + this.nextRand() * 0.08;
        p.z = wz + (this.nextRand() - 0.5) * 0.06;
        p.vx = (this.nextRand() - 0.5) * spread;
        p.vy = 0.65 + this.nextRand() * 0.55;
        p.vz = (this.nextRand() - 0.5) * spread;
        p.scale = 0.55 + this.nextRand() * 0.45;
        p.maxLife = 0.65 + this.nextRand() * 0.55;
        p.life = p.maxLife;
        spawned++;
      }
    }
  }

  private spawnEmber(wx: number, wy: number, wz: number): void {
    for (let i = 0; i < this.maxEmbers; i++) {
      const e = this.emberPuffs[i];
      if (!e.active) {
        e.active = true;
        e.x = wx;
        e.y = wy + 0.14;
        e.z = wz;
        e.vx = (this.nextRand() - 0.5) * 0.8;
        e.vy = 1.1 + this.nextRand() * 1.0;
        e.vz = (this.nextRand() - 0.5) * 0.8;
        e.scale = 0.7 + this.nextRand() * 0.7;
        e.maxLife = 0.35 + this.nextRand() * 0.35;
        e.life = e.maxLife;
        return;
      }
    }
  }

  strike(burnSec = 22): void {
    this.lit = true;
    this.maxBurnSec = burnSec;
    this.burnRemainingSec = burnSec;
    this.windStress = 0;
    this.ignitionCharge = 0;
    this.smolderRemaining = 0;
    const tip = this.getTipWorldPosition();
    this.spawnSmokeBurst(tip.x, tip.y, tip.z, 5, 0.55);
    for (let i = 0; i < 6; i++) this.spawnEmber(tip.x, tip.y, tip.z);
  }

  extinguish(): void {
    if (this.lit) {
      const tip = this.getTipWorldPosition();
      // Unmistakable curling blowout smoke puff + smoldering orange match head!
      this.spawnSmokeBurst(tip.x, tip.y, tip.z, 9, 0.45);
      this.smolderRemaining = 1.6;
    }
    this.lit = false;
    this.windStress = 0;
    this.ignitionCharge = 0;
    this.outerMesh.visible = false;
    this.innerMesh.visible = false;
    this.coronaSprite.visible = false;
    this.light.intensity = 0;
    this.light.visible = false;
  }

  getTipWorldPosition(): THREE.Vector3 {
    this.outerMesh.getWorldPosition(this.worldPos);
    return this.worldPos;
  }

  update(
    dt: number,
    elapsed: number,
    fluid: FluidSolver,
    handSpeed: number,
    ownerName: string,
  ): FlameUpdateResult {
    const tip = this.getTipWorldPosition();
    const probe: FluidProbeResult = fluid.probe(tip.x, tip.z);

    // Always step rising smoke wisps & micro-embers (even right after extinguish!)
    this.stepParticles(dt, tip, probe);

    if (!this.lit) {
      this.outerMesh.visible = false;
      this.innerMesh.visible = false;
      this.coronaSprite.visible = false;
      this.light.intensity = 0;
      this.light.visible = false;

      // Smoldering ember head fades out cleanly after extinguishing with a delicate smoke curl
      if (this.smolderRemaining > 0) {
        this.smolderRemaining = Math.max(0, this.smolderRemaining - dt);
        this.headMat.emissiveIntensity = (this.smolderRemaining / 1.6) * 2.4;
        this.smokeSpawnAcc += dt * 7;
        if (this.smokeSpawnAcc >= 1) {
          this.smokeSpawnAcc -= 1;
          this.spawnSmokeBurst(tip.x, tip.y, tip.z, 1, 0.14);
        }
      } else {
        this.headMat.emissiveIntensity = 0;
      }

      return {
        lit: false,
        blewOut: false,
        burnedOut: false,
        ignitedGas: false,
        ignitionCharge: 0,
        lelRatio: probe.lelRatio,
        windStress: 0,
      };
    }

    this.burnRemainingSec = Math.max(0, this.burnRemainingSec - dt);
    if (this.burnRemainingSec <= 0) {
      this.extinguish();
      return {
        lit: false,
        blewOut: false,
        burnedOut: true,
        ignitedGas: false,
        ignitionCharge: 0,
        lelRatio: probe.lelRatio,
        windStress: 0,
      };
    }

    const burnFrac = this.burnRemainingSec / Math.max(1, this.maxBurnSec);
    this.stickPivot.scale.z = 0.62 + 0.38 * burnFrac;

    // Wind blowout check (only strong gusts or violent whips blow out your match)
    const shieldFactor = this.shielded ? 0.2 : 1.0;
    const effectiveWind = (probe.speed + Math.max(0, handSpeed - 8.0) * 0.25) * shieldFactor;
    if (effectiveWind > 13.5) {
      this.windStress = Math.min(1.0, this.windStress + (effectiveWind - 12.5) * dt * 0.45);
    } else {
      this.windStress = Math.max(0, this.windStress - dt * 2.2);
    }

    if (this.windStress >= 1.0) {
      this.extinguish();
      return {
        lit: false,
        blewOut: true,
        burnedOut: false,
        ignitedGas: false,
        ignitionCharge: 0,
        lelRatio: probe.lelRatio,
        windStress: 1,
      };
    }

    // 0.32s clutch ignition fuse (RMB cup suppresses ignition up to 132% LEL)
    const safeLelLimit = this.shielded ? 1.32 : 0.98;
    let ignitedGas = false;
    if (probe.lelRatio >= safeLelLimit) {
      const chargeSpeed = 3.1 + (probe.lelRatio - safeLelLimit) * 3.5;
      this.ignitionCharge = Math.min(1.0, this.ignitionCharge + dt * chargeSpeed);
      if (this.ignitionCharge >= 1.0) {
        ignitedGas = true;
        this.ignitionCharge = 0;
        fluid.injectHeat(
          tip.x,
          tip.z,
          0.72,
          2.0,
          ownerName,
          `${ownerName} held a lit match inside explosive gasoline vapor`,
        );
      }
    } else {
      this.ignitionCharge = Math.max(0, this.ignitionCharge - dt * 4.5);
    }

    // Emit continuous subtle smoke curl + popping tiny golden sparks from the lit match!
    this.smokeSpawnAcc += dt * (4.2 + this.windStress * 8);
    if (this.smokeSpawnAcc >= 1) {
      this.smokeSpawnAcc -= 1;
      this.spawnSmokeBurst(tip.x, tip.y + 0.24, tip.z, 1, 0.16);
    }
    this.emberSpawnAcc += dt * (3.5 + this.ignitionCharge * 18);
    if (this.emberSpawnAcc >= 1) {
      this.emberSpawnAcc -= 1;
      this.spawnEmber(tip.x, tip.y, tip.z);
    }

    // Update TSL flame shader uniforms + corona sprite + dynamic shadow-casting firelight
    const sputter = burnFrac < 0.18 ? 0.68 + Math.sin(elapsed * 55) * 0.32 : 1.0;
    const lifeScale = (0.64 + 0.36 * Math.min(1, burnFrac * 3.5)) * sputter;
    const flicker = 1 + Math.sin(elapsed * 32 + tip.x * 3) * 0.09 + Math.cos(elapsed * 49) * 0.05;
    const gasExcite = Math.max(
      THREE.MathUtils.clamp((probe.lelRatio - 0.24) / 0.72, 0, 1),
      this.ignitionCharge,
    );

    // Convert world-space fluid wind vector into outerMesh local space so flame ALWAYS bends with true room airflow!
    this.outerMesh.getWorldQuaternion(this.invFlameQuat).invert();
    this.windVecLocal.set(probe.vx * 0.032, 0, probe.vz * 0.032).applyQuaternion(this.invFlameQuat);
    this.windBendU.value.set(
      THREE.MathUtils.clamp(this.windVecLocal.x, -0.22, 0.22),
      THREE.MathUtils.clamp(this.windVecLocal.z, -0.22, 0.22),
    );
    this.gasExciteU.value = gasExcite;
    this.flameHeightU.value = lifeScale * flicker * (1 + gasExcite * 0.55 + this.ignitionCharge * 0.65);

    this.outerMesh.visible = true;
    this.innerMesh.visible = true;
    this.coronaSprite.visible = true;
    this.headMat.emissiveIntensity = 3.4 + Math.sin(elapsed * 24) * 0.6;

    const coronaScale = (0.52 + gasExcite * 0.34 + this.ignitionCharge * 0.45) * lifeScale * flicker;
    this.coronaSprite.scale.set(coronaScale, coronaScale * 1.28, 1);
    const coronaMat = this.coronaSprite.material as SpriteNodeMaterial;
    coronaMat.color.setRGB(
      1.0 - gasExcite * 0.55,
      0.86 + gasExcite * 0.12,
      0.55 + gasExcite * 0.45,
    );

    const baseIntensity = this.shielded ? 5.2 : 17.5;
    this.light.visible = true;
    this.light.intensity =
      baseIntensity * lifeScale * (0.92 + flicker * 0.1) * (1 - this.windStress * 0.25) * (1 + this.ignitionCharge * 0.65);
    this.light.distance = this.shielded ? 4.4 : 7.2;
    this.light.color.setRGB(
      1.0 - gasExcite * 0.55,
      0.62 + gasExcite * 0.26,
      0.24 + gasExcite * 0.76,
    );

    return {
      lit: true,
      blewOut: false,
      burnedOut: false,
      ignitedGas,
      ignitionCharge: this.ignitionCharge,
      lelRatio: probe.lelRatio,
      windStress: this.windStress,
    };
  }

  private stepParticles(dt: number, _tip: THREE.Vector3, probe: FluidProbeResult): void {
    // Convert world-space smoke/ember particles cleanly into local smokeGroup space
    this.smokeGroup.updateWorldMatrix(true, false);
    this.invParentMat.copy(this.smokeGroup.matrixWorld).invert();

    for (let i = 0; i < this.maxSmoke; i++) {
      const p = this.smokePuffs[i];
      if (!p.active) {
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      // Smoke curls upward AND drifts with the live room airflow!
      p.vx += (probe.vx * 0.45 - p.vx) * Math.min(1, dt * 3);
      p.vz += (probe.vz * 0.45 - p.vz) * Math.min(1, dt * 3);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = 1 - p.life / p.maxLife;
      const sc = p.scale * (0.5 + t * 1.9) * Math.sin((1 - t) * Math.PI * 0.5);
      this.localPt.set(p.x, p.y, p.z).applyMatrix4(this.invParentMat);
      this.dummy.position.copy(this.localPt);
      this.dummy.rotation.set(t * 2, t * 3, 0);
      this.dummy.scale.setScalar(Math.max(0.001, sc));
      this.dummy.updateMatrix();
      this.smokeInst.setMatrixAt(i, this.dummy.matrix);
    }
    this.smokeInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.maxEmbers; i++) {
      const e = this.emberPuffs[i];
      if (!e.active) {
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.emberInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      e.life -= dt;
      if (e.life <= 0) {
        e.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.emberInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      e.x += (e.vx + probe.vx * 0.3) * dt;
      e.y += e.vy * dt;
      e.z += (e.vz + probe.vz * 0.3) * dt;
      e.vy *= Math.exp(-dt * 2.2);

      const fade = e.life / e.maxLife;
      this.localPt.set(e.x, e.y, e.z).applyMatrix4(this.invParentMat);
      this.dummy.position.copy(this.localPt);
      this.dummy.scale.setScalar(Math.max(0.001, e.scale * fade));
      this.dummy.updateMatrix();
      this.emberInst.setMatrixAt(i, this.dummy.matrix);
    }
    this.emberInst.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
    for (const t of this.ownedTex) t.dispose();
  }
}
