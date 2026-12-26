import type { PlayerInput } from '../game/types';

export class InputController {
  private keys = new Set<string>();
  private p1BombQueued = false;
  private p2BombQueued = false;

  // Touch state (drives primary local player)
  private touchDir = { up: false, down: false, left: false, right: false };
  private touchBombQueued = false;

  // Direction press history for snappy last-pressed priority
  private p1HorizLast = 0;
  private p1VertLast = 0;
  private p2HorizLast = 0;
  private p2VertLast = 0;

  private onSoundToggle?: () => void;

  constructor(onSoundToggle?: () => void) {
    this.onSoundToggle = onSoundToggle;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.bindTouchControls();
  }

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingInInput(e.target)) return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (code === 'KeyM' && !e.repeat) {
      this.onSoundToggle?.();
      return;
    }

    const wasDown = this.keys.has(code);
    this.keys.add(code);

    // Track last pressed axis direction for crisp Bomberman turns
    if (code === 'KeyA') this.p1HorizLast = -1;
    if (code === 'KeyD') this.p1HorizLast = 1;
    if (code === 'KeyW') this.p1VertLast = -1;
    if (code === 'KeyS') this.p1VertLast = 1;

    if (code === 'ArrowLeft') this.p2HorizLast = -1;
    if (code === 'ArrowRight') this.p2HorizLast = 1;
    if (code === 'ArrowUp') this.p2VertLast = -1;
    if (code === 'ArrowDown') this.p2VertLast = 1;

    if (!wasDown) {
      if (code === 'Space' || code === 'KeyE' || code === 'KeyF' || code === 'KeyJ') {
        this.p1BombQueued = true;
      }
      if (code === 'Enter' || code === 'ShiftRight' || code === 'Slash' || code === 'Numpad0') {
        this.p2BombQueued = true;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.touchDir = { up: false, down: false, left: false, right: false };
    this.p1BombQueued = false;
    this.p2BombQueued = false;
    this.touchBombQueued = false;
  };

  private bindTouchControls(): void {
    const dpad = document.getElementById('touch-dpad');
    const bombBtn = document.getElementById('touch-bomb');

    if (dpad) {
      dpad.querySelectorAll<HTMLButtonElement>('.dpad-btn').forEach((btn) => {
        const dir = btn.dataset.dir as keyof typeof this.touchDir | undefined;
        if (!dir) return;
        const set = (v: boolean) => {
          this.touchDir[dir] = v;
          btn.classList.toggle('active', v);
        };
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          set(true);
        });
        btn.addEventListener('pointerup', () => set(false));
        btn.addEventListener('pointercancel', () => set(false));
        btn.addEventListener('pointerleave', () => set(false));
      });
    }

    if (bombBtn) {
      bombBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.touchBombQueued = true;
        bombBtn.classList.add('active');
      });
      const release = () => bombBtn.classList.remove('active');
      bombBtn.addEventListener('pointerup', release);
      bombBtn.addEventListener('pointercancel', release);
      bombBtn.addEventListener('pointerleave', release);
    }
  }

  private axis(neg: boolean, pos: boolean, last: number): number {
    if (neg && pos) return last || 0;
    if (neg) return -1;
    if (pos) return 1;
    return 0;
  }

  /** Reads single-player input (both WASD and Arrow Keys + Space/Enter + Touch all work!) */
  consumeSoloInput(): PlayerInput {
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchDir.left;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchDir.right;
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchDir.up;
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchDir.down;

    const dx = this.axis(left, right, this.p1HorizLast || this.p2HorizLast);
    const dy = this.axis(up, down, this.p1VertLast || this.p2VertLast);

    const placeBomb = this.p1BombQueued || this.p2BombQueued || this.touchBombQueued;
    this.p1BombQueued = false;
    this.p2BombQueued = false;
    this.touchBombQueued = false;

    return { dx, dy, placeBomb };
  }

  /** Reads Local 2-Player inputs: P1 = WASD + Space/E, P2 = Arrows + Enter/RightShift */
  consumeLocalPair(): [PlayerInput, PlayerInput] {
    const p1: PlayerInput = {
      dx: this.axis(this.keys.has('KeyA'), this.keys.has('KeyD'), this.p1HorizLast),
      dy: this.axis(this.keys.has('KeyW'), this.keys.has('KeyS'), this.p1VertLast),
      placeBomb: this.p1BombQueued,
    };
    const p2: PlayerInput = {
      dx: this.axis(this.keys.has('ArrowLeft'), this.keys.has('ArrowRight'), this.p2HorizLast),
      dy: this.axis(this.keys.has('ArrowUp'), this.keys.has('ArrowDown'), this.p2VertLast),
      placeBomb: this.p2BombQueued,
    };
    this.p1BombQueued = false;
    this.p2BombQueued = false;
    return [p1, p2];
  }
}
