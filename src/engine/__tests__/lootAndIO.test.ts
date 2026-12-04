import { describe, expect, it } from 'vitest';
import { openChest } from '../loot';
import { scenarioToZipBlob, importScenarioZip, importScenarioFile, importSaveVsp } from '../scenarioIO';
import { STARTER_SCENARIO } from '../../data/starterScenario';
import type { VoyageScriptSave } from '../../types/scenario';

describe('loot & scenarioIO', () => {
  it('opens chest within gold and item quantity bounds', () => {
    const chest = STARTER_SCENARIO.chests[0];
    const res = openChest(chest, () => 0.5);
    expect(res.gold).toBeGreaterThanOrEqual(chest.goldRange.min);
    expect(res.gold).toBeLessThanOrEqual(chest.goldRange.max);
    expect(res.items.length).toBeGreaterThan(0);
  });

  it('round-trips a scenario through .vss ZIP export and import', async () => {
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

  it('imports legacy .json scenario files via importScenarioFile', async () => {
    const file = new File([JSON.stringify(STARTER_SCENARIO)], 'legacy.json', { type: 'application/json' });
    const loaded = await importScenarioFile(file);
    expect(loaded.meta.id).toBe(STARTER_SCENARIO.meta.id);
    expect(loaded.characters).toHaveLength(STARTER_SCENARIO.characters.length);
  });

  it('validates and imports .vsp save files', async () => {
    const save: VoyageScriptSave = {
      format: 'voyagescript-save',
      version: 1,
      savedAt: '2026-12-04T09:00:00.000Z',
      scenarioId: STARTER_SCENARIO.meta.id,
      scenarioName: STARTER_SCENARIO.meta.name,
      currentMapId: STARTER_SCENARIO.maps![0].id,
      playerPos: { x: 4, y: 5 },
      playerFacing: 'S',
      heroes: [],
      globalVars: {},
      openedChestIds: ['c1'],
      resolvedEventIds: [],
      defeatedPlacementIds: [],
      unlockedDoorIds: [],
      partyGold: 120,
      inventory: [],
      equippedGear: {},
    };
    const file = new File([JSON.stringify(save)], 'test.vsp', { type: 'application/json' });
    const loaded = await importSaveVsp(file);
    expect(loaded.format).toBe('voyagescript-save');
    expect(loaded.playerPos).toEqual({ x: 4, y: 5 });
    expect(loaded.partyGold).toBe(120);
  });
});
