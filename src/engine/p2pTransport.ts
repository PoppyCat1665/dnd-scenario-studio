import { joinRoom, type JsonValue } from 'trystero';
import type {
  HostBroadcast,
  LobbyState,
  MultiplayerRole,
  PeerIntent,
  RoomPlayer,
} from '../types/multiplayer';
import type { Character, Scenario } from '../types/scenario';

export const TRYSTERO_APP_ID = 'voyagescript-p2p-v1';
export const SCENARIO_CHUNK_SIZE = 16384;
export const CONTROLLER_ID_STORAGE_KEY = 'voyagescript_controller_id';

export type ScenarioChunkPacket = Extract<HostBroadcast, { type: 'ScenarioChunk' }>;

export interface P2PTransportAdapter {
  sendIntent: (intent: PeerIntent, targetPeerId?: string) => Promise<void> | void;
  sendBroadcast: (broadcast: HostBroadcast, targetPeerId?: string) => Promise<void> | void;
  onIntent: (handler: (intent: PeerIntent, peerId: string) => void) => () => void;
  onBroadcast: (handler: (broadcast: HostBroadcast, peerId: string) => void) => () => void;
  onPeerJoin: (handler: (peerId: string) => void) => () => void;
  onPeerLeave: (handler: (peerId: string) => void) => () => void;
  onError?: (handler: (error: Error) => void) => () => void;
  getSelfPeerId?: () => Promise<string> | string;
  leave: () => Promise<void> | void;
}

export interface P2PTransportFactoryOptions {
  appId: string;
  roomCode: string;
  role: MultiplayerRole;
  controllerId: string;
  displayName: string;
}

export type P2PTransportFactory = (options: P2PTransportFactoryOptions) => P2PTransportAdapter;

export interface P2PRoomSessionOptions {
  role: MultiplayerRole;
  roomCode: string;
  controllerId: string;
  displayName: string;
  transportFactory?: P2PTransportFactory;
  onIntent?: (intent: PeerIntent, peerId: string) => void;
  onBroadcast?: (broadcast: HostBroadcast, peerId: string) => void;
  onPeerJoin?: (peerId: string) => void;
  onPeerLeave?: (peerId: string) => void;
  onError?: (error: Error) => void;
}

export interface P2PRoomSession {
  role: MultiplayerRole;
  roomCode: string;
  controllerId: string;
  displayName: string;
  sendIntent: (intent: PeerIntent, targetPeerId?: string) => Promise<void>;
  sendBroadcast: (broadcast: HostBroadcast, targetPeerId?: string) => Promise<void>;
  sendScenario: (scenario: Scenario, targetPeerId?: string) => Promise<void>;
  getSelfPeerId: () => Promise<string | null>;
  leave: () => Promise<void>;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function createIdSuffix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function generateRoomCode(length = 6): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const safeLength = Math.max(4, Math.floor(length));
  let code = '';
  for (let i = 0; i < safeLength; i += 1) {
    const idx = Math.floor(Math.random() * alphabet.length);
    code += alphabet[idx];
  }
  return code;
}

export function buildInviteUrl(roomCode: string, baseUrl?: string): string {
  const normalizedCode = roomCode.trim().toUpperCase();
  const fallbackBase =
    typeof window !== 'undefined' && typeof window.location !== 'undefined'
      ? window.location.href
      : 'https://localhost/';
  const url = new URL(baseUrl ?? fallbackBase);
  url.searchParams.set('mode', 'play');
  url.searchParams.set('room', normalizedCode);
  return url.toString();
}

export function parseRoomCodeFromUrl(urlOrSearch?: string): string | null {
  const raw =
    urlOrSearch !== undefined
      ? urlOrSearch
      : typeof window !== 'undefined' && typeof window.location !== 'undefined'
        ? window.location.search
        : '';
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let params: URLSearchParams;
  if (trimmed.includes('://')) {
    try {
      params = new URL(trimmed).searchParams;
    } catch {
      return null;
    }
  } else if (trimmed.includes('?')) {
    const queryPart = trimmed.slice(trimmed.indexOf('?') + 1);
    params = new URLSearchParams(queryPart);
  } else {
    params = new URLSearchParams(trimmed);
  }

  const room = params.get('room')?.trim();
  return room ? room.toUpperCase() : null;
}

