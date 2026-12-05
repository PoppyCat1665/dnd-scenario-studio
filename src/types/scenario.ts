import type { AiDmSessionData } from './aiDm';

export type BuiltinTargetScope =
  | 'target'
  | 'self'
  | 'all_monsters'
  | 'all_heroes'
  | 'ran_monster'
  | 'ran_hero'
  | 'ran_all';

export type TargetScope = BuiltinTargetScope | (string & {});

export type StatKey = 'ac' | 'atk';

export type TerrainType = 'grass' | 'stone' | 'wall' | 'water' | 'lava' | 'door' | 'trap' | (string & {});

export interface MediaAsset {
  id: string;
  name: string;
  kind: 'texture' | 'audio' | 'sfx' | 'music';
  mimeType: string;
  dataUrl: string;
  createdAt: string;
}

export interface CustomTerrainDef {
  id: string;
  name: string;
  color: string;
  textureId?: string;
  passable: boolean;
  passableCondition?: ConditionExpr;
  blocksSight?: boolean;
  speedMultiplier?: number;
  damageOnTouch?: number;
  touchCooldownSec?: number;
  onTouchSoundId?: string;
  onTouchBlocks?: EffectBlock[];
}

export type DoorCondition =
  | { kind: 'has_item'; itemName: string; minQty?: number; consumeKey?: boolean }
  | { kind: 'enemy_defeated'; placementId: string }
  | { kind: 'event_resolved'; placementId: string }
  | { kind: 'global_var'; varName: string; field?: string; op: CompareOp; value: number };

export interface ShopItem {
  id: string;
  price: number;
  item: LootItem;
}

export interface MapPlacement {
  id: string;
  kind: 'hero' | 'enemy' | 'chest' | 'portal' | 'event' | 'door' | 'shop' | 'spawn_zone' | 'savepoint';
  refId: string;
  enemyIds?: string[];
  ambushable?: boolean;
  roamMode?: 'stationary' | 'wander_chase';
  aggroRadius?: number;
  battleBgmId?: string;
  spawnRadius?: number;
  spawnCount?: number;
  minPlayerDist?: number;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  label?: string;
  eventTitle?: string;
  eventNarrative?: string;
  eventChoices?: SceneChoice[];
  doorCondition?: DoorCondition;
  shopName?: string;
  shopItems?: ShopItem[];
}

export interface ScenarioMap {
  id: string;
  name: string;
  width: number;
  height: number;
  bgmId?: string;
  tiles: TerrainType[];
  placements: MapPlacement[];
}

export interface VariableDef {
  id: string;
  name: string;
  scope: 'global' | 'local';
  mode: 'single' | 'dict';
  initialValue?: number;
  initialDict?: Record<string, number>;
  description?: string;
}

export interface VariableState {
  mode: 'single' | 'dict';
  value: number;
  dict: Record<string, number>;
}

export type VarSubject = 'global' | 'actor' | 'target' | (string & {});
export type UnitSubject = 'actor' | 'target' | (string & {});
export type VarField = string;
export type CompareOp = '>=' | '>' | '<=' | '<' | '==';

export type ConditionExpr =
  | { kind: 'hp_below_pct'; subject: UnitSubject; percent: number }
  | { kind: 'hp_above_pct'; subject: UnitSubject; percent: number }
  | { kind: 'is_hero'; subject: UnitSubject }
  | { kind: 'is_monster'; subject: UnitSubject }
  | { kind: 'coin_toss'; expected: 'Heads' | 'Tails' }
  | { kind: 'dice_gte'; sides: number; threshold: number }
  | {
      kind: 'var_cmp';
      subject: VarSubject;
      varName: string;
      field: VarField;
      op: CompareOp;
      value: number;
    }
  | { kind: 'has_item'; itemName: string; minQty: number };

export interface ElifBranch {
  id: string;
  condition: ConditionExpr;
  blocks: EffectBlock[];
}

