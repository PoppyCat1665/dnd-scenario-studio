import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateDiceFormula } from '../formula';
import {
  applyAiDmMutations,
  callAiDmProvider,
  computeScaledEntityStats,
  DEFAULT_AI_DM_CONFIG,
  executeAiDmCheck,
  extractJsonObject,
  fetchGeminiModels,
  rollWorldOracle,
  supportsGeminiThinkingLevel,
  type MutableAiWorldState,
} from '../aiDmEngine';
import { STARTER_SCENARIO } from '../../data/starterScenario';
import type { CombatantState } from '../../types/scenario';
import type { AiDmStep1Response } from '../../types/aiDm';

function makeDummyHero(overrides: Partial<CombatantState> = {}): CombatantState {
  return {
    instanceId: 'hero_1',
    sourceId: 'char_1',
    kind: 'character',
    name: 'Alden',
    level: 4,
    atkBonus: 4,
    maxHp: 40,
    currentHp: 40,
    maxSp: 100,
    currentSp: 80,
    maxMana: 50,
    currentMana: 40,
    shield: 0,
    ac: 16,
    initiative: 12,
    buffs: [],
    skills: [],
    localVars: {},
    ...overrides,
  };
}

function makeWorldState(): MutableAiWorldState {
  const hero = makeDummyHero();
  return {
    liveMaps: JSON.parse(JSON.stringify(STARTER_SCENARIO.maps ?? [])),
    liveEnemiesCatalog: JSON.parse(JSON.stringify(STARTER_SCENARIO.enemies)),
    liveChests: JSON.parse(JSON.stringify(STARTER_SCENARIO.chests)),
    liveCustomTerrains: [],
    liveEnemies: [
      {
        id: 'en_live_1',
        x: 5,
        y: 3,
        enemyIds: [STARTER_SCENARIO.enemies[0]?.id ?? 'goblin'],
        label: 'Goblin Scout',
        ambushable: true,
        roamMode: 'wander_chase',
        chasing: false,
        facing: 'W',
      },
    ],
    floorItems: [],
    currentMapId: STARTER_SCENARIO.maps?.[0]?.id ?? 'map_1',
    partyPos: { x: 2, y: 3 },
    playerFacing: 'E',
    heroes: [hero],
    combatants: [],
    turnIndex: 0,
    globalVars: {},
    openedChestIds: [],
    resolvedEventIds: [],
    defeatedPlacementIds: [],
    unlockedDoorIds: [],
    equippedGear: {
      hero_1: {
        weapon: {
          id: 'wpn_broadsword',
          name: 'Iron Broadsword',
          type: 'weapon',
          rarity: 'uncommon',
          description: '+4 ATK',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
          atkBonus: 4,
        },
      },
    },
    partyGold: 50,
    inventory: [
      {
        item: {
          id: 'it_torch',
          name: 'Torch',
          type: 'consumable',
          rarity: 'common',
          description: 'Lights dark corners.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
        },
        quantity: 2,
      },
    ],
  };
}

