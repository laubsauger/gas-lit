import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { SeededRng } from '../core/rng';
import type { FluidSolver } from '../sim/fluid-solver';

interface StreamSeed {
  x: number;
  y: number;
  z: number;
  life: number;
  maxLife: number;
  phase: number;
}

/**
 * Curved, hairline-tapered multi-segment fluid streamline ribbons!
 * Instead of chunky straight sticks, each ribbon integrates 10 curved points along
 * the live Navier-Stokes velocity field so airflow genuinely bends around corners,
 * swirls into exhaust fans, and curls through open doorways.
 */
export class AirflowLinesSystem {
  readonly group = new THREE.Group();

  private readonly ribbonCount = 68;
  private readonly segs = 10; // 11 points -> 22 vertices per curved ribbon
  private readonly seeds: StreamSeed[] = [];

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: MeshBasicNodeMaterial;
  private readonly mesh: THREE.Mesh;

  private readonly worldWidth: number;
  private readonly worldDepth: number;

  // Reusable scratch arrays for tracing one curved ribbon without GC allocations
  private readonly ptX = new Float32Array(11);
  private readonly ptZ = new Float32Array(11);
  private readonly ptSpd = new Float32Array(11);

  constructor(worldWidth: number, worldDepth: number, rng: SeededRng) {
    this.worldWidth = worldWidth;
    this.worldDepth = worldDepth;

    const vertsPerRibbon = (this.segs + 1) * 2;
    const totalVerts = this.ribbonCount * vertsPerRibbon;
    const trisPerRibbon = this.segs * 2;
    const indices = new Uint32Array(this.ribbonCount * trisPerRibbon * 3);

    let idxOffset = 0;
    for (let r = 0; r < this.ribbonCount; r++) {
      const baseV = r * vertsPerRibbon;
      for (let s = 0; s < this.segs; s++) {
        const v0 = baseV + s * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        indices[idxOffset++] = v0;
        indices[idxOffset++] = v2;
        indices[idxOffset++] = v1;
        indices[idxOffset++] = v1;
        indices[idxOffset++] = v2;
        indices[idxOffset++] = v3;
      }
    }

    this.positions = new Float32Array(totalVerts * 3);
    this.colors = new Float32Array(totalVerts * 3);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));

    // Additive vertex-colored hairline ribbons: black vertices vanish completely so tips fade silky-smooth!
    this.mat = new MeshBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
    this.group.add(this.mesh);

    for (let i = 0; i < this.ribbonCount; i++) {
      this.seeds.push({
        x: rng.range(-worldWidth * 0.45, worldWidth * 0.45),
        y: rng.range(0.32, 1.38),
        z: rng.range(-worldDepth * 0.45, worldDepth * 0.45),
        life: rng.range(0, 1.4),
        maxLife: rng.range(0.9, 1.7),
        phase: rng.range(0, Math.PI * 2),
      });
    }
  }

  update(dt: number, fluid: FluidSolver, rng: SeededRng): void {
    const halfW = this.worldWidth * 0.46;
    const halfD = this.worldDepth * 0.46;
    const vertsPerRibbon = (this.segs + 1) * 2;
    const stepDt = 0.042; // trace ~0.42s of curved streamline path per ribbon

    for (let r = 0; r < this.ribbonCount; r++) {
      const seed = this.seeds[r];
      seed.life -= dt;

      const gx = Math.floor(fluid.worldToGridX(seed.x));
      const gz = Math.floor(fluid.worldToGridZ(seed.z));
      const out = gx <= 1 || gx >= fluid.cols - 2 || gz <= 1 || gz >= fluid.rows - 2;
      const inSolid = out || fluid.solid[gz * fluid.cols + gx] !== 0;

      if (seed.life <= 0 || inSolid) {
        seed.x = rng.range(-halfW, halfW);
        seed.y = rng.range(0.3, 1.35);
        seed.z = rng.range(-halfD, halfD);
        seed.maxLife = rng.range(0.85, 1.65);
        seed.life = seed.maxLife;
      }

      const p0 = fluid.probe(seed.x, seed.z);
      seed.x += p0.vx * dt * 0.9;
      seed.z += p0.vz * dt * 0.9;

      const baseV = r * vertsPerRibbon;
      const vis = fluid.isWorldPointVisible(seed.x, seed.z);
      const lifeFade = Math.sin((seed.life / seed.maxLife) * Math.PI);

      // Hide completely in still air or behind closed doors!
      if (!vis || p0.speed < 0.85 || lifeFade < 0.02) {
        for (let v = 0; v < vertsPerRibbon; v++) {
          const o = (baseV + v) * 3;
          this.positions[o] = 0;
          this.positions[o + 1] = -10;
          this.positions[o + 2] = 0;
          this.colors[o] = 0;
          this.colors[o + 1] = 0;
          this.colors[o + 2] = 0;
        }
        continue;
      }

      // Trace 11 curved points forward along the live Navier-Stokes velocity field (mid-point RK2!)
      let cx = seed.x;
      let cz = seed.z;
      for (let s = 0; s <= this.segs; s++) {
        this.ptX[s] = cx;
        this.ptZ[s] = cz;
        const pr = fluid.probe(cx, cz);
        this.ptSpd[s] = pr.speed;
        if (s < this.segs) {
          // Midpoint RK2 step so curves trace swirling vortices smoothly
          const mx = cx + pr.vx * stepDt * 0.5;
          const mz = cz + pr.vz * stepDt * 0.5;
          const pm = fluid.probe(mx, mz);
          const nx = cx + pm.vx * stepDt;
          const nz = cz + pm.vz * stepDt;
          const ngx = Math.floor(fluid.worldToGridX(nx));
          const ngz = Math.floor(fluid.worldToGridZ(nz));
          if (
            ngx > 1 &&
            ngx < fluid.cols - 2 &&
            ngz > 1 &&
            ngz < fluid.rows - 2 &&
            fluid.solid[ngz * fluid.cols + ngx] === 0 &&
            fluid.isWorldPointVisible(nx, nz)
          ) {
            cx = nx;
            cz = nz;
          }
        }
      }

      // Extrude razor-thin curved ribbon with tapered ends and silky alpha fade
      for (let s = 0; s <= this.segs; s++) {
        const t = s / this.segs;
        const prev = Math.max(0, s - 1);
        const next = Math.min(this.segs, s + 1);
        let tx = this.ptX[next] - this.ptX[prev];
        let tz = this.ptZ[next] - this.ptZ[prev];
        const tLen = Math.hypot(tx, tz) + 1e-5;
        tx /= tLen;
        tz /= tLen;
        // Perpendicular ribbon normal in XZ plane
        const perpX = -tz;
        const perpZ = tx;

        // Hairline width tapering to 0 at both head & tail!
        const taper = Math.sin(t * Math.PI);
        const speedNorm = THREE.MathUtils.clamp((this.ptSpd[s] - 0.65) / 5.5, 0, 1);
        const halfWidth = (0.004 + 0.019 * speedNorm) * taper;

        // Slight vertical wave so ribbons drift gracefully in 3D space
        const py = seed.y + Math.sin(t * Math.PI * 1.5 + seed.phase) * 0.08;
        const px = this.ptX[s];
        const pz = this.ptZ[s];

        // Crisp cool-white intensity scaled by speed & smooth head/tail fade
        const bright = taper * lifeFade * (0.28 + speedNorm * 0.72);
        const cr = bright * 0.74;
        const cg = bright * 0.92;
        const cb = bright * 1.0;

        const vL = (baseV + s * 2) * 3;
        const vR = vL + 3;

        this.positions[vL] = px - perpX * halfWidth;
        this.positions[vL + 1] = py;
        this.positions[vL + 2] = pz - perpZ * halfWidth;

        this.positions[vR] = px + perpX * halfWidth;
        this.positions[vR + 1] = py;
        this.positions[vR + 2] = pz + perpZ * halfWidth;

        this.colors[vL] = cr;
        this.colors[vL + 1] = cg;
        this.colors[vL + 2] = cb;
        this.colors[vR] = cr;
        this.colors[vR + 1] = cg;
        this.colors[vR + 2] = cb;
      }
    }

    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
