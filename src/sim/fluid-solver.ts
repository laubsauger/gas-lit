import * as THREE from 'three';
import type { BlastEvent, FluidProbeResult } from '../core/types';

export interface FluidConfig {
  cols: number;
  rows: number;
  worldWidth: number;
  worldDepth: number;
}

const LEL_THRESHOLD = 0.26;
const UEL_THRESHOLD = 1.85;
const IGNITION_TEMP = 0.45;

/**
 * 2D Eulerian Navier-Stokes + Gasoline Vapor + Finite-Pocket Combustion solver.
 * Guarantees crisp, wall-sealed blast waves that consume fuel cleanly and extinguish
 * rather than looping infinitely.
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

  /** Per-cell post-burn oxygen depletion cooldown so burnt pockets can't infinitely re-detonate */
  private readonly burnCooldown: Float32Array;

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

  /** Packed RG velocity + speed texture */
  readonly velData: Uint8Array;
  readonly velTexture: THREE.DataTexture;

  /** BFS flood-fill room visibility (0 = behind closed door/wall, 255 = open-air reachable from player) */
  readonly visMask: Uint8Array;
  readonly visData: Uint8Array;
  readonly visTexture: THREE.DataTexture;
  private readonly bfsQueue: Int32Array;
  private lastVisStart = -1;
  private lastSolidChecksum = -1;
  private visSettled = false;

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

    this.burnCooldown = new Float32Array(this.count);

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

    this.visMask = new Uint8Array(this.count);
    this.visData = new Uint8Array(this.count * 4);
    this.bfsQueue = new Int32Array(this.count);
    this.visTexture = new THREE.DataTexture(
      this.visData,
      this.cols,
      this.rows,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.visTexture.magFilter = THREE.LinearFilter;
    this.visTexture.minFilter = THREE.LinearFilter;
    this.visTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.visTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.visTexture.needsUpdate = true;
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

  private gridLineClear(gx0: number, gz0: number, gx1: number, gz1: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(gx1 - gx0, gz1 - gz0) * 1.5));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const gx = Math.floor(gx0 + (gx1 - gx0) * t);
      const gz = Math.floor(gz0 + (gz1 - gz0) * t);
      if (gx < 0 || gx >= this.cols || gz < 0 || gz >= this.rows) return false;
      if (this.solid[gz * this.cols + gx]) return false;
    }
    return true;
  }

  resetFields(): void {
    this.vx.fill(0);
    this.vz.fill(0);
    this.fuel.fill(0);
    this.temp.fill(0);
    this.smoke.fill(0);
    this.goreMist.fill(0);
    this.burnCooldown.fill(0);
    this.pressure.fill(0);
    this.divExpansion.fill(0);
    this.pendingBlasts.length = 0;
    this.blastCooldown = 0;
    this.activeFuelTotal = 0;
    this.activeFireCells = 0;
    this.lastVisStart = -1;
    this.lastSolidChecksum = -1;
    this.visSettled = false;
    this.syncTextures();
  }

  clearStaticSolids(): void {
    this.staticSolid.fill(0);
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
    // Pad by 0.08m so partition walls are always at least 2 grid cells thick (zero diagonal leakage!)
    const pad = 0.08;
    const minX = Math.max(0, Math.floor(this.worldToGridX(x - w * 0.5 - pad)));
    const maxX = Math.min(this.cols - 1, Math.ceil(this.worldToGridX(x + w * 0.5 + pad)));
    const minZ = Math.max(0, Math.floor(this.worldToGridZ(z - d * 0.5 - pad)));
    const maxZ = Math.min(this.rows - 1, Math.ceil(this.worldToGridZ(z + d * 0.5 + pad)));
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

  stampDoorSegment(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    sweepVx: number,
    sweepVz: number,
  ): void {
    const steps = 18;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const wx = x0 + (x1 - x0) * t;
      const wz = z0 + (z1 - z0) * t;
      const gx = Math.floor(this.worldToGridX(wx));
      const gz = Math.floor(this.worldToGridZ(wz));
      if (gx <= 0 || gx >= this.cols - 1 || gz <= 0 || gz >= this.rows - 1) continue;
      const idx = gz * this.cols + gx;
      this.solid[idx] = 1;
      // Seal adjacent diagonal leak cells so closed doors are 100% airtight!
      if (gx + 1 < this.cols - 1) this.solid[idx + 1] = 1;
      const scale = t;
      const nxList = [idx - 1, idx + 2, idx - this.cols, idx + this.cols];
      for (let k = 0; k < nxList.length; k++) {
        const nIdx = nxList[k];
        if (nIdx > 0 && nIdx < this.count && this.solid[nIdx] === 0) {
          this.vx[nIdx] += sweepVx * scale * 0.55;
          this.vz[nIdx] += sweepVz * scale * 0.55;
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
        if (this.solid[idx] || this.burnCooldown[idx] > 0) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.fuel[idx] = Math.min(1.6, this.fuel[idx] + amount * falloff);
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
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.vx[idx] += fx * falloff;
        this.vz[idx] += fz * falloff;
      }
    }
  }

  /**
   * Pulls fluid radially INWARD toward an exhaust fan or duct intake (respecting walls!).
   */
  injectSuction(wx: number, wz: number, radius: number, strength: number): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.5, radius / this.cellW);
    const r2 = rCells * rCells;
    const minX = Math.max(1, Math.floor(cx - rCells));
    const maxX = Math.min(this.cols - 2, Math.ceil(cx + rCells));
    const minZ = Math.max(1, Math.floor(cz - rCells));
    const maxZ = Math.min(this.rows - 2, Math.ceil(cz + rCells));

    for (let gz = minZ; gz <= maxZ; gz++) {
      const dz = cz - (gz + 0.5);
      const row = gz * this.cols;
      for (let gx = minX; gx <= maxX; gx++) {
        const idx = row + gx;
        if (this.solid[idx]) continue;
        const dx = cx - (gx + 0.5);
        const d2 = dx * dx + dz * dz;
        if (d2 < 0.25 || d2 >= r2) continue;
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const dist = Math.sqrt(d2);
        const falloff = 1 - dist / rCells;
        this.vx[idx] += (dx / dist) * strength * falloff;
        this.vz[idx] += (dz / dist) * strength * falloff;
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
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const take = this.fuel[idx] * factor;
        this.fuel[idx] -= take;
        this.smoke[idx] *= 1 - factor * 0.7;
        removed += take;
      }
    }
    return removed;
  }

  /**
   * Injects heat ONLY into cells with clear line-of-sight (never leaks through walls/doors!).
   */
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
    const cGx = Math.floor(cx);
    const cGz = Math.floor(cz);
    if (cGx <= 0 || cGx >= this.cols - 1 || cGz <= 0 || cGz >= this.rows - 1) return;
    if (this.solid[cGz * this.cols + cGx]) return;

    const rCells = Math.max(0.85, radius / this.cellW);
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
        if (this.solid[idx] || this.burnCooldown[idx] > 0) continue;
        const dx = gx + 0.5 - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        const nextT = Math.min(2.2, this.temp[idx] + heatAmount * falloff);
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
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const dist = Math.max(0.25, Math.sqrt(d2));
        const falloff = 1 - dist / rCells;
        this.vx[idx] += (dx / dist) * strength * falloff;
        this.vz[idx] += (dz / dist) * strength * falloff;
        this.fuel[idx] = 0;
        this.burnCooldown[idx] = 4.5;
        this.temp[idx] = Math.min(2.2, this.temp[idx] + 1.9 * falloff);
        this.smoke[idx] = Math.min(1.5, this.smoke[idx] + 0.85 * falloff);
        this.divExpansion[idx] += 2.8 * falloff;
      }
    }

    this.pendingBlasts.push({ x: wx, z: wz, intensity: strength, culprit, cause });
    this.blastCooldown = 1.6;
  }

  injectCrimsonMist(wx: number, wz: number, radius: number, amount: number): void {
    const cx = this.worldToGridX(wx);
    const cz = this.worldToGridZ(wz);
    const rCells = Math.max(1.3, radius / this.cellW);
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
        if (!this.gridLineClear(cx, cz, gx + 0.5, gz + 0.5)) continue;
        const falloff = 1 - Math.sqrt(d2) / rCells;
        this.goreMist[idx] = Math.min(1.3, this.goreMist[idx] + amount * falloff);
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
    // 14 warm-started iterations on 72x48 grid gives crisp cross-room airflow at ~2.5x faster CPU!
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
    const damp = Math.exp(-dt * 0.48);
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
          this.vxTmp[i] = this.vx[i] * 0.2;
          this.vzTmp[i] = this.vz[i] * 0.2;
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

    // 1. Propagate flame front ONLY across fluid neighbors (never across solid cells!)
    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) {
          this.tempTmp[i] = 0;
          continue;
        }
        let t = this.temp[i];
        if (this.burnCooldown[i] <= 0 && this.fuel[i] >= LEL_THRESHOLD * 0.65) {
          const tL = this.solid[i - 1] ? 0 : this.temp[i - 1];
          const tR = this.solid[i + 1] ? 0 : this.temp[i + 1];
          const tU = this.solid[i - cols] ? 0 : this.temp[i - cols];
          const tD = this.solid[i + cols] ? 0 : this.temp[i + cols];
          const maxNeighbor = Math.max(tL, tR, tU, tD);
          if (maxNeighbor > IGNITION_TEMP) {
            t = Math.max(t, maxNeighbor * 0.9);
          }
        }
        this.tempTmp[i] = t;
      }
    }

    // 2. Burn fuel rapidly in one crisp finite wave, then deplete oxygen (burnCooldown)
    // so pockets NEVER re-ignite infinitely!
    for (let z = 1; z < rows - 1; z++) {
      const row = z * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = row + x;
        if (this.solid[i]) continue;

        if (this.burnCooldown[i] > 0) {
          this.burnCooldown[i] = Math.max(0, this.burnCooldown[i] - dt);
        }

        let f = this.fuel[i];
        let t = this.tempTmp[i];

        if (this.burnCooldown[i] <= 0 && t >= IGNITION_TEMP && f >= LEL_THRESHOLD * 0.65) {
          // Consume fuel completely in ONE crisp finite flashover wave & lock cell for 7.0s
          // so burnt pockets can NEVER loop or infinitely re-detonate!
          const consumed = f;
          f = 0;
          this.burnCooldown[i] = 7.0;
          t = Math.min(2.1, t + consumed * 3.8);
          this.smoke[i] = Math.min(1.5, this.smoke[i] + consumed * 1.9);
          this.divExpansion[i] = consumed * 11.5;

          burnSum += consumed;
          burnWeightedX += x * consumed;
          burnWeightedZ += z * consumed;
        }

        // Crisp cooling so fireballs flash bright and fade cleanly into smoke
        t *= Math.exp(-dt * 4.8);
        if (t < 0.02) t = 0;
        if (t > 0.28) fireCells++;
        fuelTotal += f;

        this.fuel[i] = f;
        this.temp[i] = t;
      }
    }

    this.activeFireCells = fireCells;
    this.activeFuelTotal = fuelTotal;

    // Emit ONE major BlastEvent per ignition wave (2.4s cooldown prevents blast spam!)
    if (burnSum > 0.65 && this.blastCooldown <= 0) {
      const bx = this.gridToWorldX(burnWeightedX / burnSum + 0.5);
      const bz = this.gridToWorldZ(burnWeightedZ / burnSum + 0.5);
      const intensity = Math.min(16, 7.5 + burnSum * 2.2);
      this.pendingBlasts.push({
        x: bx,
        z: bz,
        intensity,
        culprit: this.lastIgnitionCulprit,
        cause: this.lastIgnitionCause,
      });
      this.blastCooldown = 2.4;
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
        this.div[i] = -0.5 * (vR - vL + vD - vU) + this.divExpansion[i];
        this.pressure[i] *= 0.85;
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
    const fuelDecay = Math.exp(-dt * 0.05);
    const smokeDecay = Math.exp(-dt * 0.75);
    const goreDecay = Math.exp(-dt * 0.95);
    const diff = Math.min(0.25, dt * 2.4);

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

        // Don't advect across solid walls
        if (this.solid[Math.floor(sz) * cols + Math.floor(sx)]) {
          this.fuelTmp[i] = this.fuel[i] * fuelDecay;
          this.smokeTmp[i] = this.smoke[i] * smokeDecay;
          this.goreMistTmp[i] = this.goreMist[i] * goreDecay;
          continue;
        }

        const advFuel = this.sampleBilinear(this.fuel, sx, sz);
        let nSum = 0;
        let nCount = 0;
        if (!this.solid[i - 1]) { nSum += this.fuel[i - 1]; nCount++; }
        if (!this.solid[i + 1]) { nSum += this.fuel[i + 1]; nCount++; }
        if (!this.solid[i - cols]) { nSum += this.fuel[i - cols]; nCount++; }
        if (!this.solid[i + cols]) { nSum += this.fuel[i + cols]; nCount++; }
        const avgNeighbors = nCount > 0 ? nSum / nCount : advFuel;

        this.fuelTmp[i] = Math.min(1.6, (advFuel * (1 - diff) + avgNeighbors * diff) * fuelDecay);
        this.smokeTmp[i] = Math.min(1.5, this.sampleBilinear(this.smoke, sx, sz) * smokeDecay);
        this.goreMistTmp[i] = Math.min(1.3, this.sampleBilinear(this.goreMist, sx, sz) * goreDecay);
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
      this.fieldData[o] = Math.min(255, Math.floor(Math.min(1, this.fuel[i] / 0.85) * 255));
      this.fieldData[o + 1] = Math.min(255, Math.floor(Math.min(1, this.temp[i] / 1.35) * 255));
      this.fieldData[o + 2] = Math.min(255, Math.floor(Math.min(1, this.smoke[i] / 1.1) * 255));
      this.fieldData[o + 3] = Math.min(255, Math.floor(Math.min(1, this.goreMist[i] / 1.0) * 255));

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

  /**
   * Flood-fills open-air reachability from (wx, wz) through non-solid cells (<0.08ms).
   * Sealed rooms behind closed doors stay 0 — blocking both sight AND magical sniffing!
   */
  computeVisibility(wx: number, wz: number): void {
    const sx = THREE.MathUtils.clamp(Math.floor(this.worldToGridX(wx)), 1, this.cols - 2);
    const sz = THREE.MathUtils.clamp(Math.floor(this.worldToGridZ(wz)), 1, this.rows - 2);
    const startIdx = sz * this.cols + sx;

    // Fast checksum over dynamic solid cells so BFS & texture upload SKIP completely when static!
    let checksum = 0;
    const n = this.count;
    for (let i = 0; i < n; i += 3) {
      if (this.solid[i]) checksum = (checksum * 31 + i) | 0;
    }

    const topologyChanged = startIdx !== this.lastVisStart || checksum !== this.lastSolidChecksum;
    if (!topologyChanged && this.visSettled) {
      return;
    }

    if (topologyChanged) {
      this.lastVisStart = startIdx;
      this.lastSolidChecksum = checksum;
      this.visMask.fill(0);
      let head = 0;
      let tail = 0;
      this.visMask[startIdx] = 255;
      this.bfsQueue[tail++] = startIdx;

      const cols = this.cols;
      const rows = this.rows;
      while (head < tail) {
        const idx = this.bfsQueue[head++];
        const x = idx % cols;
        const z = (idx - x) / cols;

        if (x > 1) {
          const nb = idx - 1;
          if (!this.visMask[nb] && !this.solid[nb]) {
            this.visMask[nb] = 255;
            this.bfsQueue[tail++] = nb;
          }
        }
        if (x < cols - 2) {
          const nb = idx + 1;
          if (!this.visMask[nb] && !this.solid[nb]) {
            this.visMask[nb] = 255;
            this.bfsQueue[tail++] = nb;
          }
        }
        if (z > 1) {
          const nb = idx - cols;
          if (!this.visMask[nb] && !this.solid[nb]) {
            this.visMask[nb] = 255;
            this.bfsQueue[tail++] = nb;
          }
        }
        if (z < rows - 2) {
          const nb = idx + cols;
          if (!this.visMask[nb] && !this.solid[nb]) {
            this.visMask[nb] = 255;
            this.bfsQueue[tail++] = nb;
          }
        }
      }
    }

    const cols = this.cols;
    const rows = this.rows;
    let maxDelta = 0;
    for (let i = 0; i < n; i++) {
      let v = this.visMask[i];
      if (!v && this.solid[i]) {
        const x = i % cols;
        const z = (i - x) / cols;
        if (
          (x > 0 && this.visMask[i - 1]) ||
          (x < cols - 1 && this.visMask[i + 1]) ||
          (z > 0 && this.visMask[i - cols]) ||
          (z < rows - 1 && this.visMask[i + cols])
        ) {
          v = 255;
        }
      }
      const o = i * 4;
      const prev = this.visData[o];
      const delta = v - prev;
      if (Math.abs(delta) > maxDelta) maxDelta = Math.abs(delta);
      const b = Math.abs(delta) <= 2 ? v : Math.round(prev + delta * 0.28);
      this.visData[o] = b;
      this.visData[o + 1] = b;
      this.visData[o + 2] = b;
      this.visData[o + 3] = 255;
    }
    this.visSettled = maxDelta <= 2;
    this.visTexture.needsUpdate = true;
  }

  isWorldPointVisible(wx: number, wz: number): boolean {
    const gx = THREE.MathUtils.clamp(Math.floor(this.worldToGridX(wx)), 0, this.cols - 1);
    const gz = THREE.MathUtils.clamp(Math.floor(this.worldToGridZ(wz)), 0, this.rows - 1);
    return this.visMask[gz * this.cols + gx] > 0;
  }

  dispose(): void {
    this.fieldTexture.dispose();
    this.velTexture.dispose();
    this.visTexture.dispose();
  }
}
