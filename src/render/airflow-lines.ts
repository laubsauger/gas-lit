import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { SeededRng } from '../core/rng';
import type { FluidSolver } from '../sim/fluid-solver';

interface AirStreak {
  x: number;
  y: number;
  z: number;
  life: number;
  maxLife: number;
}

/**
 * Real velocity-advected Airflow Streamlines ("Air Lines") + lit dust motes!
 * Invisible in still air; the instant a fan kicks on, a door swings open, a doorway
 * back-blasts, or you flick your arm, crisp tapered wind ribbons visibly curl along
 * the live Navier-Stokes velocity field (strictly masked to open-air visible rooms!).
 */
export class AirflowLinesSystem {
  readonly group = new THREE.Group();
  private readonly maxStreaks = 180;
  private readonly streaks: AirStreak[] = [];
  private readonly inst: THREE.InstancedMesh;
  private readonly geo: THREE.BoxGeometry;
  private readonly mat: MeshBasicNodeMaterial;
  private readonly dummy = new THREE.Object3D();
  private readonly lookTarget = new THREE.Vector3();
  private readonly worldWidth: number;
  private readonly worldDepth: number;

  constructor(worldWidth: number, worldDepth: number, rng: SeededRng) {
    this.worldWidth = worldWidth;
    this.worldDepth = worldDepth;

    // Razor-thin, crisp tapered streak aligned along local +Z
    this.geo = new THREE.BoxGeometry(0.022, 0.018, 0.42);
    this.mat = new MeshBasicNodeMaterial({
      color: 0xdcf4ff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.inst = new THREE.InstancedMesh(this.geo, this.mat, this.maxStreaks);
    this.inst.frustumCulled = false;
    this.inst.renderOrder = 12;
    this.group.add(this.inst);

    for (let i = 0; i < this.maxStreaks; i++) {
      this.streaks.push({
        x: rng.range(-worldWidth * 0.46, worldWidth * 0.46),
        y: rng.range(0.28, 1.45),
        z: rng.range(-worldDepth * 0.46, worldDepth * 0.46),
        life: rng.range(0, 1.4),
        maxLife: rng.range(0.9, 1.8),
      });
    }
  }

  update(dt: number, fluid: FluidSolver, rng: SeededRng): void {
    const halfW = this.worldWidth * 0.47;
    const halfD = this.worldDepth * 0.47;

    for (let i = 0; i < this.maxStreaks; i++) {
      const s = this.streaks[i];
      s.life -= dt;

      const gx = Math.floor(fluid.worldToGridX(s.x));
      const gz = Math.floor(fluid.worldToGridZ(s.z));
      const outOfBounds = gx <= 1 || gx >= fluid.cols - 2 || gz <= 1 || gz >= fluid.rows - 2;
      const inSolid = outOfBounds || fluid.solid[gz * fluid.cols + gx] !== 0;

      if (s.life <= 0 || inSolid) {
        s.x = rng.range(-halfW, halfW);
        s.y = rng.range(0.25, 1.45);
        s.z = rng.range(-halfD, halfD);
        s.maxLife = rng.range(0.85, 1.65);
        s.life = s.maxLife;
      }

      const probe = fluid.probe(s.x, s.z);
      s.x += probe.vx * dt * 1.15;
      s.z += probe.vz * dt * 1.15;

      // Only draw crisp air lines where air is ACTUALLY moving AND inside visible open rooms!
      const visible = fluid.isWorldPointVisible(s.x, s.z);
      const speedNorm = THREE.MathUtils.clamp((probe.speed - 0.55) / 4.2, 0, 1);

      if (!visible || speedNorm <= 0.02) {
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.inst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const lifeCurve = Math.sin((s.life / s.maxLife) * Math.PI);
      const lenScale = (0.45 + speedNorm * 2.4) * lifeCurve;
      const thickScale = (0.55 + speedNorm * 0.65) * lifeCurve;

      this.dummy.position.set(s.x, s.y, s.z);
      this.lookTarget.set(s.x + probe.vx, s.y, s.z + probe.vz);
      this.dummy.lookAt(this.lookTarget);
      this.dummy.scale.set(thickScale, thickScale, lenScale);
      this.dummy.updateMatrix();
      this.inst.setMatrixAt(i, this.dummy.matrix);
    }

    this.inst.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
