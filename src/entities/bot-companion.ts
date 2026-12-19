import type { SeededRng } from '../core/rng';
import type { FloorplanDef, WallRect } from '../core/types';
import type { DoorColliderSegment } from '../level/collision';
import type { FluidSolver } from '../sim/fluid-solver';
import type { HazardSystem } from '../sim/hazards';
import { WorkerCharacter } from './character';

const BOT_NAMES = ['DAVE (INTERN)', 'SHARON (HR)', 'KEVIN (SAFETY LEAD)'] as const;
const BOT_SUITS = [0x3b82f6, 0xec4899, 0x10b981] as const;
const BOT_HATS = [0xfef08a, 0xf97316, 0xa855f7] as const;

/**
 * Chaotic Jackbox-style Party Coworkers for Party Chaos mode:
 *  - Huddle around whoever has a lit flame, panic-sprint away from rich vapor,
 *    accidentally slap doors/fans, and occasionally strike their own emergency match!
 */
export class PartyCoworker {
  readonly character: WorkerCharacter;
  matchesLeft = 2;
  private decisionTimer = 0;
  private goalX = 0;
  private goalZ = 0;
  private interactCooldown = 0;
  private panicStrikeCooldown = 4;

  constructor(index: number) {
    this.character = new WorkerCharacter({
      name: BOT_NAMES[index % BOT_NAMES.length],
      suitColor: BOT_SUITS[index % BOT_SUITS.length],
      hatColor: BOT_HATS[index % BOT_HATS.length],
      castFlameShadow: false,
    });
  }

  spawn(x: number, z: number, startLit: boolean): void {
    this.matchesLeft = 2;
    this.decisionTimer = 0;
    this.interactCooldown = 1.5;
    this.panicStrikeCooldown = 5;
    this.goalX = x;
    this.goalZ = z;
    this.character.spawnAt(x, z, startLit, 14);
  }

  update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    playerFlameLit: boolean,
    plan: FloorplanDef,
    walls: readonly WallRect[],
    doors: readonly DoorColliderSegment[],
    hazards: HazardSystem,
    fluid: FluidSolver,
    rng: SeededRng,
  ): { reachedExit: boolean; ignitedGas: boolean } {
    if (!this.character.alive || this.character.escaped) {
      return { reachedExit: false, ignitedGas: false };
    }

    this.decisionTimer -= dt;
    this.interactCooldown = Math.max(0, this.interactCooldown - dt);
    this.panicStrikeCooldown = Math.max(0, this.panicStrikeCooldown - dt);

    const probe = fluid.probe(this.character.x, this.character.z);

    if (this.decisionTimer <= 0) {
      this.decisionTimer = rng.range(0.55, 1.35);

      const distToPlayer = Math.hypot(playerX - this.character.x, playerZ - this.character.z);
      if (probe.lelRatio > 0.55) {
        // Dodge away from dense gas gradient!
        this.goalX = this.character.x - probe.gradX * 14 + rng.signed() * 1.5;
        this.goalZ = this.character.z - probe.gradZ * 14 + rng.signed() * 1.5;
      } else if (playerFlameLit && !this.character.flame.lit && distToPlayer > 3.2) {
        // Huddle near the player's light!
        this.goalX = playerX + rng.signed() * 1.4;
        this.goalZ = playerZ + rng.signed() * 1.4;
      } else {
        // Progress clumsily toward the exit
        const toExitX = plan.exit.x - this.character.x;
        const toExitZ = plan.exit.z - this.character.z;
        const d = Math.max(0.1, Math.hypot(toExitX, toExitZ));
        this.goalX = this.character.x + (toExitX / d) * 3.6 + rng.signed() * 2.1;
        this.goalZ = this.character.z + (toExitZ / d) * 3.6 + rng.signed() * 2.1;
      }
    }

    // Panic-strike an emergency match if stranded in the dark far from player light!
    if (!this.character.flame.lit && !playerFlameLit && this.matchesLeft > 0 && this.panicStrikeCooldown <= 0) {
      if (probe.lelRatio < 0.72 || rng.next() < 0.15) {
        this.matchesLeft--;
        this.character.flame.strike(12);
        this.panicStrikeCooldown = 7;
      }
    }

    // Occasionally slap nearby doors/fans
    if (this.interactCooldown <= 0) {
      const acted = hazards.tryInteract(this.character.x, this.character.z, 1.35);
      if (acted) {
        this.character.triggerSlap();
        this.interactCooldown = rng.range(3.5, 6.5);
      }
    }

    const dx = this.goalX - this.character.x;
    const dz = this.goalZ - this.character.z;
    const dist = Math.hypot(dx, dz);
    const moveX = dist > 0.35 ? (dx / dist) * 0.76 : 0;
    const moveZ = dist > 0.35 ? (dz / dist) * 0.76 : 0;

    // Aim arm away from thickest gas (or clumsily flail)
    const aimX = this.character.x + (dx - probe.gradX * 4);
    const aimZ = this.character.z + (dz - probe.gradZ * 4);

    const { flameResult, speed } = this.character.update(
      dt,
      elapsed,
      moveX,
      moveZ,
      aimX,
      aimZ,
      probe.lelRatio > 0.5,
      walls,
      doors,
      fluid,
    );

    hazards.checkDisturbance(this.character.x, this.character.z, speed, fluid);

    const exitDist = Math.hypot(this.character.x - plan.exit.x, this.character.z - plan.exit.z);
    if (exitDist <= plan.exit.radius) {
      this.character.escaped = true;
      this.character.flame.extinguish();
      this.character.group.visible = false;
      return { reachedExit: true, ignitedGas: flameResult.ignitedGas };
    }

    return { reachedExit: false, ignitedGas: flameResult.ignitedGas };
  }

  dispose(): void {
    this.character.dispose();
  }
}
