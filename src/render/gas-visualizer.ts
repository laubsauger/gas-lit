import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  cos,
  float,
  fract,
  length,
  max,
  mix,
  sin,
  smoothstep,
  texture,
  time,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import type { FluidSolver } from '../sim/fluid-solver';

interface BlastLightSlot {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  peakIntensity: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: MeshBasicNodeMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface FireballPuff {
  mesh: THREE.Mesh;
  mat: MeshStandardNodeMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  baseScale: number;
}

/**
 * Pure Three.js WebGPU TSL volumetric visualizer & Closed-Room Fog-of-War:
 *  - Closed-room shroud plane hides unopened rooms in pure darkness until a door swings open!
 *  - Sniff Scan (`Space`) strictly multiplies by open-air room visibility (NO sniffing through closed doors!)
 *  - Subtle optical shimmer revealed only near the player's lit matchstick (no ugly green fog!)
 *  - True 3D expanding fireball/smoke puff clusters + floor shockwave ring on detonation
 */
export class GasVisualizer {
  readonly group = new THREE.Group();
  private readonly layers: THREE.Mesh[] = [];
  private readonly materials: MeshBasicNodeMaterial[] = [];
  private readonly planeGeo: THREE.PlaneGeometry;
  private readonly shroudMesh: THREE.Mesh;
  private readonly shroudMat: MeshBasicNodeMaterial;

  private readonly scanCenterU = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly scanRadiusU = uniform(0);
  private readonly scanStrengthU = uniform(0);
  private readonly torchUvU = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly torchLitU = uniform(1);

  private readonly blastLights: BlastLightSlot[] = [];
  private nextBlastLight = 0;

  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly ringGeo: THREE.RingGeometry;
  private nextRing = 0;

  private readonly fireballs: FireballPuff[] = [];
  private readonly puffGeo: THREE.IcosahedronGeometry;

  private scanTime = -1;
  private readonly worldWidth: number;
  private readonly worldDepth: number;

  constructor(fluid: FluidSolver) {
    this.worldWidth = fluid.worldWidth;
    this.worldDepth = fluid.worldDepth;
    this.planeGeo = new THREE.PlaneGeometry(fluid.worldWidth, fluid.worldDepth);

    const heights = [0.22, 0.65];
    const layerOpacityScales = [0.94, 0.64];

    for (let i = 0; i < heights.length; i++) {
      const mat = this.createLayerMaterial(fluid, i, layerOpacityScales[i]);
      this.materials.push(mat);

      const mesh = new THREE.Mesh(this.planeGeo, mat);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.position.y = heights[i];
      mesh.renderOrder = 10 + i;
      this.layers.push(mesh);
      this.group.add(mesh);
    }

    // Closed-Room Fog-of-War Shroud right above wall tops: 100% OPAQUE pitch black over unopened rooms!
    this.shroudMat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sUv = uv();
    const visSample = texture(fluid.visTexture, sUv).r;
    const shroudAlpha = float(1.0).sub(smoothstep(0.06, 0.72, visSample));
    this.shroudMat.colorNode = vec3(0.012, 0.015, 0.024);
    this.shroudMat.opacityNode = shroudAlpha;

    this.shroudMesh = new THREE.Mesh(this.planeGeo, this.shroudMat);
    this.shroudMesh.rotation.x = -Math.PI * 0.5;
    this.shroudMesh.position.y = 2.52;
    this.shroudMesh.renderOrder = 22;
    this.group.add(this.shroudMesh);

    // 3 pooled dynamic blast lights
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xff7820, 0, 16, 1.4);
      light.position.set(0, 1.8, 0);
      this.group.add(light);
      this.blastLights.push({ light, life: 0, maxLife: 0.55, peakIntensity: 36 });
    }

