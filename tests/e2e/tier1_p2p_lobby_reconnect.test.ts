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
import {
  cloneStarterScenario,
  exportScenarioToVssFile,
  importScenarioFromVssFile,
} from './harness/scenarioFixtures';
import { SplitWorldHarness } from './harness/worldHarness';

function makeExtraHero(id: string, name: string): Character {
  return {
    id,
    name,
    role: 'Scout',
    level: 2,
    maxHp: 20,
    ac: 14,
    backstory: `${name} of the frontier.`,
    skills: [
      {
        id: `sk_${id}_strike`,
        name: 'Quick Strike',
        description: 'Fast attack.',
        target: 'single_monster',
        blocks: [{ id: `blk_${id}_1`, type: 'damage', min: 5, max: 5, scope: 'target' }],
      },
    ],
    onCombatEnter: [
      { id: `ce_${id}`, type: 'shield', min: 3, max: 3, scope: 'self' },
      { id: `ce_log_${id}`, type: 'log', message: `${name} enters combat!` },
    ],
    onAmbush: [
      { id: `amb_${id}`, type: 'damage', min: 5, max: 5, scope: 'target' },
      { id: `amb_log_${id}`, type: 'log', message: `${name} ambushes!` },
    ],
  };
}

describe('Tier 1 — Feature 7: Singleplayer Parity (controllerId: "local")', () => {
  it('assigns controllerId: "local" to all heroes and heroWorlds in singleplayer mode', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    expect(world.heroes.length).toBeGreaterThanOrEqual(2);
    for (const hero of world.heroes) {
      expect(hero.controllerId).toBe('local');
      expect(world.heroWorlds[hero.instanceId].controllerId).toBe('local');
    }
  });

  it('ignores multiplayer heroControllers overrides when role is singleplayer', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_peer' },
    });

    expect(world.heroWorlds['char_kael'].controllerId).toBe('local');
    expect(world.heroWorlds['char_lyra'].controllerId).toBe('local');
    expect(world.heroes.every((h) => h.controllerId === 'local')).toBe(true);
  });

  it('runs the exact same split-world proximity pull and mid-combat join-in engine locally', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 8, enemy.y + 8);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();

    const joinMove = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(joinMove.bufferedJoin).toBe(true);

    const drained = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drained.joinedHeroIds).toEqual(['char_lyra']);
    expect(drained.ambushes[0].ambushTriggered).toBe(true);
    expect(world.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
  });

  it('allows singleplayer intents with controllerId: "local" without multiplayer heroClaims', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'LOCAL',
      hostPeerId: 'local_peer',
      hostControllerId: 'local',
      hostDisplayName: 'Solo Player',
      scenario,
    });

    expect(
      relay.submitIntent({
        type: 'MoveIntent',
        controllerId: 'local',
        heroId: 'char_kael',
        mapId: 'map_1',
        x: 2,
        y: 3,
        facing: 'E',
      }).accepted
    ).toBe(true);

    expect(
      relay.submitIntent({
        type: 'CombatActionIntent',
        controllerId: 'local',
        encounterId: 'enc_1',
        actorInstanceId: 'char_lyra',
        action: { kind: 'skill', skillId: 'sk_twin_bolts', targetInstanceId: 'en_1' },
      }).accepted
    ).toBe(true);

    expect(
      relay.submitIntent({
        type: 'FreeRoamInteractIntent',
        controllerId: 'local',
        heroId: 'char_kael',
        interactKind: 'ai_dm_prompt',
        promptText: 'Inspect the watchtower gate.',
      }).accepted
    ).toBe(true);
  });

  it('permits local BYOK AI DM execution in singleplayer mode and records oracle notes', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.4,
    });

    const initialHp = world.heroes.find((h) => h.instanceId === 'char_kael')!.currentHp;
    const res = world.handleAiDmMutationsAsHost(
      'singleplayer',
      [{ type: 'MODIFY_ENTITY_HP', targetKind: 'hero', targetId: 'char_kael', delta: -3 }],
      'Oakhaven Road',
      'Goblin trap grazes Kaelen'
    );

    expect(res.accepted).toBe(true);
    expect(res.note?.oracleRolls).toHaveLength(2);
    expect(world.heroes.find((h) => h.instanceId === 'char_kael')!.currentHp).toBe(initialHp - 3);
  });
});

