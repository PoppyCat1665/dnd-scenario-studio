import { describe, expect, it } from 'vitest';
import {
  P2PRoomRelay,
  ScenarioChunkAssembler,
  SessionStorageControllerStore,
  generateInviteLink,
  parseInviteLink,
} from './harness/p2pRelayHarness';
import {
  cloneStarterScenario,
  exportScenarioToVssFile,
  importScenarioFromVssFile,
} from './harness/scenarioFixtures';
import { SplitWorldHarness } from './harness/worldHarness';

describe('E2E Harness Sanity Smoke', () => {
  it('round-trips a starter scenario with onCombatEnter/onAmbush scripts through .vss', async () => {
    const scenario = cloneStarterScenario({ aggroRadius: 3 });
    const vssFile = await exportScenarioToVssFile(scenario);
    const loaded = await importScenarioFromVssFile(vssFile);

    expect(loaded.meta.id).toBe(scenario.meta.id);
    expect(loaded.characters[0].onCombatEnter?.length).toBeGreaterThan(0);
    expect(loaded.characters[0].onAmbush?.length).toBeGreaterThan(0);
    expect(loaded.rules?.aggroRadius).toBe(3);
  });

  it('simulates P2P invite link, 1-hero-per-player lobby claim, chunked scenario sync, and reconnect', () => {
    const scenario = cloneStarterScenario();
    const link = generateInviteLink('https://voyagescript.example.com/', 'ROOM42');
    expect(parseInviteLink(link)).toEqual({ mode: 'play', roomCode: 'ROOM42' });

    const store = new SessionStorageControllerStore();
    const hostCtrl = store.getOrCreateControllerId('ROOM42', 'ctrl_host');
    const peerCtrl = 'ctrl_peer_1';

    const relay = new P2PRoomRelay({
      roomCode: 'ROOM42',
      hostPeerId: 'peer_host',
      hostControllerId: hostCtrl,
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', peerCtrl, 'Alice');

    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: hostCtrl, characterId: 'char_kael' }).accepted).toBe(true);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: peerCtrl, characterId: 'char_kael' }).accepted).toBe(false);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: peerCtrl, characterId: 'char_lyra' }).accepted).toBe(true);

    const started = relay.startMatch('tr_smoke');
    expect(started.activeHeroIds).toEqual(['char_kael', 'char_lyra']);
    expect(started.benchedHeroIds.length).toBe(scenario.characters.length - 2);

    const peerInbox = relay.peerInboxes.get(peerCtrl) ?? [];
    let syncedScenario = null;
    if (started.usedFastPath) {
      expect(started.chunkBroadcasts).toEqual([]);
      const payloadMsg = peerInbox.find((m) => m.type === 'ScenarioPayload');
      if (payloadMsg && payloadMsg.type === 'ScenarioPayload') {
        syncedScenario = payloadMsg.scenario;
      }
    } else {
      const assembler = new ScenarioChunkAssembler();
      for (const chunk of started.chunkBroadcasts) {
        syncedScenario = assembler.pushChunk(chunk);
      }
    }
    expect(syncedScenario?.meta.id).toBe(scenario.meta.id);
  });

  it('exercises real dice/scriptRunner/aiDmEngine through SplitWorldHarness', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });

    const firstEnemy = world.liveEnemies[0];
    world.moveHero('char_kael', firstEnemy.x, firstEnemy.y);
    world.moveHero('char_lyra', firstEnemy.x + 10, firstEnemy.y + 10);

    const enc = world.startEncounterAtTile('char_kael', { x: firstEnemy.x, y: firstEnemy.y });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();

    // Free-roamer steps onto combatTile and joins post-action with SP coin-flip ambush
    const moveRes = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(moveRes.bufferedJoin).toBe(true);

    const drainRes = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drainRes.joinedHeroIds).toEqual(['char_lyra']);
    expect(drainRes.ambushes[0].ambushTriggered).toBe(true);

    const aiRes = world.handleAiDmMutationsAsHost('host', [
      { type: 'MODIFY_ENTITY_HP', targetKind: 'hero', targetId: 'char_kael', delta: -2 },
    ]);
    expect(aiRes.accepted).toBe(true);
    expect(aiRes.note?.oracleRolls).toHaveLength(2);
  });
});