export function getOrCreateControllerId(storage?: StorageLike | null): string {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof sessionStorage !== 'undefined'
        ? sessionStorage
        : null;

  if (targetStorage) {
    try {
      const existing = targetStorage.getItem(CONTROLLER_ID_STORAGE_KEY);
      if (existing && existing.trim().length > 0) {
        return existing.trim();
      }
    } catch {
      // Ignore storage read errors in restricted environments.
    }
  }

  const created = `ctrl_${createIdSuffix()}`;
  if (targetStorage) {
    try {
      targetStorage.setItem(CONTROLLER_ID_STORAGE_KEY, created);
    } catch {
      // Ignore storage write errors in restricted environments.
    }
  }
  return created;
}

export function splitScenarioIntoChunks(
  scenario: Scenario,
  transferId = `scn_${createIdSuffix()}`,
  chunkSize = SCENARIO_CHUNK_SIZE,
): ScenarioChunkPacket[] {
  const safeChunkSize = Math.max(256, Math.floor(chunkSize));
  const serialized = JSON.stringify(scenario);
  const total = Math.max(1, Math.ceil(serialized.length / safeChunkSize));
  const packets: ScenarioChunkPacket[] = [];

  for (let index = 0; index < total; index += 1) {
    const start = index * safeChunkSize;
    const chunk = serialized.slice(start, start + safeChunkSize);
    packets.push({
      type: 'ScenarioChunk',
      transferId,
      index,
      total,
      chunk,
    });
  }

  return packets;
}

export interface ScenarioChunkReassembler {
  push: (packet: ScenarioChunkPacket) => Scenario | null;
  clear: (transferId?: string) => void;
}

export function createScenarioChunkReassembler(): ScenarioChunkReassembler {
  const transfers = new Map<
    string,
    {
      total: number;
      parts: (string | undefined)[];
      receivedCount: number;
    }
  >();

  return {
    push(packet: ScenarioChunkPacket): Scenario | null {
      if (
        !Number.isInteger(packet.total) ||
        !Number.isInteger(packet.index) ||
        packet.total <= 0 ||
        packet.index < 0 ||
        packet.index >= packet.total
      ) {
        throw new Error(`Invalid scenario chunk index ${packet.index}/${packet.total}`);
      }

      let entry = transfers.get(packet.transferId);
      if (!entry || entry.total !== packet.total) {
        entry = {
          total: packet.total,
          parts: new Array<string | undefined>(packet.total).fill(undefined),
          receivedCount: 0,
        };
        transfers.set(packet.transferId, entry);
      }

      if (entry.parts[packet.index] === undefined) {
        entry.parts[packet.index] = packet.chunk;
        entry.receivedCount += 1;
      }

      if (entry.receivedCount < entry.total) {
        return null;
      }

      transfers.delete(packet.transferId);
      const serialized = entry.parts.join('');
      return JSON.parse(serialized) as Scenario;
    },

    clear(transferId?: string): void {
      if (transferId !== undefined) {
        transfers.delete(transferId);
      } else {
        transfers.clear();
      }
    },
  };
}