describe('Tier 1 — Feature 8: Serverless P2P Networking & Host-Authoritative Star Topology', () => {
  it('generates and parses ?mode=play&room=<code> invite links for static hosting', () => {
    const url = generateInviteLink('https://poppycat1665.github.io/dnd-scenario-studio/', 'ELDER99');
    expect(url).toContain('mode=play');
    expect(url).toContain('room=ELDER99');

    const parsed = parseInviteLink(url);
    expect(parsed).toEqual({ mode: 'play', roomCode: 'ELDER99' });
  });

  it('maintains host-authoritative star topology where peers join via Host and receive LobbySnapshots', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'STAR01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'DungeonMaster',
      scenario,
    });

    const joinRes = relay.submitIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl_alice',
      displayName: 'Alice',
    });
    expect(joinRes.accepted).toBe(true);
    expect(relay.lobby.players).toHaveLength(2);
    expect(relay.lobby.players[0].isHost).toBe(true);
    expect(relay.lobby.players[1].isHost).toBe(false);

    const aliceInbox = relay.peerInboxes.get('ctrl_alice') ?? [];
    expect(aliceInbox.some((m) => m.type === 'LobbySnapshot')).toBe(true);
  });

  it('chunks and reassembles a .vss Scenario over ~16KB ScenarioChunk broadcasts', async () => {
    const base = cloneStarterScenario();
    const vssFile = await exportScenarioToVssFile(base, 'eldervale-p2p.vss');
    const imported = await importScenarioFromVssFile(vssFile);

    const chunks = chunkScenarioForTransfer(imported, 'tr_test_1', SCENARIO_CHUNK_SIZE_BYTES);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks.every((c) => c.type === 'ScenarioChunk' && c.transferId === 'tr_test_1')).toBe(true);

    const assembler = new ScenarioChunkAssembler();
    let result = null;
    for (const chunk of chunks) {
      result = assembler.pushChunk(chunk);
    }

    expect(result).not.toBeNull();
    expect(result?.meta.id).toBe(imported.meta.id);
    expect(result?.characters).toHaveLength(imported.characters.length);
  });

  it('uses ScenarioPayload fast path for <16KB scenarios and broadcasts WorldSnapshot to connected peers', () => {
    const scenario = cloneStarterScenario();
    expect(JSON.stringify(scenario).length).toBeLessThanOrEqual(SCENARIO_CHUNK_SIZE_BYTES);

    const relay = new P2PRoomRelay({
      roomCode: 'STAR02',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_a', 'ctrl_a', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_a', characterId: 'char_lyra' });

    const started = relay.startMatch('tr_match_1');
    expect(started.usedFastPath).toBe(true);
    expect(started.chunkBroadcasts).toHaveLength(0);

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_a' },
    });
    relay.broadcastSnapshot(world.toSnapshot('Match started!'));

    const aliceInbox = relay.peerInboxes.get('ctrl_a') ?? [];
    const payloadMsg = aliceInbox.find((m) => m.type === 'ScenarioPayload');
    expect(payloadMsg?.type).toBe('ScenarioPayload');
    if (payloadMsg?.type === 'ScenarioPayload') {
      expect(payloadMsg.scenario.meta.id).toBe(scenario.meta.id);
    }
    const snapMsg = aliceInbox.find((m) => m.type === 'WorldSnapshot');
    expect(snapMsg?.type).toBe('WorldSnapshot');
    if (snapMsg?.type === 'WorldSnapshot') {
      expect(snapMsg.snapshot.banner).toBe('Match started!');
      expect(snapMsg.snapshot.heroWorlds['char_lyra'].controllerId).toBe('ctrl_a');
    }
  });

  it('transfers >16KB .vss Scenario over multi-chunk ScenarioChunk broadcasts (chunks.length >= 2)', async () => {
    const largeScenario = cloneStarterScenario();
    largeScenario.worldMarkdown = `${largeScenario.worldMarkdown}\n${'Eldervale Chronicle. '.repeat(950)}`;
    const vssFile = await exportScenarioToVssFile(largeScenario, 'large-p2p.vss');
    const imported = await importScenarioFromVssFile(vssFile);
    expect(JSON.stringify(imported).length).toBeGreaterThan(SCENARIO_CHUNK_SIZE_BYTES);

    const relay = new P2PRoomRelay({
      roomCode: 'STAR2M',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario: imported,
    });
    relay.connectPeer('peer_a', 'ctrl_a', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_a', characterId: 'char_lyra' });

    const started = relay.startMatch('tr_multi_1');
    expect(started.usedFastPath).toBe(false);
    expect(started.chunkBroadcasts.length).toBeGreaterThanOrEqual(2);

    const aliceInbox = relay.peerInboxes.get('ctrl_a') ?? [];
    const aliceChunks = aliceInbox.filter(
      (m): m is Extract<typeof m, { type: 'ScenarioChunk' }> => m.type === 'ScenarioChunk'
    );
    expect(aliceChunks.length).toBeGreaterThanOrEqual(2);

    const assembler = new ScenarioChunkAssembler();
    let reassembled = null;
    for (const chunk of aliceChunks) {
      reassembled = assembler.pushChunk(chunk) ?? reassembled;
    }
    expect(reassembled).not.toBeNull();
    expect(reassembled?.meta.id).toBe(imported.meta.id);
    expect(reassembled?.characters).toHaveLength(imported.characters.length);
  });

  it('invokes Host onIntent listener for every submitted PeerIntent', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'STAR03',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    const receivedTypes: string[] = [];
    relay.onIntent((intent) => receivedTypes.push(intent.type));

    relay.submitIntent({ type: 'JoinLobbyIntent', controllerId: 'ctrl_p1', displayName: 'Bob' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' });
    relay.submitIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_p1',
      heroId: 'char_lyra',
      mapId: 'map_1',
      x: 4,
      y: 2,
      facing: 'N',
    });

    expect(receivedTypes).toEqual(['JoinLobbyIntent', 'ClaimHeroIntent', 'MoveIntent']);
  });
});

