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
  parseInviteInput,
} from './net/multiplayer';
import type { GameId, NetPacket, NetRole } from './net/protocol';
import { WebGLRenderer } from './render/webglRenderer';
import { ShipBotController } from './ships/ai';
import { SHIP_FIXED_DT } from './ships/constants';
import {
  applyShipSnapshot,
  createShipMatchState,
  encodeShipSnapshot,
  stepShipGame,
  stepShipMotion,
} from './ships/engine';
import { ShipsHudController } from './ships/hud';
import { ShipInputController } from './ships/input';
import { ShipsRenderer3D } from './ships/renderer3d';
import { ShipSoundEngine } from './ships/sound';
import type {
  SeaMapPreset,
  ShipEvent,
  ShipGameState,
  ShipInput,
  ShipMatchConfig,
} from './ships/types';
import { HudController } from './ui/hud';
import { InputController } from './ui/input';
import { LobbyUI } from './ui/lobby';

const IDLE_BOMB_INPUT: PlayerInput = { dx: 0, dy: 0, placeBomb: false };
const IDLE_SHIP_INPUT: ShipInput = {
  throttle: 0,
  steer: 0,
  aimTurn: 0,
  loftAdj: 0,
  chargeHeld: false,
};

class ArcadeHubApp {
  // === BlastGrid (2D WebGL2 Bomberman) ===
  private bombCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private bombRenderer: WebGLRenderer;
  private bombSound = new SoundEngine();
  private bombHud = new HudController();
  private bombInput: InputController;
  private botP1 = new BotController();
  private botP2 = new BotController();
  private bombState: GameState;

  // === Broadside Arc (3D Three.js Naval Cannon Duel) ===
  private shipsCanvas = document.getElementById('ships-canvas') as HTMLCanvasElement;
  private shipsRenderer: ShipsRenderer3D | null = null;
  private shipsSound = new ShipSoundEngine();
  private shipsHud = new ShipsHudController();
  private shipsInput = new ShipInputController();
  private shipBotP1 = new ShipBotController();
  private shipBotP2 = new ShipBotController();
  private shipState: ShipGameState;

  // === Shared Hub & P2P State ===
  private activeGame: GameId = 'blastgrid';
  private mode: GameMode = 'demo';
  private lobby: LobbyUI;

  private net: P2PRoomClient | null = null;
  private netRole: NetRole = 'host';
  private remoteName = 'FRIEND';

  // BlastGrid online sync buffers
  private guestBombInput: PlayerInput = { ...IDLE_BOMB_INPUT };
  private guestQueuedBomb = false;
  private pendingBombEvents: GameEvent[] = [];

  // Broadside Arc online sync buffers
  private guestShipInput: ShipInput = { ...IDLE_SHIP_INPUT };
  private pendingShipEvents: ShipEvent[] = [];

  // Shared online sequencing
  private guestLastInputSeq = 0;
  private localInputSeq = 0;
  private snapshotTickCounter = 0;
  private guestSendAccum = 0;

  // Rematch coordination
  private localWantRematch = false;
  private remoteWantRematch = false;
  private gameOverShown = false;

  // Fixed-timestep loop
  private lastFrameTs = performance.now();
  private accumulator = 0;

  private soundBtn = document.getElementById('btn-sound') as HTMLButtonElement;

