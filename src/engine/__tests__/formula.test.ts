import { describe, expect, it } from 'vitest';
import { evaluateFormula, validateFormula } from '../formula';
import { scriptToBlocks, validateBlocks } from '../scriptCodec';
import { executeEffectBlocks } from '../scriptRunner';
import type { CombatantState } from '../../types/scenario';

describe('formula & live validation', () => {
  const actor: CombatantState = {
    instanceId: 'a1',
    sourceId: 'c1',
    kind: 'character',
    name: 'Hero',
    maxHp: 30,
    currentHp: 30,
    shield: 0,
    ac: 15,
    initiative: 12,
    buffs: [],
    skills: [],
    localVars: {
      Charge: { mode: 'single', value: 4, potency: 0, count: 0 },
    },
  };

  const target: CombatantState = {
    instanceId: 'e1',
    sourceId: 'en1',
    kind: 'enemy',
    name: 'Raider',
    maxHp: 40,
    currentHp: 40,
    shield: 0,
    ac: 13,
    initiative: 10,
    buffs: [],
    skills: [],
    localVars: {
      Burn: { mode: 'potency_count', value: 0, potency: 3, count: 2 },
    },
  };

  it('evaluates Burn * 10 and complex expressions', () => {
    const res = evaluateFormula('Burn * 10 + actor.Charge', { actor, target, globalVars: {} });
    expect(res.error).toBeNull();
    expect(res.value).toBe(34);
  });

  it('detects invalid formulas and blocks in live validation', () => {
    expect(validateFormula('Burn * (10 + 2')).not.toBeNull();
    expect(validateFormula('Burn * 10')).toBeNull();

    const parsed = scriptToBlocks('deal("Burn * ) damage", target)');
    expect(parsed.errors.length).toBeGreaterThan(0);

    const blkErrors = validateBlocks([
      { id: '1', type: 'damage', min: 0, max: 0, formula: 'Burn * (', scope: 'target' },
    ]);
    expect(blkErrors.length).toBeGreaterThan(0);
  });

  it('executes unified dmg(10 * Burn.potency, target) and dmg(Burn.count * Burn.potency, all_enemy)', () => {
    const parsed = scriptToBlocks('dmg(10 * Burn.potency, target)');
    expect(parsed.errors).toEqual([]);
    const run = executeEffectBlocks(parsed.blocks, 'a1', 'e1', [actor, target]);
    const updated = run.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    expect(updated.currentHp).toBe(10); // 40 - (10 * 3) = 10

    const parsedAll = scriptToBlocks('dmg(Burn.count * Burn.potency, all_enemy)');
    expect(parsedAll.errors).toEqual([]);
    const runAll = executeEffectBlocks(parsedAll.blocks, 'a1', 'e1', [actor, target]);
    expect(runAll.updatedCombatants.find((c) => c.instanceId === 'e1')!.currentHp).toBe(34); // 40 - (2 * 3)
  });

  it('supports if / elif / else, has_item, give/take item, and weighted coin_flip', () => {
    const script = [
      'if has_item("Sunstone Shard", 1):',
      '  take_item("Sunstone Shard", 1)',
      '  log("Quest complete!")',
      'elif actor.hp < 50%:',
      '  log("Low HP")',
      'else:',
      '  give_item("Flower", 2)',
      'flip_coins(2, "100"):',
      '  if_heads:',
      '    dmg(3, target)',
    ].join('\n');

    const parsed = scriptToBlocks(script);
    expect(parsed.errors).toEqual([]);

    const run = executeEffectBlocks(parsed.blocks, 'a1', 'e1', [actor, target], Math.random, {}, []);
    expect(run.updatedInventory.some((e) => e.item.name === 'Flower' && e.quantity === 2)).toBe(true);
    const updated = run.updatedCombatants.find((c) => c.instanceId === 'e1')!;
    expect(updated.currentHp).toBe(34); // 40 - (2 * 3) = 34
  });
});