describe('Tier 1 — Feature 9: Multiplayer Lobby & 1-Hero-Per-Player .vss Hero Draft', () => {
  it('loads the .vss scenario roster into the pre-game lobby in "lobby" phase', async () => {
    const scenario = cloneStarterScenario({
      extraCharacters: [makeExtraHero('char_bryn', 'Bryn'), makeExtraHero('char_torin', 'Torin')],
    });
    const vss = await exportScenarioToVssFile(scenario);
    const loaded = await importScenarioFromVssFile(vss);

    const relay = new P2PRoomRelay({
      roomCode: 'LOBBY1',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario: loaded,
    });

    expect(relay.lobby.phase).toBe('lobby');
    expect(relay.lobby.scenarioId).toBe(loaded.meta.id);
    expect(relay.scenario.characters.map((c) => c.id)).toEqual([
      'char_kael',
      'char_lyra',
      'char_bryn',
      'char_torin',
    ]);
  });

  it('locks a claimed hero to the claiming peer controllerId and blocks other peers', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'LOBBY2',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Player 1');
    relay.connectPeer('peer_2', 'ctrl_2', 'Player 2');

    const claim1 = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_1',
      characterId: 'char_kael',
    });
    expect(claim1.accepted).toBe(true);
    expect(relay.lobby.heroClaims['char_kael']).toBe('ctrl_1');

    const claim2 = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_2',
      characterId: 'char_kael',
    });
    expect(claim2.accepted).toBe(false);
    expect(relay.lobby.heroClaims['char_kael']).toBe('ctrl_1');
  });

  it('enforces 1 hero per player by releasing the previous hero when claiming a new one', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'LOBBY3',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Player 1');

    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_kael' });
    expect(relay.lobby.heroClaims['char_kael']).toBe('ctrl_1');

    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    expect(relay.lobby.heroClaims['char_kael']).toBeUndefined();
    expect(relay.lobby.heroClaims['char_lyra']).toBe('ctrl_1');
    expect(relay.lobby.players.find((p) => p.controllerId === 'ctrl_1')?.claimedHeroId).toBe('char_lyra');
  });

  it('keeps unclaimed heroes benched/unspawned when the Host starts the match', () => {
    const scenario = cloneStarterScenario({
      extraCharacters: [makeExtraHero('char_bryn', 'Bryn')],
    });
    const relay = new P2PRoomRelay({
      roomCode: 'LOBBY4',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');

    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });

    const started = relay.startMatch();
    expect(relay.lobby.phase).toBe('playing');
    expect(started.activeHeroIds).toEqual(['char_kael', 'char_lyra']);
    expect(started.benchedHeroIds).toEqual(['char_bryn']);

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: started.activeHeroIds,
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_1' },
    });
    expect(world.heroes.map((h) => h.instanceId)).toEqual(['char_kael', 'char_lyra']);
    expect(world.heroWorlds['char_bryn']).toBeUndefined();
  });

  it('allows a player to unclaim their hero (characterId: null) so another peer can draft it', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'LOBBY5',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.connectPeer('peer_2', 'ctrl_2', 'Bob');

    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: null });

    expect(relay.lobby.heroClaims['char_kael']).toBeUndefined();
    const bobClaim = relay.submitIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_2',
      characterId: 'char_kael',
    });
    expect(bobClaim.accepted).toBe(true);
    expect(relay.lobby.heroClaims['char_kael']).toBe('ctrl_2');
  });
});

