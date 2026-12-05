import type {
  HostBroadcast,
  LobbyState,
  PeerIntent,
  RoomPlayer,
  WorldSnapshot,
} from '../../../src/types/multiplayer';
import type { Scenario } from '../../../src/types/scenario';

export const SCENARIO_CHUNK_SIZE_BYTES = 16 * 1024;

export function generateInviteLink(baseUrl: string, roomCode: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('mode', 'play');
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export function parseInviteLink(rawUrl: string): { mode: string | null; roomCode: string | null } {
  const url = new URL(rawUrl);
  return {
    mode: url.searchParams.get('mode'),
    roomCode: url.searchParams.get('room'),
  };
}

export function chunkScenarioForTransfer(
  scenario: Scenario,
  transferId: string,
  chunkSize = SCENARIO_CHUNK_SIZE_BYTES
): Array<Extract<HostBroadcast, { type: 'ScenarioChunk' }>> {
  const json = JSON.stringify(scenario);
  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += chunkSize) {
    chunks.push(json.slice(i, i + chunkSize));
  }
  const total = Math.max(1, chunks.length);
  return (chunks.length > 0 ? chunks : ['{}']).map((chunk, index) => ({
    type: 'ScenarioChunk',
    transferId,
    index,
    total,
    chunk,
  }));
}

export class ScenarioChunkAssembler {
  private buffers = new Map<string, { total: number; parts: Map<number, string> }>();

  pushChunk(msg: Extract<HostBroadcast, { type: 'ScenarioChunk' }>): Scenario | null {
    let entry = this.buffers.get(msg.transferId);
    if (!entry) {
      entry = { total: msg.total, parts: new Map() };
      this.buffers.set(msg.transferId, entry);
    }
    entry.parts.set(msg.index, msg.chunk);
    if (entry.parts.size < entry.total) {
      return null;
    }
    const ordered: string[] = [];
    for (let i = 0; i < entry.total; i++) {
      const part = entry.parts.get(i);
      if (part === undefined) return null;
      ordered.push(part);
    }
    this.buffers.delete(msg.transferId);
    return JSON.parse(ordered.join('')) as Scenario;
  }
}

export class SessionStorageControllerStore {
  private store = new Map<string, string>();

  getOrCreateControllerId(roomCode: string, fallbackId: string): string {
    const key = `vs_controller_${roomCode}`;
    const existing = this.store.get(key);
    if (existing) return existing;
    this.store.set(key, fallbackId);
    return fallbackId;
  }

  getControllerId(roomCode: string): string | null {
    return this.store.get(`vs_controller_${roomCode}`) ?? null;
  }
}

export interface P2PRoomOptions {
  roomCode: string;
  hostPeerId: string;
  hostControllerId: string;
  hostDisplayName: string;
  scenario: Scenario;
}

export class P2PRoomRelay {
  public lobby: LobbyState;
  public scenario: Scenario;
  public broadcastLog: HostBroadcast[] = [];
  public peerInboxes = new Map<string, HostBroadcast[]>();
  private intentHandlers: Array<(intent: PeerIntent) => void> = [];

  constructor(options: P2PRoomOptions) {
    this.scenario = structuredClone(options.scenario);
    const hostPlayer: RoomPlayer = {
      peerId: options.hostPeerId,
      controllerId: options.hostControllerId,
      displayName: options.hostDisplayName,
      isHost: true,
      connected: true,
      claimedHeroId: null,
      joinedAt: new Date(0).toISOString(),
    };
    this.lobby = {
      roomCode: options.roomCode,
      hostPeerId: options.hostPeerId,
      hostControllerId: options.hostControllerId,
      scenarioId: options.scenario.meta.id,
      scenarioName: options.scenario.meta.name,
      phase: 'lobby',
      players: [hostPlayer],
      heroClaims: {},
    };
    this.peerInboxes.set(options.hostControllerId, []);
  }

  onIntent(handler: (intent: PeerIntent) => void): void {
    this.intentHandlers.push(handler);
  }

