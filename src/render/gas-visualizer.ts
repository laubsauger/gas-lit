import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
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

/**
 * Pure Three.js WebGPU TSL volumetric multi-layer visualizer for:
 *  - Subtle oily gasoline haze + animated shimmer wisps (passive)
 *  - High-contrast Jackbox danger contours swept by the Sniff/Scan sonar wave
 *  - Bright white->orange->charcoal rolling fluid fireballs & billowing smoke
 *  - Crimson gore-mist swirled through doorways by blast shockwaves
 */
export class GasVisualizer {
  readonly group = new THREE.Group();
  private readonly layers: THREE.Mesh[] = [];
  private readonly materials: MeshBasicNodeMaterial[] = [];
  private readonly planeGeo: THREE.PlaneGeometry;

  private readonly scanCenterU = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly scanRadiusU = uniform(0);
  private readonly scanStrengthU = uniform(0);

  private readonly blastLights: BlastLightSlot[] = [];
  private nextBlastLight = 0;

  private scanTime = -1;
  private readonly worldWidth: number;
  private readonly worldDepth: number;

  constructor(fluid: FluidSolver) {
    this.worldWidth = fluid.worldWidth;
    this.worldDepth = fluid.worldDepth;
    this.planeGeo = new THREE.PlaneGeometry(fluid.worldWidth, fluid.worldDepth);

    const heights = [0.22, 0.62, 1.08];
    const layerOpacityScales = [0.95, 0.72, 0.48];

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

    // Pool of 4 dynamic explosion point lights so fireballs illuminate walls & puddles
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xff7a22, 0, 14, 1.6);
      light.position.set(0, 1.6, 0);
      this.group.add(light);
      this.blastLights.push({ light, life: 0, maxLife: 0.75, peakIntensity: 26 });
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
    const layerShift = float(layerIndex).mul(0.008);

    // Sample velocity field to subtly warp the gas UVs for swirling curl motion
    const velSample = texture(fluid.velTexture, baseUv);
    const velDir = velSample.xy.sub(vec2(0.5, 0.5)).mul(2.0);
    const velSpeed = velSample.z;

    const swirlX = sin(baseUv.y.mul(22.0).add(time.mul(2.4)).add(float(layerIndex).mul(1.7))).mul(0.0045);
    const swirlY = cos(baseUv.x.mul(19.0).sub(time.mul(2.1)).add(float(layerIndex).mul(2.3))).mul(0.0045);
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

    // 1. Passive gasoline shimmer & bold cartoon fume edge wisps
    const passiveGasMask = smoothstep(0.14, 0.68, fuel);
    const wispWave = sin(baseUv.x.mul(48.0).add(time.mul(3.6)).add(fuel.mul(10.0)))
      .mul(cos(baseUv.y.mul(42.0).sub(time.mul(2.9))))
      .mul(0.5)
      .add(0.5);
    const passiveGasAlpha = passiveGasMask.mul(0.18 + opacityScale * 0.14).mul(float(0.65).add(wispWave.mul(0.55)));
    const passiveGasColor = mix(vec3(0.42, 0.72, 0.45), vec3(0.95, 0.78, 0.18), smoothstep(0.22, 0.72, fuel));

    // 2. Active Sniff / Scan sonar pulse: lights up topographic danger rings!
    const deltaUv = baseUv.sub(this.scanCenterU);
    // Aspect-correct distance (24x16 => 1.5x X)
    const distMetric = length(vec2(deltaUv.x.mul(1.5), deltaUv.y));
    const ringBand = smoothstep(0.12, 0.0, abs(distMetric.sub(this.scanRadiusU)));
    const insideWave = smoothstep(this.scanRadiusU.add(0.03), this.scanRadiusU.sub(0.08), distMetric);
    const scanMask = insideWave.mul(this.scanStrengthU);

