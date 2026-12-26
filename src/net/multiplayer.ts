import { joinRoom as joinMqttRoom } from '@trystero-p2p/mqtt';
import { joinRoom as joinNostrRoom, type MessageAction, type Room } from 'trystero';
import type { GameId, NetPacket, NetRole } from './protocol';

const APP_ID = 'blastgrid-webgl-p2p-v1';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export interface NetCallbacks {
  onStatus: (status: string, connected: boolean) => void;
  onPeerConnected: (transportLabel: string) => void;
  onPeerDisconnected: () => void;
  onPacket: (packet: NetPacket) => void;
  onPingUpdate: (rttMs: number) => void;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  for (let i = 0; i < 6; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

export function parseInviteInput(
  raw: string,
  fallbackGame: GameId,
): { code: string; game: GameId } {
  let candidate = raw.trim();
  let game: GameId = fallbackGame;
  try {
    if (
      candidate.includes('http://') ||
      candidate.includes('https://') ||
      candidate.includes('?room=') ||
      candidate.includes('game=')
    ) {
      const url = new URL(candidate.startsWith('http') ? candidate : `https://x.local/${candidate}`);
      const q = url.searchParams.get('room');
      const g = url.searchParams.get('game');
      if (g === 'ships' || g === 'blastgrid') game = g;
      if (q) candidate = q;
    }
  } catch {
    // ignore URL parse error
  }
  const code = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return { code, game };
}

export function sanitizeRoomCode(raw: string): string {
  return parseInviteInput(raw, 'blastgrid').code;
}

interface ActiveRtcTransport {
  kind: 'mqtt' | 'nostr';
  room: Room;
  action: MessageAction<string>;
  peerId: string | null;
}

/**
 * Triple-resilient zero-config P2P room connection shared across ALL games on the site:
 * 1) Trystero MQTT WebSocket signaling -> direct encrypted WebRTC DataChannel
 * 2) Trystero Nostr relay signaling -> direct encrypted WebRTC DataChannel (parallel fallback)
 * 3) Same-browser BroadcastChannel fast-path (works instantaneously across tabs on 1 device!)
 */
export class P2PRoomClient {
  readonly roomCode: string;
  readonly game: GameId;
  readonly role: NetRole;
  readonly uid: string;
  private localName: string;
  private callbacks: NetCallbacks;

  private transports: ActiveRtcTransport[] = [];
  private activeRtc: ActiveRtcTransport | null = null;

  private bc: BroadcastChannel | null = null;
  private bcPeerUid: string | null = null;
  private bcHeartbeatTimer: number | null = null;
  private bcLastSeen = 0;

  private connected = false;
  private destroyed = false;
  private pingTimer: number | null = null;
  private helloRetryTimer: number | null = null;

  constructor(
    roomCode: string,
    role: NetRole,
    localName: string,
    callbacks: NetCallbacks,
    game: GameId = 'blastgrid',
  ) {
    this.roomCode = sanitizeRoomCode(roomCode);
    this.game = game;
    this.role = role;
    this.localName = localName;
    this.callbacks = callbacks;
    this.uid = `${role}-${Math.random().toString(36).slice(2, 10)}`;
  }

  private topicKey(): string {
    return this.game === 'blastgrid' ? `bg-${this.roomCode}` : `${this.game}-${this.roomCode}`;
  }

  isConnected(): boolean {
    return this.connected;
  }

  setLocalName(name: string): void {
    this.localName = name;
    if (this.connected) {
      this.send({
        type: 'hello',
        role: this.role,
        name: this.localName,
        peerUid: this.uid,
        game: this.game,
      });
    }
  }

  connect(): void {
    this.callbacks.onStatus('Connecting to serverless WebRTC relays...', false);

    // 1. Local same-browser tab fast-path (BroadcastChannel)
    this.initBroadcastChannel();

    // 2. Parallel Internet WebRTC P2P signaling (MQTT primary + Nostr backup)
    const roomTopic = this.topicKey();
    this.initTrystero('mqtt', () =>
      joinMqttRoom(
        {
          appId: APP_ID,
          maxUsers: 2,
          rtcConfig: RTC_CONFIG,
          relayConfig: { warnOnRelayFailure: false },
        },
        roomTopic,
      ),
    );

    this.initTrystero('nostr', () =>
      joinNostrRoom(
        {
          appId: APP_ID,
          maxUsers: 2,
          rtcConfig: RTC_CONFIG,
          relayConfig: { warnOnRelayFailure: false },
        },
        roomTopic,
      ),
    );

    this.pingTimer = window.setInterval(() => {
      if (this.connected) {
        this.send({ type: 'ping', ts: performance.now() });
      }
      if (this.bcPeerUid && performance.now() - this.bcLastSeen > 6500) {
        this.bcPeerUid = null;
        if (!this.activeRtc?.peerId && this.connected) {
          this.handleDisconnect();
        }
      }
    }, 2000);
  }

  private initBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(`blastgrid_room_${this.topicKey()}`);
      this.bc = bc;
      bc.onmessage = (ev: MessageEvent) => {
        if (this.destroyed) return;
        const msg = ev.data as { from?: string; kind?: string; payload?: NetPacket };
        if (!msg || msg.from === this.uid) return;

        if (msg.kind === 'bc_discover') {
          this.bcLastSeen = performance.now();
          if (!this.connected) {
            this.bcPeerUid = msg.from ?? 'local-tab';
            bc.postMessage({ from: this.uid, kind: 'bc_discover' });
            this.markConnected('Same-Browser Direct');
          }
          return;
        }

        if (msg.kind === 'bc_leave') {
          if (msg.from === this.bcPeerUid) {
            this.bcPeerUid = null;
            if (!this.activeRtc?.peerId && this.connected) {
              this.handleDisconnect();
            }
          }
          return;
        }

        if (msg.kind === 'packet' && msg.payload) {
          this.bcLastSeen = performance.now();
          if (!this.connected && !this.activeRtc?.peerId) {
            this.bcPeerUid = msg.from ?? 'local-tab';
            this.markConnected('Same-Browser Direct');
          }
          if (this.bcPeerUid) {
            this.handleIncomingPacket(msg.payload);
          }
        }
      };

      bc.postMessage({ from: this.uid, kind: 'bc_discover' });
      this.bcHeartbeatTimer = window.setInterval(() => {
        if (!this.destroyed && !this.activeRtc?.peerId) {
          bc.postMessage({ from: this.uid, kind: 'bc_discover' });
        }
      }, 1500);
    } catch {
      // BroadcastChannel unavailable
    }
  }

  private initTrystero(kind: 'mqtt' | 'nostr', createRoom: () => Room): void {
    try {
      const room = createRoom();
      const action = room.makeAction<string>('pkt');
      const transport: ActiveRtcTransport = {
        kind,
        room,
        action,
        peerId: null,
      };
      this.transports.push(transport);

      room.ready
        .then(() => {
          if (!this.destroyed && !this.connected) {
            this.callbacks.onStatus(
              this.role === 'host'
                ? 'Room live! Share link — waiting for friend...'
                : 'Relay ready — searching for host...',
              false,
            );
          }
        })
        .catch(() => {});

      room.onPeerJoin(({ peerId }) => {
        if (this.destroyed) return;
        if (this.connected && (this.bcPeerUid || (this.activeRtc && this.activeRtc !== transport))) {
          return;
        }
        transport.peerId = peerId;
        this.activeRtc = transport;
        this.markConnected(kind === 'mqtt' ? 'WebRTC P2P' : 'WebRTC P2P (Nostr)');
      });

      room.onPeerLeave(({ peerId }) => {
        if (this.destroyed) return;
        if (transport.peerId === peerId) {
          transport.peerId = null;
          if (this.activeRtc === transport) {
            this.activeRtc = null;
            if (!this.bcPeerUid && this.connected) {
              this.handleDisconnect();
            }
          }
        }
      });

      room.onError(() => {});

      action.onMessage((raw, { peerId }) => {
        if (this.destroyed) return;
        if (this.bcPeerUid) return;
        if (!this.activeRtc) {
          transport.peerId = peerId;
          this.activeRtc = transport;
          this.markConnected(kind === 'mqtt' ? 'WebRTC P2P' : 'WebRTC P2P (Nostr)');
        } else if (this.activeRtc !== transport) {
          return;
        }

        try {
          const pkt = JSON.parse(raw) as NetPacket;
          this.handleIncomingPacket(pkt);
        } catch {
          // ignore malformed packet
        }
      });
    } catch {
      // ignore single-strategy failure
    }
  }

  private markConnected(label: string): void {
    if (this.connected) return;
    this.connected = true;
    this.callbacks.onStatus(`Connected (${label})`, true);
    this.callbacks.onPeerConnected(label);

    const sendHello = () => {
      if (this.connected && !this.destroyed) {
        this.send({
          type: 'hello',
          role: this.role,
          name: this.localName,
          peerUid: this.uid,
          game: this.game,
        });
      }
    };
    sendHello();
    this.helloRetryTimer = window.setTimeout(sendHello, 350);
  }

  private handleDisconnect(): void {
    this.connected = false;
    this.callbacks.onStatus('Friend disconnected — waiting for reconnection...', false);
    this.callbacks.onPeerDisconnected();
  }

  private handleIncomingPacket(packet: NetPacket): void {
    if (packet.type === 'ping') {
      this.send({ type: 'pong', ts: packet.ts });
      return;
    }
    if (packet.type === 'pong') {
      const rtt = Math.max(1, Math.round(performance.now() - packet.ts));
      this.callbacks.onPingUpdate(rtt);
      return;
    }
    this.callbacks.onPacket(packet);
  }

  send(packet: NetPacket): void {
    if (this.destroyed || !this.connected) return;

    if (this.bcPeerUid && this.bc) {
      this.bc.postMessage({ from: this.uid, kind: 'packet', payload: packet });
      return;
    }

    if (this.activeRtc && this.activeRtc.peerId) {
      const serialized = JSON.stringify(packet);
      void this.activeRtc.action
        .send(serialized, { target: this.activeRtc.peerId })
        .catch(() => {});
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.connected = false;

    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    if (this.bcHeartbeatTimer !== null) window.clearInterval(this.bcHeartbeatTimer);
    if (this.helloRetryTimer !== null) window.clearTimeout(this.helloRetryTimer);

    if (this.bc) {
      try {
        this.bc.postMessage({ from: this.uid, kind: 'bc_leave' });
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }

    for (const tr of this.transports) {
      void tr.room.leave().catch(() => {});
    }
    this.transports = [];
    this.activeRtc = null;
  }
}
