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

  it('resolves ran_monster, ran_hero, ran_all, var Target1 storage, and IsHero/IsMonster', () => {
    const hero2: CombatantState = { ...actor, instanceId: 'a2', name: 'Lyra', currentHp: 15 };
    const monster2: CombatantState = { ...enemy, instanceId: 'e2', name: 'Orc', shield: 0, currentHp: 20 };

    const blocks: EffectBlock[] = [
      { id: 't1', type: 'target_var', varName: 'Target1', scope: 'ran_monster' },
      { id: 'd1', type: 'damage', min: 5, max: 5, scope: 'Target1' },
      {
        id: 'if1',
        type: 'if',
        condition: { kind: 'is_monster', subject: 'Target1' },
        thenBlocks: [
          { id: 'dm1', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 4, targetScope: 'Target1' },
        ],
        elseBlocks: [],
      },
      { id: 'h1', type: 'heal', min: 5, max: 5, scope: 'ran_hero' },
      { id: 'ra1', type: 'damage', min: 2, max: 2, scope: 'ran_all' },
    ];

    // Deterministic RNG sequence (each randomInt also consumes 1 rng() call):
    // 1. ran_monster -> 0.9 (Orc), 2. dmg randomInt -> 0.0
    // 3. ran_hero -> 0.9 (Lyra), 4. heal randomInt -> 0.0
    // 5. ran_all -> 0.0 (Kaelen), 6. dmg randomInt -> 0.0
    const seq = [0.9, 0.0, 0.9, 0.0, 0.0, 0.0];
    let i = 0;
    const rng = () => seq[i++] ?? 0;

    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, hero2, enemy, monster2], rng);
    const updatedOrc = res.updatedCombatants.find((c) => c.instanceId === 'e2')!;
    const updatedLyra = res.updatedCombatants.find((c) => c.instanceId === 'a2')!;
    const updatedKaelen = res.updatedCombatants.find((c) => c.instanceId === 'a1')!;

    expect(updatedOrc.currentHp).toBe(15);
    expect(updatedOrc.localVars?.Burn.dict.dmg).toBe(4);
    expect(updatedLyra.currentHp).toBe(20);
    expect(updatedKaelen.currentHp).toBe(23);
  });

  it('revives a random fallen hero with ran_hero', () => {
    const fallenHero: CombatantState = { ...actor, instanceId: 'a2', name: 'Lyra', currentHp: 0 };
    const blocks: EffectBlock[] = [{ id: 'r1', type: 'revive', hp: 12, scope: 'ran_hero' }];
    const res = executeEffectBlocks(blocks, 'a1', 'e1', [actor, fallenHero, enemy], () => 0);
    expect(res.updatedCombatants.find((c) => c.instanceId === 'a2')!.currentHp).toBe(12);
  });
});
