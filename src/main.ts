import './style.css';
import { SoundEngine } from './audio/sound';
import { BotController } from './game/ai';
import { FIXED_DT } from './game/constants';
import {
  applySnapshot,
  createMatchState,
  encodeSnapshot,
  movePlayerWithAssist,
  stepGame,
} from './game/engine';
import type {
  AiDifficulty,
  ArenaPreset,
  GameEvent,
  GameMode,
  GameState,
  MatchConfig,
  PlayerInput,
} from './game/types';
import {
  generateRoomCode,
  P2PRoomClient,
  sanitizeRoomCode,
} from './net/multiplayer';
import type { NetPacket, NetRole } from './net/protocol';
import { WebGLRenderer } from './render/webglRenderer';
import { HudController } from './ui/hud';
import { LobbyUI } from './ui/lobby';
import { InputController } from './ui/input';

const IDLE_INPUT: PlayerInput = { dx: 0, dy: 0, placeBomb: false };

class BlastGridApp {
  private renderer: WebGLRenderer;
  private sound = new SoundEngine();
  private hud = new HudController();
  private input: InputController;
  private lobby: LobbyUI;

  private botP1 = new BotController();
  private botP2 = new BotController();

  private mode: GameMode = 'demo';
  private state: GameState;
  private net: P2PRoomClient | null = null;
  private netRole: NetRole = 'host';
  private remoteName = 'FRIEND';

  // Online sync buffers
  private guestLatestInput: PlayerInput = { dx: 0, dy: 0, placeBomb: false };
  private guestQueuedBomb = false;
  private guestLastInputSeq = 0;
  private localInputSeq = 0;
  private snapshotTickCounter = 0;
  private guestSendAccum = 0;
  private pendingHostEvents: GameEvent[] = [];

  // Rematch coordination
  private localWantRematch = false;
  private remoteWantRematch = false;
  private gameOverShown = false;

  // Fixed-timestep loop state
  private lastFrameTs = performance.now();
  private accumulator = 0;

  private soundBtn = document.getElementById('btn-sound') as HTMLButtonElement;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new WebGLRenderer(canvas);

    this.input = new InputController(() => this.toggleSound());

    this.lobby = new LobbyUI({
      onCreateOnline: (name) => this.createOnlineRoom(name),
      onJoinOnline: (code, name) => this.joinOnlineRoom(code, name),
      onStartOffline: (mode, arena, wins, aiDiff, name) =>
        this.startOfflineMatch(mode, arena, wins, aiDiff, name),
      onLobbyConfigChange: (arena, wins) => this.broadcastLobbyConfig(arena, wins),
      onStartOnlineMatch: () => this.hostStartOnlineMatch(),
      onLeaveLobby: () => this.exitToMenu(),
      onRematch: () => this.requestRematch(),
      onBackToMenu: () => this.exitToMenu(),
    });

    this.state = this.createDemoState();
    this.bindGlobalUi();
    this.updateSoundButton();

    // Auto-join if user opened an invite link (`/?room=XXXXXX` or `/room/XXXXXX`)
    const initialRoom = this.extractRoomFromUrl();
    if (initialRoom) {
      this.joinOnlineRoom(initialRoom, this.lobby.getPlayerName());
    } else {
      this.lobby.showScreen('menu');
      this.hud.setVisible(false, 'demo');
    }

