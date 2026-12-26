import type { GameMode } from '../game/types';
import { GOLF_POWER_MAX, GOLF_POWER_MIN } from './constants';
import type { Ship, ShipEvent, ShipGameState } from './types';

export class ShipsHudController {
  private hudEl = document.getElementById('hud')!;
  private controlsBarEl = document.getElementById('controls-bar')!;
  private controlsHintEl = document.getElementById('controls-hint')!;
  private golfPanelEl = document.getElementById('golf-hud')!;
  private windBadgeEl = document.getElementById('hud-wind')!;
  private windArrowEl = document.getElementById('wind-arrow')!;
  private windTextEl = document.getElementById('wind-text')!;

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

  // Golf Meter DOM refs (1 or 2 meters)
  private meterWrap1 = document.getElementById('golf-meter-1')!;
  private meterWrap2 = document.getElementById('golf-meter-2')!;
  private meterLabel1 = document.getElementById('golf-label-1')!;
  private meterLabel2 = document.getElementById('golf-label-2')!;
  private meterFill1 = document.getElementById('golf-fill-1')!;
  private meterFill2 = document.getElementById('golf-fill-2')!;
  private meterMarker1 = document.getElementById('golf-prev-1')!;
  private meterMarker2 = document.getElementById('golf-prev-2')!;
  private meterStatus1 = document.getElementById('golf-status-1')!;
  private meterStatus2 = document.getElementById('golf-status-2')!;

  private calloutHideTimer: number | null = null;
  private lastTopHash = '';

