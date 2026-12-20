import type {
  BoilerDef,
  BreakerDef,
  DoorDef,
  DuctLinkDef,
  FanDef,
  FloorplanDef,
  FlourSackDef,
  PipeLeakDef,
  PropaneDef,
  PuddleDef,
  Vec2,
  WallRect,
} from '../core/types';
import type { SeededRng } from '../core/rng';
import { hasLineOfSight, resolveCircleWorldCollision, type DoorColliderSegment } from '../level/collision';
import type { FluidSolver } from './fluid-solver';

export interface DoorState {
  def: DoorDef;
  /** 0 = sealed closed, 1 = slid fully open along wall track */
  openProgress: number;
  slideVel: number;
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

export interface BreakerState {
  def: BreakerDef;
  sparking: boolean;
  sparkTimer: number;
  justSparked: boolean;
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
  armTimer: number;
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
  doorBackblast: boolean;
  fanToggled: boolean;
  valveShut: boolean;
  boilerBurped: boolean;
  flourBurst: Vec2 | null;
  propaneIgnited: boolean;
  propaneExploded: Vec2 | null;
  breakerSparked: boolean;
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
  breakers: BreakerState[] = [];

  readonly doorColliders: DoorColliderSegment[] = [];

  loadFloorplan(plan: FloorplanDef): void {
    this.doors = plan.doors.map((def) => {
      const isOpen = Boolean(def.initiallyOpen);
      return {
        def,
        openProgress: isOpen ? 1 : 0,
        slideVel: 0,
        isOpen,
        blownOff: false,
        flyingX: def.hingeX,
        flyingY: 1.0,
        flyingZ: def.hingeZ,
        flyingVx: 0,
        flyingVy: 0,
        flyingVz: 0,
        flyingRotY: def.closedAngle,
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
    this.flourSacks = plan.flourSacks.map((def) => ({ def, burst: false, armTimer: 0 }));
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
    this.breakers = plan.breakers.map((def) => ({
      def,
      sparking: def.initiallySparking,
      sparkTimer: 0.5,
      justSparked: false,
    }));

    this.doorColliders.length = 0;
    for (let i = 0; i < this.doors.length; i++) {
      this.doorColliders.push({ x0: 0, z0: 0, x1: 0, z1: 0, active: true });
    }
    this.syncDoorColliders();
  }

  private getDoorCenter(d: DoorState): { x: number; z: number } {
    const dirX = Math.cos(d.def.closedAngle);
    const dirZ = Math.sin(d.def.closedAngle);
    return {
      x: d.def.hingeX + dirX * d.def.width * 0.5,
      z: d.def.hingeZ + dirZ * d.def.width * 0.5,
    };
  }

  /**
   * Wall-checked, nearest-first interaction for sliding airlocks, fan switches, valves & breakers.
   */
  tryInteract(
    playerX: number,
    playerZ: number,
    reachRadius: number,
    walls: readonly WallRect[],
    fluid: FluidSolver,
  ): { label: string; events: Partial<HazardEvents> } | null {
    type Candidate = { dist: number; run: () => { label: string; events: Partial<HazardEvents> } };
    const candidates: Candidate[] = [];

    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const mid = this.getDoorCenter(d);
      const dist = Math.hypot(playerX - mid.x, playerZ - mid.z);
      if (dist <= reachRadius + 1.05 && hasLineOfSight(playerX, playerZ, mid.x, mid.z, walls, [])) {
        candidates.push({
          dist,
          run: () => {
            const wasClosed = !d.isOpen;
            d.isOpen = !d.isOpen;

            let doorBackblast = false;
            if (wasClosed) {
              const toDoorX = mid.x - playerX;
              const toDoorZ = mid.z - playerZ;
              const len = Math.max(0.1, Math.hypot(toDoorX, toDoorZ));
              const farX = mid.x + (toDoorX / len) * 1.45;
              const farZ = mid.z + (toDoorZ / len) * 1.45;
              const farProbe = fluid.probe(farX, farZ);
              if (farProbe.fuel > 0.24) {
                doorBackblast = true;
                const pushX = -(toDoorX / len) * 14.0;
                const pushZ = -(toDoorZ / len) * 14.0;
                fluid.injectImpulse(mid.x, mid.z, 2.3, pushX, pushZ);
                fluid.injectFuel(mid.x - (toDoorX / len) * 0.65, mid.z - (toDoorZ / len) * 0.65, 1.4, farProbe.fuel * 0.38);
              }
            }

            const kind = d.def.doorType ?? 'blast-slide';
            const verbOpen =
              kind === 'vault-wheel'
                ? 'VAULT BULKHEAD SWINGING OPEN'
                : kind === 'cage-grate'
                  ? 'SECURITY CAGE UNLATCHED'
                  : 'AIRLOCK SLIDING OPEN';
            const verbClose =
              kind === 'vault-wheel'
                ? 'VAULT BULKHEAD SEALED'
                : kind === 'cage-grate'
                  ? 'SECURITY CAGE LATCHED'
                  : 'AIRLOCK SEALING SHUT';

            return {
              label: doorBackblast
                ? 'DOOR BACK-BLAST! FUMES SURGING OUT!'
                : d.isOpen
                  ? verbOpen
                  : verbClose,
              events: { doorSlammed: true, doorBackblast },
            };
          },
        });
      }
    }

    for (let i = 0; i < this.breakers.length; i++) {
      const b = this.breakers[i];
      const dist = Math.hypot(playerX - b.def.x, playerZ - b.def.z);
      if (dist <= reachRadius + 0.75 && hasLineOfSight(playerX, playerZ, b.def.x, b.def.z, walls, this.doorColliders)) {
        candidates.push({
          dist,
          run: () => {
            b.sparking = !b.sparking;
            return {
              label: b.sparking ? 'BREAKER ARCS LIVE!' : 'BREAKER KILLED — NO SPARKS!',
              events: { fanToggled: true },
            };
          },
        });
      }
    }

    for (let i = 0; i < this.fans.length; i++) {
      const f = this.fans[i];
      const dist = Math.hypot(playerX - f.def.switchX, playerZ - f.def.switchZ);
      if (dist <= reachRadius + 0.75 && hasLineOfSight(playerX, playerZ, f.def.switchX, f.def.switchZ, walls, this.doorColliders)) {
        candidates.push({
          dist,
          run: () => {
            f.on = !f.on;
            f.manualOverrideSec = 14;
            return {
              label: f.on
                ? f.def.exhaust
                  ? 'EXHAUST FAN ON — VENTING FUMES!'
                  : 'VENT FAN BLASTING!'
                : 'VENT FAN OFF',
              events: { fanToggled: true },
            };
          },
        });
      }
    }

    for (let i = 0; i < this.leaks.length; i++) {
      const l = this.leaks[i];
      const dist = Math.hypot(playerX - l.def.valveX, playerZ - l.def.valveZ);
      if (dist <= reachRadius + 0.75 && hasLineOfSight(playerX, playerZ, l.def.valveX, l.def.valveZ, walls, this.doorColliders)) {
        candidates.push({
          dist,
          run: () => {
            l.shutoffRemainingSec = 14;
            return { label: 'PIPE VALVE CRANKED SHUT (14s)', events: { valveShut: true } };
          },
        });
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0].run();
  }

  getNearestInteractable(
    wx: number,
    wz: number,
    walls: readonly WallRect[],
  ): { x: number; z: number; hint: string } | null {
    let best: { x: number; z: number; hint: string; dist: number } | null = null;

    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const mid = this.getDoorCenter(d);
      const dist = Math.hypot(wx - mid.x, wz - mid.z);
      if (dist < 2.55 && (!best || dist < best.dist) && hasLineOfSight(wx, wz, mid.x, mid.z, walls, [])) {
        const kind = d.def.doorType ?? 'blast-slide';
        const name = kind === 'vault-wheel' ? 'VAULT DOOR' : kind === 'cage-grate' ? 'CAGE GATE' : 'AIRLOCK';
        best = {
          x: mid.x,
          z: mid.z,
          hint: d.isOpen ? `LMB — CLOSE ${name}` : `LMB — OPEN ${name}`,
          dist,
        };
      }
    }
    for (let i = 0; i < this.breakers.length; i++) {
      const b = this.breakers[i];
      const dist = Math.hypot(wx - b.def.x, wz - b.def.z);
      if (
        dist < 2.25 &&
        (!best || dist < best.dist) &&
        hasLineOfSight(wx, wz, b.def.x, b.def.z, walls, this.doorColliders)
      ) {
        best = {
          x: b.def.x,
          z: b.def.z,
          hint: b.sparking ? 'LMB — KILL SPARKING BREAKER' : 'BREAKER KILLED (SAFE)',
          dist,
        };
      }
    }
    for (let i = 0; i < this.fans.length; i++) {
      const f = this.fans[i];
      const dist = Math.hypot(wx - f.def.switchX, wz - f.def.switchZ);
      if (
        dist < 2.25 &&
        (!best || dist < best.dist) &&
        hasLineOfSight(wx, wz, f.def.switchX, f.def.switchZ, walls, this.doorColliders)
      ) {
        best = {
          x: f.def.switchX,
          z: f.def.switchZ,
          hint: f.on ? 'LMB — TURN VENT FAN OFF' : 'LMB — TURN EXHAUST FAN ON',
          dist,
        };
      }
    }
    for (let i = 0; i < this.leaks.length; i++) {
      const l = this.leaks[i];
      const dist = Math.hypot(wx - l.def.valveX, wz - l.def.valveZ);
      if (
        dist < 2.25 &&
        (!best || dist < best.dist) &&
        hasLineOfSight(wx, wz, l.def.valveX, l.def.valveZ, walls, this.doorColliders)
      ) {
        best = {
          x: l.def.valveX,
          z: l.def.valveZ,
          hint:
            l.shutoffRemainingSec > 0
              ? `VALVE SEALED (${Math.ceil(l.shutoffRemainingSec)}s)`
              : 'LMB — CRANK GAS VALVE SHUT',
          dist,
        };
      }
    }
    return best ? { x: best.x, z: best.z, hint: best.hint } : null;
  }

  getNearestHint(wx: number, wz: number, walls: readonly WallRect[]): string {
    return this.getNearestInteractable(wx, wz, walls)?.hint ?? '';
  }

  applyBlastToHazards(bx: number, bz: number, intensity: number, rng: SeededRng): boolean {
    let doorBlown = false;
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff) continue;
      const mid = this.getDoorCenter(d);
      const dx = mid.x - bx;
      const dz = mid.z - bz;
      const dist = Math.hypot(dx, dz);
      if (dist < 4.4 && intensity > 8.5) {
        d.blownOff = true;
        doorBlown = true;
        const nx = dx / Math.max(0.2, dist);
        const nz = dz / Math.max(0.2, dist);
        d.flyingX = mid.x;
        d.flyingY = 1.1;
        d.flyingZ = mid.z;
        d.flyingVx = nx * (8.5 + rng.range(2, 5));
        d.flyingVy = rng.range(4.2, 7.0);
        d.flyingVz = nz * (8.5 + rng.range(2, 5));
        d.flyingRotY = d.def.closedAngle;
        d.flyingSpinY = rng.signed() * 10;
        d.flyingSpinX = rng.signed() * 6;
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
   * Disturbs flour sacks when sprinting/flailing nearby — arms a 0.55s cloud delay so
   * players can actually react instead of dying on the exact trigger frame!
   */
  checkDisturbance(wx: number, wz: number, speed: number, fluid: FluidSolver): Vec2 | null {
    if (speed < 3.4) return null;
    for (let i = 0; i < this.flourSacks.length; i++) {
      const s = this.flourSacks[i];
      if (s.burst) continue;
      if (Math.hypot(wx - s.def.x, wz - s.def.z) < 1.3) {
        s.burst = true;
        s.armTimer = 0.55;
        fluid.injectImpulse(s.def.x, s.def.z, 2.2, (s.def.x - wx) * 4, (s.def.z - wz) * 4);
        return { x: s.def.x, z: s.def.z };
      }
    }
    return null;
  }

  step(
    dt: number,
    fluid: FluidSolver,
    walls: readonly WallRect[],
    pressureRamp: number,
    rng: SeededRng,
  ): HazardEvents {
    const events: HazardEvents = {
      doorSlammed: false,
      doorBlownOff: false,
      doorBackblast: false,
      fanToggled: false,
      valveShut: false,
      boilerBurped: false,
      flourBurst: null,
      propaneIgnited: false,
      propaneExploded: null,
      breakerSparked: false,
    };

    // 1. Update pneumatic SLIDING STEEL AIRLOCK DOORS (smooth slide along wall plane!)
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

      const target = d.isOpen ? 1 : 0;
      const prev = d.openProgress;
      const slideRate = 2.6;
      if (d.openProgress < target) {
        d.openProgress = Math.min(target, d.openProgress + slideRate * dt);
      } else if (d.openProgress > target) {
        d.openProgress = Math.max(target, d.openProgress - slideRate * dt);
      }
      d.slideVel = (d.openProgress - prev) / Math.max(0.001, dt);

      // Cage security grates let air, fumes, and visibility pass right through even while closed!
      if (d.def.doorType !== 'cage-grate' && d.openProgress < 0.82) {
        const dirX = Math.cos(d.def.closedAngle);
        const dirZ = Math.sin(d.def.closedAngle);
        const remainFrac = 1 - d.openProgress;
        const x0 = d.def.hingeX;
        const z0 = d.def.hingeZ;
        const x1 = x0 + dirX * d.def.width * remainFrac;
        const z1 = z0 + dirZ * d.def.width * remainFrac;
        fluid.stampDoorSegment(x0, z0, x1, z1, dirX * d.slideVel * 1.4, dirZ * d.slideVel * 1.4);
      }
    }
    this.syncDoorColliders();

    // 2. Update fans: exhaust fans PULL fumes radially inward and drain them cleanly;
    // blower fans push strong directional airstreams across rooms!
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
        if (f.def.exhaust) {
          fluid.injectSuction(f.def.x, f.def.z, f.def.radius * 1.9, f.def.strength * dt * 8.5);
          fluid.drainFuel(f.def.x, f.def.z, f.def.radius * 1.25, Math.min(0.65, dt * 6.5));
        } else {
          fluid.injectImpulse(
            f.def.x,
            f.def.z,
            f.def.radius,
            f.def.dirX * f.def.strength * dt * 8,
            f.def.dirZ * f.def.strength * dt * 8,
          );
        }
      }
    }

    // 3. Linked air ducts: pull inward at intake and conserve mass when exhausting to outlet!
    for (let i = 0; i < this.ducts.length; i++) {
      const duct = this.ducts[i];
      fluid.injectSuction(duct.inX, duct.inZ, 2.4, duct.strength * dt * 6.0);
      const moved = fluid.drainFuel(duct.inX, duct.inZ, 1.5, Math.min(0.32, dt * 3.0));
      if (moved > 0.001) {
        // Divide by ~42 output footprint cells so duct conserves mass instead of 26x multiplying!
        fluid.injectFuel(duct.outX, duct.outZ, 1.65, moved / 42);
      }
      fluid.injectImpulse(
        duct.outX,
        duct.outZ,
        1.9,
        duct.outDirX * duct.strength * dt * 5.5,
        duct.outDirZ * duct.strength * dt * 5.5,
      );
    }

    // 3b. Delayed flour-sack explosive cloud release (gives 0.55s reaction window!)
    for (let i = 0; i < this.flourSacks.length; i++) {
      const s = this.flourSacks[i];
      if (s.burst && s.armTimer > 0) {
        s.armTimer -= dt;
        if (s.armTimer <= 0) {
          fluid.injectFuel(s.def.x, s.def.z, 2.4, 0.95);
        }
      }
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
        // Collide rocketing propane tanks strictly against walls & closed doors!
        const pPos = { x: p.x, z: p.z };
        if (resolveCircleWorldCollision(pPos, 0.34, walls, this.doorColliders)) {
          const pushX = pPos.x - p.x;
          const pushZ = pPos.z - p.z;
          p.x = pPos.x;
          p.z = pPos.z;
          if (Math.abs(pushX) > Math.abs(pushZ)) p.vx = -p.vx * 0.85;
          else p.vz = -p.vz * 0.85;
        }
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

    // 8. Sparking High-Voltage Breaker Panels
    for (let i = 0; i < this.breakers.length; i++) {
      const b = this.breakers[i];
      b.justSparked = false;
      if (!b.sparking) continue;
      b.sparkTimer -= dt;
      if (b.sparkTimer <= 0) {
        b.sparkTimer = rng.range(0.42, 0.92);
        b.justSparked = true;
        events.breakerSparked = true;
        const probe = fluid.probe(b.def.x, b.def.z);
        if (probe.lelRatio >= 0.75) {
          fluid.injectHeat(
            b.def.x,
            b.def.z,
            0.95,
            2.1,
            'Sparking Breaker Panel',
            'Gasoline fumes drifted straight into an exposed live electrical panel',
          );
        }
      }
    }

    return events;
  }

  checkElectrocution(wx: number, wz: number): boolean {
    for (let i = 0; i < this.breakers.length; i++) {
      const b = this.breakers[i];
      if (!b.sparking) continue;
      if (Math.hypot(wx - b.def.x, wz - b.def.z) < 0.85) {
        return true;
      }
    }
    return false;
  }

  /** Returns true if a heavy slamming blast/vault door squishes a worker standing in the doorway gap! */
  checkDoorCrush(wx: number, wz: number): boolean {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.blownOff || d.def.doorType === 'cage-grate') continue;
      if (d.slideVel >= -0.45 || d.openProgress < 0.05 || d.openProgress > 0.55) continue;
      const mid = this.getDoorCenter(d);
      if (Math.hypot(wx - mid.x, wz - mid.z) < 0.65) {
        return true;
      }
    }
    return false;
  }

  private syncDoorColliders(): void {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      const seg = this.doorColliders[i];
      seg.active = !d.blownOff && d.openProgress < 0.82;
      const dirX = Math.cos(d.def.closedAngle);
      const dirZ = Math.sin(d.def.closedAngle);
      const remainFrac = 1 - d.openProgress;
      seg.x0 = d.def.hingeX;
      seg.z0 = d.def.hingeZ;
      seg.x1 = d.def.hingeX + dirX * d.def.width * remainFrac;
      seg.z1 = d.def.hingeZ + dirZ * d.def.width * remainFrac;
    }
  }
}
