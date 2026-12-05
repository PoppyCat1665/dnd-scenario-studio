import type {
  Chest,
  CombatantState,
  CustomTerrainDef,
  Enemy,
  LootItem,
  ScenarioMap,
  SkillAttackType,
  TerrainType,
  VariableState,
} from './scenario';
import type { RollMode } from '../engine/dice';

export type AiDmProvider = 'gemini' | 'deepseek' | 'openai_compatible' | 'ollama';

export type AiDmTonePreset = 'story' | 'neutral' | 'brutal_osr';

export type AiDmReasoningTier = 'low' | 'medium' | 'high';

export interface AiDmConfig {
  provider: AiDmProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
  tonePreset: AiDmTonePreset;
  reasoningTier: AiDmReasoningTier;
}

export type HybridStatKey =
  | 'might_atk'
  | 'agility_ac'
  | 'arcana_mana'
  | 'resolve_sp'
  | 'general_level';

export interface DmWorldNote {
  id: string;
  mapId: string;
  locationHint: string;
  oracleRolls: [number, number];
  oracleTotal: number;
  oracleGuide: string;
  truth: string;
  createdAt: string;
}

export interface FloorItem {
  id: string;
  mapId: string;
  x: number;
  y: number;
  item: LootItem;
  quantity: number;
}

export interface AiDmStep1Response {
  plausible: boolean;
  rejectionReason?: string;
  newWorldNote?: {
    locationHint: string;
    truth: string;
  };
  checkType: 'dice_d20' | 'coin_flip' | 'none';
  stat: HybridStatKey;
  dc?: number;
  rollMode?: RollMode;
  coinBaseChancePct?: number;
  stakesSummary: string;
  failDamageFormula?: string;
  failTarget?: 'actor' | 'random_ally' | 'all_allies';
  potentialStatuses?: string[];
}

export type AiDmMutation =
  | {
      type: 'MODIFY_ENTITY_HP';
      targetKind: 'hero' | 'enemy';
      targetId?: string;
      targetName?: string;
      delta?: number;
      damageFormula?: string;
      healFormula?: string;
      reason?: string;
    }
  | {
      type: 'ADD_STATUS';
      targetKind: 'hero' | 'enemy';
      targetId?: string;
      targetName?: string;
      statusName: string;
      stacks?: number;
      turns?: number;
      acDelta?: number;
      atkDelta?: number;
      skipTurns?: number;
    }
  | {
      type: 'TRANSFER_ITEM';
      mode: 'drop_to_floor' | 'give_to_party' | 'take_from_party' | 'pickup_floor';
      itemName: string;
      quantity?: number;
      mapId?: string;
      x?: number;
      y?: number;
      itemDef?: Partial<LootItem>;
    }
  | {
      type: 'UPDATE_MAP_TILE';
      mapId?: string;
      x: number;
      y: number;
      terrain: TerrainType;
      customTerrainDef?: Partial<CustomTerrainDef>;
    }
  | {
      type: 'SPAWN_ENTITY';
      mapId?: string;
      x: number;
      y: number;
      name: string;
      tier: Enemy['tier'];
      level: number;
      description?: string;
      roamMode?: 'stationary' | 'wander_chase';
      ambushable?: boolean;
      startCombatImmediately?: boolean;
      customSkills?: Array<{
        name: string;
        description?: string;
        attackType?: SkillAttackType;
      }>;
    }
  | {
      type: 'SPAWN_CHEST';
      mapId?: string;
      x: number;
      y: number;
      name: string;
      description?: string;
      locked?: boolean;
      lockDc?: number;
      level?: number;
      tier?: Enemy['tier'];
      items?: Array<Partial<LootItem>>;
    }
  | {
      type: 'CREATE_CONNECTED_MAP';
      newMapId?: string;
      name: string;
      width?: number;
      height?: number;
      baseTerrain?: TerrainType;
      borderTerrain?: TerrainType;
      bgmId?: string;
      portalFromX?: number;
      portalFromY?: number;
      portalLabel?: string;
      returnPortalLabel?: string;
      enterImmediately?: boolean;
      tilePatches?: Array<{ x: number; y: number; terrain: TerrainType }>;
    }
  | {
      type: 'PLAY_AUDIO';
      soundId: string;
      volume?: number;
      asBgm?: boolean;
    }
  | {
      type: 'UNLOCK_DOOR';
      mapId?: string;
      placementId?: string;
      doorName?: string;
      x?: number;
      y?: number;
    };

export interface AiDmStep2Response {
  narration: string;
  newWorldNote?: {
    locationHint: string;
    truth: string;
  };
  mutations: AiDmMutation[];
  startCombatWithPlacementId?: string;
  consumeCombatTurn?: boolean;
}

export interface AiDmCheckOutcome {
  checkType: 'dice_d20' | 'coin_flip' | 'none';
  stat: HybridStatKey;
  statLabel: string;
  statWeightDelta: number;
  rolls?: number[];
  altRolls?: number[];
  total?: number;
  dc?: number;
  rollMode?: RollMode;
  isNat20?: boolean;
  isNat1?: boolean;
  coinResult?: 'Heads' | 'Tails';
  coinBaseChancePct?: number;
  weightedPct?: number;
  success: boolean;
  failDamageRolled?: number;
  failDamageNotation?: string;
}

export interface AiDmChatMessage {
  id: string;
  role: 'player' | 'dm' | 'system';
  actorName?: string;
  text: string;
  createdAt: string;
  checkOutcome?: AiDmCheckOutcome;
  mutationLogs?: string[];
}

export interface AiDmSessionData {
  liveMaps: ScenarioMap[];
  liveEnemiesCatalog: Enemy[];
  liveChests: Chest[];
  liveCustomTerrains: CustomTerrainDef[];
  floorItems: FloorItem[];
  dmWorldNotes: DmWorldNote[];
  rollingSummary: string;
  lastSummarizedIndex: number;
  messages: AiDmChatMessage[];
}

export interface AiLiveEnemyInstance {
  id: string;
  x: number;
  y: number;
  enemyIds: string[];
  label: string;
  ambushable: boolean;
  roamMode: 'stationary' | 'wander_chase';
  chasing: boolean;
  facing: 'N' | 'S' | 'E' | 'W';
  preCombatHpDelta?: number;
  preCombatStatuses?: Array<{
    statusName: string;
    stacks: number;
    turns?: number;
    acDelta?: number;
    atkDelta?: number;
    skipTurns?: number;
  }>;
}

export interface AiWorldSnapshot {
  id: string;
  label: string;
  createdAt: string;
  liveMaps: ScenarioMap[];
  liveEnemiesCatalog: Enemy[];
  liveChests: Chest[];
  liveCustomTerrains: CustomTerrainDef[];
  liveEnemies: AiLiveEnemyInstance[];
  floorItems: FloorItem[];
  currentMapId: string;
  partyPos: { x: number; y: number };
  playerFacing: 'N' | 'S' | 'E' | 'W';
  heroes: CombatantState[];
  combatants: CombatantState[];
  turnIndex: number;
  globalVars: Record<string, VariableState>;
  openedChestIds: string[];
  resolvedEventIds: string[];
  defeatedPlacementIds: string[];
  unlockedDoorIds: string[];
  equippedGear: Record<string, { weapon?: LootItem; armor?: LootItem }>;
  partyGold: number;
  inventory: Array<{ item: LootItem; quantity: number }>;
  dmWorldNotes: DmWorldNote[];
}
