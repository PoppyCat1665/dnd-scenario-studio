import { describe, expect, it } from 'vitest';
import { blocksToScript, scriptToBlocks, summarizeOutcomeRange } from '../scriptCodec';

describe('scriptCodec (Python-style)', () => {
  it('parses and serializes nested Python-style blocks cleanly', () => {
    const script = [
      'dmg(8..12, target)',
      'if target.hp < 50%:',
      '  dmg(4..6, target)',
      '  log("Execute!")',
    ].join('\n');

    const parsed = scriptToBlocks(script);
    expect(parsed.errors).toEqual([]);
    expect(parsed.blocks).toHaveLength(2);
    expect(summarizeOutcomeRange(parsed.blocks)).toBe('8–12 DMG • + conditional');

    const roundTrip = blocksToScript(parsed.blocks);
    expect(roundTrip).toBe(script);
  });

  it('reports syntax errors on invalid lines', () => {
    const parsed = scriptToBlocks('explode(999, moon)');
    expect(parsed.errors.length).toBeGreaterThan(0);
  });

  it('parses and round-trips ran_monster/ran_hero/ran_all, var Target1, and IsHero/IsMonster', () => {
    const script = [
      'var Target1 = ran_monster',
      'dmg(5..8, Target1)',
      'Target1.Burn["dmg"] += 2',
      'if IsMonster(Target1):',
      '  dmg(3, Target1)',
      'elif IsHero(Target1):',
      '  heal(4, Target1)',
      'dmg(2, ran_all)',
      'heal(3, ran_hero)',
    ].join('\n');

    const parsed = scriptToBlocks(script);
    expect(parsed.errors).toEqual([]);
    expect(blocksToScript(parsed.blocks)).toBe(script);
  });

  it('accepts ran_monsters / ran_heroes / IsHero shorthand aliases', () => {
    const parsed = scriptToBlocks(
      ['var Target1 = ran_monsters', 'if IsMonster:', '  dmg(4, Target1)'].join('\n')
    );
    expect(parsed.errors).toEqual([]);
    expect(blocksToScript(parsed.blocks)).toBe(
      ['var Target1 = ran_monster', 'if IsMonster(target):', '  dmg(4, Target1)'].join('\n')
    );
  });
});
