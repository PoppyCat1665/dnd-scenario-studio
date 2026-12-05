import type {
  AwardedItem,
  Chest,
  CombatantState,
  CustomTerrainDef,
  Enemy,
  LootItem,
  MapPlacement,
  MediaAsset,
  ScenarioMap,
  ScenarioRules,
  SkillAttackType,
  TerrainType,
  VariableState,
} from '../types/scenario';
import type {
  AiDmChatMessage,
  AiDmCheckOutcome,
  AiDmConfig,
  AiDmMutation,
  AiDmProvider,
  AiDmReasoningTier,
  AiDmStep1Response,
  AiDmStep2Response,
  AiDmTonePreset,
  AiLiveEnemyInstance,
  DmWorldNote,
  FloorItem,
  HybridStatKey,
} from '../types/aiDm';
import { rollDice, tossCoin } from './dice';
import { evaluateDiceFormula, evaluateFormula } from './formula';
import { STARTER_SOUNDS } from './audioEngine';

export const AI_DM_CONFIG_STORAGE_KEY = 'voyagescript_ai_dm_config_v1';

export const AI_DM_PROVIDER_DEFAULTS: Record<
  AiDmProvider,
  { label: string; baseUrl: string; model: string; requiresKey: boolean }
> = {
  gemini: {
    label: 'Google Gemini API',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-4-hydrogen',
    requiresKey: true,
  },
  deepseek: {
    label: 'DeepSeek API',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    requiresKey: true,
  },
  openai_compatible: {
    label: 'OpenAI-Compatible (OpenRouter / OpenAI)',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    requiresKey: true,
  },
  ollama: {
    label: 'Local Ollama (localhost:11434)',
    baseUrl: 'http://localhost:11434',
    model: 'llama3.1',
    requiresKey: false,
  },
};

export const DEFAULT_AI_DM_CONFIG: AiDmConfig = {
  provider: 'gemini',
  apiKey: '',
  baseUrl: AI_DM_PROVIDER_DEFAULTS.gemini.baseUrl,
  model: AI_DM_PROVIDER_DEFAULTS.gemini.model,
  tonePreset: 'neutral',
  reasoningTier: 'medium',
};

export function loadAiDmConfig(): AiDmConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_AI_DM_CONFIG };
    const raw = localStorage.getItem(AI_DM_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_DM_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AiDmConfig>;
    const provider: AiDmProvider =
      parsed.provider === 'gemini' ||
      parsed.provider === 'deepseek' ||
      parsed.provider === 'openai_compatible' ||
      parsed.provider === 'ollama'
        ? parsed.provider
        : 'gemini';
    const defaults = AI_DM_PROVIDER_DEFAULTS[provider];
    const tonePreset: AiDmTonePreset =
      parsed.tonePreset === 'story' || parsed.tonePreset === 'neutral' || parsed.tonePreset === 'brutal_osr'
        ? parsed.tonePreset
        : 'neutral';
    const reasoningTier: AiDmReasoningTier =
      parsed.reasoningTier === 'low' || parsed.reasoningTier === 'medium' || parsed.reasoningTier === 'high'
        ? parsed.reasoningTier
        : 'medium';
    return {
      provider,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl : defaults.baseUrl,
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model : defaults.model,
      tonePreset,
      reasoningTier,
    };
  } catch {
    return { ...DEFAULT_AI_DM_CONFIG };
  }
}

