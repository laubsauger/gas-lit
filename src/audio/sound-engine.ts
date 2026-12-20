import type { SeededRng } from '../core/rng';

/**
 * Event-driven Web Audio procedural sound designer for TINDER.
 * Couples continuous gas hiss + LEL Geiger ticks + bass-heavy blasts +
 * wet comedic splats + lone rubble smoke-alarm beeps directly to gameplay state.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private hissGain: GainNode | null = null;
  private hissFilter: BiquadFilterNode | null = null;
  private roomHumGain: GainNode | null = null;

  private muted = false;
  private unlocked = false;
  private geigerTimer = 0;

  unlock(): void {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    // Pre-generate 2 seconds of white noise for hiss, matches, fireballs, and puffs
    const len = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let seed = 0x1234567;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }

    // Continuous industrial room hum
    const humOsc = this.ctx.createOscillator();
    humOsc.type = 'sawtooth';
    humOsc.frequency.value = 58;
    const humFilter = this.ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 135;
    this.roomHumGain = this.ctx.createGain();
    this.roomHumGain.gain.value = 0.045;
    humOsc.connect(humFilter).connect(this.roomHumGain).connect(this.masterGain);
    humOsc.start();

    // Continuous dynamic gasoline vapor hiss
    const hissSrc = this.ctx.createBufferSource();
    hissSrc.buffer = this.noiseBuffer;
    hissSrc.loop = true;
    this.hissFilter = this.ctx.createBiquadFilter();
    this.hissFilter.type = 'bandpass';
    this.hissFilter.frequency.value = 2600;
    this.hissFilter.Q.value = 2.4;
    this.hissGain = this.ctx.createGain();
    this.hissGain.gain.value = 0;
    hissSrc.connect(this.hissFilter).connect(this.hissGain).connect(this.masterGain);
    hissSrc.start();

    this.unlocked = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  updateContinuous(dt: number, lelRatio: number, playing: boolean, rng: SeededRng): void {
    if (!this.ctx || !this.hissGain || !this.hissFilter || !this.roomHumGain) return;
    const now = this.ctx.currentTime;

    const clampedLel = Math.max(0, Math.min(1.5, lelRatio));
    const targetHiss = playing ? Math.min(0.24, Math.max(0.015, clampedLel * 0.16)) : 0;
    this.hissGain.gain.setTargetAtTime(targetHiss, now, 0.08);
    this.hissFilter.frequency.setTargetAtTime(1900 + clampedLel * 2400, now, 0.08);
    this.roomHumGain.gain.setTargetAtTime(playing ? 0.045 : 0.015, now, 0.12);

    // Sensitive close-range industrial LEL Gas Meter Geiger clicks (start ticking at 14% LEL!)
    if (playing && clampedLel > 0.14) {
      this.geigerTimer -= dt;
      if (this.geigerTimer <= 0) {
        this.playGeigerClick(clampedLel, rng);
        const rate = 1.8 + Math.pow(Math.min(1.25, clampedLel), 1.85) * 16;
        this.geigerTimer = 1 / rate;
      }
    } else {
      this.geigerTimer = 0.06;
    }
  }

  private playGeigerClick(lelRatio: number, rng: SeededRng): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = (1150 + lelRatio * 950) * rng.range(0.95, 1.05);
    g.gain.setValueAtTime(0.065 + Math.min(0.07, lelRatio * 0.05), now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.025);
  }

  playMatchStrike(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Gritty strike scratch
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3200 * rng.range(0.92, 1.08), now);
    bp.frequency.exponentialRampToValueAtTime(900, now + 0.18);
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.26);
  }

  playFlameBlowout(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1100, now);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(lp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.25);
  }

  playProbeClick(active: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(active ? 680 : 420, now);
    osc.frequency.exponentialRampToValueAtTime(active ? 1120 : 260, now + 0.045);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playElectricCrackle(rng: SeededRng, gainScale = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(4200 * rng.range(0.75, 1.35), now);
    hp.Q.value = 3.2;
    const g = this.ctx.createGain();
    const vol = Math.min(0.22, 0.14 * gainScale);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(hp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.075);

    const buzz = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    buzz.type = 'sawtooth';
    buzz.frequency.setValueAtTime(120 * rng.range(0.95, 1.05), now);
    bg.gain.setValueAtTime(vol * 0.45, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    buzz.connect(bg).connect(this.masterGain);
    buzz.start(now);
    buzz.stop(now + 0.095);
  }

  playDoorSlam(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Pneumatic hydraulic sliding airlock hiss + heavy latch clunk
    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600 * rng.range(0.92, 1.08), now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.32);
    bp.Q.value = 1.8;
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.001, now);
    wg.gain.linearRampToValueAtTime(0.24, now + 0.04);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    whoosh.connect(bp).connect(wg).connect(this.masterGain);
    whoosh.start(now);
    whoosh.stop(now + 0.36);

    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(135, now + 0.02);
    clunk.frequency.exponentialRampToValueAtTime(38, now + 0.2);
    cg.gain.setValueAtTime(0.32, now + 0.02);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    clunk.connect(cg).connect(this.masterGain);
    clunk.start(now + 0.02);
    clunk.stop(now + 0.24);
  }

  playElectricZap(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110 * rng.range(0.9, 1.15), now);
    osc.frequency.linearRampToValueAtTime(640, now + 0.06);
    osc.frequency.linearRampToValueAtTime(95, now + 0.16);
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playCough(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(620 * rng.range(0.9, 1.1), now);
    bp.frequency.exponentialRampToValueAtTime(260, now + 0.16);
    bp.Q.value = 2.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.2);
  }

  playSwitchSnap(on: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 520 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 880 : 190, now + 0.08);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playBoilerBurp(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.36);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(lp).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  playFlourPuff(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.3);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    src.connect(lp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.34);
  }

  playShove(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240 * rng.range(0.9, 1.1), now);
    osc.frequency.exponentialRampToValueAtTime(85, now + 0.11);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playAnticipationPlink(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1680, now);
    osc.frequency.exponentialRampToValueAtTime(2350, now + 0.06);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playExplosion(intensity: number, rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const scale = Math.min(1.25, 0.7 + intensity * 0.04);

    // 1. Sub-bass punch drop
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(128 * rng.range(0.92, 1.06), now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.58);
    subG.gain.setValueAtTime(0.68 * scale, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    sub.connect(subG).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.68);

    // 2. Massive fireball roar
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2800, now);
    lp.frequency.exponentialRampToValueAtTime(160, now + 0.95);
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.62 * scale, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
    roar.connect(lp).connect(rg).connect(this.masterGain);
    roar.start(now);
    roar.stop(now + 1.08);
  }

  playWetSplat(rng: SeededRng): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(860 * rng.range(0.85, 1.15), now);
    bp.frequency.exponentialRampToValueAtTime(210, now + 0.14);
    bp.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    src.connect(bp).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.18);
  }

  playSmokeAlarmBeep(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = 3150;
    g.gain.setValueAtTime(0.075, now);
    g.gain.setValueAtTime(0.075, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.1);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playVictoryFanfare(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.085;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.22, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
