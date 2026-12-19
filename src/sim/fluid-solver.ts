import * as THREE from 'three';
import type { BlastEvent, FluidProbeResult } from '../core/types';

export interface FluidConfig {
  cols: number;
  rows: number;
  worldWidth: number;
  worldDepth: number;
}

const LEL_THRESHOLD = 0.22;
const UEL_THRESHOLD = 1.65;
const IGNITION_TEMP = 0.42;

/**
 * 2D Eulerian Navier-Stokes + Gasoline Vapor + Combustion + Blast Expansion solver.
 * Runs synchronously at 60Hz (<0.6ms/step) so gameplay sensors, flames, doors, and
 * ragdolls read exact fluid state with zero GPU stall while streaming a live DataTexture
 * to the WebGPU TSL volumetric shader.
 */
export class FluidSolver {
  readonly cols: number;
  readonly rows: number;
  readonly worldWidth: number;
  readonly worldDepth: number;
  readonly cellW: number;
  readonly cellD: number;
  readonly count: number;

  readonly vx: Float32Array;
  readonly vz: Float32Array;
  private readonly vxTmp: Float32Array;
  private readonly vzTmp: Float32Array;

  readonly fuel: Float32Array;
  private readonly fuelTmp: Float32Array;

  readonly temp: Float32Array;
  private readonly tempTmp: Float32Array;

  readonly smoke: Float32Array;
  private readonly smokeTmp: Float32Array;

  readonly goreMist: Float32Array;
  private readonly goreMistTmp: Float32Array;

  private readonly div: Float32Array;
  private readonly pressure: Float32Array;
  private readonly curl: Float32Array;
  private readonly divExpansion: Float32Array;

  /** 0 = fluid, 1 = solid wall/closed door */
  readonly solid: Uint8Array;
  private readonly staticSolid: Uint8Array;

  /** Packed RGBA texture: R=fuel, G=fire/temp, B=smoke, A=goreMist */
  readonly fieldData: Uint8Array;
  readonly fieldTexture: THREE.DataTexture;

  /** Packed RG velocity + speed texture for TSL shimmer/distortion */
  readonly velData: Uint8Array;
  readonly velTexture: THREE.DataTexture;

  readonly pendingBlasts: BlastEvent[] = [];
  private blastCooldown = 0;
  private lastIgnitionCulprit = 'Workplace Negligence';
  private lastIgnitionCause = 'Open flame met concentrated gasoline vapor';

  activeFuelTotal = 0;
  activeFireCells = 0;

