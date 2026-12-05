import { describe, expect, it } from 'vitest';
import type { Character } from '../../src/types/scenario';
import {
  P2PRoomRelay,
  SCENARIO_CHUNK_SIZE_BYTES,
  ScenarioChunkAssembler,
  SessionStorageControllerStore,
  chunkScenarioForTransfer,
  generateInviteLink,
  parseInviteLink,
} from './harness/p2pRelayHarness';
import { cloneStarterScenario } from './harness/scenarioFixtures';
import { SplitWorldHarness } from './harness/worldHarness';

function makeHero(id: string, name: string): Character {
  return {
    id,
    name,
    role: 'Vanguard',
    level: 1,
    maxHp: 22,
    ac: 14,
    backstory: `${name} from the borderlands.`,
    skills: [
      {
        id: `sk_${id}`,
        name: 'Strike',
        description: 'Basic hit.',
        target: 'single_monster',
        blocks: [{ id: `blk_${id}`, type: 'damage', min: 4, max: 4, scope: 'target' }],
      },
    ],
    onCombatEnter: [{ id: `ce_${id}`, type: 'shield', min: 2, max: 2, scope: 'self' }],
    onAmbush: [{ id: `amb_${id}`, type: 'damage', min: 4, max: 4, scope: 'target' }],
  };
}

describe('Tier 2 — Feature 7 Boundaries: Singleplayer Parity', () => {
  it('assigns controllerId: "local" even when activeHeroIds restricts to a single hero', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      activeHeroIds: ['char_kael'],
    });

    expect(world.heroes).toHaveLength(1);
    expect(world.heroes[0].controllerId).toBe('local');
    expect(world.heroWorlds['char_kael'].controllerId).toBe('local');
    expect(world.heroWorlds['char_lyra']).toBeUndefined();
  });

  it('assigns controllerId: "local" to all dynamically added extraCharacters in singleplayer', () => {
    const scenario = cloneStarterScenario({
      extraCharacters: [makeHero('char_bryn', 'Bryn'), makeHero('char_torin', 'Torin')],
    });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    expect(world.heroes).toHaveLength(4);
    for (const hero of world.heroes) {
      expect(hero.controllerId).toBe('local');
      expect(world.heroWorlds[hero.instanceId].controllerId).toBe('local');
    }
  });

  it('rejects moveHero on a benched/unknown heroId in singleplayer', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      activeHeroIds: ['char_kael'],
    });

    expect(() => world.moveHero('char_lyra', 2, 2)).toThrow(/Unknown active hero/);
  });

  it('prevents moving a hero who is already locked inside an active encounter', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    const blockedMove = world.moveHero('char_kael', enemy.x + 5, enemy.y + 5);
    expect(blockedMove.bufferedJoin).toBe(false);
    expect(world.heroWorlds['char_kael'].x).toBe(enemy.x);
    expect(world.heroWorlds['char_kael'].y).toBe(enemy.y);
  });

  it('allows singleplayer AI DM mutations when no active encounter exists', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.25,
    });

    const res = world.handleAiDmMutationsAsHost(
      'singleplayer',
      [{ type: 'TRANSFER_ITEM', mode: 'give_to_party', itemName: 'Tavern Key', quantity: 1 }],
      'Oakhaven Tavern',
      'Heard rumor'
    );

    expect(res.accepted).toBe(true);
    expect(world.inventory.some((i) => i.item.name === 'Tavern Key')).toBe(true);
    expect(Object.keys(world.encounters)).toHaveLength(0);
  });
});