describe('Tier 1 — Feature 10: Reconnect Recovery', () => {
  it('persists controllerId per roomCode and auto-rebinds the peer to their original hero on rejoin', () => {
    const scenario = cloneStarterScenario();
    const store = new SessionStorageControllerStore();
    const aliceCtrl = store.getOrCreateControllerId('REC01', 'ctrl_alice_persist');

    const relay = new P2PRoomRelay({
      roomCode: 'REC01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_alice_1', aliceCtrl, 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: aliceCtrl, characterId: 'char_lyra' });
    relay.startMatch();

    relay.disconnectPeer(aliceCtrl);
    expect(relay.lobby.players.find((p) => p.controllerId === aliceCtrl)?.connected).toBe(false);

    const restoredCtrl = store.getOrCreateControllerId('REC01', 'ctrl_should_not_be_used');
    expect(restoredCtrl).toBe('ctrl_alice_persist');

    const rejoin = relay.connectPeer('peer_alice_2', restoredCtrl, 'Alice');
    expect(rejoin.reconnected).toBe(true);
    expect(rejoin.claimedHeroId).toBe('char_lyra');
    expect(relay.lobby.players.find((p) => p.controllerId === restoredCtrl)?.connected).toBe(true);
  });

  it('teleports the reconnected hero to the Host current grid tile during free-roam', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
    });

    world.moveHero('char_kael', 7, 4);
    world.moveHero('char_lyra', 1, 1);

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.teleportedTo).toEqual({ mapId: world.currentMapId, x: 7, y: 4 });
    expect(rec.bufferedIntoEncounterId).toBeNull();
    expect(world.heroWorlds['char_lyra'].x).toBe(7);
    expect(world.heroWorlds['char_lyra'].y).toBe(4);
  });

  it('buffers the reconnected hero into the Host active combat encounter via pendingJoiners', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.05,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', 0, 0);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    const rec = world.reconnectHeroToHost('char_lyra');
    expect(rec.teleportedTo).toEqual({ mapId: world.currentMapId, x: enemy.x, y: enemy.y });
    expect(rec.bufferedIntoEncounterId).toBe(enc.encounterId);
    expect(enc.pendingJoiners.some((pj) => pj.heroId === 'char_lyra')).toBe(true);
    // Not in active combatants until post-action drain
    expect(enc.combatants.some((c) => c.instanceId === 'char_lyra')).toBe(false);
  });

  it('drains the buffered reconnected hero after the current unit action with SP coin flip & onCombatEnter', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.05,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', 0, 0);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    world.reconnectHeroToHost('char_lyra');
    const drainRes = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drainRes.joinedHeroIds).toEqual(['char_lyra']);
    expect(drainRes.ambushes).toHaveLength(1);
    expect(drainRes.ambushes[0].ambushTriggered).toBe(true);
    expect(world.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
    expect(enc.combatants.find((c) => c.instanceId === 'char_lyra')?.shield).toBeGreaterThan(0);
  });

  it('handles RequestReconnectSyncIntent through P2PRoomRelay and resumes WorldSnapshot delivery', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'REC02',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    relay.startMatch();
    relay.disconnectPeer('ctrl_1');

    const inboxBefore = relay.peerInboxes.get('ctrl_1')!.length;
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_1' },
    });
    // Broadcast while disconnected should not be delivered
    relay.broadcastSnapshot(world.toSnapshot('While disconnected'));
    expect(relay.peerInboxes.get('ctrl_1')!.length).toBe(inboxBefore);

    const req = relay.submitIntent({
      type: 'RequestReconnectSyncIntent',
      controllerId: 'ctrl_1',
      displayName: 'Alice',
    });
    expect(req.accepted).toBe(true);

    relay.broadcastSnapshot(world.toSnapshot('Reconnected!'));
    const latest = relay.peerInboxes.get('ctrl_1')!.at(-1);
    expect(latest?.type).toBe('WorldSnapshot');
  });
});

