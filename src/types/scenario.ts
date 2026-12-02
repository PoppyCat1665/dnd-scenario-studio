export type TargetScope = 'target' | 'self' | 'all_enemies' | 'all_allies';

export type StatKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | 'ac';

export type ConditionExpr =
  | { kind: 'hp_below_pct'; subject: 'actor' | 'target'; percent: number }
  | { kind: 'hp_above_pct'; subject: 'actor' | 'target'; percent: number }
  | { kind: 'coin_toss'; expected: 'Heads' | 'Tails' }
  | { kind: 'dice_gte'; sides: number; threshold: number };

export type EffectBlock =
  | { id: string; type: 'damage'; min: number; max: number; scope: TargetScope }
  | { id: string; type: 'heal'; min: number; max: number; scope: TargetScope }
  | { id: string; type: 'shield'; min: number; max: number; scope: TargetScope }
  | { id: string; type: 'buff'; stat: StatKey; amount: number; turns: number; scope: TargetScope }
  | { id: string; type: 'repeat'; times: number; children: EffectBlock[] }
  | { id: string; type: 'if'; condition: ConditionExpr; thenBlocks: EffectBlock[]; elseBlocks: EffectBlock[] }
  | { id: string; type: 'log'; message: string };

export interface Skill {
  id: string;
  name: string;
  description: string;
  target: 'single_enemy' | 'all_enemies' | 'self' | 'single_ally' | 'all_allies';
  cooldownTurns?: number;
  blocks: EffectBlock[];
}

export interface AbilityStats {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface Character {
  id: string;
  name: string;
  role: string;
  level: number;
  maxHp: number;
  ac: number;
  stats: AbilityStats;
  backstory: string;
  skills: Skill[];
}

export interface Enemy {
  id: string;
  name: string;
  tier: 'minion' | 'standard' | 'elite' | 'boss';
  maxHp: number;
  ac: number;
  initiativeBonus: number;
  description: string;
  combatSkills: Skill[];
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
  dropChance: number; // 0-100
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

export interface ScenarioMeta {
  id: string;
  name: string;
  author: string;
  version: string;
  summary: string;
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

export interface Scenario {
  meta: ScenarioMeta;
  worldMarkdown: string;
  characters: Character[];
  enemies: Enemy[];
  chests: Chest[];
  scenes?: SceneNode[];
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
  maxHp: number;
  currentHp: number;
  shield: number;
  ac: number;
  initiative: number;
  buffs: CombatantBuff[];
  skills: Skill[];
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