export type EffectBlock =
  | { id: string; type: 'target_var'; varName: string; scope: TargetScope }
  | { id: string; type: 'damage'; min: number; max: number; formula?: string; scope: TargetScope }
  | { id: string; type: 'heal'; min: number; max: number; formula?: string; scope: TargetScope }
  | { id: string; type: 'heal_sp'; min: number; max: number; formula?: string; scope: TargetScope }
  | { id: string; type: 'heal_mana'; min: number; max: number; formula?: string; scope: TargetScope }
  | { id: string; type: 'shield'; min: number; max: number; formula?: string; scope: TargetScope }
  | { id: string; type: 'buff'; stat: StatKey; amount: number; turns: number; scope: TargetScope }
  | {
      id: string;
      type: 'skip_turn';
      turns: number;
      scope: TargetScope;
      stackVar?: string;
      stackScope?: 'local' | 'global';
      stackCost?: number;
    }
  | {
      id: string;
      type: 'var_mod';
      varScope: 'global' | 'local';
      varName: string;
      op: 'add' | 'set';
      amount: number;
      targetScope: TargetScope;
    }
  | {
      id: string;
      type: 'dict_mod';
      varScope: 'global' | 'local';
      varName: string;
      dictKey: string;
      op: 'add' | 'set';
      amount: number;
      targetScope: TargetScope;
    }
  | {
      id: string;
      type: 'var_damage';
      varScope: 'global' | 'local';
      varName: string;
      field: VarField;
      targetScope: TargetScope;
    }
  | {
      id: string;
      type: 'coin_flip';
      coins: number;
      headsChanceFormula: string;
      onHeads: EffectBlock[];
      onTails: EffectBlock[];
    }
  | {
      id: string;
      type: 'item_mod';
      op: 'give' | 'take';
      itemName: string;
      quantity: number;
    }
  | {
      id: string;
      type: 'gold_mod';
      op: 'give' | 'take';
      amount: number;
    }
  | {
      id: string;
      type: 'cure';
      varName: string;
      scope: TargetScope;
    }
  | {
      id: string;
      type: 'revive';
      hp: number;
      scope: TargetScope;
    }
  | { id: string; type: 'repeat'; times: number; children: EffectBlock[] }
  | {
      id: string;
      type: 'if';
      condition: ConditionExpr;
      thenBlocks: EffectBlock[];
      elifBranches?: ElifBranch[];
      elseBlocks: EffectBlock[];
    }
  | { id: string; type: 'play_sound'; soundId: string; volume?: number }
  | { id: string; type: 'log'; message: string };

export type SkillAttackType = 'melee' | 'ranged' | 'magic' | 'support';

export type SkillTarget =
  | 'single_monster'
  | 'random_monster'
  | 'all_monsters'
  | 'self'
  | 'single_hero'
  | 'random_hero'
  | 'all_heroes'
  | 'random_all';

export interface Skill {
  id: string;
  name: string;
  description: string;
  target: SkillTarget;
  attackType?: SkillAttackType;
  spCost?: number;
  manaCost?: number;
  cooldownTurns?: number;
  blocks: EffectBlock[];
}

export interface Character {
  id: string;
  name: string;
  role: string;
  level: number;
  xp?: number;
  maxHp: number;
  maxSp?: number;
  spRegen?: number;
  maxMana?: number;
  ac: number;
  backstory: string;
  skills: Skill[];
  onTurnStart?: EffectBlock[];
  onTurnEnd?: EffectBlock[];
  onCombatStart?: EffectBlock[];
  onCombatEnd?: EffectBlock[];
  onCombatEnter?: EffectBlock[];
  onAmbush?: EffectBlock[];
}

export interface Enemy {
  id: string;
  name: string;
  tier: 'minion' | 'standard' | 'elite' | 'boss';
  level?: number;
  xpReward?: number;
  goldReward?: number;
  lootDrops?: LootItem[];
  encounterBehavior?: 'ambushable' | 'direct_fight';
  maxHp: number;
  maxSp?: number;
  spRegen?: number;
  maxMana?: number;
  ac: number;
  initiativeBonus: number;
  description: string;
  combatSkills: Skill[];
  onTurnStart?: EffectBlock[];
  onTurnEnd?: EffectBlock[];
  onCombatStart?: EffectBlock[];
  onCombatEnd?: EffectBlock[];
}

export type ItemType = 'weapon' | 'armor' | 'consumable' | 'treasure' | 'quest';
export type ItemRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface LootItem {
  id: string;
  name: string;
  type: ItemType;
  rarity: ItemRarity;
  description: string;
  quantityMin: number;
  quantityMax: number;
  dropChance: number;
  atkBonus?: number;
  acBonus?: number;
  useBlocks?: EffectBlock[];
}

export interface Chest {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  lockDc?: number;
  goldRange: { min: number; max: number };
  items: LootItem[];
}

export interface SceneChoice {
  id: string;
  label: string;
  checkType: 'none' | 'dice_d20' | 'coin_toss';
  dc?: number;
  expectedCoin?: 'Heads' | 'Tails';
  successText: string;
  failText?: string;
  nextSceneId: string;
  failSceneId?: string;
  successMapId?: string;
  successX?: number;
  successY?: number;
  failEnemyIds?: string[];
  combatEnemyIds?: string[];
}

export interface SceneNode {
  id: string;
  title: string;
  location: string;
  narrative: string;
  enemyIds: string[];
  chestId?: string;
  choices: SceneChoice[];
}

export interface ScenarioMeta {
  id: string;
  name: string;
  author: string;
  version: string;
  summary: string;
}

