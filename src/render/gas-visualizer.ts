import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  instanceIndex,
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

interface BlastPuff {
  active: boolean;
  isFire: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
  maxLife: number;
  baseScale: number;
}

/**
 * High-contrast Concept-B WebGPU TSL volumetric explosion & fluid visualizer:
 *  - Subtle matchlight optical shimmer + floor fire/smoke/gore fluid layers
 *  - 2-draw-call InstancedMesh explosion system (ZERO 20-pipeline bloat!):
 *      1) Tight blazing orange-crimson cauliflower fire core with dark turbulent crevices
 *      2) Thick billowing charcoal-black soot smoke clouds lit underneath by orange blast rim glow
 */
export class GasVisualizer {
  readonly group = new THREE.Group();
  private readonly layers: THREE.Mesh[] = [];
  private readonly materials: MeshBasicNodeMaterial[] = [];
  private readonly planeGeo: THREE.PlaneGeometry;

  private readonly torchUvU = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly torchLitU = uniform(1);
  private readonly blastAgeU = uniform(0);

  private readonly blastLights: BlastLightSlot[] = [];
  private nextBlastLight = 0;

  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly ringGeo: THREE.RingGeometry;
  private nextRing = 0;

  private readonly puffGeo: THREE.SphereGeometry;
  private readonly fireInst: THREE.InstancedMesh;
  private readonly smokeInst: THREE.InstancedMesh;
  private readonly fireMat: MeshBasicNodeMaterial;
  private readonly smokeMat: MeshBasicNodeMaterial;
  private readonly firePuffs: BlastPuff[] = [];
  private readonly smokePuffs: BlastPuff[] = [];
  private readonly dummy = new THREE.Object3D();
  private activeBlastElapsed = 99;

  private readonly worldWidth: number;
  private readonly worldDepth: number;

