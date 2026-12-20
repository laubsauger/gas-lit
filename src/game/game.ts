import * as THREE from 'three';
import { InputController } from '../core/input';
import { GameLoop } from '../core/loop';
import { createSeededRng, type SeededRng } from '../core/rng';
import type {
  BlastEvent,
  DeathKind,
  FloorplanDef,
  GameMode,
  GamePhase,
  HudSnapshot,
  IncidentPolaroid,
  RendererDiagnostics,
  RoleKind,
} from '../core/types';
import { ModelLibrary } from '../assets/model-library';
import { SoundEngine } from '../audio/sound-engine';
import { PartyCoworker } from '../entities/bot-companion';
import { WorkerCharacter } from '../entities/character';
import { DroppedGearSystem, type GearItemKind } from '../entities/dropped-gear';
import { FIRST_PLAYABLE_SECTOR_INDEX, FLOORPLANS } from '../level/floorplans';
import { hasLineOfSight } from '../level/collision';
import { FILMSTRIP_SLIDE_COUNT, OnboardingController } from '../tutorial/onboarding';
import { AirflowLinesSystem } from '../render/airflow-lines';
import { CameraRig } from '../render/camera-rig';
import { GasVisualizer } from '../render/gas-visualizer';
import { GoreVfxSystem } from '../render/gore-vfx';
import { createMaterialLibrary, type MaterialLibrary } from '../render/materials';
import { createWebGPUContext, type WebGPUContext } from '../render/renderer';
import { WorldBuilder } from '../render/world-builder';
import { FluidSolver } from '../sim/fluid-solver';
import { HazardSystem } from '../sim/hazards';
import { HudController } from '../ui/hud';
import { WorldIconsSystem } from '../ui/world-icons';

const DEATH_HEADLINES = [
  'OSHA INCIDENT #409',
  'RAPID UNSCHEDULED CREMATION',
  'HUMAN MATCHSTICK',
  'VENTILATION FAILURE',
  'NO SMOKING VIOLATION',
] as const;

const DEATH_AWARDS: readonly { title: string; line: string }[] = [
  { title: 'MOST FLAMMABLE EMPLOYEE', line: 'Successfully converted a minor leak into an open-plan floor.' },
  { title: 'HUMAN FUSE', line: 'Demonstrated zero hesitation around 100% LEL gasoline fumes.' },
  { title: 'DOOR SLAMMER SUPREME', line: 'Aerodynamically escorted explosive vapor straight to your eyebrows.' },
  { title: 'PREMIUM FLOOR PAINT', line: 'Left an unforgettable glossy crimson impression on the concrete.' },
  { title: 'VENTILATION VISIONARY', line: 'Who needs exhaust fans when blast waves clear the room faster?' },
];

const VICTORY_AWARDS: readonly { title: string; line: string }[] = [
  { title: 'OSHA MIRACLE', line: 'Walked through a fuel-air bomb with all original limbs attached.' },
  { title: 'MATCHSTICK WHISPERER', line: 'Read the blue flame halo like a seasoned coal miner.' },
  { title: 'EYEBROWS INTACT', line: 'Statistically improbable survival achieved.' },
];

export interface TinderTestHarness {
  getDiagnostics(): RendererDiagnostics;
  setState(state: string): { state: string };
  setPausedForScreenshot(paused: boolean): void;
  setSeed(seed: number): void;
  triggerExplosion(): void;
  triggerScan(): void;
}

declare global {
  interface Window {
    __THREE_GAME_DIAGNOSTICS__?: () => RendererDiagnostics;
    __TINDER_TEST__?: TinderTestHarness;
  }
}