    // Bold Jackbox topographic contour lines inside scanned gas!
    const contourBand = smoothstep(0.76, 0.95, fract(fuel.mul(6.5)));
    const scanFuelVis = smoothstep(0.08, 0.45, fuel).mul(scanMask);
    const scanLowCol = vec3(0.18, 0.94, 0.84);
    const scanMidCol = vec3(0.98, 0.85, 0.12);
    const scanDangerCol = vec3(1.0, 0.16, 0.42);
    const scanColorBase = mix(scanLowCol, scanMidCol, smoothstep(0.15, 0.4, fuel));
    const scanColor = mix(scanColorBase, scanDangerCol, smoothstep(0.38, 0.72, fuel))
      .add(vec3(0.45, 0.45, 0.45).mul(contourBand));

    const sonarRingColor = vec3(0.22, 0.98, 0.88).mul(ringBand).mul(this.scanStrengthU).mul(0.75);

    // 3. Fireball (blinding white core -> orange-gold -> red edge)
    const fireMask = smoothstep(0.18, 0.78, fire);
    const fireEdge = mix(vec3(0.95, 0.18, 0.04), vec3(1.0, 0.62, 0.12), smoothstep(0.2, 0.55, fire));
    const fireCore = mix(fireEdge, vec3(1.85, 1.75, 1.35), smoothstep(0.58, 0.95, fire));

    // 4. Thick dark billowing smoke + crimson gore mist!
    const smokeMask = smoothstep(0.12, 0.85, smoke);
    const smokeCol = mix(vec3(0.12, 0.13, 0.16), vec3(0.34, 0.28, 0.24), fireMask);

    const goreMask = smoothstep(0.08, 0.65, goreMist);
    const goreCol = vec3(0.88, 0.06, 0.12);

    // Compose colors cleanly
    let col = passiveGasColor;
    col = mix(col, scanColor, clamp(scanFuelVis.mul(1.35), 0.0, 1.0));
    col = mix(col, smokeCol, clamp(smokeMask.mul(0.82), 0.0, 1.0));
    col = mix(col, goreCol, clamp(goreMask.mul(0.88), 0.0, 1.0));
    col = mix(col, fireCore, clamp(fireMask.mul(1.2), 0.0, 1.0));
    col = col.add(sonarRingColor).add(vec3(0.08, 0.16, 0.12).mul(velSpeed).mul(passiveGasMask));

    const alphaBase = max(
      max(passiveGasAlpha, scanFuelVis.mul(0.68)),
      max(max(smokeMask.mul(0.66), goreMask.mul(0.72)), max(fireMask.mul(0.96), ringBand.mul(this.scanStrengthU).mul(0.55))),
    );

    mat.colorNode = col;
    mat.opacityNode = clamp(alphaBase.mul(opacityScale), 0.0, 0.96);
    return mat;
  }

  triggerScanPulse(worldX: number, worldZ: number): void {
    const u = THREE.MathUtils.clamp((worldX + this.worldWidth * 0.5) / this.worldWidth, 0, 1);
    const v = THREE.MathUtils.clamp(1 - (worldZ + this.worldDepth * 0.5) / this.worldDepth, 0, 1);
    this.scanCenterU.value.set(u, v);
    this.scanTime = 0;
  }

  spawnBlastLight(x: number, z: number, intensity: number): void {
    const slot = this.blastLights[this.nextBlastLight];
    this.nextBlastLight = (this.nextBlastLight + 1) % this.blastLights.length;
    slot.light.position.set(x, 1.8, z);
    slot.maxLife = 0.65;
    slot.life = slot.maxLife;
    slot.peakIntensity = Math.min(42, 16 + intensity * 1.8);
    slot.light.intensity = slot.peakIntensity;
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
        this.scanRadiusU.value = Math.min(1.15, t * 1.45);
        const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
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

    return scanPulseStrength;
  }

  dispose(): void {
    this.planeGeo.dispose();
    for (const m of this.materials) m.dispose();
  }
}
