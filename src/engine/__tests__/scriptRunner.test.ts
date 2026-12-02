import { describe, expect, it } from 'vitest';
import { executeEffectBlocks } from '../scriptRunner';
import type { CombatantState, EffectBlock } from '../../types/scenario';

describe('scriptRunner', () => {
  const actor: CombatantState = {
    instanceId: 'a1',
    sourceId: 'c1',
    kind: 'character',
    name: 'Kaelen',
    maxHp: 30,
    currentHp: 25,
    shield: 0,
    ac: 16,
    initiative: 15,
    buffs: [],
    skills: [],
  };

  const enemy: CombatantState = {
    instanceId: 'e1',
    sourceId: 'en1',
    kind: 'enemy',
    name: 'Goblin',
    maxHp: 20,
    currentHp: 8,
    shield: 3,
    ac: 13,
    initiative: 10,
    buffs: [],
    skills: [],
  };

  it('auto-executes damage within predetermined range and triggers hp condition', () => {
    const blocks: EffectBlock[] = [
      { id: '1', type: 'damage', min: 5, max: 5, scope: 'target' },
      {
        id: '2',
        type: 'if',
        condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
        thenBlocks: [{ id: '3', type: 'damage', min: 4, max: 4, scope: 'target' }],
        elseBlocks: [],
      },
    ];

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, enemy]);
    const updatedEnemy = res.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    // 3 shield absorbs first 3 of 5 dmg -> 2 HP dmg (8 -> 6 HP), then 4 bonus dmg -> 2 HP
    expect(updatedEnemy.shield).toBe(0);
    expect(updatedEnemy.currentHp).toBe(2);
  });

  it('supports Limbus-style potency/count stacks, global vars, and var_damage', () => {
    const blocks: EffectBlock[] = [
      { id: 's1', type: 'stack_mod', varName: 'Burn', potencyDelta: 5, countDelta: 2, op: 'add', targetScope: 'target' },
      { id: 'v1', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 1, targetScope: 'self' },
      {
        id: 'c1',
        type: 'if',
        condition: { kind: 'var_cmp', subject: 'target', varName: 'Burn', field: 'count', op: '>', value: 0 },
        thenBlocks: [
          { id: 'vd1', type: 'var_damage', varScope: 'local', varName: 'Burn', field: 'potency', targetScope: 'target' },
        ],
        elseBlocks: [],
      },
    ];

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, enemy]);
    const updatedEnemy = res.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    expect(updatedEnemy.localVars?.Burn.potency).toBe(5);
    expect(updatedEnemy.localVars?.Burn.count).toBe(2);
    expect(res.updatedGlobalVars.Doom.value).toBe(1);
    // 3 shield absorbs 3 of 5 Burn potency damage -> 2 HP dmg (8 -> 6 HP)
    expect(updatedEnemy.currentHp).toBe(6);
  });
});