export function saveAiDmConfig(config: AiDmConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(AI_DM_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- 2d6 World Reality Oracle ----------

export interface WorldOracleRoll {
  rolls: [number, number];
  total: number;
  guide: string;
}

export function rollWorldOracle(rng: () => number = Math.random): WorldOracleRoll {
  const res = rollDice(6, 2, 0, 'normal', undefined, rng);
  const r1 = res.rolls[0] ?? 3;
  const r2 = res.rolls[1] ?? 4;
  const total = r1 + r2;
  let guide: string;
  if (total <= 4) {
    guide = 'Ominous / Hazardous / Hostile — danger, trap, scarcity, or a formidable threat lurks here.';
  } else if (total <= 7) {
    guide = 'Mundane / Quiet / Unremarkable — mostly ordinary, empty, dusty, or minor environmental detail.';
  } else if (total <= 9) {
    guide = 'Curious / Mixed — an intriguing clue, locked cache, odd inhabitant, or situational trade-off.';
  } else {
    guide =
      'Significant / Notable — hidden passage, rare detail, or major guarded/unguarded feature (keep it grounded, no free handouts).';
  }
  return { rolls: [r1, r2], total, guide };
}

// ---------- Hybrid VoyageScript Check System ----------

const HYBRID_STAT_LABELS: Record<HybridStatKey, string> = {
  might_atk: 'Might / ATK',
  agility_ac: 'Agility / AC',
  arcana_mana: 'Arcana / Mana',
  resolve_sp: 'Resolve / SP',
  general_level: 'General / Level',
};

export function computeHeroStatWeight(
  hero: CombatantState,
  stat: HybridStatKey
): { bonusPct: number; label: string } {
  const level = hero.level ?? 1;
  const atkBuff = hero.buffs
    .filter((b) => b.stat === 'atk' && b.turnsRemaining > 0)
    .reduce((s, b) => s + b.amount, 0);
  const acBuff = hero.buffs
    .filter((b) => b.stat === 'ac' && b.turnsRemaining > 0)
    .reduce((s, b) => s + b.amount, 0);

  const effectiveAtk = (hero.atkBonus ?? 0) + atkBuff;
  const effectiveAc = hero.ac + acBuff;
  const maxMana = Math.max(1, hero.maxMana ?? 50);
  const curMana = hero.currentMana ?? maxMana;
  const maxSp = Math.max(1, hero.maxSp ?? 100);
  const curSp = hero.currentSp ?? maxSp;

  let bonusPct = 0;
  if (stat === 'might_atk') {
    bonusPct = effectiveAtk * 3 + Math.floor(level * 2);
  } else if (stat === 'agility_ac') {
    bonusPct = (effectiveAc - 10) * 3 + Math.floor(level * 1.5);
  } else if (stat === 'arcana_mana') {
    bonusPct = Math.round((curMana / maxMana - 0.5) * 30) + Math.floor(level * 2);
  } else if (stat === 'resolve_sp') {
    bonusPct = Math.round((curSp / maxSp - 0.5) * 40) + Math.floor(level);
  } else {
    bonusPct = Math.floor(level * 3);
  }

  // Account for debilitating local status conditions
  const lv = hero.localVars ?? {};
  for (const [k, v] of Object.entries(lv)) {
    const kl = k.toLowerCase();
    const active = v.mode === 'dict' ? Object.values(v.dict ?? {}).some((n) => n > 0) : v.value > 0;
    if (!active) continue;
    if (kl === 'prone' || kl === 'disarmed' || kl === 'poisoned' || kl === 'stunned' || kl === 'blinded') {
      bonusPct -= 10;
    }
  }

  return {
    bonusPct: clamp(bonusPct, -20, 35),
    label: HYBRID_STAT_LABELS[stat] ?? 'General / Level',
  };
}

export function executeAiDmCheck(
  step1: AiDmStep1Response,
  actor: CombatantState,
  globalVars: Record<string, VariableState>,
  rng: () => number = Math.random
): AiDmCheckOutcome {
  const { bonusPct, label } = computeHeroStatWeight(actor, step1.stat);

  if (step1.checkType === 'none') {
    return {
      checkType: 'none',
      stat: step1.stat,
      statLabel: label,
      statWeightDelta: bonusPct,
      success: true,
    };
  }

  let outcome: AiDmCheckOutcome;

  if (step1.checkType === 'coin_flip') {
    const basePct = clamp(Math.round(step1.coinBaseChancePct ?? 50), 5, 95);
    const weightedPct = clamp(Math.round(basePct + bonusPct), 5, 95);
    const flip = tossCoin(rng, weightedPct);
    outcome = {
      checkType: 'coin_flip',
      stat: step1.stat,
      statLabel: label,
      statWeightDelta: bonusPct,
      coinResult: flip,
      coinBaseChancePct: basePct,
      weightedPct,
      success: flip === 'Heads',
    };
  } else {
    // Pure luck d20 roll: modifier = 0
    const dc = clamp(Math.round(step1.dc ?? 12), 2, 25);
    const rollMode = step1.rollMode ?? 'normal';
    const roll = rollDice(20, 1, 0, rollMode, dc, rng);
    outcome = {
      checkType: 'dice_d20',
      stat: step1.stat,
      statLabel: label,
      statWeightDelta: bonusPct,
      rolls: roll.rolls,
      altRolls: roll.altRolls,
      total: roll.total,
      dc,
      rollMode,
      isNat20: roll.chosenBase === 20,
      isNat1: roll.chosenBase === 1,
      success: Boolean(roll.success),
    };
  }

  if (!outcome.success && step1.failDamageFormula && step1.failDamageFormula.trim()) {
    const dmgRes = evaluateDiceFormula(step1.failDamageFormula, { actor, globalVars }, rng);
    if (!dmgRes.error) {
      outcome.failDamageRolled = Math.max(0, dmgRes.value);
      outcome.failDamageNotation = step1.failDamageFormula.trim();
    } else {
      const parsedNum = parseInt(step1.failDamageFormula, 10);
      if (!Number.isNaN(parsedNum) && parsedNum > 0) {
        outcome.failDamageRolled = parsedNum;
        outcome.failDamageNotation = step1.failDamageFormula.trim();
      }
    }
  }

  return outcome;
}

// ---------- Threat-Tier Scaling via formula.ts ----------

export interface ScaledEntityStats {
  level: number;
  tier: Enemy['tier'];
  maxHp: number;
  ac: number;
  dmgMin: number;
  dmgMax: number;
  xpReward: number;
  goldReward: number;
  initiativeBonus: number;
}

export function computeScaledEntityStats(
  rawLevel: number,
  tier: Enemy['tier'],
  rules?: ScenarioRules
): ScaledEntityStats {
  const level = clamp(Math.round(rawLevel || 1), 1, 30);
  const syntheticUnit: CombatantState = {
    instanceId: 'scale_ref',
    sourceId: 'scale_ref',
    kind: 'enemy',
    name: 'scale_ref',
    level,
    maxHp: 20,
    currentHp: 20,
    shield: 0,
    ac: 12,
    initiative: 10,
    buffs: [],
    skills: [],
    localVars: {},
  };

  const hpPerLvlRes = evaluateFormula(rules?.hpPerLevelFormula ?? '8', {
    actor: syntheticUnit,
    target: syntheticUnit,
    globalVars: {},
  });
  const dmgFormulaRes = evaluateFormula(rules?.dmgPerLevelFormula ?? 'level * 2', {
    actor: syntheticUnit,
    target: syntheticUnit,
    globalVars: {},
  });

  const hpStep = Math.max(4, hpPerLvlRes.error ? 8 : hpPerLvlRes.value);
  const baseHp = 16 + (level - 1) * hpStep;
  const baseDmg = Math.max(4, (dmgFormulaRes.error ? level * 2 : dmgFormulaRes.value) + 3);

  const tierCfg: Record<Enemy['tier'], { hpMult: number; dmgMult: number; acBase: number; acScale: number; xpMult: number }> = {
    minion: { hpMult: 0.65, dmgMult: 0.75, acBase: 10, acScale: 0.34, xpMult: 0.7 },
    standard: { hpMult: 1.0, dmgMult: 1.0, acBase: 12, acScale: 0.4, xpMult: 1.0 },
    elite: { hpMult: 1.75, dmgMult: 1.35, acBase: 13, acScale: 0.5, xpMult: 1.8 },
    boss: { hpMult: 3.0, dmgMult: 1.7, acBase: 14, acScale: 0.5, xpMult: 3.2 },
  };
  const cfg = tierCfg[tier] ?? tierCfg.standard;

  const maxHp = Math.max(10, Math.round(baseHp * cfg.hpMult));
  const avgDmg = Math.max(3, Math.round(baseDmg * cfg.dmgMult));
  const dmgMin = Math.max(2, Math.floor(avgDmg * 0.8));
  const dmgMax = Math.max(dmgMin + 2, Math.ceil(avgDmg * 1.2));
  const ac = clamp(Math.round(cfg.acBase + level * cfg.acScale), 10, 26);
  const xpReward = Math.max(15, Math.round(level * 35 * cfg.xpMult));
  const goldReward = Math.max(5, Math.round(level * 12 * cfg.xpMult));
  const initiativeBonus = Math.min(10, Math.floor(level / 2));

  return { level, tier, maxHp, ac, dmgMin, dmgMax, xpReward, goldReward, initiativeBonus };
}

export function buildScaledEnemyTemplate(
  id: string,
  name: string,
  tier: Enemy['tier'],
  level: number,
  description: string | undefined,
  customSkills: Array<{ name: string; description?: string; attackType?: SkillAttackType }> | undefined,
  rules?: ScenarioRules
): Enemy {
  const stats = computeScaledEntityStats(level, tier, rules);
  const primarySkill = customSkills?.[0];
  const secondarySkill = customSkills?.[1];

  const combatSkills: Enemy['combatSkills'] = [
    {
      id: `${id}_sk_1`,
      name: primarySkill?.name || (tier === 'boss' ? 'Devastating Blow' : 'Vicious Strike'),
      description: primarySkill?.description || 'Scaled attack driven by threat tier.',
      target: 'single_hero',
      attackType: primarySkill?.attackType ?? 'melee',
      blocks: [
        {
          id: `${id}_b_1`,
          type: 'damage',
          min: stats.dmgMin,
          max: stats.dmgMax,
          scope: 'target',
        },
      ],
    },
  ];

  if (secondarySkill || tier === 'elite' || tier === 'boss') {
    combatSkills.push({
      id: `${id}_sk_2`,
      name: secondarySkill?.name || (tier === 'boss' ? 'Cataclysmic Sweep' : 'Power Surge'),
      description: secondarySkill?.description || 'Heavy area pressure.',
      target: tier === 'boss' ? 'all_heroes' : 'single_hero',
      attackType: secondarySkill?.attackType ?? 'magic',
      cooldownTurns: 2,
      blocks: [
        {
          id: `${id}_b_2`,
          type: 'damage',
          min: Math.max(stats.dmgMin, Math.round(stats.dmgMin * 0.9)),
          max: Math.max(stats.dmgMax, Math.round(stats.dmgMax * 1.15)),
          scope: tier === 'boss' ? 'all_heroes' : 'target',
        },
      ],
    });
  }

  return {
    id,
    name: name || 'Unknown Threat',
    tier,
    level: stats.level,
    xpReward: stats.xpReward,
    goldReward: stats.goldReward,
    encounterBehavior: tier === 'boss' || tier === 'elite' ? 'direct_fight' : 'ambushable',
    maxHp: stats.maxHp,
    maxSp: 100,
    spRegen: 15,
    maxMana: 50,
    ac: stats.ac,
    initiativeBonus: stats.initiativeBonus,
    description: description || `Tier-${tier} LV.${stats.level} encounter generated dynamically.`,
    combatSkills,
  };
}

// ---------- Mutable World State Mutations & Snapshot Safety ----------

export interface MutableAiWorldState {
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
  inventory: AwardedItem[];
}

export interface MutationApplicationResult {
  nextState: MutableAiWorldState;
  logs: string[];
  soundTriggers: Array<{ soundId: string; volume?: number }>;
  bgmTrigger?: string;
  startCombatWithEnemy?: { enemyId: string; enemyName: string; placementId: string };
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function findHeroOrCombatantIndex(list: CombatantState[], targetId?: string, targetName?: string): number {
  if (targetId) {
    const byId = list.findIndex((c) => c.instanceId === targetId || c.sourceId === targetId);
    if (byId >= 0) return byId;
  }
  if (targetName) {
    const lower = targetName.toLowerCase();
    const byName = list.findIndex((c) => c.name.toLowerCase() === lower || c.name.toLowerCase().includes(lower));
    if (byName >= 0) return byName;
  }
  return -1;
}

function resolveSoundId(rawId: string, mediaPool: MediaAsset[]): string {
  const lower = rawId.trim().toLowerCase();
  const custom = mediaPool.find(
    (m) => m.kind === 'audio' && (m.id.toLowerCase() === lower || m.name.toLowerCase() === lower)
  );
  if (custom) return custom.id;
  const starter = STARTER_SOUNDS.find(
    (s) => s.id.toLowerCase() === lower || s.name.toLowerCase() === lower
  );
  if (starter) return starter.id;
  return rawId;
}

export function applyAiDmMutations(
  mutations: AiDmMutation[],
  worldState: MutableAiWorldState,
  scenarioRules: ScenarioRules | undefined,
  mediaPool: MediaAsset[],
  rng: () => number = Math.random
): MutationApplicationResult {
  const next = deepClone(worldState);
  const logs: string[] = [];
  const soundTriggers: Array<{ soundId: string; volume?: number }> = [];
  let bgmTrigger: string | undefined;
  let startCombatWithEnemy: MutationApplicationResult['startCombatWithEnemy'];

  for (const mut of mutations) {
    switch (mut.type) {
      case 'MODIFY_ENTITY_HP': {
        const refActor = next.heroes[0] ?? next.combatants[0];
        let delta = typeof mut.delta === 'number' ? Math.round(mut.delta) : 0;
        if (mut.damageFormula && refActor) {
          const r = evaluateDiceFormula(mut.damageFormula, { actor: refActor, globalVars: next.globalVars }, rng);
          if (!r.error) delta = -Math.abs(r.value);
        } else if (mut.healFormula && refActor) {
          const r = evaluateDiceFormula(mut.healFormula, { actor: refActor, globalVars: next.globalVars }, rng);
          if (!r.error) delta = Math.abs(r.value);
        }

        const applyHpToUnit = (u: CombatantState) => {
          if (delta < 0) {
            let rem = Math.abs(delta);
            const absorbed = Math.min(u.shield, rem);
            u.shield -= absorbed;
            rem -= absorbed;
            u.currentHp = Math.max(0, u.currentHp - rem);
          } else if (delta > 0) {
            u.currentHp = Math.min(u.maxHp, u.currentHp + delta);
          }
        };

        if (mut.targetKind === 'hero') {
          let hIdx = findHeroOrCombatantIndex(next.heroes, mut.targetId, mut.targetName);
          if (hIdx < 0 && next.heroes.length > 0) hIdx = 0;
          if (hIdx >= 0) {
            applyHpToUnit(next.heroes[hIdx]);
            const cIdx = findHeroOrCombatantIndex(
              next.combatants,
              next.heroes[hIdx].instanceId,
              next.heroes[hIdx].name
            );
            if (cIdx >= 0) applyHpToUnit(next.combatants[cIdx]);
            const u = next.heroes[hIdx];
            logs.push(
              `${u.name} HP ${delta >= 0 ? `+${delta}` : delta} (${mut.reason || 'AI GM'}) -> ${u.currentHp}/${u.maxHp}`
            );
          }
        } else {
          const eIdx = findHeroOrCombatantIndex(next.combatants, mut.targetId, mut.targetName);
          if (eIdx >= 0 && next.combatants[eIdx].kind === 'enemy') {
            applyHpToUnit(next.combatants[eIdx]);
            const u = next.combatants[eIdx];
            logs.push(
              `${u.name} HP ${delta >= 0 ? `+${delta}` : delta} (${mut.reason || 'AI GM'}) -> ${u.currentHp}/${u.maxHp}`
            );
          } else {
            const lower = (mut.targetName ?? '').toLowerCase();
            const liveFoe =
              next.liveEnemies.find(
                (le) => le.id === mut.targetId || (lower && le.label.toLowerCase().includes(lower))
              ) ?? next.liveEnemies[0];
            if (liveFoe) {
              liveFoe.preCombatHpDelta = (liveFoe.preCombatHpDelta ?? 0) + delta;
              logs.push(
                `${liveFoe.label} (pre-combat) HP ${delta >= 0 ? `+${delta}` : delta} (${mut.reason || 'AI GM'})`
              );
            } else {
              logs.push(`Noted HP change on ${mut.targetName ?? 'enemy'} (${delta >= 0 ? `+${delta}` : delta})`);
            }
          }
        }
        break;
      }

      case 'ADD_STATUS': {
        const applyStatusToUnit = (u: CombatantState) => {
          u.localVars = u.localVars ?? {};
          const stacks = mut.stacks ?? 1;
          const prev = u.localVars[mut.statusName];
          const prevVal = prev ? prev.value : 0;
          u.localVars[mut.statusName] = {
            mode: 'single',
            value: Math.max(0, prevVal + stacks),
            dict: prev?.dict ?? {},
          };
          if (mut.acDelta && mut.acDelta !== 0) {
            u.buffs.push({ stat: 'ac', amount: mut.acDelta, turnsRemaining: mut.turns ?? 2 });
          }
          if (mut.atkDelta && mut.atkDelta !== 0) {
            u.buffs.push({ stat: 'atk', amount: mut.atkDelta, turnsRemaining: mut.turns ?? 2 });
          }
          if (mut.skipTurns && mut.skipTurns > 0) {
            u.skipTurns = (u.skipTurns ?? 0) + mut.skipTurns;
          }
        };

        if (mut.targetKind === 'hero') {
          let hIdx = findHeroOrCombatantIndex(next.heroes, mut.targetId, mut.targetName);
          if (hIdx < 0 && next.heroes.length > 0) hIdx = 0;
          if (hIdx >= 0) {
            applyStatusToUnit(next.heroes[hIdx]);
            const cIdx = findHeroOrCombatantIndex(
              next.combatants,
              next.heroes[hIdx].instanceId,
              next.heroes[hIdx].name
            );
            if (cIdx >= 0) applyStatusToUnit(next.combatants[cIdx]);
            logs.push(`Status [${mut.statusName}] applied to ${next.heroes[hIdx].name}`);
          }
        } else {
          const eIdx = findHeroOrCombatantIndex(next.combatants, mut.targetId, mut.targetName);
          if (eIdx >= 0) {
            applyStatusToUnit(next.combatants[eIdx]);
            logs.push(`Status [${mut.statusName}] applied to ${next.combatants[eIdx].name}`);
          } else {
            const lower = (mut.targetName ?? '').toLowerCase();
            const liveFoe =
              next.liveEnemies.find(
                (le) => le.id === mut.targetId || (lower && le.label.toLowerCase().includes(lower))
              ) ?? next.liveEnemies[0];
            if (liveFoe) {
              liveFoe.preCombatStatuses = [
                ...(liveFoe.preCombatStatuses ?? []),
                {
                  statusName: mut.statusName,
                  stacks: mut.stacks ?? 1,
                  turns: mut.turns,
                  acDelta: mut.acDelta,
                  atkDelta: mut.atkDelta,
                  skipTurns: mut.skipTurns,
                },
              ];
              logs.push(`Status [${mut.statusName}] applied to ${liveFoe.label} (pre-combat)`);
            } else {
              logs.push(`Status [${mut.statusName}] noted for ${mut.targetName ?? 'enemy'}`);
            }
          }
        }
        break;
      }

      case 'TRANSFER_ITEM': {
        const qty = Math.max(1, Math.round(mut.quantity ?? 1));
        const lowerName = mut.itemName.trim().toLowerCase();
        const targetMapId = mut.mapId || next.currentMapId;
        const targetMap = next.liveMaps.find((m) => m.id === targetMapId) ?? next.liveMaps[0];
        const fx = clamp(Math.round(mut.x ?? next.partyPos.x), 0, Math.max(0, (targetMap?.width ?? 10) - 1));
        const fy = clamp(Math.round(mut.y ?? next.partyPos.y), 0, Math.max(0, (targetMap?.height ?? 8) - 1));

        const buildFallbackItem = (): LootItem => ({
          id: uid('it_ai'),
          name: mut.itemName,
          type: mut.itemDef?.type ?? 'quest',
          rarity: mut.itemDef?.rarity ?? 'common',
          description: mut.itemDef?.description ?? 'Item manipulated during adventure.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
          atkBonus: mut.itemDef?.atkBonus,
          acBonus: mut.itemDef?.acBonus,
          useBlocks: mut.itemDef?.useBlocks,
        });

        const unequipMatchingFromHeroes = (): LootItem | null => {
          for (const [heroId, gear] of Object.entries(next.equippedGear)) {
            if (gear.weapon && gear.weapon.name.toLowerCase() === lowerName) {
              const removed = gear.weapon;
              gear.weapon = undefined;
              const h = next.heroes.find((hr) => hr.instanceId === heroId || hr.sourceId === heroId);
              if (h) h.atkBonus = Math.max(0, (h.atkBonus ?? 0) - (removed.atkBonus ?? 0));
              const c = next.combatants.find((cb) => cb.instanceId === heroId || cb.sourceId === heroId);
              if (c) c.atkBonus = Math.max(0, (c.atkBonus ?? 0) - (removed.atkBonus ?? 0));
              return removed;
            }
            if (gear.armor && gear.armor.name.toLowerCase() === lowerName) {
              const removed = gear.armor;
              gear.armor = undefined;
              const h = next.heroes.find((hr) => hr.instanceId === heroId || hr.sourceId === heroId);
              if (h) h.ac = Math.max(10, h.ac - (removed.acBonus ?? 0));
              const c = next.combatants.find((cb) => cb.instanceId === heroId || cb.sourceId === heroId);
              if (c) c.ac = Math.max(10, c.ac - (removed.acBonus ?? 0));
              return removed;
            }
          }
          return null;
        };

        if (mut.mode === 'drop_to_floor' || mut.mode === 'take_from_party') {
          let removedItem: LootItem | null = null;
          const invIdx = next.inventory.findIndex((e) => e.item.name.toLowerCase() === lowerName);
          if (invIdx >= 0) {
            removedItem = next.inventory[invIdx].item;
            const remaining = next.inventory[invIdx].quantity - qty;
            if (remaining > 0) {
              next.inventory[invIdx] = { ...next.inventory[invIdx], quantity: remaining };
            } else {
              next.inventory.splice(invIdx, 1);
            }
          } else {
            removedItem = unequipMatchingFromHeroes();
          }
          const itemToPlace = removedItem ?? buildFallbackItem();
          if (mut.mode === 'drop_to_floor' && targetMap) {
            next.floorItems.push({
              id: uid('fl'),
              mapId: targetMap.id,
              x: fx,
              y: fy,
              item: itemToPlace,
              quantity: qty,
            });
            logs.push(`Dropped ${qty}x "${itemToPlace.name}" onto ground at (${fx}, ${fy})`);
          } else {
            logs.push(`Removed ${qty}x "${itemToPlace.name}" from party`);
          }
        } else if (mut.mode === 'give_to_party') {
          const itemToGive = buildFallbackItem();
          const idx = next.inventory.findIndex((e) => e.item.name.toLowerCase() === lowerName);
          if (idx >= 0) {
            next.inventory[idx] = { ...next.inventory[idx], quantity: next.inventory[idx].quantity + qty };
          } else {
            next.inventory.push({ item: itemToGive, quantity: qty });
          }
          logs.push(`Gained +${qty}x "${itemToGive.name}"`);
        } else if (mut.mode === 'pickup_floor') {
          const flIdx = next.floorItems.findIndex(
            (fi) => fi.mapId === targetMapId && fi.item.name.toLowerCase() === lowerName
          );
          if (flIdx >= 0) {
            const [picked] = next.floorItems.splice(flIdx, 1);
            const idx = next.inventory.findIndex((e) => e.item.name.toLowerCase() === lowerName);
            if (idx >= 0) {
              next.inventory[idx] = { ...next.inventory[idx], quantity: next.inventory[idx].quantity + picked.quantity };
            } else {
              next.inventory.push({ item: picked.item, quantity: picked.quantity });
            }
            logs.push(`Picked up ${picked.quantity}x "${picked.item.name}"`);
          }
        }
        break;
      }

      case 'UPDATE_MAP_TILE': {
        const targetMap = next.liveMaps.find((m) => m.id === (mut.mapId || next.currentMapId));
        if (!targetMap) break;
        const tx = clamp(Math.round(mut.x), 0, targetMap.width - 1);
        const ty = clamp(Math.round(mut.y), 0, targetMap.height - 1);

        if (mut.customTerrainDef) {
          const existingCt = next.liveCustomTerrains.find((c) => c.id === mut.terrain);
          if (!existingCt) {
            next.liveCustomTerrains.push({
              id: String(mut.terrain),
              name: mut.customTerrainDef.name || String(mut.terrain),
              color: mut.customTerrainDef.color || '#475569',
              passable: mut.customTerrainDef.passable ?? true,
              blocksSight: mut.customTerrainDef.blocksSight ?? false,
              speedMultiplier: mut.customTerrainDef.speedMultiplier,
              damageOnTouch: mut.customTerrainDef.damageOnTouch,
              touchCooldownSec: mut.customTerrainDef.touchCooldownSec ?? 1,
            });
          }
        }

        targetMap.tiles[ty * targetMap.width + tx] = mut.terrain;
        if (mut.terrain !== 'wall' && mut.terrain !== 'door') {
          const doorAtTile = targetMap.placements.find((p) => p.kind === 'door' && p.x === tx && p.y === ty);
          if (doorAtTile && !next.unlockedDoorIds.includes(doorAtTile.id)) {
            next.unlockedDoorIds.push(doorAtTile.id);
            logs.push(`Unlocked door "${doorAtTile.label ?? doorAtTile.id}"`);
          }
        }
        logs.push(`Tile (${tx}, ${ty}) on "${targetMap.name}" -> ${mut.terrain}`);
        break;
      }

      case 'UNLOCK_DOOR': {
        const targetMap = next.liveMaps.find((m) => m.id === (mut.mapId || next.currentMapId)) ?? next.liveMaps[0];
        if (!targetMap) break;
        const doors = targetMap.placements.filter((p) => p.kind === 'door');
        let door =
          (mut.placementId ? doors.find((d) => d.id === mut.placementId) : undefined) ??
          (typeof mut.x === 'number' && typeof mut.y === 'number'
            ? doors.find((d) => d.x === Math.round(mut.x!) && d.y === Math.round(mut.y!))
            : undefined) ??
          (mut.doorName
            ? doors.find((d) => (d.label ?? '').toLowerCase().includes(mut.doorName!.toLowerCase()))
            : undefined);
        if (!door) {
          // Fallback: nearest locked door to the party
          const locked = doors.filter((d) => !next.unlockedDoorIds.includes(d.id));
          locked.sort(
            (a, b) =>
              Math.hypot(a.x - next.partyPos.x, a.y - next.partyPos.y) -
              Math.hypot(b.x - next.partyPos.x, b.y - next.partyPos.y)
          );
          if (locked[0] && Math.hypot(locked[0].x - next.partyPos.x, locked[0].y - next.partyPos.y) <= 4) {
            door = locked[0];
          }
        }
        if (door) {
          if (!next.unlockedDoorIds.includes(door.id)) {
            next.unlockedDoorIds.push(door.id);
          }
          logs.push(`Unlocked door "${door.label ?? door.id}"`);
        }
        break;
      }

      case 'SPAWN_ENTITY': {
        const targetMap = next.liveMaps.find((m) => m.id === (mut.mapId || next.currentMapId)) ?? next.liveMaps[0];
        if (!targetMap) break;
        const sx = clamp(Math.round(mut.x), 0, targetMap.width - 1);
        const sy = clamp(Math.round(mut.y), 0, targetMap.height - 1);
        const enemyId = uid('en_ai');
        const enemyTmpl = buildScaledEnemyTemplate(
          enemyId,
          mut.name,
          mut.tier ?? 'standard',
          mut.level ?? 1,
          mut.description,
          mut.customSkills,
          scenarioRules
        );
        next.liveEnemiesCatalog.push(enemyTmpl);

        const plcId = uid('plc_ai_en');
        const roam = mut.roamMode ?? (enemyTmpl.tier === 'boss' || enemyTmpl.tier === 'elite' ? 'stationary' : 'wander_chase');
        const isAmb = mut.ambushable ?? enemyTmpl.encounterBehavior !== 'direct_fight';
        const placement: MapPlacement = {
          id: plcId,
          kind: 'enemy',
          refId: enemyId,
          enemyIds: [enemyId],
          x: sx,
          y: sy,
          label: enemyTmpl.name,
          roamMode: roam,
          ambushable: isAmb,
        };
        targetMap.placements.push(placement);

        if (targetMap.id === next.currentMapId) {
          next.liveEnemies.push({
            id: plcId,
            x: sx,
            y: sy,
            enemyIds: [enemyId],
            label: enemyTmpl.name,
            ambushable: isAmb,
            roamMode: roam,
            chasing: false,
            facing: 'S',
          });
          if (mut.startCombatImmediately && !startCombatWithEnemy) {
            startCombatWithEnemy = { enemyId, enemyName: enemyTmpl.name, placementId: plcId };
          }
        }
        logs.push(
          `Spawned ${enemyTmpl.name} (LV.${enemyTmpl.level} ${enemyTmpl.tier}, ${enemyTmpl.maxHp} HP, AC ${enemyTmpl.ac}) at (${sx}, ${sy})`
        );
        break;
      }

      case 'SPAWN_CHEST': {
        const targetMap = next.liveMaps.find((m) => m.id === (mut.mapId || next.currentMapId)) ?? next.liveMaps[0];
        if (!targetMap) break;
        const cx = clamp(Math.round(mut.x), 0, targetMap.width - 1);
        const cy = clamp(Math.round(mut.y), 0, targetMap.height - 1);
        const lvl = clamp(Math.round(mut.level ?? 1), 1, 30);
        const chestId = uid('chest_ai');
        const chest: Chest = {
          id: chestId,
          name: mut.name || 'Hidden Cache',
          description: mut.description || 'Cache discovered during exploration.',
          locked: Boolean(mut.locked),
          lockDc: mut.lockDc ?? 12,
          goldRange: { min: Math.max(5, lvl * 6), max: Math.max(15, lvl * 16) },
          items: (mut.items ?? []).map((it) => ({
            id: uid('it_ch'),
            name: it.name || 'Relic Shard',
            type: it.type ?? 'treasure',
            rarity: it.rarity ?? 'uncommon',
            description: it.description ?? 'Found in a secret cache.',
            quantityMin: it.quantityMin ?? 1,
            quantityMax: it.quantityMax ?? 1,
            dropChance: 100,
            atkBonus: it.atkBonus,
            acBonus: it.acBonus,
            useBlocks: it.useBlocks,
          })),
        };
        next.liveChests.push(chest);
        targetMap.placements.push({
          id: uid('plc_ai_ch'),
          kind: 'chest',
          refId: chestId,
          x: cx,
          y: cy,
          label: chest.name,
        });
        logs.push(`Spawned chest "${chest.name}" at (${cx}, ${cy})`);
        break;
      }

      case 'CREATE_CONNECTED_MAP': {
        const srcMap = next.liveMaps.find((m) => m.id === next.currentMapId) ?? next.liveMaps[0];
        const w = clamp(Math.round(mut.width ?? 12), 8, 24);
        const h = clamp(Math.round(mut.height ?? 10), 8, 20);
        const base: TerrainType = mut.baseTerrain ?? 'stone';
        const border: TerrainType = mut.borderTerrain ?? 'wall';
        const newId = mut.newMapId && !next.liveMaps.some((m) => m.id === mut.newMapId) ? mut.newMapId : uid('map_ai');

        const tiles: TerrainType[] = [];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const isEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
            tiles.push(isEdge ? border : base);
          }
        }
        for (const patch of mut.tilePatches ?? []) {
          const px = clamp(Math.round(patch.x), 0, w - 1);
          const py = clamp(Math.round(patch.y), 0, h - 1);
          tiles[py * w + px] = patch.terrain;
        }

        const entryX = 1;
        const entryY = Math.floor(h / 2);
        const srcX = srcMap ? clamp(Math.round(mut.portalFromX ?? Math.round(next.partyPos.x)), 0, srcMap.width - 1) : 1;
        const srcY = srcMap ? clamp(Math.round(mut.portalFromY ?? Math.round(next.partyPos.y)), 0, srcMap.height - 1) : 1;

        const newPlacements: MapPlacement[] = [
          { id: uid('plc_hero'), kind: 'hero', refId: next.heroes[0]?.sourceId ?? 'hero', x: entryX, y: entryY, label: 'Start' },
        ];
        if (srcMap) {
          newPlacements.push({
            id: uid('plc_ret'),
            kind: 'portal',
            refId: srcMap.id,
            x: entryX,
            y: entryY,
            targetX: srcX,
            targetY: srcY,
            label: mut.returnPortalLabel || `Back to ${srcMap.name}`,
          });
          srcMap.placements.push({
            id: uid('plc_to_ai'),
            kind: 'portal',
            refId: newId,
            x: srcX,
            y: srcY,
            targetX: entryX,
            targetY: entryY,
            label: mut.portalLabel || mut.name,
          });
        }

        const newMap: ScenarioMap = {
          id: newId,
          name: mut.name || 'Uncharted Passage',
          width: w,
          height: h,
          bgmId: mut.bgmId || srcMap?.bgmId || 'bgm_dungeon',
          tiles,
          placements: newPlacements,
        };
        next.liveMaps.push(newMap);

        if (mut.enterImmediately) {
          next.currentMapId = newId;
          next.partyPos = { x: entryX, y: entryY };
          next.liveEnemies = [];
        }
        logs.push(`Created connected area "${newMap.name}" (${w}x${h}) linked from (${srcX}, ${srcY})`);
        break;
      }

      case 'PLAY_AUDIO': {
        const resolved = resolveSoundId(mut.soundId, mediaPool);
        if (mut.asBgm) {
          bgmTrigger = resolved;
          logs.push(`Music -> ${resolved}`);
        } else {
          soundTriggers.push({ soundId: resolved, volume: mut.volume ?? 1 });
          logs.push(`SFX -> ${resolved}`);
        }
        break;
      }
    }
  }

  return { nextState: next, logs, soundTriggers, bgmTrigger, startCombatWithEnemy };
}

// ---------- JSON Parsing & LLM Provider Bridge ----------

export function extractJsonObject<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(slice) as T;
    }
    throw new Error('AI response did not contain valid JSON.');
  }
}

