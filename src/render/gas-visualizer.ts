import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  length,
  max,
  mix,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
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
  mat: MeshBasicNodeMaterial;
  ageU: { value: number };
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  baseScale: number;
}

/**
 * Pure Three.js WebGPU TSL volumetric visualizer:
 *  - Subtle optical shimmer revealed only near the player's lit matchstick (no magic floor radar!)
 *  - True 3D expanding fireball/smoke puff clusters + floor shockwave ring on detonation
 */
export class GasVisualizer {
  readonly group = new THREE.Group();
  private readonly layers: THREE.Mesh[] = [];
  private readonly materials: MeshBasicNodeMaterial[] = [];
  private readonly planeGeo: THREE.PlaneGeometry;

  private readonly torchUvU = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly torchLitU = uniform(1);

  private readonly blastLights: BlastLightSlot[] = [];
  private nextBlastLight = 0;

  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly ringGeo: THREE.RingGeometry;
  private nextRing = 0;

  private readonly fireballs: FireballPuff[] = [];
  private readonly puffGeo: THREE.SphereGeometry;

  private readonly worldWidth: number;
  private readonly worldDepth: number;

  constructor(fluid: FluidSolver) {
    this.worldWidth = fluid.worldWidth;
    this.worldDepth = fluid.worldDepth;
    this.planeGeo = new THREE.PlaneGeometry(fluid.worldWidth, fluid.worldDepth);

    const heights = [0.06, 0.58];
    const layerOpacityScales = [0.92, 0.64];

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

    // True 3D TSL Volumetric Billowing Fireball + Soot Smoke Plumes (zero flat faceted balls!)
    this.puffGeo = new THREE.SphereGeometry(0.42, 24, 18);
    for (let i = 0; i < 20; i++) {
      const { mat, ageU } = this.createFireballTslMaterial(i * 1.73 + 0.5);
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.group.add(mesh);
      this.fireballs.push({ mesh, mat, ageU, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.4, baseScale: 1 });
    }
  }

