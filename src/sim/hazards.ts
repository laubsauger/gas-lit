import type {
  BoilerDef,
  DoorDef,
  DuctLinkDef,
  FanDef,
  FloorplanDef,
  FlourSackDef,
  PipeLeakDef,
  PropaneDef,
  PuddleDef,
  Vec2,
} from '../core/types';
import type { SeededRng } from '../core/rng';
import type { DoorColliderSegment } from '../level/collision';
import type { FluidSolver } from './fluid-solver';

export interface DoorState {
  def: DoorDef;
  angle: number;
  targetAngle: number;
  angularVel: number;
  isOpen: boolean;
  blownOff: boolean;
  flyingX: number;
  flyingY: number;
  flyingZ: number;
  flyingVx: number;
  flyingVy: number;
  flyingVz: number;
  flyingRotY: number;
  flyingRotX: number;
  flyingSpinY: number;
  flyingSpinX: number;
}

export interface FanState {
  def: FanDef;
  on: boolean;
  spinAngle: number;
  cycleTimer: number;
  manualOverrideSec: number;
}

export interface PipeLeakState {
  def: PipeLeakDef;
  shutoffRemainingSec: number;
}

export interface BoilerState {
  def: BoilerDef;
  timer: number;
  pressureRatio: number;
  justBurped: boolean;
}

export interface FlourSackState {
  def: FlourSackDef;
  burst: boolean;
}

export interface PropaneState {
  def: PropaneDef;
  x: number;
  z: number;
  vx: number;
  vz: number;
  rotY: number;
  heat: number;
  rocketing: boolean;
  rocketTimer: number;
  exploded: boolean;
}

export interface HazardEvents {
  doorSlammed: boolean;
  doorBlownOff: boolean;
  fanToggled: boolean;
  valveShut: boolean;
  boilerBurped: boolean;
  flourBurst: Vec2 | null;
  propaneIgnited: boolean;
  propaneExploded: Vec2 | null;
}

export class HazardSystem {
  doors: DoorState[] = [];
  fans: FanState[] = [];
  ducts: DuctLinkDef[] = [];
  leaks: PipeLeakState[] = [];
  puddles: PuddleDef[] = [];
  boilers: BoilerState[] = [];
  flourSacks: FlourSackState[] = [];
  propaneTanks: PropaneState[] = [];

  readonly doorColliders: DoorColliderSegment[] = [];

  loadFloorplan(plan: FloorplanDef): void {
    this.doors = plan.doors.map((def) => {
      const isOpen = Boolean(def.initiallyOpen);
      const angle = isOpen ? def.openAngle : def.closedAngle;
      return {
        def,
        angle,
        targetAngle: angle,
        angularVel: 0,
        isOpen,
        blownOff: false,
        flyingX: def.hingeX,
        flyingY: 1.0,
        flyingZ: def.hingeZ,
        flyingVx: 0,
        flyingVy: 0,
        flyingVz: 0,
        flyingRotY: angle,
        flyingRotX: 0,
        flyingSpinY: 0,
        flyingSpinX: 0,
      };
    });

    this.fans = plan.fans.map((def) => ({
      def,
      on: def.initiallyOn,
      spinAngle: 0,
      cycleTimer: 0,
      manualOverrideSec: 0,
    }));

    this.ducts = [...plan.ducts];
    this.leaks = plan.leaks.map((def) => ({ def, shutoffRemainingSec: 0 }));
    this.puddles = [...plan.puddles];
    this.boilers = plan.boilers.map((def) => ({
      def,
      timer: def.phaseOffsetSec ?? 0,
      pressureRatio: 0,
      justBurped: false,
    }));
    this.flourSacks = plan.flourSacks.map((def) => ({ def, burst: false }));
    this.propaneTanks = plan.propaneTanks.map((def) => ({
      def,
      x: def.x,
      z: def.z,
      vx: 0,
      vz: 0,
      rotY: 0,
      heat: 0,
      rocketing: false,
      rocketTimer: 0,
      exploded: false,
    }));

    this.doorColliders.length = 0;
    for (let i = 0; i < this.doors.length; i++) {
      this.doorColliders.push({ x0: 0, z0: 0, x1: 0, z1: 0, active: true });
    }
    this.syncDoorColliders();
  }

