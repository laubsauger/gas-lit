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

interface DustMote {
  x: number;
  y: number;
  z: number;
  life: number;
  maxLife: number;
}

/**
 * Silky, 3-pass Laplacian-smoothed curved airflow wisps + drifting lit dust motes!
 *  - Soft atmospheric translucency (no stark white bent wires!)
 *  - Smooth continuous S-curves following real Navier-Stokes vortices, fans & doorways
 *  - Drifting dust motes illuminated subtly near the player's matchstick so air feels alive
 */
export class AirflowLinesSystem {
  readonly group = new THREE.Group();

  private readonly ribbonCount = 56;
  private readonly segs = 14; // 15 smoothed points per graceful curve
  private readonly seeds: StreamSeed[] = [];

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: MeshBasicNodeMaterial;
  private readonly mesh: THREE.Mesh;

  private readonly moteCount = 110;
  private readonly motes: DustMote[] = [];
  private readonly moteGeo: THREE.SphereGeometry;
  private readonly moteMat: MeshBasicNodeMaterial;
  private readonly moteInst: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  private readonly worldWidth: number;
  private readonly worldDepth: number;

  // Scratch buffers for smooth curve tracing (zero per-frame allocations)
  private readonly ptX = new Float32Array(15);
  private readonly ptZ = new Float32Array(15);
  private readonly smX = new Float32Array(15);
  private readonly smZ = new Float32Array(15);
  private readonly ptSpd = new Float32Array(15);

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