export const createTrysteroTransportAdapter: P2PTransportFactory = (options) => {
  const room = joinRoom({ appId: options.appId }, options.roomCode);
  const intentAction = room.makeAction<JsonValue>('intent');
  const broadcastAction = room.makeAction<JsonValue>('bcast');

  return {
    async sendIntent(intent, targetPeerId) {
      await room.ready;
      await intentAction.send(
        intent as unknown as JsonValue,
        targetPeerId ? { target: targetPeerId } : undefined,
      );
    },
    async sendBroadcast(broadcast, targetPeerId) {
      await room.ready;
      await broadcastAction.send(
        broadcast as unknown as JsonValue,
        targetPeerId ? { target: targetPeerId } : undefined,
      );
    },
    onIntent(handler) {
      return intentAction.onMessage((data, ctx) => {
        handler(data as unknown as PeerIntent, ctx.peerId);
      });
    },
    onBroadcast(handler) {
      return broadcastAction.onMessage((data, ctx) => {
        handler(data as unknown as HostBroadcast, ctx.peerId);
      });
    },
    onPeerJoin(handler) {
      return room.onPeerJoin((ctx) => {
        handler(ctx.peerId);
      });
    },
    onPeerLeave(handler) {
      return room.onPeerLeave((ctx) => {
        handler(ctx.peerId);
      });
    },
    onError(handler) {
      return room.onError((roomError) => {
        handler(new Error(roomError.message));
      });
    },
    async getSelfPeerId() {
      const self = await room.getSelf();
      return self.peerId;
    },
    async leave() {
      await room.leave();
    },
  };
};

