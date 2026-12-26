import type { AiDifficulty, ArenaPreset, GameState } from '../game/types';
import type { GameId, NetRole } from '../net/protocol';
import type { SeaMapPreset, ShipGameState } from '../ships/types';

export type ScreenName = 'menu' | 'lobby' | 'setup' | 'gameover' | 'none';

export interface LobbyHandlers {
  onSelectGame: (game: GameId) => void;
  onCreateOnline: (game: GameId, playerName: string) => void;
  onJoinOnline: (rawCodeOrUrl: string, playerName: string) => void;
  onStartOffline: (
    game: GameId,
    mode: 'bot' | 'local',
    mapOrArena: string,
    winsToTake: number,
    aiDiff: AiDifficulty,
    playerName: string,
  ) => void;
  onLobbyConfigChange: (game: GameId, mapOrArena: string, winsToTake: number) => void;
  onStartOnlineMatch: () => void;
  onLeaveLobby: () => void;
  onRematch: () => void;
  onBackToMenu: () => void;
}

const GAME_COPY: Record<
  GameId,
  {
    chip: string;
    titleHtml: string;
    subtitle: string;
    placeholderName: string;
    mapLabel: string;
    maps: Array<{ val: string; label: string }>;
    legendHtml: string;
  }
> = {
  blastgrid: {
    chip: 'WEBGL2 · INSTANT P2P ARENA',
    titleHtml: 'BLAST<span>GRID</span>',
    subtitle: 'Tactical tile-grid explosions. Send a link, grab upgrades, outblast your friend.',
    placeholderName: 'BOMBER',
    mapLabel: 'ARENA',
    maps: [
      { val: 'classic', label: 'Classic' },
      { val: 'fortress', label: 'Fortress' },
      { val: 'blitz', label: 'Hyper Blitz' },
    ],
    legendHtml: `
      <div class="legend-item"><span class="dot dot-bomb"></span><b>+Bomb</b> More bombs</div>
      <div class="legend-item"><span class="dot dot-range"></span><b>+Range</b> Larger blast</div>
      <div class="legend-item"><span class="dot dot-power"></span><b>Power</b> Pierce &amp; crush</div>
      <div class="legend-item"><span class="dot dot-fuse"></span><b>Turbo</b> Faster blast</div>
      <div class="legend-item"><span class="dot dot-speed"></span><b>Boots</b> Move faster</div>
      <div class="legend-item"><span class="dot dot-kick"></span><b>Kick</b> Slide bombs</div>
    `,
  },
  ships: {
    chip: 'THREE.JS 3D WEBGL · NO MOUSE NEEDED',
    titleHtml: 'BROADSIDE<span> ARC</span>',
    subtitle:
      'Sail 3D warships and lob high basketball-arc cannonballs with a golf power swing to sink your friend.',
    placeholderName: 'CAPTAIN',
    mapLabel: 'SEA ARENA',
    maps: [
      { val: 'cove', label: 'Azure Cove' },
      { val: 'reefs', label: 'Twin Reefs' },
      { val: 'squall', label: 'Sunset Squall' },
    ],
    legendHtml: `
      <div class="legend-item"><span class="dot dot-bomb"></span><b>WASD</b> Sail ship</div>
      <div class="legend-item"><span class="dot dot-range"></span><b>← / →</b> Aim cannon</div>
      <div class="legend-item"><span class="dot dot-fuse"></span><b>↑ / ↓</b> Arc loft</div>
      <div class="legend-item"><span class="dot dot-power"></span><b>Hold Space</b> Golf swing</div>
      <div class="legend-item"><span class="dot dot-speed"></span><b>Wind</b> Curves high arcs</div>
      <div class="legend-item"><span class="dot dot-kick"></span><b>Swish</b> 50 HP bullseye</div>
    `,
  },
};