  constructor(config: FluidConfig) {
    this.cols = config.cols;
    this.rows = config.rows;
    this.worldWidth = config.worldWidth;
    this.worldDepth = config.worldDepth;
    this.cellW = config.worldWidth / config.cols;
    this.cellD = config.worldDepth / config.rows;
    this.count = config.cols * config.rows;

    this.vx = new Float32Array(this.count);
    this.vz = new Float32Array(this.count);
    this.vxTmp = new Float32Array(this.count);
    this.vzTmp = new Float32Array(this.count);

    this.fuel = new Float32Array(this.count);
    this.fuelTmp = new Float32Array(this.count);

    this.temp = new Float32Array(this.count);
    this.tempTmp = new Float32Array(this.count);

    this.smoke = new Float32Array(this.count);
    this.smokeTmp = new Float32Array(this.count);

    this.goreMist = new Float32Array(this.count);
    this.goreMistTmp = new Float32Array(this.count);

    this.div = new Float32Array(this.count);
    this.pressure = new Float32Array(this.count);
    this.curl = new Float32Array(this.count);
    this.divExpansion = new Float32Array(this.count);

    this.solid = new Uint8Array(this.count);
    this.staticSolid = new Uint8Array(this.count);

    this.fieldData = new Uint8Array(this.count * 4);
    this.fieldTexture = new THREE.DataTexture(
      this.fieldData,
      this.cols,
      this.rows,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.fieldTexture.magFilter = THREE.LinearFilter;
    this.fieldTexture.minFilter = THREE.LinearFilter;
    this.fieldTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.fieldTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.fieldTexture.needsUpdate = true;

    this.velData = new Uint8Array(this.count * 4);
    this.velTexture = new THREE.DataTexture(
      this.velData,
      this.cols,
      this.rows,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.velTexture.magFilter = THREE.LinearFilter;
    this.velTexture.minFilter = THREE.LinearFilter;
    this.velTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.velTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.velTexture.needsUpdate = true;
  }

  worldToGridX(x: number): number {
    return ((x + this.worldWidth * 0.5) / this.worldWidth) * this.cols;
  }

  worldToGridZ(z: number): number {
    return ((z + this.worldDepth * 0.5) / this.worldDepth) * this.rows;
  }

  gridToWorldX(gx: number): number {
    return (gx / this.cols - 0.5) * this.worldWidth;
  }

  gridToWorldZ(gz: number): number {
    return (gz / this.rows - 0.5) * this.worldDepth;
  }

  resetFields(): void {
    this.vx.fill(0);
    this.vz.fill(0);
    this.fuel.fill(0);
    this.temp.fill(0);
    this.smoke.fill(0);
    this.goreMist.fill(0);
    this.pressure.fill(0);
    this.divExpansion.fill(0);
    this.pendingBlasts.length = 0;
    this.blastCooldown = 0;
    this.activeFuelTotal = 0;
    this.activeFireCells = 0;
    this.syncTextures();
  }

  clearStaticSolids(): void {
    this.staticSolid.fill(0);
    // Border cells are always sealed walls
    for (let x = 0; x < this.cols; x++) {
      this.staticSolid[x] = 1;
      this.staticSolid[(this.rows - 1) * this.cols + x] = 1;
    }
    for (let z = 0; z < this.rows; z++) {
      this.staticSolid[z * this.cols] = 1;
      this.staticSolid[z * this.cols + (this.cols - 1)] = 1;
    }
    this.solid.set(this.staticSolid);
  }

  stampStaticRect(x: number, z: number, w: number, d: number): void {
    const minX = Math.max(0, Math.floor(this.worldToGridX(x - w * 0.5)));
    const maxX = Math.min(this.cols - 1, Math.ceil(this.worldToGridX(x + w * 0.5)));
    const minZ = Math.max(0, Math.floor(this.worldToGridZ(z - d * 0.5)));
    const maxZ = Math.min(this.rows - 1, Math.ceil(this.worldToGridZ(z + d * 0.5)));
    for (let gz = minZ; gz <= maxZ; gz++) {
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        this.staticSolid[row + gx] = 1;
      }
    }
  }

  beginDynamicSolids(): void {
    this.solid.set(this.staticSolid);
  }

  /**
   * Rasterizes a swinging door segment into the dynamic solid mask AND stamps
   * the door's sweep velocity so slamming a door physically shoves fumes!
   */
  stampDoorSegment(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    sweepVx: number,
    sweepVz: number,
  ): void {
    const steps = 14;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const wx = x0 + (x1 - x0) * t;
      const wz = z0 + (z1 - z0) * t;
      const gx = Math.floor(this.worldToGridX(wx));
      const gz = Math.floor(this.worldToGridZ(wz));
      if (gx <= 0 || gx >= this.cols - 1 || gz <= 0 || gz >= this.rows - 1) continue;
      const idx = gz * this.cols + gx;
      this.solid[idx] = 1;
      // Inject door-whoosh velocity into immediate fluid neighbors
      const scale = t; // tip moves faster than hinge
      const nxList = [idx - 1, idx + 1, idx - this.cols, idx + this.cols];
      for (let k = 0; k < nxList.length; k++) {
        const nIdx = nxList[k];
        if (this.solid[nIdx] === 0) {
          this.vx[nIdx] += sweepVx * scale * 0.45;
          this.vz[nIdx] += sweepVz * scale * 0.45;
        }
      }
    }
  }

