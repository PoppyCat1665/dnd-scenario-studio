import { describe, expect, it } from 'vitest';
import { blocksToScript, scriptToBlocks, summarizeOutcomeRange } from '../scriptCodec';

describe('scriptCodec', () => {
  it('parses and serializes nested blocks cleanly', () => {
    const script = [
      'deal 8..12 damage to target',
      'if target.hp < 50% {',
      '  deal 4..6 damage to target',
      '  log "Execute!"',
      '}',
    ].join('\n');

    const parsed = scriptToBlocks(script);
    expect(parsed.errors).toEqual([]);
    expect(parsed.blocks).toHaveLength(2);
    expect(summarizeOutcomeRange(parsed.blocks)).toBe('8–12 DMG • + conditional');

    const roundTrip = blocksToScript(parsed.blocks);
    expect(roundTrip).toBe(script);
  });

  it('reports syntax errors on invalid lines', () => {
    const parsed = scriptToBlocks('explode 999 to moon');
    expect(parsed.errors.length).toBeGreaterThan(0);
  });
});
