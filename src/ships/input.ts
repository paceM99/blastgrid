import type { ShipInput } from './types';

/**
 * 100% Keyboard-Only (ZERO Mouse Required!) input controller for Broadside Arc:
 *
 * Solo / Online mode (super ergonomic 2-hand layout):
 *   - Sail Ship:       W / S (throttle) + A / D (rudder)
 *   - Aim Cannon:      Left / Right Arrows  (or Q / E)
 *   - Basketball Loft: Up / Down Arrows     (or R / F)
 *   - Golf Power Shot: Hold Space / Enter to swing power gauge, Release to fire!
 *
 * Local 2-Player mode (Same Keyboard, No Mouse):
 *   - P1 (Azure):   W/A/S/D sail · Q/E aim · R/F loft · Space hold & release
 *   - P2 (Crimson): Arrows sail  · ,/. or J/L aim · I/K loft · Enter hold & release
 */
export class ShipInputController {
  private keys = new Set<string>();

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  private isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isTyping(e.target)) return;
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
  };

  private axis(neg: boolean, pos: boolean): number {
    return (pos ? 1 : 0) - (neg ? 1 : 0);
  }

  readSoloInput(): ShipInput {
    const throttle = this.axis(this.keys.has('KeyS'), this.keys.has('KeyW'));
    const steer = this.axis(this.keys.has('KeyA'), this.keys.has('KeyD'));
    const aimTurn = this.axis(
      this.keys.has('ArrowLeft') || this.keys.has('KeyQ') || this.keys.has('KeyJ'),
      this.keys.has('ArrowRight') || this.keys.has('KeyE') || this.keys.has('KeyL'),
    );
    const loftAdj = this.axis(
      this.keys.has('ArrowDown') || this.keys.has('KeyF') || this.keys.has('KeyK'),
      this.keys.has('ArrowUp') || this.keys.has('KeyR') || this.keys.has('KeyI'),
    );
    const chargeHeld = this.keys.has('Space') || this.keys.has('Enter');

    return { throttle, steer, aimTurn, loftAdj, chargeHeld };
  }

  readLocalPair(): [ShipInput, ShipInput] {
    const p1: ShipInput = {
      throttle: this.axis(this.keys.has('KeyS'), this.keys.has('KeyW')),
      steer: this.axis(this.keys.has('KeyA'), this.keys.has('KeyD')),
      aimTurn: this.axis(this.keys.has('KeyQ'), this.keys.has('KeyE')),
      loftAdj: this.axis(this.keys.has('KeyF'), this.keys.has('KeyR')),
      chargeHeld: this.keys.has('Space'),
    };
    const p2: ShipInput = {
      throttle: this.axis(this.keys.has('ArrowDown'), this.keys.has('ArrowUp')),
      steer: this.axis(this.keys.has('ArrowLeft'), this.keys.has('ArrowRight')),
      aimTurn: this.axis(
        this.keys.has('Comma') || this.keys.has('KeyJ') || this.keys.has('BracketLeft'),
        this.keys.has('Period') || this.keys.has('KeyL') || this.keys.has('BracketRight'),
      ),
      loftAdj: this.axis(this.keys.has('KeyK'), this.keys.has('KeyI')),
      chargeHeld: this.keys.has('Enter') || this.keys.has('ShiftRight'),
    };
    return [p1, p2];
  }
}
