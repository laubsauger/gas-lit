import type { DeathKind, GameMode, HudSnapshot, RoleKind } from '../core/types';

export interface HudCallbacks {
  onStart(mode: GameMode, rolePreference?: RoleKind | 'random'): void;
  onRetry(): void;
  onNextLevel(): void;
  onToggleMute(): void;
  onCleanFloor(): void;
  onBackToTitle(): void;
}

const DEATH_POSTERS: Record<DeathKind, string> = {
  blast: `<svg viewBox="0 0 180 110" class="death-svg"><rect width="180" height="110" rx="8" fill="#181216"/><path d="M90 12 L104 38 L136 22 L120 52 L152 62 L118 72 L126 98 L90 80 L54 98 L62 72 L28 62 L60 52 L44 22 L76 38 Z" fill="#ff7b14" opacity="0.9"/><path d="M90 26 L99 44 L118 36 L108 55 L128 62 L106 68 L112 84 L90 73 L68 84 L74 68 L52 62 L72 55 L62 36 L81 44 Z" fill="#ffe066"/><g transform="translate(56,66)"><rect x="0" y="12" width="18" height="14" rx="4" fill="#14161b"/><rect x="4" y="0" width="10" height="14" rx="2" fill="#1e222b"/><path d="M8 -2 Q4 -12 10 -18" stroke="#9ca3af" stroke-width="2.5" fill="none" stroke-linecap="round"/></g><g transform="translate(104,68)"><rect x="0" y="10" width="18" height="14" rx="4" fill="#14161b"/><rect x="4" y="-2" width="10" height="14" rx="2" fill="#1e222b"/><path d="M9 -4 Q14 -14 8 -20" stroke="#9ca3af" stroke-width="2.5" fill="none" stroke-linecap="round"/></g><g transform="translate(122,20) rotate(22)"><path d="M0 14 A14 12 0 0 1 28 14 Z" fill="#facc15"/><rect x="-3" y="13" width="34" height="4" rx="2" fill="#eab308"/></g></svg>`,
  electrocution: `<svg viewBox="0 0 180 110" class="death-svg"><rect width="180" height="110" rx="8" fill="#09131e"/><path d="M22 24 L54 44 L42 52 L74 68" stroke="#6ef2ff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M158 22 L126 42 L138 50 L106 68" stroke="#6ef2ff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="90" cy="34" r="16" fill="#d8fbff"/><circle cx="84" cy="33" r="3.5" fill="#09131e"/><circle cx="96" cy="33" r="3.5" fill="#09131e"/><rect x="83" y="42" width="14" height="5" rx="1.5" fill="#09131e"/><line x1="90" y1="50" x2="90" y2="88" stroke="#d8fbff" stroke-width="4.5" stroke-linecap="round"/><path d="M74 58 H106 M76 67 H104 M78 76 H102" stroke="#d8fbff" stroke-width="3.5" stroke-linecap="round"/><path d="M72 54 L54 34 M108 54 L126 34" stroke="#d8fbff" stroke-width="4" stroke-linecap="round"/><path d="M90 88 L76 102 M90 88 L104 102" stroke="#d8fbff" stroke-width="4" stroke-linecap="round"/></svg>`,
  asphyxiation: `<svg viewBox="0 0 180 110" class="death-svg"><rect width="180" height="110" rx="8" fill="#0f1b10"/><ellipse cx="90" cy="86" rx="64" ry="14" fill="#3a6b18" opacity="0.55"/><path d="M36 74 Q48 50 38 30 M142 74 Q130 50 144 26 M60 72 Q68 56 58 40" stroke="#84cc16" stroke-width="3.5" fill="none" stroke-linecap="round" opacity="0.7"/><circle cx="90" cy="54" r="26" fill="#a3e635"/><path d="M76 46 L86 56 M86 46 L76 56 M94 46 L104 56 M104 46 L94 56" stroke="#101a0e" stroke-width="4" stroke-linecap="round"/><ellipse cx="90" cy="67" rx="8" ry="5" fill="#101a0e"/><path d="M88 69 Q90 78 96 74" stroke="#f43f5e" stroke-width="3.5" fill="none" stroke-linecap="round"/></svg>`,
  'airlock-crush': `<svg viewBox="0 0 180 110" class="death-svg"><rect width="180" height="110" rx="8" fill="#16181f"/><rect x="14" y="14" width="60" height="82" rx="4" fill="#3b4252" stroke="#64748b" stroke-width="3"/><rect x="106" y="14" width="60" height="82" rx="4" fill="#3b4252" stroke="#64748b" stroke-width="3"/><rect x="74" y="34" width="32" height="44" rx="8" fill="#e65a1a"/><rect x="76" y="48" width="28" height="6" fill="#e2e8f0"/><rect x="76" y="60" width="28" height="6" fill="#e2e8f0"/><circle cx="90" cy="24" r="11" fill="#facc15"/><path d="M62 54 L76 54 M118 54 L104 54" stroke="#f4b91a" stroke-width="4" stroke-linecap="round"/><text x="90" y="99" fill="#ff4761" font-family="Impact,sans-serif" font-size="14" text-anchor="middle" letter-spacing="1.5">CLANG!</text></svg>`,
  propane: `<svg viewBox="0 0 180 110" class="death-svg"><rect width="180" height="110" rx="8" fill="#1c1112"/><path d="M18 82 Q52 74 78 58" stroke="#ff8c1a" stroke-width="10" fill="none" stroke-linecap="round"/><path d="M24 80 Q52 74 76 58" stroke="#fff099" stroke-width="4" fill="none" stroke-linecap="round"/><g transform="translate(108,46) rotate(-26)"><rect x="-24" y="-15" width="48" height="30" rx="12" fill="#e11d48" stroke="#fda4af" stroke-width="2"/><rect x="22" y="-7" width="8" height="14" rx="2" fill="#94a3b8"/><text x="0" y="4" fill="#ffffff" font-family="monospace" font-size="9" font-weight="900" text-anchor="middle">LPG</text></g><circle cx="136" cy="26" r="9" fill="#facc15"/><text x="148" y="88" fill="#fbbf24" font-family="Impact,sans-serif" font-size="14" text-anchor="middle">YEEHAW!</text></svg>`,
};