  injectFuel(wx: number, wz: number, radius: number, amount: number): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.fuel[idx] = Math.min(2.0, this.fuel[idx] + amount * falloff);
      }
    }
  }

  injectImpulse(wx: number, wz: number, radius: number, fx: number, fz: number): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.2, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.vx[idx] += fx * falloff;
        this.vz[idx] += fz * falloff;
      }
    }
  }

  drainFuel(wx: number, wz: number, radius: number, factor: number): number {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.2, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    let removed = 0;
    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const take = this.fuel[idx] * factor;
        this.fuel[idx] -= take;
        this.smoke[idx] *= 1 - factor * 0.7;
        removed += take;
      }
    }
    return removed;
  }

  injectHeat(
    wx: number,
    wz: number,
    radius: number,
    heatAmount: number,
    culprit = 'You',
    cause = 'Open flame hit explosive gasoline vapor',
  ): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.0, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        const nextT = Math.min(2.5, this.temp[idx] + heatAmount * falloff);
        if (nextT >= IGNITION_TEMP && this.fuel[idx] >= LEL_THRESHOLD) {
          this.lastIgnitionCulprit = culprit;
          this.lastIgnitionCause = cause;
        }
        this.temp[idx] = nextT;
      }
    }
  }

  injectBlast(wx: number, wz: number, radius: number, strength: number, culprit: string, cause: string): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(2, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    this.lastIgnitionCulprit = culprit;
    this.lastIgnitionCause = cause;

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const dist = Math.max(0.25, Math.sqrt(d2));
        const falloff = 1 - dist / rCells;
        this.vx[idx] += (dx / dist) * strength * falloff;
        this.vz[idx] += (dz / dist) * strength * falloff;
        this.temp[idx] = Math.min(2.6, this.temp[idx] + 2.2 * falloff);
        this.smoke[idx] = Math.min(1.8, this.smoke[idx] + 0.9 * falloff);
        this.divExpansion[idx] += 3.5 * falloff;
      }
    }

    this.pendingBlasts.push({ x: wx, z: wz, intensity: strength, culprit, cause });
  }

  injectCrimsonMist(wx: number, wz: number, radius: number, amount: number): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.5, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = gz + 0.5 - cz;
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.goreMist[idx] = Math.min(1.5, this.goreMist[idx] + amount * falloff);
      }
    }
  }

  probe(wx: number, wz: number): FluidProbeResult {
    const gx = THREE.MathUtils.clamp(this.worldToGridX(wx), 1, this.cols - 2.001);
    const gz = THREE.MathUtils.clamp(this.worldToGridZ(wz), 1, this.rows - 2.001);
    const fuel = this.sampleBilinear(this.fuel, gx, gz);
    const temp = this.sampleBilinear(this.temp, gx, gz);
    const smoke = this.sampleBilinear(this.smoke, gx, gz);
    const vx = this.sampleBilinear(this.vx, gx, gz);
    const vz = this.sampleBilinear(this.vz, gx, gz);

    const fR = this.sampleBilinear(this.fuel, Math.min(this.cols - 2, gx + 1), gz);
    const fL = this.sampleBilinear(this.fuel, Math.max(1, gx - 1), gz);
    const fD = this.sampleBilinear(this.fuel, gx, Math.min(this.rows - 2, gz + 1));
    const fU = this.sampleBilinear(this.fuel, gx, Math.max(1, gz - 1));

    const speed = Math.hypot(vx, vz);
    const lelRatio = fuel / LEL_THRESHOLD;
    return {
      fuel,
      temp,
      smoke,
      vx,
      vz,
      speed,
      gradX: (fR - fL) * 0.5,
      gradZ: (fD - fU) * 0.5,
      lelRatio,
      inFlammableWindow: fuel >= LEL_THRESHOLD && fuel <= UEL_THRESHOLD,
    };
  }

  step(dt: number): void {
    this.blastCooldown = Math.max(0, this.blastCooldown - dt);
    this.enforceSolidVelocities();
    this.applyVorticityConfinement(dt, 4.2);
    this.advectVelocity(dt);
    this.stepCombustion(dt);
    this.projectPressure(14);
    this.advectScalars(dt);
    this.syncTextures();
  }

  private enforceSolidVelocities(): void {
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.solid[i]) {
        this.vx[i] = 0;
        this.vz[i] = 0;
        this.fuel[i] = 0;
        this.temp[i] = 0;
      }
    }
  }

  private applyVorticityConfinement(dt: number, strength: number): void {
    const cols = this.cols;
    const rows = this.rows;
    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) {
          this.curl[i] = 0;
          continue;
        }
        const dvzDx = (this.vz[i + 1] - this.vz[i - 1]) * 0.5;
        const dvxDz = (this.vx[i + cols] - this.vx[i - cols]) * 0.5;
        this.curl[i] = dvzDx - dvxDz;
      }
    }

    for (let z = 2; z < rows - 2; z++) {
      const row = z * cols;
      for (let x = 2; x < cols - 2; x++) {
        const i = row + x;
        if (this.solid[i]) continue;
        const dwDx = (Math.abs(this.curl[i + 1]) - Math.abs(this.curl[i - 1])) * 0.5;
        const dwDz = (Math.abs(this.curl[i + cols]) - Math.abs(this.curl[i - cols])) * 0.5;
        const len = Math.hypot(dwDx, dwDz) + 1e-5;
        const nx = dwDx / len;
        const nz = dwDz / len;
        const w = this.curl[i];
        this.vx[i] += nz * w * strength * dt;
        this.vz[i] -= nx * w * strength * dt;
      }
    }
  }

  private advectVelocity(dt: number): void {
    const cols = this.cols;
    const rows = this.rows;
    const damp = Math.exp(-dt * 0.42);
    const invW = 1 / this.cellW;
    const invD = 1 / this.cellD;

    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) {
          this.vxTmp[i] = 0;
          this.vzTmp[i] = 0;
          continue;
        }
        let sx = x - this.vx[i] * dt * invW;
        let sz = z - this.vz[i] * dt * invD;
        sx = THREE.MathUtils.clamp(sx, 1, cols - 2.001);
        sz = THREE.MathUtils.clamp(sz, 1, rows - 2.001);

        if (this.solid[Math.floor(sz) * cols + Math.floor(sx)]) {
          this.vxTmp[i] = this.vx[i] * 0.25;
          this.vzTmp[i] = this.vz[i] * 0.25;
        } else {
          this.vxTmp[i] = this.sampleBilinear(this.vx, sx, sz) * damp;
          this.vzTmp[i] = this.sampleBilinear(this.vz, sx, sz) * damp;
        }
      }
    }
    this.vx.set(this.vxTmp);
    this.vz.set(this.vzTmp);
  }

  private stepCombustion(dt: number): void {
    const cols = this.cols;
    const rows = this.rows;
    this.divExpansion.fill(0);

    let burnSum = 0;
    let burnWeightedX = 0;
    let burnWeightedZ = 0;
    let fireCells = 0;
    let fuelTotal = 0;

    // Slight thermal conduction so flame fronts race crisply along dense vapor trails
    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) continue;
        const maxNeighborTemp = Math.max(
          this.temp[i - 1],
          this.temp[i + 1],
          this.temp[i - cols],
          this.temp[i + cols],
        );
        let t = this.temp[i];
        if (maxNeighborTemp > IGNITION_TEMP && this.fuel[i] >= LEL_THRESHOLD * 0.8) {
          t = Math.max(t, maxNeighborTemp * 0.92);
        }
        this.tempTmp[i] = t;
      }
    }

    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) continue;
        let f = this.fuel[i];
        let t = this.tempTmp[i];

        if (t >= IGNITION_TEMP && f >= LEL_THRESHOLD * 0.72) {
          // Rapid deflagration inside flammability window
          const burnRate = Math.min(f, (0.95 + f * 2.4) * dt * 5.2);
          f -= burnRate;
          t = Math.min(2.6, t + burnRate * 5.6);
          this.smoke[i] = Math.min(1.9, this.smoke[i] + burnRate * 2.2);
          // Positive velocity divergence creates outward shockwave!
          this.divExpansion[i] = burnRate * 16.0;

          burnSum += burnRate;
          burnWeightedX += x * burnRate;
          burnWeightedZ += z * burnRate;
        }

        // Cooling & gentle dissipation
        t *= Math.exp(-dt * 2.6);
        if (t > 0.28) fireCells++;
        fuelTotal += f;

        this.fuel[i] = f;
        this.temp[i] = t;
      }
    }

    this.activeFireCells = fireCells;
    this.activeFuelTotal = fuelTotal;

    if (burnSum > 0.42 && this.blastCooldown <= 0) {
      const bx = this.gridToWorldX(burnWeightedX / burnSum + 0.5);
      const bz = this.gridToWorldZ(burnWeightedZ / burnSum + 0.5);
      const intensity = Math.min(18, 6.5 + burnSum * 4.5);
      this.pendingBlasts.push({
        x: bx,
        z: bz,
        intensity,
        culprit: this.lastIgnitionCulprit,
        cause: this.lastIgnitionCause,
      });
      this.blastCooldown = 0.24;
    }
  }

  private projectPressure(iterations: number): void {
    const cols = this.cols;
    const rows = this.rows;

    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) {
          this.div[i] = 0;
          this.pressure[i] = 0;
          continue;
        }
        const vR = this.solid[i + 1] ? 0 : this.vx[i + 1];
        const vL = this.solid[i - 1] ? 0 : this.vx[i - 1];
        const vD = this.solid[i + cols] ? 0 : this.vz[i + cols];
        const vU = this.solid[i - cols] ? 0 : this.vz[i - cols];
        // Subtract thermal expansion so exploding cells push fluid radially outward
        this.div[i] = -0.5 * (vR - vL + vD - vU) + this.divExpansion[i];
        this.pressure[i] *= 0.65;
      }
    }

    for (let iter = 0; iter < iterations; iter++) {
      for (let z = 1; z < rows - 1; z++) {
        const row = z * cols;
        for (let x = 1; x < cols - 1; x++) {
          const i = row + x;
          if (this.solid[i]) continue;
          const sR = 1 - this.solid[i + 1];
          const sL = 1 - this.solid[i - 1];
          const sD = 1 - this.solid[i + cols];
          const sU = 1 - this.solid[i - cols];
          const denom = sR + sL + sD + sU;
          if (denom === 0) continue;
          const sum =
            this.pressure[i + 1] * sR +
            this.pressure[i - 1] * sL +
            this.pressure[i + cols] * sD +
            this.pressure[i - cols] * sU;
          this.pressure[i] = (this.div[i] + sum) / denom;
        }
      }
    }

    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) continue;
        const pR = this.solid[i + 1] ? this.pressure[i] : this.pressure[i + 1];
        const pL = this.solid[i - 1] ? this.pressure[i] : this.pressure[i - 1];
        const pD = this.solid[i + cols] ? this.pressure[i] : this.pressure[i + cols];
        const pU = this.solid[i - cols] ? this.pressure[i] : this.pressure[i - cols];
        this.vx[i] -= 0.5 * (pR - pL);
        this.vz[i] -= 0.5 * (pD - pU);
      }
    }
  }

  private advectScalars(dt: number): void {
    const cols = this.cols;
    const rows = this.rows;
    const invW = 1 / this.cellW;
    const invD = 1 / this.cellD;
    const fuelDecay = Math.exp(-dt * 0.045);
    const smokeDecay = Math.exp(-dt * 0.55);
    const goreDecay = Math.exp(-dt * 0.72);
    const diff = 0.06;

    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) {
          this.fuelTmp[i] = 0;
          this.smokeTmp[i] = 0;
          this.goreMistTmp[i] = 0;
          continue;
        }
        let sx = x - this.vx[i] * dt * invW;
        let sz = z - this.vz[i] * dt * invD;
        sx = THREE.MathUtils.clamp(sx, 1, cols - 2.001);
        sz = THREE.MathUtils.clamp(sz, 1, rows - 2.001);

        const advFuel = this.sampleBilinear(this.fuel, sx, sz);
        const avgNeighbors =
          (this.fuel[i - 1] + this.fuel[i + 1] + this.fuel[i - cols] + this.fuel[i + cols]) * 0.25;
        this.fuelTmp[i] = Math.min(2.0, (advFuel * (1 - diff) + avgNeighbors * diff) * fuelDecay);
        this.smokeTmp[i] = Math.min(1.9, this.sampleBilinear(this.smoke, sx, sz) * smokeDecay);
        this.goreMistTmp[i] = Math.min(1.5, this.sampleBilinear(this.goreMist, sx, sz) * goreDecay);
      }
    }

    this.fuel.set(this.fuelTmp);
    this.smoke.set(this.smokeTmp);
    this.goreMist.set(this.goreMistTmp);
  }

  private sampleBilinear(field: Float32Array, gx: number, gz: number): number {
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const x1 = Math.min(this.cols - 1, x0 + 1);
    const z1 = Math.min(this.rows - 1, z0 + 1);
    const tx = gx - x0;
    const tz = gz - z0;
    const i00 = z0 * this.cols + x0;
    const i10 = z0 * this.cols + x1;
    const i01 = z1 * this.cols + x0;
    const i11 = z1 * this.cols + x1;
    const a = field[i00] + (field[i10] - field[i00]) * tx;
    const b = field[i01] + (field[i11] - field[i01]) * tx;
    return a + (b - a) * tz;
  }

  private syncTextures(): void {
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      this.fieldData[o] = Math.min(255, Math.floor(Math.min(1, this.fuel[i] / 1.15) * 255));
      this.fieldData[o + 1] = Math.min(255, Math.floor(Math.min(1, this.temp[i] / 1.55) * 255));
      this.fieldData[o + 2] = Math.min(255, Math.floor(Math.min(1, this.smoke[i] / 1.25) * 255));
      this.fieldData[o + 3] = Math.min(255, Math.floor(Math.min(1, this.goreMist[i] / 1.1) * 255));

      const nx = THREE.MathUtils.clamp(this.vx[i] / 14 + 0.5, 0, 1);
      const nz = THREE.MathUtils.clamp(this.vz[i] / 14 + 0.5, 0, 1);
      const spd = Math.min(1, Math.hypot(this.vx[i], this.vz[i]) / 10);
      this.velData[o] = Math.floor(nx * 255);
      this.velData[o + 1] = Math.floor(nz * 255);
      this.velData[o + 2] = Math.floor(spd * 255);
      this.velData[o + 3] = this.solid[i] ? 255 : 0;
    }
    this.fieldTexture.needsUpdate = true;
    this.velTexture.needsUpdate = true;
  }

  dispose(): void {
    this.fieldTexture.dispose();
    this.velTexture.dispose();
  }
}