  /**
   * Handles left-click slap / interaction near a door, fan switch, or leak valve.
   */
  tryInteract(wx: number, wz: number, radius: number): { label: string; events: Partial<HazardEvents> } | null {
    // 1. Check doors
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const midX = d.def.hingeX + Math.cos(d.angle) * d.def.width * 0.5;
      const midZ = d.def.hingeZ + Math.sin(d.angle) * d.def.width * 0.5;
      if (Math.hypot(wx - midX, wz - midZ) <= radius + 0.9) {
        d.isOpen = !d.isOpen;
        d.targetAngle = d.isOpen ? d.def.openAngle : d.def.closedAngle;
        // Kick angular velocity so slapping a door creates an instant whoosh
        d.angularVel = (d.targetAngle - d.angle) * 7.5;
        return { label: d.isOpen ? 'DOOR SLAMMED OPEN!' : 'DOOR SLAMMED SHUT!', events: { doorSlammed: true } };
      }
    }

    // 2. Check fan switches
    for (let i = 0; i < this.fans.length; i++) {
      const f = this.fans[i];
      if (Math.hypot(wx - f.def.switchX, wz - f.def.switchZ) <= radius + 0.65) {
        f.on = !f.on;
        f.manualOverrideSec = 10;
        return { label: f.on ? 'FAN BLASTING!' : 'FAN KILLED!', events: { fanToggled: true } };
      }
    }

    // 3. Check leak shutoff valves
    for (let i = 0; i < this.leaks.length; i++) {
      const l = this.leaks[i];
      if (Math.hypot(wx - l.def.valveX, wz - l.def.valveZ) <= radius + 0.65) {
        l.shutoffRemainingSec = 11;
        return { label: 'PIPE VALVE CRANKED SHUT (11s)', events: { valveShut: true } };
      }
    }