function bindSegmented(
  container: HTMLElement,
  onChange: (val: string) => void,
): {
  setValue: (v: string) => void;
  getValue: () => string;
  setOptions: (opts: Array<{ val: string; label: string }>, defaultVal?: string) => void;
} {
  let current =
    (container.querySelector('button.active') as HTMLButtonElement | null)?.dataset.val ?? '';

  const wire = () => {
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
    for (const btn of buttons) {
      btn.onclick = () => {
        const val = btn.dataset.val;
        if (!val || btn.disabled) return;
        setValue(val);
        onChange(val);
      };
    }
  };

  const setValue = (v: string) => {
    current = v;
    container.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === v);
    });
  };

  const setOptions = (opts: Array<{ val: string; label: string }>, defaultVal?: string) => {
    const disabled = container.querySelector('button')?.disabled ?? false;
    container.innerHTML = opts
      .map(
        (o, idx) =>
          `<button type="button" data-val="${o.val}" ${disabled ? 'disabled' : ''} class="${
            defaultVal ? (o.val === defaultVal ? 'active' : '') : idx === 0 ? 'active' : ''
          }">${o.label}</button>`,
      )
      .join('');
    current = defaultVal ?? opts[0]?.val ?? '';
    wire();
  };

  wire();
  return { setValue, getValue: () => current, setOptions };
}

export class LobbyUI {
  private modalLayer = document.getElementById('modal-layer')!;
  private screenMenu = document.getElementById('screen-menu')!;
  private screenLobby = document.getElementById('screen-lobby')!;
  private screenSetup = document.getElementById('screen-setup')!;
  private screenGameover = document.getElementById('screen-gameover')!;

  private gameSwitcher = document.getElementById('game-switcher')!;
  private menuChip = document.getElementById('menu-chip')!;
  private menuTitle = document.getElementById('menu-title')!;
  private menuSubtitle = document.getElementById('menu-subtitle')!;
  private menuLegend = document.getElementById('menu-legend')!;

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
  private lobbyMapLabel = document.getElementById('lobby-map-label')!;
  private startMatchBtn = document.getElementById('btn-start-match') as HTMLButtonElement;

  // Setup elements
  private setupModeBadge = document.getElementById('setup-mode-badge')!;
  private setupTitle = document.getElementById('setup-title')!;
  private setupMapLabel = document.getElementById('setup-map-label')!;
  private setupAiGroup = document.getElementById('setup-ai-group')!;
  private setupControlsSummary = document.getElementById('setup-controls-summary')!;

  // Game Over elements
  private gameoverChip = document.getElementById('gameover-chip')!;
  private gameoverTitle = document.getElementById('gameover-title')!;
  private gameoverScore = document.getElementById('gameover-score')!;
  private gameoverStats = document.getElementById('gameover-stats')!;
  private rematchBtn = document.getElementById('btn-rematch') as HTMLButtonElement;
  private rematchStatus = document.getElementById('rematch-status')!;

  private lobbyArenaCtrl: ReturnType<typeof bindSegmented>;
  private lobbyRoundsCtrl: ReturnType<typeof bindSegmented>;
  private setupArenaCtrl: ReturnType<typeof bindSegmented>;
  private setupRoundsCtrl: ReturnType<typeof bindSegmented>;
  private setupAiCtrl: ReturnType<typeof bindSegmented>;

  private selectedGame: GameId = 'blastgrid';
  private setupMode: 'bot' | 'local' = 'bot';
  private handlers: LobbyHandlers;

