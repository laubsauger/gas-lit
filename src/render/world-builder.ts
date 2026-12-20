import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { FloorplanDef } from '../core/types';
import type { FluidSolver } from '../sim/fluid-solver';
import type { HazardSystem } from '../sim/hazards';
import type { MaterialLibrary } from './materials';

interface DoorVisual {
  pivot: THREE.Group;
  panel: THREE.Mesh;
}

interface FanVisual {
  blades: THREE.Group;
  ledMat: MeshStandardNodeMaterial;
  switchLedMat: MeshStandardNodeMaterial;
  cableMat: MeshStandardNodeMaterial;
}

interface ValveVisual {
  wheel: THREE.Mesh;
  hissRing: THREE.Mesh;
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

export class WorldBuilder {
  readonly root = new THREE.Group();
  private readonly levelGroup = new THREE.Group();
  private readonly mats: MaterialLibrary;

  private doorVisuals: DoorVisual[] = [];
  private fanVisuals: FanVisual[] = [];
  private valveVisuals: ValveVisual[] = [];
  private boilerVisuals: BoilerVisual[] = [];
  private flourVisuals: THREE.Group[] = [];
  private propaneVisuals: PropaneVisual[] = [];
  private exitBeaconGroup: THREE.Group | null = null;
  private exitLight: THREE.PointLight | null = null;
  private exitWorldPos = { x: 0, z: 0 };
  private interactRing: THREE.Mesh | null = null;
  private ownedMaterials: THREE.Material[] = [];
  private ownedGeometries: THREE.BufferGeometry[] = [];

  constructor(mats: MaterialLibrary) {
    this.mats = mats;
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

    // 1. Concrete floor slab + exterior rim
    const floorGeo = this.trackGeo(new THREE.PlaneGeometry(plan.width, plan.depth));
    const floorMesh = new THREE.Mesh(floorGeo, this.mats.floor);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.receiveShadow = true;
    this.levelGroup.add(floorMesh);

    const apronGeo = this.trackGeo(new THREE.BoxGeometry(plan.width + 1.4, 0.5, plan.depth + 1.4));
    const apronMesh = new THREE.Mesh(apronGeo, this.mats.wallTop);
    apronMesh.position.y = -0.26;
    apronMesh.receiveShadow = true;
    this.levelGroup.add(apronMesh);

    // 2. Authored walls with cutaway dark cap & industrial baseboard
    const wallH = 2.35;
    for (const w of plan.walls) {
      const h = w.height ?? wallH;
      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(w.w, h, w.d));
      const body = new THREE.Mesh(bodyGeo, this.mats.wallBody);
      body.position.set(w.x, h * 0.5, w.z);
      body.castShadow = true;
      body.receiveShadow = true;
      this.levelGroup.add(body);

      // Cutaway top rim (casts shadow so walls are 100% light-tight and never see-through!)
      const capGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.06, 0.1, w.d + 0.06));
      const cap = new THREE.Mesh(capGeo, this.mats.wallTop);
      cap.position.set(w.x, h + 0.05, w.z);
      cap.castShadow = true;
      cap.receiveShadow = true;
      this.levelGroup.add(cap);