export class TinderGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly hudRoot: HTMLElement;
  private readonly flashOverlay: HTMLElement | null;

  private readonly scene = new THREE.Scene();
  private readonly cameraRig: CameraRig;
  private gpu!: WebGPUContext;
  private readonly mats: MaterialLibrary;
  private readonly models = new ModelLibrary();
  private readonly fluid: FluidSolver;
  private readonly hazards = new HazardSystem();
  private readonly world: WorldBuilder;
  private readonly gasVis: GasVisualizer;
  private readonly airflowLines: AirflowLinesSystem;
  private readonly gore: GoreVfxSystem;
  private readonly droppedGear = new DroppedGearSystem();
  private readonly worldIcons = new WorldIconsSystem();
  private readonly sound = new SoundEngine();
  private readonly input: InputController;
  private readonly hud: HudController;
  private readonly loop: GameLoop;

  private readonly player: WorkerCharacter;
  private readonly bots: PartyCoworker[] = [];
  private readonly onboarding = new OnboardingController();

  private rng: SeededRng = createSeededRng(1337);
  private mode: GameMode = 'solo';
  private phase: GamePhase = 'title';
  private levelIndex = FIRST_PLAYABLE_SECTOR_INDEX;
  private currentPlan: FloorplanDef = FLOORPLANS[FIRST_PLAYABLE_SECTOR_INDEX];

  private timerSec = 75;
  private matchesLeft = 3;
  private matchesMax = 4;
  private statusBanner = '';
  private statusBannerTimer = 0;
  private impactFlashVal = 0;
  private killcamElapsed = 0;
  private killcamDuration = 2.85;
  private killcamSlowMoBase = 0.24;
  private blastSlowMoTimer = 0;
  private smokeAlarmTimer = 0;
  private timeExpiredTriggered = false;

  private deathsTotal = 0;
  private deathKind: DeathKind = 'blast';
  private deathHeadline = 'OSHA INCIDENT #409';
  private deathDetail = '';
  private awardTitle = '';
  private awardLine = '';
  private victoryTimeSec = 0;

  private rolePreference: RoleKind | 'random' = 'random';
  private playerRole: RoleKind = 'all-in-one';
  private hasMatches = true;
  private hasMeter = true;
  private hasWrench = true;
  private botGear: GearItemKind[] = ['meter', 'wrench'];

  private incidentPolaroid: IncidentPolaroid | null = null;
  private polaroidTimer = 0;
  private polaroidSeq = 1;

  private lastLelPercent = 0;
  private smoothLelPercent = 0;
  private lastWindStress = 0;
  private wasProbing = false;
  private chokeTimer = 0;
  private lastInteractionHint = '';
  private nearestInteractPos: { x: number; z: number } | null = null;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement) {
    this.canvas = canvas;
    this.hudRoot = hudRoot;
    this.flashOverlay = document.getElementById('impact-flash');

    this.scene.background = new THREE.Color(0x090b10);
    this.cameraRig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight));

    this.setupBaseLighting();

    this.mats = createMaterialLibrary();
    // 72x48 Eulerian grid (44% fewer cells, bilinear GPU sampling = identical visual smoothness at ~2x CPU speed!)
    this.fluid = new FluidSolver({ cols: 72, rows: 48, worldWidth: 24, worldDepth: 16 });
    this.world = new WorldBuilder(this.mats, this.models);
    this.gasVis = new GasVisualizer(this.fluid);
    this.airflowLines = new AirflowLinesSystem(24, 16, this.rng);
    this.gore = new GoreVfxSystem(24, 16, this.mats);

    this.scene.add(this.world.root);
    this.scene.add(this.gasVis.group);
    this.scene.add(this.airflowLines.group);
    this.scene.add(this.gore.group);
    this.scene.add(this.droppedGear.group);
    this.scene.add(this.worldIcons.group);

    this.player = new WorkerCharacter({
      name: 'YOU',
      suitColor: 0xf97316,
      hatColor: 0xfacc15,
      castFlameShadow: true,
    });
    this.scene.add(this.player.group);

    // 2 chaotic OSHA coworkers for Party Chaos mode
    for (let i = 0; i < 2; i++) {
      const bot = new PartyCoworker(i);
      bot.character.group.visible = false;
      this.scene.add(bot.character.group);
      this.bots.push(bot);
    }

    this.input = new InputController(this.canvas, () => this.sound.unlock());
    this.hud = new HudController(this.hudRoot, {
      onStart: (mode, rolePref) => this.startMode(mode, rolePref),
      onRetry: () => this.restartCurrentLevel(false),
      onNextLevel: () => this.advanceLevel(),
      onToggleMute: () => {
        this.sound.unlock();
        this.sound.toggleMute();
      },
      onCleanFloor: () => this.gore.clearPersistentCrimeScene(),
      onBackToTitle: () => {
        this.onboarding.skipFilmstrip();
        this.onboarding.dismissRoleFlash();
        this.phase = 'title';
        this.loop.setSlowMo(1);
        this.cameraRig.exitKillcam();
      },
      onFilmstripNext: () => {
        this.sound.unlock();
        this.sound.playSwitchSnap(true);
        this.onboarding.advanceFilmstrip();
      },
      onFilmstripSkip: () => {
        this.sound.unlock();
        this.sound.playSwitchSnap(false);
        this.onboarding.skipFilmstrip();
      },
      onSkipTutorial: () => {
        this.sound.unlock();
        this.onboarding.stopOrientation(true);
        this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
        this.phase = 'playing';
        if (this.hasMatches) this.sound.playMatchStrike(this.rng);
        this.showBanner('SECTOR 01: LEAKY GARAGE — WATCH THE GAS!', 2.4);
      },
      onReplayOrientation: () => {
        this.sound.unlock();
        this.onboarding.resetForReplay();
        this.mode = 'solo';
        this.rolePreference = 'random';
        this.deathsTotal = 0;
        this.onboarding.openFilmstrip(() => this.beginGameplayAfterBriefing());
      },
      onDismissRoleFlash: () => {
        this.onboarding.dismissRoleFlash();
      },
    });

    this.loop = new GameLoop({
      onSimStep: (simDt, elapsed) => this.stepSim(simDt, elapsed),
      onRenderFrame: (realDt, elapsed) => this.renderFrame(realDt, elapsed),
    });

    window.addEventListener('resize', this.handleResize);
  }

  async init(): Promise<void> {
    try {
      this.gpu = await createWebGPUContext(this.canvas, this.scene, this.cameraRig.camera);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.hud.showFatalWebGPUError(msg);
      throw err;
    }

    // Load all Blender 5.1.2 sculpted .glb assets with weathered rusted_steel PBR maps!
    await this.models.loadAll(this.mats.rustedSteelTexture);
    this.player.attachBlenderModel(this.models);
    for (const bot of this.bots) {
      bot.character.attachBlenderModel(this.models);
    }

    this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);

    // PRE-WARM all WebGPU render pipelines (fireballs, shockwaves, gore, hardhats, severed hand)
    // BEFORE frame 1 so explosions have ZERO 300ms shader-compilation stutter!
    this.gasVis.setPrewarmVisibility(true);
    this.gore.setPrewarmVisibility(true);
    await this.gpu.renderer.compileAsync(this.scene, this.cameraRig.camera);
    this.gpu.render();
    this.gasVis.setPrewarmVisibility(false);
    this.gore.setPrewarmVisibility(false);

    this.exposeTestHooks();
    this.loop.start();
  }

  private setupBaseLighting(): void {
    // GENUINE pitch-dark facility: unlit corners drop to near-black so your shadow-casting
    // matchstick carves a dramatic, cinematic pool of warm light around your huddled crew!
    const hemi = new THREE.HemisphereLight(0x1a2638, 0x030407, 0.022);
    this.scene.add(hemi);

    // Pitch-dark baseline — hero matchstick provides dynamic shadows without wasting an invisible moon shadow map!
  }

  private startMode(mode: GameMode, rolePref: RoleKind | 'random' = 'random'): void {
    this.sound.unlock();
    this.mode = mode;
    this.rolePreference = rolePref;
    this.deathsTotal = 0;

    if (this.onboarding.shouldPlayFilmstrip()) {
      this.onboarding.openFilmstrip(() => this.beginGameplayAfterBriefing());
      return;
    }
    this.beginGameplayAfterBriefing();
  }

  private beginGameplayAfterBriefing(): void {
    const startIdx = this.onboarding.shouldStartInOrientation(this.mode) ? 0 : FIRST_PLAYABLE_SECTOR_INDEX;
    this.loadLevel(startIdx, true);
    this.phase = 'playing';

    if (this.currentPlan.isTutorial) {
      this.showBanner('WELCOME TO DAY-ONE PROBATION — PRESS [E] TO STRIKE A MATCH', 3.2);
      return;
    }

    if (this.hasMatches) this.sound.playMatchStrike(this.rng);
    if (this.mode === 'party') {
      this.onboarding.triggerRoleFlash(3.4);
    }
    const roleBanner =
      this.mode !== 'party'
        ? 'STRUCK MATCH #1 — WATCH THE GAS!'
        : this.playerRole === 'torch-bearer'
          ? 'YOU ARE TORCH BEARER — NO METER! KEEP CREW ALIVE!'
          : this.playerRole === 'meter-tech'
            ? 'YOU ARE METER TECH — NO MATCHES! STICK WITH THE LIGHT!'
            : 'YOU ARE WRENCH GRUNT — CRANK VALVES & LOOT GEAR!';
    this.showBanner(roleBanner, 3.0);
  }

  private advanceLevel(): void {
    this.sound.unlock();
    const nextIdx =
      this.levelIndex + 1 < FLOORPLANS.length ? this.levelIndex + 1 : FIRST_PLAYABLE_SECTOR_INDEX;
    this.loadLevel(nextIdx, true);
    this.phase = 'playing';
    if (this.hasMatches && (this.currentPlan.startLit ?? true)) {
      this.sound.playMatchStrike(this.rng);
    }
    if (this.mode === 'party') {
      this.onboarding.triggerRoleFlash(2.8);
    }
    this.showBanner(this.currentPlan.name, 2.4);
  }

  private restartCurrentLevel(clearCrimeScene: boolean): void {
    this.sound.unlock();
    this.loadLevel(this.levelIndex, clearCrimeScene);
    this.phase = 'playing';
    if (this.hasMatches && (this.currentPlan.startLit ?? true)) {
      this.sound.playMatchStrike(this.rng);
    }
  }

  private loadLevel(index: number, clearCrimeScene: boolean): void {
    this.levelIndex = index;
    this.currentPlan = FLOORPLANS[index];
    this.loop.setSlowMo(1);
    this.cameraRig.exitKillcam();

    this.fluid.clearStaticSolids();
    for (const w of this.currentPlan.walls) {
      this.fluid.stampStaticRect(w.x, w.z, w.w, w.d);
    }
    this.fluid.resetFields();

    this.hazards.loadFloorplan(this.currentPlan);
    this.world.buildFloorplan(this.currentPlan, this.hazards);
    this.worldIcons.rebuildForLevel(this.hazards);

    this.gore.clearTransientParticles();
    this.droppedGear.clear();
    if (clearCrimeScene) {
      this.gore.clearPersistentCrimeScene();
    }

    this.timerSec = this.currentPlan.timeLimitSec;
    this.matchesMax = this.currentPlan.matchesStart;
    this.wasProbing = false;
    this.killcamElapsed = 0;
    this.killcamDuration = 2.85;
    this.killcamSlowMoBase = 0.24;
    this.blastSlowMoTimer = 0;
    this.smokeAlarmTimer = 0;
    this.timeExpiredTriggered = false;
    this.lastLelPercent = 0;
    this.smoothLelPercent = 0;
    this.chokeTimer = 0;
    this.incidentPolaroid = null;
    this.polaroidTimer = 0;
    this.nearestInteractPos = null;
    this.onboarding.clearDeathTip();
    if (this.currentPlan.isTutorial) {
      this.onboarding.beginOrientation();
    } else {
      this.onboarding.stopOrientation(false);
    }

    // Assign Asymmetric Crew Roles in Party Chaos (full kit in Solo Gauntlet!)
    if (this.mode === 'party') {
      const roles: RoleKind[] = ['torch-bearer', 'meter-tech', 'wrench-grunt'];
      this.playerRole =
        this.rolePreference === 'random' ? this.rng.pick(roles) : this.rolePreference;
      this.hasMatches = this.playerRole === 'torch-bearer';
      this.hasMeter = this.playerRole === 'meter-tech';
      this.hasWrench = this.playerRole === 'wrench-grunt';
      const remaining: GearItemKind[] = [];
      if (!this.hasMatches) remaining.push('matches');
      if (!this.hasMeter) remaining.push('meter');
      if (!this.hasWrench) remaining.push('wrench');
      this.botGear = [remaining[0] ?? 'meter', remaining[1] ?? 'wrench'];
    } else {
      this.playerRole = 'all-in-one';
      this.hasMatches = true;
      this.hasMeter = true;
      this.hasWrench = true;
      this.botGear = ['meter', 'wrench'];
    }

    const startLit = this.hasMatches && (this.currentPlan.startLit ?? true);
    this.matchesLeft = this.hasMatches ? (startLit ? this.matchesMax - 1 : this.matchesMax) : 0;
    this.player.spawnAt(this.currentPlan.spawn.x, this.currentPlan.spawn.z, startLit, 22);

    // Spawn 2 OSHA coworkers (in Party Chaos, whichever coworker holds 'matches' carries the live flame!)
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      const sp = this.currentPlan.partySpawns[(i + 1) % this.currentPlan.partySpawns.length];
      const botStartsLit = this.mode === 'party' && this.botGear[i] === 'matches';
      bot.spawn(sp.x, sp.z, botStartsLit);
    }

    // Pre-warm fluid puddles and leaks for 1.8s so swirling vapor pockets exist behind closed doors
    const preSteps = 90;
    for (let i = 0; i < preSteps; i++) {
      this.hazards.step(1 / 50, this.fluid, this.currentPlan.walls, 1.0, this.rng);
      this.fluid.step(1 / 50);
    }
    this.fluid.pendingBlasts.length = 0;
    this.fluid.computeVisibility(this.player.x, this.player.z);
    // Snap initial visibility texture so closed rooms start 100% dark on frame 1
    for (let i = 0; i < 20; i++) this.fluid.computeVisibility(this.player.x, this.player.z);

    this.cameraRig.snapTo(this.player.x, this.player.z);
    this.world.sync(this.hazards, 0, null, this.fluid);
  }

  private showBanner(text: string, sec = 2.0): void {
    this.statusBanner = text;
    this.statusBannerTimer = sec;
  }

  private pushPolaroid(victim: string, kind: DeathKind, caption: string): void {
    this.incidentPolaroid = {
      id: this.polaroidSeq++,
      victim,
      kind,
      caption,
    };
    this.polaroidTimer = 3.8;
  }

  private enterKillcam(
    targetX: number,
    targetZ: number,
    durationSec = 2.85,
    slowMoBase = 0.24,
  ): void {
    this.phase = 'killcam';
    this.killcamElapsed = 0;
    this.killcamDuration = durationSec;
    this.killcamSlowMoBase = slowMoBase;
    this.blastSlowMoTimer = 0;
    // Schedule the lone comedic smoke alarm beep to fire right inside the 1.0x quiet aftermath beat!
    this.smokeAlarmTimer = 1.65;
    this.loop.setSlowMo(slowMoBase);
    this.cameraRig.enterKillcam(targetX, targetZ);
  }

  private triggerPlayerSignatureDeath(
    kind: 'electrocution' | 'asphyxiation' | 'airlock-crush',
    headline: string,
    detail: string,
    awardTitle: string,
    awardLine: string,
  ): void {
    this.player.startSignatureDeath(kind);
    this.deathsTotal++;
    this.deathKind = kind;
    this.deathHeadline = headline;
    this.deathDetail = detail;
    this.awardTitle = awardTitle;
    this.awardLine = awardLine;
    this.onboarding.recordDeathForTip(kind, detail);
    this.enterKillcam(this.player.x, this.player.z, 2.45, 0.42);
  }

  private stepSim(dt: number, elapsed: number): void {
    const snap = this.input.sample(this.cameraRig.camera, dt);

    if (snap.mutePressed) {
      this.sound.toggleMute();
    }

    if (this.onboarding.filmstripOpen) {
      if (snap.scanPressed) {
        this.sound.playSwitchSnap(true);
        this.onboarding.advanceFilmstrip();
      }
      this.worldIcons.group.visible = false;
      this.sound.updateContinuous(dt, 0, false, this.rng);
      return;
    }

    if ((snap.retryPressed || (this.phase === 'dead' && snap.scanPressed)) && (this.phase === 'playing' || this.phase === 'dead' || this.phase === 'killcam')) {
      this.restartCurrentLevel(false);
      return;
    }

    this.worldIcons.group.visible = this.phase !== 'title';
    if (this.phase === 'title') {
      this.hazards.step(dt * 0.5, this.fluid, this.currentPlan.walls, 0.85, this.rng);
      this.fluid.step(dt * 0.5);
      this.fluid.computeVisibility(this.player.x, this.player.z);
      this.airflowLines.update(dt, this.fluid, this.player.x, this.player.z, this.player.flame.lit, this.rng);
      this.world.sync(this.hazards, elapsed, null, this.fluid);
      this.sound.updateContinuous(dt, 0, false, this.rng);
      return;
    }

    if (this.statusBannerTimer > 0) {
      this.statusBannerTimer = Math.max(0, this.statusBannerTimer - dt);
      if (this.statusBannerTimer <= 0) this.statusBanner = '';
    }
    if (this.polaroidTimer > 0) {
      this.polaroidTimer = Math.max(0, this.polaroidTimer - dt);
      if (this.polaroidTimer <= 0) this.incidentPolaroid = null;
    }

    // Always step any active 3D slapstick death animations (X-ray fry, dizzy faceplant, airlock squish!)
    this.player.stepSignatureDeath(dt, elapsed);
    for (const bot of this.bots) {
      bot.character.stepSignatureDeath(dt, elapsed);
    }

    // Escalate leak pressure smoothly as the round clock counts down
    const timeFrac = 1 - Math.max(0, this.timerSec / this.currentPlan.timeLimitSec);
    const modeScale = this.mode === 'party' ? 1.18 : 1.0;
    const pressureRamp = (1.0 + timeFrac * 0.55) * modeScale;

    if (this.phase === 'playing') {
      // Dismiss Party Role Card flash early once the player starts moving or clicking
      if (
        this.onboarding.roleFlashSec > 0 &&
        (Math.hypot(snap.moveX, snap.moveZ) > 0.1 || snap.leftPressed || snap.scanPressed)
      ) {
        this.onboarding.dismissRoleFlash();
      }

      if (!this.currentPlan.isTutorial) {
        this.timerSec = Math.max(0, this.timerSec - dt);
      }
      if (!this.currentPlan.isTutorial && this.timerSec <= 0 && !this.timeExpiredTriggered) {
        // ONE-SHOT facility timeout flashover — NEVER fires 60x/sec!
        this.timeExpiredTriggered = true;
        this.fluid.injectBlast(
          this.player.x,
          this.player.z,
          5.0,
          17,
          'Facility Pressure Overdose',
          'You ran out of time and the building spontaneously self-destructed.',
        );
        if (this.player.ghostMode || !this.player.alive) {
          this.deathKind = 'blast';
          this.deathHeadline = 'FACILITY OVERPRESSURE';
          this.deathDetail = 'The shift clock expired and the entire building went up in smoke.';
          this.awardTitle = 'OVERTIME VAPORIZATION';
          this.awardLine = 'HR reminds you to clock out before the building detonates.';
          this.onboarding.recordDeathForTip('blast', this.deathDetail);
          this.enterKillcam(this.player.x, this.player.z, 2.85, 0.24);
        }
      }

      // Physical Handheld Gas Probe (requires Gas Meter in Asymmetric Party mode!)
      const isProbing = snap.probeDown && this.hasMeter && this.player.alive && !this.player.ghostMode;
      if (isProbing !== this.wasProbing) {
        this.wasProbing = isProbing;
        this.sound.playProbeClick(isProbing);
      }

      // E = Tactical Strike OR Snuff Match (requires Matchbook!)
      if (snap.strikePressed && this.player.alive) {
        if (!this.hasMatches) {
          this.showBanner('NO MATCHES — STICK BY TORCH BEARER OR LOOT THEIR BODY!', 1.8);
        } else if (this.player.flame.lit) {
          this.player.flame.extinguish();
          this.sound.playFlameBlowout();
          this.showBanner('MATCH SNUFFED — SAFE TO CROSS GAS IN THE DARK', 1.6);
        } else if (this.matchesLeft > 0) {
          this.matchesLeft--;
          this.player.flame.strike(22);
          this.sound.playMatchStrike(this.rng);
          if (this.onboarding.onMatchLit()) {
            this.showBanner('MATCH LIT! NOW HOLD [SPACE] & AIM AT THE LEAK TO PROBE', 2.4);
          } else {
            this.showBanner(`MATCH STRUCK (${this.matchesLeft} LEFT)`, 1.3);
          }
        } else {
          this.showBanner('OUT OF MATCHES! FOLLOW THE GREEN EXIT GLOW!', 1.6);
        }
      }

      // Q = Toss Lit Match forward (crack a door, toss match in, slam door to burn off a room!)
      if (snap.tossPressed && this.player.alive && this.hasMatches && this.player.flame.lit) {
        this.player.flame.extinguish();
        this.player.triggerSlap();
        this.gore.launchTossedMatch(
          this.player.x,
          this.player.z,
          Math.sin(this.player.yaw),
          Math.cos(this.player.yaw),
        );
        this.sound.playShove(this.rng);
        this.showBanner('MATCH TOSSED — SLAM THE DOOR!', 1.5);
      }

      // Left-Click: slap doors, toggle fans, crank valves, or shove coworkers!
      if (snap.leftPressed && (this.player.alive || this.player.ghostMode)) {
        this.player.triggerSlap();
        const reachX = this.player.x + Math.sin(this.player.yaw) * 0.9;
        const reachZ = this.player.z + Math.cos(this.player.yaw) * 0.9;

        // Strong gust of air when slapping/fanning!
        this.fluid.injectImpulse(
          reachX,
          reachZ,
          1.75,
          Math.sin(this.player.yaw) * 11,
          Math.cos(this.player.yaw) * 11,
        );

        const interactReach = this.hasWrench ? 2.25 : 1.6;
        const interacted = this.hazards.tryInteract(
          this.player.x,
          this.player.z,
          interactReach,
          this.currentPlan.walls,
          this.fluid,
        );
        if (interacted) {
          this.showBanner(interacted.label, 1.6);
          if (interacted.events.doorSlammed) this.sound.playDoorSlam(this.rng);
          if (interacted.events.doorBackblast) this.cameraRig.addTrauma(0.24);
          if (interacted.events.fanToggled) {
            this.sound.playSwitchSnap(true);
            const anyFanOn = this.hazards.fans.some((f) => f.on);
            if (this.onboarding.onFanToggled(anyFanOn)) {
              this.showBanner('VENTING FUMES! SNUFF [E], OPEN THE VAULT DOOR & ESCAPE!', 2.6);
            }
          }
          if (interacted.events.valveShut) this.sound.playSwitchSnap(false);
        } else {
          // Try shoving a clueless coworker (Wrench Grunt gets massive knockback!)
          const shoveForce = this.hasWrench ? 18 : 12;
          for (const bot of this.bots) {
            if (!bot.character.alive) continue;
            const d = Math.hypot(bot.character.x - reachX, bot.character.z - reachZ);
            if (d < 1.6) {
              const dx = (bot.character.x - this.player.x) / Math.max(0.2, d);
              const dz = (bot.character.z - this.player.z) / Math.max(0.2, d);
              bot.character.applyKnockback(dx * shoveForce, dz * shoveForce);
              this.sound.playShove(this.rng);
              this.showBanner(`SHOVED ${bot.character.name}!`, 1.4);
            }
          }
        }
      }

      // Rotate WASD into Concept A/B 3/4 isometric camera screen-space so W=up-screen, D=right-screen!
      const isoYaw = Math.atan2(-7.4, 8.2); // matches CameraRig baseOffset (-7.4, 9.4, 8.2)
      const cIso = Math.cos(isoYaw);
      const sIso = Math.sin(isoYaw);
      const isoMoveX = snap.moveX * cIso + snap.moveZ * sIso;
      const isoMoveZ = -snap.moveX * sIso + snap.moveZ * cIso;

      // Update player character, directional gas probe & bidirectional flame
      if (this.player.alive || this.player.ghostMode) {
        const { flameResult, speed } = this.player.update(
          dt,
          elapsed,
          isoMoveX,
          isoMoveZ,
          snap.worldAimX,
          snap.worldAimZ,
          snap.rightDown,
          snap.creeping,
          this.currentPlan.walls,
          this.hazards.doorColliders,
          this.fluid,
          snap.probeDown && this.hasMeter,
        );

        const noseProbe = this.fluid.probe(this.player.x, this.player.z);
        // Physical Gas Meter reads ONLY if you carry the meter!
        let meterLel = 0;
        if (this.hasMeter) {
          meterLel = Math.max(noseProbe.lelRatio, flameResult.lelRatio);
          if (this.player.probing) {
            const tipProbe = this.fluid.probe(this.player.probeWorldX, this.player.probeWorldZ);
            meterLel = Math.max(meterLel * 0.45, tipProbe.lelRatio);
            for (let k = 0; k < 4; k++) {
              const a = (k / 4) * Math.PI * 2;
              const sx = this.player.probeWorldX + Math.cos(a) * 0.55;
              const sz = this.player.probeWorldZ + Math.sin(a) * 0.55;
              if (this.fluid.isWorldPointVisible(sx, sz)) {
                meterLel = Math.max(meterLel, this.fluid.probe(sx, sz).lelRatio * 0.92);
              }
            }
          } else {
            for (let k = 0; k < 6; k++) {
              const a = (k / 6) * Math.PI * 2;
              const sx = this.player.x + Math.cos(a) * 1.35;
              const sz = this.player.z + Math.sin(a) * 1.35;
              if (
                this.fluid.isWorldPointVisible(sx, sz) &&
                hasLineOfSight(this.player.x, this.player.z, sx, sz, this.currentPlan.walls, this.hazards.doorColliders)
              ) {
                meterLel = Math.max(meterLel, this.fluid.probe(sx, sz).lelRatio * 0.85);
              }
            }
          }
        }
        this.lastLelPercent = meterLel * 100;
        this.smoothLelPercent += (this.lastLelPercent - this.smoothLelPercent) * Math.min(1, dt * 14);
        if (this.onboarding.onProbeSample(this.player.probing, this.smoothLelPercent)) {
          this.sound.playSwitchSnap(true);
          this.showBanner('FUME POCKET DETECTED! CLICK THE FAN SWITCH TO VENT IT!', 2.5);
        }
        this.lastWindStress = flameResult.windStress;
        const nearest = this.hazards.getNearestInteractable(this.player.x, this.player.z, this.currentPlan.walls);
        this.lastInteractionHint = nearest?.hint ?? '';
        this.nearestInteractPos = nearest ? { x: nearest.x, z: nearest.z } : null;

        // Pick up any physically dropped gear from fallen coworkers!
        if (this.player.alive) {
          const looted = this.droppedGear.tryPickup(this.player.x, this.player.z);
          if (looted) {
            this.sound.playSwitchSnap(true);
            if (looted.kind === 'meter') {
              this.hasMeter = true;
              this.showBanner(`LOOTED ${looted.ownerName}'S LEL GAS-O-METER!`, 2.2);
            } else if (looted.kind === 'matches') {
              this.hasMatches = true;
              this.matchesLeft = Math.max(this.matchesLeft, 3);
              this.showBanner(`GRABBED ${looted.ownerName}'S MATCHBOOK! PRESS [E]`, 2.2);
            } else {
              this.hasWrench = true;
              this.showBanner(`GRABBED ${looted.ownerName}'S HEAVY PIPE WRENCH!`, 2.2);
            }
          }
        }

        // Signature Comedy Death 1: Gasoline Fume Asphyxiation Dizzy Faceplant!
        if (this.player.alive && !this.player.flame.lit && noseProbe.lelRatio > 0.78) {
          const prevCoughBeat = Math.floor(this.chokeTimer * 1.4);
          this.chokeTimer += dt;
          const nextCoughBeat = Math.floor(this.chokeTimer * 1.4);
          if (this.chokeTimer > 0.7 && nextCoughBeat !== prevCoughBeat) {
            this.sound.playCough(this.rng);
            this.cameraRig.addTrauma(0.14);
            this.showBanner('CHOKING ON GASOLINE FUMES — GET OUT OR VENT!', 1.0);
          }
          if (this.chokeTimer >= 3.6) {
            this.sound.playCough(this.rng);
            this.triggerPlayerSignatureDeath(
              'asphyxiation',
              'ASPHYXIATION INCIDENT',
              'You tried to hold your breath in 100% gasoline vapor instead of venting it.',
              'IRON LUNGS (FAILED)',
              'Snuffing the match saves your eyebrows, not your lungs.',
            );
          }
        } else {
          this.chokeTimer = Math.max(0, this.chokeTimer - dt * 1.5);
        }

        // Signature Comedy Death 2: High-Voltage X-Ray Electro-Fry!
        if (this.player.alive && this.hazards.checkElectrocution(this.player.x, this.player.z)) {
          this.sound.playElectricZap(this.rng);
          this.sound.playElectricCrackle(this.rng, 1.0);
          this.triggerComicFlash();
          this.cameraRig.addTrauma(0.62);
          this.triggerPlayerSignatureDeath(
            'electrocution',
            'HIGH-VOLTAGE X-RAY FRY',
            'You hugged an exposed 480V sparking electrical junction box.',
            'HUMAN CIRCUIT BREAKER',
            'OSHA recommends at least 3 feet of clearance and rubber boots.',
          );
        }

        // Signature Comedy Death 3: Pneumatic Airlock / Vault Door Squish!
        if (this.player.alive && this.hazards.checkDoorCrush(this.player.x, this.player.z)) {
          this.sound.playDoorSlam(this.rng);
          this.sound.playWetSplat(this.rng);
          this.cameraRig.addTrauma(0.55);
          this.triggerPlayerSignatureDeath(
            'airlock-crush',
            'PNEUMATIC DOOR PANCAKE',
            'You stood directly inside a 600-pound slamming blast door.',
            'TWO-DIMENSIONAL EMPLOYEE',
            'You now fit comfortably underneath closed office doors.',
          );
        }

        if (flameResult.blewOut) {
          this.sound.playFlameBlowout();
          const gustTip = this.onboarding.consumeGustSnuffTip();
          this.showBanner(gustTip ?? 'GUST BLEW OUT YOUR MATCH! PRESS [E]', gustTip ? 3.2 : 2.0);
        } else if (flameResult.burnedOut) {
          this.sound.playFlameBlowout();
          this.showBanner('MATCH BURNED OUT! PRESS [E]', 2.0);
        }

        // Check flour sack disturbance
        if (this.player.alive) {
          const burstPos = this.hazards.checkDisturbance(this.player.x, this.player.z, speed, this.fluid);
          if (burstPos) {
            this.gore.stampFlourRing(burstPos.x, burstPos.z, 2.2);
            this.sound.playFlourPuff();
            this.showBanner('FLOUR DUST CLOUD! DO NOT SPARK IT!', 1.8);
          }

          // Check exit hatch win condition
          const distExit = Math.hypot(
            this.player.x - this.currentPlan.exit.x,
            this.player.z - this.currentPlan.exit.z,
          );
          if (distExit <= this.currentPlan.exit.radius) {
            this.triggerVictory();
          }
        }
      }

      // Update OSHA Coworker NPCs + check coworker electrocution/airlock-crush + drop their gear on death!
      let aliveCount = this.player.alive ? 1 : 0;
      for (let bi = 0; bi < this.bots.length; bi++) {
        const bot = this.bots[bi];
        const res = bot.update(
          dt,
          elapsed,
          this.player.x,
          this.player.z,
          this.player.flame.lit,
          this.currentPlan,
          this.currentPlan.walls,
          this.hazards.doorColliders,
          this.hazards,
          this.fluid,
          this.rng,
        );
        if (bot.character.alive && this.hazards.checkElectrocution(bot.character.x, bot.character.z)) {
          bot.character.startSignatureDeath('electrocution');
          this.sound.playElectricZap(this.rng);
          this.pushPolaroid(bot.character.name, 'electrocution', 'Fried by exposed 480V junction box!');
          if (this.mode === 'party') {
            this.droppedGear.dropGear(this.botGear[bi] ?? 'meter', bot.character.name, bot.character.x, bot.character.z, 0.7, 0.7);
          }
        } else if (bot.character.alive && this.hazards.checkDoorCrush(bot.character.x, bot.character.z)) {
          bot.character.startSignatureDeath('airlock-crush');
          this.sound.playDoorSlam(this.rng);
          this.sound.playWetSplat(this.rng);
          this.pushPolaroid(bot.character.name, 'airlock-crush', 'Flattened inside slamming blast door!');
          if (this.mode === 'party') {
            this.droppedGear.dropGear(this.botGear[bi] ?? 'meter', bot.character.name, bot.character.x, bot.character.z, -0.7, 0.7);
          }
        }
        if (res.reachedExit) {
          this.showBanner(`${bot.character.name} ESCAPED!`, 1.8);
        }
        if (bot.character.alive && !bot.character.escaped) {
          aliveCount++;
        }
      }

      if (this.player.ghostMode && aliveCount === 0) {
        this.phase = 'dead';
      }
    }

    // Step hazards only while actively playing (stops post-death leaks from re-igniting endlessly!)
    if (this.phase === 'playing') {
      const hazardEvents = this.hazards.step(dt, this.fluid, this.currentPlan.walls, pressureRamp, this.rng);
      if (hazardEvents.boilerBurped) {
        this.sound.playBoilerBurp();
        this.cameraRig.addTrauma(0.14);
      }
      if (hazardEvents.propaneIgnited) {
        this.showBanner('PROPANE CANISTER ROCKETING!!', 1.8);
      }
      if (hazardEvents.breakerSparked) {
        // Play crackling electrical arc SFX attenuated by distance to nearest visible sparking breaker
        let bestGain = 0;
        for (const br of this.hazards.breakers) {
          if (!br.sparking || !this.fluid.isWorldPointVisible(br.def.x, br.def.z)) continue;
          const d = Math.hypot(this.player.x - br.def.x, this.player.z - br.def.z);
          bestGain = Math.max(bestGain, THREE.MathUtils.clamp(1.2 - d / 11, 0, 1));
        }
        if (bestGain > 0.08) {
          this.sound.playElectricCrackle(this.rng, bestGain);
        }
      }
    }

    this.fluid.step(dt);
    this.fluid.computeVisibility(this.player.x, this.player.z);

    // Process combustion BlastEvents ONLY while alive/playing (NEVER loop explosions on the death screen!)
    if (this.phase === 'playing') {
      while (this.fluid.pendingBlasts.length > 0) {
        const blast = this.fluid.pendingBlasts.shift();
        if (blast) this.handleBlastEvent(blast);
      }
    } else {
      this.fluid.pendingBlasts.length = 0;
    }

    this.airflowLines.update(dt, this.fluid, this.player.x, this.player.z, this.player.flame.lit, this.rng);
    this.gasVis.update(dt);
    this.gore.update(dt, this.fluid, this.currentPlan.walls, this.hazards.doorColliders, this.rng, this.phase === 'playing');
    this.droppedGear.update(dt, elapsed, this.currentPlan.walls, this.hazards.doorColliders);
    this.world.sync(
      this.hazards,
      elapsed,
      this.phase === 'playing' ? this.nearestInteractPos : null,
      this.fluid,
      { x: this.player.x, z: this.player.z },
    );
    this.worldIcons.update(
      elapsed,
      this.player.x,
      this.player.z,
      this.player.alive && this.phase === 'playing',
      THREE.MathUtils.clamp(this.chokeTimer / 3.0, 0, 1),
      this.player.flame.ignitionCharge,
      this.hazards,
      this.fluid,
    );

    // Continuous fluid-driven audio (gas hiss + Geiger LEL clicks)
    this.sound.updateContinuous(dt, this.smoothLelPercent / 100, this.phase === 'playing', this.rng);
  }

  private handleBlastEvent(blast: BlastEvent): void {
    // Crisp 2-frame ignition punch -> juicy cinematic slow-mo spectacle so you SAVOR every explosion!
    const isFreshPrimary = this.phase === 'playing';
    this.sound.playExplosion(blast.intensity, this.rng);
    if (isFreshPrimary) {
      this.sound.playAnticipationPlink();
      this.loop.hitstop(28, 0.08);
      this.blastSlowMoTimer = 1.15;
      this.loop.setSlowMo(0.24);
      this.cameraRig.addTrauma(0.72);
      this.cameraRig.punchFov(6.5);
      this.triggerComicFlash();
    } else {
      this.cameraRig.addTrauma(0.28);
    }

    this.gasVis.spawnBlastVisuals(blast.x, blast.z, blast.intensity);
    this.gore.spawnExplosionVfx(blast.x, blast.z, blast.intensity, this.rng);

    const doorBlown = this.hazards.applyBlastToHazards(blast.x, blast.z, blast.intensity, this.rng);
    if (doorBlown) {
      this.sound.playDoorSlam(this.rng);
    }

    const lethalRadius = 3.6 + blast.intensity * 0.1;

    const blastDeathKind: DeathKind = blast.culprit.toLowerCase().includes('propane') ? 'propane' : 'blast';

    // 2. Check coworkers caught in blast (drop their tools + pop corner OSHA Incident Polaroid!)
    for (let bi = 0; bi < this.bots.length; bi++) {
      const bot = this.bots[bi];
      if (!bot.character.alive) continue;
      const dx = bot.character.x - blast.x;
      const dz = bot.character.z - blast.z;
      const d = Math.hypot(dx, dz);
      if (d < lethalRadius && hasLineOfSight(blast.x, blast.z, bot.character.x, bot.character.z, this.currentPlan.walls, this.hazards.doorColliders)) {
        const nx = dx / Math.max(0.2, d);
        const nz = dz / Math.max(0.2, d);
        this.gore.spawnComedicGibs(
          bot.character.x,
          bot.character.z,
          nx,
          nz,
          bot.character.flame.lit,
          this.fluid,
          this.rng,
        );
        bot.character.killHide();
        this.sound.playWetSplat(this.rng);
        this.pushPolaroid(
          bot.character.name,
          blastDeathKind,
          blastDeathKind === 'propane' ? 'Torpedoed by runaway propane!' : 'Vaporized in gasoline flashover!',
        );
        if (this.mode === 'party') {
          this.droppedGear.dropGear(this.botGear[bi] ?? 'meter', bot.character.name, bot.character.x, bot.character.z, nx, nz);
        }
        this.showBanner(`${bot.character.name} VAPORIZED!`, 2.0);
      } else if (d < lethalRadius + 2.4 && hasLineOfSight(blast.x, blast.z, bot.character.x, bot.character.z, this.currentPlan.walls, this.hazards.doorColliders)) {
        const nx = dx / Math.max(0.2, d);
        const nz = dz / Math.max(0.2, d);
        bot.character.applyKnockback(nx * 12, nz * 12);
      }
    }

    // 3. Check player caught in blast — closed doors & concrete walls PROTECT you!
    if (this.player.alive && this.phase === 'playing') {
      const dx = this.player.x - blast.x;
      const dz = this.player.z - blast.z;
      const d = Math.hypot(dx, dz);
      const exposed = hasLineOfSight(
        blast.x,
        blast.z,
        this.player.x,
        this.player.z,
        this.currentPlan.walls,
        this.hazards.doorColliders,
      );
      if (d < lethalRadius && exposed) {
        const nx = dx / Math.max(0.2, d);
        const nz = dz / Math.max(0.2, d);
        this.gore.spawnComedicGibs(
          this.player.x,
          this.player.z,
          nx,
          nz,
          this.player.flame.lit,
          this.fluid,
          this.rng,
        );
        this.sound.playWetSplat(this.rng);
        this.deathsTotal++;

        const award = this.rng.pick(DEATH_AWARDS);
        this.deathKind = blastDeathKind;
        this.deathHeadline = this.currentPlan.isTutorial
          ? 'FAILED ORIENTATION!'
          : this.rng.pick(DEATH_HEADLINES);
        this.deathDetail = `${blast.cause}. Culprit: ${blast.culprit}.`;
        this.awardTitle = this.currentPlan.isTutorial ? 'PROBATIONARY FIREBALL' : award.title;
        this.awardLine = this.currentPlan.isTutorial
          ? 'HR notes you exploded before completing your 25-second safety training.'
          : award.line;
        this.onboarding.recordDeathForTip(blastDeathKind, this.deathDetail);

        // If Party Chaos has living coworkers, enter Soot Ghost mode after brief killcam!
        const livingBots = this.mode === 'party' && this.bots.some((b) => b.character.alive && !b.character.escaped);
        if (livingBots) {
          this.player.enterGhostMode(this.player.x, this.player.z);
          this.showBanner('YOU BLEW UP! HAUNT SURVIVORS AS A SOOT GHOST!', 2.6);
        } else {
          this.player.killHide();
          this.enterKillcam(blast.x, blast.z, 2.85, 0.24);
        }
      } else if (d < lethalRadius + 2.6 && exposed) {
        // Survived at outer blast edge — knockback + blow out match!
        const nx = dx / Math.max(0.2, d);
        const nz = dz / Math.max(0.2, d);
        this.player.applyKnockback(nx * 11, nz * 11);
        this.player.flame.extinguish();
        this.showBanner('SHOCKWAVE BLEW OUT YOUR MATCH!', 1.8);
      } else if (!exposed && d < lethalRadius + 2.5) {
        this.showBanner('SAFE BEHIND COVER — ROOM BURNED CLEAN!', 1.8);
      }
    }
  }

  private triggerComicFlash(): void {
    // Crisp 2-frame amber-ink punch without blinding full-screen whiteout!
    this.impactFlashVal = 0.58;
    if (this.flashOverlay) {
      this.flashOverlay.animate([{ opacity: 0.35 }, { opacity: 0 }], { duration: 95, easing: 'ease-out' });
    }
  }

  private triggerVictory(): void {
    this.phase = 'victory';
    this.victoryTimeSec = this.currentPlan.timeLimitSec - this.timerSec;
    if (this.currentPlan.isTutorial) {
      this.onboarding.stopOrientation(true);
      this.awardTitle = 'OSHA PROBATION GRADUATE';
      this.awardLine = 'Legally cleared to carry open flames around industrial gasoline leaks.';
    } else {
      const award = this.rng.pick(VICTORY_AWARDS);
      this.awardTitle = award.title;
      this.awardLine = award.line;
    }
    this.sound.playVictoryFanfare();
  }

  private renderFrame(realDt: number, _elapsed: number): void {
    this.onboarding.tickRealTime(realDt);

    // Smooth cinematic slow-mo ramp-out after surviving a blast (e.g., coworker detonating!)
    if (this.phase === 'playing' && this.blastSlowMoTimer > 0) {
      this.blastSlowMoTimer = Math.max(0, this.blastSlowMoTimer - realDt);
      if (this.blastSlowMoTimer <= 0) {
        this.loop.setSlowMo(1.0);
      } else {
        const ramp = 1 - Math.min(1, this.blastSlowMoTimer / 0.65);
        this.loop.setSlowMo(0.24 + ramp * 0.76);
      }
    }

    // 3-Beat Comedic Killcam Arc:
    //  Beat 1 (0.00s..0.92s): Slow-mo blast eruption & flying hardhat/boots
    //  Beat 2 (0.92s..1.32s): Smooth timeScale ramp back to 1.0x real-time
    //  Beat 3 (1.32s..2.85s): Real-time quiet aftermath (boots settle, smoke clears, lone smoke alarm BEEP!)
    //  Beat 4 (2.85s): Smooth fade-in to OSHA Death Poster modal
    if (this.phase === 'killcam') {
      this.killcamElapsed += realDt;
      const holdEnd = 0.92;
      const rampEnd = 1.32;
      if (this.killcamElapsed <= holdEnd) {
        this.loop.setSlowMo(this.killcamSlowMoBase);
      } else if (this.killcamElapsed < rampEnd) {
        const t = (this.killcamElapsed - holdEnd) / (rampEnd - holdEnd);
        this.loop.setSlowMo(this.killcamSlowMoBase + (1 - this.killcamSlowMoBase) * t);
      } else {
        this.loop.setSlowMo(1.0);
      }

      if (this.killcamElapsed >= this.killcamDuration) {
        this.phase = 'dead';
        this.loop.setSlowMo(1.0);
      }
    }

    // Lone comedic smoke alarm beep echoing in real time during the quiet aftermath & death screen
    if (this.phase === 'killcam' || this.phase === 'dead') {
      this.smokeAlarmTimer -= realDt;
      if (this.smokeAlarmTimer <= 0) {
        this.sound.playSmokeAlarmBeep();
        this.smokeAlarmTimer = 2.6;
      }
    }

    // Fast decay for crisp 2-frame comic-ink punch
    if (this.impactFlashVal > 0.001) {
      this.impactFlashVal = Math.max(0, this.impactFlashVal - realDt * 14.0);
    }

    const tip = this.player.flame.getTipWorldPosition();
    this.gasVis.setTorchPosition(tip.x, tip.z, this.player.flame.lit);
    this.gpu.impactFlashUniform.value = this.impactFlashVal;
    const chokeFactor = THREE.MathUtils.clamp(this.chokeTimer / 3.2, 0, 1);
    this.cameraRig.setSway(chokeFactor);
    this.gpu.dangerVignetteUniform.value = THREE.MathUtils.clamp((this.smoothLelPercent - 48) / 52, 0, 1);
    this.gpu.chokeVignetteUniform.value = chokeFactor;

    this.cameraRig.update(
      realDt,
      this.player.x,
      this.player.z,
      this.player.handWorldX,
      this.player.handWorldZ,
    );

    this.gpu.render();
    this.hud.update(this.buildHudSnapshot());
  }

  private buildHudSnapshot(): HudSnapshot {
    const aliveBots = this.bots.filter((b) => b.character.alive && !b.character.escaped).length;
    const survivorsAlive = (this.player.alive ? 1 : 0) + (this.mode === 'party' ? aliveBots : 0);
    const activeBeat = this.onboarding.getActiveBeat();
    return {
      phase: this.phase,
      mode: this.mode,
      levelIndex: this.levelIndex,
      levelCount: FLOORPLANS.length,
      levelName: this.currentPlan.name,
      levelSubtitle: this.currentPlan.subtitle,
      timerSec: this.timerSec,
      matchesLeft: this.matchesLeft,
      matchesMax: this.matchesMax,
      matchBurnRatio: this.player.flame.burnRemainingSec / Math.max(1, this.player.flame.maxBurnSec),
      flameLit: this.player.flame.lit,
      flameShielded: this.player.flame.shielded,
      lelPercent: this.smoothLelPercent,
      windStress: this.lastWindStress,
      probing: this.player.probing,
      chokingRatio: THREE.MathUtils.clamp(this.chokeTimer / 3.2, 0, 1),
      scanReadyRatio: 1,
      scanActive: this.player.probing,
      ghostMode: this.player.ghostMode,
      survivorsAlive,
      totalCrew: this.mode === 'party' ? 1 + this.bots.length : 1,
      deathsTotal: this.deathsTotal,
      muted: this.sound.isMuted(),
      interactionHint: this.lastInteractionHint,
      statusBanner: this.statusBanner,
      deathKind: this.deathKind,
      deathHeadline: this.deathHeadline,
      deathDetail: this.deathDetail,
      incidentPolaroid: this.incidentPolaroid,
      playerRole: this.playerRole,
      hasMatches: this.hasMatches,
      hasMeter: this.hasMeter,
      hasWrench: this.hasWrench,
      awardTitle: this.awardTitle,
      awardLine: this.awardLine,
      victoryTimeSec: this.victoryTimeSec,
      paused: this.loop.isPaused(),
      isTutorialLevel: Boolean(this.currentPlan.isTutorial),
      filmstripOpen: this.onboarding.filmstripOpen,
      filmstripSlide: this.onboarding.filmstripSlide,
      filmstripTotal: FILMSTRIP_SLIDE_COUNT,
      roleFlashSec: this.onboarding.roleFlashSec,
      tutorialActive: this.onboarding.tutorialActive,
      tutorialStepIndex: activeBeat?.index ?? 0,
      tutorialStepCount: 4,
      tutorialPrompt: activeBeat?.prompt ?? '',
      tutorialSub: activeBeat?.sub ?? '',
      tutorialSpotlight: activeBeat?.spotlight ?? 'none',
      deathTip: this.onboarding.getDeathTip(),
    };
  }

  private exposeTestHooks(): void {
    const getDiagnostics = (): RendererDiagnostics => {
      const info = this.gpu.renderer.info;
      return {
        backend: 'webgpu',
        drawCalls: info.render.drawCalls ?? info.render.calls ?? 0,
        triangles: info.render.triangles ?? 0,
        geometries: info.memory.geometries ?? 0,
        textures: info.memory.textures ?? 0,
        fps: this.loop.getFps(),
        fluidCells: this.fluid.count,
        activeFuelTotal: Number(this.fluid.activeFuelTotal.toFixed(1)),
        activeFireCells: this.fluid.activeFireCells,
        activeGibs: this.gore.activeChunkCount,
      };
    };

    window.__THREE_GAME_DIAGNOSTICS__ = getDiagnostics;
    window.__TINDER_TEST__ = {
      getDiagnostics,
      setSeed: (seed: number) => {
        this.rng = createSeededRng(seed);
      },
      setPausedForScreenshot: (paused: boolean) => {
        this.loop.setPaused(paused);
      },
      triggerScan: () => {
        this.player.probing = true;
      },
      triggerExplosion: () => {
        this.fluid.injectBlast(
          this.player.x + 0.5,
          this.player.z,
          4.2,
          16,
          'Test Detonation',
          'Simulated high-concentration ignition',
        );
      },
      setState: (state: string) => {
        if (state === 'title') {
          this.onboarding.skipFilmstrip();
          this.phase = 'title';
          this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
        } else if (state === 'orientation') {
          this.onboarding.skipFilmstrip();
          this.mode = 'solo';
          this.loadLevel(0, true);
          this.phase = 'playing';
        } else if (state === 'active-play') {
          this.onboarding.skipFilmstrip();
          this.mode = 'party';
          this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
          this.phase = 'playing';
          this.player.x = -5.6;
          this.player.z = 3.2;
          this.cameraRig.snapTo(this.player.x, this.player.z);
          for (let i = 0; i < 15; i++) this.stepSim(1 / 60, i / 60);
        } else if (state === 'explosion') {
          this.onboarding.skipFilmstrip();
          this.mode = 'party';
          this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
          this.phase = 'playing';
          this.player.x = -1.2;
          this.player.z = 3.2;
          this.fluid.injectBlast(-1.0, 3.2, 4.4, 17, 'YOU', 'Waved a match directly over the garage puddle');
          for (let i = 0; i < 10; i++) this.stepSim(1 / 60, i / 60);
        } else if (state === 'dead') {
          this.onboarding.skipFilmstrip();
          this.mode = 'solo';
          this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
          this.phase = 'playing';
          this.player.x = -1.2;
          this.player.z = 3.2;
          this.fluid.injectBlast(-1.2, 3.2, 4.4, 17, 'YOU', 'Open flame met concentrated gasoline vapor');
          this.stepSim(1 / 60, 0.1);
          this.phase = 'dead';
          this.loop.setSlowMo(1);
        } else if (state === 'victory') {
          this.onboarding.skipFilmstrip();
          this.mode = 'solo';
          this.loadLevel(FIRST_PLAYABLE_SECTOR_INDEX, true);
          this.triggerVictory();
        }
        return { state };
      },
    };
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.cameraRig.resize(w, h);
    this.gpu?.resize(w, h);
  };

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.loop.stop();
    this.input.dispose();
    this.sound.dispose();
    this.player.dispose();
    for (const b of this.bots) b.dispose();
    this.world.dispose();
    this.gasVis.dispose();
    this.airflowLines.dispose();
    this.gore.dispose();
    this.worldIcons.dispose();
    this.fluid.dispose();
    this.mats.dispose();
    this.gpu?.dispose();
  }
}