describe('Tier 2 — Feature 8 Boundaries: Serverless P2P & Chunked Transfer Edge Cases', () => {
  it('parses ?mode=play&room= edge cases: missing room, wrong mode, extra params, and hash', () => {
    expect(parseInviteLink('https://example.com/?mode=play')).toEqual({
      mode: 'play',
      roomCode: null,
    });
    expect(parseInviteLink('https://example.com/?mode=edit&room=ABC123')).toEqual({
      mode: 'edit',
      roomCode: 'ABC123',
    });
    expect(parseInviteLink('https://example.com/?room=')).toEqual({
      mode: null,
      roomCode: '',
    });
    expect(
      parseInviteLink('https://example.com/?foo=1&mode=play&room=ROOM%2099#lobby')
    ).toEqual({
      mode: 'play',
      roomCode: 'ROOM 99',
    });
  });

  it('round-trips URL-reserved characters in roomCode through generateInviteLink and parseInviteLink', () => {
    const link = generateInviteLink('https://example.com/app/', 'A&B=1');
    expect(parseInviteLink(link)).toEqual({ mode: 'play', roomCode: 'A&B=1' });
  });

  it('handles exact chunk size boundaries (chunkSize, chunkSize + 1, and 1-byte chunks)', () => {
    const scenario = cloneStarterScenario();
    const jsonLen = JSON.stringify(scenario).length;

    const exactChunks = chunkScenarioForTransfer(scenario, 'tr_exact', jsonLen);
    expect(exactChunks).toHaveLength(1);
    expect(exactChunks[0].total).toBe(1);

    const twoChunks = chunkScenarioForTransfer(scenario, 'tr_plus1', jsonLen - 1);
    expect(twoChunks).toHaveLength(2);
    expect(twoChunks[1].chunk.length).toBe(1);

    const defaultChunks = chunkScenarioForTransfer(scenario, 'tr_def', SCENARIO_CHUNK_SIZE_BYTES);
    expect(defaultChunks.length).toBeGreaterThanOrEqual(1);
  });

  it('reassembles out-of-order chunks and waits when any chunk is missing', () => {
    const scenario = cloneStarterScenario();
    const chunks = chunkScenarioForTransfer(scenario, 'tr_ooo', 1024);
    expect(chunks.length).toBeGreaterThan(3);

    const assembler = new ScenarioChunkAssembler();
    // Deliver in reverse order, skipping index 0 until the end
    for (let i = chunks.length - 1; i >= 1; i--) {
      const partial = assembler.pushChunk(chunks[i]);
      expect(partial).toBeNull();
    }

    // Duplicate chunk should still not complete while index 0 is missing
    expect(assembler.pushChunk(chunks[1])).toBeNull();

    // Final missing chunk completes reassembly
    const assembled = assembler.pushChunk(chunks[0]);
    expect(assembled).not.toBeNull();
    expect(assembled?.meta.id).toBe(scenario.meta.id);
  });

  it('does not deliver broadcasts to disconnected peers until they reconnect', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'DISC01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.disconnectPeer('ctrl_1');

    const countAtDisconnect = relay.peerInboxes.get('ctrl_1')!.length;
    const world = new SplitWorldHarness({ scenario, role: 'host', hostHeroId: 'char_kael' });
    relay.broadcastSnapshot(world.toSnapshot('Missed update'));
    relay.broadcastSnapshot(world.toSnapshot('Missed update 2'));

    expect(relay.peerInboxes.get('ctrl_1')!.length).toBe(countAtDisconnect);
  });
});

describe('Tier 2 — Feature 9 Boundaries: Multiplayer Lobby & Hero Draft Edge Cases', () => {
  it('rejects duplicate hero claims with IntentRejected broadcast to the offending peer', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'DUP01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.connectPeer('peer_2', 'ctrl_2', 'Bob');

    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_kael' });
    const dup = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_2',
      characterId: 'char_kael',
    });

    expect(dup.accepted).toBe(false);
    expect(dup.reason).toContain('already claimed');
    const bobInbox = relay.peerInboxes.get('ctrl_2') ?? [];
    expect(bobInbox.some((m) => m.type === 'IntentRejected')).toBe(true);
  });

  it('rejects claiming a non-existent hero ID', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'NOHERO',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');

    const res = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_1',
      characterId: 'char_does_not_exist',
    });

    expect(res.accepted).toBe(false);
    expect(res.reason).toContain('Unknown hero');
  });

  it('rejects hero claims after Host has started the match (phase === "playing")', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'STARTED',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.startMatch();

    const lateClaim = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_1',
      characterId: 'char_lyra',
    });
    expect(lateClaim.accepted).toBe(false);
    expect(lateClaim.reason).toContain('after match started');
  });

  it('rejects ClaimHeroIntent from a controllerId not in the lobby', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'STRANGER',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });

    const res = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_unregistered',
      characterId: 'char_kael',
    });
    expect(res.accepted).toBe(false);
    expect(res.reason).toContain('not in lobby');
  });

  it('benches all unclaimed heroes when Host starts with partial party', () => {
    const scenario = cloneStarterScenario({
      extraCharacters: [makeHero('char_bryn', 'Bryn'), makeHero('char_torin', 'Torin')],
    });
    const relay = new P2PRoomRelay({
      roomCode: 'BENCH',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });

    // Only Host claims char_kael; 3 heroes remain unclaimed
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    const started = relay.startMatch();

    expect(started.activeHeroIds).toEqual(['char_kael']);
    expect(started.benchedHeroIds).toEqual(['char_lyra', 'char_bryn', 'char_torin']);
  });

  it('rejects startMatch() when claimedCount === 0', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'ZERO01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');

    expect(() => relay.startMatch()).toThrow(/0 claimed heroes/);
    expect(relay.lobby.phase).toBe('lobby');
  });
});