    // Whisper-soft smoky translucent airflow wisps (no harsh neon white sticks!)
    this.mat = new MeshBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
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
        y: rng.range(0.32, 1.35),
        z: rng.range(-worldDepth * 0.45, worldDepth * 0.45),
        life: rng.range(0, 1.6),
        maxLife: rng.range(1.1, 2.0),
        phase: rng.range(0, Math.PI * 2),
      });
    }

    // Subtle drifting lit dust motes suspended in the air
    this.moteGeo = new THREE.SphereGeometry(0.018, 6, 4);
    this.moteMat = new MeshBasicNodeMaterial({
      color: 0xffdfad,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.moteInst = new THREE.InstancedMesh(this.moteGeo, this.moteMat, this.moteCount);
    this.moteInst.frustumCulled = false;
    this.moteInst.renderOrder = 12;
    this.group.add(this.moteInst);

    for (let i = 0; i < this.moteCount; i++) {
      this.motes.push({
        x: rng.range(-worldWidth * 0.45, worldWidth * 0.45),
        y: rng.range(0.25, 1.55),
        z: rng.range(-worldDepth * 0.45, worldDepth * 0.45),
        life: rng.range(0, 3.0),
        maxLife: rng.range(2.2, 4.2),
      });
    }
  }

  update(dt: number, fluid: FluidSolver, torchX: number, torchZ: number, torchLit: boolean, rng: SeededRng): void {
    const halfW = this.worldWidth * 0.46;
    const halfD = this.worldDepth * 0.46;
    const vertsPerRibbon = (this.segs + 1) * 2;
    const stepDt = 0.036;

    for (let r = 0; r < this.ribbonCount; r++) {
      const seed = this.seeds[r];
      seed.life -= dt;

      const gx = Math.floor(fluid.worldToGridX(seed.x));
      const gz = Math.floor(fluid.worldToGridZ(seed.z));
      const out = gx <= 1 || gx >= fluid.cols - 2 || gz <= 1 || gz >= fluid.rows - 2;
      const inSolid = out || fluid.solid[gz * fluid.cols + gx] !== 0;

      if (seed.life <= 0 || inSolid) {
        seed.x = rng.range(-halfW, halfW);
        seed.y = rng.range(0.32, 1.35);
        seed.z = rng.range(-halfD, halfD);
        seed.maxLife = rng.range(1.1, 2.0);
        seed.life = seed.maxLife;
      }

      const p0 = fluid.probe(seed.x, seed.z);
      seed.x += p0.vx * dt * 0.72;
      seed.z += p0.vz * dt * 0.72;

      const baseV = r * vertsPerRibbon;
      const vis = fluid.isWorldPointVisible(seed.x, seed.z);
      const lifeFade = Math.sin((seed.life / seed.maxLife) * Math.PI);

      // Only show graceful wisps where genuine air flow exists inside open rooms
      if (!vis || p0.speed < 1.15 || lifeFade < 0.03) {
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

      // 1. Trace 15 RK2 streamline samples along velocity field (adding slight organic curl)
      let cx = seed.x;
      let cz = seed.z;
      for (let s = 0; s <= this.segs; s++) {
        this.ptX[s] = cx;
        this.ptZ[s] = cz;
        const pr = fluid.probe(cx, cz);
        this.ptSpd[s] = pr.speed;
        if (s < this.segs) {
          // Gentle perpendicular swirl wave makes streamlines curve smoothly like real air eddies
          const sp = Math.max(0.1, pr.speed);
          const wave = Math.sin(s * 0.55 + seed.phase) * 0.28;
          const vx = pr.vx + (-pr.vz / sp) * wave;
          const vz = pr.vz + (pr.vx / sp) * wave;

          const mx = cx + vx * stepDt * 0.5;
          const mz = cz + vz * stepDt * 0.5;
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

      // 2. Three passes of Laplacian smoothing -> silky continuous curves with ZERO sharp kinks!
      for (let pass = 0; pass < 3; pass++) {
        this.smX[0] = this.ptX[0];
        this.smZ[0] = this.ptZ[0];
        this.smX[this.segs] = this.ptX[this.segs];
        this.smZ[this.segs] = this.ptZ[this.segs];
        for (let s = 1; s < this.segs; s++) {
          this.smX[s] = this.ptX[s - 1] * 0.25 + this.ptX[s] * 0.5 + this.ptX[s + 1] * 0.25;
          this.smZ[s] = this.ptZ[s - 1] * 0.25 + this.ptZ[s] * 0.5 + this.ptZ[s + 1] * 0.25;
        }
        this.ptX.set(this.smX);
        this.ptZ.set(this.smZ);
      }

      // 3. Extrude whisper-soft curved wisp ribbon
      for (let s = 0; s <= this.segs; s++) {
        const t = s / this.segs;
        const prev = Math.max(0, s - 1);
        const next = Math.min(this.segs, s + 1);
        let tx = this.ptX[next] - this.ptX[prev];
        let tz = this.ptZ[next] - this.ptZ[prev];
        const tLen = Math.hypot(tx, tz) + 1e-5;
        tx /= tLen;
        tz /= tLen;
        const perpX = -tz;
        const perpZ = tx;

        const taper = Math.pow(Math.sin(t * Math.PI), 1.4);
        const speedNorm = THREE.MathUtils.clamp((this.ptSpd[s] - 0.9) / 6.5, 0, 1);
        const halfWidth = (0.008 + 0.022 * speedNorm) * taper;

        const py = seed.y + Math.sin(t * Math.PI * 1.4 + seed.phase) * 0.09;
        const px = this.ptX[s];
        const pz = this.ptZ[s];

        const bright = taper * lifeFade * (0.18 + speedNorm * 0.65);
        const cr = bright * 0.68;
        const cg = bright * 0.86;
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

    // 4. Update drifting lit dust motes (catch warm light near matchstick and drift along airflow!)
    for (let i = 0; i < this.moteCount; i++) {
      const m = this.motes[i];
      m.life -= dt;
      if (m.life <= 0) {
        // Respawn around the open facility biased near torchlight
        m.x = torchLit && rng.next() < 0.6 ? torchX + rng.signed() * 5.2 : rng.range(-halfW, halfW);
        m.z = torchLit && rng.next() < 0.6 ? torchZ + rng.signed() * 5.2 : rng.range(-halfD, halfD);
        m.y = rng.range(0.25, 1.55);
        m.maxLife = rng.range(2.2, 4.0);
        m.life = m.maxLife;
      }

      const pr = fluid.probe(m.x, m.z);
      m.x += pr.vx * dt * 0.65;
      m.z += pr.vz * dt * 0.65;
      m.y += Math.sin(m.life * 2.5 + i) * 0.08 * dt;

      const vis = fluid.isWorldPointVisible(m.x, m.z);
      const distTorch = Math.hypot(m.x - torchX, m.z - torchZ);
      const litMask = torchLit ? THREE.MathUtils.clamp(1 - distTorch / 5.5, 0, 1) : 0;
      const sc = vis && litMask > 0.05 ? Math.sin((m.life / m.maxLife) * Math.PI) * litMask * 1.15 : 0;

      this.dummy.position.set(m.x, m.y, m.z);
      this.dummy.scale.setScalar(sc);
      this.dummy.updateMatrix();
      this.moteInst.setMatrixAt(i, this.dummy.matrix);
    }
    this.moteInst.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.moteGeo.dispose();
    this.moteMat.dispose();
  }
}