  constructor(fluid: FluidSolver) {
    this.worldWidth = fluid.worldWidth;
    this.worldDepth = fluid.worldDepth;
    this.planeGeo = new THREE.PlaneGeometry(fluid.worldWidth, fluid.worldDepth);

    const heights = [0.06, 0.56];
    const layerOpacityScales = [0.78, 0.52];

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

    // 3 pooled dynamic fiery-orange blast lights (rich contrast without clipping floor tiles to flat cream!)
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xff5a08, 0, 10.5, 1.8);
      light.position.set(0, 1.55, 0);
      light.visible = false;
      this.group.add(light);
      this.blastLights.push({ light, life: 0, maxLife: 0.85, peakIntensity: 24 });
    }

    // 3 razor-thin subtle shockwave rings (tightly room-scaled, never chunky plastic circles!)
    this.ringGeo = new THREE.RingGeometry(0.95, 1.0, 36);
    for (let i = 0; i < 3; i++) {
      const mat = new MeshBasicNodeMaterial({
        color: 0xff8c24,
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
      this.shockwaves.push({ mesh, mat, life: 0, maxLife: 0.42, maxRadius: 4.8 });
    }

    // 2 shared InstancedMeshes (1 draw call for fire core, 1 draw call for dark billowing soot smoke!)
    this.puffGeo = new THREE.SphereGeometry(0.45, 20, 14);
    this.fireMat = this.createFireCoreMaterial();
    this.smokeMat = this.createSootSmokeMaterial();

    const fireCount = 10;
    const smokeCount = 16;

    this.fireInst = new THREE.InstancedMesh(this.puffGeo, this.fireMat, fireCount);
    this.fireInst.frustumCulled = false;
    this.fireInst.renderOrder = 16;
    this.group.add(this.fireInst);

    this.smokeInst = new THREE.InstancedMesh(this.puffGeo, this.smokeMat, smokeCount);
    this.smokeInst.frustumCulled = false;
    this.smokeInst.renderOrder = 15;
    this.group.add(this.smokeInst);

    for (let i = 0; i < fireCount; i++) {
      this.firePuffs.push({
        active: false,
        isFire: true,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        life: 0,
        maxLife: 0.8,
        baseScale: 1,
      });
    }
    for (let i = 0; i < smokeCount; i++) {
      this.smokePuffs.push({
        active: false,
        isFire: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        life: 0,
        maxLife: 1.8,
        baseScale: 1,
      });
    }
    this.hideAllPuffs();
  }

  /**
   * High-contrast Concept-B Blazing Fire Core:
   *  - Multi-octave cauliflower displacement
   *  - Saturated fiery crimson & roaring orange tongues carved by dark soot crevices (ZERO flat white blobs!)
   */
  private createFireCoreMaterial(): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    });

    const seed = float(instanceIndex).mul(2.17);
    const p1 = positionLocal.mul(4.8).add(vec3(seed, time.mul(-3.2), seed.mul(1.6)));
    const w1 = sin(p1.x).mul(cos(p1.y)).mul(sin(p1.z));
    const p2 = positionLocal.mul(10.2).add(vec3(time.mul(3.8), seed.mul(2.1), time.mul(-3.4)));
    const w2 = cos(p2.x.add(p2.y)).mul(sin(p2.z.sub(p2.x)));
    const turb = w1.mul(0.62).add(w2.mul(0.38)); // [-1..1]
    mat.positionNode = positionLocal.add(normalLocal.mul(turb.mul(0.18)));

    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const softEdge = pow(ndv, float(1.35));

    // Carve dark soot crevices directly inside the turbulent fireball folds for razor-rich contrast!
    const creviceHeat = clamp(ndv.mul(0.68).add(turb.mul(0.55)).add(0.12).sub(this.blastAgeU.mul(0.75)), 0.0, 1.0);

    const darkCrevice = vec3(0.06, 0.03, 0.03);
    const deepCrimson = vec3(0.95, 0.09, 0.01);
    const blazingOrange = vec3(1.55, 0.42, 0.03);
    const hotGold = vec3(1.95, 1.48, 0.55);

    const c1 = mix(darkCrevice, deepCrimson, smoothstep(float(0.14), float(0.42), creviceHeat));
    const c2 = mix(c1, blazingOrange, smoothstep(float(0.40), float(0.74), creviceHeat));
    const finalCol = mix(c2, hotGold, smoothstep(float(0.78), float(0.98), creviceHeat));

    const ageFade = float(1.0).sub(smoothstep(float(0.42), float(0.95), this.blastAgeU));
    const holeDissolve = smoothstep(float(-0.35), float(0.35), turb.add(ageFade.mul(0.9)));
    mat.colorNode = finalCol;
    mat.opacityNode = clamp(softEdge.mul(holeDissolve).mul(ageFade).mul(0.94), 0.0, 0.94);
    return mat;
  }

  /**
   * Thick Billowing Dark Charcoal Soot Smoke Plumes (Concept-B contrast framing!):
   *  - Dense dark soot clouds with hot orange fire-underlighting on their inner edges while the blast burns!
   */
  private createSootSmokeMaterial(): MeshBasicNodeMaterial {
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
    });

    const seed = float(instanceIndex).mul(3.11);
    const p1 = positionLocal.mul(3.8).add(vec3(seed, time.mul(-1.4), seed.mul(1.3)));
    const w1 = sin(p1.x).mul(cos(p1.y)).mul(sin(p1.z));
    const p2 = positionLocal.mul(8.0).add(vec3(time.mul(1.8), seed.mul(1.9), time.mul(-1.6)));
    const w2 = cos(p2.x.add(p2.y)).mul(sin(p2.z.sub(p2.x)));
    const turb = w1.mul(0.68).add(w2.mul(0.32));
    mat.positionNode = positionLocal.add(normalLocal.mul(turb.mul(0.19)));

    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const softEdge = pow(ndv, float(1.55));

    // Warm orange firelight bouncing onto the underside/rim of dark charcoal smoke during early blast!
    const underLit = clamp(float(1.0).sub(positionLocal.y.mul(1.6).add(0.45)), 0.0, 1.0);
    const fireGlowFade = float(1.0).sub(smoothstep(float(0.08), float(0.65), this.blastAgeU));
    const sootDark = vec3(0.045, 0.042, 0.052);
    const sootMid = vec3(0.12, 0.11, 0.125);
    const orangeBounce = vec3(1.15, 0.34, 0.05);

    const baseSmoke = mix(sootDark, sootMid, clamp(turb.mul(0.5).add(0.5), 0.0, 1.0));
    const finalCol = mix(baseSmoke, orangeBounce, underLit.mul(fireGlowFade).mul(0.68));

    const smokeFade = float(1.0).sub(smoothstep(float(0.62), float(1.0), this.blastAgeU));
    mat.colorNode = finalCol;
    mat.opacityNode = clamp(softEdge.mul(smokeFade).mul(0.86), 0.0, 0.86);
    return mat;
  }

  private hideAllPuffs(): void {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.firePuffs.length; i++) this.fireInst.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < this.smokePuffs.length; i++) this.smokeInst.setMatrixAt(i, this.dummy.matrix);
    this.fireInst.instanceMatrix.needsUpdate = true;
    this.smokeInst.instanceMatrix.needsUpdate = true;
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
    const gridUv = vec2(baseUv.x, float(1.0).sub(baseUv.y));
    const layerShift = float(layerIndex).mul(0.007);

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

    // 1. Subtle torch-local vapor shimmer
    const toTorch = baseUv.sub(this.torchUvU);
    const torchDist = length(vec2(toTorch.x.mul(1.5), toTorch.y));
    const inTorchLight = float(1.0).sub(smoothstep(float(0.04), float(0.28), torchDist)).mul(this.torchLitU);

    const rippleBand = sin(baseUv.x.mul(68.0).add(time.mul(5.2)).add(fuel.mul(14.0)))
      .mul(cos(baseUv.y.mul(58.0).sub(time.mul(4.4)).add(velDir.x.mul(6.0))))
      .mul(0.5)
      .add(0.5);
    const shimmerAlpha = smoothstep(float(0.26), float(0.82), fuel).mul(inTorchLight).mul(0.16).mul(rippleBand);
    const shimmerColor = mix(vec3(0.75, 0.88, 0.96), vec3(1.0, 0.78, 0.36), smoothstep(float(0.32), float(0.78), fuel));

    // 2. Restrained floor ember wave + dark swirling smoke (lets the 3D volumetric fire/smoke plume lead!)
    const fireMask = smoothstep(float(0.24), float(0.85), fire).mul(vis);
    const fireCol = mix(vec3(0.88, 0.14, 0.02), vec3(1.45, 0.52, 0.06), smoothstep(float(0.28), float(0.82), fire));

    const smokeMask = smoothstep(float(0.18), float(0.88), smoke).mul(vis);
    const smokeCol = mix(vec3(0.05, 0.05, 0.07), vec3(0.24, 0.12, 0.06), fireMask);

    const goreMask = smoothstep(float(0.14), float(0.72), goreMist).mul(vis);
    const goreCol = vec3(0.68, 0.03, 0.06);

    const col1 = mix(shimmerColor, smokeCol, clamp(smokeMask.mul(0.9), 0.0, 1.0));
    const col2 = mix(col1, goreCol, clamp(goreMask.mul(0.8), 0.0, 1.0));
    const col = mix(col2, fireCol, clamp(fireMask.mul(0.85), 0.0, 1.0));

    const alphaBase = max(
      shimmerAlpha.mul(vis),
      max(max(smokeMask.mul(0.72), goreMask.mul(0.52)), fireMask.mul(0.58)),
    );

    mat.colorNode = col;
    mat.opacityNode = clamp(alphaBase.mul(opacityScale), 0.0, 0.92);
    return mat;
  }

  setTorchPosition(worldX: number, worldZ: number, lit: boolean): void {
    const u = THREE.MathUtils.clamp((worldX + this.worldWidth * 0.5) / this.worldWidth, 0, 1);
    const v = THREE.MathUtils.clamp(1 - (worldZ + this.worldDepth * 0.5) / this.worldDepth, 0, 1);
    this.torchUvU.value.set(u, v);
    this.torchLitU.value = lit ? 1.0 : 0.0;
  }

  spawnBlastVisuals(x: number, z: number, intensity: number): void {
    this.activeBlastElapsed = 0;
    this.blastAgeU.value = 0;

    const slot = this.blastLights[this.nextBlastLight];
    this.nextBlastLight = (this.nextBlastLight + 1) % this.blastLights.length;
    slot.light.position.set(x, 1.75, z);
    slot.light.visible = true;
    slot.maxLife = 0.85;
    slot.life = slot.maxLife;
    slot.peakIntensity = Math.min(26, 16 + intensity * 0.7);
    slot.light.intensity = slot.peakIntensity;

    const ring = this.shockwaves[this.nextRing];
    this.nextRing = (this.nextRing + 1) % this.shockwaves.length;
    ring.mesh.position.set(x, 0.09, z);
    ring.mesh.scale.setScalar(0.35);
    ring.mesh.visible = true;
    ring.maxLife = 0.34;
    ring.life = ring.maxLife;
    ring.maxRadius = Math.min(3.1, 1.8 + intensity * 0.09);

    // 1. Tight blazing orange-crimson core puffs clustered tightly at the epicenter
    for (let i = 0; i < this.firePuffs.length; i++) {
      const f = this.firePuffs[i];
      const ang = (i / this.firePuffs.length) * Math.PI * 2 + (i % 3) * 0.5;
      const radial = i < 4 ? 0.16 : 0.48 + (i % 3) * 0.18;
      f.active = true;
      f.x = x + Math.cos(ang) * radial;
      f.y = 0.35 + (i % 4) * 0.24;
      f.z = z + Math.sin(ang) * radial;
      f.vx = Math.cos(ang) * (1.2 + (i % 4) * 0.65);
      f.vy = 1.2 + (i % 4) * 0.52;
      f.vz = Math.sin(ang) * (1.2 + (i % 4) * 0.65);
      f.rx = i * 1.1;
      f.ry = i * 0.7;
      f.maxLife = 0.72 + (i % 3) * 0.16;
      f.life = f.maxLife;
      f.baseScale = i < 4 ? 1.05 : 0.68 + (i % 3) * 0.18;
    }

    // 2. Thick dark charcoal soot smoke clouds billowing outward & rising ABOVE the fire core!
    for (let i = 0; i < this.smokePuffs.length; i++) {
      const s = this.smokePuffs[i];
      const ang = (i / this.smokePuffs.length) * Math.PI * 2 + (i % 4) * 0.35;
      const radial = 0.45 + (i % 5) * 0.25;
      s.active = true;
      s.x = x + Math.cos(ang) * radial;
      s.y = 0.55 + (i % 5) * 0.28;
      s.z = z + Math.sin(ang) * radial;
      s.vx = Math.cos(ang) * (2.2 + (i % 5) * 0.78);
      s.vy = 1.9 + (i % 5) * 0.62;
      s.vz = Math.sin(ang) * (2.2 + (i % 5) * 0.78);
      s.rx = i * 0.9;
      s.ry = i * 1.4;
      s.maxLife = 1.45 + (i % 4) * 0.28;
      s.life = s.maxLife;
      s.baseScale = 0.85 + (i % 4) * 0.26;
    }
  }

  update(simDt: number): void {
    if (this.activeBlastElapsed < 2.5) {
      this.activeBlastElapsed += simDt;
      this.blastAgeU.value = THREE.MathUtils.clamp(this.activeBlastElapsed / 1.85, 0, 1);
    }

    for (const slot of this.blastLights) {
      if (slot.life > 0) {
        slot.life = Math.max(0, slot.life - simDt);
        const k = slot.life / slot.maxLife;
        slot.light.intensity = slot.peakIntensity * k * k;
        if (slot.life <= 0) slot.light.visible = false;
      }
    }

    for (const ring of this.shockwaves) {
      if (ring.life > 0) {
        ring.life = Math.max(0, ring.life - simDt);
        const progress = 1 - ring.life / ring.maxLife;
        const ease = 1 - Math.pow(1 - progress, 3);
        ring.mesh.scale.setScalar(0.35 + ease * ring.maxRadius);
        ring.mat.opacity = (1 - progress) * 0.44;
        if (ring.life <= 0) ring.mesh.visible = false;
      }
    }

    let fireChanged = false;
    for (let i = 0; i < this.firePuffs.length; i++) {
      const f = this.firePuffs[i];
      if (!f.active) continue;
      fireChanged = true;
      f.life -= simDt;
      if (f.life <= 0) {
        f.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.fireInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const p = 1 - f.life / f.maxLife;
      const drag = Math.max(0.18, 1 - p * 0.85);
      f.x += f.vx * simDt * drag;
      f.y += f.vy * simDt * (0.4 + 0.6 * drag);
      f.z += f.vz * simDt * drag;
      f.rx += simDt * 1.9;
      f.ry += simDt * 2.4;
      const sc = f.baseScale * (0.38 + Math.sin(Math.min(1, p * 1.45) * Math.PI * 0.5) * 1.15) * (1 - p * 0.25);
      this.dummy.position.set(f.x, f.y, f.z);
      this.dummy.rotation.set(f.rx, f.ry, 0);
      this.dummy.scale.setScalar(Math.max(0.001, sc));
      this.dummy.updateMatrix();
      this.fireInst.setMatrixAt(i, this.dummy.matrix);
    }
    if (fireChanged) this.fireInst.instanceMatrix.needsUpdate = true;

    let smokeChanged = false;
    for (let i = 0; i < this.smokePuffs.length; i++) {
      const s = this.smokePuffs[i];
      if (!s.active) continue;
      smokeChanged = true;
      s.life -= simDt;
      if (s.life <= 0) {
        s.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const p = 1 - s.life / s.maxLife;
      const drag = Math.max(0.15, 1 - p * 0.88);
      s.x += s.vx * simDt * drag;
      s.y += s.vy * simDt * (0.35 + 0.65 * drag);
      s.z += s.vz * simDt * drag;
      s.rx += simDt * 1.1;
      s.ry += simDt * 1.5;
      const sc = s.baseScale * (0.45 + Math.sin(Math.min(1, p * 1.25) * Math.PI * 0.5) * 1.55);
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(s.rx, s.ry, 0);
      this.dummy.scale.setScalar(Math.max(0.001, sc));
      this.dummy.updateMatrix();
      this.smokeInst.setMatrixAt(i, this.dummy.matrix);
    }
    if (smokeChanged) this.smokeInst.instanceMatrix.needsUpdate = true;
  }

  setPrewarmVisibility(visible: boolean): void {
    for (const r of this.shockwaves) {
      r.mesh.visible = visible;
      if (visible) {
        r.mesh.scale.setScalar(0.001);
        r.mat.opacity = 0.01;
      }
    }
    this.dummy.position.set(0, 0.5, 0);
    this.dummy.scale.setScalar(visible ? 0.001 : 0);
    this.dummy.updateMatrix();
    this.fireInst.setMatrixAt(0, this.dummy.matrix);
    this.smokeInst.setMatrixAt(0, this.dummy.matrix);
    this.fireInst.instanceMatrix.needsUpdate = true;
    this.smokeInst.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.planeGeo.dispose();
    this.ringGeo.dispose();
    this.puffGeo.dispose();
    this.fireMat.dispose();
    this.smokeMat.dispose();
    for (const m of this.materials) m.dispose();
    for (const r of this.shockwaves) r.mat.dispose();
  }
}