  private createFireballTslMaterial(seedVal: number): { mat: MeshBasicNodeMaterial; ageU: { value: number } } {
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    const ageU = uniform(0);

    const seed = float(seedVal);
    // Multi-octave 3D turbulent billowing cauliflower displacement along surface normal!
    const p = positionLocal.mul(4.2).add(vec3(seed, time.mul(-1.8), seed.mul(1.7)));
    const w1 = sin(p.x).mul(cos(p.y)).mul(sin(p.z));
    const p2 = positionLocal.mul(8.6).add(vec3(time.mul(2.4), seed.mul(2.3), time.mul(-2.1)));
    const w2 = cos(p2.x.add(p2.y)).mul(sin(p2.z.sub(p2.x)));
    const turb = w1.mul(0.65).add(w2.mul(0.35)); // ~[-1, 1]
    const disp = turb.mul(0.14);
    mat.positionNode = positionLocal.add(normalLocal.mul(disp));

    // Soft volumetric fresnel core (0 alpha at hard silhouette rim -> zero circle outlines!)
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const softEdge = pow(ndv, float(1.45));

    // Dynamic heat drops smoothly from white-gold core -> fiery orange -> dark charcoal soot smoke!
    const heatNoise = clamp(ndv.mul(0.75).add(turb.mul(0.38)).add(0.25), 0.0, 1.0);
    const heat = clamp(heatNoise.sub(ageU.mul(0.95)).mul(1.75), 0.0, 1.0);

    const sootCol = vec3(0.08, 0.07, 0.09);
    const emberCol = vec3(0.85, 0.16, 0.02);
    const flameCol = vec3(1.55, 0.52, 0.05);
    const coreCol = vec3(2.15, 1.82, 0.95);

    const c1 = mix(sootCol, emberCol, smoothstep(float(0.08), float(0.36), heat));
    const c2 = mix(c1, flameCol, smoothstep(float(0.34), float(0.68), heat));
    const finalCol = mix(c2, coreCol, smoothstep(float(0.68), float(0.96), heat));

    // Dissolve organically at end of life via turbulent noise threshold
    const lifeFade = float(1.0).sub(smoothstep(float(0.55), float(1.0), ageU));
    const smokeClump = smoothstep(float(-0.45), float(0.45), turb.add(lifeFade.mul(0.85)));
    mat.colorNode = finalCol;
    mat.opacityNode = clamp(softEdge.mul(smokeClump).mul(lifeFade).mul(0.92), 0.0, 0.92);
    return { mat, ageU };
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
    // PlaneGeometry (-PI/2 X) maps uv.y=1 to -Z (north) and uv.y=0 to +Z (south),
    // while WebGPU DataTexture (flipY=false) maps row 0 (-Z north) to v=0 and row N (+Z south) to v=1.
    // Flipping v into gridUv aligns all fluid, velocity, and room-visibility textures 1:1 with world XZ!
    const gridUv = vec2(baseUv.x, float(1.0).sub(baseUv.y));
    const layerShift = float(layerIndex).mul(0.007);

    // Strictly mask by open-air room visibility (NO sniffing or peeking through closed doors!)
    const vis = smoothstep(float(0.05), float(0.45), texture(fluid.visTexture, gridUv).r);

    const velSample = texture(fluid.velTexture, gridUv);
    const velDir = velSample.xy.sub(vec2(0.5, 0.5)).mul(2.0);

    const swirlX = sin(gridUv.y.mul(26.0).add(time.mul(2.4)).add(float(layerIndex).mul(1.7))).mul(0.004);
    const swirlY = cos(gridUv.x.mul(22.0).sub(time.mul(2.1)).add(float(layerIndex).mul(2.3))).mul(0.004);
    const sampleGridUv = clamp(
      gridUv.add(vec2(swirlX, swirlY)).sub(velDir.mul(layerShift)),
      vec2(0.005, 0.005),
      vec2(0.995, 0.995),
    );

    const field = texture(fluid.fieldTexture, sampleGridUv);
    const fuel = field.r;
    const fire = field.g;
    const smoke = field.b;
    const goreMist = field.a;

    // 1. Torch-local optical shimmer: faint backlit refraction ripples ONLY inside matchlight radius!
    const toTorch = baseUv.sub(this.torchUvU);
    const torchDist = length(vec2(toTorch.x.mul(1.5), toTorch.y));
    const inTorchLight = float(1.0).sub(smoothstep(float(0.04), float(0.28), torchDist)).mul(this.torchLitU);

    const rippleBand = sin(baseUv.x.mul(68.0).add(time.mul(5.2)).add(fuel.mul(14.0)))
      .mul(cos(baseUv.y.mul(58.0).sub(time.mul(4.4)).add(velDir.x.mul(6.0))))
      .mul(0.5)
      .add(0.5);
    const shimmerAlpha = smoothstep(float(0.26), float(0.82), fuel).mul(inTorchLight).mul(0.18).mul(rippleBand);
    const shimmerColor = mix(vec3(0.75, 0.88, 0.96), vec3(1.0, 0.78, 0.36), smoothstep(float(0.32), float(0.78), fuel));

    // 2. Fluid fireball, smoke & crimson mist (strictly inside open rooms, 1:1 Z-aligned!)
    const fireMask = smoothstep(float(0.16), float(0.76), fire).mul(vis);
    const fireEdge = mix(vec3(0.94, 0.16, 0.02), vec3(1.0, 0.6, 0.1), smoothstep(float(0.18), float(0.52), fire));
    const fireCore = mix(fireEdge, vec3(2.3, 2.0, 1.4), smoothstep(float(0.55), float(0.92), fire));

    const smokeMask = smoothstep(float(0.16), float(0.86), smoke).mul(vis);
    const smokeCol = mix(vec3(0.08, 0.09, 0.12), vec3(0.32, 0.22, 0.16), fireMask);

    const goreMask = smoothstep(float(0.14), float(0.72), goreMist).mul(vis);
    const goreCol = vec3(0.72, 0.04, 0.08);

    const col1 = mix(shimmerColor, smokeCol, clamp(smokeMask.mul(0.86), 0.0, 1.0));
    const col2 = mix(col1, goreCol, clamp(goreMask.mul(0.8), 0.0, 1.0));
    const col = mix(col2, fireCore, clamp(fireMask.mul(1.25), 0.0, 1.0));

    const alphaBase = max(
      shimmerAlpha.mul(vis),
      max(max(smokeMask.mul(0.68), goreMask.mul(0.58)), fireMask.mul(0.98)),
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

  spawnBlastVisuals(x: number, z: number, intensity: number): void {
    const slot = this.blastLights[this.nextBlastLight];
    this.nextBlastLight = (this.nextBlastLight + 1) % this.blastLights.length;
    slot.light.position.set(x, 1.9, z);
    slot.maxLife = 1.05;
    slot.life = slot.maxLife;
    slot.peakIntensity = Math.min(48, 26 + intensity * 1.8);
    slot.light.intensity = slot.peakIntensity;

    const ring = this.shockwaves[this.nextRing];
    this.nextRing = (this.nextRing + 1) % this.shockwaves.length;
    ring.mesh.position.set(x, 0.09, z);
    ring.mesh.scale.setScalar(0.35);
    ring.mesh.visible = true;
    ring.maxLife = 0.58;
    ring.life = ring.maxLife;
    ring.maxRadius = Math.min(5.6, 2.8 + intensity * 0.2);

    // Spawn layered Concept-B billowing rolling fireball -> thick rising soot smoke plume (room-scaled!)
    for (let i = 0; i < this.fireballs.length; i++) {
      const f = this.fireballs[i];
      const ang = (i / this.fireballs.length) * Math.PI * 2 + (i % 3) * 0.45;
      const radial = i < 6 ? 0.28 : 0.65 + (i % 4) * 0.28;
      f.mesh.position.set(x + Math.cos(ang) * radial, 0.38 + (i % 4) * 0.22, z + Math.sin(ang) * radial);
      f.vx = Math.cos(ang) * (1.8 + (i % 5) * 0.85);
      f.vy = 1.45 + (i % 5) * 0.55;
      f.vz = Math.sin(ang) * (1.8 + (i % 5) * 0.85);
      f.maxLife = 1.1 + (i % 5) * 0.18;
      f.life = f.maxLife;
      f.baseScale = i < 6 ? 1.15 : 0.68 + (i % 4) * 0.22;
      f.ageU.value = 0;
      f.mesh.visible = true;
    }
  }

  update(simDt: number): void {
    for (const slot of this.blastLights) {
      if (slot.life > 0) {
        slot.life = Math.max(0, slot.life - simDt);
        const k = slot.life / slot.maxLife;
        slot.light.intensity = slot.peakIntensity * k * k;
      }
    }

    for (const ring of this.shockwaves) {
      if (ring.life > 0) {
        ring.life = Math.max(0, ring.life - simDt);
        const progress = 1 - ring.life / ring.maxLife;
        const ease = 1 - Math.pow(1 - progress, 3);
        ring.mesh.scale.setScalar(0.35 + ease * ring.maxRadius);
        ring.mat.opacity = (1 - progress) * 0.88;
        if (ring.life <= 0) ring.mesh.visible = false;
      }
    }

    for (const f of this.fireballs) {
      if (f.life > 0) {
        f.life = Math.max(0, f.life - simDt);
        const p = 1 - f.life / f.maxLife;
        const drag = Math.max(0.18, 1 - p * 0.82);
        f.mesh.position.x += f.vx * simDt * drag;
        f.mesh.position.y += f.vy * simDt * (0.45 + 0.55 * drag);
        f.mesh.position.z += f.vz * simDt * drag;
        f.mesh.rotation.y += simDt * 2.2;
        f.mesh.rotation.x += simDt * 1.5;

        const grow = f.baseScale * (0.45 + Math.sin(Math.min(1, p * 1.35) * Math.PI * 0.5) * 1.35);
        f.mesh.scale.setScalar(grow);
        f.ageU.value = p;

        if (f.life <= 0) f.mesh.visible = false;
      }
    }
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
        f.ageU.value = 0.5;
      }
    }
  }

  dispose(): void {
    this.planeGeo.dispose();
    this.ringGeo.dispose();
    this.puffGeo.dispose();
    for (const m of this.materials) m.dispose();
    for (const r of this.shockwaves) r.mat.dispose();
    for (const f of this.fireballs) f.mat.dispose();
  }
}