  constructor() {
    this.bombRenderer = new WebGLRenderer(this.bombCanvas);
    this.bombInput = new InputController(() => this.toggleSound());

    this.lobby = new LobbyUI({
      onSelectGame: (game) => this.switchMenuGame(game),
      onCreateOnline: (game, name) => this.createOnlineRoom(game, name),
      onJoinOnline: (raw, name) => this.joinOnlineRoom(raw, name),
      onStartOffline: (game, mode, mapOrArena, wins, aiDiff, name) =>
        this.startOfflineMatch(game, mode, mapOrArena, wins, aiDiff, name),
      onLobbyConfigChange: (game, mapOrArena, wins) =>
        this.broadcastLobbyConfig(game, mapOrArena, wins),
      onStartOnlineMatch: () => this.hostStartOnlineMatch(),
      onLeaveLobby: () => this.exitToMenu(),
      onRematch: () => this.requestRematch(),
      onBackToMenu: () => this.exitToMenu(),
    });

    this.bombState = this.createBombDemoState();
    this.shipState = this.createShipDemoState();

    this.bindGlobalUi();
    this.updateSoundButton();

    // Auto-join if user opened an invite link (`/?room=XXXX` or `/?game=ships&room=XXXX`)
    const initial = this.extractInitialUrl();
    if (initial.room) {
      this.setActiveGame(initial.game);
      this.connectRoom(initial.game, initial.room, 'guest', this.lobby.getPlayerName());
    } else {
      this.setActiveGame(initial.game);
      this.lobby.showScreen('menu');
      this.hideAllHuds();
    }

    requestAnimationFrame((ts) => this.loop(ts));
  }

  private ensureShipsRenderer(): ShipsRenderer3D {
    if (!this.shipsRenderer) {
      this.shipsRenderer = new ShipsRenderer3D(this.shipsCanvas);
    }
    return this.shipsRenderer;
  }

  private setActiveGame(game: GameId): void {
    this.activeGame = game;
    this.lobby.setSelectedGame(game);

    const isShips = game === 'ships';
    this.bombCanvas.classList.toggle('hidden', isShips);
    this.shipsCanvas.classList.toggle('hidden', !isShips);

    if (isShips) {
      this.ensureShipsRenderer().resize();
    } else {
      this.bombRenderer.resize();
    }
  }

  private switchMenuGame(game: GameId): void {
    this.setActiveGame(game);
    this.mode = 'demo';
    if (game === 'ships') {
      this.shipState = this.createShipDemoState();
      this.shipsRenderer?.clearEffects();
    } else {
      this.bombState = this.createBombDemoState();
      this.bombRenderer.clearEffects();
    }
  }

  private hideAllHuds(): void {
    this.bombHud.setVisible(false, 'demo');
    this.shipsHud.setVisible(false, 'demo');
  }

