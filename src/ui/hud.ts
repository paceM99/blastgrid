import { POWERUP_META } from '../game/constants';
import type { GameEvent, GameMode, GameState, Player } from '../game/types';

export class HudController {
  private hudEl = document.getElementById('hud')!;
  private controlsBarEl = document.getElementById('controls-bar')!;
  private controlsHintEl = document.getElementById('controls-hint')!;
  private touchControlsEl = document.getElementById('touch-controls')!;

  private p1NameEl = document.getElementById('p1-name')!;
  private p2NameEl = document.getElementById('p2-name')!;
  private p1PipsEl = document.getElementById('p1-pips')!;
  private p2PipsEl = document.getElementById('p2-pips')!;
  private p1StatsEl = document.getElementById('p1-stats')!;
  private p2StatsEl = document.getElementById('p2-stats')!;
  private p1WrapEl = document.getElementById('hud-p1')!;
  private p2WrapEl = document.getElementById('hud-p2')!;

  private roundEl = document.getElementById('hud-round')!;
  private timerEl = document.getElementById('hud-timer')!;
  private subEl = document.getElementById('hud-banner-sub')!;
  private pingEl = document.getElementById('hud-ping')!;

  private overlayEl = document.getElementById('arena-overlay')!;
  private calloutEl = document.getElementById('arena-callout')!;
  private subCalloutEl = document.getElementById('arena-subcallout')!;
  private toastFeedEl = document.getElementById('toast-feed')!;

  private calloutHideTimer: number | null = null;
  private lastRenderHash = '';

  setVisible(visible: boolean, mode: GameMode): void {
    this.hudEl.classList.toggle('hidden', !visible);
    this.controlsBarEl.classList.toggle('hidden', !visible);
    document.getElementById('golf-hud')?.classList.add('hidden');
    document.getElementById('hud-wind')?.classList.add('hidden');

    const showTouch = visible && mode !== 'local';
    this.touchControlsEl.classList.toggle('hidden', !showTouch);

    this.pingEl.classList.toggle('hidden', mode !== 'online');

    if (mode === 'local') {
      this.controlsHintEl.innerHTML =
        '<span class="k-p1">P1</span> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> + <kbd>Space</kbd> &nbsp;·&nbsp; ' +
        '<span class="k-p2">P2</span> <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> + <kbd>Enter</kbd> &nbsp;·&nbsp; <kbd>M</kbd> Mute';
    } else {
      this.controlsHintEl.innerHTML =
        'Move <kbd>WASD</kbd> or <kbd>Arrows</kbd> &nbsp;·&nbsp; Drop Bomb <kbd>Space</kbd> / <kbd>Enter</kbd> &nbsp;·&nbsp; <kbd>M</kbd> Mute';
    }

    if (!visible) {
      this.hideCallout();
      this.toastFeedEl.innerHTML = '';
      this.lastRenderHash = '';
    }
  }

  setPing(rttMs: number | null): void {
    if (rttMs === null) {
      this.pingEl.textContent = '-- ms';
      this.pingEl.className = 'ping-pill';
      return;
    }
    this.pingEl.textContent = `${rttMs} ms`;
    const cls = rttMs < 65 ? 'ping-good' : rttMs < 130 ? 'ping-mid' : 'ping-warn';
    this.pingEl.className = `ping-pill ${cls}`;
  }

  showCallout(main: string, sub = '', tone: 'normal' | 'danger' | 'p1' | 'p2' = 'normal', durationMs = 1200): void {
    if (this.calloutHideTimer !== null) {
      window.clearTimeout(this.calloutHideTimer);
      this.calloutHideTimer = null;
    }

    this.calloutEl.textContent = main;
    this.subCalloutEl.textContent = sub;
    this.overlayEl.className = `arena-overlay tone-${tone}`;

    // Re-trigger crisp pop animation
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('pop');

    if (durationMs > 0) {
      this.calloutHideTimer = window.setTimeout(() => {
        this.hideCallout();
      }, durationMs);
    }
  }

  hideCallout(): void {
    this.overlayEl.classList.add('hidden');
    this.calloutEl.classList.remove('pop');
  }

  pushToast(text: string, color: string): void {
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.style.borderLeftColor = color;
    el.textContent = text;
    this.toastFeedEl.appendChild(el);

    while (this.toastFeedEl.children.length > 3) {
      this.toastFeedEl.removeChild(this.toastFeedEl.firstChild!);
    }

    window.setTimeout(() => {
      el.classList.add('fade-out');
      window.setTimeout(() => el.remove(), 260);
    }, 2200);
  }

