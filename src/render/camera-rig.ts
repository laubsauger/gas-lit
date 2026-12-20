import * as THREE from 'three';

function pseudoNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Intimate Concept-A/B 3/4 isometric cutaway diorama camera
 * with trauma^2 screenshake, FOV blast punch, subtle asphyxiation sway, and slow-mo killcam!
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private readonly baseOffset = new THREE.Vector3(-7.4, 9.4, 8.2);
  private readonly currentTarget = new THREE.Vector3(0, 0, 0);
  private readonly desiredTarget = new THREE.Vector3(0, 0, 0);
  private readonly baseFov = 34;

  private trauma = 0;
  private fovPunch = 0;
  private swayIntensity = 0;
  private noiseTime = 0;
  private killcamActive = false;
  private killcamFocus = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.5, 90);
    this.camera.position.copy(this.baseOffset);
    this.camera.lookAt(0, 0, 0);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  snapTo(x: number, z: number): void {
    this.currentTarget.set(x * 0.55, 0, z * 0.45);
    this.desiredTarget.copy(this.currentTarget);
    this.killcamActive = false;
    this.updateCameraTransform(0);
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  punchFov(degrees: number): void {
    this.fovPunch = Math.min(11, this.fovPunch + degrees);
  }

  setSway(amount: number): void {
    this.swayIntensity = THREE.MathUtils.clamp(amount, 0, 1);
  }

  enterKillcam(x: number, z: number): void {
    this.killcamActive = true;
    this.killcamFocus.set(x, 0.6, z);
  }

  exitKillcam(): void {
    this.killcamActive = false;
  }

  update(realDt: number, playerX: number, playerZ: number, aimX: number, aimZ: number): void {
    this.noiseTime += realDt;
    this.trauma = Math.max(0, this.trauma - 1.35 * realDt);

    if (this.fovPunch > 0.001) {
      this.fovPunch *= Math.exp(-realDt / 0.22);
      if (this.fovPunch < 0.001) this.fovPunch = 0;
    }

    if (this.killcamActive) {
      this.desiredTarget.copy(this.killcamFocus);
    } else {
      // Intimate player-centric follow keeping diorama walls, props, and faces large & crisp
      const leadX = THREE.MathUtils.clamp(playerX * 0.78 + (aimX - playerX) * 0.16, -8.5, 8.5);
      const leadZ = THREE.MathUtils.clamp(playerZ * 0.74 + (aimZ - playerZ) * 0.14, -5.5, 5.5);
      this.desiredTarget.set(leadX, 0, leadZ);
    }

    const followRate = this.killcamActive ? 8.5 : 5.2;
    this.currentTarget.lerp(this.desiredTarget, 1 - Math.exp(-realDt * followRate));

    this.updateCameraTransform(realDt);
  }

  private updateCameraTransform(_realDt: number): void {
    // Pull back cleanly on killcam (0.90) so the whole Concept-B blast room, flying boots, and fireball frame dramatically!
    const zoomScale = this.killcamActive ? 0.9 : 1.0;
    const shake = this.trauma * this.trauma;
    const freq = this.noiseTime * 38;
    const ox = 0.72 * shake * pseudoNoise(freq, 1.3);
    const oy = 0.45 * shake * pseudoNoise(freq, 2.7);
    const oz = 0.52 * shake * pseudoNoise(freq, 4.1);

    this.camera.position.set(
      this.currentTarget.x + this.baseOffset.x * zoomScale + ox,
      this.baseOffset.y * zoomScale + oy,
      this.currentTarget.z + this.baseOffset.z * zoomScale + oz,
    );
    this.camera.lookAt(this.currentTarget.x, 0.35, this.currentTarget.z);
    const swayRoll = Math.sin(this.noiseTime * 3.8) * 0.045 * this.swayIntensity;
    this.camera.rotation.z += 0.08 * shake * pseudoNoise(freq, 6.2) + swayRoll;

    const targetFov = this.baseFov + this.fovPunch + (this.killcamActive ? -4 : 0) - this.swayIntensity * 3.5;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
