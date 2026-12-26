import type {
  ArenaPreset,
  GameEvent,
  MatchConfig,
  PlayerInput,
  WireSnapshot,
} from '../game/types';

export type NetRole = 'host' | 'guest';

export type NetPacket =
  | { type: 'hello'; role: NetRole; name: string; peerUid: string }
  | { type: 'lobby_config'; arena: ArenaPreset; winsToTake: number; hostName: string }
  | { type: 'start_match'; config: MatchConfig; seed: number; snapshot: WireSnapshot }
  | { type: 'input'; input: PlayerInput; seq: number }
  | { type: 'snapshot'; snapshot: WireSnapshot; events?: GameEvent[] }
  | { type: 'rematch_vote'; want: boolean }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number };