    // 3 expanding floor shockwave rings
    this.ringGeo = new THREE.RingGeometry(0.78, 1.0, 40);
    for (let i = 0; i < 3; i++) {
      const mat = new MeshBasicNodeMaterial({
        color: 0xffcf6e,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.position.y = 0.08;
      mesh.visible = false;
      mesh.renderOrder = 14;
      this.group.add(mesh);
      this.shockwaves.push({ mesh, mat, life: 0, maxLife: 0.38, maxRadius: 4.8 });
    }

    // True 3D volumetric blast fireball cluster pool (no more flat 2D pancake explosions!)
    this.puffGeo = new THREE.IcosahedronGeometry(0.55, 2);
    for (let i = 0; i < 14; i++) {
      const mat = new MeshStandardNodeMaterial({
        color: 0xff8c1a,
        emissive: 0xff5a00,
        emissiveIntensity: 3.5,
        roughness: 0.85,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.group.add(mesh);
      this.fireballs.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6, baseScale: 1 });
    }
  }

  private createLayerMaterial(
    fluid: FluidSolver,
    layerIndex: number,
    opacityScale: number,
  ): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const baseUv = uv();
    const layerShift = float(layerIndex).mul(0.007);

    // Strictly mask by open-air room visibility (NO sniffing or peeking through closed doors!)
    const vis = smoothstep(0.05, 0.45, texture(fluid.visTexture, baseUv).r);

    const velSample = texture(fluid.velTexture, baseUv);
    const velDir = velSample.xy.sub(vec2(0.5, 0.5)).mul(2.0);

    const swirlX = sin(baseUv.y.mul(26.0).add(time.mul(2.4)).add(float(layerIndex).mul(1.7))).mul(0.004);
    const swirlY = cos(baseUv.x.mul(22.0).sub(time.mul(2.1)).add(float(layerIndex).mul(2.3))).mul(0.004);
    const sampleUv = clamp(
      baseUv.add(vec2(swirlX, swirlY)).sub(velDir.mul(layerShift)),
      vec2(0.005, 0.005),
      vec2(0.995, 0.995),
    );

    const field = texture(fluid.fieldTexture, sampleUv);
    const fuel = field.r;
    const fire = field.g;
    const smoke = field.b;
    const goreMist = field.a;

    // 1. Torch-local optical shimmer: faint backlit refraction ripples ONLY inside matchlight radius!
    const toTorch = baseUv.sub(this.torchUvU);
    const torchDist = length(vec2(toTorch.x.mul(1.5), toTorch.y));
    const inTorchLight = smoothstep(0.28, 0.04, torchDist).mul(this.torchLitU);

    const rippleBand = sin(baseUv.x.mul(68.0).add(time.mul(5.2)).add(fuel.mul(14.0)))
      .mul(cos(baseUv.y.mul(58.0).sub(time.mul(4.4)).add(velDir.x.mul(6.0))))
      .mul(0.5)
      .add(0.5);
    const shimmerAlpha = smoothstep(0.28, 0.85, fuel).mul(inTorchLight).mul(0.16).mul(rippleBand);
    const shimmerColor = mix(vec3(0.65, 0.85, 0.95), vec3(1.0, 0.82, 0.45), smoothstep(0.35, 0.8, fuel));

    // 2. Active Sniff / Scan sonar wave: crisp ink-sharp topographic danger lines, STRICTLY masked by vis!
    const deltaUv = baseUv.sub(this.scanCenterU);
    const distMetric = length(vec2(deltaUv.x.mul(1.5), deltaUv.y));
    const ringBand = smoothstep(0.045, 0.0, abs(distMetric.sub(this.scanRadiusU)));
    const insideWave = smoothstep(this.scanRadiusU.add(0.02), this.scanRadiusU.sub(0.05), distMetric);
    const scanMask = insideWave.mul(this.scanStrengthU).mul(vis);

    const contourLine = smoothstep(0.84, 0.96, fract(fuel.mul(7.5)));
    const scanFuelVis = smoothstep(0.16, 0.42, fuel).mul(scanMask);
    const scanLowCol = vec3(0.12, 0.88, 0.94);
    const scanMidCol = vec3(1.0, 0.78, 0.12);
    const scanDangerCol = vec3(1.0, 0.16, 0.32);
    const scanBase = mix(scanLowCol, scanMidCol, smoothstep(0.24, 0.48, fuel));
    const scanColor = mix(scanBase, scanDangerCol, smoothstep(0.46, 0.74, fuel))
      .add(vec3(0.65, 0.65, 0.65).mul(contourLine));
    const sonarRingColor = vec3(0.24, 0.98, 0.94).mul(ringBand).mul(this.scanStrengthU).mul(vis).mul(0.9);

    // 3. Fluid fireball & smoke (only visible inside open rooms!)
    const fireMask = smoothstep(0.16, 0.76, fire).mul(vis);
    const fireEdge = mix(vec3(0.94, 0.16, 0.02), vec3(1.0, 0.6, 0.1), smoothstep(0.18, 0.52, fire));
    const fireCore = mix(fireEdge, vec3(2.3, 2.0, 1.4), smoothstep(0.55, 0.92, fire));

    const smokeMask = smoothstep(0.16, 0.86, smoke).mul(vis);
    const smokeCol = mix(vec3(0.08, 0.09, 0.12), vec3(0.32, 0.22, 0.16), fireMask);

    const goreMask = smoothstep(0.14, 0.72, goreMist).mul(vis);
    const goreCol = vec3(0.72, 0.04, 0.08);

    const col1 = mix(shimmerColor, scanColor, clamp(scanFuelVis.mul(1.4), 0.0, 1.0));
    const col2 = mix(col1, smokeCol, clamp(smokeMask.mul(0.86), 0.0, 1.0));
    const col3 = mix(col2, goreCol, clamp(goreMask.mul(0.8), 0.0, 1.0));
    const col4 = mix(col3, fireCore, clamp(fireMask.mul(1.25), 0.0, 1.0));
    const col = col4.add(sonarRingColor);

    const alphaBase = max(
      max(shimmerAlpha.mul(vis), scanFuelVis.mul(0.68)),
      max(
        max(smokeMask.mul(0.68), goreMask.mul(0.58)),
        max(fireMask.mul(0.98), ringBand.mul(this.scanStrengthU).mul(vis).mul(0.65)),
      ),
    );

    mat.colorNode = col;
    mat.opacityNode = clamp(alphaBase.mul(opacityScale), 0.0, 0.96);
    return mat;
  }