  constructor(handlers: LobbyHandlers) {
    this.handlers = handlers;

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

    // Game Switcher tabs
    this.gameSwitcher.querySelectorAll<HTMLButtonElement>('.game-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const g = tab.dataset.game as GameId | undefined;
        if (!g || g === this.selectedGame) return;
        this.setSelectedGame(g);
        this.handlers.onSelectGame(g);
      });
    });

    // Main Menu buttons
    document.getElementById('btn-create-online')!.addEventListener('click', () => {
      this.handlers.onCreateOnline(this.selectedGame, this.getPlayerName());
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

    // Lobby segmented controls
    this.lobbyArenaCtrl = bindSegmented(document.getElementById('seg-arena')!, (val) => {
      this.handlers.onLobbyConfigChange(
        this.selectedGame,
        val,
        Number(this.lobbyRoundsCtrl.getValue()),
      );
    });
    this.lobbyRoundsCtrl = bindSegmented(document.getElementById('seg-rounds')!, (r) => {
      this.handlers.onLobbyConfigChange(
        this.selectedGame,
        this.lobbyArenaCtrl.getValue(),
        Number(r),
      );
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

    // Setup segmented controls
    this.setupArenaCtrl = bindSegmented(document.getElementById('setup-seg-arena')!, () => {});
    this.setupRoundsCtrl = bindSegmented(document.getElementById('setup-seg-rounds')!, () => {});
    this.setupAiCtrl = bindSegmented(document.getElementById('setup-seg-ai')!, () => {});

    document.getElementById('btn-setup-back')!.addEventListener('click', () => {
      this.showScreen('menu');
    });
    document.getElementById('btn-setup-start')!.addEventListener('click', () => {
      this.handlers.onStartOffline(
        this.selectedGame,
        this.setupMode,
        this.setupArenaCtrl.getValue(),
        Number(this.setupRoundsCtrl.getValue()),
        this.setupAiCtrl.getValue() as AiDifficulty,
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

    // Initialize default BlastGrid copy
    this.setSelectedGame('blastgrid');
  }

  getSelectedGame(): GameId {
    return this.selectedGame;
  }

  setSelectedGame(game: GameId): void {
    this.selectedGame = game;
    const copy = GAME_COPY[game];

    this.gameSwitcher.querySelectorAll<HTMLButtonElement>('.game-tab').forEach((tab) => {
      const isAct = tab.dataset.game === game;
      tab.classList.toggle('active', isAct);
      tab.setAttribute('aria-selected', String(isAct));
    });

    this.menuChip.textContent = copy.chip;
    this.menuTitle.innerHTML = copy.titleHtml;
    this.menuSubtitle.textContent = copy.subtitle;
    this.nameInput.placeholder = copy.placeholderName;
    this.menuLegend.innerHTML = copy.legendHtml;

    this.lobbyMapLabel.textContent = copy.mapLabel;
    this.setupMapLabel.textContent = copy.mapLabel;
    this.lobbyArenaCtrl.setOptions(copy.maps);
    this.setupArenaCtrl.setOptions(copy.maps);
  }

  getPlayerName(): string {
    const cleaned = this.nameInput.value.trim().toUpperCase().slice(0, 14);
    return cleaned || GAME_COPY[this.selectedGame].placeholderName;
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
    const isShips = this.selectedGame === 'ships';
    this.setupModeBadge.textContent =
      mode === 'bot'
        ? isShips
          ? 'BROADSIDE ARC · SOLO VS AI CAPTAIN'
          : 'BLASTGRID · SOLO VS AI BOT'
        : isShips
          ? 'BROADSIDE ARC · LOCAL 2P (NO MOUSE)'
          : 'BLASTGRID · LOCAL 2-PLAYER';
    this.setupTitle.textContent =
      mode === 'bot'
        ? isShips
          ? 'Naval Practice'
          : 'Practice Arena'
        : isShips
          ? '2P Naval Duel'
          : 'Sofa 1v1 Match';
    this.setupAiGroup.classList.toggle('hidden', mode !== 'bot');

    if (isShips) {
      if (mode === 'bot') {
        this.setupControlsSummary.innerHTML =
          '<div><strong>Keyboard Only:</strong> Sail <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> · Aim Cannon <kbd>←</kbd><kbd>→</kbd> (or <kbd>Q</kbd><kbd>E</kbd>) · Arc Loft <kbd>↑</kbd><kbd>↓</kbd></div>' +
          '<div><strong>Golf Shot:</strong> Hold <kbd>Space</kbd> to swing the power gauge, release to lob!</div>';
      } else {
        this.setupControlsSummary.innerHTML =
          '<div><span class="k-p1">P1 (Blue):</span> <kbd>WASD</kbd> Sail · <kbd>Q</kbd><kbd>E</kbd> Aim · <kbd>R</kbd><kbd>F</kbd> Loft · Hold <kbd>Space</kbd> Shoot</div>' +
          '<div><span class="k-p2">P2 (Red):</span> <kbd>↑←↓→</kbd> Sail · <kbd>,</kbd><kbd>.</kbd> Aim · <kbd>I</kbd><kbd>K</kbd> Loft · Hold <kbd>Enter</kbd> Shoot</div>';
      }
    } else {
      if (mode === 'bot') {
        this.setupControlsSummary.innerHTML =
          '<strong>Controls:</strong> Move with <kbd>WASD</kbd> or <kbd>Arrows</kbd> · Drop Bomb with <kbd>Space</kbd> or <kbd>Enter</kbd>';
      } else {
        this.setupControlsSummary.innerHTML =
          '<div><span class="k-p1">P1 (Cyan):</span> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> + <kbd>Space</kbd></div>' +
          '<div><span class="k-p2">P2 (Coral):</span> <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> + <kbd>Enter</kbd></div>';
      }
    }

    this.showScreen('setup');
  }

  configureLobby(
    game: GameId,
    role: NetRole,
    roomCode: string,
    shareUrl: string,
    localName: string,
  ): void {
    this.setSelectedGame(game);
    const tag = game === 'ships' ? 'BROADSIDE ARC' : 'BLASTGRID';
    this.lobbyRoleBadge.textContent =
      role === 'host' ? `${tag} · HOSTING ROOM` : `${tag} · JOINING FRIEND`;
    this.lobbyCodeDisplay.textContent = roomCode;
    this.inviteUrlInput.value = shareUrl;
    this.inviteBox.classList.toggle('hidden', role !== 'host');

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

  updateLobbyConnection(
    statusText: string,
    connected: boolean,
    role: NetRole,
    remoteName: string | null,
  ): void {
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

  syncLobbySettings(mapOrArena: ArenaPreset | SeaMapPreset, winsToTake: number): void {
    this.lobbyArenaCtrl.setValue(mapOrArena);
    this.lobbyRoundsCtrl.setValue(String(winsToTake));
  }

  getLobbySettings(): { mapOrArena: string; winsToTake: number } {
    return {
      mapOrArena: this.lobbyArenaCtrl.getValue(),
      winsToTake: Number(this.lobbyRoundsCtrl.getValue()),
    };
  }

  showGameOver(state: GameState, isOnline: boolean): void {
    const p1 = state.players[0];
    const p2 = state.players[1];
    const winner = state.matchWinner === 0 ? p1 : p2;

    this.gameoverChip.textContent = `BLASTGRID · ${state.round} ROUNDS`;
    this.gameoverTitle.textContent = `${winner.name} WINS!`;
    this.gameoverTitle.className = `gameover-title ${state.matchWinner === 0 ? 'win-p1' : 'win-p2'}`;
    this.gameoverScore.textContent = `${p1.wins} — ${p2.wins}`;

    this.gameoverStats.innerHTML = `
      <div class="stat-row stat-head">
        <span class="k-p1">${p1.name}</span>
        <span>MATCH STATS</span>
        <span class="k-p2">${p2.name}</span>
      </div>
      <div class="stat-row"><b>${p1.stats.bombsLaid}</b><span>Bombs Laid</span><b>${p2.stats.bombsLaid}</b></div>
      <div class="stat-row"><b>${p1.stats.cratesBroken}</b><span>Crates Blasted</span><b>${p2.stats.cratesBroken}</b></div>
      <div class="stat-row"><b>${p1.stats.powerUpsCollected}</b><span>Upgrades Grabbed</span><b>${p2.stats.powerUpsCollected}</b></div>
      <div class="stat-row"><b>${p1.stats.maxChain}x</b><span>Biggest Chain</span><b>${p2.stats.maxChain}x</b></div>
    `;

    this.finalizeGameOverButtons(isOnline);
  }

  showShipGameOver(state: ShipGameState, isOnline: boolean): void {
    const s0 = state.ships[0];
    const s1 = state.ships[1];
    const winner = state.matchWinner === 0 ? s0 : s1;

    this.gameoverChip.textContent = `BROADSIDE ARC · ${state.round} ROUNDS`;
    this.gameoverTitle.textContent = `${winner.name} RULES THE SEA!`;
    this.gameoverTitle.className = `gameover-title ${state.matchWinner === 0 ? 'win-p1' : 'win-p2'}`;
    this.gameoverScore.textContent = `${s0.wins} — ${s1.wins}`;

    this.gameoverStats.innerHTML = `
      <div class="stat-row stat-head">
        <span class="k-p1">${s0.name}</span>
        <span>NAVAL STATS</span>
        <span class="k-p2">${s1.name}</span>
      </div>
      <div class="stat-row"><b>${s0.stats.shotsFired}</b><span>Arc Shots Fired</span><b>${s1.stats.shotsFired}</b></div>
      <div class="stat-row"><b>${s0.stats.directHits}</b><span>Direct Hits</span><b>${s1.stats.directHits}</b></div>
      <div class="stat-row"><b>${s0.stats.bullseyes}</b><span>Swish Crits</span><b>${s1.stats.bullseyes}</b></div>
      <div class="stat-row"><b>${s0.stats.damageDealt}</b><span>Hull Damage</span><b>${s1.stats.damageDealt}</b></div>
    `;

    this.finalizeGameOverButtons(isOnline);
  }

  private finalizeGameOverButtons(isOnline: boolean): void {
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