  connectPeer(
    peerId: string,
    controllerId: string,
    displayName: string
  ): { reconnected: boolean; claimedHeroId: string | null } {
    const existing = this.lobby.players.find((p) => p.controllerId === controllerId);
    if (existing) {
      existing.peerId = peerId;
      existing.connected = true;
      existing.displayName = displayName;
      if (!this.peerInboxes.has(controllerId)) {
        this.peerInboxes.set(controllerId, []);
      }
      this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
      return { reconnected: true, claimedHeroId: existing.claimedHeroId };
    }

    const player: RoomPlayer = {
      peerId,
      controllerId,
      displayName,
      isHost: false,
      connected: true,
      claimedHeroId: null,
      joinedAt: new Date(this.lobby.players.length * 1000).toISOString(),
    };
    this.lobby.players.push(player);
    this.peerInboxes.set(controllerId, []);
    this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
    return { reconnected: false, claimedHeroId: null };
  }

  disconnectPeer(controllerId: string): void {
    const player = this.lobby.players.find((p) => p.controllerId === controllerId);
    if (player) {
      player.connected = false;
      this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
    }
  }

  submitIntent(intent: PeerIntent, senderPeerId?: string): { accepted: boolean; reason?: string } {
    for (const h of this.intentHandlers) h(intent);

    switch (intent.type) {
      case 'JoinLobbyIntent': {
        const existing = this.lobby.players.find((p) => p.controllerId === intent.controllerId);
        if (!existing && this.lobby.phase !== 'lobby') {
          return this.reject(intent.controllerId, 'Match is already in progress');
        }
        this.connectPeer(
          senderPeerId ?? existing?.peerId ?? `peer_${intent.controllerId}`,
          intent.controllerId,
          intent.displayName
        );
        return { accepted: true };
      }

      case 'ClaimHeroIntent': {
        const player = this.lobby.players.find((p) => p.controllerId === intent.controllerId);
        if (!player) {
          return this.reject(intent.controllerId, 'Player not in lobby');
        }
        if (senderPeerId !== undefined && player.peerId !== senderPeerId) {
          return this.reject(
            intent.controllerId,
            `Sender peerId ${senderPeerId} does not match controllerId ${intent.controllerId}`
          );
        }
        if (this.lobby.phase !== 'lobby') {
          return this.reject(intent.controllerId, 'Cannot claim hero after match started');
        }

        if (intent.characterId === null) {
          if (player.claimedHeroId) {
            delete this.lobby.heroClaims[player.claimedHeroId];
            player.claimedHeroId = null;
          }
          this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
          return { accepted: true };
        }

        const heroExists = this.scenario.characters.some((c) => c.id === intent.characterId);
        if (!heroExists) {
          return this.reject(intent.controllerId, `Unknown hero ${intent.characterId}`);
        }

        const currentOwner = this.lobby.heroClaims[intent.characterId];
        if (currentOwner && currentOwner !== intent.controllerId) {
          return this.reject(intent.controllerId, `Hero ${intent.characterId} already claimed`);
        }

        // Release previous claim (1 hero per player)
        if (player.claimedHeroId && player.claimedHeroId !== intent.characterId) {
          delete this.lobby.heroClaims[player.claimedHeroId];
        }

        player.claimedHeroId = intent.characterId;
        this.lobby.heroClaims[intent.characterId] = intent.controllerId;
        this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
        return { accepted: true };
      }

      case 'MoveIntent':
      case 'FreeRoamInteractIntent': {
        if (intent.controllerId !== 'local') {
          if (this.lobby.phase !== 'playing') {
            return this.reject(intent.controllerId, 'Match has not started');
          }
          const player = this.lobby.players.find((p) => p.controllerId === intent.controllerId);
          if (senderPeerId !== undefined && (!player || player.peerId !== senderPeerId)) {
            return this.reject(
              intent.controllerId,
              `Sender peerId ${senderPeerId} does not match controllerId ${intent.controllerId}`
            );
          }
        }
        const owner = this.lobby.heroClaims[intent.heroId];
        if (intent.controllerId !== 'local' && owner !== intent.controllerId) {
          return this.reject(intent.controllerId, `Controller ${intent.controllerId} does not own hero ${intent.heroId}`);
        }
        return { accepted: true };
      }

      case 'CombatActionIntent': {
        if (intent.controllerId !== 'local') {
          if (this.lobby.phase !== 'playing') {
            return this.reject(intent.controllerId, 'Match has not started');
          }
          const player = this.lobby.players.find((p) => p.controllerId === intent.controllerId);
          if (senderPeerId !== undefined && (!player || player.peerId !== senderPeerId)) {
            return this.reject(
              intent.controllerId,
              `Sender peerId ${senderPeerId} does not match controllerId ${intent.controllerId}`
            );
          }
        }
        const owner = this.lobby.heroClaims[intent.actorInstanceId];
        if (intent.controllerId !== 'local' && owner !== intent.controllerId) {
          return this.reject(
            intent.controllerId,
            `Controller ${intent.controllerId} does not control actor ${intent.actorInstanceId}`
          );
        }
        return { accepted: true };
      }

      case 'RequestReconnectSyncIntent': {
        const existing = this.lobby.players.find((p) => p.controllerId === intent.controllerId);
        if (!existing && this.lobby.phase !== 'lobby') {
          return this.reject(intent.controllerId, 'Unknown player controllerId for reconnect');
        }
        this.connectPeer(
          senderPeerId ?? existing?.peerId ?? `peer_${intent.controllerId}`,
          intent.controllerId,
          intent.displayName
        );
        return { accepted: true };
      }
    }
  }

