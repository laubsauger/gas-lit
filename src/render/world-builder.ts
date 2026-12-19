import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { FloorplanDef } from '../core/types';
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
}

interface ValveVisual {
  wheel: THREE.Mesh;
  steamMesh: THREE.Mesh;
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

  buildFloorplan(plan: FloorplanDef, hazards: HazardSystem): void {
    this.clearLevel();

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

      // Cutaway top rim
      const capGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.04, 0.08, w.d + 0.04));
      const cap = new THREE.Mesh(capGeo, this.mats.wallTop);
      cap.position.set(w.x, h + 0.04, w.z);
      this.levelGroup.add(cap);

      // Baseboard trim
      const trimGeo = this.trackGeo(new THREE.BoxGeometry(w.w + 0.08, 0.16, w.d + 0.08));
      const trim = new THREE.Mesh(trimGeo, this.mats.wallTrim);
      trim.position.set(w.x, 0.08, w.z);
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

    // 4. Articulated steel doors with hazard stripes & push bar
    for (const d of hazards.doors) {
      const pivot = new THREE.Group();
      pivot.position.set(d.def.hingeX, 0, d.def.hingeZ);

      const panelGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width, 2.05, 0.22));
      const panel = new THREE.Mesh(panelGeo, this.mats.doorSteel);
      panel.position.set(d.def.width * 0.5, 1.03, 0);
      panel.castShadow = true;
      panel.receiveShadow = true;
      pivot.add(panel);

      const stripeGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width - 0.14, 0.34, 0.24));
      const stripe = new THREE.Mesh(stripeGeo, this.mats.hazardStripe);
      stripe.position.set(0, -0.35, 0);
      panel.add(stripe);

      const barGeo = this.trackGeo(new THREE.BoxGeometry(d.def.width * 0.72, 0.09, 0.3));
      const bar = new THREE.Mesh(barGeo, this.mats.valveRed);
      bar.position.set(0, 0.05, 0);
      panel.add(bar);

      // Hinge post
      const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 2.2, 10));
      const post = new THREE.Mesh(postGeo, this.mats.darkMetal);
      post.position.set(d.def.hingeX, 1.1, d.def.hingeZ);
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

      const ringGeo = this.trackGeo(new THREE.TorusGeometry(0.68, 0.11, 10, 20));
      const ring = new THREE.Mesh(ringGeo, this.mats.darkMetal);
      ring.castShadow = true;
      fanGroup.add(ring);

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

      this.fanVisuals.push({ blades, ledMat, switchLedMat });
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

    // 7. Hissing Pipe Leaks + Red Shutoff Valves
    for (const l of hazards.leaks) {
      const pipeGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 1.3, 12));
      const pipe = new THREE.Mesh(pipeGeo, this.mats.pipeBrass);
      pipe.position.set(l.def.x, 0.65, l.def.z);
      pipe.castShadow = true;
      this.levelGroup.add(pipe);

      // Visible pulsing vapor jet cone at leak crack
      const steamMat = this.trackMat(
        new MeshStandardNodeMaterial({
          color: 0xc2f261,
          emissive: 0x76b82a,
          emissiveIntensity: 0.7,
          transparent: true,
          opacity: 0.42,
          roughness: 0.8,
        }),
      );
      const steamGeo = this.trackGeo(new THREE.ConeGeometry(0.32, 1.15, 10));
      const steamMesh = new THREE.Mesh(steamGeo, steamMat);
      steamMesh.position.set(l.def.x + l.def.dirX * 0.48, 0.82, l.def.z + l.def.dirZ * 0.48);
      steamMesh.rotation.z = -Math.PI * 0.5;
      steamMesh.rotation.y = -Math.atan2(l.def.dirZ, l.def.dirX);
      this.levelGroup.add(steamMesh);

      // Shutoff valve post + red crank wheel
      const vPost = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 1.0, 10)),
        this.mats.pipeBrass,
      );
      vPost.position.set(l.def.valveX, 0.5, l.def.valveZ);
      vPost.castShadow = true;
      this.levelGroup.add(vPost);

      const wheel = new THREE.Mesh(
        this.trackGeo(new THREE.TorusGeometry(0.28, 0.065, 8, 16)),
        this.mats.valveRed,
      );
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(l.def.valveX, 1.05, l.def.valveZ);
      wheel.castShadow = true;
      this.levelGroup.add(wheel);

      this.valveVisuals.push({ wheel, steamMesh });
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
  }

  private addProp(kind: string, x: number, z: number, rotY: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;

    if (kind === 'crate') {
      const box = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.95, 0.95, 0.95)), this.mats.crateWood);
      box.position.y = 0.475;
      box.castShadow = true;
      box.receiveShadow = true;
      g.add(box);
    } else if (kind === 'barrel') {
      const drum = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 1.08, 14)), this.mats.barrelBlue);
      drum.position.y = 0.54;
      drum.castShadow = true;
      drum.receiveShadow = true;
      g.add(drum);
      const rib = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.39, 0.03, 6, 14)), this.mats.darkMetal);
      rib.rotation.x = Math.PI * 0.5;
      rib.position.y = 0.54;
      g.add(rib);
    } else if (kind === 'workbench') {
      const top = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.2, 0.14, 0.95)), this.mats.crateWood);
      top.position.y = 0.92;
      top.castShadow = true;
      top.receiveShadow = true;
      g.add(top);
      const legGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.9, 0.12));
      for (const lx of [-0.95, 0.95]) {
        for (const lz of [-0.36, 0.36]) {
          const leg = new THREE.Mesh(legGeo, this.mats.darkMetal);
          leg.position.set(lx, 0.45, lz);
          leg.castShadow = true;
          g.add(leg);
        }
      }
    } else if (kind === 'shelf') {
      const frame = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.0, 1.9, 0.55)), this.mats.darkMetal);
      frame.position.y = 0.95;
      frame.castShadow = true;
      frame.receiveShadow = true;
      g.add(frame);
    } else if (kind === 'toolbox') {
      const box = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.55, 0.32, 0.3)), this.mats.valveRed);
      box.position.y = 1.15;
      box.castShadow = true;
      g.add(box);
    } else if (kind === 'cone') {
      const cone = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.24, 0.65, 12)), this.mats.coneOrange);
      cone.position.y = 0.33;
      cone.castShadow = true;
      g.add(cone);
    }

    this.levelGroup.add(g);
  }

  sync(hazards: HazardSystem, elapsed: number): void {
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

    // Fans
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
    }

    // Pipe valves & steam jets
    for (let i = 0; i < hazards.leaks.length; i++) {
      const l = hazards.leaks[i];
      const v = this.valveVisuals[i];
      if (!v) continue;
      const sealed = l.shutoffRemainingSec > 0;
      v.wheel.material = sealed ? this.mats.valveGreen : this.mats.valveRed;
      v.steamMesh.visible = !sealed;
      if (!sealed) {
        const pulse = 0.85 + Math.sin(elapsed * 22 + i) * 0.22;
        v.steamMesh.scale.set(pulse, pulse, pulse);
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

    // Exit beacon spin
    if (this.exitBeaconGroup && this.exitLight) {
      this.exitBeaconGroup.rotation.y = elapsed * 2.4;
      this.exitBeaconGroup.position.y = 1.65 + Math.sin(elapsed * 3.5) * 0.14;
      this.exitLight.intensity = 4.8 + Math.sin(elapsed * 5) * 1.4;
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
  }

  dispose(): void {
    this.clearLevel();
  }
}
