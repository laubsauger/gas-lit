export type GameMode = 'solo' | 'party';

export type GamePhase = 'title' | 'playing' | 'killcam' | 'dead' | 'victory';

export type DeathKind = 'blast' | 'electrocution' | 'asphyxiation' | 'airlock-crush' | 'propane';

export type RoleKind = 'all-in-one' | 'torch-bearer' | 'meter-tech' | 'wrench-grunt';

export interface IncidentPolaroid {
  id: number;
  victim: string;
  kind: DeathKind;
  caption: string;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface WallRect {
  x: number;
  z: number;
  w: number;
  d: number;
  height?: number;
}

export type DoorKind = 'blast-slide' | 'vault-wheel' | 'cage-grate';

export interface DoorDef {
  id: string;
  doorType?: DoorKind;
  hingeX: number;
  hingeZ: number;
  width: number;
  closedAngle: number;
  openAngle: number;
  initiallyOpen?: boolean;
}

export interface FanDef {
  id: string;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  strength: number;
  radius: number;
  initiallyOn: boolean;
  cycleSeconds?: number;
  exhaust?: boolean;
  switchX: number;
  switchZ: number;
}

export interface DuctLinkDef {
  id: string;
  inX: number;
  inZ: number;
  outX: number;
  outZ: number;
  outDirX: number;
  outDirZ: number;
  strength: number;
}

export interface PipeLeakDef {
  id: string;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  fuelRate: number;
  jetSpeed: number;
  valveX: number;
  valveZ: number;
}

export interface PuddleDef {
  id: string;
  x: number;
  z: number;
  radius: number;
  evapRate: number;
}

export interface BoilerDef {
  id: string;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  intervalSec: number;
  phaseOffsetSec?: number;
}

export interface FlourSackDef {
  id: string;
  x: number;
  z: number;
}

export interface PropaneDef {
  id: string;
  x: number;
  z: number;
}

export interface BreakerDef {
  id: string;
  x: number;
  z: number;
  rotY: number;
  initiallySparking: boolean;
}

export interface PropDef {
  kind: 'crate' | 'barrel' | 'workbench' | 'shelf' | 'toolbox' | 'cone';
  x: number;
  z: number;
  rotY?: number;
}

export interface RoomZoneDef {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  light?: {
    x: number;
    z: number;
    color: number;
    intensity: number;
    distance: number;
    flicker?: boolean;
  };
}

export interface FloorStencilDef {
  x: number;
  z: number;
  text: string;
  subtext?: string;
  rotY?: number;
  color?: string;
  width?: number;
}

export type TutorialSpotlight = 'none' | 'matchbook' | 'meter' | 'probe' | 'flame';

export interface FloorplanDef {
  id: string;
  name: string;
  subtitle: string;
  isTutorial?: boolean;
  startLit?: boolean;
  width: number;
  depth: number;
  timeLimitSec: number;
  matchesStart: number;
  spawn: Vec2;
  partySpawns: Vec2[];
  exit: { x: number; z: number; radius: number };
  rooms: RoomZoneDef[];
  walls: WallRect[];
  doors: DoorDef[];
  fans: FanDef[];
  ducts: DuctLinkDef[];
  leaks: PipeLeakDef[];
  puddles: PuddleDef[];
  boilers: BoilerDef[];
  flourSacks: FlourSackDef[];
  propaneTanks: PropaneDef[];
  breakers: BreakerDef[];
  props: PropDef[];
  stencils?: FloorStencilDef[];
}

export interface FluidProbeResult {
  fuel: number;
  temp: number;
  smoke: number;
  vx: number;
  vz: number;
  speed: number;
  gradX: number;
  gradZ: number;
  lelRatio: number;
  inFlammableWindow: boolean;
}

export interface BlastEvent {
  x: number;
  z: number;
  intensity: number;
  culprit: string;
  cause: string;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  levelIndex: number;
  levelCount: number;
  levelName: string;
  levelSubtitle: string;
  timerSec: number;
  matchesLeft: number;
  matchesMax: number;
  matchBurnRatio: number;
  flameLit: boolean;
  flameShielded: boolean;
  lelPercent: number;
  windStress: number;
  probing: boolean;
  chokingRatio: number;
  scanReadyRatio: number;
  scanActive: boolean;
  ghostMode: boolean;
  survivorsAlive: number;
  totalCrew: number;
  deathsTotal: number;
  muted: boolean;
  interactionHint: string;
  statusBanner: string;
  deathKind: DeathKind;
  deathHeadline: string;
  deathDetail: string;
  incidentPolaroid: IncidentPolaroid | null;
  playerRole: RoleKind;
  hasMatches: boolean;
  hasMeter: boolean;
  hasWrench: boolean;
  awardTitle: string;
  awardLine: string;
  victoryTimeSec: number;
  paused: boolean;
  // Onboarding & Tutorial state
  isTutorialLevel: boolean;
  filmstripOpen: boolean;
  filmstripSlide: number;
  filmstripTotal: number;
  roleFlashSec: number;
  tutorialActive: boolean;
  tutorialStepIndex: number;
  tutorialStepCount: number;
  tutorialPrompt: string;
  tutorialSub: string;
  tutorialSpotlight: TutorialSpotlight;
  deathTip: string;
}

export interface RendererDiagnostics {
  backend: 'webgpu';
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  fps: number;
  fluidCells: number;
  activeFuelTotal: number;
  activeFireCells: number;
  activeGibs: number;
}