  startMatch(transferId = 'tr_start'): {
    activeHeroIds: string[];
    benchedHeroIds: string[];
    chunkBroadcasts: Array<Extract<HostBroadcast, { type: 'ScenarioChunk' }>>;
    usedFastPath: boolean;
  } {
    const claimedCount = Object.keys(this.lobby.heroClaims).length;
    if (claimedCount === 0) {
      throw new Error('Cannot start match with 0 claimed heroes');
    }

    this.lobby.phase = 'playing';
    const activeHeroIds = this.scenario.characters
      .map((c) => c.id)
      .filter((id) => Boolean(this.lobby.heroClaims[id]));
    const benchedHeroIds = this.scenario.characters
      .map((c) => c.id)
      .filter((id) => !this.lobby.heroClaims[id]);

    const serializedLength = JSON.stringify(this.scenario).length;
    let chunkBroadcasts: Array<Extract<HostBroadcast, { type: 'ScenarioChunk' }>> = [];
    const usedFastPath = serializedLength <= SCENARIO_CHUNK_SIZE_BYTES;

    if (usedFastPath) {
      this.emitBroadcast({ type: 'ScenarioPayload', scenario: structuredClone(this.scenario) });
    } else {
      chunkBroadcasts = chunkScenarioForTransfer(this.scenario, transferId);
      for (const chunk of chunkBroadcasts) {
        this.emitBroadcast(chunk);
      }
    }

    this.emitBroadcast({ type: 'LobbySnapshot', lobby: structuredClone(this.lobby) });
    return { activeHeroIds, benchedHeroIds, chunkBroadcasts, usedFastPath };
  }

  broadcastSnapshot(snapshot: WorldSnapshot): void {
    this.emitBroadcast({ type: 'WorldSnapshot', snapshot: structuredClone(snapshot) });
  }

  private reject(targetControllerId: string, reason: string): { accepted: false; reason: string } {
    const msg: HostBroadcast = { type: 'IntentRejected', targetControllerId, reason };
    this.broadcastLog.push(msg);
    const inbox = this.peerInboxes.get(targetControllerId);
    if (inbox) inbox.push(msg);
    return { accepted: false, reason };
  }

  private emitBroadcast(msg: HostBroadcast): void {
    this.broadcastLog.push(msg);
    for (const [ctrlId, inbox] of this.peerInboxes.entries()) {
      const player = this.lobby.players.find((p) => p.controllerId === ctrlId);
      if (player && player.connected) {
        inbox.push(structuredClone(msg));
      }
    }
  }
}