    requestAnimationFrame((ts) => this.loop(ts));
  }

  private bindGlobalUi(): void {
    const unlockAudio = () => this.sound.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    window.addEventListener('resize', () => this.renderer.resize());

    this.soundBtn.addEventListener('click', () => this.toggleSound());
    document.getElementById('btn-menu-exit')!.addEventListener('click', () => {
      this.exitToMenu();
    });
  }

  private toggleSound(): void {
    this.sound.unlock();
    this.sound.toggleMute();
    this.updateSoundButton();
  }

  private updateSoundButton(): void {
    this.soundBtn.innerHTML = this.sound.isMuted()
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
  }

  private extractRoomFromUrl(): string | null {
    const params = new URLSearchParams(window.location.search);
    const qRoom = params.get('room');
    if (qRoom) {
      const cleaned = sanitizeRoomCode(qRoom);
      if (cleaned.length >= 3) return cleaned;
    }
    const match = window.location.pathname.match(/\/room\/([A-Za-z0-9]+)/i);
    if (match?.[1]) {
      return sanitizeRoomCode(match[1]);
    }
    return null;
  }

  private setUrlRoom(code: string | null): void {
    try {
      const url = new URL(window.location.href);
      url.pathname = '/';
      if (code) {
        url.searchParams.set('room', code);
      } else {
        url.searchParams.delete('room');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors in sandboxed contexts
    }
  }

  private buildShareUrl(code: string): string {
    const url = new URL(window.location.href);
    url.pathname = '/';
    url.search = '';
    url.searchParams.set('room', code);
    return url.toString();
  }

  private createDemoState(): GameState {
    const st = createMatchState(
      {
        arena: 'classic',
        winsToTake: 99,
        aiDifficulty: 'sharp',
        p1Name: 'DEMO 1',
        p2Name: 'DEMO 2',
      },
      Date.now(),
    );
    st.phase = 'playing';
    st.phaseTimer = 0;
    this.botP1.reset();
    this.botP2.reset();
    return st;
  }

  private exitToMenu(): void {
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }
    this.setUrlRoom(null);
    this.mode = 'demo';
    this.gameOverShown = false;
    this.localWantRematch = false;
    this.remoteWantRematch = false;
    this.renderer.clearEffects();
    this.state = this.createDemoState();
    this.hud.setVisible(false, 'demo');
    this.lobby.showScreen('menu');
  }

  // ==================== OFFLINE MODES (BOT / LOCAL 2P) ====================
  private startOfflineMatch(
    mode: 'bot' | 'local',
    arena: ArenaPreset,
    winsToTake: number,
    aiDifficulty: AiDifficulty,
    playerName: string,
  ): void {
    this.sound.unlock();
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }
    this.mode = mode;
    this.gameOverShown = false;
    this.botP1.reset();
    this.botP2.reset();
    this.renderer.clearEffects();

    const config: MatchConfig = {
      arena,
      winsToTake,
      aiDifficulty,
      p1Name: mode === 'local' ? 'PLAYER 1' : playerName,
      p2Name: mode === 'local' ? 'PLAYER 2' : `BOT (${aiDifficulty.toUpperCase()})`,
    };

    this.state = createMatchState(config, Date.now());
    this.lobby.showScreen('none');
    this.hud.setVisible(true, mode);
    this.hud.update(this.state);
  }

  // ==================== ONLINE P2P LINK MULTIPLAYER ====================
  private createOnlineRoom(playerName: string): void {
    this.sound.unlock();
    const code = generateRoomCode();
    this.connectRoom(code, 'host', playerName);
  }

  private joinOnlineRoom(rawCode: string, playerName: string): void {
    this.sound.unlock();
    const code = sanitizeRoomCode(rawCode);
    if (!code) return;
    this.connectRoom(code, 'guest', playerName);
  }

  private connectRoom(code: string, role: NetRole, playerName: string): void {
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }

    this.netRole = role;
    this.remoteName = role === 'host' ? 'FRIEND' : 'HOST';
    this.setUrlRoom(code);

    const shareUrl = this.buildShareUrl(code);
    this.lobby.configureLobby(role, code, shareUrl, playerName);
    this.hud.setVisible(false, 'online');
    this.hud.setPing(null);

    this.net = new P2PRoomClient(code, role, playerName, {
      onStatus: (status, connected) => {
        this.lobby.updateLobbyConnection(status, connected, this.netRole, this.remoteName);
      },
      onPeerConnected: () => {
        if (this.netRole === 'host') {
          const { arena, winsToTake } = this.lobby.getLobbySettings();
          this.broadcastLobbyConfig(arena, winsToTake);
        }
      },
      onPeerDisconnected: () => {
        this.hud.setPing(null);
        if (this.mode === 'online' && !this.gameOverShown) {
          this.hud.showCallout('FRIEND LEFT', 'WAITING TO RECONNECT...', 'danger', 3200);
        }
      },
      onPingUpdate: (rtt) => {
        this.hud.setPing(rtt);
      },
      onPacket: (pkt) => this.handleNetPacket(pkt),
    });

    this.net.connect();
  }

  private broadcastLobbyConfig(arena: ArenaPreset, winsToTake: number): void {
    if (!this.net || this.netRole !== 'host') return;
    this.net.send({
      type: 'lobby_config',
      arena,
      winsToTake,
      hostName: this.lobby.getPlayerName(),
    });
  }

  private hostStartOnlineMatch(): void {
    if (!this.net || !this.net.isConnected() || this.netRole !== 'host') return;
    this.sound.unlock();
    const { arena, winsToTake } = this.lobby.getLobbySettings();
    const seed = Math.floor(Math.random() * 0x7fffffff);
    const config: MatchConfig = {
      arena,
      winsToTake,
      aiDifficulty: 'sharp',
      p1Name: this.lobby.getPlayerName(),
      p2Name: this.remoteName || 'FRIEND',
    };

    this.mode = 'online';
    this.gameOverShown = false;
    this.localWantRematch = false;
    this.remoteWantRematch = false;
    this.guestLatestInput = { ...IDLE_INPUT };
    this.guestQueuedBomb = false;
    this.guestLastInputSeq = 0;
    this.pendingHostEvents = [];
    this.renderer.clearEffects();

    this.state = createMatchState(config, seed);
    const initialSnap = encodeSnapshot(this.state);

    this.net.send({
      type: 'start_match',
      config,
      seed,
      snapshot: initialSnap,
    });

    this.lobby.showScreen('none');
    this.hud.setVisible(true, 'online');
    this.hud.update(this.state);
  }

  private handleNetPacket(packet: NetPacket): void {
    switch (packet.type) {
      case 'hello': {
        this.remoteName = packet.name || (this.netRole === 'host' ? 'FRIEND' : 'HOST');
        this.lobby.updateLobbyConnection(
          'Connected via WebRTC P2P',
          true,
          this.netRole,
          this.remoteName,
        );
        if (this.netRole === 'host') {
          const { arena, winsToTake } = this.lobby.getLobbySettings();
          this.broadcastLobbyConfig(arena, winsToTake);
        }
        break;
      }

      case 'lobby_config': {
        if (this.netRole === 'guest') {
          this.remoteName = packet.hostName || 'HOST';
          this.lobby.syncLobbySettings(packet.arena, packet.winsToTake);
          this.lobby.updateLobbyConnection(
            'Connected via WebRTC P2P',
            true,
            'guest',
            this.remoteName,
          );
        }
        break;
      }

      case 'start_match': {
        this.mode = 'online';
        this.gameOverShown = false;
        this.localWantRematch = false;
        this.remoteWantRematch = false;
        this.renderer.clearEffects();

        this.state = createMatchState(packet.config, packet.seed);
        applySnapshot(this.state, packet.snapshot);

        this.lobby.showScreen('none');
        this.hud.setVisible(true, 'online');
        this.hud.update(this.state);
        break;
      }

      case 'input': {
        if (this.netRole === 'host' && packet.seq >= this.guestLastInputSeq) {
          this.guestLastInputSeq = packet.seq;
          this.guestLatestInput = {
            dx: packet.input.dx,
            dy: packet.input.dy,
            placeBomb: false,
          };
          if (packet.input.placeBomb) {
            this.guestQueuedBomb = true;
          }
        }
        break;
      }

      case 'snapshot': {
        if (this.netRole === 'guest' && this.mode === 'online') {
          applySnapshot(this.state, packet.snapshot, 1);
          if (packet.events && packet.events.length > 0) {
            this.renderer.handleEvents(packet.events);
            this.sound.handleEvents(packet.events);
            this.hud.handleEvents(this.state, packet.events);
          }
          this.hud.update(this.state);
          if (this.state.phase === 'match_over' && !this.gameOverShown) {
            this.gameOverShown = true;
            this.lobby.showGameOver(this.state, true);
          }
        }
        break;
      }

      case 'rematch_vote': {
        this.remoteWantRematch = packet.want;
        if (this.netRole === 'host') {
          if (this.localWantRematch && this.remoteWantRematch) {
            this.hostStartOnlineMatch();
          } else if (this.remoteWantRematch) {
            this.lobby.setRematchStatus(`${this.remoteName} wants a rematch! Click to start.`, false);
          }
        } else if (this.remoteWantRematch && !this.localWantRematch) {
          this.lobby.setRematchStatus(`${this.remoteName} is ready for a rematch!`, false);
        }
        break;
      }

      default:
        break;
    }
  }

  private requestRematch(): void {
    this.sound.unlock();
    if (this.mode !== 'online') {
      this.startOfflineMatch(
        this.mode === 'local' ? 'local' : 'bot',
        this.state.config.arena,
        this.state.config.winsToTake,
        this.state.config.aiDifficulty,
        this.lobby.getPlayerName(),
      );
      return;
    }

    if (!this.net || !this.net.isConnected()) {
      this.lobby.setRematchStatus('Friend disconnected — cannot start rematch.', true);
      return;
    }

    this.localWantRematch = true;
    this.net.send({ type: 'rematch_vote', want: true });

    if (this.netRole === 'host' && this.remoteWantRematch) {
      this.hostStartOnlineMatch();
    } else {
      this.lobby.setRematchStatus('Rematch requested — waiting for friend...', true);
    }
  }

  // ==================== FIXED-TIMESTEP GAME LOOP ====================
  private stepSimulation(dt: number): void {
    if (this.mode === 'demo') {
      const i0 = this.botP1.computeInput(this.state, 0, 'sharp', dt);
      const i1 = this.botP2.computeInput(this.state, 1, 'sharp', dt);
      const ev = stepGame(this.state, [i0, i1], dt);
      this.renderer.handleEvents(ev);
      if (this.state.phase === 'match_over') {
        this.state = this.createDemoState();
      }
      return;
    }

    if (this.mode === 'bot' || this.mode === 'local') {
      let inputs: [PlayerInput, PlayerInput];
      if (this.mode === 'local') {
        inputs = this.input.consumeLocalPair();
      } else {
        const p1In = this.input.consumeSoloInput();
        const p2In = this.botP2.computeInput(this.state, 1, this.state.config.aiDifficulty, dt);
        inputs = [p1In, p2In];
      }

      const ev = stepGame(this.state, inputs, dt);
      this.renderer.handleEvents(ev);
      this.sound.handleEvents(ev);
      this.hud.handleEvents(this.state, ev);
      this.hud.update(this.state);

      if (this.state.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showGameOver(this.state, false);
      }
      return;
    }

    // === ONLINE 1v1 MODE ===
    if (this.netRole === 'host') {
      const p1In = this.input.consumeSoloInput();
      const p2In: PlayerInput = {
        dx: this.guestLatestInput.dx,
        dy: this.guestLatestInput.dy,
        placeBomb: this.guestQueuedBomb,
      };
      this.guestQueuedBomb = false;

      const ev = stepGame(this.state, [p1In, p2In], dt);
      if (ev.length > 0) {
        this.renderer.handleEvents(ev);
        this.sound.handleEvents(ev);
        this.hud.handleEvents(this.state, ev);
        this.pendingHostEvents.push(...ev);
      }
      this.hud.update(this.state);

      if (this.state.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showGameOver(this.state, true);
      }

      // Broadcast authoritative snapshots at 30 Hz (or immediately whenever events fire!)
      this.snapshotTickCounter++;
      if (this.net?.isConnected() && (this.snapshotTickCounter >= 2 || this.pendingHostEvents.length > 0)) {
        this.snapshotTickCounter = 0;
        const eventsToSend = this.pendingHostEvents.length > 0 ? this.pendingHostEvents : undefined;
        this.pendingHostEvents = [];
        this.net.send({
          type: 'snapshot',
          snapshot: encodeSnapshot(this.state, this.guestLastInputSeq),
          events: eventsToSend,
        });
      }
    } else {
      // Guest: read local P2 input, send promptly to Host, and run smooth local movement prediction!
      const localIn = this.input.consumeSoloInput();
      this.guestSendAccum += dt;

      const shouldSend =
        localIn.placeBomb ||
        localIn.dx !== this.guestLatestInput.dx ||
        localIn.dy !== this.guestLatestInput.dy ||
        this.guestSendAccum >= 1 / 30;

      if (shouldSend && this.net?.isConnected()) {
        this.guestSendAccum = 0;
        this.localInputSeq++;
        this.guestLatestInput = { dx: localIn.dx, dy: localIn.dy, placeBomb: false };
        this.net.send({
          type: 'input',
          input: localIn,
          seq: this.localInputSeq,
        });
      }

      // Predict P2's own movement locally for instant 0ms responsiveness
      if (this.state.phase === 'playing') {
        const scratchEvents: GameEvent[] = [];
        movePlayerWithAssist(this.state, this.state.players[1], localIn, dt, scratchEvents);
        // Smoothly extrapolate P1 & ticking blasts/bombs between snapshots
        this.state.time += dt;
        for (const bomb of this.state.bombs) {
          bomb.fuse = Math.max(0.02, bomb.fuse - dt);
        }
        for (const blast of this.state.blasts) {
          blast.timer = Math.max(0.01, blast.timer - dt);
        }
      } else {
        this.state.time += dt;
      }
    }
  }

  private loop(ts: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (ts - this.lastFrameTs) / 1000));
    this.lastFrameTs = ts;
    this.accumulator += rawDt;

    while (this.accumulator >= FIXED_DT) {
      this.stepSimulation(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }

    this.renderer.render(this.state, rawDt, this.mode !== 'demo');
    requestAnimationFrame((nextTs) => this.loop(nextTs));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    new BlastGridApp();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    document.body.innerHTML = `<div style="padding:40px;color:#f8fafc;font-family:sans-serif;text-align:center"><h2>BlastGrid failed to start</h2><p style="color:#94a3b8;margin-top:10px">${msg}</p></div>`;
  }
});