    return null;
  }

  getNearestHint(wx: number, wz: number): string {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const midX = d.def.hingeX + Math.cos(d.angle) * d.def.width * 0.5;
      const midZ = d.def.hingeZ + Math.sin(d.angle) * d.def.width * 0.5;
      if (Math.hypot(wx - midX, wz - midZ) < 2.2) {
        return d.isOpen ? 'LMB — SLAM DOOR SHUT' : 'LMB — KICK DOOR OPEN';
      }
    }
    for (let i = 0; i < this.fans.length; i++) {
      const f = this.fans[i];
      if (Math.hypot(wx - f.def.switchX, wz - f.def.switchZ) < 2.1) {
        return f.on ? 'LMB — KILL VENT FAN' : 'LMB — CRANK VENT FAN';
      }
    }
    for (let i = 0; i < this.leaks.length; i++) {
      const l = this.leaks[i];
      if (Math.hypot(wx - l.def.valveX, wz - l.def.valveZ) < 2.1) {
        return l.shutoffRemainingSec > 0
          ? `VALVE SEALED (${Math.ceil(l.shutoffRemainingSec)}s)`
          : 'LMB — SHUT GAS VALVE';
      }
    }
    return '';
  }

  applyBlastToHazards(bx: number, bz: number, intensity: number, rng: SeededRng): boolean {
    let doorBlown = false;
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const midX = d.def.hingeX + Math.cos(d.angle) * d.def.width * 0.5;
      const midZ = d.def.hingeZ + Math.sin(d.angle) * d.def.width * 0.5;
      const dx = midX - bx;
      const dz = midZ - bz;
      const dist = Math.hypot(dx, dz);
      if (dist < 4.6 && intensity > 7.5) {
        d.blownOff = true;
        doorBlown = true;
        const nx = dx / Math.max(0.2, dist);
        const nz = dz / Math.max(0.2, dist);
        d.flyingX = midX;
        d.flyingY = 1.1;
        d.flyingZ = midZ;
        d.flyingVx = nx * (9 + rng.range(2, 6));
        d.flyingVy = rng.range(4.5, 7.5);
        d.flyingVz = nz * (9 + rng.range(2, 6));
        d.flyingRotY = d.angle;
        d.flyingSpinY = rng.signed() * 11;
        d.flyingSpinX = rng.signed() * 7;
      }
    }

    for (let i = 0; i < this.propaneTanks.length; i++) {
      const p = this.propaneTanks[i];
      if (p.exploded) continue;
      const dist = Math.hypot(p.x - bx, p.z - bz);
      if (dist < 4.8) {
        p.heat = Math.max(p.heat, 1.0);
      }
    }
    return doorBlown;
  }

  /**
   * Disturbs flour sacks when any body sprints or flails nearby, puffing an explosive cloud!
   */
  checkDisturbance(wx: number, wz: number, speed: number, fluid: FluidSolver): Vec2 | null {
    if (speed < 2.8) return null;
    for (let i = 0; i < this.flourSacks.length; i++) {
      const s = this.flourSacks[i];
      if (s.burst) continue;
      if (Math.hypot(wx - s.def.x, wz - s.def.z) < 1.35) {
        s.burst = true;
        fluid.injectFuel(s.def.x, s.def.z, 2.7, 1.25);
        fluid.injectImpulse(s.def.x, s.def.z, 2.4, (s.def.x - wx) * 4, (s.def.z - wz) * 4);
        return { x: s.def.x, z: s.def.z };
      }
    }
    return null;
  }

  step(
    dt: number,
    fluid: FluidSolver,
    pressureRamp: number,
    rng: SeededRng,
  ): HazardEvents {
    const events: HazardEvents = {
      doorSlammed: false,
      doorBlownOff: false,
      fanToggled: false,
      valveShut: false,
      boilerBurped: false,
      flourBurst: null,
      propaneIgnited: false,
      propaneExploded: null,
    };

    // 1. Update doors & stamp into dynamic fluid obstacle mask
    fluid.beginDynamicSolids();
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) {
        d.flyingVy -= 18 * dt;
        d.flyingX += d.flyingVx * dt;
        d.flyingY += d.flyingVy * dt;
        d.flyingZ += d.flyingVz * dt;
        if (d.flyingY < 0.25) {
          d.flyingY = 0.25;
          d.flyingVy = Math.abs(d.flyingVy) * 0.28;
          d.flyingVx *= 0.72;
          d.flyingVz *= 0.72;
          d.flyingSpinX *= 0.7;
          d.flyingSpinY *= 0.7;
        }
        d.flyingRotY += d.flyingSpinY * dt;
        d.flyingRotX += d.flyingSpinX * dt;
        continue;
      }

      const diff = d.targetAngle - d.angle;
      d.angularVel += diff * 46 * dt;
      d.angularVel *= Math.exp(-dt * 9.5);
      d.angle += d.angularVel * dt;

      const x0 = d.def.hingeX;
      const z0 = d.def.hingeZ;
      const x1 = x0 + Math.cos(d.angle) * d.def.width;
      const z1 = z0 + Math.sin(d.angle) * d.def.width;

      // Tangential sweep velocity at tip
      const sweepSpeed = d.angularVel * d.def.width * 1.45;
      const sweepVx = -Math.sin(d.angle) * sweepSpeed;
      const sweepVz = Math.cos(d.angle) * sweepSpeed;
      fluid.stampDoorSegment(x0, z0, x1, z1, sweepVx, sweepVz);
    }
    this.syncDoorColliders();

    // 2. Update fans (cycling + velocity jet / exhaust)
    for (let i = 0; i < this.fans.length; i++) {
      const f = this.fans[i];
      if (f.manualOverrideSec > 0) {
        f.manualOverrideSec = Math.max(0, f.manualOverrideSec - dt);
      } else if (f.def.cycleSeconds) {
        f.cycleTimer += dt;
        if (f.cycleTimer >= f.def.cycleSeconds) {
          f.cycleTimer -= f.def.cycleSeconds;
          f.on = !f.on;
        }
      }
      if (f.on) {
        f.spinAngle += dt * 16;
        fluid.injectImpulse(
          f.def.x,
          f.def.z,
          f.def.radius,
          f.def.dirX * f.def.strength * dt * 7,
          f.def.dirZ * f.def.strength * dt * 7,
        );
        if (f.def.exhaust) {
          fluid.drainFuel(f.def.x, f.def.z, f.def.radius * 0.9, Math.min(0.45, dt * 3.8));
        }
      }
    }

    // 3. Linked air ducts transfer vapor directly from intake room to exhaust room!
    for (let i = 0; i < this.ducts.length; i++) {
      const duct = this.ducts[i];
      const moved = fluid.drainFuel(duct.inX, duct.inZ, 1.5, Math.min(0.35, dt * 3.2));
      fluid.injectImpulse(duct.inX, duct.inZ, 1.5, 0, 0);
      if (moved > 0.001) {
        fluid.injectFuel(duct.outX, duct.outZ, 1.7, moved * 0.55);
      }
      fluid.injectImpulse(
        duct.outX,
        duct.outZ,
        1.9,
        duct.outDirX * duct.strength * dt * 5.5,
        duct.outDirZ * duct.strength * dt * 5.5,
      );
    }

    // 4. Gasoline puddles continuously evaporate heavy vapor
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      fluid.injectFuel(p.x, p.z, p.radius, p.evapRate * pressureRamp * dt * 2.4);
    }

    // 5. Hissing pipe leaks (unless cranked shut temporarily)
    for (let i = 0; i < this.leaks.length; i++) {
      const l = this.leaks[i];
      if (l.shutoffRemainingSec > 0) {
        l.shutoffRemainingSec = Math.max(0, l.shutoffRemainingSec - dt);
        continue;
      }
      fluid.injectFuel(l.def.x, l.def.z, 1.25, l.def.fuelRate * pressureRamp * dt * 3.2);
      fluid.injectImpulse(
        l.def.x,
        l.def.z,
        1.4,
        l.def.dirX * l.def.jetSpeed * dt * 5.0,
        l.def.dirZ * l.def.jetSpeed * dt * 5.0,
      );
    }

    // 6. Rhythmic burping boilers
    for (let i = 0; i < this.boilers.length; i++) {
      const b = this.boilers[i];
      b.justBurped = false;
      b.timer += dt * pressureRamp;
      b.pressureRatio = Math.min(1, b.timer / b.def.intervalSec);
      if (b.timer >= b.def.intervalSec) {
        b.timer = 0;
        b.justBurped = true;
        events.boilerBurped = true;
        fluid.injectFuel(b.def.x + b.def.dirX * 0.8, b.def.z + b.def.dirZ * 0.8, 2.3, 1.15);
        fluid.injectImpulse(
          b.def.x + b.def.dirX * 0.8,
          b.def.z + b.def.dirZ * 0.8,
          2.6,
          b.def.dirX * 14,
          b.def.dirZ * 14,
        );
      }
    }

    // 7. Pressurized propane canisters (heat -> spin-rocket -> huge blast!)
    for (let i = 0; i < this.propaneTanks.length; i++) {
      const p = this.propaneTanks[i];
      if (p.exploded) continue;
      const sample = fluid.probe(p.x, p.z);
      if (sample.temp > 0.35) {
        p.heat += dt * 1.4;
      } else if (!p.rocketing) {
        p.heat = Math.max(0, p.heat - dt * 0.35);
      }

      if (p.heat >= 0.9 && !p.rocketing) {
        p.rocketing = true;
        p.rocketTimer = 1.15;
        const ang = rng.range(0, Math.PI * 2);
        p.vx = Math.cos(ang) * 9.5;
        p.vz = Math.sin(ang) * 9.5;
        events.propaneIgnited = true;
      }

      if (p.rocketing) {
        p.rocketTimer -= dt;
        p.rotY += dt * 14;
        // Swirl wildly like a cartoon punctured tank
        const turn = Math.sin(p.rocketTimer * 18) * 5 * dt;
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        const nvx = p.vx * c - p.vz * s;
        const nvz = p.vx * s + p.vz * c;
        p.vx = nvx;
        p.vz = nvz;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        // Leave fiery jet trail
        fluid.injectHeat(p.x, p.z, 1.2, 1.2, 'Runaway Propane Tank', 'Spinning pressurized propane tank ignited the room');
        fluid.injectFuel(p.x, p.z, 1.1, 0.35 * dt * 8);

        if (p.rocketTimer <= 0) {
          p.exploded = true;
          p.rocketing = false;
          fluid.injectBlast(
            p.x,
            p.z,
            4.5,
            18,
            'Runaway Propane Tank',
            'Pressurized propane canister detonated violently',
          );
          events.propaneExploded = { x: p.x, z: p.z };
        }
      }
    }

    return events;
  }

  private syncDoorColliders(): void {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      const seg = this.doorColliders[i];
      seg.active = !d.blownOff;
      seg.x0 = d.def.hingeX;
      seg.z0 = d.def.hingeZ;
      seg.x1 = d.def.hingeX + Math.cos(d.angle) * d.def.width;
      seg.z1 = d.def.hingeZ + Math.sin(d.angle) * d.def.width;
    }
  }
}