  setTorchPosition(worldX: number, worldZ: number, lit: boolean): void {
    const u = THREE.MathUtils.clamp((worldX + this.worldWidth * 0.5) / this.worldWidth, 0, 1);
    const v = THREE.MathUtils.clamp(1 - (worldZ + this.worldDepth * 0.5) / this.worldDepth, 0, 1);
    this.torchUvU.value.set(u, v);
    this.torchLitU.value = lit ? 1.0 : 0.0;
  }

  triggerScanPulse(worldX: number, worldZ: number): void {
    const u = THREE.MathUtils.clamp((worldX + this.worldWidth * 0.5) / this.worldWidth, 0, 1);
    const v = THREE.MathUtils.clamp(1 - (worldZ + this.worldDepth * 0.5) / this.worldDepth, 0, 1);
    this.scanCenterU.value.set(u, v);
    this.scanTime = 0;
  }

  spawnBlastVisuals(x: number, z: number, intensity: number): void {
    const slot = this.blastLights[this.nextBlastLight];
    this.nextBlastLight = (this.nextBlastLight + 1) % this.blastLights.length;
    slot.light.position.set(x, 1.9, z);
    slot.maxLife = 0.55;
    slot.life = slot.maxLife;
    slot.peakIntensity = Math.min(40, 20 + intensity * 1.6);
    slot.light.intensity = slot.peakIntensity;

    const ring = this.shockwaves[this.nextRing];
    this.nextRing = (this.nextRing + 1) % this.shockwaves.length;
    ring.mesh.position.set(x, 0.09, z);
    ring.mesh.scale.setScalar(0.35);
    ring.mesh.visible = true;
    ring.maxLife = 0.36;
    ring.life = ring.maxLife;
    ring.maxRadius = Math.min(5.2, 2.5 + intensity * 0.18);

    // Spawn true 3D volumetric rising fireball/billow cluster!
    for (let i = 0; i < this.fireballs.length; i++) {
      const f = this.fireballs[i];
      const ang = (i / this.fireballs.length) * Math.PI * 2 + (i % 3) * 0.4;
      const radial = i < 4 ? 0.35 : 0.8 + (i % 4) * 0.35;
      f.mesh.position.set(x + Math.cos(ang) * radial * 0.4, 0.45 + (i % 3) * 0.2, z + Math.sin(ang) * radial * 0.4);
      f.vx = Math.cos(ang) * (1.8 + (i % 4) * 1.1);
      f.vy = 1.6 + (i % 5) * 0.7;
      f.vz = Math.sin(ang) * (1.8 + (i % 4) * 1.1);
      f.maxLife = 0.52 + (i % 4) * 0.14;
      f.life = f.maxLife;
      f.baseScale = i < 4 ? 1.35 : 0.75 + (i % 3) * 0.3;
      f.mesh.visible = true;
    }
  }

