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

  it('supports Python dict variables, global vars, and var_damage', () => {
    const blocks: EffectBlock[] = [
      { id: 's1', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 5, targetScope: 'target' },
      { id: 's2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
      { id: 'v1', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 1, targetScope: 'self' },
      {
        id: 'c1',
        type: 'if',
        condition: { kind: 'var_cmp', subject: 'target', varName: 'Burn', field: 'turns', op: '>', value: 0 },
        thenBlocks: [
          { id: 'vd1', type: 'var_damage', varScope: 'local', varName: 'Burn', field: 'dmg', targetScope: 'target' },
        ],
        elseBlocks: [],
      },
    ];

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, enemy]);
    const updatedEnemy = res.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    expect(updatedEnemy.localVars?.Burn.dict.dmg).toBe(5);
    expect(updatedEnemy.localVars?.Burn.dict.turns).toBe(2);
    expect(res.updatedGlobalVars.Doom.value).toBe(1);
    // 3 shield absorbs 3 of 5 Burn["dmg"] -> 2 HP dmg (8 -> 6 HP)
    expect(updatedEnemy.currentHp).toBe(6);
  });

  it('tracks dmgDealt for follow-up coin_flip heal_sp on lowest_sp_ally', () => {
    const allyLowSp: CombatantState = {
      ...actor,
      instanceId: 'a2',
      name: 'Lyra',
      maxSp: 100,
      currentSp: 20,
      currentHp: 30,
    };
    const allyHighSp: CombatantState = {
      ...actor,
      instanceId: 'a1',
      maxSp: 100,
      currentSp: 90,
      currentHp: 10,
    };
    const blocks: EffectBlock[] = [
      { id: 'd1', type: 'damage', min: 25, max: 25, scope: 'target' },
      {
        id: 'cf1',
        type: 'coin_flip',
        coins: 1,
        headsChanceFormula: '100',
        onHeads: [
          { id: 'hsp1', type: 'heal_sp', min: 0, max: 0, formula: 'dmgDealt * 0.2', scope: 'lowest_sp_ally' },
          { id: 'hhp1', type: 'heal', min: 4, max: 4, scope: 'lowest_hp_ally' },
        ],
        onTails: [],
      },
    ];

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [allyHighSp, allyLowSp, enemy], () => 0.1);
    const updatedLyra = res.updatedCombatants.find((c) => c.instanceId === 'a2')!;
    const updatedKaelen = res.updatedCombatants.find((c) => c.instanceId === 'a1')!;
    // 20% of 25 = 5 SP restored to Lyra (lowest SP ally: 20 -> 25)
    expect(updatedLyra.currentSp).toBe(25);
    // 4 HP healed on Kaelen (lowest HP ally: 10 -> 14)
    expect(updatedKaelen.currentHp).toBe(14);
  });

  it('supports var_apply (dict & single) and unit-exclusive var blocks', () => {
    const blocks: EffectBlock[] = [
      {
        id: 'va1',
        type: 'var_apply',
        varScope: 'local',
        varName: 'Burn',
        op: 'add',
        dictValues: { dmg: 3, count: 2 },
        targetScope: 'target',
      },
      {
        id: 'va2',
        type: 'var_apply',
        varScope: 'global',
        varName: 'Doom',
        op: 'add',
        amount: 2,
        targetScope: 'self',
      },
      { id: 'v1', type: 'var', varName: 'Charge', op: 'add', amount: 1, targetScope: 'self' },
      { id: 'v2', type: 'var', varName: 'Marked', op: 'set', amount: 1, targetScope: 'target' },
    ];

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, enemy]);
    const updatedActor = res.updatedCombatants.find((c) => c.instanceId === 'a1')!;
    const updatedEnemy = res.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    expect(updatedEnemy.localVars?.Burn.dict).toEqual({ dmg: 3, count: 2 });
    expect(res.updatedGlobalVars.Doom.value).toBe(2);
    expect(updatedActor.localVars?.Charge.value).toBe(1);
    expect(updatedEnemy.localVars?.Marked.value).toBe(1);
  });
});