  private bindGlobalUi(): void {
    const unlockAudio = () => {
      this.bombSound.unlock();
      this.shipsSound.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    window.addEventListener('resize', () => {
      this.bombRenderer.resize();
      this.shipsRenderer?.resize();
    });

    this.soundBtn.addEventListener('click', () => this.toggleSound());
    document.getElementById('btn-menu-exit')!.addEventListener('click', () => {
      this.exitToMenu();
    });
  }

  private toggleSound(): void {
    this.bombSound.unlock();
    this.shipsSound.unlock();
    const muted = this.bombSound.toggleMute();
    this.shipsSound.setMuted(muted);
    this.updateSoundButton();
  }

  private updateSoundButton(): void {
    this.soundBtn.innerHTML = this.bombSound.isMuted()
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
  }

  private extractInitialUrl(): { game: GameId; room: string | null } {
    const params = new URLSearchParams(window.location.search);
    const gParam = params.get('game');
    const game: GameId = gParam === 'ships' ? 'ships' : 'blastgrid';

    const qRoom = params.get('room');
    if (qRoom) {
      const parsed = parseInviteInput(qRoom, game);
      if (parsed.code.length >= 3) return { game, room: parsed.code };
    }
    const match = window.location.pathname.match(/\/room\/([A-Za-z0-9]+)/i);
    if (match?.[1]) {
      return { game, room: match[1].toUpperCase() };
    }
    return { game, room: null };
  }

  private setUrlRoom(game: GameId, code: string | null): void {
    try {
      const url = new URL(window.location.href);
      url.pathname = '/';
      if (code) {
        if (game === 'ships') url.searchParams.set('game', 'ships');
        else url.searchParams.delete('game');
        url.searchParams.set('room', code);
      } else {
        url.searchParams.delete('room');
        if (game === 'ships') url.searchParams.set('game', 'ships');
        else url.searchParams.delete('game');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors
    }
  }

  private buildShareUrl(game: GameId, code: string): string {
    const url = new URL(window.location.href);
    url.pathname = '/';
    url.search = '';
    if (game === 'ships') url.searchParams.set('game', 'ships');
    url.searchParams.set('room', code);
    return url.toString();
  }

  private createBombDemoState(): GameState {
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

  private createShipDemoState(): ShipGameState {
    const st = createShipMatchState(
      {
        map: 'cove',
        winsToTake: 99,
        aiDifficulty: 'sharp',
        p1Name: 'AZURE',
        p2Name: 'CRIMSON',
      },
      Date.now(),
    );
    st.phase = 'playing';
    st.phaseTimer = 0;
    this.shipBotP1.reset();
    this.shipBotP2.reset();
    return st;
  }

  private exitToMenu(): void {
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }
    this.setUrlRoom(this.activeGame, null);
    this.mode = 'demo';
    this.gameOverShown = false;
    this.localWantRematch = false;
    this.remoteWantRematch = false;

    this.bombRenderer.clearEffects();
    this.shipsRenderer?.clearEffects();
    this.bombState = this.createBombDemoState();
    this.shipState = this.createShipDemoState();

    this.hideAllHuds();
    this.lobby.showScreen('menu');
  }

  // ==================== OFFLINE MODES (BOT / LOCAL 2P) ====================
  private startOfflineMatch(
    game: GameId,
    mode: 'bot' | 'local',
    mapOrArena: string,
    winsToTake: number,
    aiDifficulty: AiDifficulty,
    playerName: string,
  ): void {
    this.bombSound.unlock();
    this.shipsSound.unlock();
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }

    this.setActiveGame(game);
    this.mode = mode;
    this.gameOverShown = false;
    this.hideAllHuds();
    this.lobby.showScreen('none');

    if (game === 'blastgrid') {
      this.botP1.reset();
      this.botP2.reset();
      this.bombRenderer.clearEffects();
      const config: MatchConfig = {
        arena: (mapOrArena as ArenaPreset) || 'classic',
        winsToTake,
        aiDifficulty,
        p1Name: mode === 'local' ? 'PLAYER 1' : playerName,
        p2Name: mode === 'local' ? 'PLAYER 2' : `BOT (${aiDifficulty.toUpperCase()})`,
      };
      this.bombState = createMatchState(config, Date.now());
      this.bombHud.setVisible(true, mode);
      this.bombHud.update(this.bombState);
    } else {
      this.shipBotP1.reset();
      this.shipBotP2.reset();
      this.ensureShipsRenderer().clearEffects();
      const config: ShipMatchConfig = {
        map: (mapOrArena as SeaMapPreset) || 'cove',
        winsToTake,
        aiDifficulty,
        p1Name: mode === 'local' ? 'CAPTAIN 1' : playerName,
        p2Name: mode === 'local' ? 'CAPTAIN 2' : `AI (${aiDifficulty.toUpperCase()})`,
      };
      this.shipState = createShipMatchState(config, Date.now());
      this.shipsHud.setVisible(true, mode);
      this.shipsHud.update(this.shipState, mode === 'local' ? 'both' : 0);
    }
  }

  // ==================== SHARED ONLINE P2P LINK MULTIPLAYER ====================
  private createOnlineRoom(game: GameId, playerName: string): void {
    this.bombSound.unlock();
    this.shipsSound.unlock();
    const code = generateRoomCode();
    this.connectRoom(game, code, 'host', playerName);
  }

  private joinOnlineRoom(rawCodeOrUrl: string, playerName: string): void {
    this.bombSound.unlock();
    this.shipsSound.unlock();
    const parsed = parseInviteInput(rawCodeOrUrl, this.activeGame);
    if (!parsed.code) return;
    this.connectRoom(parsed.game, parsed.code, 'guest', playerName);
  }

  private connectRoom(game: GameId, code: string, role: NetRole, playerName: string): void {
    if (this.net) {
      this.net.destroy();
      this.net = null;
    }

    this.setActiveGame(game);
    this.netRole = role;
    this.remoteName = role === 'host' ? 'FRIEND' : 'HOST';
    this.setUrlRoom(game, code);

    const shareUrl = this.buildShareUrl(game, code);
    this.lobby.configureLobby(game, role, code, shareUrl, playerName);
    this.hideAllHuds();
    this.bombHud.setPing(null);
    this.shipsHud.setPing(null);

    this.net = new P2PRoomClient(
      code,
      role,
      playerName,
      {
        onStatus: (status, connected) => {
          this.lobby.updateLobbyConnection(status, connected, this.netRole, this.remoteName);
        },
        onPeerConnected: () => {
          if (this.netRole === 'host') {
            const { mapOrArena, winsToTake } = this.lobby.getLobbySettings();
            this.broadcastLobbyConfig(this.activeGame, mapOrArena, winsToTake);
          }
        },
        onPeerDisconnected: () => {
          this.bombHud.setPing(null);
          this.shipsHud.setPing(null);
          if (this.mode === 'online' && !this.gameOverShown) {
            if (this.activeGame === 'ships') {
              this.shipsHud.showCallout('FRIEND LEFT', 'WAITING TO RECONNECT...', 'danger', 3200);
            } else {
              this.bombHud.showCallout('FRIEND LEFT', 'WAITING TO RECONNECT...', 'danger', 3200);
            }
          }
        },
        onPingUpdate: (rtt) => {
          this.bombHud.setPing(rtt);
          this.shipsHud.setPing(rtt);
        },
        onPacket: (pkt) => this.handleNetPacket(pkt),
      },
      game,
    );

    this.net.connect();
  }

  private broadcastLobbyConfig(game: GameId, mapOrArena: string, winsToTake: number): void {
    if (!this.net || this.netRole !== 'host') return;
    if (game === 'ships') {
      this.net.send({
        type: 'ship_lobby_config',
        map: (mapOrArena as SeaMapPreset) || 'cove',
        winsToTake,
        hostName: this.lobby.getPlayerName(),
      });
    } else {
      this.net.send({
        type: 'lobby_config',
        arena: (mapOrArena as ArenaPreset) || 'classic',
        winsToTake,
        hostName: this.lobby.getPlayerName(),
      });
    }
  }

  private hostStartOnlineMatch(): void {
    if (!this.net || !this.net.isConnected() || this.netRole !== 'host') return;
    this.bombSound.unlock();
    this.shipsSound.unlock();

    const { mapOrArena, winsToTake } = this.lobby.getLobbySettings();
    const seed = Math.floor(Math.random() * 0x7fffffff);

    this.mode = 'online';
    this.gameOverShown = false;
    this.localWantRematch = false;
    this.remoteWantRematch = false;
    this.guestLastInputSeq = 0;
    this.hideAllHuds();
    this.lobby.showScreen('none');

    if (this.activeGame === 'blastgrid') {
      const config: MatchConfig = {
        arena: (mapOrArena as ArenaPreset) || 'classic',
        winsToTake,
        aiDifficulty: 'sharp',
        p1Name: this.lobby.getPlayerName(),
        p2Name: this.remoteName || 'FRIEND',
      };
      this.guestBombInput = { ...IDLE_BOMB_INPUT };
      this.guestQueuedBomb = false;
      this.pendingBombEvents = [];
      this.bombRenderer.clearEffects();

      this.bombState = createMatchState(config, seed);
      this.net.send({
        type: 'start_match',
        config,
        seed,
        snapshot: encodeSnapshot(this.bombState),
      });

      this.bombHud.setVisible(true, 'online');
      this.bombHud.update(this.bombState);
    } else {
      const config: ShipMatchConfig = {
        map: (mapOrArena as SeaMapPreset) || 'cove',
        winsToTake,
        aiDifficulty: 'sharp',
        p1Name: this.lobby.getPlayerName(),
        p2Name: this.remoteName || 'FRIEND',
      };
      this.guestShipInput = { ...IDLE_SHIP_INPUT };
      this.pendingShipEvents = [];
      this.ensureShipsRenderer().clearEffects();

      this.shipState = createShipMatchState(config, seed);
      this.net.send({
        type: 'ship_start_match',
        config,
        seed,
        snapshot: encodeShipSnapshot(this.shipState),
      });

      this.shipsHud.setVisible(true, 'online');
      this.shipsHud.update(this.shipState, 0);
    }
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
          const { mapOrArena, winsToTake } = this.lobby.getLobbySettings();
          this.broadcastLobbyConfig(this.activeGame, mapOrArena, winsToTake);
        }
        break;
      }