describe('Tier 2 — Feature 10 Boundaries: Reconnect Recovery Edge Cases', () => {
  it('teleports without encounter buffering when Host is in free-roam', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
    });

    world.moveHero('char_kael', 9, 3);
    world.moveHero('char_lyra', 0, 0);

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.teleportedTo).toEqual({ mapId: world.currentMapId, x: 9, y: 3 });
    expect(rec.bufferedIntoEncounterId).toBeNull();
  });

  it('buffers reconnecting hero mid-action in active combat without adding to combatants until drain', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.99,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', 0, 0);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.bufferedIntoEncounterId).toBe(enc.encounterId);
    // Duplicate reconnect call should not duplicate pendingJoiner
    world.reconnectHeroToHost('char_lyra');
    expect(enc.pendingJoiners.filter((p) => p.heroId === 'char_lyra')).toHaveLength(1);

    // Set Lyra's SP to 0; rng: () => 0.99 guarantees Tails even under [15, 90] SP clamp
    world.heroes.find((h) => h.instanceId === 'char_lyra')!.currentSp = 0;

    // Drain with 0 SP & rng 0.99 -> Tails (no ambush), but still joins & fires onCombatEnter
    const drained = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drained.joinedHeroIds).toEqual(['char_lyra']);
    expect(drained.ambushes[0].ambushTriggered).toBe(false);
    expect(drained.ambushes[0].coinResult).toBe('Tails');
    expect(enc.combatants.some((c) => c.instanceId === 'char_lyra')).toBe(true);
  });

  it('teleports without buffering after Host encounter has ended and been cleared', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    // Simulate encounter completion
    delete world.encounters[enc.encounterId];
    world.heroWorlds['char_kael'].encounterId = null;
    world.moveHero('char_kael', 5, 5);

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.bufferedIntoEncounterId).toBeNull();
    expect(rec.teleportedTo).toEqual({ mapId: world.currentMapId, x: 5, y: 5 });
  });

  it('does not re-buffer a reconnecting hero who is alreadyInTargetEncounter', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.0 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 1, enemy.y);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });
    expect(enc.combatants.some((c) => c.instanceId === 'char_lyra')).toBe(true);

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.teleportedTo).toEqual({ mapId: world.currentMapId, x: enemy.x, y: enemy.y });
    expect(rec.bufferedIntoEncounterId).toBeNull();
    expect(enc.pendingJoiners).toHaveLength(0);
    expect(world.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
    expect(enc.combatants.filter((c) => c.instanceId === 'char_lyra')).toHaveLength(1);
  });

  it('rejects unknown controllerId on RequestReconnectSyncIntent and JoinLobbyIntent during playing phase', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'UNK01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_alice', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_alice', characterId: 'char_lyra' });
    relay.startMatch();

    const unknownReconnect = relay.submitIntent({
      type: 'RequestReconnectSyncIntent',
      controllerId: 'ctrl_brand_new',
      displayName: 'Stranger',
    });
    expect(unknownReconnect.accepted).toBe(false);
    expect(unknownReconnect.reason).toContain('Unknown player controllerId for reconnect');

    const lateJoin = relay.submitIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl_brand_new',
      displayName: 'Stranger',
    });
    expect(lateJoin.accepted).toBe(false);
    expect(lateJoin.reason).toContain('Match is already in progress');
    expect(relay.lobby.players.some((p) => p.controllerId === 'ctrl_brand_new')).toBe(false);
  });

  it('isolates SessionStorageControllerStore tokens per roomCode', () => {
    const store = new SessionStorageControllerStore();
    const c1 = store.getOrCreateControllerId('ROOM_A', 'ctrl_a');
    const c2 = store.getOrCreateControllerId('ROOM_B', 'ctrl_b');

    expect(c1).toBe('ctrl_a');
    expect(c2).toBe('ctrl_b');
    expect(store.getControllerId('ROOM_A')).toBe('ctrl_a');
    expect(store.getControllerId('ROOM_B')).toBe('ctrl_b');
    expect(store.getControllerId('ROOM_C')).toBeNull();
  });
});