export function createP2PRoomSession(options: P2PRoomSessionOptions): P2PRoomSession {
  const factory = options.transportFactory ?? createTrysteroTransportAdapter;
  const adapter = factory({
    appId: TRYSTERO_APP_ID,
    roomCode: options.roomCode,
    role: options.role,
    controllerId: options.controllerId,
    displayName: options.displayName,
  });

  const reassembler = createScenarioChunkReassembler();
  const unsubscribers: Array<() => void> = [];

  unsubscribers.push(
    adapter.onIntent((intent, peerId) => {
      options.onIntent?.(intent, peerId);
    }),
  );

  unsubscribers.push(
    adapter.onBroadcast((broadcast, peerId) => {
      if (broadcast.type === 'ScenarioChunk') {
        try {
          const scenario = reassembler.push(broadcast);
          if (scenario) {
            options.onBroadcast?.({ type: 'ScenarioPayload', scenario }, peerId);
          }
        } catch (err) {
          options.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
        return;
      }
      options.onBroadcast?.(broadcast, peerId);
    }),
  );

  unsubscribers.push(
    adapter.onPeerJoin((peerId) => {
      options.onPeerJoin?.(peerId);
    }),
  );

  unsubscribers.push(
    adapter.onPeerLeave((peerId) => {
      options.onPeerLeave?.(peerId);
    }),
  );

  if (adapter.onError) {
    unsubscribers.push(
      adapter.onError((error) => {
        options.onError?.(error);
      }),
    );
  }

  return {
    role: options.role,
    roomCode: options.roomCode,
    controllerId: options.controllerId,
    displayName: options.displayName,
    async sendIntent(intent, targetPeerId) {
      await adapter.sendIntent(intent, targetPeerId);
    },
    async sendBroadcast(broadcast, targetPeerId) {
      await adapter.sendBroadcast(broadcast, targetPeerId);
    },
    async sendScenario(scenario, targetPeerId) {
      const serializedLength = JSON.stringify(scenario).length;
      if (serializedLength <= SCENARIO_CHUNK_SIZE) {
        await adapter.sendBroadcast({ type: 'ScenarioPayload', scenario }, targetPeerId);
        return;
      }

      const chunks = splitScenarioIntoChunks(scenario);
      for (const packet of chunks) {
        await adapter.sendBroadcast(packet, targetPeerId);
      }
    },
    async getSelfPeerId() {
      if (!adapter.getSelfPeerId) {
        return null;
      }
      return await adapter.getSelfPeerId();
    },
    async leave() {
      reassembler.clear();
      for (const unsub of unsubscribers) {
        unsub();
      }
      unsubscribers.length = 0;
      await adapter.leave();
    },
  };
}

export interface CreateInitialLobbyStateOptions {
  roomCode: string;
  hostPeerId: string;
  hostControllerId: string;
  hostDisplayName: string;
  scenario: Pick<Scenario, 'meta'>;
}

export function createInitialLobbyState(options: CreateInitialLobbyStateOptions): LobbyState {
  const hostPlayer: RoomPlayer = {
    peerId: options.hostPeerId,
    controllerId: options.hostControllerId,
    displayName: options.hostDisplayName.trim() || 'Host',
    isHost: true,
    connected: true,
    claimedHeroId: null,
    joinedAt: new Date().toISOString(),
  };

  return {
    roomCode: options.roomCode.trim().toUpperCase(),
    hostPeerId: options.hostPeerId,
    hostControllerId: options.hostControllerId,
    scenarioId: options.scenario.meta.id,
    scenarioName: options.scenario.meta.name,
    phase: 'lobby',
    players: [hostPlayer],
    heroClaims: {},
  };
}

export interface LobbyIntentResult {
  state: LobbyState;
  accepted: boolean;
  reason?: string;
}

export function applyLobbyIntent(
  state: LobbyState,
  intent: PeerIntent,
  peerId: string,
  availableCharacters: Character[],
): LobbyIntentResult {
  if (intent.type === 'JoinLobbyIntent') {
    const existingIdx = state.players.findIndex((p) => p.controllerId === intent.controllerId);
    if (existingIdx >= 0) {
      if (state.players[existingIdx].isHost && state.players[existingIdx].peerId !== peerId) {
        return { state, accepted: false, reason: 'Cannot rebind the host controllerId from another peer.' };
      }
      const nextPlayers = state.players.map((player, idx) =>
        idx === existingIdx
          ? {
              ...player,
              peerId,
              displayName: intent.displayName.trim() || player.displayName,
              connected: true,
            }
          : player,
      );
      return {
        state: {
          ...state,
          hostPeerId:
            state.players[existingIdx].isHost ? peerId : state.hostPeerId,
          players: nextPlayers,
        },
        accepted: true,
      };
    }

    if (state.phase !== 'lobby') {
      return {
        state,
        accepted: false,
        reason: 'Match is already in progress',
      };
    }

    const newPlayer: RoomPlayer = {
      peerId,
      controllerId: intent.controllerId,
      displayName: intent.displayName.trim() || `Player ${state.players.length + 1}`,
      isHost: intent.controllerId === state.hostControllerId,
      connected: true,
      claimedHeroId: null,
      joinedAt: new Date().toISOString(),
    };

    return {
      state: {
        ...state,
        players: [...state.players, newPlayer],
      },
      accepted: true,
    };
  }

  if (intent.type === 'RequestReconnectSyncIntent') {
    const existingIdx = state.players.findIndex((p) => p.controllerId === intent.controllerId);
    if (existingIdx >= 0 && state.players[existingIdx].isHost && state.players[existingIdx].peerId !== peerId) {
      return { state, accepted: false, reason: 'Cannot rebind the host controllerId from another peer.' };
    }
    if (existingIdx < 0) {
      if (state.phase !== 'lobby') {
        return {
          state,
          accepted: false,
          reason: 'Unknown player controllerId for reconnect',
        };
      }
      const newPlayer: RoomPlayer = {
        peerId,
        controllerId: intent.controllerId,
        displayName: intent.displayName.trim() || `Player ${state.players.length + 1}`,
        isHost: intent.controllerId === state.hostControllerId,
        connected: true,
        claimedHeroId: null,
        joinedAt: new Date().toISOString(),
      };
      return {
        state: {
          ...state,
          players: [...state.players, newPlayer],
        },
        accepted: true,
      };
    }

    const nextPlayers = state.players.map((player, idx) =>
      idx === existingIdx
        ? {
            ...player,
            peerId,
            displayName: intent.displayName.trim() || player.displayName,
            connected: true,
          }
        : player,
    );

    return {
      state: {
        ...state,
        hostPeerId: state.players[existingIdx].isHost ? peerId : state.hostPeerId,
        players: nextPlayers,
      },
      accepted: true,
    };
  }

  if (intent.type === 'ClaimHeroIntent') {
    if (state.phase !== 'lobby') {
      return {
        state,
        accepted: false,
        reason: 'Hero claims are locked once the match has started',
      };
    }

    const playerIdx = state.players.findIndex((p) => p.controllerId === intent.controllerId);
    if (playerIdx < 0) {
      return {
        state,
        accepted: false,
        reason: 'Player has not joined the lobby',
      };
    }

    const player = state.players[playerIdx];
    if (player.peerId !== peerId) {
      return {
        state,
        accepted: false,
        reason: 'Sender peerId does not match controllerId.',
      };
    }
    const nextHeroClaims: Record<string, string> = { ...state.heroClaims };

    if (intent.characterId === null) {
      if (player.claimedHeroId && nextHeroClaims[player.claimedHeroId] === intent.controllerId) {
        delete nextHeroClaims[player.claimedHeroId];
      }
      for (const [heroId, ownerId] of Object.entries(nextHeroClaims)) {
        if (ownerId === intent.controllerId) {
          delete nextHeroClaims[heroId];
        }
      }
      const nextPlayers = state.players.map((p, idx) =>
        idx === playerIdx ? { ...p, claimedHeroId: null } : p,
      );
      return {
        state: {
          ...state,
          players: nextPlayers,
          heroClaims: nextHeroClaims,
        },
        accepted: true,
      };
    }

    const characterExists = availableCharacters.some((c) => c.id === intent.characterId);
    if (!characterExists) {
      return {
        state,
        accepted: false,
        reason: `Unknown character: ${intent.characterId}`,
      };
    }

    const currentOwner = nextHeroClaims[intent.characterId];
    if (currentOwner && currentOwner !== intent.controllerId) {
      return {
        state,
        accepted: false,
        reason: 'Hero is already claimed by another player',
      };
    }

    if (player.claimedHeroId && player.claimedHeroId !== intent.characterId) {
      if (nextHeroClaims[player.claimedHeroId] === intent.controllerId) {
        delete nextHeroClaims[player.claimedHeroId];
      }
    }

    nextHeroClaims[intent.characterId] = intent.controllerId;
    const nextPlayers = state.players.map((p, idx) =>
      idx === playerIdx ? { ...p, claimedHeroId: intent.characterId } : p,
    );

    return {
      state: {
        ...state,
        players: nextPlayers,
        heroClaims: nextHeroClaims,
      },
      accepted: true,
    };
  }

  return {
    state,
    accepted: false,
    reason: `Unsupported lobby intent: ${intent.type}`,
  };
}

export function markLobbyPeerDisconnected(state: LobbyState, peerId: string): LobbyState {
  let changed = false;
  const nextPlayers = state.players.map((player) => {
    if (player.peerId === peerId && player.connected) {
      changed = true;
      return {
        ...player,
        connected: false,
      };
    }
    return player;
  });

  if (!changed) {
    return state;
  }

  return {
    ...state,
    players: nextPlayers,
  };
}

export interface FinalizedLobbyMatch {
  lobbyState: LobbyState;
  claimedHeroes: Array<Character & { controllerId: string }>;
  benchedHeroIds: string[];
}

export function finalizeLobbyStart(state: LobbyState, scenario: Scenario): FinalizedLobbyMatch {
  const claimedHeroes: Array<Character & { controllerId: string }> = [];
  const benchedHeroIds: string[] = [];

  for (const character of scenario.characters) {
    const controllerId = state.heroClaims[character.id];
    if (controllerId) {
      claimedHeroes.push({
        ...character,
        controllerId,
      });
    } else {
      benchedHeroIds.push(character.id);
    }
  }

  return {
    lobbyState: {
      ...state,
      phase: 'playing',
    },
    claimedHeroes,
    benchedHeroIds,
  };
}