describe('Tier 1 — Feature 11: Client/Sync UI State, controllerId Gating, Post-Action Transition & Host-Only AI DM', () => {
  it('enforces controllerId gating on MoveIntent and CombatActionIntent', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SYNC01',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_1', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_kael' });
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_1', characterId: 'char_lyra' });
    relay.startMatch();

    // Alice can move Lyra, cannot move Kaelen
    expect(
      relay.submitIntent({
        type: 'MoveIntent',
        controllerId: 'ctrl_1',
        heroId: 'char_lyra',
        mapId: 'map_1',
        x: 2,
        y: 2,
        facing: 'S',
      }).accepted
    ).toBe(true);

    const badMove = relay.submitIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_1',
      heroId: 'char_kael',
      mapId: 'map_1',
      x: 2,
      y: 2,
      facing: 'S',
    });
    expect(badMove.accepted).toBe(false);

    // Alice can act for Lyra in combat, cannot act for Kaelen in combat
    expect(
      relay.submitIntent({
        type: 'CombatActionIntent',
        controllerId: 'ctrl_1',
        encounterId: 'enc_1',
        actorInstanceId: 'char_lyra',
        action: { kind: 'skill', skillId: 'sk_twin_bolts', targetInstanceId: 'en_1' },
      }).accepted
    ).toBe(true);

    const badCombat = relay.submitIntent({
      type: 'CombatActionIntent',
      controllerId: 'ctrl_1',
      encounterId: 'enc_1',
      actorInstanceId: 'char_kael',
      action: { kind: 'skill', skillId: 'sk_radiant_cleave', targetInstanceId: 'en_1' },
    });
    expect(badCombat.accepted).toBe(false);
  });

  it('transitions peer UI state between free-roam and combat only at the post-action boundary', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.05,
    });

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 6, enemy.y + 6);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    // Lyra steps onto combatTile: buffered, still in free-roam UI state before action finishes
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const preDrainSnap = world.toSnapshot();
    expect(preDrainSnap.heroWorlds['char_lyra'].encounterId).toBeNull();

    // Post-action boundary drains joiner -> snapshot now transitions Lyra into encounter
    world.finishUnitActionAndDrain(enc.encounterId);
    const postDrainSnap = world.toSnapshot();
    expect(postDrainSnap.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
    expect(postDrainSnap.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'char_lyra')).toBe(true);
  });

  it('syncs AmbushEventPayload and enemy walk-ins in WorldSnapshot across all connected clients', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.05,
    });
    const relay = new P2PRoomRelay({
      roomCode: 'SYNC02',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_alice', 'Alice');

    const enemy = world.liveEnemies[0];
    world.moveHero('char_kael', enemy.x, enemy.y);
    world.moveHero('char_lyra', enemy.x + 6, enemy.y + 6);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy.x, y: enemy.y });

    world.addPatrolEnemy({
      placementId: 'pl_walkin_1',
      enemyId: 'en_raider',
      name: 'Walk-In Raider',
      mapId: world.currentMapId,
      x: enc.combatTile.x + 1,
      y: enc.combatTile.y,
      patrolPath: [{ x: enc.combatTile.x + 1, y: enc.combatTile.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 1.5,
      encounterId: null,
    });

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const tickRes = world.tickFreeRoamEnemies();
    expect(tickRes.bufferedWalkIns).toContain('pl_walkin_1');

    const drainRes = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drainRes.joinedHeroIds).toEqual(['char_lyra']);
    expect(drainRes.joinedEnemyIds).toEqual(['pl_walkin_1']);

    const snap = world.toSnapshot('Lyra ambushed the enemy!');
    relay.broadcastSnapshot(snap);

    const aliceSnap = relay.peerInboxes.get('ctrl_alice')?.at(-1);
    expect(aliceSnap?.type).toBe('WorldSnapshot');
    if (aliceSnap?.type === 'WorldSnapshot') {
      expect(aliceSnap.snapshot.ambushEvent?.heroId).toBe('char_lyra');
      expect(aliceSnap.snapshot.ambushEvent?.ambushTriggered).toBe(true);
      expect(
        aliceSnap.snapshot.encounters[enc.encounterId].combatants.some(
          (c) => c.instanceId === 'pl_walkin_1'
        )
      ).toBe(true);
    }
  });

  it('routes AI DM prompt intents from peer to Host and executes AI DM only on Host', () => {
    const scenario = cloneStarterScenario();
    const relay = new P2PRoomRelay({
      roomCode: 'SYNC03',
      hostPeerId: 'peer_host',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    relay.connectPeer('peer_1', 'ctrl_alice', 'Alice');
    relay.submitIntent({ type: 'ClaimHeroIntent', controllerId: 'ctrl_alice', characterId: 'char_lyra' });
    relay.startMatch('tr_sync03');

    const intentRes = relay.submitIntent({
      type: 'FreeRoamInteractIntent',
      controllerId: 'ctrl_alice',
      heroId: 'char_lyra',
      interactKind: 'ai_dm_prompt',
      promptText: 'Search the altar for hidden runes.',
    });
    expect(intentRes.accepted).toBe(true);

    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ctrl_host', char_lyra: 'ctrl_alice' },
      rng: () => 0.5,
    });

    const peerAttempt = world.handleAiDmMutationsAsHost('peer', [
      { type: 'TRANSFER_ITEM', mode: 'give_to_party', itemName: 'Glowing Sigil', quantity: 1 },
    ]);
    expect(peerAttempt.accepted).toBe(false);

    const hostExec = world.handleAiDmMutationsAsHost(
      'host',
      [{ type: 'TRANSFER_ITEM', mode: 'give_to_party', itemName: 'Glowing Sigil', quantity: 1 }],
      'Watchtower Altar',
      'Lyra uncovers a glowing sigil'
    );
    expect(hostExec.accepted).toBe(true);

    relay.broadcastSnapshot(world.toSnapshot());
    const aliceLatest = relay.peerInboxes.get('ctrl_alice')?.at(-1);
    expect(aliceLatest?.type).toBe('WorldSnapshot');
    if (aliceLatest?.type === 'WorldSnapshot') {
      expect(aliceLatest.snapshot.inventory.some((i) => i.item.name === 'Glowing Sigil')).toBe(true);
      expect(aliceLatest.snapshot.dmWorldNotes).toHaveLength(1);
    }
  });

  it('increments WorldSnapshot seq monotonically across state broadcasts', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
    });

    const s1 = world.toSnapshot('Step 1');
    const s2 = world.toSnapshot('Step 2');
    const s3 = world.toSnapshot('Step 3');

    expect(s1.seq).toBe(1);
    expect(s2.seq).toBe(2);
    expect(s3.seq).toBe(3);
    expect(s3.timestamp).toBeGreaterThan(s2.timestamp);
  });
});
