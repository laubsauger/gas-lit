import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import type { ModelLibrary } from '../assets/model-library';
import type { FloorStencilDef, FloorplanDef, RoomZoneDef } from '../core/types';
import type { FluidSolver } from '../sim/fluid-solver';
import type { HazardSystem } from '../sim/hazards';
import type { MaterialLibrary } from './materials';

interface DoorVisual {
  root: THREE.Group;
  slab: THREE.Group;
  hingePivot: THREE.Group;
  doorType: 'blast-slide' | 'vault-wheel' | 'cage-grate';
  highlightMats: THREE.MeshStandardMaterial[];
  centerX: number;
  centerZ: number;
}

interface BreakerSpark {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface BreakerVisual {
  light: THREE.PointLight;
  arcGroup: THREE.Group;
  arcSegments: THREE.Mesh[];
  arcCore: THREE.Mesh;
  sparkInst: THREE.InstancedMesh;
  sparks: BreakerSpark[];
  burstTimer: number;
  x: number;
  z: number;
  fwdX: number;
  fwdZ: number;
}

interface FanVisual {
  blades: THREE.Group;
  ledMat: MeshStandardNodeMaterial;
  switchLedMat: MeshStandardNodeMaterial;
  switchBoxMat: MeshStandardNodeMaterial;
  cableMat: MeshStandardNodeMaterial;
  switchX: number;
  switchZ: number;
}

interface ValveVisual {
  wheel: THREE.Mesh;
  hissRing: THREE.Mesh;
  dripStream: THREE.Mesh;
  valveX: number;
  valveZ: number;
}

interface BoilerVisual {
  body: THREE.Group;
  needle: THREE.Mesh;
  baseX: number;
  baseZ: number;
}

interface PropaneVisual {
  group: THREE.Group;
  bodyMat: MeshStandardNodeMaterial;
}

interface RoomFogVisual {
  def: RoomZoneDef;
  shroudMesh: THREE.Mesh;
  shroudMat: MeshBasicNodeMaterial;
  opacity: number;
  light: THREE.PointLight | null;
  bulbMat: MeshStandardNodeMaterial | null;
  baseIntensity: number;
}

export class WorldBuilder {
  readonly root = new THREE.Group();
  private readonly levelGroup = new THREE.Group();
  private readonly mats: MaterialLibrary;
  private readonly models: ModelLibrary;

  private doorVisuals: DoorVisual[] = [];
  private fanVisuals: FanVisual[] = [];
  private valveVisuals: ValveVisual[] = [];
  private boilerVisuals: BoilerVisual[] = [];
  private flourVisuals: THREE.Group[] = [];
  private propaneVisuals: PropaneVisual[] = [];
  private breakerVisuals: BreakerVisual[] = [];
  private roomVisuals: RoomFogVisual[] = [];
  private exitBeaconGroup: THREE.Group | null = null;
  private exitDoorLeafL: THREE.Group | null = null;
  private exitDoorLeafR: THREE.Group | null = null;
  private exitLight: THREE.PointLight | null = null;
  private exitWorldPos = { x: 0, z: 0 };
  private ownedMaterials: THREE.Material[] = [];
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedTextures: THREE.Texture[] = [];
  private readonly sparkDummy = new THREE.Object3D();
  private readonly sparkLook = new THREE.Vector3();
  private lastSyncElapsed = 0;

  constructor(mats: MaterialLibrary, models: ModelLibrary) {
    this.mats = mats;
    this.models = models;
    this.root.add(this.levelGroup);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMaterials.push(m);
    return m;
  }

  private trackTex<T extends THREE.Texture>(t: T): T {
    this.ownedTextures.push(t);
    return t;
  }