  setVisible(visible: boolean, mode: GameMode): void {
    this.hudEl.classList.toggle('hidden', !visible);
    this.controlsBarEl.classList.toggle('hidden', !visible);
    this.golfPanelEl.classList.toggle('hidden', !visible);
    this.windBadgeEl.classList.toggle('hidden', !visible);
    this.toastFeedEl.classList.toggle('above-golf', visible);
    this.pingEl.classList.toggle('hidden', mode !== 'online');

    // Hide Bomberman mobile touch pad during 3D ship mode
    document.getElementById('touch-controls')?.classList.add('hidden');

    this.meterWrap2.classList.toggle('hidden', mode !== 'local');

    if (mode === 'local') {
      this.controlsHintEl.innerHTML =
        '<span class="k-p1">P1</span> <kbd>WASD</kbd> Sail · <kbd>Q</kbd><kbd>E</kbd> Aim · Hold <kbd>Space</kbd> Shoot &nbsp;|&nbsp; ' +
        '<span class="k-p2">P2</span> <kbd>↑←↓→</kbd> Sail · <kbd>,</kbd><kbd>.</kbd> Aim · Hold <kbd>Enter</kbd> Shoot';
    } else {
      this.controlsHintEl.innerHTML =
        'Sail <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> &nbsp;·&nbsp; Aim Cannon <kbd>←</kbd><kbd>→</kbd> or <kbd>Q</kbd><kbd>E</kbd> &nbsp;·&nbsp; Arc Loft <kbd>↑</kbd><kbd>↓</kbd> &nbsp;·&nbsp; Golf Power: Hold &amp; Release <kbd>Space</kbd>';
    }

    if (!visible) {
      this.hideCallout();
      this.toastFeedEl.innerHTML = '';
      this.lastTopHash = '';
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
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('pop');

    if (durationMs > 0) {
      this.calloutHideTimer = window.setTimeout(() => this.hideCallout(), durationMs);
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

  handleEvents(state: ShipGameState, events: ShipEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'countdown') {
        if (ev.step > 0) {
          this.showCallout(String(ev.step), `ROUND ${state.round} · MAN THE CANNONS`, 'normal', 750);
        } else {
          this.showCallout('FIRE!', 'SINK THE RIVAL SHIP', 'normal', 900);
        }
      } else if (ev.type === 'ship_hit') {
        const target = state.ships[ev.targetId];
        if (ev.kind === 'bullseye') {
          this.pushToast(`🎯 SWISH CRIT! ${target.name} takes -${ev.damage} HULL!`, '#facc15');
        } else if (ev.kind === 'direct') {
          this.pushToast(`💥 DIRECT HIT! ${target.name} takes -${ev.damage} HULL`, '#f97316');
        } else {
          this.pushToast(`🌊 SPLASH GRAZE! ${target.name} takes -${ev.damage} HULL`, '#38bdf8');
        }
      } else if (ev.type === 'ship_sink') {
        const target = state.ships[ev.targetId];
        this.showCallout(
          'SHIP SUNK!',
          `${target.name} GOES UNDER!`,
          ev.targetId === 0 ? 'p2' : 'p1',
          1600,
        );
      } else if (ev.type === 'round_end') {
        if (ev.winnerId === -1) {
          this.showCallout('MUTUAL SINK!', 'DRAW ROUND', 'danger', 2400);
        } else {
          const w = state.ships[ev.winnerId];
          this.showCallout(
            `${w.name} WINS!`,
            `ROUND ${state.round} COMPLETE`,
            ev.winnerId === 0 ? 'p1' : 'p2',
            2400,
          );
        }
      }
    }
  }

  private renderHullBar(ship: Ship, teamClass: string): string {
    const pct = Math.max(0, Math.min(100, Math.round((ship.hp / ship.maxHp) * 100)));
    const low = pct <= 35 ? 'low' : '';
    return `
      <div class="hull-bar-wrap">
        <div class="hull-bar-track">
          <div class="hull-bar-fill ${teamClass} ${low}" style="width:${pct}%"></div>
        </div>
        <span class="hull-hp-num">${ship.hp}/${ship.maxHp}</span>
      </div>
    `;
  }

  private renderPipsHtml(wins: number, total: number, teamClass: string): string {
    let html = '';
    for (let i = 0; i < total; i++) {
      html += `<span class="win-pip ${i < wins ? `filled ${teamClass}` : ''}"></span>`;
    }
    return html;
  }

  private updateSingleGolfMeter(
    ship: Ship,
    wrapEl: HTMLElement,
    labelEl: HTMLElement,
    fillEl: HTMLElement,
    markerEl: HTMLElement,
    statusEl: HTMLElement,
    keyHint: string,
  ): void {
    const loftDeg = Math.round((ship.loftAngle * 180) / Math.PI);
    const norm = (ship.chargePower - GOLF_POWER_MIN) / (GOLF_POWER_MAX - GOLF_POWER_MIN);
    const pct = ship.charging ? Math.max(2, Math.min(100, norm * 100)) : 0;
    const prevNorm = (ship.lastShotPower - GOLF_POWER_MIN) / (GOLF_POWER_MAX - GOLF_POWER_MIN);
    const prevPct = Math.max(2, Math.min(98, prevNorm * 100));

    wrapEl.classList.toggle('charging', ship.charging);
    wrapEl.classList.toggle('reloading', ship.reloadTimer > 0);

    labelEl.textContent = `${ship.name} · ${loftDeg}° ARC`;
    fillEl.style.width = `${pct.toFixed(1)}%`;
    markerEl.style.left = `${prevPct.toFixed(1)}%`;

    if (!ship.alive) {
      statusEl.textContent = 'SUNK';
    } else if (ship.charging) {
      statusEl.textContent = `POWER ${Math.round(pct)}% — RELEASE ${keyHint}!`;
    } else if (ship.reloadTimer > 0) {
      statusEl.textContent = `RELOADING ${ship.reloadTimer.toFixed(1)}s`;
    } else {
      statusEl.textContent = `READY · HOLD ${keyHint} TO SWING`;
    }
  }

  update(state: ShipGameState, localShipId: 0 | 1 | 'both'): void {
    const s0 = state.ships[0];
    const s1 = state.ships[1];
    const secs = Math.ceil(state.roundTimer);

    const hash = [
      state.round,
      secs,
      s0.name,
      s0.hp,
      s0.wins,
      s0.alive ? 1 : 0,
      s1.name,
      s1.hp,
      s1.wins,
      s1.alive ? 1 : 0,
      Math.round(state.wind.strength * 10),
      Math.round(state.wind.angle * 10),
    ].join('|');

    if (hash !== this.lastTopHash) {
      this.lastTopHash = hash;
      this.p1NameEl.textContent = s0.name;
      this.p2NameEl.textContent = s1.name;
      this.p1WrapEl.classList.toggle('ko', !s0.alive);
      this.p2WrapEl.classList.toggle('ko', !s1.alive);
      this.p1PipsEl.innerHTML = this.renderPipsHtml(s0.wins, state.config.winsToTake, 'p1');
      this.p2PipsEl.innerHTML = this.renderPipsHtml(s1.wins, state.config.winsToTake, 'p2');
      this.p1StatsEl.innerHTML = this.renderHullBar(s0, 'p1');
      this.p2StatsEl.innerHTML = this.renderHullBar(s1, 'p2');

      this.roundEl.textContent = `ROUND ${state.round}`;
      const mm = Math.floor(secs / 60);
      const ss = secs % 60;
      this.timerEl.textContent = `${mm}:${ss < 10 ? '0' : ''}${ss}`;
      this.timerEl.classList.toggle('danger', secs <= 15);
      this.subEl.textContent = `FIRST TO ${state.config.winsToTake}`;

      // Wind indicator (converted cleanly to nautical knots feel)
      const deg = Math.round((state.wind.angle * 180) / Math.PI);
      this.windArrowEl.style.transform = `rotate(${deg}deg)`;
      const knots = (state.wind.strength * 4.2).toFixed(1);
      this.windTextEl.textContent = `WIND ${knots} KT`;
    }

    // Smooth 60fps golf power bar updates
    if (localShipId === 'both') {
      this.updateSingleGolfMeter(
        s0,
        this.meterWrap1,
        this.meterLabel1,
        this.meterFill1,
        this.meterMarker1,
        this.meterStatus1,
        'SPACE',
      );
      this.updateSingleGolfMeter(
        s1,
        this.meterWrap2,
        this.meterLabel2,
        this.meterFill2,
        this.meterMarker2,
        this.meterStatus2,
        'ENTER',
      );
    } else {
      const myShip = state.ships[localShipId];
      this.updateSingleGolfMeter(
        myShip,
        this.meterWrap1,
        this.meterLabel1,
        this.meterFill1,
        this.meterMarker1,
        this.meterStatus1,
        'SPACE',
      );
    }
  }
}
