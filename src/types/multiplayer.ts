import type { AiDmChatMessage, AiLiveEnemyInstance, DmWorldNote, FloorItem } from './aiDm';
import type {
  AwardedItem,
  Chest,
  CombatantState,
  CombatEncounter,
  CustomTerrainDef,
  Enemy,
  FacingDir,
  HeroWorldState,
  LootItem,
  Scenario,
  ScenarioMap,
  SessionLogEntry,
  VariableState,
} from './scenario';

export type MultiplayerRole = 'singleplayer' | 'host' | 'peer';
export type LobbyPhase = 'lobby' | 'playing';

export interface RoomPlayer {
  peerId: string;
  controllerId: string;
  displayName: string;
  isHost: boolean;
  connected: boolean;
  claimedHeroId: string | null;
  joinedAt: string;
}

export interface LobbyState {
  roomCode: string;
  hostPeerId: string;
  hostControllerId: string;
  scenarioId: string;
  scenarioName: string;
  phase: LobbyPhase;
  players: RoomPlayer[];
  heroClaims: Record<string, string>;
}

// --- Peer -> Host Intents ---
export type PeerIntent =
  | {
      type: 'JoinLobbyIntent';
      controllerId: string;
      displayName: string;
    }
  | {
      type: 'ClaimHeroIntent';
      controllerId: string;
      characterId: string | null;
    }
  | {
      type: 'MoveIntent';
      controllerId: string;
      heroId: string;
      mapId: string;
      x: number;
      y: number;
      facing: FacingDir;
    }
  | {
      type: 'CombatActionIntent';
      controllerId: string;
      encounterId: string;
      actorInstanceId: string;
      action:
        | { kind: 'skill'; skillId: string; targetInstanceId?: string }
        | { kind: 'item'; itemId: string; targetInstanceId?: string }
        | { kind: 'equip'; itemId: string; heroInstanceId: string }
        | { kind: 'luck_strike' };
    }
  | {
      type: 'FreeRoamInteractIntent';
      controllerId: string;
      heroId: string;
      interactKind: 'chest' | 'door' | 'portal' | 'event_choice' | 'savepoint' | 'shop_buy' | 'ai_dm_prompt';
      placementId?: string;
      choiceId?: string;
      shopItemId?: string;
      promptText?: string;
    }
  | {
      type: 'RequestReconnectSyncIntent';
      controllerId: string;
      displayName: string;
    };

// --- Host -> Peer Broadcasts ---
export interface AmbushEventPayload {
  id: string;
  encounterId: string;
  heroId: string;
  heroName: string;
  targetEnemyId: string;
  targetEnemyName: string;
  coinResult: 'Heads' | 'Tails';
  headsChancePct: number;
  ambushTriggered: boolean;
  logs: string[];
}

export interface WorldSnapshot {
  seq: number;
  timestamp: number;
  currentMapId: string;
  heroWorlds: Record<string, HeroWorldState>;
  heroes: CombatantState[];
  liveEnemies: AiLiveEnemyInstance[];
  encounters: Record<string, CombatEncounter>;
  globalVars: Record<string, VariableState>;
  partyGold: number;
  inventory: AwardedItem[];
  equippedGear: Record<string, { weapon?: LootItem; armor?: LootItem }>;
  openedChestIds: string[];
  resolvedEventIds: string[];
  defeatedPlacementIds: string[];
  unlockedDoorIds: string[];
  floorItems: FloorItem[];
  liveMaps?: ScenarioMap[];
  liveEnemiesCatalog?: Enemy[];
  liveChests?: Chest[];
  liveCustomTerrains?: CustomTerrainDef[];
  logs: SessionLogEntry[];
  aiMessages?: AiDmChatMessage[];
  dmWorldNotes?: DmWorldNote[];
  ambushEvent?: AmbushEventPayload | null;
  banner?: string | null;
}

export type HostBroadcast =
  | { type: 'LobbySnapshot'; lobby: LobbyState }
  | {
      type: 'ScenarioChunk';
      transferId: string;
      index: number;
      total: number;
      chunk: string;
    }
  | { type: 'ScenarioPayload'; scenario: Scenario }
  | { type: 'WorldSnapshot'; snapshot: WorldSnapshot }
  | { type: 'IntentRejected'; targetControllerId: string; reason: string };
