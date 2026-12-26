import type { GameEvent, PowerUpType } from '../game/types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  constructor() {
    try {
      const saved = localStorage.getItem('blastgrid_muted');
      if (saved === '1') this.muted = true;
    } catch {
      // ignore storage errors
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem('blastgrid_muted', this.muted ? '1' : '0');
    } catch {
      // ignore
    }
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  handleEvents(events: GameEvent[], quiet = false): void {
    if (this.muted || quiet || !this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      switch (ev.type) {
        case 'bomb_place':
          this.playBombPlace(ev.power > 0, ev.fastLevel > 0);
          break;
        case 'bomb_kick':
          this.playKick();
          break;
        case 'explosion':
          this.playExplosion(ev.range, ev.power, ev.fastLevel, ev.chainDepth);
          break;
        case 'crate_break':
          this.playCrateBreak(ev.armored);
          break;
        case 'armor_crack':
          this.playArmorClang();
          break;
        case 'pickup':
          this.playPickup(ev.powerUp);
          break;
        case 'player_ko':
          this.playKo();
          break;
        case 'sudden_start':
          this.playHurryUp();
          break;
        case 'sudden_block':
          this.playSteelDrop();
          break;
        case 'countdown':
          this.playCountdown(ev.step);
          break;
        case 'round_end':
          if (ev.winnerId !== -1) this.playRoundWin();
          break;
        case 'match_end':
          this.playVictoryFanfare();
          break;
        default:
          break;
      }
    }
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoise(duration: number, filterFreq: number, filterType: BiquadFilterType, volume: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, filterFreq * 0.2), now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  private playBombPlace(isPower: boolean, isFast: boolean): void {
    this.playTone(170, 75, 0.11, 'triangle', 0.18);
    if (isPower) {
      this.playTone(520, 780, 0.09, 'sine', 0.08, 0.02);
    } else if (isFast) {
      this.playTone(680, 960, 0.07, 'square', 0.05, 0.015);
    } else {
      this.playTone(320, 210, 0.06, 'sine', 0.07, 0.02);
    }
  }

  private playKick(): void {
    this.playTone(220, 480, 0.09, 'triangle', 0.15);
    this.playNoise(0.07, 1400, 'bandpass', 0.1);
  }

  private playExplosion(range: number, power: number, fastLevel: number, chainDepth: number): void {
    const chainPitch = Math.pow(1.09, Math.min(chainDepth, 5));
    const punch = Math.min(1.4, 0.85 + range * 0.05 + power * 0.14);
    const dur = Math.max(0.28, 0.44 - fastLevel * 0.025);

    // Deep sub-bass impact
    this.playTone(115 * chainPitch, 28, dur * 0.9, 'sine', 0.28 * punch);
    // Filtered roar noise
    this.playNoise(dur, (power > 0 ? 1500 : 1050) * chainPitch, 'lowpass', 0.24 * punch);

    // Extra plasma sizzle for Stronger (Power) blasts
    if (power > 0) {
      this.playTone(460 * chainPitch, 110, 0.24, 'sawtooth', 0.08);
      this.playNoise(0.18, 2800, 'bandpass', 0.1);
    }
  }

  private playCrateBreak(armored: boolean): void {
    if (armored) {
      this.playNoise(0.16, 1800, 'bandpass', 0.14);
      this.playTone(260, 90, 0.14, 'square', 0.07);
    } else {
      this.playNoise(0.11, 950, 'bandpass', 0.09);
    }
  }

  private playArmorClang(): void {
    this.playTone(920, 620, 0.14, 'square', 0.09);
    this.playTone(1380, 1120, 0.11, 'triangle', 0.07, 0.01);
  }

  private playPickup(type: PowerUpType): void {
    const notes: Record<PowerUpType, number[]> = {
      bomb: [440, 554, 659],
      range: [494, 622, 740],
      power: [523, 698, 1046],
      fuse: [587, 880, 1174],
      speed: [523, 659, 784, 1046],
      kick: [392, 587, 784],
    };
    const seq = notes[type];
    seq.forEach((f, idx) => {
      this.playTone(f, f * 1.03, 0.11, 'triangle', 0.13, idx * 0.055);
    });
  }

  private playKo(): void {
    this.playTone(440, 80, 0.55, 'sawtooth', 0.16);
    this.playTone(311, 55, 0.6, 'triangle', 0.16, 0.06);
    this.playNoise(0.35, 700, 'lowpass', 0.16);
  }

  private playHurryUp(): void {
    [660, 880, 660, 880].forEach((f, i) => {
      this.playTone(f, f, 0.1, 'square', 0.09, i * 0.12);
    });
  }

  private playSteelDrop(): void {
    this.playTone(130, 42, 0.14, 'triangle', 0.14);
    this.playNoise(0.08, 600, 'lowpass', 0.09);
  }

  private playCountdown(step: number): void {
    if (step > 0) {
      this.playTone(440, 440, 0.11, 'triangle', 0.12);
    } else {
      this.playTone(587, 587, 0.12, 'triangle', 0.14);
      this.playTone(880, 880, 0.24, 'triangle', 0.16, 0.07);
    }
  }

  private playRoundWin(): void {
    [523, 659, 784, 1046].forEach((f, i) => {
      this.playTone(f, f, 0.16, 'triangle', 0.13, i * 0.085);
    });
  }

  private playVictoryFanfare(): void {
    const fanfare = [
      { f: 523, d: 0.12, t: 0 },
      { f: 659, d: 0.12, t: 0.11 },
      { f: 784, d: 0.12, t: 0.22 },
      { f: 1046, d: 0.28, t: 0.34 },
      { f: 880, d: 0.14, t: 0.52 },
      { f: 1046, d: 0.45, t: 0.66 },
    ];
    for (const n of fanfare) {
      this.playTone(n.f, n.f, n.d, 'triangle', 0.15, n.t);
      this.playTone(n.f * 0.5, n.f * 0.5, n.d, 'sine', 0.09, n.t);
    }
  }
}
