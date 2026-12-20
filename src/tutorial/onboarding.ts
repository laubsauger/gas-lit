import type { DeathKind, GameMode, RoleKind, TutorialSpotlight } from '../core/types';

const STORAGE_KEY = 'gaslit_onboarding_v1';

interface PersistedOnboarding {
  filmstripSeen: boolean;
  orientationDone: boolean;
  seenTips: Record<string, boolean>;
}

export interface OrientationBeatDef {
  index: number;
  prompt: string;
  sub: string;
  spotlight: TutorialSpotlight;
}

export const ORIENTATION_BEATS: readonly OrientationBeatDef[] = [
  {
    index: 0,
    prompt: 'STEP 1/4: PRESS [E] TO STRIKE A MATCH',
    sub: 'The facility is pitch-black — your match is your only light.',
    spotlight: 'matchbook',
  },
  {
    index: 1,
    prompt: 'STEP 2/4: HOLD [SPACE] & AIM AT THE LEAK TO PROBE',
    sub: 'Gasoline vapor is invisible. Watch the Gas Meter needle spike.',
    spotlight: 'meter',
  },
  {
    index: 2,
    prompt: 'STEP 3/4: CLICK THE FAN SWITCH TO VENT THE FUMES',
    sub: 'Follow the yellow floor cable to the Exhaust Fan switch and click [LMB].',
    spotlight: 'none',
  },
  {
    index: 3,
    prompt: 'STEP 4/4: SNUFF [E] → OPEN VAULT DOOR → ENTER GREEN AIRLOCK',
    sub: 'Snuffing your match before opening sealed doors prevents lethal backblasts.',
    spotlight: 'flame',
  },
];

export interface RoleBriefingDef {
  role: RoleKind;
  title: string;
  headline: string;
  subline: string;
  accent: string;
  gearTag: string;
}

export const ROLE_BRIEFINGS: Record<RoleKind, RoleBriefingDef> = {
  'all-in-one': {
    role: 'all-in-one',
    title: 'FULL OSHA KIT',
    headline: 'YOU HAVE MATCHES + GAS METER',
    subline: 'Probe ahead with SPACE, vent fumes with fans, snuff [E] at sealed doors.',
    accent: '#f4b91a',
    gearTag: 'MATCHES · METER · WRENCH',
  },
  'torch-bearer': {
    role: 'torch-bearer',
    title: 'TORCH BEARER',
    headline: 'YOU HAVE THE ONLY LIGHT',
    subline: 'Everyone else is blind without you — and you have NO Gas Meter!',
    accent: '#ff7b14',
    gearTag: 'MATCHES ONLY · NO METER',
  },
  'meter-tech': {
    role: 'meter-tech',
    title: 'METER TECH',
    headline: 'YOU HAVE THE ONLY GAS METER',
    subline: 'Probe doorways with SPACE and keep the Torch Bearer out of fumes.',
    accent: '#38bdf8',
    gearTag: 'GAS METER ONLY · NO MATCHES',
  },
  'wrench-grunt': {
    role: 'wrench-grunt',
    title: 'WRENCH GRUNT',
    headline: 'YOU CRANK DOORS & VALVES FAST',
    subline: 'Stay inside the torchlight. Flip fans, open airlocks, and shove rivals.',
    accent: '#facc15',
    gearTag: 'HEAVY WRENCH · EXTRA REACH',
  },
};

const DEATH_SAFETY_TIPS: Record<string, string> = {
  blast: 'CAUSE: Lit match met ≥32% LEL fumes. TIP: Probe with [SPACE], flip an Exhaust Fan, or press [E] to snuff your match before crossing.',
  'blast-door': 'CAUSE: Opened a gas-pressurized door while holding fire. TIP: Press [E] to snuff your match BEFORE opening sealed doors!',
  electrocution: 'CAUSE: Touched a live 480V sparking junction box. TIP: Skirt wide around blue electrical arcs and wet puddles.',
  asphyxiation: 'CAUSE: Stayed inside dense fumes without oxygen. TIP: Flip an Exhaust Fan or step back to fresh air before your lungs give out.',
  'airlock-crush': 'CAUSE: Stood inside a closing hydraulic blast door. TIP: Step clear of the yellow threshold when doors cycle.',
  propane: 'CAUSE: Heated a red LPG cylinder until launch. TIP: Never toss matches [Q] near red tanks — unless aiming at coworkers.',
};

export const FILMSTRIP_SLIDE_COUNT = 4;
const FILMSTRIP_AUTO_SEC = 4.2;

/**
 * Pure state machine + localStorage persistence for GAS-LIT's 4-layer Jackbox × OSHA onboarding:
 *  1. 12s OSHA Safety Filmstrip (4 illustrated comic slides, skippable)
 *  2. Sector 00 Day-One Probation 4-beat live coach (paused timer, HUD spotlights)
 *  3. Party Chaos 3.5s Asymmetric Role Card Flash
 *  4. Contextual First-Death Yellow Safety Tape coaching tips
 */
export class OnboardingController {
  private state: PersistedOnboarding;

  filmstripOpen = false;
  filmstripSlide = 0;
  private filmstripTimer = 0;
  private onFilmstripDone: (() => void) | null = null;

  roleFlashSec = 0;

