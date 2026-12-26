import type { ShipEvent } from './types';

export class ShipSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastTickBucket = -1;

  constructor() {
    try {
      if (localStorage.getItem('blastgrid_muted') === '1') this.muted = true;
    } catch {
      // ignore
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      const length = this.ctx.sampleRate * 1.4;
      const buf = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /** Subtle crisp golf-meter ticks as power bar sweeps across 10% notches */
  updateChargeFeedback(charging: boolean, power: number): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (!charging) {
      this.lastTickBucket = -1;
      return;
    }
    const bucket = Math.floor(power * 10);
    if (bucket !== this.lastTickBucket) {
      this.lastTickBucket = bucket;
      this.playTone(320 + bucket * 55, 360 + bucket * 58, 0.045, 'triangle', 0.055);
    }
  }

  handleEvents(events: ShipEvent[], quiet = false): void {
    if (this.muted || quiet || !this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      switch (ev.type) {
        case 'fire':
          this.playMortarBoom(ev.power);
          break;
        case 'splash':
          this.playSplash(ev.strength, ev.nearMiss);
          break;
        case 'island_hit':
          this.playRockHit();
          break;
        case 'ship_hit':
          this.playShipHit(ev.kind);
          break;
        case 'ship_sink':
          this.playShipSink();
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
    dur: number,
    type: OscillatorType,
    vol: number,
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
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  private playNoise(
    dur: number,
    freq: number,
    endFreq: number,
    type: BiquadFilterType,
    vol: number,
    delay = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + dur + 0.03);
  }

  private playMortarBoom(power: number): void {
    const punch = 0.78 + power * 0.45;
    // Deep cannon thump + air pop
    this.playTone(135 + power * 30, 34, 0.34, 'sine', 0.28 * punch);
    this.playNoise(0.28, 1200, 180, 'lowpass', 0.22 * punch);
    // Subtle basketball-swish launch whoosh
    this.playTone(280 + power * 180, 560 + power * 200, 0.16, 'sine', 0.05, 0.03);
  }

  private playSplash(strength: number, nearMiss: boolean): void {
    const vol = (nearMiss ? 0.22 : 0.14) * Math.min(1.2, strength);
    // Ker-plunk + foamy spray
    this.playTone(190, 62, 0.18, 'sine', vol * 0.8);
    this.playNoise(0.45, 2200, 420, 'bandpass', vol, 0.02);
    this.playNoise(0.32, 3400, 900, 'highpass', vol * 0.45, 0.05);
  }

  private playRockHit(): void {
    this.playNoise(0.18, 1400, 320, 'bandpass', 0.14);
    this.playTone(240, 85, 0.14, 'triangle', 0.12);
  }

  private playShipHit(kind: 'bullseye' | 'direct' | 'splash'): void {
    if (kind === 'splash') {
      this.playSplash(1.15, true);
      this.playTone(140, 65, 0.2, 'triangle', 0.12, 0.04);
      return;
    }
    // Timber crunch + boom
    this.playTone(125, 32, 0.36, 'sine', 0.28);
    this.playNoise(0.32, 1650, 220, 'lowpass', 0.24);
    this.playNoise(0.18, 2400, 750, 'bandpass', 0.16, 0.03);

    if (kind === 'bullseye') {
      // Crisp celebratory "SWISH CRIT" bell chord!
      [659, 880, 1318].forEach((f, idx) => {
        this.playTone(f, f * 1.02, 0.22, 'triangle', 0.13, 0.04 + idx * 0.05);
      });
    }
  }

  private playShipSink(): void {
    this.playTone(110, 26, 0.85, 'sawtooth', 0.18);
    this.playNoise(0.75, 950, 140, 'lowpass', 0.24);
    this.playNoise(0.8, 1800, 320, 'bandpass', 0.18, 0.16);
  }

  private playCountdown(step: number): void {
    if (step > 0) {
      this.playTone(392, 392, 0.11, 'triangle', 0.12);
    } else {
      this.playTone(523, 523, 0.14, 'triangle', 0.14);
      this.playTone(784, 784, 0.26, 'triangle', 0.16, 0.07);
    }
  }

  private playRoundWin(): void {
    [392, 523, 659, 784].forEach((f, i) => {
      this.playTone(f, f, 0.18, 'triangle', 0.13, i * 0.09);
    });
  }

  private playVictoryFanfare(): void {
    const notes = [
      { f: 392, d: 0.14, t: 0 },
      { f: 523, d: 0.14, t: 0.12 },
      { f: 659, d: 0.14, t: 0.24 },
      { f: 784, d: 0.28, t: 0.36 },
      { f: 659, d: 0.14, t: 0.56 },
      { f: 1046, d: 0.5, t: 0.7 },
    ];
    for (const n of notes) {
      this.playTone(n.f, n.f, n.d, 'triangle', 0.15, n.t);
      this.playTone(n.f * 0.5, n.f * 0.5, n.d, 'sine', 0.09, n.t);
    }
  }
}
