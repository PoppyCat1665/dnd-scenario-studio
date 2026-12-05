import { describe, expect, it } from 'vitest';
import type { Character, Enemy } from '../../src/types/scenario';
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

function makeExtraHero(id: string, name: string, sp = 10): Character {
  return {
    id,
    name,
    role: 'Shadowblade Rogue',
    level: 3,
    maxHp: 26,
    maxSp: sp,
    spRegen: 2,
    ac: 15,
    backstory: `${name} scouts ahead in the dark.`,
    skills: [
      {
        id: `sk_${id}_strike`,
        name: 'Quick Strike',
        description: 'Precise strike.',
        target: 'single_monster',
        blocks: [{ id: `b_${id}_1`, type: 'damage', min: 6, max: 6, scope: 'target' }],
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

function makeExtraEnemy(id: string, name: string): Enemy {
  return {
    id,
    name,
    tier: 'standard',
    encounterBehavior: 'ambushable',
    maxHp: 24,
    ac: 13,
    initiativeBonus: 1,
    description: `${name} prowls the ruins.`,
    combatSkills: [
      {
        id: `esk_${id}_claw`,
        name: 'Rending Claw',
        description: 'Quick slash.',
        target: 'single_hero',
        blocks: [{ id: `eb_${id}_1`, type: 'damage', min: 4, max: 4, scope: 'target' }],
      },
    ],
  };
}

describe('Tier 3: Cross-Feature Pairwise Interactions', () => {
  it('1. P2P Lobby Draft + .vss Round-Trip Serialization + Benched Heroes', async () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.5,
      extraCharacters: [makeExtraHero('char_bryn', 'Bryn Nightveil'), makeExtraHero('char_torin', 'Torin Ironfoot')],
    });

    const vssFile = await exportScenarioToVssFile(scenario, 'pairwise-lobby.vss');
    const loadedScenario = await importScenarioFromVssFile(vssFile);
    expect(loadedScenario.characters).toHaveLength(4);
    expect(loadedScenario.characters[2].onCombatEnter?.length).toBeGreaterThan(0);
    expect(loadedScenario.characters[2].onAmbush?.length).toBeGreaterThan(0);

    const relay = new P2PRoomRelay({
      roomCode: 'PAIR01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'HostPlayer',
      scenario: loadedScenario,
    });
    relay.connectPeer('peer_1', 'ctrl_p1', 'Alice');
    relay.connectPeer('peer_2', 'ctrl_p2', 'Bob');

    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' }).accepted).toBe(true);
    // Duplicate claim of already-locked hero must be rejected
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_kael' }).accepted).toBe(false);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' }).accepted).toBe(true);
    expect(relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p2', characterId: 'char_bryn' }).accepted).toBe(true);

    const started = relay.startMatch('tr_pair_1');
    expect(started.activeHeroIds).toEqual(['char_kael', 'char_lyra', 'char_bryn']);
    expect(started.benchedHeroIds).toEqual(['char_torin']);

    const world = new SplitWorldHarness({
      scenario: loadedScenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
    });

    expect(world.heroes.map((h) => h.instanceId)).toEqual(['char_kael', 'char_lyra', 'char_bryn']);
    expect(world.heroWorlds['char_torin']).toBeUndefined();
  });

  it('2. Reconnect Recovery + Active Combat Encounter + 3-Tier Advantage Queue + onCombatEnter / SP Coin Flip', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.5 });
    const hostStore = new SessionStorageControllerStore();
    const peerStore = new SessionStorageControllerStore();
    const hostCtrl = hostStore.getOrCreateControllerId('RECON1', 'ctrl_host');
    const peerCtrl = peerStore.getOrCreateControllerId('RECON1', 'ctrl_peer_1');

    const relay = new P2PRoomRelay({
      roomCode: 'RECON1',
      hostPeerId: 'peer_host',
      hostControllerId: hostCtrl,
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', peerCtrl, 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: hostCtrl, characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: peerCtrl, characterId: 'char_lyra' });
    const started = relay.startMatch('tr_recon');

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.01, // Guarantees Heads on SP coin flip
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 12, enemy.y + 12);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y }, { advantageState: 'disadvantage' });
    const initialEnemyHp = enc.combatants.find((c) => c.kind === 'enemy')!.currentHp;

    // Peer disconnects and reconnects with persistent controllerId
    relay.disconnectPeer(peerCtrl);
    const reconIntentRes = relay.submitIntent({
      type: 'RequestReconnectSyncIntent',
      controllerId: peerStore.getControllerId('RECON1')!,
      displayName: 'AliceRejoined',
    });
    expect(reconIntentRes.accepted).toBe(true);
    expect(relay.lobby.heroClaims['char_lyra']).toBe(peerCtrl);

    const reconWorldRes = world.reconnectHeroToHost('char_lyra');
    expect(reconWorldRes.teleportedTo).toEqual({
      mapId: world.heroWorlds['char_kael'].mapId,
      x: enemy.x,
      y: enemy.y,
    });
    expect(reconWorldRes.bufferedIntoEncounterId).toBe(enc.encounterId);

    // Drain post-action: onCombatEnter + SP coin flip onAmbush + disadvantage bottom insertion
    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra']);
    expect(drain.ambushes[0].ambushTriggered).toBe(true);

    const updatedEnc = world.encounters[enc.encounterId];
    const lastUnit = updatedEnc.combatants[updatedEnc.combatants.length - 1];
    expect(lastUnit.instanceId).toBe('char_lyra');
    expect(lastUnit.shield).toBe(4); // From onCombatEnter
    const updatedEnemy = updatedEnc.combatants.find((c) => c.kind === 'enemy')!;
    expect(updatedEnemy.currentHp).toBe(initialEnemyHp - 6); // From onAmbush
  });

  it('3. Free-Roam Enemy Kiting + Hero Join-In Ambush in Same Post-Action Drain', () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.0,
      extraCharacters: [makeExtraHero('char_bryn', 'Bryn Nightveil', 10)],
    });

    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.02,
    });

    const baseEnemy = world.liveEnemies[0];
    const combatTile = { x: baseEnemy.x, y: baseEnemy.y };

    world.moveHero('char_kael', combatTile.x, combatTile.y);
    world.moveHero('char_lyra', combatTile.x + 1, combatTile.y); // Outside aggro? Wait: dist 1 <= 2.0 -> move further
    world.moveHero('char_lyra', combatTile.x + 5, combatTile.y);
    world.moveHero('char_bryn', combatTile.x + 6, combatTile.y);

    const enc = world.startEncounterAtTile('char_kael', combatTile, {
      aggroRadius: 2.0,
      advantageState: 'normal',
    });

    // Add a roaming enemy 1 tile away from combatTile, chasing Bryn onto combatTile
    world.addPatrolEnemy({
      placementId: 'pl_kite_goblin',
      enemyId: 'en_raider',
      name: 'Kited Goblin',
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

    // Lyra steps onto combatTile (buffered hero joiner)
    const lyraMove = world.moveHero('char_lyra', combatTile.x, combatTile.y);
    expect(lyraMove.bufferedJoin).toBe(true);

    // Bryn kites the chasing enemy onto combatTile
    world.moveHero('char_bryn', combatTile.x, combatTile.y);
    const tickRes = world.tickFreeRoamEnemies();
    expect(tickRes.bufferedWalkIns).toContain('pl_kite_goblin');

    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra', 'char_bryn']);
    expect(drain.joinedEnemyIds).toEqual(['pl_kite_goblin']);
    // Only heroes trigger ambushes, never enemy walk-ins
    expect(drain.ambushes.every((a) => a.heroId !== 'pl_kite_goblin')).toBe(true);
    expect(drain.ambushes.some((a) => a.heroId === 'char_lyra' && a.ambushTriggered)).toBe(true);
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'pl_kite_goblin')).toBe(true);
  });

  it('4. Host-Only BYOK AI DM World Mutation + Free-Roam/Combat Split World Broadcast', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.0 });
    const relay = new P2PRoomRelay({
      roomCode: 'AIDM01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_p1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' });
    const started = relay.startMatch('tr_aidm');

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.4,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 8, enemy.y + 8);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    // Peer cannot invoke AI DM directly
    const peerAttempt = world.handleAiDmMutationsAsHost('peer', [
      { type: 'MODIFY_ENTITY_HP', targetKind: 'hero', targetId: 'char_kael', delta: 5 },
    ]);
    expect(peerAttempt.accepted).toBe(false);

    // Peer sends FreeRoamInteractIntent ('ai_dm_prompt') to Host
    const promptIntent = relay.submitIntent({
      type: 'FreeRoamInteractIntent',
      controllerId: 'ctrl_p1',
      heroId: 'char_lyra',
      interactKind: 'ai_dm_prompt',
      promptText: 'A hidden spring restores Kaelen!',
    });
    expect(promptIntent.accepted).toBe(true);

    // Host executes AI DM mutations and broadcasts snapshot
    const lyraBefore = world.heroes.find((h) => h.instanceId === 'char_lyra')!.currentHp;
    const hostAiRes = world.handleAiDmMutationsAsHost(
      'host',
      [
        { type: 'MODIFY_ENTITY_HP', targetKind: 'hero', targetId: 'char_lyra', delta: -4 },
        { type: 'TRANSFER_ITEM', mode: 'give_to_party', itemName: 'Cursed Coin Pouch', quantity: 1 },
      ],
      'Sunken Watchtower',
      'Curse drains Lyra and reveals a hidden coin pouch'
    );
    expect(hostAiRes.accepted).toBe(true);
    expect(hostAiRes.note?.oracleRolls).toHaveLength(2);

    const snapshot = world.toSnapshot('AI DM Oracle Resolved');
    relay.broadcastSnapshot(snapshot);

    const peerInbox = relay.peerInboxes.get('ctrl_p1') ?? [];
    const lastWorldMsg = [...peerInbox].reverse().find((m) => m.type === 'WorldSnapshot');
    expect(lastWorldMsg?.type).toBe('WorldSnapshot');
    if (lastWorldMsg?.type === 'WorldSnapshot') {
      expect(lastWorldMsg.snapshot.dmWorldNotes).toHaveLength(1);
      expect(lastWorldMsg.snapshot.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
      expect(lastWorldMsg.snapshot.heroWorlds['char_lyra'].encounterId).toBeNull();
      expect(lastWorldMsg.snapshot.inventory.some((i) => i.item.name === 'Cursed Coin Pouch')).toBe(true);
      const lyraSnap = lastWorldMsg.snapshot.heroes.find((h) => h.instanceId === 'char_lyra')!;
      expect(lyraSnap.currentHp).toBe(lyraBefore - 4);
    }
  });

  it('5. Singleplayer Parity (controllerId: local) + Multi-Encounter Split World', () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.0,
      extraCharacters: [makeExtraHero('char_bryn', 'Bryn Nightveil')],
    });

    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.1,
    });

    world.addPatrolEnemy({
      placementId: 'pl_far_shaman',
      enemyId: 'en_raider',
      name: 'Far Raider',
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

    // All heroes have controllerId: 'local'
    for (const hero of world.heroes) {
      expect(hero.controllerId).toBe('local');
      expect(world.heroWorlds[hero.instanceId].controllerId).toBe('local');
    }

    const enemyA = world.liveEnemies[0];
    const enemyB = world.liveEnemies.find((e) => e.placementId === 'pl_far_shaman')!;

    world.moveHero('char_kael', enemyA.x, enemyA.y);
    world.moveHero('char_lyra', enemyB.x, enemyB.y);
    world.moveHero('char_bryn', 0, 0);

    const encA = world.startEncounterAtTile('char_kael', { x: enemyA.x, y: enemyA.y }, {
      encounterId: 'enc_alpha',
      advantageState: 'advantage',
    });
    const encB = world.startEncounterAtTile('char_lyra', { x: enemyB.x, y: enemyB.y }, {
      encounterId: 'enc_beta',
      advantageState: 'disadvantage',
    });

    expect(world.heroWorlds['char_kael'].encounterId).toBe('enc_alpha');
    expect(world.heroWorlds['char_lyra'].encounterId).toBe('enc_beta');
    expect(world.heroWorlds['char_bryn'].encounterId).toBeNull();
    expect(encA.combatTile).not.toEqual(encB.combatTile);

    // Bryn joins enc_alpha while enc_beta remains independent
    world.moveHero('char_bryn', encA.combatTile.x, encA.combatTile.y);
    world.finishUnitActionAndDrain('enc_alpha');

    expect(world.encounters['enc_alpha'].actionSeq).toBe(1);
    expect(world.encounters['enc_beta'].actionSeq).toBe(0);
    expect(world.encounters['enc_alpha'].combatants.some((c) => c.instanceId === 'char_bryn')).toBe(true);
    expect(world.encounters['enc_beta'].combatants.some((c) => c.instanceId === 'char_bryn')).toBe(false);
  });

  it('6. Client controllerId Gating + Post-Action UI Transition + Synced AmbushEventPayload', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.0 });
    const relay = new P2PRoomRelay({
      roomCode: 'GATE01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_p1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' });
    const started = relay.startMatch('tr_gate');

    // Peer tries to move Host's hero -> rejected
    const badMove = relay.submitIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_p1',
      heroId: 'char_kael',
      mapId: 'map_outskirts',
      x: 2,
      y: 2,
      facing: 'E',
    });
    expect(badMove.accepted).toBe(false);
    expect(relay.peerInboxes.get('ctrl_p1')?.some((m) => m.type === 'IntentRejected')).toBe(true);

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.01,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 6, enemy.y);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    // Peer sends valid MoveIntent onto combatTile
    const goodMove = relay.submitIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_p1',
      heroId: 'char_lyra',
      mapId: world.currentMapId,
      x: enc.combatTile.x,
      y: enc.combatTile.y,
      facing: 'W',
    });
    expect(goodMove.accepted).toBe(true);

    const buffered = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y, 'W');
    expect(buffered.bufferedJoin).toBe(true);
    // Before post-action drain, Lyra is still in free-roam UI state (encounterId === null)
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();

    // Post-action drain transitions Lyra to combat UI and emits synced AmbushEventPayload
    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.ambushes).toHaveLength(1);

    const snap = world.toSnapshot('Lyra Joined!');
    relay.broadcastSnapshot(snap);

    const hostSnapMsg = [...(relay.peerInboxes.get('ctrl_host') ?? [])]
      .reverse()
      .find((m) => m.type === 'WorldSnapshot');
    const peerSnapMsg = [...(relay.peerInboxes.get('ctrl_p1') ?? [])]
      .reverse()
      .find((m) => m.type === 'WorldSnapshot');

    expect(hostSnapMsg?.type).toBe('WorldSnapshot');
    expect(peerSnapMsg?.type).toBe('WorldSnapshot');
    if (hostSnapMsg?.type === 'WorldSnapshot' && peerSnapMsg?.type === 'WorldSnapshot') {
      expect(peerSnapMsg.snapshot.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
      expect(peerSnapMsg.snapshot.ambushEvent).toEqual(hostSnapMsg.snapshot.ambushEvent);
      expect(peerSnapMsg.snapshot.ambushEvent?.ambushTriggered).toBe(true);
    }
  });

  it('7. Enemy Patrol Ignoring Locked Combatant + Chasing Free-Roamer Onto combatTile', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.0 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    const baseEnemy = world.liveEnemies[0];
    const combatTile = { x: baseEnemy.x, y: baseEnemy.y };

    world.moveHero('char_kael', combatTile.x, combatTile.y);
    world.moveHero('char_lyra', combatTile.x + 10, combatTile.y + 10);
    const enc = world.startEncounterAtTile('char_kael', combatTile);

    // Patrol enemy at distance 2 from locked Kaelen (within sightRange 7)
    world.addPatrolEnemy({
      placementId: 'pl_patrol_1',
      enemyId: 'en_raider',
      name: 'Patrolling Raider',
      mapId: world.currentMapId,
      x: combatTile.x + 2,
      y: combatTile.y,
      patrolPath: [
        { x: combatTile.x + 2, y: combatTile.y },
        { x: combatTile.x + 3, y: combatTile.y },
      ],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 2.0,
      encounterId: null,
    });

    // Tick 1: Enemy must ignore locked Kaelen and patrol instead
    const tick1 = world.tickFreeRoamEnemies();
    expect(tick1.chasedTargets['pl_patrol_1']).toBeNull();
    expect(tick1.bufferedWalkIns).toHaveLength(0);

    // Move free-roamer Lyra onto combatTile; enemy is at (combatTile.x + 3, combatTile.y) -> chases Lyra
    world.moveHero('char_lyra', combatTile.x, combatTile.y);
    // Tick until enemy reaches combatTile (at most 3 steps)
    let walkedIn = false;
    for (let i = 0; i < 4; i++) {
      const t = world.tickFreeRoamEnemies();
      expect(t.chasedTargets['pl_patrol_1']).toBe('char_lyra');
      if (t.bufferedWalkIns.includes('pl_patrol_1')) {
        walkedIn = true;
        break;
      }
    }
    expect(walkedIn).toBe(true);
    expect(world.encounters[enc.encounterId].pendingJoiners.some((p) => p.placementId === 'pl_patrol_1')).toBe(true);
  });

  it('8. Chunked .vss Transfer + onCombatEnter / onAmbush Script Execution on Host', () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 2.5,
      extraEnemies: [makeExtraEnemy('en_warden', 'Crypt Warden')],
    });
    // Ensure scenario JSON exceeds 16KB so multiple ScenarioChunk messages are produced
    scenario.worldMarkdown = `${scenario.worldMarkdown}\n${'Eldervale Chronicle. '.repeat(900)}`;

    const invite = generateInviteLink('https://voyagescript.example.com/', 'CHUNK8');
    expect(parseInviteLink(invite)).toEqual({ mode: 'play', roomCode: 'CHUNK8' });

    const relay = new P2PRoomRelay({
      roomCode: 'CHUNK8',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_p1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' });

    const started = relay.startMatch('tr_chunk_8');
    expect(started.chunkBroadcasts.length).toBeGreaterThanOrEqual(2);

    // Reassemble chunks out-of-order on Peer
    const assembler = new ScenarioChunkAssembler();
    let reassembled = null;
    for (const chunk of [...started.chunkBroadcasts].reverse()) {
      const res = assembler.pushChunk(chunk);
      if (res) reassembled = res;
    }
    expect(reassembled).not.toBeNull();
    expect(reassembled!.meta.id).toBe(scenario.meta.id);

    // Host runs SplitWorldHarness with the scenario and verifies onCombatEnter + onAmbush scripts execute
    const world = new SplitWorldHarness({
      scenario: reassembled!,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: relay.lobby.heroClaims,
      rng: () => 0.01,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 8, enemy.y);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });
    const kaelCombatant = enc.combatants.find((c) => c.instanceId === 'char_kael')!;
    expect(kaelCombatant.shield).toBe(4); // onCombatEnter executed at encounter start

    const enemyHpBeforeAmbush = enc.combatants.find((c) => c.kind === 'enemy')!.currentHp;
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes[0].ambushTriggered).toBe(true);
    const lyraCombatant = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === 'char_lyra')!;
    expect(lyraCombatant.shield).toBe(4);
    const enemyHpAfterAmbush = world.encounters[enc.encounterId].combatants.find((c) => c.kind === 'enemy')!.currentHp;
    expect(enemyHpAfterAmbush).toBe(enemyHpBeforeAmbush - 6);
  });
});