export function supportsGeminiThinkingLevel(model: string): boolean {
  const clean = model.trim().replace(/^models\//i, '');
  return /^gemini-(?:[3-9]|\d{2,})(?:\.|-|$)/i.test(clean);
}

const EXCLUDED_GEMINI_MODEL_RE = /(?:embed|imagen|image|tts|live|audio|veo|aqa|robotics|computer-use)/i;

export async function fetchGeminiModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Enter your Google Gemini API key first to fetch models.');
  }
  const normalizedBase = (baseUrl || AI_DM_PROVIDER_DEFAULTS.gemini.baseUrl).replace(/\/+$/, '');
  const url = `${normalizedBase}/models?key=${encodeURIComponent(cleanKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to fetch Gemini models (${res.status}): ${errText.slice(0, 220)}`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const m of data.models ?? []) {
    if (!m.name) continue;
    const methods = m.supportedGenerationMethods ?? [];
    if (!methods.includes('generateContent')) continue;
    const id = m.name.replace(/^models\//i, '').trim();
    if (!id || EXCLUDED_GEMINI_MODEL_RE.test(id)) continue;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export async function fetchDeepSeekModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Enter your DeepSeek API key first to fetch models.');
  }
  const normalizedBase = (baseUrl || AI_DM_PROVIDER_DEFAULTS.deepseek.baseUrl).replace(/\/+$/, '');
  const url = `${normalizedBase}/models`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${cleanKey}` },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to fetch DeepSeek models (${res.status}): ${errText.slice(0, 220)}`);
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  return (data.data ?? []).map((m) => m.id?.trim() ?? '').filter(Boolean);
}

