import { describe, expect, it } from 'vitest';
import type { Character } from '../../src/types/scenario';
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

function createHero(id: string, name: string, role: string, maxSp = 10): Character {
  return {
    id,
    name,
    role,
    level: 3,
    maxHp: 28,
    maxSp,
    spRegen: 2,
    ac: 14,
    backstory: `${name} joined the Eldervale expedition.`,
    skills: [
      {
        id: `sk_${id}_main`,
        name: 'Expedition Strike',
        description: 'Reliable strike.',
        target: 'single_monster',
        blocks: [{ id: `blk_${id}_dmg`, type: 'damage', min: 7, max: 7, scope: 'target' }],
      },
    ],
    onCombatEnter: [
      { id: `ce_${id}_shield`, type: 'shield', min: 4, max: 4, scope: 'self' },
      { id: `ce_${id}_log`, type: 'log', message: `${name} enters combat ready!` },
    ],
    onAmbush: [
      { id: `amb_${id}_dmg`, type: 'damage', min: 6, max: 6, scope: 'target' },
      { id: `amb_${id}_log`, type: 'log', message: `${name} strikes from the shadows!` },
    ],
  };
}

describe('Tier 4: Real-World Application Scenarios', () => {
  it('Journey 1: 4-Player Co-op Dungeon Crawl (Invite -> Chunked .vss -> 3/4 Draft + 1 Benched -> Proximity Pull -> Kite + Ambush -> Host AI DM)', async () => {
    // 1. Author prepares a 4-hero scenario and exports it to .vss
    const baseScenario = cloneStarterScenario({
      aggroRadius: 2.0,
      extraCharacters: [
        createHero('char_bryn', 'Bryn Nightveil', 'Shadow Rogue', 10),
        createHero('char_torin', 'Torin Ironfoot', 'Runesmith', 8),
      ],
    });
    baseScenario.worldMarkdown = `${baseScenario.worldMarkdown}\n${'Watchtower Lore. '.repeat(900)}`;

    const vssFile = await exportScenarioToVssFile(baseScenario, 'coop-crawl.vss');
    const scenario = await importScenarioFromVssFile(vssFile);
    expect(scenario.characters).toHaveLength(4);

    // 2. Host creates room & shares ?mode=play&room= invite link
    const inviteUrl = generateInviteLink('https://voyagescript.github.io/dnd-scenario-studio/', 'CRAWL1');
    const parsed = parseInviteLink(inviteUrl);
    expect(parsed).toEqual({ mode: 'play', roomCode: 'CRAWL1' });

    const store = new SessionStorageControllerStore();
    const hostCtrl = store.getOrCreateControllerId('CRAWL1', 'ctrl_host');
    const p1Ctrl = 'ctrl_peer_1';
    const p2Ctrl = 'ctrl_peer_2';

    const relay = new P2PRoomRelay({
      roomCode: 'CRAWL1',
      hostPeerId: 'peer_host',
      hostControllerId: hostCtrl,
      hostDisplayName: 'HostGM',
      scenario,
    });

    // 3. Peers join via invite and 3 of 4 heroes are drafted; 1 remains benched
    relay.submitIntent({ type: 'JoinLobbyIntent', controllerId: p1Ctrl, displayName: 'Alice' });
    relay.submitIntent({ type: 'JoinLobbyIntent', controllerId: p2Ctrl, displayName: 'Bob' });

    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: hostCtrl, characterId: 'char_kael' }).accepted).toBe(true);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: p1Ctrl, characterId: 'char_lyra' }).accepted).toBe(true);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: p2Ctrl, characterId: 'char_bryn' }).accepted).toBe(true);

    const started = relay.startMatch('tr_crawl_1');
    expect(started.activeHeroIds).toEqual(['char_kael', 'char_lyra', 'char_bryn']);
    expect(started.benchedHeroIds).toEqual(['char_torin']);
    expect(started.chunkBroadcasts.length).toBeGreaterThanOrEqual(2);

    // Peers reassemble chunked scenario
    const p1Assembler = new ScenarioChunkAssembler();
    const p2Assembler = new ScenarioChunkAssembler();
    let p1Scenario = null;
    let p2Scenario = null;
    for (const chunk of started.chunkBroadcasts) {
      p1Scenario = p1Assembler.pushChunk(chunk) ?? p1Scenario;
      p2Scenario = p2Assembler.pushChunk(chunk) ?? p2Scenario;
    }
    expect(p1Scenario?.meta.id).toBe(scenario.meta.id);
    expect(p2Scenario?.meta.id).toBe(scenario.meta.id);

    // 4. Host initializes SplitWorldHarness with drafted heroes only
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.02, // Heads on SP coin flip
    });
    expect(world.heroes).toHaveLength(3);
    expect(world.heroWorlds['char_torin']).toBeUndefined();

    const primaryEnemy = world.liveEnemies[0];
    const combatTile = { x: primaryEnemy.x, y: primaryEnemy.y };

    world.moveHero('char_kael', combatTile.x, combatTile.y);
    world.moveHero('char_lyra', combatTile.x + 5, combatTile.y);
    world.moveHero('char_bryn', combatTile.x + 7, combatTile.y);

    // Host triggers localized proximity pull on combatTile
    const enc = world.startEncounterAtTile('char_kael', combatTile, {
      aggroRadius: 2.0,
      advantageState: 'advantage',
    });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(world.heroWorlds['char_bryn'].encounterId).toBeNull();

    // 5. Free-roam Peer 1 kites a patrolling enemy onto combatTile; Peer 2 steps onto combatTile for ambush
    world.addPatrolEnemy({
      placementId: 'pl_patrol_crawl',
      enemyId: 'en_raider',
      name: 'Tunnel Stalker',
      mapId: world.currentMapId,
      x: combatTile.x + 1,
      y: combatTile.y,
      patrolPath: [{ x: combatTile.x + 1, y: combatTile.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 2.0,
      encounterId: null,
    });

    // Alice (char_lyra) moves onto combatTile, luring Tunnel Stalker
    expect(relay.submitIntent({
      type: 'MoveIntent',
      controllerId: p1Ctrl,
      heroId: 'char_lyra',
      mapId: world.currentMapId,
      x: combatTile.x,
      y: combatTile.y,
      facing: 'W',
    }).accepted).toBe(true);
    world.moveHero('char_lyra', combatTile.x, combatTile.y, 'W');

    const tick = world.tickFreeRoamEnemies();
    expect(tick.bufferedWalkIns).toContain('pl_patrol_crawl');

    // Bob (char_bryn) also steps onto combatTile
    expect(relay.submitIntent({
      type: 'MoveIntent',
      controllerId: p2Ctrl,
      heroId: 'char_bryn',
      mapId: world.currentMapId,
      x: combatTile.x,
      y: combatTile.y,
      facing: 'W',
    }).accepted).toBe(true);
    world.moveHero('char_bryn', combatTile.x, combatTile.y, 'W');

    // Post-action drain resolves both hero ambushes + scriptless enemy walk-in
    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra', 'char_bryn']);
    expect(drain.joinedEnemyIds).toEqual(['pl_patrol_crawl']);
    expect(drain.ambushes).toHaveLength(2);
    expect(drain.ambushes.every((a) => a.ambushTriggered)).toBe(true);

    // 6. Peer sends AI DM prompt intent -> Host executes oracle & mutations -> broadcasts snapshot
    expect(
      world.handleAiDmMutationsAsHost('peer', [
        { type: 'TRANSFER_ITEM', mode: 'give_to_party', itemName: 'Smuggled Gold', quantity: 1 },
      ]).accepted
    ).toBe(false);
    expect(relay.submitIntent({
      type: 'FreeRoamInteractIntent',
      controllerId: p1Ctrl,
      heroId: 'char_lyra',
      interactKind: 'ai_dm_prompt',
      promptText: 'Does the Watchtower ceiling collapse on the raiders?',
    }).accepted).toBe(true);

    const enemyBeforeDm = world.encounters[enc.encounterId].combatants.find((c) => c.kind === 'enemy')!;
    const dmRes = world.handleAiDmMutationsAsHost(
      'host',
      [{ type: 'MODIFY_ENTITY_HP', targetKind: 'enemy', targetId: enemyBeforeDm.instanceId, delta: -5 }],
      'Sunken Watchtower',
      'Loose masonry crashes onto the goblin!'
    );
    expect(dmRes.accepted).toBe(true);
    expect(dmRes.note?.oracleRolls).toHaveLength(2);

    const finalSnap = world.toSnapshot('Dungeon Crawl Turn Resolved');
    relay.broadcastSnapshot(finalSnap);

    for (const ctrl of [hostCtrl, p1Ctrl, p2Ctrl]) {
      const inbox = relay.peerInboxes.get(ctrl) ?? [];
      const last = [...inbox].reverse().find((m) => m.type === 'WorldSnapshot');
      expect(last?.type).toBe('WorldSnapshot');
      if (last?.type === 'WorldSnapshot') {
        expect(last.snapshot.dmWorldNotes).toHaveLength(1);
        expect(last.snapshot.ambushEvent?.heroId).toBe('char_bryn');
        expect(last.snapshot.encounters[enc.encounterId].combatants.length).toBe(5);
      }
    }
  });

  it('Journey 2: Mid-Combat Disconnect & Reconnect Under Disadvantage', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.0 });
    const hostStore = new SessionStorageControllerStore();
    const peerStore = new SessionStorageControllerStore();
    const hostCtrl = hostStore.getOrCreateControllerId('DISCO1', 'ctrl_host');
    const peerCtrl = peerStore.getOrCreateControllerId('DISCO1', 'ctrl_peer_recon');

    const relay = new P2PRoomRelay({
      roomCode: 'DISCO1',
      hostPeerId: 'peer_host',
      hostControllerId: hostCtrl,
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', peerCtrl, 'LyraPlayer');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: hostCtrl, characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: peerCtrl, characterId: 'char_lyra' });
    const started = relay.startMatch('tr_disco');

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.05,
    });

    const enemy = world.liveEnemies[0];
    const combatTile = { x: enemy.x, y: enemy.y };
    world.moveHero('char_kael', combatTile.x, combatTile.y);
    world.moveHero('char_lyra', combatTile.x + 9, combatTile.y + 9);

    const enc = world.startEncounterAtTile('char_kael', combatTile, {
      advantageState: 'disadvantage',
    });

    // Peer disconnects mid-combat
    relay.disconnectPeer(peerCtrl);
    expect(relay.lobby.players.find((p) => p.controllerId === peerCtrl)?.connected).toBe(false);

    // Peer rejoins using persistent controllerId from SessionStorageControllerStore
    const persistedCtrl = peerStore.getControllerId('DISCO1')!;
    expect(persistedCtrl).toBe(peerCtrl);
    const recon = relay.connectPeer('peer_1_new_socket', persistedCtrl, 'LyraPlayer');
    expect(recon.reconnected).toBe(true);
    expect(recon.claimedHeroId).toBe('char_lyra');

    // Host teleports reconnected hero to Host's tile and buffers into active encounter
    const worldRecon = world.reconnectHeroToHost('char_lyra');
    expect(worldRecon.teleportedTo).toEqual({
      mapId: world.currentMapId,
      x: combatTile.x,
      y: combatTile.y,
    });
    expect(worldRecon.bufferedIntoEncounterId).toBe(enc.encounterId);

    // Before post-action drain, Lyra is buffered, not yet in combatants
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'char_lyra')).toBe(false);

    // Post-action drain executes onCombatEnter, SP coin flip, and appends Lyra to bottom under Disadvantage
    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra']);

    const combatants = world.encounters[enc.encounterId].combatants;
    expect(combatants[combatants.length - 1].instanceId).toBe('char_lyra');
    expect(combatants[combatants.length - 1].shield).toBe(4);

    relay.broadcastSnapshot(world.toSnapshot('Lyra Reconnected'));
    const peerInbox = relay.peerInboxes.get(peerCtrl) ?? [];
    const latestSnap = [...peerInbox].reverse().find((m) => m.type === 'WorldSnapshot');
    expect(latestSnap?.type).toBe('WorldSnapshot');
    if (latestSnap?.type === 'WorldSnapshot') {
      expect(latestSnap.snapshot.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
      expect(latestSnap.snapshot.heroWorlds['char_lyra'].x).toBe(combatTile.x);
      expect(latestSnap.snapshot.heroWorlds['char_lyra'].y).toBe(combatTile.y);
    }
  });

  it('Journey 3: Singleplayer Parity Multi-Encounter Split World + .vss Export/Re-Import', async () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.0,
      extraCharacters: [
        createHero('char_bryn', 'Bryn Nightveil', 'Rogue', 10),
        createHero('char_torin', 'Torin Ironfoot', 'Cleric', 8),
      ],
    });

    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.03,
    });

    world.addPatrolEnemy({
      placementId: 'pl_split_enemy_2',
      enemyId: 'en_shaman',
      name: 'Watchtower Shaman',
      mapId: world.currentMapId,
      x: 11,
      y: 7,
      patrolPath: [{ x: 11, y: 7 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 2.0,
      encounterId: null,
    });

    // Verify singleplayer parity: all 4 heroes have controllerId: 'local'
    expect(world.heroes).toHaveLength(4);
    for (const h of world.heroes) {
      expect(h.controllerId).toBe('local');
    }

    const enemy1 = world.liveEnemies[0];
    const enemy2 = world.liveEnemies.find((e) => e.placementId === 'pl_split_enemy_2')!;

    // Party splits: Kael + Lyra at tileA, Bryn at tileB, Torin in free-roam
    world.moveHero('char_kael', enemy1.x, enemy1.y);
    world.moveHero('char_lyra', enemy1.x + 1, enemy1.y);
    world.moveHero('char_bryn', enemy2.x, enemy2.y);
    world.moveHero('char_torin', 0, 0);

    const encAlpha = world.startEncounterAtTile('char_kael', { x: enemy1.x, y: enemy1.y }, {
      encounterId: 'enc_alpha',
      advantageState: 'advantage',
    });
    const encBeta = world.startEncounterAtTile('char_bryn', { x: enemy2.x, y: enemy2.y }, {
      encounterId: 'enc_beta',
      advantageState: 'normal',
    });

    expect(world.heroWorlds['char_kael'].encounterId).toBe('enc_alpha');
    expect(world.heroWorlds['char_lyra'].encounterId).toBe('enc_alpha');
    expect(world.heroWorlds['char_bryn'].encounterId).toBe(encBeta.encounterId);
    expect(world.heroWorlds['char_torin'].encounterId).toBeNull();

    // Free-roaming Torin moves to encAlpha's combatTile and joins under Advantage
    world.moveHero('char_torin', encAlpha.combatTile.x, encAlpha.combatTile.y);
    const drainAlpha = world.finishUnitActionAndDrain('enc_alpha');
    expect(drainAlpha.joinedHeroIds).toEqual(['char_torin']);
    expect(drainAlpha.ambushes[0].ambushTriggered).toBe(true);

    // Under Advantage, Torin is inserted at the end of the heroes' block (before enemies)
    const alphaCombatants = world.encounters['enc_alpha'].combatants;
    const torinIdx = alphaCombatants.findIndex((c) => c.instanceId === 'char_torin');
    const firstEnemyIdx = alphaCombatants.findIndex((c) => c.kind === 'enemy');
    expect(torinIdx).toBeGreaterThan(-1);
    expect(torinIdx).toBeLessThan(firstEnemyIdx);

    // encBeta remains completely independent
    expect(world.encounters[encBeta.encounterId].actionSeq).toBe(0);
    expect(world.encounters[encBeta.encounterId].combatants.map((c) => c.instanceId)).toContain('char_bryn');

    // .vss export & re-import round-trip preserves scenario contracts
    const vssFile = await exportScenarioToVssFile(scenario, 'sp-split-world.vss');
    const reimported = await importScenarioFromVssFile(vssFile);
    expect(reimported.characters).toHaveLength(4);
    expect(reimported.rules?.aggroRadius).toBe(2.0);
    expect(reimported.characters[0].onCombatEnter?.length).toBeGreaterThan(0);
    expect(reimported.characters[0].onAmbush?.length).toBeGreaterThan(0);
  });

  it('Journey 4: Full Ambush & Kiting Chaos Scenario (Post-Action Boundary + Scriptless Enemy Walk-In + Hero SP Coin Flip + Synced Broadcasts)', () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.0,
      extraCharacters: [createHero('char_bryn', 'Bryn Nightveil', 'Scout', 10)],
    });

    const relay = new P2PRoomRelay({
      roomCode: 'CHAOS4',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_p1', 'Alice');
    relay.connectPeer('peer_2', 'ctrl_p2', 'Bob');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p2', characterId: 'char_bryn' });
    const started = relay.startMatch('tr_chaos');

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.01,
    });

    const baseEnemy = world.liveEnemies[0];
    const combatTile = { x: baseEnemy.x, y: baseEnemy.y };

    world.moveHero('char_kael', combatTile.x, combatTile.y);
    world.moveHero('char_lyra', combatTile.x + 6, combatTile.y);
    world.moveHero('char_bryn', combatTile.x + 4, combatTile.y);

    const enc = world.startEncounterAtTile('char_kael', combatTile, {
      aggroRadius: 2.0,
      advantageState: 'normal',
    });
    const enemyHpBefore = enc.combatants.find((c) => c.kind === 'enemy')!.currentHp;

    // Add patrolling wander_chase enemy 2 tiles from combatTile
    world.addPatrolEnemy({
      placementId: 'pl_chaos_raider',
      enemyId: 'en_raider',
      name: 'Chaos Raider',
      mapId: world.currentMapId,
      x: combatTile.x + 2,
      y: combatTile.y,
      patrolPath: [{ x: combatTile.x + 2, y: combatTile.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 2.0,
      encounterId: null,
    });

    // Step 1: Bryn kites Chaos Raider toward combatTile while Lyra is still out of sight
    world.moveHero('char_bryn', combatTile.x, combatTile.y);
    const t1 = world.tickFreeRoamEnemies();
    expect(t1.chasedTargets['pl_chaos_raider']).toBe('char_bryn');
    expect(t1.bufferedWalkIns).toHaveLength(0);

    // Step 2: Lyra steps onto combatTile (buffered) and Chaos Raider finishes walking onto combatTile
    expect(world.moveHero('char_lyra', combatTile.x, combatTile.y).bufferedJoin).toBe(true);
    const t2 = world.tickFreeRoamEnemies();
    expect(t2.bufferedWalkIns).toContain('pl_chaos_raider');

    // Verify Post-Action Boundary: neither Lyra nor Chaos Raider is in combatants yet
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'char_lyra')).toBe(false);
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'pl_chaos_raider')).toBe(false);

    // Step 3: Post-action drain executes hero SP coin-flip ambush + onCombatEnter, and scriptless enemy walk-in
    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_bryn', 'char_lyra']);
    expect(drain.joinedEnemyIds).toEqual(['pl_chaos_raider']);

    // Verify enemy walk-in did NOT emit an AmbushEventPayload
    expect(drain.ambushes.every((a) => a.heroId !== 'pl_chaos_raider')).toBe(true);
    expect(drain.ambushes.some((a) => a.heroId === 'char_lyra' && a.ambushTriggered)).toBe(true);

    // Verify enemy took ambush damage and Lyra received onCombatEnter shield
    const updatedEnc = world.encounters[enc.encounterId];
    const lyraCombatant = updatedEnc.combatants.find((c) => c.instanceId === 'char_lyra')!;
    expect(lyraCombatant.shield).toBe(4);
    const baseEnemyAfter = updatedEnc.combatants.find((c) => c.instanceId === baseEnemy.placementId)!;
    // Bryn (6 dmg) + Lyra (6 dmg) both ambush baseEnemy for 12 total damage
    expect(baseEnemyAfter.currentHp).toBe(Math.max(0, enemyHpBefore - 12));

    // Step 4: Broadcast synced WorldSnapshot to all connected clients
    relay.broadcastSnapshot(world.toSnapshot('Chaos Drain Complete'));
    for (const ctrl of ['ctrl_host', 'ctrl_p1', 'ctrl_p2']) {
      const inbox = relay.peerInboxes.get(ctrl) ?? [];
      const snapMsg = [...inbox].reverse().find((m) => m.type === 'WorldSnapshot');
      expect(snapMsg?.type).toBe('WorldSnapshot');
      if (snapMsg?.type === 'WorldSnapshot') {
        expect(snapMsg.snapshot.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
        expect(snapMsg.snapshot.heroWorlds['char_bryn'].encounterId).toBe(enc.encounterId);
        expect(snapMsg.snapshot.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'pl_chaos_raider')).toBe(true);
      }
    }
  });
});
