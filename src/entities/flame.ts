import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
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

/**
 * Bidirectional matchstick / open flame with:
 *  - 0.32s clutch ignition fuse (violent blue flare + hiss lets skilled players yank back!)
 *  - RMB Cup/Shield suppresses ignition up to 130% LEL at tiny light radius (real tightrope!)
 *  - Diegetic burn-down: matchstick physically shortens as fuel runs low
 */
export class FlameEntity {
  readonly group = new THREE.Group();
  readonly light: THREE.PointLight;

  private readonly stickPivot = new THREE.Group();
  private readonly outerMesh: THREE.Mesh;
  private readonly innerMesh: THREE.Mesh;
  private readonly haloMesh: THREE.Mesh;
  private readonly outerMat: MeshStandardNodeMaterial;
  private readonly innerMat: MeshStandardNodeMaterial;
  private readonly haloMat: MeshStandardNodeMaterial;

  lit = true;
  shielded = false;
  burnRemainingSec = 22;
  maxBurnSec = 22;
  windStress = 0;
  ignitionCharge = 0;

  private readonly worldPos = new THREE.Vector3();
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  constructor(castShadow = true) {
    this.group.add(this.stickPivot);

    const stickGeo = new THREE.CylinderGeometry(0.017, 0.02, 0.42, 6);
    const stickMat = new MeshStandardNodeMaterial({ color: 0xc99c62, roughness: 0.82 });
    const stickMesh = new THREE.Mesh(stickGeo, stickMat);
    stickMesh.rotation.x = Math.PI * 0.44;
    stickMesh.position.set(0, 0.06, 0.21);
    this.stickPivot.add(stickMesh);

    const headGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const headMat = new MeshStandardNodeMaterial({ color: 0xc22727, roughness: 0.6 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(0, 0.11, 0.41);
    this.stickPivot.add(head);

    this.outerMat = new MeshStandardNodeMaterial({
      color: 0xffa62b,
      emissive: 0xff5a00,
      emissiveIntensity: 3.6,
      roughness: 0.15,
      transparent: true,
      opacity: 0.94,
    });
    const outerGeo = new THREE.ConeGeometry(0.085, 0.28, 10);
    outerGeo.translate(0, 0.12, 0);
    this.outerMesh = new THREE.Mesh(outerGeo, this.outerMat);
    this.outerMesh.position.set(0, 0.12, 0.41);
    this.stickPivot.add(this.outerMesh);

    this.innerMat = new MeshStandardNodeMaterial({
      color: 0xfff8d6,
      emissive: 0xffdf73,
      emissiveIntensity: 4.8,
      roughness: 0.1,
    });
    const innerGeo = new THREE.ConeGeometry(0.044, 0.16, 8);
    innerGeo.translate(0, 0.07, 0);
    this.innerMesh = new THREE.Mesh(innerGeo, this.innerMat);
    this.innerMesh.position.set(0, 0.12, 0.41);
    this.stickPivot.add(this.innerMesh);

    // Davy-safety-lamp electric blue corona warning as invisible vapor approaches ignition!
    this.haloMat = new MeshStandardNodeMaterial({
      color: 0x38d9ff,
      emissive: 0x0ea5e9,
      emissiveIntensity: 5.0,
      transparent: true,
      opacity: 0,
      roughness: 0.15,
    });
    const haloGeo = new THREE.ConeGeometry(0.15, 0.48, 10);
    haloGeo.translate(0, 0.18, 0);
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.set(0, 0.12, 0.41);
    this.stickPivot.add(this.haloMesh);

    // Tight, moody Concept-A firelight pool (~5.8m radius) with soft 512x512 cubemap shadows
    // (16x faster than 2048x2048 while shadow.radius = 4.2 gives lush soft firelight penumbras!)
    this.light = new THREE.PointLight(0xff9234, 15.5, 6.2, 2.0);
    this.light.position.set(0, 0.48, 0.38);
    this.light.castShadow = castShadow;
    if (castShadow) {
      this.light.shadow.mapSize.set(512, 512);
      this.light.shadow.radius = 4.2;
      this.light.shadow.bias = -0.0008;
      this.light.shadow.normalBias = 0.018;
      this.light.shadow.camera.near = 0.12;
      this.light.shadow.camera.far = 6.5;
    }
    this.stickPivot.add(this.light);

    this.ownedGeo.push(stickGeo, headGeo, outerGeo, innerGeo, haloGeo);
    this.ownedMat.push(stickMat, headMat, this.outerMat, this.innerMat, this.haloMat);
  }

  strike(burnSec = 22): void {
    this.lit = true;
    this.maxBurnSec = burnSec;
    this.burnRemainingSec = burnSec;
    this.windStress = 0;
    this.ignitionCharge = 0;
  }

  extinguish(): void {
    this.lit = false;
    this.windStress = 0;
    this.ignitionCharge = 0;
    this.outerMesh.visible = false;
    this.innerMesh.visible = false;
    this.haloMesh.visible = false;
    this.light.intensity = 0;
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

    if (!this.lit) {
      this.outerMesh.visible = false;
      this.innerMesh.visible = false;
      this.haloMesh.visible = false;
      this.light.intensity = 0;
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

    // Diegetic matchstick burn-down (physically shrinks as fuel gets low!)
    const burnFrac = this.burnRemainingSec / Math.max(1, this.maxBurnSec);
    this.stickPivot.scale.z = 0.58 + 0.42 * burnFrac;

    // Wind blowout check — only strong fan/back-blast gusts blow out your match, NOT normal walking!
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

    // 0.32s CLUTCH IGNITION FUSE!
    // Cupping/Shielding (RMB) suppresses ignition up to 130% LEL at tiny light radius!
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

    // Visual flame animation + dramatic Davy safety-lamp blue corona
    const sputter = burnFrac < 0.18 ? 0.65 + Math.sin(elapsed * 55) * 0.35 : 1.0;
    const lifeScale = (0.58 + 0.42 * Math.min(1, burnFrac * 3.5)) * sputter;
    const flicker = 1 + Math.sin(elapsed * 34 + tip.x * 3) * 0.1 + Math.cos(elapsed * 51) * 0.06;
    const gasExcite = Math.max(
      THREE.MathUtils.clamp((probe.lelRatio - 0.25) / 0.72, 0, 1),
      this.ignitionCharge,
    );

    this.outerMesh.visible = true;
    this.innerMesh.visible = true;
    const flare = 1 + gasExcite * 0.75 + this.ignitionCharge * 0.85;
    this.outerMesh.scale.set(
      lifeScale * (1 - this.windStress * 0.25),
      lifeScale * flicker * flare,
      lifeScale * (1 - this.windStress * 0.25),
    );
    this.innerMesh.scale.copy(this.outerMesh.scale);

    const bendX = THREE.MathUtils.clamp(probe.vx * 0.08, -0.55, 0.55);
    const bendZ = THREE.MathUtils.clamp(probe.vz * 0.08, -0.55, 0.55);
    this.outerMesh.rotation.set(bendZ, 0, -bendX);
    this.innerMesh.rotation.copy(this.outerMesh.rotation);
    this.haloMesh.rotation.copy(this.outerMesh.rotation);

    this.haloMesh.visible = gasExcite > 0.04;
    this.haloMat.opacity = Math.min(0.95, gasExcite * 0.85 + this.ignitionCharge * 0.35);
    this.haloMesh.scale.set(
      0.9 + gasExcite * 0.65 + this.ignitionCharge * 0.55,
      1.0 + gasExcite * 1.25 * flicker + this.ignitionCharge * 0.8,
      0.9 + gasExcite * 0.65 + this.ignitionCharge * 0.55,
    );

    // Dynamic shadow-casting torchlight (shrinks tight when cupped with RMB, shifts vivid blue on clutch!)
    // Tight intimate matchstick pool (carves warm golden pool out of dark room, NOT lighting the whole warehouse!)
    const baseIntensity = this.shielded ? 4.8 : 15.5;
    this.light.intensity =
      baseIntensity * lifeScale * (0.92 + flicker * 0.1) * (1 - this.windStress * 0.25) * (1 + this.ignitionCharge * 0.65);
    this.light.distance = this.shielded ? 4.2 : 6.4;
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

  dispose(): void {
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