export async function callAiDmProvider(
  config: AiDmConfig,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const defaults = AI_DM_PROVIDER_DEFAULTS[config.provider];
  const baseUrl = (config.baseUrl || defaults.baseUrl).replace(/\/+$/, '');
  const model = (config.model || defaults.model).trim();

  if (defaults.requiresKey && !config.apiKey.trim()) {
    throw new Error(`Missing API Key for ${defaults.label}. Open AI GM Config to enter your key.`);
  }

  if (config.provider === 'gemini') {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey.trim())}`;
    const generationConfig: Record<string, unknown> = {
      temperature: 0.7,
      responseMimeType: 'application/json',
    };
    if (supportsGeminiThinkingLevel(model)) {
      const tier: AiDmReasoningTier = config.reasoningTier ?? 'medium';
      generationConfig.thinkingConfig = {
        thinkingLevel: tier.toUpperCase(),
      };
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 260)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error('Gemini returned an empty response.');
    return text;
  }

  if (config.provider === 'ollama') {
    const url = `${baseUrl}/api/chat`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama error (${res.status}): ${errText.slice(0, 260)}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const text = data.message?.content ?? '';
    if (!text) throw new Error('Ollama returned an empty response.');
    return text;
  }

  // OpenAI-compatible (DeepSeek, OpenRouter, OpenAI, LM Studio, etc.)
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey.trim()}`,
  };
  const isDeepSeekReasoner = config.provider === 'deepseek' && /reasoner/i.test(model);
  const bodyObj: Record<string, unknown> = {
    model,
    ...(isDeepSeekReasoner ? {} : { temperature: 0.7 }),
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(bodyObj) });
  if (res.status === 400) {
    // Some OpenAI-compatible endpoints reject response_format: json_object
    const fallbackBody: Record<string, unknown> = {
      model,
      ...(isDeepSeekReasoner ? {} : { temperature: 0.7 }),
      messages: bodyObj.messages,
    };
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(fallbackBody) });
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API error (${res.status}): ${errText.slice(0, 260)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error('API returned an empty response.');
  return text;
}