describe('aiDmEngine', () => {
  it('evaluates dice + variable formulas cleanly via evaluateDiceFormula', () => {
    const hero = makeDummyHero({ level: 3 });
    const seq = [0.0, 0.99]; // 1d6 -> 1, 1d6 -> 6
    let idx = 0;
    const rng = () => seq[idx++ % seq.length];

    const res = evaluateDiceFormula('2d6 + level * 2', { actor: hero, globalVars: {} }, rng);
    expect(res.error).toBeNull();
    expect(res.rolls).toHaveLength(1);
    expect(res.rolls[0].results).toEqual([1, 6]);
    expect(res.value).toBe(7 + 6);
  });

  it('enforces threat-tier HP, AC & damage scaling via formula.ts', () => {
    const bossStats = computeScaledEntityStats(15, 'boss', {
      coinHeadsFormula: '50',
      trapDc: 12,
      trapDamageFormula: '4',
      turnOrderMode: 'initiative',
      critMin: 20,
      fumbleMax: 1,
      customDiceSides: [20],
      hpPerLevelFormula: '10',
      dmgPerLevelFormula: 'level * 2',
    });
    const minionStats = computeScaledEntityStats(2, 'minion');
    expect(bossStats.level).toBe(15);
    expect(bossStats.maxHp).toBeGreaterThanOrEqual(400);
    expect(bossStats.ac).toBeGreaterThanOrEqual(20);
    expect(bossStats.dmgMax).toBeGreaterThan(minionStats.dmgMax * 3);
  });

  it('executes pure-luck d20 checks (no stat modifier) and weighted coin flips accurately', () => {
    const hero = makeDummyHero({ atkBonus: 6, level: 5 });

    const diceStep: AiDmStep1Response = {
      plausible: true,
      checkType: 'dice_d20',
      stat: 'might_atk',
      dc: 18,
      rollMode: 'normal',
      stakesSummary: 'Leap the chasm',
      failDamageFormula: '1d6 + 2',
    };
    const nat20Outcome = executeAiDmCheck(diceStep, hero, {}, () => 0.999);
    expect(nat20Outcome.total).toBe(20);
    expect(nat20Outcome.isNat20).toBe(true);
    expect(nat20Outcome.success).toBe(true);

    const nat1Outcome = executeAiDmCheck(diceStep, hero, {}, () => 0.0);
    expect(nat1Outcome.total).toBe(1);
    expect(nat1Outcome.isNat1).toBe(true);
    expect(nat1Outcome.success).toBe(false);
    expect(nat1Outcome.failDamageRolled).toBe(3); // 1 + 2

    const coinStep: AiDmStep1Response = {
      plausible: true,
      checkType: 'coin_flip',
      stat: 'might_atk',
      coinBaseChancePct: 50,
      stakesSummary: 'Smash rusted gate',
    };
    const coinOutcome = executeAiDmCheck(coinStep, hero, {}, () => 0.65);
    expect(coinOutcome.statWeightDelta).toBe(28); // atkBonus(6)*3 + level(5)*2 = 28
    expect(coinOutcome.weightedPct).toBe(78);
    expect(coinOutcome.coinResult).toBe('Heads'); // 0.65 * 100 = 65 < 78
    expect(coinOutcome.success).toBe(true);
  });

  it('extracts JSON from raw or markdown-fenced strings', () => {
    const raw = 'Here is the result:\n```json\n{"plausible":true,"checkType":"dice_d20"}\n```';
    const parsed = extractJsonObject<{ plausible: boolean; checkType: string }>(raw);
    expect(parsed.plausible).toBe(true);
    expect(parsed.checkType).toBe('dice_d20');

    const oracle = rollWorldOracle(() => 0.5);
    expect(oracle.total).toBe(8);
  });

  it('applies all AI DM mutations safely including dropping equipped sword to floor and creating connected maps', () => {
    const initial = makeWorldState();
    const res = applyAiDmMutations(
      [
        {
          type: 'TRANSFER_ITEM',
          mode: 'drop_to_floor',
          itemName: 'Iron Broadsword',
          x: 5,
          y: 3,
        },
        {
          type: 'MODIFY_ENTITY_HP',
          targetKind: 'hero',
          targetName: 'Alden',
          delta: -7,
          reason: 'Slip',
        },
        {
          type: 'ADD_STATUS',
          targetKind: 'hero',
          targetName: 'Alden',
          statusName: 'Disarmed',
          stacks: 1,
        },
        {
          type: 'UPDATE_MAP_TILE',
          x: 4,
          y: 3,
          terrain: 'lava',
        },
        {
          type: 'SPAWN_ENTITY',
          x: 6,
          y: 3,
          name: 'Sewer Behemoth',
          tier: 'elite',
          level: 15,
        },
        {
          type: 'SPAWN_CHEST',
          x: 7,
          y: 4,
          name: 'Flooded Lockbox',
          locked: true,
          lockDc: 14,
          level: 5,
        },
        {
          type: 'CREATE_CONNECTED_MAP',
          name: 'Drowned Cistern',
          width: 10,
          height: 8,
          portalFromX: 3,
          portalFromY: 3,
          enterImmediately: true,
        },
        {
          type: 'PLAY_AUDIO',
          soundId: 'sfx_hit',
          volume: 0.9,
        },
      ],
      initial,
      undefined,
      []
    );

    expect(res.nextState.equippedGear.hero_1.weapon).toBeUndefined();
    expect(res.nextState.floorItems).toHaveLength(1);
    expect(res.nextState.floorItems[0].item.name).toBe('Iron Broadsword');
    expect(res.nextState.heroes[0].currentHp).toBe(33);
    expect(res.nextState.heroes[0].localVars?.Disarmed?.value).toBe(1);
    expect(res.nextState.liveMaps).toHaveLength(initial.liveMaps.length + 1);
    expect(res.nextState.currentMapId).toBe(res.nextState.liveMaps[res.nextState.liveMaps.length - 1].id);
    expect(res.nextState.liveChests).toHaveLength(initial.liveChests.length + 1);
    expect(res.nextState.liveEnemiesCatalog.some((e) => e.name === 'Sewer Behemoth' && e.maxHp > 200)).toBe(true);
    expect(res.soundTriggers).toEqual([{ soundId: 'sfx_hit', volume: 0.9 }]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults Gemini to gemini-4-hydrogen with medium reasoningTier and detects 3+/4+ models', () => {
    expect(DEFAULT_AI_DM_CONFIG.model).toBe('gemini-4-hydrogen');
    expect(DEFAULT_AI_DM_CONFIG.reasoningTier).toBe('medium');
    expect(supportsGeminiThinkingLevel('gemini-4-hydrogen')).toBe(true);
    expect(supportsGeminiThinkingLevel('gemini-3.8-flash')).toBe(true);
    expect(supportsGeminiThinkingLevel('gemini-3.5-flash-lite')).toBe(true);
    expect(supportsGeminiThinkingLevel('gemini-2.5-flash-lite')).toBe(false);
    expect(supportsGeminiThinkingLevel('gemini-2.5-flash')).toBe(false);
  });

  it('sends thinkingConfig.thinkingLevel for Gemini 3+/4+ and omits it for legacy 2.5 models', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await callAiDmProvider(
      { ...DEFAULT_AI_DM_CONFIG, apiKey: 'test-key', model: 'gemini-4-hydrogen', reasoningTier: 'high' },
      'sys',
      'user'
    );
    const body1 = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body1.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
    expect(body1.generationConfig.thinking_budget).toBeUndefined();

    await callAiDmProvider(
      { ...DEFAULT_AI_DM_CONFIG, apiKey: 'test-key', model: 'gemini-2.5-flash-lite', reasoningTier: 'high' },
      'sys',
      'user'
    );
    const body2 = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(body2.generationConfig.thinkingConfig).toBeUndefined();
    expect(body2.generationConfig.thinking_budget).toBeUndefined();
  });

  it('filters fetched Gemini models to generateContent text models only', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-2.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-live', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const ids = await fetchGeminiModels('https://generativelanguage.googleapis.com/v1beta', 'AIzaTest');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models?key=AIzaTest'
    );
    expect(ids).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
  });
});
