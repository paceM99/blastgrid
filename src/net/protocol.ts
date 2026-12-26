import type {
  ArenaPreset,
  GameEvent,
  MatchConfig,
  PlayerInput,
  WireSnapshot,
} from '../game/types';
import type {
  SeaMapPreset,
  ShipEvent,
  ShipInput,
  ShipMatchConfig,
  ShipWireSnapshot,
} from '../ships/types';

export type GameId = 'blastgrid' | 'ships';

export type NetRole = 'host' | 'guest';

export type NetPacket =
  | { type: 'hello'; role: NetRole; name: string; peerUid: string; game: GameId }
  // BlastGrid (2D Bomberman) packets
  | { type: 'lobby_config'; arena: ArenaPreset; winsToTake: number; hostName: string }
  | { type: 'start_match'; config: MatchConfig; seed: number; snapshot: WireSnapshot }
  | { type: 'input'; input: PlayerInput; seq: number }
  | { type: 'snapshot'; snapshot: WireSnapshot; events?: GameEvent[] }
  // Broadside Arc (3D Ships) packets
  | { type: 'ship_lobby_config'; map: SeaMapPreset; winsToTake: number; hostName: string }
  | { type: 'ship_start_match'; config: ShipMatchConfig; seed: number; snapshot: ShipWireSnapshot }
  | { type: 'ship_input'; input: ShipInput; seq: number }
  | { type: 'ship_snapshot'; snapshot: ShipWireSnapshot; events?: ShipEvent[] }
  // Shared rematch & ping
  | { type: 'rematch_vote'; want: boolean }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number };