// ---------- Prompt & Context Assembly ----------

function toneDirective(preset: AiDmTonePreset): string {
  switch (preset) {
    case 'story':
      return 'TONE: Story Mode — Forgiving cinematic drama, lower hazard damage, generous clues, focus on narrative momentum while still respecting objective world facts.';
    case 'neutral':
      return 'TONE: Neutral Referee — Fair tactical tabletop adjudication. Realistic DCs, proportional hazards, rewards clever prep and punishes recklessness objectively.';
    case 'brutal_osr':
      return 'TONE: Brutal OSR (NO PLOT ARMOR) — Unforgiving old-school referee. Dangerous traps, lethal falls, high-level threats do not scale down to save players, failures hurt meaningfully (broken weapons, Disarmed/Prone/Poisoned, high damage), and a Nat 20 never invents treasure in an empty sewer.';
  }
}

export function buildWorldContextJson(params: {
  scenarioName: string;
  worldMarkdown: string;
  activeMap: ScenarioMap | undefined;
  allMaps: ScenarioMap[];
  partyPos: { x: number; y: number };
  heroes: CombatantState[];
  combatants: CombatantState[];
  inCombat: boolean;
  liveEnemies: AiLiveEnemyInstance[];
  floorItems: FloorItem[];
  inventory: AwardedItem[];
  partyGold: number;
  equippedGear: Record<string, { weapon?: LootItem; armor?: LootItem }>;
  globalVars: Record<string, VariableState>;
  mediaPool: MediaAsset[];
  dmWorldNotes: DmWorldNote[];
  rollingSummary: string;
  messages: AiDmChatMessage[];
}): string {
  const { activeMap, partyPos } = params;
  const nearbyTiles: Array<{ x: number; y: number; terrain: TerrainType }> = [];
  if (activeMap) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const tx = Math.round(partyPos.x) + dx;
        const ty = Math.round(partyPos.y) + dy;
        if (tx >= 0 && tx < activeMap.width && ty >= 0 && ty < activeMap.height) {
          nearbyTiles.push({ x: tx, y: ty, terrain: activeMap.tiles[ty * activeMap.width + tx] });
        }
      }
    }
  }

  const audioIds = [
    ...STARTER_SOUNDS.map((s) => `${s.id} (${s.kind}: ${s.name})`),
    ...params.mediaPool.filter((m) => m.kind === 'audio').map((m) => `${m.id} (custom audio: ${m.name})`),
  ];

  const recentRawMessages = params.messages.slice(-10).map((m) => ({
    role: m.role,
    actor: m.actorName,
    text: m.text,
    check: m.checkOutcome
      ? {
          type: m.checkOutcome.checkType,
          success: m.checkOutcome.success,
          total: m.checkOutcome.total,
          dc: m.checkOutcome.dc,
          coin: m.checkOutcome.coinResult,
          pct: m.checkOutcome.weightedPct,
        }
      : undefined,
  }));

  return JSON.stringify(
    {
      scenarioName: params.scenarioName,
      worldExcerpt: params.worldMarkdown.slice(0, 700),
      inCombat: params.inCombat,
      currentMap: activeMap
        ? {
            id: activeMap.id,
            name: activeMap.name,
            width: activeMap.width,
            height: activeMap.height,
            partyPos: { x: Math.round(partyPos.x), y: Math.round(partyPos.y) },
            nearbyTiles,
            placements: activeMap.placements.map((p) => ({
              id: p.id,
              kind: p.kind,
              label: p.label,
              x: p.x,
              y: p.y,
            })),
          }
        : null,
      allMapNames: params.allMaps.map((m) => ({ id: m.id, name: m.name })),
      liveMapEnemies: params.liveEnemies.map((e) => ({
        placementId: e.id,
        label: e.label,
        x: e.x,
        y: e.y,
        roamMode: e.roamMode,
      })),
      activeCombatants: params.inCombat
        ? params.combatants.map((c) => ({
            instanceId: c.instanceId,
            kind: c.kind,
            name: c.name,
            level: c.level ?? 1,
            hp: `${c.currentHp}/${c.maxHp}`,
            ac: c.ac,
            sp: `${c.currentSp ?? 100}/${c.maxSp ?? 100}`,
            mana: `${c.currentMana ?? 50}/${c.maxMana ?? 50}`,
            statuses: Object.entries(c.localVars ?? {}).map(([k, v]) => `${k}:${v.value}`),
          }))
        : undefined,
      heroes: params.heroes.map((h) => ({
        instanceId: h.instanceId,
        name: h.name,
        level: h.level ?? 1,
        hp: `${h.currentHp}/${h.maxHp}`,
        sp: `${h.currentSp ?? 100}/${h.maxSp ?? 100}`,
        mana: `${h.currentMana ?? 50}/${h.maxMana ?? 50}`,
        ac: h.ac,
        atkBonus: h.atkBonus ?? 0,
        equipped: params.equippedGear[h.instanceId],
        statuses: Object.entries(h.localVars ?? {}).map(([k, v]) => `${k}:${v.value}`),
      })),
      partyGold: params.partyGold,
      inventory: params.inventory.map((e) => ({ name: e.item.name, type: e.item.type, qty: e.quantity })),
      floorItemsOnMap: params.floorItems.filter((f) => f.mapId === activeMap?.id),
      availableAudioIds: audioIds,
      dmWorldNotes: params.dmWorldNotes.map((n) => ({
        mapId: n.mapId,
        locationHint: n.locationHint,
        oracleTotal: n.oracleTotal,
        truth: n.truth,
      })),
      rollingCampaignSummary: params.rollingSummary || '(No prior summary yet)',
      last10Messages: recentRawMessages,
    },
    null,
    2
  );
}

