import { describe, expect, it } from 'vitest';
import { blocksToScript, scriptToBlocks, summarizeOutcomeRange } from '../scriptCodec';

describe('scriptCodec (Python-style)', () => {
  it('parses and serializes nested Python-style blocks cleanly', () => {
    const script = [
      'deal(8..12, target)',
      'if target.hp < 50%:',
      '  deal(4..6, target)',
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
});