  handleEvents(state: GameState, events: GameEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'countdown') {
        if (ev.step > 0) {
          this.showCallout(String(ev.step), `ROUND ${state.round}`, 'normal', 750);
        } else {
          this.showCallout('BLAST!', 'FIGHT!', 'normal', 850);
        }
      } else if (ev.type === 'sudden_start') {
        this.showCallout('HURRY UP!', 'WALLS CLOSING IN!', 'danger', 1800);
      } else if (ev.type === 'pickup') {
        const meta = POWERUP_META[ev.powerUp];
        const player = state.players[ev.playerId];
        this.pushToast(`${player.name}: ${meta.label} — ${meta.desc}`, meta.color);
      } else if (ev.type === 'round_end') {
        if (ev.winnerId === -1) {
          this.showCallout('DOUBLE KO!', 'DRAW ROUND', 'danger', 2200);
        } else {
          const w = state.players[ev.winnerId];
          this.showCallout(
            `${w.name} WINS!`,
            `ROUND ${state.round} COMPLETE`,
            ev.winnerId === 0 ? 'p1' : 'p2',
            2200,
          );
        }
      }
    }
  }

  private renderStatsHtml(p: Player): string {
    const items: string[] = [
      `<span class="stat-chip chip-bomb" title="Max Bombs">💣${p.maxBombs}</span>`,
      `<span class="stat-chip chip-range" title="Blast Range">🔥${p.blastRange}</span>`,
    ];
    if (p.blastPower > 0) {
      items.push(`<span class="stat-chip chip-power" title="Stronger Power Flame (Pierces Crates)">✦${p.blastPower}</span>`);
    }
    if (p.fuseLevel > 0) {
      items.push(`<span class="stat-chip chip-fuse" title="Faster Turbo Fuse">⚡${p.fuseLevel}</span>`);
    }
    if (p.speedLevel > 0) {
      items.push(`<span class="stat-chip chip-speed" title="Swift Boots">👟${p.speedLevel}</span>`);
    }
    if (p.hasKick) {
      items.push(`<span class="stat-chip chip-kick" title="Bomb Kick">🦶</span>`);
    }
    return items.join('');
  }

  private renderPipsHtml(wins: number, total: number, teamClass: string): string {
    let html = '';
    for (let i = 0; i < total; i++) {
      html += `<span class="win-pip ${i < wins ? `filled ${teamClass}` : ''}"></span>`;
    }
    return html;
  }

  update(state: GameState): void {
    const p1 = state.players[0];
    const p2 = state.players[1];
    const secs = Math.ceil(state.roundTimer);
    const hash = [
      state.round,
      secs,
      state.suddenDeath.active ? 1 : 0,
      p1.name,
      p1.wins,
      p1.alive ? 1 : 0,
      p1.maxBombs,
      p1.blastRange,
      p1.blastPower,
      p1.fuseLevel,
      p1.speedLevel,
      p1.hasKick ? 1 : 0,
      p2.name,
      p2.wins,
      p2.alive ? 1 : 0,
      p2.maxBombs,
      p2.blastRange,
      p2.blastPower,
      p2.fuseLevel,
      p2.speedLevel,
      p2.hasKick ? 1 : 0,
    ].join('|');

    if (hash === this.lastRenderHash) return;
    this.lastRenderHash = hash;

    this.p1NameEl.textContent = p1.name;
    this.p2NameEl.textContent = p2.name;
    this.p1WrapEl.classList.toggle('ko', !p1.alive);
    this.p2WrapEl.classList.toggle('ko', !p2.alive);

    this.p1PipsEl.innerHTML = this.renderPipsHtml(p1.wins, state.config.winsToTake, 'p1');
    this.p2PipsEl.innerHTML = this.renderPipsHtml(p2.wins, state.config.winsToTake, 'p2');

    this.p1StatsEl.innerHTML = this.renderStatsHtml(p1);
    this.p2StatsEl.innerHTML = this.renderStatsHtml(p2);

    this.roundEl.textContent = `ROUND ${state.round}`;
    const mm = Math.floor(secs / 60);
    const ss = secs % 60;
    this.timerEl.textContent = `${mm}:${ss < 10 ? '0' : ''}${ss}`;
    this.timerEl.classList.toggle('danger', state.suddenDeath.active);
    this.subEl.textContent = state.suddenDeath.active
      ? 'SUDDEN DEATH'
      : `FIRST TO ${state.config.winsToTake}`;
  }
}
