import type { GameMode, HudSnapshot } from '../core/types';

export interface HudCallbacks {
  onStart(mode: GameMode): void;
  onRetry(): void;
  onNextLevel(): void;
  onToggleMute(): void;
  onCleanFloor(): void;
  onBackToTitle(): void;
}

/**
 * Authored Jackbox/OSHA game HUD and modal states.
 * Pure view over HudSnapshot — dispatches user intents via callbacks.
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;
  private selectedMode: GameMode = 'solo';

  private lastPhase = '';
  private lastMode: GameMode = 'solo';
  private lastLevelIdx = -1;

  // Live HUD element refs
  private sectorTitleEl: HTMLElement | null = null;
  private sectorSubEl: HTMLElement | null = null;
  private timerEl: HTMLElement | null = null;
  private lelValEl: HTMLElement | null = null;
  private lelFillEl: HTMLElement | null = null;
  private matchPipsEl: HTMLElement | null = null;
  private burnFillEl: HTMLElement | null = null;
  private scanFillEl: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;
  private bannerEl: HTMLElement | null = null;
  private muteBtnEl: HTMLButtonElement | null = null;
  private crewBadgeEl: HTMLElement | null = null;
  private overlayEl: HTMLElement | null = null;

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;
    this.mountBaseHud();
  }

  private mountBaseHud(): void {
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-cluster sector-badge">
          <div class="sector-title" data-el="sector-title">SECTOR 01</div>
          <div class="sector-sub" data-el="sector-sub">Loading facility...</div>
        </div>
        <div class="hud-cluster hud-metrics">
          <div class="lel-meter">
            <div class="meter-header">
              <span>GAS LEL</span>
              <span class="lel-value" data-el="lel-val">0% CLEAR</span>
            </div>
            <div class="meter-track"><div class="meter-fill" data-el="lel-fill"></div></div>
          </div>
          <div class="timer-box" data-el="timer">80.0</div>
          <div data-el="crew-badge" style="font-family:var(--font-mono);font-size:12px;font-weight:700;color:var(--safe);display:none;"></div>
          <button class="icon-btn" data-el="mute-btn" title="Toggle Audio (M)">SFX ON</button>
          <button class="icon-btn" data-el="retry-btn" title="Instant Restart (R)">RETRY</button>
        </div>
      </div>

      <div class="hud-center-banner">
        <div data-el="hint" class="hint-chip" style="display:none;"></div>
        <div data-el="banner" class="banner-pill" style="display:none;"></div>
      </div>

      <div class="hud-bottom">
        <div class="hud-cluster matchbook-cluster">
          <div>
            <div class="meter-header"><span>MATCHBOOK</span></div>
            <div class="match-pips" data-el="match-pips"></div>
          </div>
          <div class="burn-bar-wrap">
            <div class="meter-header"><span>SNIFF [SPACE]</span></div>
            <div class="meter-track"><div class="meter-fill" data-el="scan-fill"></div></div>
          </div>
        </div>

        <button class="icon-btn" data-el="help-btn" title="Show Controls">CONTROLS [?]</button>
      </div>

      <div class="controls-popover" data-el="controls-pop">
        <div><kbd>WASD</kbd> Move (<kbd>Shift</kbd> Creep)</div>
        <div><kbd>Mouse</kbd> Aim &amp; Whip to Fan Air</div>
        <div><kbd>LMB</kbd> Door / Exhaust Fan / Valve / Shove</div>
        <div><kbd>Space</kbd> Sniff Gas (open rooms only)</div>
        <div><kbd>E</kbd> Snuff / Strike Match</div>
        <div><kbd>RMB</kbd> Hold to Cup &amp; Shield Flame</div>
        <div><kbd>Q</kbd> Toss Lit Match (0.4s fuse)</div>
        <div><kbd>R</kbd> Instant Retry · <kbd>M</kbd> Mute</div>
      </div>

      <div data-el="overlay"></div>
    `;

    this.sectorTitleEl = this.root.querySelector('[data-el="sector-title"]');
    this.sectorSubEl = this.root.querySelector('[data-el="sector-sub"]');
    this.timerEl = this.root.querySelector('[data-el="timer"]');
    this.lelValEl = this.root.querySelector('[data-el="lel-val"]');
    this.lelFillEl = this.root.querySelector('[data-el="lel-fill"]');
    this.matchPipsEl = this.root.querySelector('[data-el="match-pips"]');
    this.burnFillEl = null;
    this.scanFillEl = this.root.querySelector('[data-el="scan-fill"]');
    this.hintEl = this.root.querySelector('[data-el="hint"]');
    this.bannerEl = this.root.querySelector('[data-el="banner"]');
    this.muteBtnEl = this.root.querySelector('[data-el="mute-btn"]');
    this.crewBadgeEl = this.root.querySelector('[data-el="crew-badge"]');
    this.overlayEl = this.root.querySelector('[data-el="overlay"]');

    const pop = this.root.querySelector('[data-el="controls-pop"]');
    this.root.querySelector('[data-el="help-btn"]')?.addEventListener('click', () => {
      pop?.classList.toggle('open');
    });

    this.muteBtnEl?.addEventListener('click', () => this.cb.onToggleMute());
    this.root.querySelector('[data-el="retry-btn"]')?.addEventListener('click', () => this.cb.onRetry());
  }

  update(s: HudSnapshot): void {
    if (this.sectorTitleEl) this.sectorTitleEl.textContent = s.levelName;
    if (this.sectorSubEl) this.sectorSubEl.textContent = s.levelSubtitle;

    if (this.timerEl) {
      this.timerEl.textContent = s.timerSec.toFixed(1);
      this.timerEl.classList.toggle('urgent', s.timerSec < 12 && s.phase === 'playing');
    }

    if (this.lelValEl && this.lelFillEl) {
      const pct = Math.min(100, Math.max(0, Math.round(s.lelPercent)));
      const tag = pct >= 85 ? 'IGNITE!' : pct >= 40 ? 'FUMES' : 'CLEAR';
      this.lelValEl.textContent = `${pct}% ${tag}`;
      this.lelFillEl.style.width = `${pct}%`;
      this.lelFillEl.classList.toggle('warn', pct >= 40 && pct < 85);
      this.lelFillEl.classList.toggle('critical', pct >= 85);
    }

    if (this.burnFillEl) {
      this.burnFillEl.style.width = `${s.flameLit ? Math.round(s.matchBurnRatio * 100) : 0}%`;
    }
    if (this.scanFillEl) {
      this.scanFillEl.style.width = `${Math.round(s.scanReadyRatio * 100)}%`;
    }

    if (this.matchPipsEl) {
      let html = '';
      for (let i = 0; i < s.matchesMax; i++) {
        const isCurrentLit = s.flameLit && i === s.matchesLeft;
        const isAvailable = i < s.matchesLeft;
        const cls = isCurrentLit ? 'match-pip lit' : isAvailable ? 'match-pip' : 'match-pip spent';
        html += `<div class="${cls}"></div>`;
      }
      this.matchPipsEl.innerHTML = html;
    }

    if (this.muteBtnEl) {
      this.muteBtnEl.textContent = s.muted ? 'SFX OFF' : 'SFX ON';
    }

    if (this.crewBadgeEl) {
      if (s.mode === 'party') {
        this.crewBadgeEl.style.display = 'block';
        this.crewBadgeEl.textContent = `CREW ${s.survivorsAlive}/${s.totalCrew}`;
      } else {
        this.crewBadgeEl.style.display = 'none';
      }
    }

    if (this.hintEl) {
      if (s.interactionHint && s.phase === 'playing') {
        this.hintEl.style.display = 'inline-block';
        this.hintEl.textContent = s.interactionHint;
      } else {
        this.hintEl.style.display = 'none';
      }
    }

    if (this.bannerEl) {
      if (s.ghostMode && s.phase === 'playing') {
        this.bannerEl.style.display = 'inline-block';
        this.bannerEl.className = 'banner-pill ghost';
        this.bannerEl.textContent = 'SOOT GHOST MODE — SLAP DOORS & FANS TO SABOTAGE SURVIVORS!';
      } else if (s.statusBanner && s.phase === 'playing') {
        this.bannerEl.style.display = 'inline-block';
        this.bannerEl.className = 'banner-pill';
        this.bannerEl.textContent = s.statusBanner;
      } else {
        this.bannerEl.style.display = 'none';
      }
    }

    if (s.phase !== this.lastPhase || s.mode !== this.lastMode || s.levelIndex !== this.lastLevelIdx) {
      this.lastPhase = s.phase;
      this.lastMode = s.mode;
      this.lastLevelIdx = s.levelIndex;
      this.renderOverlay(s);
    }
  }

  private renderOverlay(s: HudSnapshot): void {
    if (!this.overlayEl) return;

    if (s.phase === 'playing' || s.phase === 'killcam') {
      this.overlayEl.innerHTML = '';
      return;
    }

    if (s.phase === 'title') {
      this.overlayEl.innerHTML = `
        <div class="overlay-backdrop">
          <div class="modal-card">
            <div class="hazard-ribbon"></div>
            <h1 class="game-logo">GAS-LIT</h1>
            <p class="modal-subtitle">
              Carry a live match through pitch-black facilities flooded with real fluid-simulated gasoline vapor, burping boilers, and explosive flour sacks. Reach the green Exit hatch without repainting the concrete.
            </p>
            <div class="mode-grid">
              <button class="mode-btn ${this.selectedMode === 'solo' ? 'selected' : ''}" data-mode="solo">
                <strong>SOLO GAUNTLET</strong>
                <span>Tense 3-sector escape puzzle. Vent fumes, crank valves, zero-latency retries.</span>
              </button>
              <button class="mode-btn ${this.selectedMode === 'party' ? 'selected' : ''}" data-mode="party">
                <strong>PARTY CHAOS</strong>
                <span>3 clumsy OSHA coworkers huddle near your light. Blow up? Haunt them as a Soot Ghost!</span>
              </button>
            </div>
            <div class="btn-row">
              <button class="cta-btn" data-action="start">STRIKE MATCH &amp; ENTER</button>
            </div>
          </div>
        </div>
      `;

      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.mode as GameMode;
          this.selectedMode = mode;
          this.overlayEl?.querySelectorAll('[data-mode]').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
      });

      this.overlayEl.querySelector('[data-action="start"]')?.addEventListener('click', () => {
        this.cb.onStart(this.selectedMode);
      });
      return;
    }

    if (s.phase === 'dead') {
      this.overlayEl.innerHTML = `
        <div class="overlay-backdrop">
          <div class="modal-card danger">
            <div class="hazard-ribbon"></div>
            <h2 class="game-logo" style="color:var(--danger);font-size:32px;">${s.deathHeadline}</h2>
            <p class="modal-subtitle">${s.deathDetail}</p>
            <div class="award-box">
              <div class="award-label">OSHA INCIDENT AWARD</div>
              <div class="award-title">${s.awardTitle}</div>
              <div class="award-line">${s.awardLine}</div>
            </div>
            <div class="btn-row">
              <button class="cta-btn danger-btn" data-action="retry">INSTANT RETRY [R]</button>
              <button class="cta-btn secondary" data-action="title">CHANGE MODE</button>
            </div>
          </div>
        </div>
      `;
      this.overlayEl.querySelector('[data-action="retry"]')?.addEventListener('click', () => this.cb.onRetry());
      this.overlayEl.querySelector('[data-action="title"]')?.addEventListener('click', () => this.cb.onBackToTitle());
      return;
    }

    if (s.phase === 'victory') {
      const isFinal = s.levelIndex >= s.levelCount - 1;
      this.overlayEl.innerHTML = `
        <div class="overlay-backdrop">
          <div class="modal-card victory">
            <div class="hazard-ribbon"></div>
            <h2 class="game-logo" style="color:var(--safe);font-size:32px;">
              ${isFinal ? 'FACILITY CLEARED!' : 'SECTOR ESCAPED!'}
            </h2>
            <p class="modal-subtitle">
              Cleared in <strong>${s.victoryTimeSec.toFixed(1)}s</strong> with <strong>${s.matchesLeft}</strong> spare matches and <strong>${s.deathsTotal}</strong> workplace incidents on the floor.
            </p>
            <div class="award-box" style="border-left-color:var(--safe);">
              <div class="award-label" style="color:var(--safe);">SHIFT SUPERLATIVE</div>
              <div class="award-title">${s.awardTitle}</div>
              <div class="award-line">${s.awardLine}</div>
            </div>
            <div class="btn-row">
              <button class="cta-btn safe-btn" data-action="next">
                ${isFinal ? 'PLAY AGAIN FROM SECTOR 01' : 'NEXT FACILITY SECTOR'}
              </button>
              <button class="cta-btn secondary" data-action="retry">REPLAY SECTOR</button>
            </div>
          </div>
        </div>
      `;
      this.overlayEl.querySelector('[data-action="next"]')?.addEventListener('click', () => this.cb.onNextLevel());
      this.overlayEl.querySelector('[data-action="retry"]')?.addEventListener('click', () => this.cb.onRetry());
    }
  }

  showFatalWebGPUError(message: string): void {
    if (!this.overlayEl) return;
    this.overlayEl.innerHTML = `
      <div class="overlay-backdrop">
        <div class="modal-card danger">
          <div class="hazard-ribbon"></div>
          <h2 class="game-logo" style="color:var(--danger);font-size:28px;">WEBGPU REQUIRED</h2>
          <p class="modal-subtitle">${message}</p>
        </div>
      </div>
    `;
  }
}