export async function requestStep1Check(params: {
  config: AiDmConfig;
  actor: CombatantState;
  actionText: string;
  oracleRoll?: WorldOracleRoll;
  worldContextJson: string;
}): Promise<AiDmStep1Response> {
  const systemPrompt = `You are the VoyageScript AI Game Master executing STEP 1 (Stakes & Check Adjudication) before dice are rolled.
${toneDirective(params.config.tonePreset)}

CRITICAL RULES — SEPARATE EXECUTION QUALITY FROM WORLD REALITY:
1. Check \`dmWorldNotes\` in the context first. If the player is probing, descending into, opening, or interacting with an UNSCRIPTED location, room, sewer, chest, or mystery not yet recorded in \`dmWorldNotes\`, you MUST FIRST establish objective world truth in \`newWorldNote: { locationHint, truth }\` BEFORE any check resolves! Use \`oracle2d6\` ONLY as a loose tone/reality guide. Do NOT give plot armor: a Nat 20 reveals what actually exists (whether empty stone or a Level 15 elite horror), never fabricating convenience treasure.
2. Evaluate action plausibility (\`plausible: true/false\`). Impossible physics or godmodding sets \`plausible: false\` with \`rejectionReason\`.
3. Choose checkType carefully:
   - \`"dice_d20"\` = PURE LUCK d20 (no stat modifiers) vs \`dc\` (8..22), with optional \`rollMode: "normal" | "advantage" | "disadvantage"\`.
   - \`"coin_flip"\` = ALWAYS WEIGHTED coin flip weighted by hero's Hybrid VoyageScript stat (\`might_atk\`, \`agility_ac\`, \`arcana_mana\`, \`resolve_sp\`, \`general_level\`), specifying \`coinBaseChancePct\` (15..85).
   - \`"none"\` = trivial guaranteed action with zero risk.
4. Set contextual \`failDamageFormula\` compatible with VoyageScript dice/formula syntax (examples: "1d6", "2d4 + 2", "1d8 + level", "0" if harmless) and optional \`failTarget\` ("actor" | "random_ally" | "all_allies") and \`potentialStatuses\` (e.g. ["Prone", "Disarmed", "Poisoned"]).

RESPOND STRICTLY WITH VALID JSON MATCHING THIS SCHEMA:
{
  "plausible": boolean,
  "rejectionReason": string | null,
  "newWorldNote": { "locationHint": string, "truth": string } | null,
  "checkType": "dice_d20" | "coin_flip" | "none",
  "stat": "might_atk" | "agility_ac" | "arcana_mana" | "resolve_sp" | "general_level",
  "dc": number,
  "rollMode": "normal" | "advantage" | "disadvantage",
  "coinBaseChancePct": number,
  "stakesSummary": string,
  "failDamageFormula": string,
  "failTarget": "actor" | "random_ally" | "all_allies",
  "potentialStatuses": string[]
}`;

  const userPrompt = `ACTING HERO: ${params.actor.name} (LV.${params.actor.level ?? 1}, HP ${params.actor.currentHp}/${params.actor.maxHp}, AC ${params.actor.ac}, ATK +${params.actor.atkBonus ?? 0})
PLAYER ACTION: "${params.actionText}"
${
  params.oracleRoll
    ? `UNSCRIPTED WORLD 2d6 ORACLE PRE-ROLL: [${params.oracleRoll.rolls[0]}, ${params.oracleRoll.rolls[1]}] = ${params.oracleRoll.total} (${params.oracleRoll.guide})`
    : 'ORACLE PRE-ROLL: Not needed unless discovering a brand-new unscripted feature.'
}

LIVE WORLD CONTEXT:
${params.worldContextJson}`;

  const raw = await callAiDmProvider(params.config, systemPrompt, userPrompt);
  const parsed = extractJsonObject<Partial<AiDmStep1Response>>(raw);
  const validStat: HybridStatKey =
    parsed.stat === 'might_atk' ||
    parsed.stat === 'agility_ac' ||
    parsed.stat === 'arcana_mana' ||
    parsed.stat === 'resolve_sp' ||
    parsed.stat === 'general_level'
      ? parsed.stat
      : 'general_level';
  const validCheck: AiDmStep1Response['checkType'] =
    parsed.checkType === 'dice_d20' || parsed.checkType === 'coin_flip' || parsed.checkType === 'none'
      ? parsed.checkType
      : 'dice_d20';

  return {
    plausible: parsed.plausible !== false,
    rejectionReason: parsed.rejectionReason || undefined,
    newWorldNote:
      parsed.newWorldNote && parsed.newWorldNote.truth
        ? {
            locationHint: parsed.newWorldNote.locationHint || 'Unscripted Area',
            truth: parsed.newWorldNote.truth,
          }
        : undefined,
    checkType: validCheck,
    stat: validStat,
    dc: typeof parsed.dc === 'number' ? parsed.dc : 12,
    rollMode: parsed.rollMode === 'advantage' || parsed.rollMode === 'disadvantage' ? parsed.rollMode : 'normal',
    coinBaseChancePct: typeof parsed.coinBaseChancePct === 'number' ? parsed.coinBaseChancePct : 50,
    stakesSummary: parsed.stakesSummary || 'Evaluate outcome.',
    failDamageFormula: parsed.failDamageFormula || undefined,
    failTarget: parsed.failTarget || 'actor',
    potentialStatuses: Array.isArray(parsed.potentialStatuses) ? parsed.potentialStatuses : [],
  };
}

