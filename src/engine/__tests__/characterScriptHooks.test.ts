import { describe, expect, it } from 'vitest';
import { STARTER_SCENARIO } from '../../data/starterScenario';
import type { CombatantState, EffectBlock, Scenario } from '../../types/scenario';
import { tossCoin } from '../dice';
import { importScenarioFile, importScenarioZip, scenarioToZipBlob } from '../scenarioIO';
import { executeEffectBlocks } from '../scriptRunner';

function computeSpHeadsChancePct(spCur: number, spMax: number): number {
  if (spMax <= 0) return 85;
  return Math.max(15, Math.min(90, Math.round(25 + (spCur / spMax) * 60)));
}

describe('characterScriptHooks & M1 schemas', () => {
  it('preserves Character.onCombatEnter, Character.onAmbush, ScenarioRules.aggroRadius, and MapPlacement.aggroRadius across .vss ZIP and JSON round-trips', async () => {
    const onCombatEnter: EffectBlock[] = [
      { id: 'ce_1', type: 'shield', min: 4, max: 4, scope: 'self' },
      { id: 'ce_2', type: 'log', message: 'Entered combat!' },
    ];
    const onAmbush: EffectBlock[] = [
      { id: 'amb_1', type: 'damage', min: 7, max: 7, scope: 'target' },
      { id: 'amb_2', type: 'log', message: 'Ambush strike!' },
    ];

    const baseMaps = structuredClone(STARTER_SCENARIO.maps ?? []);
    if (baseMaps.length > 0 && baseMaps[0].placements.length > 0) {
      baseMaps[0].placements[0] = {
        ...baseMaps[0].placements[0],
        aggroRadius: 3.5,
      };
    }

    const scenario: Scenario = {
      ...structuredClone(STARTER_SCENARIO),
      characters: STARTER_SCENARIO.characters.map((ch, idx) =>
        idx === 0 ? { ...ch, onCombatEnter, onAmbush } : ch
      ),
      rules: {
        ...STARTER_SCENARIO.rules!,
        aggroRadius: 2.5,
      },
      maps: baseMaps,
    };

    // 1. .vss ZIP round-trip
    const zipBlob = await scenarioToZipBlob(scenario);
    const zipBuf = await zipBlob.arrayBuffer();
    const fromZip = await importScenarioZip(zipBuf);

    expect(fromZip.characters[0].onCombatEnter).toEqual(onCombatEnter);
    expect(fromZip.characters[0].onAmbush).toEqual(onAmbush);
    expect(fromZip.rules?.aggroRadius).toBe(2.5);
    if (baseMaps.length > 0 && baseMaps[0].placements.length > 0) {
      expect(fromZip.maps?.[0].placements[0].aggroRadius).toBe(3.5);
    }

    // 2. JSON file round-trip
    const jsonFile = new File([JSON.stringify(scenario)], 'scenario.json', { type: 'application/json' });
    const fromJson = await importScenarioFile(jsonFile);

    expect(fromJson.characters[0].onCombatEnter).toEqual(onCombatEnter);
    expect(fromJson.characters[0].onAmbush).toEqual(onAmbush);
    expect(fromJson.rules?.aggroRadius).toBe(2.5);
    if (baseMaps.length > 0 && baseMaps[0].placements.length > 0) {
      expect(fromJson.maps?.[0].placements[0].aggroRadius).toBe(3.5);
    }
  });

  it('executes onAmbush against an explicit random living enemy target vs falling back to actor when primaryTargetId is undefined', () => {
    const hero: CombatantState = {
      instanceId: 'hero_1',
      sourceId: 'c1',
      kind: 'character',
      name: 'Veyra',
      maxHp: 30,
      currentHp: 30,
      shield: 0,
      ac: 15,
      initiative: 14,
      buffs: [],
      skills: [],
      onAmbush: [{ id: 'amb_dmg', type: 'damage', min: 8, max: 8, scope: 'target' }],
    };

    const enemyA: CombatantState = {
      instanceId: 'enemy_1',
      sourceId: 'e1',
      kind: 'enemy',
      name: 'Goblin Scout',
      maxHp: 20,
      currentHp: 20,
      shield: 0,
      ac: 12,
      initiative: 10,
      buffs: [],
      skills: [],
    };

    const enemyB: CombatantState = {
      instanceId: 'enemy_2',
      sourceId: 'e2',
      kind: 'enemy',
      name: 'Goblin Brute',
      maxHp: 25,
      currentHp: 25,
      shield: 0,
      ac: 13,
      initiative: 8,
      buffs: [],
      skills: [],
    };

    // Explicit target enemy_2 (simulating random living enemy selection before executeEffectBlocks)
    const targetedRes = executeEffectBlocks(hero.onAmbush!, 'hero_1', 'enemy_2', [hero, enemyA, enemyB]);
    expect(targetedRes.updatedCombatants.find((c) => c.instanceId === 'hero_1')!.currentHp).toBe(30);
    expect(targetedRes.updatedCombatants.find((c) => c.instanceId === 'enemy_1')!.currentHp).toBe(20);
    expect(targetedRes.updatedCombatants.find((c) => c.instanceId === 'enemy_2')!.currentHp).toBe(17);

    // Without primaryTargetId, `target` scope falls back to actor
    const fallbackRes = executeEffectBlocks(hero.onAmbush!, 'hero_1', undefined, [hero, enemyA, enemyB]);
    expect(fallbackRes.updatedCombatants.find((c) => c.instanceId === 'hero_1')!.currentHp).toBe(22);
    expect(fallbackRes.updatedCombatants.find((c) => c.instanceId === 'enemy_1')!.currentHp).toBe(20);
    expect(fallbackRes.updatedCombatants.find((c) => c.instanceId === 'enemy_2')!.currentHp).toBe(25);
  });

  it('executes onCombatEnter with self and all_enemies scopes without touching allies', () => {
    const joiningHero: CombatantState = {
      instanceId: 'hero_joiner',
      sourceId: 'c2',
      kind: 'character',
      name: 'Kaelen',
      maxHp: 30,
      currentHp: 30,
      shield: 0,
      ac: 16,
      initiative: 12,
      buffs: [],
      skills: [],
      onCombatEnter: [
        { id: 'ce_shield', type: 'shield', min: 5, max: 5, scope: 'self' },
        { id: 'ce_aoe', type: 'damage', min: 3, max: 3, scope: 'all_enemies' },
      ],
    };

    const allyHero: CombatantState = {
      ...joiningHero,
      instanceId: 'hero_ally',
      name: 'Lyra',
      shield: 0,
      onCombatEnter: undefined,
    };

    const livingEnemy: CombatantState = {
      instanceId: 'enemy_1',
      sourceId: 'e1',
      kind: 'enemy',
      name: 'Skeleton',
      maxHp: 15,
      currentHp: 15,
      shield: 0,
      ac: 12,
      initiative: 9,
      buffs: [],
      skills: [],
    };

    const deadEnemy: CombatantState = {
      ...livingEnemy,
      instanceId: 'enemy_dead',
      name: 'Fallen Skeleton',
      currentHp: 0,
    };

    const res = executeEffectBlocks(joiningHero.onCombatEnter!, 'hero_joiner', undefined, [
      joiningHero,
      allyHero,
      livingEnemy,
      deadEnemy,
    ]);

    expect(res.updatedCombatants.find((c) => c.instanceId === 'hero_joiner')!.shield).toBe(5);
    expect(res.updatedCombatants.find((c) => c.instanceId === 'hero_ally')!.shield).toBe(0);
    expect(res.updatedCombatants.find((c) => c.instanceId === 'enemy_1')!.currentHp).toBe(12);
    expect(res.updatedCombatants.find((c) => c.instanceId === 'enemy_dead')!.currentHp).toBe(0);
  });

  it('computes SP-weighted headsChancePct and resolves tossCoin across low/mid/high SP, spMax === 0, and RNG boundaries', () => {
    // Low SP (0 / 100 -> 25%)
    const lowPct = computeSpHeadsChancePct(0, 100);
    expect(lowPct).toBe(25);
    expect(tossCoin(() => 0, lowPct)).toBe('Heads');
    expect(tossCoin(() => 0.2499, lowPct)).toBe('Heads');
    expect(tossCoin(() => 0.25, lowPct)).toBe('Tails');
    expect(tossCoin(() => 0.999, lowPct)).toBe('Tails');

    // Mid SP (50 / 100 -> 55%)
    const midPct = computeSpHeadsChancePct(50, 100);
    expect(midPct).toBe(55);
    expect(tossCoin(() => 0.5499, midPct)).toBe('Heads');
    expect(tossCoin(() => 0.55, midPct)).toBe('Tails');

    // High SP (100 / 100 -> 85%)
    const highPct = computeSpHeadsChancePct(100, 100);
    expect(highPct).toBe(85);
    expect(tossCoin(() => 0.8499, highPct)).toBe('Heads');
    expect(tossCoin(() => 0.85, highPct)).toBe('Tails');

    // Over-max SP clamps to 90%, negative SP clamps to 15%
    expect(computeSpHeadsChancePct(200, 100)).toBe(90);
    expect(computeSpHeadsChancePct(-50, 100)).toBe(15);

    // spMax === 0 falls back safely to 85% (matching PlayAdventure spPct = 100)
    const zeroMaxPct = computeSpHeadsChancePct(0, 0);
    expect(zeroMaxPct).toBe(85);
    expect(tossCoin(() => 0.8499, zeroMaxPct)).toBe('Heads');
    expect(tossCoin(() => 0.85, zeroMaxPct)).toBe('Tails');
  });
});
