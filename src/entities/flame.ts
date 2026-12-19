import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { FluidProbeResult } from '../core/types';
import type { FluidSolver } from '../sim/fluid-solver';

export interface FlameUpdateResult {
  lit: boolean;
  blewOut: boolean;
  burnedOut: boolean;
  ignitedGas: boolean;
  lelRatio: number;
  windStress: number;
}

/**
 * Bidirectional matchstick / open flame coupled to the 2D fluid solver:
 *  - Injects heat & gentle thermal updraft into the fluid grid
 *  - Reads fluid velocity (bends flame, blows out in strong gusts or wild arm whips)
 *  - Shifts to a Davy-safety-lamp eerie electric blue halo as fuel nears LEL!
 */
export class FlameEntity {
  readonly group = new THREE.Group();
  readonly light: THREE.PointLight;

  private readonly outerMesh: THREE.Mesh;
  private readonly innerMesh: THREE.Mesh;
  private readonly haloMesh: THREE.Mesh;
  private readonly outerMat: MeshStandardNodeMaterial;
  private readonly innerMat: MeshStandardNodeMaterial;
  private readonly haloMat: MeshStandardNodeMaterial;
  private readonly stickMesh: THREE.Mesh;

  lit = true;
  shielded = false;
  burnRemainingSec = 18;
  maxBurnSec = 18;
  windStress = 0;

  private readonly worldPos = new THREE.Vector3();
  private readonly ownedGeo: THREE.BufferGeometry[] = [];
  private readonly ownedMat: THREE.Material[] = [];