  update(realDt: number): number {
    let scanPulseStrength = 0;
    if (this.scanTime >= 0) {
      this.scanTime += realDt;
      const duration = 2.6;
      if (this.scanTime >= duration) {
        this.scanTime = -1;
        this.scanRadiusU.value = 0;
        this.scanStrengthU.value = 0;
      } else {
        const t = this.scanTime / duration;
        this.scanRadiusU.value = Math.min(1.15, t * 1.55);
        const fade = t < 0.1 ? t / 0.1 : 1 - Math.pow((t - 0.1) / 0.9, 1.4);
        scanPulseStrength = Math.max(0, fade);
        this.scanStrengthU.value = scanPulseStrength;
      }
    }

    for (const slot of this.blastLights) {
      if (slot.life > 0) {
        slot.life = Math.max(0, slot.life - realDt);
        const k = slot.life / slot.maxLife;
        slot.light.intensity = slot.peakIntensity * k * k;
      }
    }

    for (const ring of this.shockwaves) {
      if (ring.life > 0) {
        ring.life = Math.max(0, ring.life - realDt);
        const progress = 1 - ring.life / ring.maxLife;
        const ease = 1 - Math.pow(1 - progress, 3);
        ring.mesh.scale.setScalar(0.35 + ease * ring.maxRadius);
        ring.mat.opacity = (1 - progress) * 0.88;
        if (ring.life <= 0) ring.mesh.visible = false;
      }
    }

    for (const f of this.fireballs) {
      if (f.life > 0) {
        f.life = Math.max(0, f.life - realDt);
        const p = 1 - f.life / f.maxLife;
        f.mesh.position.x += f.vx * realDt * (1 - p * 0.7);
        f.mesh.position.y += f.vy * realDt;
        f.mesh.position.z += f.vz * realDt * (1 - p * 0.7);
        f.mesh.rotation.y += realDt * 2.5;
        f.mesh.rotation.x += realDt * 1.8;

        const grow = f.baseScale * (0.45 + Math.sin(Math.min(1, p * 1.4) * Math.PI * 0.5) * 1.55);
        f.mesh.scale.setScalar(grow);

        // Transition hot white-orange fireball -> billowing dark soot smoke as it cools!
        if (p < 0.35) {
          f.mat.color.setHex(0xffd066);
          f.mat.emissive.setHex(0xff6b00);
          f.mat.emissiveIntensity = 4.2 * (1 - p * 2.2);
          f.mat.opacity = 0.95;
        } else {
          f.mat.color.setHex(0x1f1d22);
          f.mat.emissive.setHex(0x521808);
          f.mat.emissiveIntensity = Math.max(0, (0.6 - p) * 2.0);
          f.mat.opacity = Math.max(0, (1 - p) * 1.15);
        }

        if (f.life <= 0) f.mesh.visible = false;
      }
    }

    return scanPulseStrength;
  }

  setPrewarmVisibility(visible: boolean): void {
    for (const r of this.shockwaves) {
      r.mesh.visible = visible;
      if (visible) {
        r.mesh.scale.setScalar(0.001);
        r.mat.opacity = 0.01;
      }
    }
    for (const f of this.fireballs) {
      f.mesh.visible = visible;
      if (visible) {
        f.mesh.scale.setScalar(0.001);
        f.mat.opacity = 0.01;
      }
    }
  }

  dispose(): void {
    this.planeGeo.dispose();
    this.ringGeo.dispose();
    this.puffGeo.dispose();
    this.shroudMat.dispose();
    for (const m of this.materials) m.dispose();
    for (const r of this.shockwaves) r.mat.dispose();
    for (const f of this.fireballs) f.mat.dispose();
  }
}