describe('Tier 2 — Feature 11 Boundaries: Spoofing, AI DM Authority & Sync Ordering', () => {
  it('rejects peer spoofing controllerId on CombatActionIntent', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SPOOF1',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    relay.startMatch();

    const spoof = relay.submitIntent({
      type: 'CombatActionIntent',
      controllerId: 'ctrl_1',
      encounterId: 'enc_1',
      actorInstanceId: 'char_kael',
      action: { kind: 'skill', skillId: 'sk_radiant_cleave', targetInstanceId: 'en_1' },
    });

    expect(spoof.accepted).toBe(false);
    expect(spoof.reason).toContain('does not control actor');
  });

  it('rejects peer spoofing controllerId on MoveIntent', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SPOOF2',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    relay.startMatch();

    const spoof = relay.submitIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_1',
      heroId: 'char_kael',
      mapId: 'map_1',
      x: 4,
      y: 4,
      facing: 'N',
    });

    expect(spoof.accepted).toBe(false);
    expect(spoof.reason).toContain('does not own hero');
  });

  it('rejects peer spoofing controllerId on FreeRoamInteractIntent', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SPOOF3',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    relay.startMatch();

    const spoof = relay.submitIntent({
      type: 'FreeRoamInteractIntent',
      controllerId: 'ctrl_1',
      heroId: 'char_kael',
      interactKind: 'chest',
      placementId: 'chest_1',
    });

    expect(spoof.accepted).toBe(false);
    expect(spoof.reason).toContain('does not own hero');
  });

  it('rejects ClaimHeroIntent with mismatched sender peerId and gameplay intents before playing phase', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SPOOF4',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_alice', 'ctrl_alice', 'Alice');
    relay.connectPeer('peer_eve', 'ctrl_eve', 'Eve');

    const spoofClaim = relay.submitIntent(
      { type: 'ClaimHeroIntent', controllerId: 'ctrl_alice', characterId: 'char_lyra' },
      'peer_eve'
    );
    expect(spoofClaim.accepted).toBe(false);
    expect(spoofClaim.reason).toContain('does not match controllerId');

    relay.submitIntent(
      { type: 'ClaimHeroIntent', controllerId: 'ctrl_alice', characterId: 'char_lyra' },
      'peer_alice'
    );
    const preMatchMove = relay.submitIntent(
      {
        type: 'MoveIntent',
        controllerId: 'ctrl_alice',
        heroId: 'char_lyra',
        mapId: 'map_1',
        x: 2,
        y: 2,
        facing: 'S',
      },
      'peer_alice'
    );
    expect(preMatchMove.accepted).toBe(false);
    expect(preMatchMove.reason).toContain('Match has not started');
  });

  it('rejects non-Host (role: "peer") attempting to execute AI DM engine directly', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'peer',
      hostHeroId: 'char_kael',
    });

    const res = world.handleAiDmMutationsAsHost('peer', [
      { type: 'MODIFY_ENTITY_HP', targetKind: 'hero', targetId: 'char_kael', delta: 10 },
    ]);

    expect(res.accepted).toBe(false);
    expect(res.reason).toContain('Only Host');
    expect(world.dmWorldNotes).toHaveLength(0);
  });

  it('keeps ambushEvent null in WorldSnapshot before any ambush occurs and populates it post-drain', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });

    const beforeSnap = world.toSnapshot();
    expect(beforeSnap.ambushEvent).toBeNull();

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 5, enemy.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(world.toSnapshot().ambushEvent).toBeNull();

    world.finishUnitActionAndDrain(enc.encounterId);
    const afterSnap = world.toSnapshot();
    expect(afterSnap.ambushEvent).not.toBeNull();
    expect(afterSnap.ambushEvent?.heroId).toBe('char_lyra');
  });
});
