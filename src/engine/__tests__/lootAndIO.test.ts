import { describe, expect, it } from 'vitest';
import { openChest } from '../loot';
import { scenarioToZipBlob, importScenarioZip } from '../scenarioIO';
import { STARTER_SCENARIO } from '../../data/starterScenario';

describe('loot & scenarioIO', () => {
  it('opens chest within gold and item quantity bounds', () => {
    const chest = STARTER_SCENARIO.chests[0];
    const res = openChest(chest, () => 0.5);
    expect(res.gold).toBeGreaterThanOrEqual(chest.goldRange.min);
    expect(res.gold).toBeLessThanOrEqual(chest.goldRange.max);
    expect(res.items.length).toBeGreaterThan(0);
  });

  it('round-trips a scenario through ZIP export and import', async () => {
    const blob = await scenarioToZipBlob(STARTER_SCENARIO);
    const buf = await blob.arrayBuffer();
    const reimported = await importScenarioZip(buf);

    expect(reimported.meta.name).toBe(STARTER_SCENARIO.meta.name);
    expect(reimported.worldMarkdown).toBe(STARTER_SCENARIO.worldMarkdown);
    expect(reimported.characters).toHaveLength(STARTER_SCENARIO.characters.length);
    expect(reimported.enemies).toHaveLength(STARTER_SCENARIO.enemies.length);
    expect(reimported.chests).toHaveLength(STARTER_SCENARIO.chests.length);
    expect(reimported.maps).toHaveLength(STARTER_SCENARIO.maps!.length);
    expect(reimported.variables).toHaveLength(STARTER_SCENARIO.variables!.length);
  });
});