const ROLE_LABELS: Record<RoleKind, string> = {
  'all-in-one': 'FULL OSHA KIT',
  'torch-bearer': 'TORCH BEARER (LIGHT ONLY)',
  'meter-tech': 'METER TECH (SNIFFER ONLY)',
  'wrench-grunt': 'WRENCH GRUNT (DOORS & VALVES)',
};

const SVG_ICONS = {
  hazard: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M12 3L2 20h20L12 3z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 9v5M12 17.2h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" class="ui-ico"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  soundOn: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  soundOff: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" opacity="0.5"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  retry: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M4 12a8 8 0 102.3-5.6L4 8.7M4 4v4.7h4.7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M12 2c2.5 3.6 6 6.8 6 11.2a6 6 0 11-12 0C6 10 8.5 6.8 10 4.5c.3 1.7 1.2 2.7 2 3.1 0-2 .1-3.8 0-5.6z" fill="currentColor"/></svg>`,
  probe: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M4 20l6-6M10 14l7-7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="18.5" cy="5.5" r="2.8" fill="currentColor"/><path d="M14.5 3.5a6.5 6.5 0 016 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  toss: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M4 17c4-8 10-9 16-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="3 3"/><path d="M16 7l4 4-5 1.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" class="ui-ico"><path d="M12 3l7 3v5.5c0 4.6-3 8.1-7 9.5-4-1.4-7-4.9-7-9.5V6l7-3z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/></svg>`,
  clear: `<svg viewBox="0 0 24 24" class="dial-ico"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  fumes: `<svg viewBox="0 0 24 24" class="dial-ico"><path d="M12 3s6 6.4 6 11a6 6 0 11-12 0c0-4.6 6-11 6-11z" fill="currentColor"/></svg>`,
  danger: `<svg viewBox="0 0 24 24" class="dial-ico"><circle cx="12" cy="10" r="6.5" fill="currentColor"/><rect x="8.5" y="14.5" width="7" height="4.5" rx="1.2" fill="currentColor"/><circle cx="9.6" cy="10" r="1.5" fill="#14171f"/><circle cx="14.4" cy="10" r="1.5" fill="#14171f"/></svg>`,
  choke: `<svg viewBox="0 0 24 24" class="dial-ico"><circle cx="12" cy="11" r="7" fill="currentColor"/><path d="M8.5 9.2l2.2 2.2M10.7 9.2l-2.2 2.2M13.3 9.2l2.2 2.2M15.5 9.2l-2.2 2.2" stroke="#101812" stroke-width="1.9" stroke-linecap="round"/><ellipse cx="12" cy="14.6" rx="2.4" ry="1.6" fill="#101812"/></svg>`,
};