      case 'lobby_config': {
        if (this.netRole === 'guest') {
          this.remoteName = packet.hostName || 'HOST';
          this.lobby.syncLobbySettings(packet.arena, packet.winsToTake);
          this.lobby.updateLobbyConnection('Connected via WebRTC P2P', true, 'guest', this.remoteName);
        }
        break;
      }

      case 'ship_lobby_config': {
        if (this.netRole === 'guest') {
          this.remoteName = packet.hostName || 'HOST';
          this.lobby.syncLobbySettings(packet.map, packet.winsToTake);
          this.lobby.updateLobbyConnection('Connected via WebRTC P2P', true, 'guest', this.remoteName);
        }
        break;
      }

      case 'start_match': {
        this.setActiveGame('blastgrid');
        this.mode = 'online';
        this.gameOverShown = false;
        this.localWantRematch = false;
        this.remoteWantRematch = false;
        this.bombRenderer.clearEffects();

        this.bombState = createMatchState(packet.config, packet.seed);
        applySnapshot(this.bombState, packet.snapshot);

        this.hideAllHuds();
        this.lobby.showScreen('none');
        this.bombHud.setVisible(true, 'online');
        this.bombHud.update(this.bombState);
        break;
      }

      case 'ship_start_match': {
        this.setActiveGame('ships');
        this.mode = 'online';
        this.gameOverShown = false;
        this.localWantRematch = false;
        this.remoteWantRematch = false;
        this.ensureShipsRenderer().clearEffects();

        this.shipState = createShipMatchState(packet.config, packet.seed);
        applyShipSnapshot(this.shipState, packet.snapshot);

        this.hideAllHuds();
        this.lobby.showScreen('none');
        this.shipsHud.setVisible(true, 'online');
        this.shipsHud.update(this.shipState, 1);
        break;
      }