      // Baseboard trim + soft floor AO skirt along wall base
      const trimGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.1, 0.18, w.d + 0.1));
      const trim = new THREE.Mesh(trimGeo, this.mats.wallTrim);
      trim.position.set(w.x, 0.09, w.z);
      trim.castShadow = true;
      trim.receiveShadow = true;
      this.levelGroup.add(trim);
    }

    // 3. Glossy iridescent gasoline puddles
    for (const p of hazards.puddles) {
      const pGeo = this.trackGeo(new THREE.CircleGeometry(p.radius, 28));
      const puddle = new THREE.Mesh(pGeo, this.mats.puddleGas);
      puddle.rotation.x = -Math.PI * 0.5;
      puddle.position.set(p.x, 0.012, p.z);
      puddle.scale.set(1.08, 0.92, 1);
      this.levelGroup.add(puddle);
    }

    // 4. Authored reinforced steel doors (ribbed panel, porthole frame, push bar, bolted hinges)
    for (const d of hazards.doors) {
      const pivot = new THREE.Group();
      pivot.position.set(d.def.hingeX, 0, d.def.hingeZ);

      const panelGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width, 2.25, 0.24));
      const panel = new THREE.Mesh(panelGeo, this.mats.doorSteel);
      panel.position.set(d.def.width * 0.5, 1.13, 0);
      panel.castShadow = true;
      panel.receiveShadow = true;
      pivot.add(panel);

      // Vertical reinforcement steel stiles
      const stileGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 2.26, 0.28));
      for (const sx of [-d.def.width * 0.46, d.def.width * 0.46]) {
        const stile = new THREE.Mesh(stileGeo, this.mats.darkMetal);
        stile.position.set(sx, 0, 0);
        panel.add(stile);
      }

      const stripeGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width - 0.24, 0.34, 0.27));
      const stripe = new THREE.Mesh(stripeGeo, this.mats.hazardStripe);
      stripe.position.set(0, -0.45, 0);
      panel.add(stripe);

      // Reinforced porthole window frame near upper center
      const portRing = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.24, 0.05, 8, 16)), this.mats.darkMetal);
      portRing.position.set(0.15, 0.46, 0.12);
      panel.add(portRing);

      const barGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width * 0.68, 0.09, 0.34));
      const bar = new THREE.Mesh(barGeo, this.mats.valveRed);
      bar.position.set(0, 0.02, 0);
      panel.add(bar);

      // Heavy hinge post + knuckles
      const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 2.35, 12));
      const post = new THREE.Mesh(postGeo, this.mats.darkMetal);
      post.position.set(d.def.hingeX, 1.18, d.def.hingeZ);
      post.castShadow = true;
      this.levelGroup.add(post);

      this.levelGroup.add(pivot);
      this.doorVisuals.push({ pivot, panel });
    }

    // 5. Industrial ventilation fans & toggle switches
    for (const f of hazards.fans) {
      const fanGroup = new THREE.Group();
      fanGroup.position.set(f.def.x, 1.3, f.def.z);
      const yaw = Math.atan2(f.def.dirX, f.def.dirZ);
      fanGroup.rotation.y = yaw;

      const ringGeo = this.trackGeo(new THREE.TorusGeometry(0.72, 0.13, 12, 24));
      const ring = new THREE.Mesh(ringGeo, this.mats.darkMetal);
      ring.castShadow = true;
      fanGroup.add(ring);

      // Protective steel wire safety grille cross-bars across fan front
      const grilleGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 1.38, 6));
      const g1 = new THREE.Mesh(grilleGeo, this.mats.darkMetal);
      g1.position.z = 0.14;
      fanGroup.add(g1);
      const g2 = new THREE.Mesh(grilleGeo, this.mats.darkMetal);
      g2.rotation.z = Math.PI * 0.5;
      g2.position.z = 0.14;
      fanGroup.add(g2);

      const blades = new THREE.Group();
      const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 1.12, 0.06));
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, this.mats.hazardStripe);
        blade.rotation.z = (b * Math.PI) / 3;
        blade.rotation.y = 0.25;
        blades.add(blade);
      }
      const hubGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 12));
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

      const boxGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.42, 0.28));
      const box = new THREE.Mesh(boxGeo, this.mats.hazardStripe);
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
      this.addOrthogonalRun(f.def.switchX, f.def.switchZ, f.def.x, f.def.z, cableMat, 0.045, 0.045, true);

      this.fanVisuals.push({ blades, ledMat, switchLedMat, cableMat });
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

    // 7. Hissing Pipe Leaks + Red Shutoff Valves (linked by brass floor pipe; no goofy green cone!)
    for (const l of hazards.leaks) {
      const pipeGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 1.3, 12));
      const pipe = new THREE.Mesh(pipeGeo, this.mats.pipeBrass);
      pipe.position.set(l.def.x, 0.65, l.def.z);
      pipe.castShadow = true;
      this.levelGroup.add(pipe);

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

      this.valveVisuals.push({ wheel, hissRing });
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

    // 11. Exit Hatch + Rotating Green Beacon
    const exitGroup = new THREE.Group();
    exitGroup.position.set(plan.exit.x, 0, plan.exit.z);

    const pad = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(plan.exit.radius, plan.exit.radius + 0.12, 0.08, 24)),
      this.mats.hazardStripe,
    );
    pad.position.y = 0.04;
    pad.receiveShadow = true;
    exitGroup.add(pad);

    const ring = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(plan.exit.radius * 0.78, 0.08, 10, 24)),
      this.mats.exitGlow,
    );
    ring.rotation.x = Math.PI * 0.5;
    ring.position.y = 0.1;
    exitGroup.add(ring);

    const beaconGroup = new THREE.Group();
    beaconGroup.position.y = 1.65;
    const beaconCore = new THREE.Mesh(
      this.trackGeo(new THREE.OctahedronGeometry(0.32, 0)),
      this.mats.exitGlow,
    );
    beaconGroup.add(beaconCore);
    exitGroup.add(beaconGroup);

    const exitLight = new THREE.PointLight(0x38f28b, 5.5, 8.5, 1.8);
    exitLight.position.set(0, 1.8, 0);
    exitGroup.add(exitLight);

    this.exitBeaconGroup = beaconGroup;
    this.exitLight = exitLight;
    this.levelGroup.add(exitGroup);

    // 12. Layered Industrial Prop Kit (crates, drums, workbenches, shelves, cones)
    for (const prop of plan.props) {
      this.addProp(prop.kind, prop.x, prop.z, prop.rotY ?? 0);
    }

    // 13. Pulsing floor ring highlighting the nearest interactable (door, fan switch, gas valve)
    const ringMat = this.trackMat(
      new MeshStandardNodeMaterial({
        color: 0xf4b91a,
        emissive: 0xf4b91a,
        emissiveIntensity: 2.2,
        transparent: true,
        opacity: 0.8,
        roughness: 0.2,
        depthWrite: false,
      }),
    );
    const interactRing = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.55, 0.72, 24)), ringMat);
    interactRing.rotation.x = -Math.PI * 0.5;
    interactRing.position.y = 0.06;
    interactRing.visible = false;
    this.interactRing = interactRing;
    this.levelGroup.add(interactRing);
  }

  private addProp(kind: string, x: number, z: number, rotY: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;

    if (kind === 'crate') {
      this.addContactShadow(x, z, 0.72);
      const inner = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.84, 0.84, 0.84)), this.mats.crateWood);
      inner.position.y = 0.47;
      inner.castShadow = true;
      inner.receiveShadow = true;
      g.add(inner);
      // Heavy framed outer timber rails
      const railGeo = this.trackGeo(new THREE.BoxGeometry(0.96, 0.11, 0.96));
      for (const ry of [0.06, 0.88]) {
        const rail = new THREE.Mesh(railGeo, this.mats.crateWood);
        rail.position.y = ry;
        rail.castShadow = true;
        g.add(rail);
      }
      const cornerGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.94, 0.11));
      for (const cx of [-0.43, 0.43]) {
        for (const cz of [-0.43, 0.43]) {
          const post = new THREE.Mesh(cornerGeo, this.mats.crateWood);
          post.position.set(cx, 0.47, cz);
          post.castShadow = true;
          g.add(post);
        }
      }
    } else if (kind === 'barrel') {
      this.addContactShadow(x, z, 0.56);
      const drum = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 1.08, 18)), this.mats.barrelBlue);
      drum.position.y = 0.54;
      drum.castShadow = true;
      drum.receiveShadow = true;
      g.add(drum);
      // Stamped double rolling ribs + top rim + bung cap
      const ribGeo = this.trackGeo(new THREE.TorusGeometry(0.39, 0.028, 8, 18));
      for (const ry of [0.05, 0.36, 0.72, 1.06]) {
        const rib = new THREE.Mesh(ribGeo, this.mats.darkMetal);
        rib.rotation.x = Math.PI * 0.5;
        rib.position.y = ry;
        g.add(rib);
      }
      const bung = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 8)), this.mats.pipeBrass);
      bung.position.set(0.16, 1.1, 0.08);
      g.add(bung);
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
      this.addContactShadow(x, z, 1.25, 0.52);
      const postGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 1.9, 0.08));
      for (const px of [-0.95, 0.95]) {
        for (const pz of [-0.24, 0.24]) {
          const post = new THREE.Mesh(postGeo, this.mats.darkMetal);
          post.position.set(px, 0.95, pz);
          post.castShadow = true;
          g.add(post);
        }
      }
      const deckGeo = this.trackGeo(new THREE.BoxGeometry(1.98, 0.06, 0.54));
      for (const py of [0.35, 1.05, 1.75]) {
        const deck = new THREE.Mesh(deckGeo, this.mats.darkMetal);
        deck.position.y = py;
        deck.receiveShadow = true;
        g.add(deck);
      }
      const miniCrate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.46, 0.38, 0.38)), this.mats.crateWood);
      miniCrate.position.set(-0.42, 1.27, 0);
      miniCrate.castShadow = true;
      g.add(miniCrate);
      const miniCan = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.34, 12)), this.mats.barrelBlue);
      miniCan.position.set(0.45, 1.25, 0);
      miniCan.castShadow = true;
      g.add(miniCan);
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
  ): void {
    // Doors
    for (let i = 0; i < hazards.doors.length; i++) {
      const d = hazards.doors[i];
      const v = this.doorVisuals[i];
      if (!v) continue;
      if (d.blownOff) {
        v.pivot.position.set(d.flyingX, d.flyingY, d.flyingZ);
        v.pivot.rotation.set(d.flyingRotX, -d.flyingRotY, 0);
        v.panel.position.set(0, 0, 0);
      } else {
        v.pivot.position.set(d.def.hingeX, 0, d.def.hingeZ);
        v.pivot.rotation.set(0, -d.angle, 0);
        v.panel.position.set(d.def.width * 0.5, 1.03, 0);
      }
    }

    // Fans (real curling airflow lines in AirflowLinesSystem visualize wind organically!)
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
    }

    // Pipe valves & subtle hiss pulse
    for (let i = 0; i < hazards.leaks.length; i++) {
      const l = hazards.leaks[i];
      const v = this.valveVisuals[i];
      if (!v) continue;
      const sealed = l.shutoffRemainingSec > 0;
      v.wheel.material = sealed ? this.mats.valveGreen : this.mats.valveRed;
      v.hissRing.visible = !sealed;
      if (!sealed) {
        const pulse = 0.6 + ((elapsed * 3.2 + i * 0.4) % 1) * 1.1;
        v.hissRing.scale.setScalar(pulse);
      }
    }

    // Pulsing floor highlight ring on active interactable
    if (this.interactRing) {
      if (highlightPos) {
        this.interactRing.visible = true;
        this.interactRing.position.set(highlightPos.x, 0.06, highlightPos.z);
        const s = 1 + Math.sin(elapsed * 7) * 0.1;
        this.interactRing.scale.setScalar(s);
      } else {
        this.interactRing.visible = false;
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

    // Exit beacon spin — stays completely hidden until its room is actually opened!
    if (this.exitBeaconGroup && this.exitLight) {
      const exitVisible = !fluid || fluid.isWorldPointVisible(this.exitWorldPos.x, this.exitWorldPos.z);
      this.exitBeaconGroup.visible = exitVisible;
      this.exitBeaconGroup.rotation.y = elapsed * 2.4;
      this.exitBeaconGroup.position.y = 1.65 + Math.sin(elapsed * 3.5) * 0.14;
      this.exitLight.intensity = exitVisible ? 5.2 + Math.sin(elapsed * 5) * 1.4 : 0;
    }
  }

  private clearLevel(): void {
    while (this.levelGroup.children.length > 0) {
      this.levelGroup.remove(this.levelGroup.children[0]);
    }
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries = [];
    this.ownedMaterials = [];
    this.doorVisuals = [];
    this.fanVisuals = [];
    this.valveVisuals = [];
    this.boilerVisuals = [];
    this.flourVisuals = [];
    this.propaneVisuals = [];
    this.exitBeaconGroup = null;
    this.exitLight = null;
    this.interactRing = null;
  }

  dispose(): void {
    this.clearLevel();
  }
}