  /**
   * High-visibility painted yellow/black industrial floor conduit stripe routed directly under
   * switch-to-fan cables so players instantly see WHICH fan a switch controls without any text!
   */
  private addPaintedConduitStripe(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    preferZFirst: boolean,
  ): void {
    const cornerX = preferZFirst ? x0 : x1;
    const cornerZ = preferZFirst ? z1 : z0;

    const addStripe = (ax: number, az: number, bx: number, bz: number) => {
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.12) return;
      const stripe = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(0.18, len)),
        this.mats.hazardStripe,
      );
      stripe.rotation.x = -Math.PI * 0.5;
      stripe.rotation.z = Math.atan2(dx, dz);
      stripe.position.set((ax + bx) * 0.5, 0.013, (az + bz) * 0.5);
      stripe.receiveShadow = true;
      this.levelGroup.add(stripe);
    };

    addStripe(x0, z0, cornerX, cornerZ);
    addStripe(cornerX, cornerZ, x1, z1);
  }

  /**
   * Diegetic weathered industrial floor stencils (e.g. "PROBE [SPACE]", "AIRLOCK →", "FAN SWITCH")
   * painted directly onto the concrete slab so puzzles read cleanly in-world.
   */
  private addFloorStencils(stencils?: FloorStencilDef[]): void {
    if (!stencils || stencils.length === 0) return;
    for (const st of stencils) {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      const ink = st.color ?? '#f4b91a';
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Stencil frame corners (industrial spray-paint look)
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 7;
      ctx.strokeRect(14, 14, 484, 164);

      ctx.fillStyle = 'rgba(10, 12, 16, 0.36)';
      ctx.fillRect(18, 18, 476, 156);

      ctx.globalAlpha = 0.88;
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 54px "Impact", "Arial Black", sans-serif';
      ctx.fillText(st.text, 256, st.subtext ? 76 : 96, 452);

      if (st.subtext) {
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = '#e5e7eb';
        ctx.font = '800 30px "JetBrains Mono", monospace';
        ctx.fillText(st.subtext, 256, 134, 452);
      }

      const tex = this.trackTex(new THREE.CanvasTexture(canvas));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;

      const w = st.width ?? 2.2;
      const h = w * (192 / 512);
      const mat = this.trackMat(
        new MeshStandardNodeMaterial({
          map: tex,
          transparent: true,
          opacity: 0.88,
          roughness: 0.86,
          metalness: 0.05,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        }),
      );
      const mesh = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(w, h)), mat);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.rotation.z = st.rotY ?? 0;
      mesh.position.set(st.x, 0.015, st.z);
      mesh.receiveShadow = true;
      this.levelGroup.add(mesh);
    }
  }

  private addContactShadow(x: number, z: number, radiusX: number, radiusZ = radiusX): void {
    const geo = this.trackGeo(new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2));
    const mesh = new THREE.Mesh(geo, this.mats.contactShadow);
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.position.set(x, 0.011, z);
    this.levelGroup.add(mesh);
  }

  /**
   * Routes a neat 90-degree orthogonal L-shaped floor conduit or brass pipe with rounded
   * elbow joint & mounting clamps — NEVER cutting diagonally across the middle of a room!
   */
  private addOrthogonalRun(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    mat: THREE.Material,
    radius: number,
    y: number,
    preferZFirst: boolean,
  ): void {
    const cornerX = preferZFirst ? x0 : x1;
    const cornerZ = preferZFirst ? z1 : z0;

    const addSeg = (ax: number, az: number, bx: number, bz: number) => {
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.08) return;
      const seg = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(radius, radius, len, 8)),
        mat,
      );
      seg.position.set((ax + bx) * 0.5, y, (az + bz) * 0.5);
      seg.rotation.x = Math.PI * 0.5;
      seg.rotation.z = -Math.atan2(dx, dz);
      seg.castShadow = true;
      seg.receiveShadow = true;
      this.levelGroup.add(seg);

      // Industrial saddle clamps spaced along the run
      const clamps = Math.max(1, Math.floor(len / 1.4));
      for (let c = 1; c <= clamps; c++) {
        const t = c / (clamps + 1);
        const clamp = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(radius * 3.1, radius * 2.2, 0.08)),
          this.mats.darkMetal,
        );
        clamp.position.set(ax + dx * t, y, az + dz * t);
        clamp.rotation.y = Math.atan2(dx, dz);
        this.levelGroup.add(clamp);
      }
    };

    addSeg(x0, z0, cornerX, cornerZ);
    addSeg(cornerX, cornerZ, x1, z1);

    // Rounded 90-degree elbow joint
    const elbow = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(radius * 1.25, 10, 8)), this.mats.darkMetal);
    elbow.position.set(cornerX, y, cornerZ);
    this.levelGroup.add(elbow);
  }

  buildFloorplan(plan: FloorplanDef, hazards: HazardSystem): void {
    this.clearLevel();
    this.exitWorldPos = { x: plan.exit.x, z: plan.exit.z };

    // 1. Concrete floor slab + thick cutaway diorama concrete foundation with exposed rusty rebar rods!
    const floorGeo = this.trackGeo(new THREE.PlaneGeometry(plan.width, plan.depth));
    const floorMesh = new THREE.Mesh(floorGeo, this.mats.floor);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.receiveShadow = true;
    this.levelGroup.add(floorMesh);

    const apronGeo = this.trackGeo(new THREE.BoxGeometry(plan.width + 0.9, 0.72, plan.depth + 0.9));
    const apronMesh = new THREE.Mesh(apronGeo, this.mats.wallTop);
    apronMesh.position.y = -0.37;
    apronMesh.receiveShadow = true;
    this.levelGroup.add(apronMesh);

    // Concept-B protruding rusty rebar stubs jutting from the front cutaway concrete slab edge!
    const rebarGeo = this.trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.65, 6));
    for (let rx = -plan.width * 0.42; rx <= plan.width * 0.42; rx += 2.3) {
      const stub = new THREE.Mesh(rebarGeo, this.mats.doorSteel);
      stub.rotation.x = Math.PI * 0.5;
      stub.rotation.z = Math.sin(rx * 2.1) * 0.22;
      stub.position.set(rx, -0.22 + Math.cos(rx) * 0.08, plan.depth * 0.5 + 0.55);
      this.levelGroup.add(stub);
    }
    for (let rz = -plan.depth * 0.38; rz <= plan.depth * 0.38; rz += 2.4) {
      const stub = new THREE.Mesh(rebarGeo, this.mats.doorSteel);
      stub.rotation.z = Math.PI * 0.5;
      stub.rotation.y = Math.sin(rz * 1.7) * 0.2;
      stub.position.set(-plan.width * 0.5 - 0.55, -0.22 + Math.sin(rz) * 0.08, rz);
      this.levelGroup.add(stub);
    }

    // Scattered concrete rubble chunks & fallen industrial papers along room edges (Concept A/B lived-in ground!)
    const rubbleGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.11, 0));
    const paperGeo = this.trackGeo(new THREE.PlaneGeometry(0.28, 0.2));
    const paperMat = this.trackMat(new MeshStandardNodeMaterial({ color: 0xbfb49b, roughness: 0.92 }));
    for (let k = 0; k < 28; k++) {
      const rx = ((k * 7.31) % (plan.width - 2.6)) - (plan.width * 0.5 - 1.3);
      const rz = ((k * 5.17) % (plan.depth - 2.6)) - (plan.depth * 0.5 - 1.3);
      if (k % 3 === 0) {
        const paper = new THREE.Mesh(paperGeo, paperMat);
        paper.rotation.x = -Math.PI * 0.5;
        paper.rotation.z = k * 1.3;
        paper.position.set(rx, 0.011, rz);
        paper.receiveShadow = true;
        this.levelGroup.add(paper);
      } else {
        const chunk = new THREE.Mesh(rubbleGeo, this.mats.wallTop);
        chunk.scale.set(0.6 + (k % 3) * 0.45, 0.35 + (k % 2) * 0.25, 0.65 + ((k + 1) % 3) * 0.38);
        chunk.rotation.set(k * 0.7, k * 1.1, k * 0.4);
        chunk.position.set(rx, 0.04, rz);
        chunk.castShadow = false;
        chunk.receiveShadow = true;
        this.levelGroup.add(chunk);
      }
    }

    // Diegetic painted concrete floor stencils (orientation & industrial wayfinding)
    this.addFloorStencils(plan.stencils);

    // 2. Concept A & B Cutaway Architecture: front south/west exterior walls cut low (0.44m)
    // so the 3/4 isometric camera looks cleanly INTO the diorama without wall occlusion!
    const wallH = 2.42;
    const halfW = plan.width * 0.5;
    const halfD = plan.depth * 0.5;
    for (const w of plan.walls) {
      const isFrontSouth = w.z > halfD - 0.8 && w.w > 12;
      const isFrontWest = w.x < -halfW + 0.8 && w.d > 10;
      const isCutaway = isFrontSouth || isFrontWest;
      const h = w.height ?? (isCutaway ? 0.44 : wallH);

      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(w.w, h, w.d));
      const body = new THREE.Mesh(bodyGeo, this.mats.wallBody);
      body.position.set(w.x, h * 0.5, w.z);
      body.castShadow = !isCutaway;
      body.receiveShadow = true;
      this.levelGroup.add(body);

      const capGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.06, 0.1, w.d + 0.06));
      const cap = new THREE.Mesh(capGeo, this.mats.wallTop);
      cap.position.set(w.x, h + 0.05, w.z);
      cap.castShadow = false;
      cap.receiveShadow = true;
      this.levelGroup.add(cap);

      const trimGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.1, 0.18, w.d + 0.1));
      const trim = new THREE.Mesh(trimGeo, this.mats.wallTrim);
      trim.position.set(w.x, 0.09, w.z);
      trim.castShadow = false;
      trim.receiveShadow = true;
      this.levelGroup.add(trim);

      if (isCutaway) continue;

      // Exposed rusted steel I-beam flange topping interior partition walls (Concept B architecture!)
      if (w.w < 12 && w.d < 12) {
        const ibeam = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(w.w + 0.14, 0.14, w.d + 0.14)),
          this.mats.doorSteel,
        );
        ibeam.position.set(w.x, h - 0.12, w.z);
        ibeam.castShadow = true;
        this.levelGroup.add(ibeam);
      }

      // Upper wall-mounted horizontal conduit pipe running along tall back walls (Concept A detail!)
      if (w.w >= 14 || w.d >= 12) {
        const isHoriz = w.w >= w.d;
        const pipeLen = (isHoriz ? w.w : w.d) - 1.2;
        const upperPipe = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, pipeLen, 10)),
          this.mats.pipeBrass,
        );
        if (isHoriz) {
          upperPipe.rotation.z = Math.PI * 0.5;
          upperPipe.position.set(w.x, h - 0.36, w.z + (w.z < 0 ? 0.32 : -0.32));
        } else {
          upperPipe.rotation.x = Math.PI * 0.5;
          upperPipe.position.set(w.x + (w.x < 0 ? 0.32 : -0.32), h - 0.36, w.z);
        }
        upperPipe.castShadow = true;
        this.levelGroup.add(upperPipe);
      }
    }

    // 3. Organic irregular dark wet gasoline puddles (multi-lobe ShapeGeometry, NOT straight circles!)
    for (let pi = 0; pi < hazards.puddles.length; pi++) {
      const p = hazards.puddles[pi];
      const shape = new THREE.Shape();
      const lobes = 28;
      for (let i = 0; i <= lobes; i++) {
        const a = (i / lobes) * Math.PI * 2;
        const n1 = Math.sin(a * 3 + pi * 1.9) * 0.22;
        const n2 = Math.cos(a * 5 - pi * 2.7) * 0.12;
        const n3 = Math.sin(a * 7 + pi * 0.8) * 0.06;
        const r = p.radius * (0.78 + n1 + n2 + n3);
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) shape.moveTo(px, py);
        else shape.lineTo(px, py);
      }
      const pGeo = this.trackGeo(new THREE.ShapeGeometry(shape));
      const puddle = new THREE.Mesh(pGeo, this.mats.puddleGas);
      puddle.rotation.x = -Math.PI * 0.5;
      puddle.position.set(p.x, 0.014, p.z);
      this.levelGroup.add(puddle);
    }

    // 3b. True 3D Solid Pitch-Black Room Fog-of-War Volumes + Practical Industrial Corner Sconces
    for (const room of plan.rooms) {
      const shroudMat = this.trackMat(
        new MeshBasicNodeMaterial({
          color: 0x020305,
          transparent: true,
          opacity: 1.0,
          depthWrite: true,
        }),
      );
      const shroudMesh = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(room.w, 2.44, room.d)),
        shroudMat,
      );
      shroudMesh.position.set(room.x, 1.22, room.z);
      shroudMesh.renderOrder = 20;
      this.levelGroup.add(shroudMesh);

      let light: THREE.PointLight | null = null;
      let bulbMat: MeshStandardNodeMaterial | null = null;
      let baseIntensity = 0;

      if (room.light) {
        const lDef = room.light;
        baseIntensity = lDef.intensity;
        const fixture = new THREE.Group();
        fixture.position.set(lDef.x, 2.05, lDef.z);

        const cage = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.16, 0.2, 0.22, 10)),
          this.mats.darkMetal,
        );
        fixture.add(cage);

        bulbMat = this.trackMat(
          new MeshStandardNodeMaterial({
            color: lDef.color,
            emissive: lDef.color,
            emissiveIntensity: 2.8,
            roughness: 0.2,
          }),
        );
        const bulb = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.11, 10, 8)), bulbMat);
        bulb.position.y = -0.1;
        fixture.add(bulb);

        // Practical corner sconce WITHOUT 6-face cubemap shadow pass (saves 18-24 full-scene passes/frame!)
        // Hero matchstick owns dynamic soft shadows; walls + 3D room shrouds keep rooms cleanly dark!
        light = new THREE.PointLight(lDef.color, 0, Math.min(4.8, lDef.distance * 0.72), 2.0);
        light.position.set(0, -0.25, 0);
        light.castShadow = false;
        light.visible = false;
        fixture.add(light);
        this.levelGroup.add(fixture);
      }

      this.roomVisuals.push({
        def: room,
        shroudMesh,
        shroudMat,
        opacity: 1.0,
        light,
        bulbMat,
        baseIntensity,
      });
    }

    // 4. Multi-Type Industrial Doors (Concept B vault-wheel, Concept A blast-slide, vented cage-grate!)
    for (const d of hazards.doors) {
      const doorType = d.def.doorType ?? 'blast-slide';
      const root = new THREE.Group();
      root.position.set(d.def.hingeX, 0, d.def.hingeZ);
      root.rotation.y = -d.def.closedAngle;

      // Recessed steel floor threshold track
      const track = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(d.def.width + 0.3, 0.05, 0.38)),
        this.mats.darkMetal,
      );
      track.position.set(d.def.width * 0.5, 0.025, 0);
      track.receiveShadow = true;
      root.add(track);

      // Heavy steel frame jamb posts + overhead lintel
      const postGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 2.42, 0.44));
      for (const px of [-0.08, d.def.width + 0.08]) {
        const post = new THREE.Mesh(postGeo, this.mats.darkMetal);
        post.position.set(px, 1.21, 0);
        post.castShadow = true;
        root.add(post);
      }
      const lintel = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(d.def.width + 0.36, 0.18, 0.48)),
        this.mats.darkMetal,
      );
      lintel.position.set(d.def.width * 0.5, 2.34, 0);
      lintel.castShadow = true;
      root.add(lintel);

      // Hinge pivot for swinging vault doors, slab child for sliding airlocks/cages
      const hingePivot = new THREE.Group();
      root.add(hingePivot);

      const slab = new THREE.Group();
      const modelKey =
        doorType === 'vault-wheel' ? 'vault-door' : doorType === 'cage-grate' ? 'cage-gate' : 'airlock-door';
      const glbDoor = this.models.clone(modelKey);
      const highlightMats: THREE.MeshStandardMaterial[] = [];
      glbDoor.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
          const cloned = obj.material.clone();
          obj.material = cloned;
          this.ownedMaterials.push(cloned);
          highlightMats.push(cloned);
        }
      });
      glbDoor.scale.set(d.def.width, 1, 1);
      slab.add(glbDoor);
      slab.position.set(d.def.width * 0.5, 0, 0);
      hingePivot.add(slab);

      const dirX = Math.cos(d.def.closedAngle);
      const dirZ = Math.sin(d.def.closedAngle);
      this.levelGroup.add(root);
      this.doorVisuals.push({
        root,
        slab,
        hingePivot,
        doorType,
        highlightMats,
        centerX: d.def.hingeX + dirX * d.def.width * 0.5,
        centerZ: d.def.hingeZ + dirZ * d.def.width * 0.5,
      });
    }

    // 5. Recessed Caged Exhaust Fans (Blender exhaust-fan.glb) & wall switches
    for (const f of hazards.fans) {
      const fanGroup = new THREE.Group();
      fanGroup.position.set(f.def.x, 1.32, f.def.z);
      const yaw = Math.atan2(f.def.dirX, f.def.dirZ);
      fanGroup.rotation.y = yaw;

      const glbFan = this.models.clone('exhaust-fan');
      fanGroup.add(glbFan);

      const blades = new THREE.Group();
      const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 1.12, 0.04));
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, this.mats.hazardStripe);
        blade.rotation.z = (b * Math.PI) / 3;
        blade.rotation.y = 0.25;
        blades.add(blade);
      }
      const hubGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.16, 12));
      const hub = new THREE.Mesh(hubGeo, this.mats.pipeBrass);
      hub.rotation.x = Math.PI * 0.5;
      blades.add(hub);
      fanGroup.add(blades);

      const ledMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0x38f28b,
          emissive: 0x26d977,
          emissiveIntensity: 1.8,
          roughness: 0.25,
        }),
      );
      const ledGeo = this.trackGeo(new THREE.SphereGeometry(0.1, 10, 8));
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(0, 0.84, 0.08);
      fanGroup.add(led);
      this.levelGroup.add(fanGroup);

      // Wall/pedestal fan toggle switch
      const swGroup = new THREE.Group();
      swGroup.position.set(f.def.switchX, 0, f.def.switchZ);
      const pedGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.16, 1.1, 10));
      const ped = new THREE.Mesh(pedGeo, this.mats.darkMetal);
      ped.position.y = 0.55;
      ped.castShadow = true;
      swGroup.add(ped);

      const switchBoxMat = this.trackMat(
        new MeshStandardNodeMaterial({ color: 0x3b4048, roughness: 0.45, metalness: 0.65 }),
      );
      const boxGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.42, 0.28));
      const box = new THREE.Mesh(boxGeo, switchBoxMat);
      box.position.y = 1.15;
      swGroup.add(box);

      const switchLedMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0x38f28b,
          emissive: 0x38f28b,
          emissiveIntensity: 2.0,
          roughness: 0.2,
        }),
      );
      const swLed = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.14, 0.32)), switchLedMat);
      swLed.position.y = 1.18;
      swGroup.add(swLed);
      this.levelGroup.add(swGroup);
      this.addContactShadow(f.def.switchX, f.def.switchZ, 0.52);

      // Neatly routed 90-degree orthogonal armored conduit (hugs wall edges, zero diagonal clutter!)
      const cableMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0x262b34,
          emissive: 0x164a32,
          emissiveIntensity: 0.0,
          roughness: 0.45,
          metalness: 0.65,
        }),
      );
      this.addPaintedConduitStripe(f.def.switchX, f.def.switchZ, f.def.x, f.def.z, true);
      this.addOrthogonalRun(f.def.switchX, f.def.switchZ, f.def.x, f.def.z, cableMat, 0.045, 0.045, true);

      this.fanVisuals.push({
        blades,
        ledMat,
        switchLedMat,
        switchBoxMat,
        cableMat,
        switchX: f.def.switchX,
        switchZ: f.def.switchZ,
      });
    }

    // 6. Linked Air Ducts (intake & exhaust floor grilles connected by overhead brass duct)
    for (const duct of hazards.ducts) {
      const grilleGeo = this.trackGeo(new THREE.BoxGeometry(1.15, 0.08, 1.15));
      const inGrille = new THREE.Mesh(grilleGeo, this.mats.darkMetal);
      inGrille.position.set(duct.inX, 0.04, duct.inZ);
      this.levelGroup.add(inGrille);

      const outGrille = new THREE.Mesh(grilleGeo, this.mats.hazardStripe);
      outGrille.position.set(duct.outX, 0.04, duct.outZ);
      this.levelGroup.add(outGrille);

      // Overhead translucent/metallic duct span so player sees the link!
      const dx = duct.outX - duct.inX;
      const dz = duct.outZ - duct.inZ;
      const len = Math.hypot(dx, dz);
      const pipeGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, len, 10));
      const pipe = new THREE.Mesh(pipeGeo, this.mats.pipeBrass);
      pipe.position.set((duct.inX + duct.outX) * 0.5, 2.55, (duct.inZ + duct.outZ) * 0.5);
      pipe.rotation.z = Math.PI * 0.5;
      pipe.rotation.y = -Math.atan2(dz, dx);
      this.levelGroup.add(pipe);
    }

    // 7. Flanged Brass Pipe Leaks (Blender pipe-manifold.glb) + Red Shutoff Valves
    for (const l of hazards.leaks) {
      const manifold = this.models.clone('pipe-manifold');
      manifold.position.set(l.def.x, 0, l.def.z);
      manifold.rotation.y = Math.atan2(l.def.dirX, l.def.dirZ);
      this.levelGroup.add(manifold);

      // Subtle crisp translucent pressure puff ring at leak nozzle
      const hissMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0xdbeafe,
          emissive: 0x94a3b8,
          emissiveIntensity: 0.4,
          transparent: true,
          opacity: 0.24,
          roughness: 0.5,
          depthWrite: false,
        }),
      );
      const hissRing = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.1, 0.28, 16)), hissMat);
      hissRing.rotation.x = -Math.PI * 0.5;
      hissRing.position.set(l.def.x + l.def.dirX * 0.35, 0.55, l.def.z + l.def.dirZ * 0.35);
      this.levelGroup.add(hissRing);

      // Neatly routed 90-degree orthogonal brass gas pipe connecting leak to shutoff valve
      this.addOrthogonalRun(l.def.x, l.def.z, l.def.valveX, l.def.valveZ, this.mats.pipeBrass, 0.055, 0.06, false);
      this.addContactShadow(l.def.x, l.def.z, 0.45);
      this.addContactShadow(l.def.valveX, l.def.valveZ, 0.45);

      const vPost = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 1.0, 10)),
        this.mats.pipeBrass,
      );
      vPost.position.set(l.def.valveX, 0.5, l.def.valveZ);
      vPost.castShadow = true;
      this.levelGroup.add(vPost);

      const wheel = new THREE.Mesh(
        this.trackGeo(new THREE.TorusGeometry(0.3, 0.07, 8, 16)),
        this.mats.valveRed,
      );
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(l.def.valveX, 1.05, l.def.valveZ);
      wheel.castShadow = true;
      this.levelGroup.add(wheel);

      // Active dripping glossy liquid gasoline stream pouring down from the brass leak nozzle (Concept A detail!)
      const dripMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0xd6e8ee,
          emissive: 0x3b5866,
          emissiveIntensity: 0.45,
          transparent: true,
          opacity: 0.62,
          roughness: 0.08,
          metalness: 0.3,
        }),
      );
      const dripStream = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.022, 0.048, 0.92, 8)), dripMat);
      dripStream.position.set(l.def.x + l.def.dirX * 0.22, 0.46, l.def.z + l.def.dirZ * 0.22);
      this.levelGroup.add(dripStream);

      this.valveVisuals.push({ wheel, hissRing, dripStream, valveX: l.def.valveX, valveZ: l.def.valveZ });
    }

    // 8. Burping Boilers with Pressure Gauge Needle
    for (const b of hazards.boilers) {
      const group = new THREE.Group();
      group.position.set(b.def.x, 0, b.def.z);

      const tank = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.62, 0.68, 1.95, 16)),
        this.mats.boilerIron,
      );
      tank.position.y = 0.98;
      tank.castShadow = true;
      tank.receiveShadow = true;
      group.add(tank);

      const dome = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.62, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        this.mats.pipeBrass,
      );
      dome.position.y = 1.95;
      group.add(dome);

      // Dial face on top so readable from 3/4 camera
      const dial = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16)),
        this.mats.boneClean,
      );
      dial.position.set(0, 2.48, 0.12);
      dial.rotation.x = 0.45;
      group.add(dial);

      const needle = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.05, 0.06, 0.24)),
        this.mats.valveRed,
      );
      needle.position.set(0, 2.53, 0.14);
      group.add(needle);

      this.levelGroup.add(group);
      this.addContactShadow(b.def.x, b.def.z, 0.92);
      this.boilerVisuals.push({ body: group, needle, baseX: b.def.x, baseZ: b.def.z });
    }

    // 9. Plump Burlap Flour Sacks
    for (const s of hazards.flourSacks) {
      const g = new THREE.Group();
      g.position.set(s.def.x, 0, s.def.z);
      const sack = new THREE.Mesh(
        this.trackGeo(new THREE.DodecahedronGeometry(0.46, 1)),
        this.mats.flourBurlap,
      );
      sack.scale.set(1.15, 0.85, 0.95);
      sack.position.y = 0.38;
      sack.castShadow = true;
      sack.receiveShadow = true;
      g.add(sack);

      const knot = new THREE.Mesh(
        this.trackGeo(new THREE.ConeGeometry(0.16, 0.22, 8)),
        this.mats.flourBurlap,
      );
      knot.position.y = 0.82;
      knot.rotation.x = Math.PI;
      g.add(knot);

      this.levelGroup.add(g);
      this.flourVisuals.push(g);
    }

    // 10. Glossy Red Pressurized Propane Canisters
    for (const p of hazards.propaneTanks) {
      const group = new THREE.Group();
      group.position.set(p.x, 0, p.z);
      const bodyMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0xd92626,
          emissive: 0x000000,
          emissiveIntensity: 0,
          roughness: 0.28,
          metalness: 0.38,
        }),
      );
      const cyl = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.95, 14)),
        bodyMat,
      );
      cyl.position.y = 0.48;
      cyl.castShadow = true;
      group.add(cyl);

      const collar = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.22, 12)),
        this.mats.darkMetal,
      );
      collar.position.y = 1.02;
      group.add(collar);

      this.levelGroup.add(group);
      this.propaneVisuals.push({ group, bodyMat });
    }

    // 10b. High-Voltage Electrical Junction Boxes: thick glowing 3D lightning-bolt beams + bouncing spark showers!
    const arcBeamGeo = this.trackGeo(new THREE.BoxGeometry(0.036, 0.036, 1.0));
    const arcBeamMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xe6fcff,
        emissive: 0x5eeeff,
        emissiveIntensity: 8.5,
        roughness: 0.1,
      }),
    );
    const arcCoreMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xffffff,
        emissive: 0x76f2ff,
        emissiveIntensity: 10.0,
        roughness: 0.1,
      }),
    );
    const breakerSparkGeo = this.trackGeo(new THREE.BoxGeometry(0.038, 0.038, 0.3));
    const breakerSparkMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xfff8dc,
        emissive: 0x76eaff,
        emissiveIntensity: 7.5,
        roughness: 0.1,
      }),
    );
    const arcCoreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.14, 1));

    for (const br of hazards.breakers) {
      const g = this.models.clone('breaker-panel');
      g.position.set(br.def.x, 0, br.def.z);
      g.rotation.y = br.def.rotY;
      this.levelGroup.add(g);
      this.addContactShadow(br.def.x, br.def.z, 0.55);

      const fwdX = Math.sin(br.def.rotY);
      const fwdZ = Math.cos(br.def.rotY);
      const faceX = br.def.x + fwdX * 0.24;
      const faceZ = br.def.z + fwdZ * 0.24;

      const arcLight = new THREE.PointLight(0x52e0ff, 0, 6.4, 1.7);
      arcLight.position.set(faceX + fwdX * 0.15, 1.28, faceZ + fwdZ * 0.15);
      this.levelGroup.add(arcLight);

      const arcGroup = new THREE.Group();
      arcGroup.position.set(faceX, 1.24, faceZ);
      arcGroup.rotation.y = br.def.rotY;
      this.levelGroup.add(arcGroup);

      // 12 thick volumetric 3D lightning-bolt segments (2 jagged 6-segment arcs crackling across busbars!)
      const arcSegments: THREE.Mesh[] = [];
      for (let k = 0; k < 12; k++) {
        const seg = new THREE.Mesh(arcBeamGeo, arcBeamMat);
        seg.visible = false;
        seg.renderOrder = 18;
        arcGroup.add(seg);
        arcSegments.push(seg);
      }

      const arcCore = new THREE.Mesh(arcCoreGeo, arcCoreMat);
      arcCore.renderOrder = 19;
      arcCore.visible = false;
      arcGroup.add(arcCore);

      const maxSparks = 28;
      const sparkInst = new THREE.InstancedMesh(breakerSparkGeo, breakerSparkMat, maxSparks);
      sparkInst.frustumCulled = false;
      sparkInst.renderOrder = 18;
      this.sparkDummy.scale.set(0, 0, 0);
      this.sparkDummy.updateMatrix();
      for (let s = 0; s < maxSparks; s++) sparkInst.setMatrixAt(s, this.sparkDummy.matrix);
      sparkInst.instanceMatrix.needsUpdate = true;
      this.levelGroup.add(sparkInst);

      const sparks: BreakerSpark[] = [];
      for (let s = 0; s < maxSparks; s++) {
        sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
      }

      this.breakerVisuals.push({
        light: arcLight,
        arcGroup,
        arcSegments,
        arcCore,
        sparkInst,
        sparks,
        burstTimer: 0,
        x: br.def.x,
        z: br.def.z,
        fwdX,
        fwdZ,
      });
    }

    // 11. Heavy Sliding Steel EXIT AIRLOCK Portal + Entry Airlock Bulkhead!
    const exitGroup = new THREE.Group();
    exitGroup.position.set(plan.exit.x, 0, plan.exit.z);

    // Armored airlock entry threshold + hazard steel frame
    const threshold = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.6, 0.08, 2.2)),
      this.mats.hazardStripe,
    );
    threshold.position.y = 0.04;
    threshold.receiveShadow = true;
    exitGroup.add(threshold);

    // Heavy bulkhead portal frame (left/right jambs + overhead lintel)
    const jambGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 2.45, 0.55));
    for (const jz of [-1.25, 1.25]) {
      const jamb = new THREE.Mesh(jambGeo, this.mats.darkMetal);
      jamb.position.set(1.05, 1.22, jz);
      jamb.castShadow = true;
      exitGroup.add(jamb);
    }
    const lintel = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.38, 0.35, 2.85)), this.mats.darkMetal);
    lintel.position.set(1.05, 2.38, 0);
    exitGroup.add(lintel);

    // Twin sliding airlock exit blast leaves (slide apart cleanly as you approach!)
    const leafL = new THREE.Group();
    const glbExitL = this.models.clone('airlock-door');
    glbExitL.scale.set(1.15, 1, 1);
    glbExitL.rotation.y = Math.PI * 0.5;
    leafL.add(glbExitL);
    leafL.position.set(1.05, 0, -0.58);
    exitGroup.add(leafL);

    const leafR = new THREE.Group();
    const glbExitR = this.models.clone('airlock-door');
    glbExitR.scale.set(1.15, 1, 1);
    glbExitR.rotation.y = Math.PI * 0.5;
    leafR.add(glbExitR);
    leafR.position.set(1.05, 0, 0.58);
    exitGroup.add(leafR);

    // Glowing green overhead airlock exit sign bar
    const beaconGroup = new THREE.Group();
    beaconGroup.position.set(0.82, 2.26, 0);
    const signBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.16, 0.18, 1.45)),
      this.mats.exitGlow,
    );
    beaconGroup.add(signBar);
    exitGroup.add(beaconGroup);

    const exitLight = new THREE.PointLight(0x38f28b, 0, 8.5, 1.6);
    exitLight.position.set(0.4, 2.1, 0);
    exitGroup.add(exitLight);

    this.exitBeaconGroup = beaconGroup;
    this.exitDoorLeafL = leafL;
    this.exitDoorLeafR = leafR;
    this.exitLight = exitLight;
    this.levelGroup.add(exitGroup);

    // Entry Airlock sealed steel bulkhead right behind spawn so you visibly emerged from one!
    const entryDoor = this.models.clone('airlock-door');
    entryDoor.scale.set(2.4, 1, 1);
    entryDoor.rotation.y = Math.PI * 0.5;
    entryDoor.position.set(-11.45, 0, plan.spawn.z);
    this.levelGroup.add(entryDoor);

    // 12. Layered Industrial Prop Kit (crates, drums, workbenches, stocked shelves, cones)
    for (const prop of plan.props) {
      this.addProp(prop.kind, prop.x, prop.z, prop.rotY ?? 0);
    }
  }

  private addProp(kind: string, x: number, z: number, rotY: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;

    if (kind === 'crate') {
      this.addContactShadow(x, z, 0.72);
      g.add(this.models.clone('crate'));
    } else if (kind === 'barrel') {
      this.addContactShadow(x, z, 0.56);
      g.add(this.models.clone('oil-drum'));
    } else if (kind === 'workbench') {
      this.addContactShadow(x, z, 1.35, 0.72);
      const top = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.2, 0.12, 0.95)), this.mats.crateWood);
      top.position.y = 0.92;
      top.castShadow = true;
      top.receiveShadow = true;
      g.add(top);
      const lowerShelf = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.0, 0.06, 0.8)), this.mats.darkMetal);
      lowerShelf.position.y = 0.28;
      lowerShelf.receiveShadow = true;
      g.add(lowerShelf);
      const legGeo = this.trackGeo(new THREE.BoxGeometry(0.1, 0.9, 0.1));
      for (const lx of [-0.98, 0.98]) {
        for (const lz of [-0.38, 0.38]) {
          const leg = new THREE.Mesh(legGeo, this.mats.darkMetal);
          leg.position.set(lx, 0.45, lz);
          leg.castShadow = true;
          g.add(leg);
        }
      }
      // Heavy iron bench vise mounted on corner
      const vise = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.18, 0.22)), this.mats.darkMetal);
      vise.position.set(0.82, 1.06, 0.36);
      vise.castShadow = true;
      g.add(vise);
    } else if (kind === 'shelf') {
      this.addContactShadow(x, z, 1.05, 0.48);
      g.add(this.models.clone('shelf-rack'));
    } else if (kind === 'toolbox') {
      const box = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.54, 0.28, 0.28)), this.mats.valveRed);
      box.position.y = 1.12;
      box.castShadow = true;
      g.add(box);
      const handle = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.05, 0.05)), this.mats.darkMetal);
      handle.position.y = 1.29;
      g.add(handle);
    } else if (kind === 'cone') {
      this.addContactShadow(x, z, 0.36);
      const base = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.42, 0.05, 0.42)), this.mats.coneOrange);
      base.position.y = 0.025;
      g.add(base);
      const cone = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.19, 0.62, 14)), this.mats.coneOrange);
      cone.position.y = 0.34;
      cone.castShadow = true;
      g.add(cone);
    }

    this.levelGroup.add(g);
  }

  sync(
    hazards: HazardSystem,
    elapsed: number,
    highlightPos?: { x: number; z: number } | null,
    fluid?: FluidSolver,
    playerPos?: { x: number; z: number },
  ): void {
    const hlPulse = 0.35 + Math.sin(elapsed * 7.5) * 0.22;

    // Multi-Type Industrial Doors (swinging vault wheel, sliding blast airlock, vented cage gate!)
    // Direct diegetic 3D emissive rim highlight when in reach (ZERO cheap floor rings!)
    for (let i = 0; i < hazards.doors.length; i++) {
      const d = hazards.doors[i];
      const v = this.doorVisuals[i];
      if (!v) continue;
      if (d.blownOff) {
        v.root.position.set(d.flyingX, d.flyingY, d.flyingZ);
        v.root.rotation.set(d.flyingRotX, -d.flyingRotY, 0);
        v.hingePivot.rotation.set(0, 0, 0);
        v.slab.position.set(0, 0, 0);
      } else {
        v.root.position.set(d.def.hingeX, 0, d.def.hingeZ);
        v.root.rotation.set(0, -d.def.closedAngle, 0);
        if (v.doorType === 'vault-wheel') {
          // Swings smoothly around its cast-iron hinges like Concept B's bunker bulkhead!
          const swingAngle = (d.def.openAngle - d.def.closedAngle) * d.openProgress;
          v.hingePivot.rotation.set(0, -swingAngle, 0);
          v.slab.position.set(d.def.width * 0.5, 0, 0);
        } else {
          v.hingePivot.rotation.set(0, 0, 0);
          v.slab.position.set(d.def.width * (0.5 - d.openProgress * 0.92), 0, 0);
        }
      }
      const isTargeted =
        !d.blownOff &&
        Boolean(highlightPos) &&
        Math.hypot(highlightPos!.x - v.centerX, highlightPos!.z - v.centerZ) < 0.7;
      for (const m of v.highlightMats) {
        m.emissive.setHex(isTargeted ? 0xf4a825 : 0x000000);
        m.emissiveIntensity = isTargeted ? hlPulse * 0.22 : 0;
      }
    }

    // Fans + diegetic switch box rim highlight when in reach
    for (let i = 0; i < hazards.fans.length; i++) {
      const f = hazards.fans[i];
      const v = this.fanVisuals[i];
      if (!v) continue;
      v.blades.rotation.z = f.spinAngle;
      const col = f.on ? 0x38f28b : 0xff3b3b;
      v.ledMat.color.setHex(col);
      v.ledMat.emissive.setHex(col);
      v.switchLedMat.color.setHex(col);
      v.switchLedMat.emissive.setHex(col);
      v.cableMat.emissive.setHex(f.on ? 0x26d977 : 0x0b0d12);
      v.cableMat.emissiveIntensity = f.on ? 0.55 : 0.0;

      const isTargeted =
        Boolean(highlightPos) && Math.hypot(highlightPos!.x - v.switchX, highlightPos!.z - v.switchZ) < 0.7;
      v.switchBoxMat.emissive.setHex(isTargeted ? 0xf4b91a : 0x000000);
      v.switchBoxMat.emissiveIntensity = isTargeted ? hlPulse * 1.4 : 0;
    }

    // Pipe valves + diegetic wheel highlight when in reach
    for (let i = 0; i < hazards.leaks.length; i++) {
      const l = hazards.leaks[i];
      const v = this.valveVisuals[i];
      if (!v) continue;
      const sealed = l.shutoffRemainingSec > 0;
      v.wheel.material = sealed ? this.mats.valveGreen : this.mats.valveRed;
      const isTargeted =
        Boolean(highlightPos) && Math.hypot(highlightPos!.x - v.valveX, highlightPos!.z - v.valveZ) < 0.7;
      v.wheel.scale.setScalar(isTargeted ? 1.12 + Math.sin(elapsed * 8) * 0.06 : 1.0);
      v.hissRing.visible = !sealed;
      v.dripStream.visible = !sealed;
      if (!sealed) {
        const pulse = 0.6 + ((elapsed * 3.2 + i * 0.4) % 1) * 1.1;
        v.hissRing.scale.setScalar(pulse);
        v.dripStream.scale.set(0.85 + Math.sin(elapsed * 22 + i) * 0.25, 1, 0.85 + Math.cos(elapsed * 19) * 0.25);
      }
    }

    // Boilers shake violently right before burping!
    for (let i = 0; i < hazards.boilers.length; i++) {
      const b = hazards.boilers[i];
      const v = this.boilerVisuals[i];
      if (!v) continue;
      v.needle.rotation.y = -b.pressureRatio * Math.PI * 1.4;
      const rattle = b.pressureRatio > 0.72 ? (b.pressureRatio - 0.72) * 0.35 : 0;
      v.body.position.set(
        v.baseX + Math.sin(elapsed * 55 + i) * rattle,
        0,
        v.baseZ + Math.cos(elapsed * 61 + i) * rattle,
      );
    }

    // Flour sacks hide when burst
    for (let i = 0; i < hazards.flourSacks.length; i++) {
      const s = hazards.flourSacks[i];
      const v = this.flourVisuals[i];
      if (v) v.visible = !s.burst;
    }

    // Propane canisters glow hot & rocket
    for (let i = 0; i < hazards.propaneTanks.length; i++) {
      const p = hazards.propaneTanks[i];
      const v = this.propaneVisuals[i];
      if (!v) continue;
      v.group.visible = !p.exploded;
      if (!p.exploded) {
        const wob = p.heat > 0.2 ? Math.sin(elapsed * 42) * 0.14 * p.heat : 0;
        v.group.position.set(p.x, p.rocketing ? 0.35 : 0, p.z);
        v.group.rotation.set(p.rocketing ? 0.8 : wob, p.rotY, wob);
        v.bodyMat.emissive.setHex(0xff5500);
        v.bodyMat.emissiveIntensity = p.heat * 2.2;
      }
    }

    const dt = Math.min(0.05, Math.max(0.001, elapsed - this.lastSyncElapsed));
    this.lastSyncElapsed = elapsed;

    // Sparking high-voltage electrical breakers: live jagged lightning arcs + bouncing spark showers!
    for (let i = 0; i < hazards.breakers.length; i++) {
      const br = hazards.breakers[i];
      const bv = this.breakerVisuals[i];
      if (!bv) continue;
      const open = !fluid || fluid.isWorldPointVisible(bv.x, bv.z);
      const active = open && br.sparking;
      bv.arcGroup.visible = active;
      bv.sparkInst.visible = open;

      if (!active) {
        bv.light.intensity = 0;
        bv.burstTimer = 0;
      } else {
        if (br.justSparked) {
          bv.burstTimer = 0.36;
          // Emit a shower of bright blue-white sparks flying outward from the breaker face!
          const faceX = bv.x + bv.fwdX * 0.26;
          const faceZ = bv.z + bv.fwdZ * 0.26;
          let spawned = 0;
          for (let s = 0; s < bv.sparks.length && spawned < 16; s++) {
            const sp = bv.sparks[s];
            if (!sp.active) {
              const h1 = Math.sin(elapsed * 91.7 + s * 13.3 + i * 7.1) * 0.5;
              const h2 = Math.cos(elapsed * 67.3 + s * 19.1 + i * 3.7) * 0.5;
              sp.active = true;
              sp.x = faceX + h1 * 0.26;
              sp.y = 1.18 + h2 * 0.3;
              sp.z = faceZ + h2 * 0.26;
              const sideX = -bv.fwdZ;
              const sideZ = bv.fwdX;
              const outSpd = 2.0 + Math.abs(h1) * 3.8;
              sp.vx = bv.fwdX * outSpd + sideX * h2 * 3.8;
              sp.vy = 1.4 + Math.abs(h2) * 3.4;
              sp.vz = bv.fwdZ * outSpd + sideZ * h1 * 3.8;
              sp.maxLife = 0.38 + Math.abs(h1) * 0.38;
              sp.life = sp.maxLife;
              spawned++;
            }
          }
        }

        if (bv.burstTimer > 0) {
          bv.burstTimer = Math.max(0, bv.burstTimer - dt);
        }
        const idleCrackle = Math.sin(elapsed * 26 + i * 5) > 0.55 && Math.cos(elapsed * 59 + i * 2) > -0.15;
        const arcOn = bv.burstTimer > 0 || idleCrackle;

        bv.arcCore.visible = arcOn;
        if (arcOn) {
          bv.arcCore.scale.setScalar(bv.burstTimer > 0 ? 1.0 + Math.sin(elapsed * 95) * 0.45 : 0.62);
          bv.arcCore.rotation.set(elapsed * 18, elapsed * 24, 0);
        }

        // Position 12 thick volumetric 3D lightning-bolt beam segments (2 jagged 6-segment bolts!)
        for (let bolt = 0; bolt < 2; bolt++) {
          const boltOn = arcOn && (bolt === 0 || bv.burstTimer > 0.04);
          const yStart = -0.26 + bolt * 0.14;
          const yEnd = 0.28 - bolt * 0.12;
          let prevX = -0.22;
          let prevY = yStart;
          let prevZ = 0.04;
          for (let s = 0; s < 6; s++) {
            const seg = bv.arcSegments[bolt * 6 + s];
            seg.visible = boltOn;
            if (!boltOn) continue;
            const t = (s + 1) / 6;
            const midMask = Math.sin(t * Math.PI);
            const nx = -0.22 + t * 0.44 + Math.sin(elapsed * 124 + s * 17.3 + bolt * 9.1 + i * 4) * 0.18 * midMask;
            const ny = yStart + (yEnd - yStart) * t + Math.cos(elapsed * 98 + s * 11.7 + bolt * 5) * 0.12 * midMask;
            const nz = 0.04 + Math.abs(Math.sin(elapsed * 137 + s * 7.9 + bolt * 13)) * 0.28 * midMask;

            const dx = nx - prevX;
            const dy = ny - prevY;
            const dz = nz - prevZ;
            const len = Math.max(0.02, Math.hypot(dx, dy, dz));
            seg.position.set((prevX + nx) * 0.5, (prevY + ny) * 0.5, (prevZ + nz) * 0.5);
            this.sparkLook.set(nx, ny, nz);
            seg.lookAt(bv.arcGroup.localToWorld(this.sparkLook.clone()));
            seg.scale.set(bolt === 0 ? 1.0 : 0.72, bolt === 0 ? 1.0 : 0.72, len);
            prevX = nx;
            prevY = ny;
            prevZ = nz;
          }
        }

        bv.light.intensity = bv.burstTimer > 0 ? 18 + Math.sin(elapsed * 115) * 6 : idleCrackle ? 8.5 : 1.4;
      }

      // Step & render flying hot electrical sparks with gravity + concrete floor bounce
      for (let s = 0; s < bv.sparks.length; s++) {
        const sp = bv.sparks[s];
        if (!sp.active) {
          this.sparkDummy.scale.set(0, 0, 0);
          this.sparkDummy.updateMatrix();
          bv.sparkInst.setMatrixAt(s, this.sparkDummy.matrix);
          continue;
        }
        sp.life -= dt;
        if (sp.life <= 0) {
          sp.active = false;
          this.sparkDummy.scale.set(0, 0, 0);
          this.sparkDummy.updateMatrix();
          bv.sparkInst.setMatrixAt(s, this.sparkDummy.matrix);
          continue;
        }
        sp.vy -= 13.5 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        if (sp.y < 0.04) {
          sp.y = 0.04;
          sp.vy = Math.abs(sp.vy) * 0.48;
          sp.vx *= 0.72;
          sp.vz *= 0.72;
        }
        const frac = sp.life / sp.maxLife;
        this.sparkDummy.position.set(sp.x, sp.y, sp.z);
        this.sparkLook.set(sp.x + sp.vx, sp.y + sp.vy, sp.z + sp.vz);
        this.sparkDummy.lookAt(this.sparkLook);
        this.sparkDummy.scale.set(frac, frac, Math.max(0.35, Math.hypot(sp.vx, sp.vy, sp.vz) * 0.22) * frac);
        this.sparkDummy.updateMatrix();
        bv.sparkInst.setMatrixAt(s, this.sparkDummy.matrix);
      }
      bv.sparkInst.instanceMatrix.needsUpdate = true;
    }

    // Sliding Steel Exit Airlock — leaves smoothly part open as you approach!
    if (this.exitBeaconGroup && this.exitLight) {
      const exitVisible = !fluid || fluid.isWorldPointVisible(this.exitWorldPos.x, this.exitWorldPos.z);
      this.exitBeaconGroup.visible = exitVisible;
      this.exitLight.intensity = exitVisible ? 5.6 + Math.sin(elapsed * 5) * 1.2 : 0;

      if (this.exitDoorLeafL && this.exitDoorLeafR && playerPos) {
        const dist = Math.hypot(playerPos.x - this.exitWorldPos.x, playerPos.z - this.exitWorldPos.z);
        const openAmt = exitVisible && dist < 3.6 ? THREE.MathUtils.clamp((3.6 - dist) / 2.2, 0, 1) : 0;
        this.exitDoorLeafL.position.z = -0.58 - openAmt * 0.85;
        this.exitDoorLeafR.position.z = 0.58 + openAmt * 0.85;
      }
    }

    // 3D Room Fog-of-War Volumes & Practical Corner Sconces (strictly dark until door opens!)
    // Sample a 3x3 grid of interior points so a baffle wall at the room center NEVER blocks room reveal!
    for (let i = 0; i < this.roomVisuals.length; i++) {
      const rv = this.roomVisuals[i];
      let open = !fluid;
      if (fluid) {
        const dx = rv.def.w * 0.28;
        const dz = rv.def.d * 0.28;
        outer: for (let sx = -1; sx <= 1; sx++) {
          for (let sz = -1; sz <= 1; sz++) {
            if (fluid.isWorldPointVisible(rv.def.x + sx * dx, rv.def.z + sz * dz)) {
              open = true;
              break outer;
            }
          }
        }
      }
      const targetOp = open ? 0 : 1;
      rv.opacity += (targetOp - rv.opacity) * 0.18;
      if (rv.opacity < 0.015) {
        rv.opacity = 0;
        rv.shroudMesh.visible = false;
      } else {
        rv.shroudMesh.visible = true;
        rv.shroudMat.opacity = rv.opacity;
      }

      if (rv.light && rv.bulbMat) {
        if (!open) {
          rv.light.intensity = 0;
          rv.light.visible = false;
          rv.bulbMat.emissiveIntensity = 0;
        } else {
          rv.light.visible = true;
          const flick = rv.def.light?.flicker
            ? 0.85 + Math.sin(elapsed * 19 + i * 3) * 0.08 + (Math.sin(elapsed * 53 + i) > 0.94 ? -0.35 : 0)
            : 1.0;
          rv.light.intensity = rv.baseIntensity * 0.65 * Math.max(0.2, flick) * (1 - rv.opacity);
          rv.bulbMat.emissiveIntensity = 2.8 * Math.max(0.2, flick);
        }
      }
    }
  }

  private clearLevel(): void {
    while (this.levelGroup.children.length > 0) {
      this.levelGroup.remove(this.levelGroup.children[0]);
    }
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
    this.ownedGeometries = [];
    this.ownedMaterials = [];
    this.ownedTextures = [];
    this.doorVisuals = [];
    this.fanVisuals = [];
    this.valveVisuals = [];
    this.boilerVisuals = [];
    this.flourVisuals = [];
    this.propaneVisuals = [];
    this.breakerVisuals = [];
    this.roomVisuals = [];
    this.exitBeaconGroup = null;
    this.exitDoorLeafL = null;
    this.exitDoorLeafR = null;
    this.exitLight = null;
  }

  dispose(): void {
    this.clearLevel();
  }
}
