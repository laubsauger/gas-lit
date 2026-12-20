import * as THREE from 'three';

export interface InputSnapshot {
  moveX: number;
  moveZ: number;
  pointerNdcX: number;
  pointerNdcY: number;
  worldAimX: number;
  worldAimZ: number;
  aimVelX: number;
  aimVelZ: number;
  aimSpeed: number;
  leftDown: boolean;
  leftPressed: boolean;
  rightDown: boolean;
  rightReleased: boolean;
  creeping: boolean;
  probeDown: boolean;
  scanPressed: boolean;
  strikePressed: boolean;
  tossPressed: boolean;
  retryPressed: boolean;
  mutePressed: boolean;
  pausePressed: boolean;
}

export class InputController {
  private readonly keys = new Set<string>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.95);
  private readonly hitPoint = new THREE.Vector3();
  private readonly ndc = new THREE.Vector2(0, 0);

  private worldAimX = 0;
  private worldAimZ = 0;
  private prevAimX = 0;
  private prevAimZ = 0;
  private aimVelX = 0;
  private aimVelZ = 0;
  private hasAim = false;

  private leftDown = false;
  private leftPressed = false;
  private rightDown = false;
  private rightReleased = false;
  private scanPressed = false;
  private strikePressed = false;
  private tossPressed = false;
  private retryPressed = false;
  private mutePressed = false;
  private pausePressed = false;

  private readonly domElement: HTMLElement;
  private onUserGesture?: () => void;

  constructor(domElement: HTMLElement, onUserGesture?: () => void) {
    this.domElement = domElement;
    this.onUserGesture = onUserGesture;
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.onUserGesture?.();
    const code = e.code;
    if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
      e.preventDefault();
    }
    if (!e.repeat) {
      if (code === 'Space') this.scanPressed = true;
      if (code === 'KeyE' || code === 'KeyF') this.strikePressed = true;
      if (code === 'KeyQ') this.tossPressed = true;
      if (code === 'KeyR') this.retryPressed = true;
      if (code === 'KeyM') this.mutePressed = true;
      if (code === 'Escape' || code === 'KeyP') this.pausePressed = true;
    }
    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.leftDown = false;
    this.rightDown = false;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.onUserGesture?.();
    this.handlePointerMove(e);
    if (e.button === 0) {
      this.leftDown = true;
      this.leftPressed = true;
    } else if (e.button === 2) {
      this.rightDown = true;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.leftDown = false;
    } else if (e.button === 2) {
      if (this.rightDown) this.rightReleased = true;
      this.rightDown = false;
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  /**
   * Projects pointer into the world XZ plane and computes smoothed flick velocity
   * for spring-arm fanning and slapping.
   */
  sample(camera: THREE.Camera, dt: number): InputSnapshot {
    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;

    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    this.raycaster.setFromCamera(this.ndc, camera);
    if (this.raycaster.ray.intersectPlane(this.groundPlane, this.hitPoint)) {
      if (!this.hasAim) {
        this.prevAimX = this.hitPoint.x;
        this.prevAimZ = this.hitPoint.z;
        this.hasAim = true;
      }
      this.worldAimX = this.hitPoint.x;
      this.worldAimZ = this.hitPoint.z;

      const invDt = dt > 0.0001 ? 1 / dt : 60;
      const rawVx = THREE.MathUtils.clamp((this.worldAimX - this.prevAimX) * invDt, -28, 28);
      const rawVz = THREE.MathUtils.clamp((this.worldAimZ - this.prevAimZ) * invDt, -28, 28);
      const blend = 1 - Math.exp(-dt * 18);
      this.aimVelX += (rawVx - this.aimVelX) * blend;
      this.aimVelZ += (rawVz - this.aimVelZ) * blend;
      this.prevAimX = this.worldAimX;
      this.prevAimZ = this.worldAimZ;
    }

    const snap: InputSnapshot = {
      moveX,
      moveZ,
      pointerNdcX: this.ndc.x,
      pointerNdcY: this.ndc.y,
      worldAimX: this.worldAimX,
      worldAimZ: this.worldAimZ,
      aimVelX: this.aimVelX,
      aimVelZ: this.aimVelZ,
      aimSpeed: Math.hypot(this.aimVelX, this.aimVelZ),
      leftDown: this.leftDown,
      leftPressed: this.leftPressed,
      rightDown: this.rightDown,
      rightReleased: this.rightReleased,
      creeping: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      probeDown: this.keys.has('Space'),
      scanPressed: this.scanPressed,
      strikePressed: this.strikePressed,
      tossPressed: this.tossPressed,
      retryPressed: this.retryPressed,
      mutePressed: this.mutePressed,
      pausePressed: this.pausePressed,
    };

    this.leftPressed = false;
    this.rightReleased = false;
    this.scanPressed = false;
    this.strikePressed = false;
    this.tossPressed = false;
    this.retryPressed = false;
    this.mutePressed = false;
    this.pausePressed = false;

    return snap;
  }

  /** Allows automated QA / test hooks to inject deterministic keyboard/aim state. */
  setVirtualState(partial: Partial<{ moveX: number; moveZ: number; aimX: number; aimZ: number; scan: boolean; left: boolean; strike: boolean }>): void {
    this.keys.delete('KeyW');
    this.keys.delete('KeyS');
    this.keys.delete('KeyA');
    this.keys.delete('KeyD');
    if (partial.moveX && partial.moveX < -0.2) this.keys.add('KeyA');
    if (partial.moveX && partial.moveX > 0.2) this.keys.add('KeyD');
    if (partial.moveZ && partial.moveZ < -0.2) this.keys.add('KeyW');
    if (partial.moveZ && partial.moveZ > 0.2) this.keys.add('KeyS');
    if (partial.aimX !== undefined) {
      this.worldAimX = partial.aimX;
      this.prevAimX = partial.aimX;
      this.hasAim = true;
    }
    if (partial.aimZ !== undefined) {
      this.worldAimZ = partial.aimZ;
      this.prevAimZ = partial.aimZ;
      this.hasAim = true;
    }
    if (partial.scan) this.scanPressed = true;
    if (partial.left) this.leftPressed = true;
    if (partial.strike) this.strikePressed = true;
  }
}