export interface ScenarioRules {
  coinHeadsFormula: string; // e.g. "50" or "50 + SP * 2"
  trapDc: number;
  trapDamageFormula: string; // e.g. "4" or "3 + Doom"
  turnOrderMode: 'initiative' | 'level' | 'fixed';
  critMin: number; // e.g. 20
  fumbleMax: number; // e.g. 1
  customDiceSides: number[]; // e.g. [4, 6, 8, 10, 12, 20, 100]
  xpToNextLevelFormula?: string; // e.g. "level * 100"
  hpPerLevelFormula?: string; // e.g. "8"
  dmgPerLevelFormula?: string; // e.g. "level * 2"
  directionalAmbushEnabled?: boolean; // default true: facing, sight cones, directional advantage
  enemySightConeEnabled?: boolean; // default true: require 90° forward sight cone before chasing
  enemySightRange?: number; // default 7 tiles
  aggroRadius?: number; // default e.g. 2.5 tiles (proximity pull radius at combat start)
  backstabCheckMode?: 'd20' | 'coin'; // default 'd20'
  backstabSuccessMin?: number; // default 12 (on d20 -> Hero Ambush)
  backstabFumbleMax?: number; // default 1 (on d20 -> Enemy Advantage)
  backstabCoinHeadsPct?: number; // default 85 (when backstabCheckMode === 'coin')
  battleBgmId?: string;
  exploreBgmId?: string;
  advantageBgmId?: string;
  disadvantageBgmId?: string;
  bossBgmId?: string;
  audioOverrides?: Record<string, string>;
}

export interface Scenario {
  meta: ScenarioMeta;
  worldMarkdown: string;
  characters: Character[];
  enemies: Enemy[];
  chests: Chest[];
  scenes?: SceneNode[];
  map?: ScenarioMap;
  maps?: ScenarioMap[];
  customTerrains?: CustomTerrainDef[];
  mediaPool?: MediaAsset[];
  variables?: VariableDef[];
  rules?: ScenarioRules;
  globalTurnStart?: EffectBlock[];
  globalTurnEnd?: EffectBlock[];
  globalCombatStart?: EffectBlock[];
  globalCombatEnd?: EffectBlock[];
}

export interface CombatantBuff {
  stat: StatKey;
  amount: number;
  turnsRemaining: number;
}

export interface CombatantState {
  instanceId: string;
  sourceId: string;
  kind: 'character' | 'enemy';
  name: string;
  level?: number;
  xp?: number;
  atkBonus?: number;
  maxHp: number;
  currentHp: number;
  maxSp?: number;
  currentSp?: number;
  spRegen?: number;
  maxMana?: number;
  currentMana?: number;
  shield: number;
  skipTurns?: number;
  ac: number;
  initiative: number;
  buffs: CombatantBuff[];
  skills: Skill[];
  onTurnStart?: EffectBlock[];
  onTurnEnd?: EffectBlock[];
  onCombatStart?: EffectBlock[];
  onCombatEnd?: EffectBlock[];
  onCombatEnter?: EffectBlock[];
  onAmbush?: EffectBlock[];
  controllerId?: string;
  encounterId?: string | null;
  localVars?: Record<string, VariableState>;
}

export interface AwardedItem {
  item: LootItem;
  quantity: number;
}

export interface SessionLogEntry {
  id: string;
  timestamp: string;
  category: 'auto_skill' | 'dice_luck' | 'coin_toss' | 'loot_chest' | 'item_use' | 'system';
  title: string;
  details: string[];
}

export interface VoyageScriptSave {
  format: 'voyagescript-save';
  version: number;
  savedAt: string;
  scenarioId: string;
  scenarioName: string;
  currentMapId: string;
  playerPos: { x: number; y: number };
  playerFacing: 'N' | 'S' | 'E' | 'W';
  heroes: CombatantState[];
  globalVars: Record<string, VariableState>;
  openedChestIds: string[];
  resolvedEventIds: string[];
  defeatedPlacementIds: string[];
  unlockedDoorIds: string[];
  partyGold: number;
  inventory: AwardedItem[];
  equippedGear: Record<string, { weapon?: LootItem; armor?: LootItem }>;
  aiSession?: AiDmSessionData;
}

export type FacingDir = 'N' | 'S' | 'E' | 'W';

export type EncounterAdvantageState = 'advantage' | 'normal' | 'disadvantage';

export interface HeroWorldState {
  heroId: string;
  sourceId: string;
  controllerId: string;
  mapId: string;
  x: number;
  y: number;
  facing: FacingDir;
  encounterId: string | null;
}

export interface PendingJoiner {
  id: string;
  kind: 'character' | 'enemy';
  heroId?: string;
  placementId?: string;
  enemyIds?: string[];
  enqueuedAtAction: number;
}

export interface EncounterVictoryResult {
  totalXp: number;
  totalGold: number;
  droppedItems: AwardedItem[];
  levelUpMsgs: string[];
  endLogs: string[];
}

export interface CombatEncounter {
  encounterId: string;
  mapId: string;
  combatTile: { x: number; y: number };
  placementId: string | null;
  pulledPlacementIds?: string[];
  reason: string;
  advantageState: EncounterAdvantageState;
  combatants: CombatantState[];
  turnIndex: number;
  actionSeq: number;
  pendingJoiners: PendingJoiner[];
  battleBgmId?: string;
  isBoss: boolean;
  combatEntryTag?: string;
  victoryResult?: EncounterVictoryResult | null;
}