export async function requestStep2Resolution(params: {
  config: AiDmConfig;
  actor: CombatantState;
  actionText: string;
  step1: AiDmStep1Response;
  outcome: AiDmCheckOutcome;
  worldContextJson: string;
}): Promise<AiDmStep2Response> {
  const systemPrompt = `You are the VoyageScript AI Game Master executing STEP 2 (Consequence Narration & World State Mutations).
${toneDirective(params.config.tonePreset)}

CRITICAL RULES:
1. Respect the roll result AND hidden \`dmWorldNotes\`.
   - Even on Nat 20, NEVER fabricate treasure or weaken established threats—reveal or execute against the true reality in \`dmWorldNotes\`.
   - On failure (especially Nat 1), apply \`failDamageRolled\` if > 0 via MODIFY_ENTITY_HP (e.g., negative \`delta\`), add appropriate statuses (ADD_STATUS), drop thrown/disarmed items onto the floor (TRANSFER_ITEM \`drop_to_floor\`), or trigger traps/SFX.
2. Only invent valid mutations from the exact list below:
   - MODIFY_ENTITY_HP: { "type": "MODIFY_ENTITY_HP", "targetKind": "hero"|"enemy", "targetName": string, "delta": number (negative=dmg, positive=heal), "reason": string }
   - ADD_STATUS: { "type": "ADD_STATUS", "targetKind": "hero"|"enemy", "targetName": string, "statusName": string, "stacks": number, "turns": number, "acDelta": number, "atkDelta": number, "skipTurns": number }
   - TRANSFER_ITEM: { "type": "TRANSFER_ITEM", "mode": "drop_to_floor"|"give_to_party"|"take_from_party"|"pickup_floor", "itemName": string, "quantity": number, "x": number, "y": number, "itemDef": { "type": "weapon"|"armor"|"consumable"|"treasure"|"quest", "rarity": "common"|"uncommon"|"rare", "description": string, "atkBonus": number } }
   - UPDATE_MAP_TILE: { "type": "UPDATE_MAP_TILE", "x": number, "y": number, "terrain": "grass"|"stone"|"wall"|"water"|"lava"|"door"|"trap"|string }
   - UNLOCK_DOOR: { "type": "UNLOCK_DOOR", "placementId": string, "doorName": string, "x": number, "y": number } (ALWAYS emit this whenever a door/gate placement is unlocked, pried open, picked, or broken!)
   - SPAWN_ENTITY: { "type": "SPAWN_ENTITY", "x": number, "y": number, "name": string, "tier": "minion"|"standard"|"elite"|"boss", "level": number, "description": string, "roamMode": "stationary"|"wander_chase", "startCombatImmediately": boolean }
     (NOTE: Engine overrides HP/AC/ATK strictly from \`level\` & \`tier\` via formula.ts so high-level threats stay deadly!)
   - SPAWN_CHEST: { "type": "SPAWN_CHEST", "x": number, "y": number, "name": string, "locked": boolean, "lockDc": number, "level": number }
   - CREATE_CONNECTED_MAP: { "type": "CREATE_CONNECTED_MAP", "name": string, "width": number, "height": number, "baseTerrain": "stone"|"grass"|"water", "borderTerrain": "wall", "portalFromX": number, "portalFromY": number, "portalLabel": string, "enterImmediately": boolean }
   - PLAY_AUDIO: { "type": "PLAY_AUDIO", "soundId": string (pick from availableAudioIds e.g. "sfx_hit", "sfx_trap", "sfx_chest", "sfx_door"), "volume": number, "asBgm": boolean }

RESPOND STRICTLY WITH VALID JSON MATCHING THIS SCHEMA:
{
  "narration": string,
  "newWorldNote": { "locationHint": string, "truth": string } | null,
  "mutations": AiDmMutation[],
  "consumeCombatTurn": boolean
}`;

  const userPrompt = `ACTING HERO: ${params.actor.name}
ACTION: "${params.actionText}"
STEP 1 STAKES: ${params.step1.stakesSummary}
EXECUTED CHECK OUTCOME: ${JSON.stringify(params.outcome)}

LIVE WORLD CONTEXT:
${params.worldContextJson}`;

  const raw = await callAiDmProvider(params.config, systemPrompt, userPrompt);
  const parsed = extractJsonObject<Partial<AiDmStep2Response>>(raw);
  return {
    narration: parsed.narration || 'The action resolves.',
    newWorldNote:
      parsed.newWorldNote && parsed.newWorldNote.truth
        ? {
            locationHint: parsed.newWorldNote.locationHint || 'Unscripted Detail',
            truth: parsed.newWorldNote.truth,
          }
        : undefined,
    mutations: Array.isArray(parsed.mutations) ? parsed.mutations : [],
    startCombatWithPlacementId: parsed.startCombatWithPlacementId,
    consumeCombatTurn: parsed.consumeCombatTurn,
  };
}