  constructor(castShadow = true) {
    const stickGeo = new THREE.CylinderGeometry(0.018, 0.02, 0.42, 6);
    const stickMat = new MeshStandardNodeMaterial({ color: 0xc99c62, roughness: 0.85 });
    this.stickMesh = new THREE.Mesh(stickGeo, stickMat);
    this.stickMesh.rotation.x = Math.PI * 0.44;
    this.stickMesh.position.set(0, 0.06, 0.22);
    this.group.add(this.stickMesh);

    const headGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const headMat = new MeshStandardNodeMaterial({ color: 0xc22727, roughness: 0.65 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(0, 0.11, 0.42);
    this.group.add(head);

    this.outerMat = new MeshStandardNodeMaterial({
      color: 0xff9f1c,
      emissive: 0xff5a00,
      emissiveIntensity: 3.4,
      roughness: 0.15,
      transparent: true,
      opacity: 0.94,
    });
    const outerGeo = new THREE.ConeGeometry(0.085, 0.28, 10);
    outerGeo.translate(0, 0.12, 0);
    this.outerMesh = new THREE.Mesh(outerGeo, this.outerMat);
    this.outerMesh.position.set(0, 0.12, 0.42);
    this.group.add(this.outerMesh);

    this.innerMat = new MeshStandardNodeMaterial({
      color: 0xfff8d6,
      emissive: 0xffdf73,
      emissiveIntensity: 4.5,
      roughness: 0.1,
    });
    const innerGeo = new THREE.ConeGeometry(0.044, 0.16, 8);
    innerGeo.translate(0, 0.07, 0);
    this.innerMesh = new THREE.Mesh(innerGeo, this.innerMat);
    this.innerMesh.position.set(0, 0.12, 0.42);
    this.group.add(this.innerMesh);

    // Davy-safety-lamp blue halo telegraphing invisible gasoline vapor!
    this.haloMat = new MeshStandardNodeMaterial({
      color: 0x2ec4ff,
      emissive: 0x18a0ff,
      emissiveIntensity: 4.2,
      transparent: true,
      opacity: 0,
      roughness: 0.2,
    });
    const haloGeo = new THREE.ConeGeometry(0.14, 0.44, 10);
    haloGeo.translate(0, 0.18, 0);
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.position.set(0, 0.12, 0.42);
    this.group.add(this.haloMesh);

    this.light = new THREE.PointLight(0xff9b3d, 14, 13.5, 1.55);
    this.light.position.set(0, 0.42, 0.42);
    this.light.castShadow = castShadow;
    if (castShadow) {
      this.light.shadow.mapSize.set(1024, 1024);
      this.light.shadow.bias = -0.0015;
      this.light.shadow.camera.near = 0.25;
      this.light.shadow.camera.far = 14;
    }
    this.group.add(this.light);

    this.ownedGeo.push(stickGeo, headGeo, outerGeo, innerGeo, haloGeo);
    this.ownedMat.push(stickMat, headMat, this.outerMat, this.innerMat, this.haloMat);
  }

  strike(burnSec = 18): void {
    this.lit = true;
    this.maxBurnSec = burnSec;
    this.burnRemainingSec = burnSec;
    this.windStress = 0;
  }

  extinguish(): void {
    this.lit = false;
    this.windStress = 0;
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
        lelRatio: probe.lelRatio,
        windStress: 0,
      };
    }

    // Burn down slowly (shielding slightly conserves match against drafts)
    this.burnRemainingSec = Math.max(0, this.burnRemainingSec - dt);
    if (this.burnRemainingSec <= 0) {
      this.extinguish();
      return {
        lit: false,
        blewOut: false,
        burnedOut: true,
        ignitedGas: false,
        lelRatio: probe.lelRatio,
        windStress: 0,
      };
    }

    // Wind / fast arm-whip blowout check
    const shieldFactor = this.shielded ? 0.35 : 1.0;
    const effectiveWind = (probe.speed + handSpeed * 0.42) * shieldFactor;
    if (effectiveWind > 7.8) {
      this.windStress = Math.min(1.0, this.windStress + (effectiveWind - 7.4) * dt * 0.65);
    } else {
      this.windStress = Math.max(0, this.windStress - dt * 1.4);
    }

    if (this.windStress >= 1.0) {
      this.extinguish();
      return {
        lit: false,
        blewOut: true,
        burnedOut: false,
        ignitedGas: false,
        lelRatio: probe.lelRatio,
        windStress: 1,
      };
    }

    // Inject heat into fluid grid (if inside flammable concentration -> KABOOM!)
    const heatRadius = this.shielded ? 0.42 : 0.64;
    const heatStrength = this.shielded ? 0.8 : 1.28;
    let ignitedGas = false;
    if (probe.inFlammableWindow) {
      ignitedGas = true;
      fluid.injectHeat(
        tip.x,
        tip.z,
        heatRadius + 0.35,
        2.1,
        ownerName,
        `${ownerName} waved an open match straight into gasoline vapor`,
      );
    } else {
      fluid.injectHeat(tip.x, tip.z, heatRadius, heatStrength * dt * 3.5, ownerName);
    }

    // Visual flame animation + Davy safety-lamp blue halo telegraph!
    const lifeScale = 0.52 + 0.48 * Math.min(1, this.burnRemainingSec / 4);
    const flicker = 1 + Math.sin(elapsed * 34 + tip.x * 3) * 0.1 + Math.cos(elapsed * 51) * 0.06;
    const gasExcite = THREE.MathUtils.clamp((probe.lelRatio - 0.35) / 0.65, 0, 1);

    this.outerMesh.visible = true;
    this.innerMesh.visible = true;
    this.outerMesh.scale.set(
      lifeScale * (1 - this.windStress * 0.25),
      lifeScale * flicker * (1 + gasExcite * 0.65),
      lifeScale * (1 - this.windStress * 0.25),
    );
    this.innerMesh.scale.copy(this.outerMesh.scale);

    // Bend flame along local airflow vector
    const bendX = THREE.MathUtils.clamp(probe.vx * 0.08, -0.55, 0.55);
    const bendZ = THREE.MathUtils.clamp(probe.vz * 0.08, -0.55, 0.55);
    this.outerMesh.rotation.set(bendZ, 0, -bendX);
    this.innerMesh.rotation.copy(this.outerMesh.rotation);
    this.haloMesh.rotation.copy(this.outerMesh.rotation);

    // Electric blue warning halo grows cleanly from 40% -> 100% LEL
    this.haloMesh.visible = gasExcite > 0.05;
    this.haloMat.opacity = gasExcite * 0.78;
    this.haloMesh.scale.set(
      0.85 + gasExcite * 0.55,
      0.9 + gasExcite * 1.15 * flicker,
      0.85 + gasExcite * 0.55,
    );

    // Dynamic shadow-casting torchlight (shrinks when cupped/shielded, shifts blue-white near LEL!)
    const baseIntensity = this.shielded ? 7.2 : 15.5;
    this.light.intensity = baseIntensity * lifeScale * (0.9 + flicker * 0.12) * (1 - this.windStress * 0.3);
    this.light.distance = this.shielded ? 8.2 : 14.5;
    this.light.color.setRGB(
      1.0 - gasExcite * 0.45,
      0.62 + gasExcite * 0.22,
      0.24 + gasExcite * 0.74,
    );

    return {
      lit: true,
      blewOut: false,
      burnedOut: false,
      ignitedGas,
      lelRatio: probe.lelRatio,
      windStress: this.windStress,
    };
  }

  dispose(): void {
    for (const g of this.ownedGeo) g.dispose();
    for (const m of this.ownedMat) m.dispose();
  }
}