  tutorialActive = false;
  beatIndex = 0;
  private currentDeathTip = '';

  constructor() {
    this.state = this.loadState();
  }

  private loadState(): PersistedOnboarding {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedOnboarding>;
        return {
          filmstripSeen: Boolean(parsed.filmstripSeen),
          orientationDone: Boolean(parsed.orientationDone),
          seenTips: parsed.seenTips && typeof parsed.seenTips === 'object' ? { ...parsed.seenTips } : {},
        };
      }
    } catch {
      // Ignore storage errors (private mode / sandboxed iframe)
    }
    return {
      filmstripSeen: false,
      orientationDone: false,
      seenTips: {},
    };
  }

  private saveState(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Non-fatal
    }
  }

  hasSeenFilmstrip(): boolean {
    return this.state.filmstripSeen;
  }

  hasCompletedOrientation(): boolean {
    return this.state.orientationDone;
  }

  shouldPlayFilmstrip(): boolean {
    return !this.state.filmstripSeen;
  }

  shouldStartInOrientation(mode: GameMode): boolean {
    return mode === 'solo' && !this.state.orientationDone;
  }

  openFilmstrip(onDone: () => void): void {
    this.filmstripOpen = true;
    this.filmstripSlide = 0;
    this.filmstripTimer = FILMSTRIP_AUTO_SEC;
    this.onFilmstripDone = onDone;
  }

  advanceFilmstrip(): void {
    if (!this.filmstripOpen) return;
    if (this.filmstripSlide + 1 < FILMSTRIP_SLIDE_COUNT) {
      this.filmstripSlide++;
      this.filmstripTimer = FILMSTRIP_AUTO_SEC;
    } else {
      this.finishFilmstrip();
    }
  }

  skipFilmstrip(): void {
    if (!this.filmstripOpen) return;
    this.finishFilmstrip();
  }

  private finishFilmstrip(): void {
    this.filmstripOpen = false;
    this.state.filmstripSeen = true;
    this.saveState();
    const cb = this.onFilmstripDone;
    this.onFilmstripDone = null;
    if (cb) cb();
  }

  tickRealTime(realDt: number): void {
    if (this.filmstripOpen) {
      this.filmstripTimer -= realDt;
      if (this.filmstripTimer <= 0) {
        this.advanceFilmstrip();
      }
    }
    if (this.roleFlashSec > 0) {
      this.roleFlashSec = Math.max(0, this.roleFlashSec - realDt);
    }
  }

  triggerRoleFlash(durationSec = 3.4): void {
    this.roleFlashSec = durationSec;
  }

  dismissRoleFlash(): void {
    this.roleFlashSec = 0;
  }

  beginOrientation(): void {
    this.tutorialActive = true;
    this.beatIndex = 0;
  }

  stopOrientation(markCompleted: boolean): void {
    this.tutorialActive = false;
    if (markCompleted) {
      this.state.orientationDone = true;
      this.saveState();
    }
  }

  resetForReplay(): void {
    this.state.filmstripSeen = false;
    this.state.orientationDone = false;
    this.saveState();
  }

  // Live gameplay event hooks for Sector 00 beats
  onMatchLit(): boolean {
    if (this.tutorialActive && this.beatIndex === 0) {
      this.beatIndex = 1;
      return true;
    }
    return false;
  }

  onProbeSample(probing: boolean, lelPercent: number): boolean {
    if (this.tutorialActive && this.beatIndex === 1 && probing && lelPercent >= 18) {
      this.beatIndex = 2;
      return true;
    }
    return false;
  }

  onFanToggled(isOn: boolean): boolean {
    if (this.tutorialActive && this.beatIndex <= 2 && isOn) {
      this.beatIndex = 3;
      return true;
    }
    return false;
  }

  getActiveBeat(): OrientationBeatDef | null {
    if (!this.tutorialActive) return null;
    return ORIENTATION_BEATS[Math.min(this.beatIndex, ORIENTATION_BEATS.length - 1)] ?? null;
  }

  clearDeathTip(): void {
    this.currentDeathTip = '';
  }

  getDeathTip(): string {
    return this.currentDeathTip;
  }

  /**
   * Returns a 1-line yellow OSHA Safety Tape tip the FIRST time a player suffers a given cause of death.
   * Subsequent deaths of the same kind return empty string so repeat comedy awards stay crisp.
   */
  recordDeathForTip(kind: DeathKind, causeDetail: string): string {
    let tipKey: string = kind;
    if (kind === 'blast') {
      const lower = causeDetail.toLowerCase();
      if (lower.includes('door') || lower.includes('backblast') || lower.includes('rush')) {
        tipKey = 'blast-door';
      }
    }
    if (this.state.seenTips[tipKey]) {
      this.currentDeathTip = '';
      return '';
    }
    this.state.seenTips[tipKey] = true;
    this.saveState();
    this.currentDeathTip = DEATH_SAFETY_TIPS[tipKey] ?? '';
    return this.currentDeathTip;
  }

  consumeGustSnuffTip(): string | null {
    if (this.state.seenTips['gust-snuff']) return null;
    this.state.seenTips['gust-snuff'] = true;
    this.saveState();
    return 'WIND SNUFFED YOUR MATCH — HOLD [RMB] TO CUP THE FLAME WHEN RUNNING!';
  }
}