/**
 * Tactile industrial & Jackbox-styled graphical HUD:
 *  - Bottom-right: Physical analog LEL Gas Meter (GAS-O-METER MK.IV) with live jittering needle,
 *    PROBE / ALARM LEDs, status iconography, and digital mini-readout.
 *  - Bottom-left: Illustrated open cardboard Matchbook with individual matches, active burning match
 *    animation, phosphor striker strip, and compact graphical action key chips.
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;
  private selectedMode: GameMode = 'solo';
  private selectedRole: RoleKind | 'random' = 'random';

  private lastPhase = '';
  private lastMode: GameMode = 'solo';
  private lastLevelIdx = -1;
  private lastMatchKey = '';
  private lastStatusKey = '';
  private lastMuted: boolean | null = null;
  private lastPolaroidId = -1;

  // Live HUD element refs
  private sectorTitleEl: HTMLElement | null = null;
  private sectorSubEl: HTMLElement | null = null;
  private rolePillEl: HTMLElement | null = null;
  private polaroidEl: HTMLElement | null = null;
  private timerEl: HTMLElement | null = null;
  private gaugeCasingEl: HTMLElement | null = null;
  private matchbookCardEl: HTMLElement | null = null;
  private needleEl: SVGGElement | null = null;
  private lelDigitalEl: HTMLElement | null = null;
  private dialStatusEl: HTMLElement | null = null;
  private probeLedEl: HTMLElement | null = null;
  private alarmLedEl: HTMLElement | null = null;
  private modeTagEl: HTMLElement | null = null;
  private matchTrayEl: HTMLElement | null = null;
  private chipFlameEl: HTMLElement | null = null;
  private chipProbeEl: HTMLElement | null = null;
  private chipCupEl: HTMLElement | null = null;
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
        <div class="hud-left-stack">
          <div class="hud-cluster sector-badge">
            <div class="sector-head">
              <span class="sector-ico">${SVG_ICONS.hazard}</span>
              <div>
                <div class="sector-title" data-el="sector-title">SECTOR 01</div>
                <div class="sector-sub" data-el="sector-sub">Loading facility...</div>
              </div>
            </div>
            <div class="role-badge" data-el="role-pill" style="display:none;"></div>
          </div>
          <!-- Non-interrupting Corner OSHA Incident Polaroid Stamp -->
          <div class="incident-polaroid" data-el="polaroid" style="display:none;"></div>
        </div>

        <div class="hud-cluster hud-metrics">
          <div class="timer-pill">
            <span class="timer-ico">${SVG_ICONS.clock}</span>
            <div class="timer-box" data-el="timer">80.0</div>
          </div>
          <div data-el="crew-badge" class="crew-pill" style="display:none;"></div>
          <button class="icon-btn" data-el="mute-btn" title="Toggle Audio (M)">${SVG_ICONS.soundOn}</button>
          <button class="icon-btn" data-el="retry-btn" title="Instant Restart (R)">${SVG_ICONS.retry}</button>
          <button class="icon-btn" data-el="help-btn" title="Controls">?</button>
        </div>
      </div>

      <div class="hud-center-banner">
        <div data-el="hint" class="hint-chip" style="display:none;"></div>
        <div data-el="banner" class="banner-pill" style="display:none;"></div>
      </div>

      <div class="hud-bottom">
        <!-- Illustrated Vintage Cardboard Matchbook + Compact Action Chips -->
        <div class="matchbook-deck">
          <div class="matchbook-card" data-el="matchbook-card">
            <div class="matchbook-flap">ACME SAFETY</div>
            <div class="matchbook-tray" data-el="match-tray"></div>
            <div class="matchbook-striker"><span>STRIKE AWAY FROM VAPOR</span></div>
            <div class="gear-locked-cover"><span>NO MATCHES<br/>FOLLOW TORCH</span></div>
          </div>

          <div class="action-chips">
            <div class="act-chip" data-el="chip-flame">
              <span class="act-ico">${SVG_ICONS.flame}</span>
              <span class="act-meta"><kbd>E</kbd><strong data-el="chip-flame-lbl">LIT</strong></span>
            </div>
            <div class="act-chip" data-el="chip-probe">
              <span class="act-ico">${SVG_ICONS.probe}</span>
              <span class="act-meta"><kbd>SPC</kbd><strong>PROBE</strong></span>
            </div>
            <div class="act-chip" data-el="chip-cup">
              <span class="act-ico">${SVG_ICONS.shield}</span>
              <span class="act-meta"><kbd>RMB</kbd><strong>CUP</strong></span>
            </div>
            <div class="act-chip">
              <span class="act-ico">${SVG_ICONS.toss}</span>
              <span class="act-meta"><kbd>Q</kbd><strong>TOSS</strong></span>
            </div>
          </div>
        </div>

        <!-- Physical Analog Industrial Gas Meter (GAS-O-METER MK.IV) -->
        <div class="gas-meter-casing" data-el="gauge-casing">
          <div class="meter-screw tl"></div>
          <div class="meter-screw tr"></div>
          <div class="meter-screw bl"></div>
          <div class="meter-screw br"></div>

          <div class="meter-top-bar">
            <span class="meter-brand">LEL GAS-O-METER</span>
            <div class="meter-leds">
              <span class="led-wrap"><i class="led-bulb probe" data-el="probe-led"></i><b data-el="mode-tag">LOCAL</b></span>
              <span class="led-wrap"><i class="led-bulb alarm" data-el="alarm-led"></i><b>ALM</b></span>
            </div>
          </div>

          <div class="meter-dial-bezel">
            <svg viewBox="0 0 180 108" class="meter-svg" aria-label="Gas LEL Analog Gauge">
              <defs>
                <radialGradient id="dialBg" cx="50%" cy="85%" r="85%">
                  <stop offset="0%" stop-color="#222834"/>
                  <stop offset="100%" stop-color="#0d1016"/>
                </radialGradient>
                <linearGradient id="glassGlare" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="rgba(255,255,255,0.16)"/>
                  <stop offset="45%" stop-color="rgba(255,255,255,0.0)"/>
                </linearGradient>
              </defs>
              <path d="M 14 96 A 76 76 0 0 1 166 96 Z" fill="url(#dialBg)" stroke="#384152" stroke-width="2"/>
              <!-- Colored LEL Zones: Safe (0-35%), Caution (35-75%), Explosive (75-100%) -->
              <path d="M 24 94 A 66 66 0 0 1 60 36" fill="none" stroke="#22c55e" stroke-width="8" stroke-linecap="butt" opacity="0.88"/>
              <path d="M 62 35 A 66 66 0 0 1 136 46" fill="none" stroke="#f4b91a" stroke-width="8" stroke-linecap="butt" opacity="0.92"/>
              <path d="M 138 48 A 66 66 0 0 1 156 94" fill="none" stroke="#ff2e4c" stroke-width="9" stroke-linecap="butt"/>
              <!-- Precision Scale Ticks -->
              <g stroke="#cbd5e1" stroke-width="1.6" opacity="0.75">
                <line x1="20" y1="94" x2="31" y2="94"/>
                <line x1="36" y1="52" x2="44" y2="59"/>
                <line x1="90" y1="24" x2="90" y2="35"/>
                <line x1="144" y1="52" x2="136" y2="59"/>
                <line x1="160" y1="94" x2="149" y2="94"/>
              </g>
              <g fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="800" text-anchor="middle">
                <text x="34" y="88">0</text>
                <text x="48" y="64">25</text>
                <text x="90" y="45">50</text>
                <text x="132" y="64">75</text>
                <text x="145" y="88" fill="#ff5b73">100</text>
              </g>
              <!-- Spring-Damped Physical Analog Needle -->
              <g data-el="gauge-needle" transform="rotate(-90 90 94)">
                <polygon points="87.2,94 92.8,94 90.8,26 89.2,26" fill="#ff3b4e"/>
                <polygon points="88.6,94 91.4,94 90.4,30 89.6,30" fill="#ffd2d7" opacity="0.55"/>
                <circle cx="90" cy="94" r="7.5" fill="#1e2430" stroke="#94a3b8" stroke-width="2"/>
                <circle cx="90" cy="94" r="2.6" fill="#f4b91a"/>
              </g>
              <path d="M 16 94 A 74 74 0 0 1 164 94 Z" fill="url(#glassGlare)" pointer-events="none"/>
            </svg>

            <div class="dial-readout-row">
              <span class="dial-status-badge clear" data-el="dial-status">${SVG_ICONS.clear}</span>
              <span class="dial-digital" data-el="lel-digital">000% LEL</span>
            </div>
          </div>
          <div class="gear-locked-cover"><span>NO METER<br/>LISTEN TO TECH</span></div>
        </div>
      </div>

      <div class="controls-popover" data-el="controls-pop">
        <div><kbd>WASD</kbd> Move (<kbd>Shift</kbd> Creep)</div>
        <div><kbd>Mouse</kbd> Aim &amp; Whip to Fan Air</div>
        <div><kbd>LMB</kbd> Door / Exhaust Fan / Valve / Shove</div>
        <div><kbd>Space</kbd> Hold to Extend Directional Gas Probe</div>
        <div><kbd>E</kbd> Snuff / Strike Match</div>
        <div><kbd>RMB</kbd> Hold to Cup &amp; Shield Flame</div>
        <div><kbd>Q</kbd> Toss Lit Match (0.4s fuse)</div>
        <div><kbd>R</kbd> Instant Retry · <kbd>M</kbd> Mute</div>
      </div>

      <div data-el="overlay"></div>
    `;

    this.sectorTitleEl = this.root.querySelector('[data-el="sector-title"]');
    this.sectorSubEl = this.root.querySelector('[data-el="sector-sub"]');
    this.rolePillEl = this.root.querySelector('[data-el="role-pill"]');
    this.polaroidEl = this.root.querySelector('[data-el="polaroid"]');
    this.timerEl = this.root.querySelector('[data-el="timer"]');
    this.gaugeCasingEl = this.root.querySelector('[data-el="gauge-casing"]');
    this.matchbookCardEl = this.root.querySelector('[data-el="matchbook-card"]');
    this.needleEl = this.root.querySelector('[data-el="gauge-needle"]');
    this.lelDigitalEl = this.root.querySelector('[data-el="lel-digital"]');
    this.dialStatusEl = this.root.querySelector('[data-el="dial-status"]');
    this.probeLedEl = this.root.querySelector('[data-el="probe-led"]');
    this.alarmLedEl = this.root.querySelector('[data-el="alarm-led"]');
    this.modeTagEl = this.root.querySelector('[data-el="mode-tag"]');
    this.matchTrayEl = this.root.querySelector('[data-el="match-tray"]');
    this.chipFlameEl = this.root.querySelector('[data-el="chip-flame"]');
    this.chipProbeEl = this.root.querySelector('[data-el="chip-probe"]');
    this.chipCupEl = this.root.querySelector('[data-el="chip-cup"]');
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

    if (this.rolePillEl) {
      if (s.mode === 'party' && s.phase === 'playing') {
        this.rolePillEl.style.display = 'inline-block';
        this.rolePillEl.textContent = `ROLE: ${ROLE_LABELS[s.playerRole]}`;
      } else {
        this.rolePillEl.style.display = 'none';
      }
    }

    if (this.polaroidEl) {
      const p = s.incidentPolaroid;
      if (p && s.phase === 'playing') {
        this.polaroidEl.style.display = 'block';
        if (p.id !== this.lastPolaroidId) {
          this.lastPolaroidId = p.id;
          this.polaroidEl.innerHTML = `
            <div class="polaroid-frame">
              <div class="polaroid-tag">OSHA INCIDENT CAM</div>
              ${DEATH_POSTERS[p.kind]}
              <div class="polaroid-caption"><strong>${p.victim}</strong> · ${p.caption}</div>
            </div>
          `;
        }
      } else {
        this.polaroidEl.style.display = 'none';
      }
    }

    if (this.matchbookCardEl) {
      this.matchbookCardEl.classList.toggle('gear-locked', !s.hasMatches);
    }
    if (this.gaugeCasingEl) {
      this.gaugeCasingEl.classList.toggle('gear-locked', !s.hasMeter);
    }

    if (this.timerEl) {
      this.timerEl.textContent = s.timerSec.toFixed(1);
      this.timerEl.classList.toggle('urgent', s.timerSec < 12 && s.phase === 'playing');
    }

    // Update Analog Industrial Gas Meter needle + LEDs + status iconography!
    const clampedPct = Math.min(108, Math.max(0, s.lelPercent));
    const displayPct = Math.min(100, Math.max(0, Math.round(s.lelPercent)));
    const nowSec = performance.now() * 0.001;
    const jitterAmt = clampedPct > 75 ? 4.8 : clampedPct > 20 ? 1.8 : 0.35;
    const jitter = Math.sin(nowSec * 37) * jitterAmt + Math.cos(nowSec * 53) * jitterAmt * 0.5;
    // Scale -90 deg (0% LEL) to +90 deg (100% LEL), slightly over-pegging past +90 at >100%
    const needleDeg = Math.max(-92, Math.min(96, -90 + (clampedPct / 100) * 180 + jitter));

    if (this.needleEl) {
      this.needleEl.setAttribute('transform', `rotate(${needleDeg.toFixed(1)} 90 94)`);
    }
    if (this.lelDigitalEl) {
      const padded = String(displayPct).padStart(3, '0');
      this.lelDigitalEl.textContent = `${padded}% LEL`;
      this.lelDigitalEl.classList.toggle('warn', displayPct >= 35 && displayPct < 75);
      this.lelDigitalEl.classList.toggle('critical', displayPct >= 75);
    }
    if (this.gaugeCasingEl) {
      this.gaugeCasingEl.classList.toggle('alarm-active', displayPct >= 75 && s.phase === 'playing');
      this.gaugeCasingEl.classList.toggle('probe-active', s.probing);
    }
    if (this.probeLedEl) this.probeLedEl.classList.toggle('on', s.probing);
    if (this.modeTagEl) this.modeTagEl.textContent = s.probing ? 'PROBE' : 'LOCAL';
    if (this.alarmLedEl) this.alarmLedEl.classList.toggle('on', displayPct >= 65 && s.phase === 'playing');

    const statusKey =
      s.chokingRatio > 0.18
        ? 'choke'
        : displayPct >= 75
          ? 'danger'
          : displayPct >= 25
            ? 'fumes'
            : 'clear';
    if (this.dialStatusEl && statusKey !== this.lastStatusKey) {
      this.lastStatusKey = statusKey;
      this.dialStatusEl.className = `dial-status-badge ${statusKey}`;
      this.dialStatusEl.innerHTML = SVG_ICONS[statusKey];
    }

    // Update Illustrated Matchbook (only rebuild DOM when count/lit/burn-bucket changes!)
    const burnBucket = s.flameLit ? Math.round(s.matchBurnRatio * 20) : 0;
    const matchKey = `${s.matchesLeft}|${s.matchesMax}|${s.flameLit ? 1 : 0}|${burnBucket}`;
    if (this.matchTrayEl && matchKey !== this.lastMatchKey) {
      this.lastMatchKey = matchKey;
      let html = '';
      for (let i = 0; i < s.matchesMax; i++) {
        const isCurrentLit = s.flameLit && i === s.matchesLeft;
        const isAvailable = i < s.matchesLeft;
        if (isCurrentLit) {
          const stemPx = Math.max(14, Math.round(14 + s.matchBurnRatio * 22));
          html += `
            <div class="mb-match lit">
              <div class="mb-flame"></div>
              <div class="mb-head"></div>
              <div class="mb-stem" style="height:${stemPx}px"></div>
            </div>`;
        } else if (isAvailable) {
          html += `
            <div class="mb-match ready">
              <div class="mb-head"></div>
              <div class="mb-stem"></div>
            </div>`;
        } else {
          html += `<div class="mb-match spent"><div class="mb-stub"></div></div>`;
        }
      }
      this.matchTrayEl.innerHTML = html;
    }

    if (this.chipFlameEl) {
      this.chipFlameEl.classList.toggle('active-warm', s.flameLit);
      const lbl = this.chipFlameEl.querySelector('[data-el="chip-flame-lbl"]');
      if (lbl) lbl.textContent = s.flameLit ? 'SNUFF' : 'STRIKE';
    }
    if (this.chipProbeEl) this.chipProbeEl.classList.toggle('active-amber', s.probing);
    if (this.chipCupEl) this.chipCupEl.classList.toggle('active-warm', s.flameShielded);

    if (this.muteBtnEl && this.lastMuted !== s.muted) {
      this.lastMuted = s.muted;
      this.muteBtnEl.innerHTML = s.muted ? SVG_ICONS.soundOff : SVG_ICONS.soundOn;
    }

    if (this.crewBadgeEl) {
      if (s.mode === 'party') {
        this.crewBadgeEl.style.display = 'inline-flex';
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
              Carry a live match through pitch-black facilities flooded with real fluid-simulated gasoline vapor, crackling high-voltage breakers, and explosive dust. Read your analog Gas Meter, probe doorways, and reach the green Exit Airlock in one piece.
            </p>
            <div class="mode-grid">
              <button class="mode-btn ${this.selectedMode === 'solo' ? 'selected' : ''}" data-mode="solo">
                <strong>SOLO GAUNTLET</strong>
                <span>Full OSHA kit (Matches + Analog Meter). Vent fumes, probe doors, zero-latency retries.</span>
              </button>
              <button class="mode-btn ${this.selectedMode === 'party' ? 'selected' : ''}" data-mode="party">
                <strong>PARTY CHAOS (ASYMMETRIC)</strong>
                <span>Tools split across crew! Torch Bearer, Meter Tech, or Wrench Grunt — loot dead coworkers' gear!</span>
              </button>
            </div>
            <div class="role-picker ${this.selectedMode === 'party' ? 'open' : ''}" data-el="role-picker">
              <div class="role-picker-lbl">PARTY ROLE ASSIGNMENT:</div>
              <div class="role-chip-row">
                <button class="role-chip ${this.selectedRole === 'random' ? 'selected' : ''}" data-role="random">RANDOM</button>
                <button class="role-chip ${this.selectedRole === 'torch-bearer' ? 'selected' : ''}" data-role="torch-bearer">TORCH</button>
                <button class="role-chip ${this.selectedRole === 'meter-tech' ? 'selected' : ''}" data-role="meter-tech">METER</button>
                <button class="role-chip ${this.selectedRole === 'wrench-grunt' ? 'selected' : ''}" data-role="wrench-grunt">WRENCH</button>
              </div>
            </div>
            <div class="btn-row">
              <button class="cta-btn" data-action="start">STRIKE MATCH &amp; ENTER</button>
            </div>
          </div>
        </div>
      `;

      const rolePicker = this.overlayEl.querySelector('[data-el="role-picker"]');
      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.mode as GameMode;
          this.selectedMode = mode;
          this.overlayEl?.querySelectorAll('[data-mode]').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
          rolePicker?.classList.toggle('open', mode === 'party');
        });
      });

      this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-role]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectedRole = btn.dataset.role as RoleKind | 'random';
          this.overlayEl?.querySelectorAll('[data-role]').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
      });

      this.overlayEl.querySelector('[data-action="start"]')?.addEventListener('click', () => {
        this.cb.onStart(this.selectedMode, this.selectedRole);
      });
      return;
    }

    if (s.phase === 'dead') {
      this.overlayEl.innerHTML = `
        <div class="overlay-backdrop">
          <div class="modal-card danger">
            <div class="hazard-ribbon"></div>
            <div class="death-poster-wrap">
              ${DEATH_POSTERS[s.deathKind]}
            </div>
            <h2 class="game-logo" style="color:var(--danger);font-size:30px;">${s.deathHeadline}</h2>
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
