import type { AiDifficulty, ArenaPreset, GameState } from '../game/types';
import type { NetRole } from '../net/protocol';

export type ScreenName = 'menu' | 'lobby' | 'setup' | 'gameover' | 'none';

export interface LobbyHandlers {
  onCreateOnline: (playerName: string) => void;
  onJoinOnline: (roomCode: string, playerName: string) => void;
  onStartOffline: (mode: 'bot' | 'local', arena: ArenaPreset, winsToTake: number, aiDiff: AiDifficulty, playerName: string) => void;
  onLobbyConfigChange: (arena: ArenaPreset, winsToTake: number) => void;
  onStartOnlineMatch: () => void;
  onLeaveLobby: () => void;
  onRematch: () => void;
  onBackToMenu: () => void;
}

function bindSegmented<T extends string>(
  container: HTMLElement,
  onChange: (val: T) => void,
): { setValue: (v: T) => void; getValue: () => T } {
  let current = (container.querySelector('button.active') as HTMLButtonElement | null)?.dataset.val as T;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));

  const setValue = (v: T) => {
    current = v;
    for (const btn of buttons) {
      btn.classList.toggle('active', btn.dataset.val === v);
    }
  };

  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const val = btn.dataset.val as T;
      if (!val || btn.disabled) return;
      setValue(val);
      onChange(val);
    });
  }

  return { setValue, getValue: () => current };
}

export class LobbyUI {
  private modalLayer = document.getElementById('modal-layer')!;
  private screenMenu = document.getElementById('screen-menu')!;
  private screenLobby = document.getElementById('screen-lobby')!;
  private screenSetup = document.getElementById('screen-setup')!;
  private screenGameover = document.getElementById('screen-gameover')!;

  private nameInput = document.getElementById('input-player-name') as HTMLInputElement;
  private joinCodeInput = document.getElementById('input-room-code') as HTMLInputElement;

  // Online Lobby elements
  private lobbyRoleBadge = document.getElementById('lobby-role-badge')!;
  private lobbyCodeDisplay = document.getElementById('lobby-code-display')!;
  private inviteBox = document.getElementById('invite-box')!;
  private inviteUrlInput = document.getElementById('input-invite-url') as HTMLInputElement;
  private copyLinkBtn = document.getElementById('btn-copy-link') as HTMLButtonElement;
  private lobbyP1Name = document.getElementById('lobby-p1-name')!;
  private lobbyP1Status = document.getElementById('lobby-p1-status')!;
  private lobbyP2Name = document.getElementById('lobby-p2-name')!;
  private lobbyP2Status = document.getElementById('lobby-p2-status')!;
  private lobbyP2Slot = document.getElementById('lobby-p2-slot')!;
  private lobbyConnStatus = document.getElementById('lobby-conn-status')!;
  private lobbyConnText = document.getElementById('lobby-conn-text')!;
  private lobbySettingsEl = document.getElementById('lobby-settings')!;
  private startMatchBtn = document.getElementById('btn-start-match') as HTMLButtonElement;

  // Setup elements
  private setupModeBadge = document.getElementById('setup-mode-badge')!;
  private setupTitle = document.getElementById('setup-title')!;
  private setupAiGroup = document.getElementById('setup-ai-group')!;
  private setupControlsSummary = document.getElementById('setup-controls-summary')!;

  // Game Over elements
  private gameoverChip = document.getElementById('gameover-chip')!;
  private gameoverTitle = document.getElementById('gameover-title')!;
  private gameoverScore = document.getElementById('gameover-score')!;
  private gameoverStats = document.getElementById('gameover-stats')!;
  private rematchBtn = document.getElementById('btn-rematch') as HTMLButtonElement;
  private rematchStatus = document.getElementById('rematch-status')!;

  private lobbyArenaCtrl: { setValue: (v: ArenaPreset) => void; getValue: () => ArenaPreset };
  private lobbyRoundsCtrl: { setValue: (v: string) => void; getValue: () => string };
  private setupArenaCtrl: { setValue: (v: ArenaPreset) => void; getValue: () => ArenaPreset };
  private setupRoundsCtrl: { setValue: (v: string) => void; getValue: () => string };
  private setupAiCtrl: { setValue: (v: AiDifficulty) => void; getValue: () => AiDifficulty };

  private setupMode: 'bot' | 'local' = 'bot';
  private handlers: LobbyHandlers;