      case 'input': {
        if (this.netRole === 'host' && packet.seq >= this.guestLastInputSeq) {
          this.guestLastInputSeq = packet.seq;
          this.guestBombInput = { dx: packet.input.dx, dy: packet.input.dy, placeBomb: false };
          if (packet.input.placeBomb) this.guestQueuedBomb = true;
        }
        break;
      }

      case 'ship_input': {
        if (this.netRole === 'host' && packet.seq >= this.guestLastInputSeq) {
          this.guestLastInputSeq = packet.seq;
          this.guestShipInput = { ...packet.input };
        }
        break;
      }

      case 'snapshot': {
        if (this.netRole === 'guest' && this.mode === 'online' && this.activeGame === 'blastgrid') {
          applySnapshot(this.bombState, packet.snapshot, 1);
          if (packet.events && packet.events.length > 0) {
            this.bombRenderer.handleEvents(packet.events);
            this.bombSound.handleEvents(packet.events);
            this.bombHud.handleEvents(this.bombState, packet.events);
          }
          this.bombHud.update(this.bombState);
          if (this.bombState.phase === 'match_over' && !this.gameOverShown) {
            this.gameOverShown = true;
            this.lobby.showGameOver(this.bombState, true);
          }
        }
        break;
      }

      case 'ship_snapshot': {
        if (this.netRole === 'guest' && this.mode === 'online' && this.activeGame === 'ships') {
          applyShipSnapshot(this.shipState, packet.snapshot, 1);
          if (packet.events && packet.events.length > 0) {
            this.shipsRenderer?.handleEvents(packet.events);
            this.shipsSound.handleEvents(packet.events);
            this.shipsHud.handleEvents(this.shipState, packet.events);
          }
          this.shipsHud.update(this.shipState, 1);
          if (this.shipState.phase === 'match_over' && !this.gameOverShown) {
            this.gameOverShown = true;
            this.lobby.showShipGameOver(this.shipState, true);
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
            this.lobby.setRematchStatus(
              `${this.remoteName} wants a rematch! Click to start.`,
              false,
            );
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
    this.bombSound.unlock();
    this.shipsSound.unlock();

    if (this.mode !== 'online') {
      if (this.activeGame === 'blastgrid') {
        this.startOfflineMatch(
          'blastgrid',
          this.mode === 'local' ? 'local' : 'bot',
          this.bombState.config.arena,
          this.bombState.config.winsToTake,
          this.bombState.config.aiDifficulty,
          this.lobby.getPlayerName(),
        );
      } else {
        this.startOfflineMatch(
          'ships',
          this.mode === 'local' ? 'local' : 'bot',
          this.shipState.config.map,
          this.shipState.config.winsToTake,
          this.shipState.config.aiDifficulty,
          this.lobby.getPlayerName(),
        );
      }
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

  // ==================== FIXED-TIMESTEP SIMULATION ====================
  private stepBombSimulation(dt: number): void {
    if (this.mode === 'demo') {
      const i0 = this.botP1.computeInput(this.bombState, 0, 'sharp', dt);
      const i1 = this.botP2.computeInput(this.bombState, 1, 'sharp', dt);
      const ev = stepGame(this.bombState, [i0, i1], dt);
      this.bombRenderer.handleEvents(ev);
      if (this.bombState.phase === 'match_over') {
        this.bombState = this.createBombDemoState();
      }
      return;
    }

    if (this.mode === 'bot' || this.mode === 'local') {
      const inputs: [PlayerInput, PlayerInput] =
        this.mode === 'local'
          ? this.bombInput.consumeLocalPair()
          : [
              this.bombInput.consumeSoloInput(),
              this.botP2.computeInput(this.bombState, 1, this.bombState.config.aiDifficulty, dt),
            ];
      const ev = stepGame(this.bombState, inputs, dt);
      this.bombRenderer.handleEvents(ev);
      this.bombSound.handleEvents(ev);
      this.bombHud.handleEvents(this.bombState, ev);
      this.bombHud.update(this.bombState);

      if (this.bombState.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showGameOver(this.bombState, false);
      }
      return;
    }

    // Online BlastGrid
    if (this.netRole === 'host') {
      const p1In = this.bombInput.consumeSoloInput();
      const p2In: PlayerInput = {
        dx: this.guestBombInput.dx,
        dy: this.guestBombInput.dy,
        placeBomb: this.guestQueuedBomb,
      };
      this.guestQueuedBomb = false;

      const ev = stepGame(this.bombState, [p1In, p2In], dt);
      if (ev.length > 0) {
        this.bombRenderer.handleEvents(ev);
        this.bombSound.handleEvents(ev);
        this.bombHud.handleEvents(this.bombState, ev);
        this.pendingBombEvents.push(...ev);
      }
      this.bombHud.update(this.bombState);

      if (this.bombState.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showGameOver(this.bombState, true);
      }

      this.snapshotTickCounter++;
      if (
        this.net?.isConnected() &&
        (this.snapshotTickCounter >= 2 || this.pendingBombEvents.length > 0)
      ) {
        this.snapshotTickCounter = 0;
        const eventsToSend = this.pendingBombEvents.length > 0 ? this.pendingBombEvents : undefined;
        this.pendingBombEvents = [];
        this.net.send({
          type: 'snapshot',
          snapshot: encodeSnapshot(this.bombState, this.guestLastInputSeq),
          events: eventsToSend,
        });
      }
    } else {
      const localIn = this.bombInput.consumeSoloInput();
      this.guestSendAccum += dt;
      const shouldSend =
        localIn.placeBomb ||
        localIn.dx !== this.guestBombInput.dx ||
        localIn.dy !== this.guestBombInput.dy ||
        this.guestSendAccum >= 1 / 30;

      if (shouldSend && this.net?.isConnected()) {
        this.guestSendAccum = 0;
        this.localInputSeq++;
        this.guestBombInput = { dx: localIn.dx, dy: localIn.dy, placeBomb: false };
        this.net.send({ type: 'input', input: localIn, seq: this.localInputSeq });
      }

      if (this.bombState.phase === 'playing') {
        movePlayerWithAssist(this.bombState, this.bombState.players[1], localIn, dt, []);
        this.bombState.time += dt;
        for (const bomb of this.bombState.bombs) bomb.fuse = Math.max(0.02, bomb.fuse - dt);
        for (const blast of this.bombState.blasts) blast.timer = Math.max(0.01, blast.timer - dt);
      } else {
        this.bombState.time += dt;
      }
    }
  }

  private stepShipsSimulation(dt: number): void {
    const renderer3d = this.ensureShipsRenderer();

    if (this.mode === 'demo') {
      const i0 = this.shipBotP1.computeInput(this.shipState, 0, 'sharp', dt);
      const i1 = this.shipBotP2.computeInput(this.shipState, 1, 'sharp', dt);
      const ev = stepShipGame(this.shipState, [i0, i1], dt);
      renderer3d.handleEvents(ev);
      if (this.shipState.phase === 'match_over') {
        this.shipState = this.createShipDemoState();
      }
      return;
    }

    if (this.mode === 'bot' || this.mode === 'local') {
      const inputs: [ShipInput, ShipInput] =
        this.mode === 'local'
          ? this.shipsInput.readLocalPair()
          : [
              this.shipsInput.readSoloInput(),
              this.shipBotP2.computeInput(this.shipState, 1, this.shipState.config.aiDifficulty, dt),
            ];
      const ev = stepShipGame(this.shipState, inputs, dt);
      renderer3d.handleEvents(ev);
      this.shipsSound.handleEvents(ev);
      this.shipsSound.updateChargeFeedback(
        this.shipState.ships[0].charging,
        this.shipState.ships[0].chargePower,
      );
      this.shipsHud.handleEvents(this.shipState, ev);
      this.shipsHud.update(this.shipState, this.mode === 'local' ? 'both' : 0);

      if (this.shipState.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showShipGameOver(this.shipState, false);
      }
      return;
    }

    // Online Broadside Arc
    if (this.netRole === 'host') {
      const s0In = this.shipsInput.readSoloInput();
      const s1In = this.guestShipInput;

      const ev = stepShipGame(this.shipState, [s0In, s1In], dt);
      if (ev.length > 0) {
        renderer3d.handleEvents(ev);
        this.shipsSound.handleEvents(ev);
        this.shipsHud.handleEvents(this.shipState, ev);
        this.pendingShipEvents.push(...ev);
      }
      this.shipsSound.updateChargeFeedback(
        this.shipState.ships[0].charging,
        this.shipState.ships[0].chargePower,
      );
      this.shipsHud.update(this.shipState, 0);

      if (this.shipState.phase === 'match_over' && !this.gameOverShown) {
        this.gameOverShown = true;
        this.lobby.showShipGameOver(this.shipState, true);
      }

      this.snapshotTickCounter++;
      if (
        this.net?.isConnected() &&
        (this.snapshotTickCounter >= 2 || this.pendingShipEvents.length > 0)
      ) {
        this.snapshotTickCounter = 0;
        const eventsToSend = this.pendingShipEvents.length > 0 ? this.pendingShipEvents : undefined;
        this.pendingShipEvents = [];
        this.net.send({
          type: 'ship_snapshot',
          snapshot: encodeShipSnapshot(this.shipState),
          events: eventsToSend,
        });
      }
    } else {
      // Guest: send inputs + predict own ship movement & smooth cannonball extrapolation
      const localIn = this.shipsInput.readSoloInput();
      this.guestSendAccum += dt;
      const changed =
        localIn.throttle !== this.guestShipInput.throttle ||
        localIn.steer !== this.guestShipInput.steer ||
        localIn.aimTurn !== this.guestShipInput.aimTurn ||
        localIn.loftAdj !== this.guestShipInput.loftAdj ||
        localIn.chargeHeld !== this.guestShipInput.chargeHeld;

      if ((changed || this.guestSendAccum >= 1 / 30) && this.net?.isConnected()) {
        this.guestSendAccum = 0;
        this.localInputSeq++;
        this.guestShipInput = { ...localIn };
        this.net.send({ type: 'ship_input', input: localIn, seq: this.localInputSeq });
      }

      if (this.shipState.phase === 'playing') {
        stepShipMotion(this.shipState, this.shipState.ships[1], localIn, dt);
        this.shipState.time += dt;
        // Extrapolate flying cannonballs smoothly between host snapshots
        const windAx = this.shipState.wind.dirX * this.shipState.wind.strength;
        const windAz = this.shipState.wind.dirZ * this.shipState.wind.strength;
        for (const b of this.shipState.balls) {
          b.vx += windAx * dt;
          b.vz += windAz * dt;
          b.vy -= 24.5 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
        }
      } else {
        this.shipState.time += dt;
      }

      this.shipsSound.updateChargeFeedback(
        this.shipState.ships[1].charging,
        this.shipState.ships[1].chargePower,
      );
      this.shipsHud.update(this.shipState, 1);
    }
  }

  private loop(ts: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (ts - this.lastFrameTs) / 1000));
    this.lastFrameTs = ts;
    this.accumulator += rawDt;

    const fixedDt = this.activeGame === 'ships' ? SHIP_FIXED_DT : FIXED_DT;
    while (this.accumulator >= fixedDt) {
      if (this.activeGame === 'ships') {
        this.stepShipsSimulation(fixedDt);
      } else {
        this.stepBombSimulation(fixedDt);
      }
      this.accumulator -= fixedDt;
    }

    if (this.activeGame === 'ships') {
      const renderer3d = this.ensureShipsRenderer();
      const focus: 0 | 1 | 'both' =
        this.mode === 'demo' || this.mode === 'local'
          ? 'both'
          : this.mode === 'online' && this.netRole === 'guest'
            ? 1
            : 0;
      const showAim: Array<0 | 1> =
        this.mode === 'demo'
          ? []
          : this.mode === 'local'
            ? [0, 1]
            : this.mode === 'online' && this.netRole === 'guest'
              ? [1]
              : [0];
      renderer3d.render(this.shipState, rawDt, focus, showAim);
    } else {
      this.bombRenderer.render(this.bombState, rawDt, this.mode !== 'demo');
    }

    requestAnimationFrame((nextTs) => this.loop(nextTs));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    new ArcadeHubApp();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    document.body.innerHTML = `<div style="padding:40px;color:#f8fafc;font-family:sans-serif;text-align:center"><h2>Failed to start WebGL Arcade</h2><p style="color:#94a3b8;margin-top:10px">${msg}</p></div>`;
  }
});