export async function requestOracleNote(params: {
  config: AiDmConfig;
  locationHint: string;
  oracleRoll: WorldOracleRoll;
  activeMapId: string;
  worldContextJson: string;
}): Promise<DmWorldNote> {
  const systemPrompt = `You are generating a SECRET behind-the-screen GM note (\`dmWorldNotes\`) for an unscripted location/feature BEFORE players roll anything.
${toneDirective(params.config.tonePreset)}
Use the 2d6 Oracle roll purely as an improv seed to establish objective ground truth (what is ACTUALLY down that hatch, behind that door, or inside that ruin—whether empty, dangerous, or guarded).
Respond strictly with JSON: { "locationHint": string, "truth": string }`;

  const userPrompt = `LOCATION/FEATURE: "${params.locationHint}"
2d6 ORACLE ROLL: [${params.oracleRoll.rolls[0]}, ${params.oracleRoll.rolls[1]}] = ${params.oracleRoll.total} — ${params.oracleRoll.guide}
CONTEXT:
${params.worldContextJson}`;

  const raw = await callAiDmProvider(params.config, systemPrompt, userPrompt);
  const parsed = extractJsonObject<{ locationHint?: string; truth?: string }>(raw);
  return {
    id: uid('note'),
    mapId: params.activeMapId,
    locationHint: parsed.locationHint || params.locationHint,
    oracleRolls: params.oracleRoll.rolls,
    oracleTotal: params.oracleRoll.total,
    oracleGuide: params.oracleRoll.guide,
    truth: parsed.truth || `Oracle [${params.oracleRoll.total}]: ${params.oracleRoll.guide}`,
    createdAt: new Date().toISOString(),
  };
}

export async function requestRollingSummary(params: {
  config: AiDmConfig;
  previousSummary: string;
  olderMessages: AiDmChatMessage[];
}): Promise<string> {
  const systemPrompt = `You maintain a concise Rolling Campaign Summary for an RPG AI GM.
Merge the previous summary with the older chat turns, keeping all persistent plot facts, NPCs met, hidden truths uncovered, lost/gained key items, map discoveries, and injuries in <= 180 words.
Respond strictly with JSON: { "summary": string }`;

  const userPrompt = `PREVIOUS SUMMARY:
${params.previousSummary || '(None)'}

OLDER MESSAGES TO MERGE:
${params.olderMessages.map((m) => `[${m.role}${m.actorName ? `:${m.actorName}` : ''}] ${m.text}`).join('\n')}`;

  const raw = await callAiDmProvider(params.config, systemPrompt, userPrompt);
  const parsed = extractJsonObject<{ summary?: string }>(raw);
  return parsed.summary?.trim() || params.previousSummary;
}