  constructor(handlers: LobbyHandlers) {
    this.handlers = handlers;

    // Load persisted player callsign
    try {
      const saved = localStorage.getItem('blastgrid_name');
      if (saved) this.nameInput.value = saved;
    } catch {
      // ignore
    }
    this.nameInput.addEventListener('input', () => {
      try {
        localStorage.setItem('blastgrid_name', this.nameInput.value.trim());
      } catch {
        // ignore
      }
    });

    // Main Menu buttons
    document.getElementById('btn-create-online')!.addEventListener('click', () => {
      this.handlers.onCreateOnline(this.getPlayerName());
    });

    document.getElementById('btn-play-bot')!.addEventListener('click', () => {
      this.openSetup('bot');
    });

    document.getElementById('btn-play-local')!.addEventListener('click', () => {
      this.openSetup('local');
    });

    document.getElementById('form-join-room')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = this.joinCodeInput.value.trim();
      if (!raw) {
        this.joinCodeInput.focus();
        return;
      }
      this.handlers.onJoinOnline(raw, this.getPlayerName());
    });

    // Lobby controls
    this.lobbyArenaCtrl = bindSegmented<ArenaPreset>(document.getElementById('seg-arena')!, (arena) => {
      this.handlers.onLobbyConfigChange(arena, Number(this.lobbyRoundsCtrl.getValue()));
    });
    this.lobbyRoundsCtrl = bindSegmented<string>(document.getElementById('seg-rounds')!, (r) => {
      this.handlers.onLobbyConfigChange(this.lobbyArenaCtrl.getValue(), Number(r));
    });

    this.copyLinkBtn.addEventListener('click', () => {
      const url = this.inviteUrlInput.value;
      void navigator.clipboard?.writeText(url).catch(() => {
        this.inviteUrlInput.select();
        document.execCommand('copy');
      });
      this.copyLinkBtn.textContent = '✓ Copied!';
      this.copyLinkBtn.classList.add('copied');
      window.setTimeout(() => {
        this.copyLinkBtn.textContent = 'Copy Link';
        this.copyLinkBtn.classList.remove('copied');
      }, 1800);
    });

    this.inviteUrlInput.addEventListener('focus', () => this.inviteUrlInput.select());

    document.getElementById('btn-lobby-back')!.addEventListener('click', () => {
      this.handlers.onLeaveLobby();
    });

    this.startMatchBtn.addEventListener('click', () => {
      this.handlers.onStartOnlineMatch();
    });

    // Offline Setup controls
    this.setupArenaCtrl = bindSegmented<ArenaPreset>(document.getElementById('setup-seg-arena')!, () => {});
    this.setupRoundsCtrl = bindSegmented<string>(document.getElementById('setup-seg-rounds')!, () => {});
    this.setupAiCtrl = bindSegmented<AiDifficulty>(document.getElementById('setup-seg-ai')!, () => {});

    document.getElementById('btn-setup-back')!.addEventListener('click', () => {
      this.showScreen('menu');
    });
    document.getElementById('btn-setup-start')!.addEventListener('click', () => {
      this.handlers.onStartOffline(
        this.setupMode,
        this.setupArenaCtrl.getValue(),
        Number(this.setupRoundsCtrl.getValue()),
        this.setupAiCtrl.getValue(),
        this.getPlayerName(),
      );
    });

    // Game Over controls
    this.rematchBtn.addEventListener('click', () => {
      this.handlers.onRematch();
    });
    document.getElementById('btn-gameover-menu')!.addEventListener('click', () => {
      this.handlers.onBackToMenu();
    });
  }

  getPlayerName(): string {
    const cleaned = this.nameInput.value.trim().toUpperCase().slice(0, 14);
    return cleaned || 'BOMBER';
  }

  showScreen(screen: ScreenName): void {
    this.modalLayer.classList.toggle('hidden', screen === 'none');
    this.screenMenu.classList.toggle('hidden', screen !== 'menu');
    this.screenLobby.classList.toggle('hidden', screen !== 'lobby');
    this.screenSetup.classList.toggle('hidden', screen !== 'setup');
    this.screenGameover.classList.toggle('hidden', screen !== 'gameover');
  }

  private openSetup(mode: 'bot' | 'local'): void {
    this.setupMode = mode;
    this.setupModeBadge.textContent = mode === 'bot' ? 'SOLO VS AI BOT' : 'LOCAL 2-PLAYER';
    this.setupTitle.textContent = mode === 'bot' ? 'Practice Arena' : 'Sofa 1v1 Match';
    this.setupAiGroup.classList.toggle('hidden', mode !== 'bot');

    if (mode === 'bot') {
      this.setupControlsSummary.innerHTML =
        '<strong>Controls:</strong> Move with <kbd>WASD</kbd> or <kbd>Arrows</kbd> · Drop Bomb with <kbd>Space</kbd> or <kbd>Enter</kbd>';
    } else {
      this.setupControlsSummary.innerHTML =
        '<div><span class="k-p1">P1 (Cyan):</span> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> + <kbd>Space</kbd></div>' +
        '<div><span class="k-p2">P2 (Coral):</span> <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> + <kbd>Enter</kbd></div>';
    }
    this.showScreen('setup');
  }

  configureLobby(role: NetRole, roomCode: string, shareUrl: string, localName: string): void {
    this.lobbyRoleBadge.textContent = role === 'host' ? 'HOSTING ROOM' : 'JOINING FRIEND';
    this.lobbyCodeDisplay.textContent = roomCode;
    this.inviteUrlInput.value = shareUrl;
    this.inviteBox.classList.toggle('hidden', role !== 'host');

    // Only host edits arena/match format; guest sees synced read-only pills
    this.lobbySettingsEl.classList.toggle('readonly', role !== 'host');
    this.lobbySettingsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.disabled = role !== 'host';
    });

    if (role === 'host') {
      this.lobbyP1Name.textContent = `${localName} (You)`;
      this.lobbyP1Status.textContent = 'Host · Ready';
      this.lobbyP2Name.textContent = 'Waiting for friend...';
      this.lobbyP2Status.textContent = 'Send the link above to connect';
      this.lobbyP2Slot.classList.remove('connected');
      this.startMatchBtn.disabled = true;
      this.startMatchBtn.textContent = 'Waiting for Friend...';
    } else {
      this.lobbyP1Name.textContent = 'Connecting to Host...';
      this.lobbyP1Status.textContent = 'Searching relays...';
      this.lobbyP2Name.textContent = `${localName} (You)`;
      this.lobbyP2Status.textContent = 'Guest · Ready';
      this.lobbyP2Slot.classList.add('connected');
      this.startMatchBtn.disabled = true;
      this.startMatchBtn.textContent = 'Waiting for Host to Start...';
    }

    this.showScreen('lobby');
  }

  updateLobbyConnection(statusText: string, connected: boolean, role: NetRole, remoteName: string | null): void {
    this.lobbyConnText.textContent = statusText;
    this.lobbyConnStatus.classList.toggle('online', connected);

    if (role === 'host') {
      if (connected) {
        this.lobbyP2Name.textContent = remoteName || 'Friend';
        this.lobbyP2Status.textContent = 'Connected · Ready!';
        this.lobbyP2Slot.classList.add('connected');
        this.startMatchBtn.disabled = false;
        this.startMatchBtn.textContent = '⚡ Start Match Now';
      } else {
        this.lobbyP2Name.textContent = 'Waiting for friend...';
        this.lobbyP2Status.textContent = 'Send the link above to connect';
        this.lobbyP2Slot.classList.remove('connected');
        this.startMatchBtn.disabled = true;
        this.startMatchBtn.textContent = 'Waiting for Friend...';
      }
    } else {
      if (connected) {
        this.lobbyP1Name.textContent = remoteName || 'Host';
        this.lobbyP1Status.textContent = 'Connected · Choosing Arena';
        this.startMatchBtn.disabled = true;
        this.startMatchBtn.textContent = 'Connected! Waiting for Host to Start...';
      } else {
        this.lobbyP1Name.textContent = 'Searching for Host...';
        this.lobbyP1Status.textContent = 'Make sure your friend kept the room open';
        this.startMatchBtn.disabled = true;
        this.startMatchBtn.textContent = 'Connecting...';
      }
    }
  }

  syncLobbySettings(arena: ArenaPreset, winsToTake: number): void {
    this.lobbyArenaCtrl.setValue(arena);
    this.lobbyRoundsCtrl.setValue(String(winsToTake));
  }

  getLobbySettings(): { arena: ArenaPreset; winsToTake: number } {
    return {
      arena: this.lobbyArenaCtrl.getValue(),
      winsToTake: Number(this.lobbyRoundsCtrl.getValue()),
    };
  }

  showGameOver(state: GameState, isOnline: boolean): void {
    const p1 = state.players[0];
    const p2 = state.players[1];
    const winner = state.matchWinner === 0 ? p1 : p2;

    this.gameoverChip.textContent = `MATCH COMPLETE · ${state.round} ROUNDS`;
    this.gameoverTitle.textContent = `${winner.name} WINS!`;
    this.gameoverTitle.className = `gameover-title ${state.matchWinner === 0 ? 'win-p1' : 'win-p2'}`;
    this.gameoverScore.textContent = `${p1.wins} — ${p2.wins}`;

    this.gameoverStats.innerHTML = `
      <div class="stat-row stat-head">
        <span class="k-p1">${p1.name}</span>
        <span>MATCH STATS</span>
        <span class="k-p2">${p2.name}</span>
      </div>
      <div class="stat-row">
        <b>${p1.stats.bombsLaid}</b><span>Bombs Laid</span><b>${p2.stats.bombsLaid}</b>
      </div>
      <div class="stat-row">
        <b>${p1.stats.cratesBroken}</b><span>Crates Blasted</span><b>${p2.stats.cratesBroken}</b>
      </div>
      <div class="stat-row">
        <b>${p1.stats.powerUpsCollected}</b><span>Upgrades Grabbed</span><b>${p2.stats.powerUpsCollected}</b>
      </div>
      <div class="stat-row">
        <b>${p1.stats.maxChain}x</b><span>Biggest Chain</span><b>${p2.stats.maxChain}x</b>
      </div>
    `;

    this.rematchBtn.disabled = false;
    this.rematchBtn.textContent = isOnline ? '⚡ Vote Instant Rematch' : '⚡ Play Again';
    this.rematchStatus.classList.add('hidden');
    this.rematchStatus.textContent = '';

    this.showScreen('gameover');
  }

  setRematchStatus(msg: string, disabled = false): void {
    this.rematchStatus.textContent = msg;
    this.rematchStatus.classList.remove('hidden');
    this.rematchBtn.disabled = disabled;
    if (disabled) {
      this.rematchBtn.textContent = '✓ Ready — Waiting for Friend...';
    }
  }
}
