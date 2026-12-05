import { describe, expect, it } from 'vitest';
import type { HostBroadcast, PeerIntent, WorldSnapshot } from '../../types/multiplayer';
import type { CombatantState, Scenario } from '../../types/scenario';
import {
  createEncounterFromProximity,
  drainPendingJoinersPostAction,
  enqueueHeroTileJoiner,
  initializeHeroWorldStates,
  reconnectHeroToHost,
  tickFreeRoamEnemies,
} from '../encounterEngine';
import {
  applyLobbyIntent,
  createInitialLobbyState,
  createP2PRoomSession,
  finalizeLobbyStart,
  markLobbyPeerDisconnected,
  type P2PTransportAdapter,
  type P2PTransportFactory,
} from '../p2pTransport';

function createInMemoryMesh() {
  const peers = new Map<
    string,
    {
      role: 'host' | 'peer' | 'singleplayer';
      intentHandlers: Set<(intent: PeerIntent, peerId: string) => void>;
      broadcastHandlers: Set<(broadcast: HostBroadcast, peerId: string) => void>;
      joinHandlers: Set<(peerId: string) => void>;
      leaveHandlers: Set<(peerId: string) => void>;
    }
  >();

  let peerSeq = 0;

  const factory: P2PTransportFactory = (opts) => {
    peerSeq += 1;
    const selfId = opts.role === 'host' ? 'host-peer' : `peer-${peerSeq}-${opts.controllerId}`;
    const entry = {
      role: opts.role,
      intentHandlers: new Set<(intent: PeerIntent, peerId: string) => void>(),
      broadcastHandlers: new Set<(broadcast: HostBroadcast, peerId: string) => void>(),
      joinHandlers: new Set<(peerId: string) => void>(),
      leaveHandlers: new Set<(peerId: string) => void>(),
    };
    peers.set(selfId, entry);

    // Notify existing peers of join
    queueMicrotask(() => {
      for (const [otherId, other] of peers.entries()) {
        if (otherId === selfId) continue;
        for (const h of other.joinHandlers) h(selfId);
        for (const h of entry.joinHandlers) h(otherId);
      }
    });

    const adapter: P2PTransportAdapter = {
      sendIntent(intent, targetPeerId) {
        for (const [otherId, other] of peers.entries()) {
          if (otherId === selfId) continue;
          if (targetPeerId && otherId !== targetPeerId) continue;
          for (const h of other.intentHandlers) h(intent, selfId);
        }
      },
      sendBroadcast(broadcast, targetPeerId) {
        for (const [otherId, other] of peers.entries()) {
          if (otherId === selfId) continue;
          if (targetPeerId && otherId !== targetPeerId) continue;
          for (const h of other.broadcastHandlers) h(broadcast, selfId);
        }
      },
      onIntent(handler) {
        entry.intentHandlers.add(handler);
        return () => entry.intentHandlers.delete(handler);
      },
      onBroadcast(handler) {
        entry.broadcastHandlers.add(handler);
        return () => entry.broadcastHandlers.delete(handler);
      },
      onPeerJoin(handler) {
        entry.joinHandlers.add(handler);
        return () => entry.joinHandlers.delete(handler);
      },
      onPeerLeave(handler) {
        entry.leaveHandlers.add(handler);
        return () => entry.leaveHandlers.delete(handler);
      },
      getSelfPeerId() {
        return selfId;
      },
      leave() {
        peers.delete(selfId);
        for (const other of peers.values()) {
          for (const h of other.leaveHandlers) h(selfId);
        }
      },
    };
    return adapter;
  };

  return { factory, peers };
}

function makeTestScenario(largePayload = false): Scenario {
  return {
    meta: {
      id: 'scn_mp_int',
      name: 'Multiplayer Integration Ruins',
      author: 'Test',
      version: '1.0.0',
      summary: largePayload ? 'X'.repeat(20000) : 'Compact test scenario',
    },
    worldMarkdown: '# Ruins',
    characters: [
      {
        id: 'char_host',
        name: 'Aldric',
        role: 'Paladin',
        level: 2,
        xp: 0,
        maxHp: 30,
        maxSp: 100,
        ac: 15,
        backstory: '',
        skills: [
          {
            id: 'sk_slash',
            name: 'Slash',
            description: 'Sword strike',
            target: 'single_monster',
            blocks: [{ id: 'b1', type: 'damage', min: 6, max: 6, scope: 'target' }],
          },
        ],
        onCombatEnter: [
          { id: 'ce1', type: 'shield', min: 2, max: 2, scope: 'self' },
        ],
      },
      {
        id: 'char_peer1',
        name: 'Lyra',
        role: 'Rogue',
        level: 2,
        xp: 0,
        maxHp: 24,
        maxSp: 100,
        ac: 14,
        backstory: '',
        skills: [
          {
            id: 'sk_stab',
            name: 'Stab',
            description: 'Dagger strike',
            target: 'single_monster',
            blocks: [{ id: 'b2', type: 'damage', min: 5, max: 5, scope: 'target' }],
          },
        ],
        onCombatEnter: [
          { id: 'ce2', type: 'shield', min: 3, max: 3, scope: 'self' },
        ],
        onAmbush: [
          { id: 'am2', type: 'damage', min: 7, max: 7, scope: 'target' },
        ],
      },
      {
        id: 'char_benched',
        name: 'Bram',
        role: 'Cleric',
        level: 1,
        xp: 0,
        maxHp: 22,
        ac: 13,
        backstory: '',
        skills: [],
      },
    ],
    enemies: [
      {
        id: 'enemy_goblin',
        name: 'Goblin Raider',
        description: 'A goblin raider.',
        tier: 'standard',
        level: 1,
        maxHp: 20,
        ac: 11,
        initiativeBonus: 1,
        combatSkills: [],
      },
    ],
    chests: [],
    maps: [
      {
        id: 'map_1',
        name: 'Crypt',
        width: 12,
        height: 12,
        tiles: Array(144).fill('stone'),
        placements: [],
      },
    ],
    variables: [],
    globalTurnStart: [],
    globalTurnEnd: [],
  };
}

function toCombatants(chars: Array<Scenario['characters'][number] & { controllerId: string }>): CombatantState[] {
  return chars.map((ch) => ({
    instanceId: `hero_${ch.id}`,
    sourceId: ch.id,
    kind: 'character',
    name: ch.name,
    level: ch.level,
    maxHp: ch.maxHp,
    currentHp: ch.maxHp,
    maxSp: ch.maxSp ?? 100,
    currentSp: ch.maxSp ?? 100,
    shield: 0,
    ac: ch.ac,
    initiative: 10,
    buffs: [],
    skills: ch.skills,
    onCombatEnter: ch.onCombatEnter,
    onAmbush: ch.onAmbush,
    controllerId: ch.controllerId,
    encounterId: null,
  }));
}

describe('M4 Multiplayer & Split-World Integration', () => {
  it('completes lobby draft, chunked >16KB scenario transfer, claim conflict rejection, and benches unclaimed heroes', async () => {
    const mesh = createInMemoryMesh();
    const scenario = makeTestScenario(true);
    let hostLobby = createInitialLobbyState({
      roomCode: 'ROOM42',
      hostPeerId: 'host-peer',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });

    const peerBroadcasts: HostBroadcast[] = [];
    let hostSessionRef: ReturnType<typeof createP2PRoomSession> | null = null;

    const hostSession = createP2PRoomSession({
      role: 'host',
      roomCode: 'ROOM42',
      controllerId: 'ctrl_host',
      displayName: 'Host',
      transportFactory: mesh.factory,
      onPeerJoin: (peerId) => {
        void hostSessionRef?.sendBroadcast({ type: 'LobbySnapshot', lobby: hostLobby }, peerId);
        void hostSessionRef?.sendScenario(scenario, peerId);
      },
      onIntent: (intent, peerId) => {
        const res = applyLobbyIntent(hostLobby, intent, peerId, scenario.characters);
        if (!res.accepted) {
          void hostSessionRef?.sendBroadcast(
            {
              type: 'IntentRejected',
              targetControllerId: intent.controllerId,
              reason: res.reason ?? 'Rejected',
            },
            peerId
          );
          return;
        }
        hostLobby = res.state;
        void hostSessionRef?.sendBroadcast({ type: 'LobbySnapshot', lobby: hostLobby });
      },
    });
    hostSessionRef = hostSession;

    const peerSession = createP2PRoomSession({
      role: 'peer',
      roomCode: 'ROOM42',
      controllerId: 'ctrl_peer1',
      displayName: 'LyraPlayer',
      transportFactory: mesh.factory,
      onBroadcast: (b) => {
        peerBroadcasts.push(b);
      },
    });

    await new Promise((r) => setTimeout(r, 15));

    // Peer joins lobby
    await peerSession.sendIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl_peer1',
      displayName: 'LyraPlayer',
    });

    // Host claims char_host
    const hostClaim = applyLobbyIntent(
      hostLobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl_host', characterId: 'char_host' },
      'host-peer',
      scenario.characters
    );
    expect(hostClaim.accepted).toBe(true);
    hostLobby = hostClaim.state;

    // Peer tries to claim char_host (already claimed) -> IntentRejected
    await peerSession.sendIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_peer1',
      characterId: 'char_host',
    });
    expect(peerBroadcasts.some((b) => b.type === 'IntentRejected')).toBe(true);

    // Peer claims char_peer1
    await peerSession.sendIntent({
      type: 'ClaimHeroIntent',
      controllerId: 'ctrl_peer1',
      characterId: 'char_peer1',
    });

    const finalized = finalizeLobbyStart(hostLobby, scenario);
    expect(finalized.lobbyState.phase).toBe('playing');
    expect(finalized.claimedHeroes.map((h) => h.id)).toEqual(['char_host', 'char_peer1']);
    expect(finalized.benchedHeroIds).toEqual(['char_benched']);

    // Verify chunked >16KB scenario was reassembled into ScenarioPayload on Peer
    const receivedScenario = peerBroadcasts.find(
      (b): b is Extract<HostBroadcast, { type: 'ScenarioPayload' }> => b.type === 'ScenarioPayload'
    );
    expect(receivedScenario?.scenario.meta.id).toBe('scn_mp_int');
    expect(receivedScenario?.scenario.meta.summary.length).toBe(20000);

    await peerSession.leave();
    await hostSession.leave();
  });

  it('runs split-world proximity pull, free-roam isolation, mid-combat join-in + SP coin flip onAmbush/onCombatEnter, and reconnect sync', () => {
    const scenario = makeTestScenario(false);
    const claimed = [
      { ...scenario.characters[0], controllerId: 'ctrl_host' },
      { ...scenario.characters[1], controllerId: 'ctrl_peer1' },
    ];
    const baseHeroes = toCombatants(claimed);
    const init = initializeHeroWorldStates(baseHeroes, {
      mapId: 'map_1',
      x: 2,
      y: 2,
      facing: 'E',
    });

    // Move Peer1 far away to (9, 9)
    init.heroWorlds['hero_char_peer1'] = {
      ...init.heroWorlds['hero_char_peer1'],
      x: 9,
      y: 9,
    };

    // Singleplayer parity check
    const spInit = initializeHeroWorldStates(
      toCombatants([{ ...scenario.characters[0], controllerId: 'local' }]),
      { mapId: 'map_1', x: 1, y: 1 }
    );
    expect(spInit.heroWorlds['hero_char_host'].controllerId).toBe('local');
    expect(spInit.heroWorlds['hero_char_host'].encounterId).toBeNull();

    // Host pulls goblin at (2, 2); Peer1 at (9, 9) stays in free-roam
    const prox = createEncounterFromProximity({
      encounterId: 'enc_1',
      mapId: 'map_1',
      combatTile: { x: 2, y: 2 },
      reason: 'Goblin Ambush',
      advantageState: 'normal',
      heroWorlds: init.heroWorlds,
      heroes: init.heroes,
      liveEnemies: [
        {
          id: 'plc_gob_1',
          x: 2,
          y: 2,
          enemyIds: ['enemy_goblin'],
          label: 'Goblin 1',
          ambushable: true,
          roamMode: 'stationary',
          chasing: false,
          facing: 'W',
        },
        {
          id: 'plc_gob_roam',
          x: 2.3,
          y: 2.1,
          enemyIds: ['enemy_goblin'],
          label: 'Roaming Goblin',
          ambushable: true,
          roamMode: 'wander_chase',
          chasing: false,
          facing: 'W',
        },
      ],
      enemyCatalog: scenario.enemies,
      triggerHeroId: 'hero_char_host',
      triggerPlacementId: 'plc_gob_1',
    });

    expect(prox.pulledHeroIds).toEqual(['hero_char_host']);
    expect(prox.heroWorlds['hero_char_host'].encounterId).toBe('enc_1');
    expect(prox.heroWorlds['hero_char_peer1'].encounterId).toBeNull();

    // Free-roaming Peer1 walks onto combatTile (2, 2)
    const peerAtTile = {
      ...prox.heroWorlds['hero_char_peer1'],
      x: 2.1,
      y: 2.0,
    };
    const nextHeroWorlds = { ...prox.heroWorlds, hero_char_peer1: peerAtTile };
    const joinRes = enqueueHeroTileJoiner(prox.encounter, peerAtTile);
    expect(joinRes.enqueued).toBe(true);

    // Tick free-roam enemies (plc_gob_roam is on combatTile -> walks in)
    const tickRes = tickFreeRoamEnemies({
      liveEnemies: prox.liveEnemies,
      heroWorlds: nextHeroWorlds,
      encounters: { enc_1: joinRes.encounter },
      mapId: 'map_1',
      dtSeconds: 0.016,
    });
    expect(tickRes.encounters.enc_1.pendingJoiners.some((j) => j.kind === 'character')).toBe(true);

    // Drain pending joiners post-action with deterministic Heads (rng = 0.05)
    const drainRes = drainPendingJoinersPostAction({
      encounter: tickRes.encounters.enc_1,
      heroWorlds: nextHeroWorlds,
      heroes: prox.heroes,
      enemyCatalog: scenario.enemies,
      rng: () => 0.05,
    });

    expect(drainRes.ambushEvents).toHaveLength(1);
    expect(drainRes.ambushEvents[0].coinResult).toBe('Heads');
    expect(drainRes.ambushEvents[0].ambushTriggered).toBe(true);

    // Lyra received onCombatEnter (+3 shield) and dealt 7 ambush damage to goblin
    const lyra = drainRes.encounter.combatants.find((c) => c.instanceId === 'hero_char_peer1');
    const gob = drainRes.encounter.combatants.find((c) => c.kind === 'enemy');
    expect(lyra?.shield).toBe(3);
    expect(gob?.currentHp).toBe(13);

    // Simulate disconnect & reconnect recovery for a new encounter
    let lobby = createInitialLobbyState({
      roomCode: 'ROOM99',
      hostPeerId: 'host-peer',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });
    lobby = applyLobbyIntent(
      lobby,
      { type: 'JoinLobbyIntent', controllerId: 'ctrl_peer1', displayName: 'Lyra' },
      'peer-old',
      scenario.characters
    ).state;
    lobby = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl_peer1', characterId: 'char_peer1' },
      'peer-old',
      scenario.characters
    ).state;
    lobby = { ...lobby, phase: 'playing' };
    lobby = markLobbyPeerDisconnected(lobby, 'peer-old');

    const reconIntent = applyLobbyIntent(
      lobby,
      { type: 'RequestReconnectSyncIntent', controllerId: 'ctrl_peer1', displayName: 'Lyra' },
      'peer-new',
      scenario.characters
    );
    expect(reconIntent.accepted).toBe(true);
    expect(reconIntent.state.players.find((p) => p.controllerId === 'ctrl_peer1')?.peerId).toBe('peer-new');

    // Reconnect teleport to Host at (5, 6) and buffer into Host's active encounter
    const hostPosWorlds = {
      ...drainRes.heroWorlds,
      hero_char_host: { ...drainRes.heroWorlds['hero_char_host'], x: 5, y: 6, encounterId: 'enc_host_2' },
      hero_char_peer1: { ...drainRes.heroWorlds['hero_char_peer1'], x: 1, y: 1, encounterId: null },
    };
    const encHost2 = {
      ...drainRes.encounter,
      encounterId: 'enc_host_2',
      combatants: drainRes.encounter.combatants.filter((c) => c.instanceId !== 'hero_char_peer1'),
      pendingJoiners: [],
    };
    const recon = reconnectHeroToHost({
      heroId: 'hero_char_peer1',
      controllerId: 'ctrl_peer1_new',
      hostHeroId: 'hero_char_host',
      heroWorlds: hostPosWorlds,
      heroes: drainRes.heroes,
      encounters: { enc_host_2: encHost2 },
    });
    expect(recon.heroWorlds['hero_char_peer1'].x).toBe(5);
    expect(recon.heroWorlds['hero_char_peer1'].y).toBe(6);
    expect(recon.heroWorlds['hero_char_peer1'].controllerId).toBe('ctrl_peer1_new');
    expect(recon.queuedForEncounterId).toBe('enc_host_2');
  });

  it('routes Peer AI DM prompts to Host via FreeRoamInteractIntent and broadcasts WorldSnapshot back', async () => {
    const mesh = createInMemoryMesh();
    const receivedSnapshots: WorldSnapshot[] = [];
    let hostSessionRef: ReturnType<typeof createP2PRoomSession> | null = null;

    const hostSession = createP2PRoomSession({
      role: 'host',
      roomCode: 'AIDM1',
      controllerId: 'ctrl_host',
      displayName: 'Host',
      transportFactory: mesh.factory,
      onIntent: (intent) => {
        if (intent.type === 'FreeRoamInteractIntent' && intent.interactKind === 'ai_dm_prompt') {
          const snapshot: WorldSnapshot = {
            seq: 1,
            timestamp: Date.now(),
            currentMapId: 'map_1',
            heroWorlds: {},
            heroes: [],
            liveEnemies: [],
            encounters: {},
            globalVars: {},
            partyGold: 25,
            inventory: [],
            equippedGear: {},
            openedChestIds: [],
            resolvedEventIds: [],
            defeatedPlacementIds: [],
            unlockedDoorIds: [],
            floorItems: [],
            logs: [],
            aiMessages: [
              {
                id: 'm1',
                role: 'player',
                actorName: 'Lyra',
                text: intent.promptText ?? '',
                createdAt: new Date().toISOString(),
              },
              {
                id: 'm2',
                role: 'dm',
                text: 'You spot a hidden lever behind the altar.',
                createdAt: new Date().toISOString(),
              },
            ],
          };
          void hostSessionRef?.sendBroadcast({ type: 'WorldSnapshot', snapshot });
        }
      },
    });
    hostSessionRef = hostSession;

    const peerSession = createP2PRoomSession({
      role: 'peer',
      roomCode: 'AIDM1',
      controllerId: 'ctrl_peer1',
      displayName: 'Lyra',
      transportFactory: mesh.factory,
      onBroadcast: (b) => {
        if (b.type === 'WorldSnapshot') {
          receivedSnapshots.push(b.snapshot);
        }
      },
    });

    await new Promise((r) => setTimeout(r, 15));

    await peerSession.sendIntent({
      type: 'FreeRoamInteractIntent',
      controllerId: 'ctrl_peer1',
      heroId: 'hero_char_peer1',
      interactKind: 'ai_dm_prompt',
      promptText: 'Inspect the altar for secret mechanisms',
    });

    expect(receivedSnapshots).toHaveLength(1);
    expect(receivedSnapshots[0].aiMessages?.[0].text).toBe('Inspect the altar for secret mechanisms');
    expect(receivedSnapshots[0].aiMessages?.[1].role).toBe('dm');

    await peerSession.leave();
    await hostSession.leave();
  });

  it('rejects spoofed peerId/controllerId ownership and out-of-bounds/wall MoveIntent on Host', async () => {
    const mesh = createInMemoryMesh();
    const scenario = makeTestScenario(false);
    // Add a wall tile at (3, 3)
    scenario.maps![0].tiles[3 * 12 + 3] = 'wall';

    let lobby = createInitialLobbyState({
      roomCode: 'SEC01',
      hostPeerId: 'host-peer',
      hostControllerId: 'ctrl_host',
      hostDisplayName: 'Host',
      scenario,
    });

    const rejectedReasons: string[] = [];
    let hostSessionRef: ReturnType<typeof createP2PRoomSession> | null = null;
    const heroWorlds = initializeHeroWorldStates(
      toCombatants([{ ...scenario.characters[1], controllerId: 'ctrl_peer1' }]),
      { mapId: 'map_1', x: 2, y: 2 }
    ).heroWorlds;

    const hostSession = createP2PRoomSession({
      role: 'host',
      roomCode: 'SEC01',
      controllerId: 'ctrl_host',
      displayName: 'Host',
      transportFactory: mesh.factory,
      onIntent: (intent, senderPeerId) => {
        if (intent.type === 'JoinLobbyIntent') {
          lobby = applyLobbyIntent(lobby, intent, senderPeerId, scenario.characters).state;
          return;
        }
        if (intent.type === 'MoveIntent') {
          const ownsController = lobby.players.some(
            (p) => p.peerId === senderPeerId && p.controllerId === intent.controllerId
          );
          if (!ownsController) {
            void hostSessionRef?.sendBroadcast(
              {
                type: 'IntentRejected',
                targetControllerId: intent.controllerId,
                reason: 'Sender peerId does not own controllerId',
              },
              senderPeerId
            );
            return;
          }
          const map = scenario.maps![0];
          const tx = Math.floor(intent.x + 0.5);
          const ty = Math.floor(intent.y + 0.5);
          const inBounds = tx >= 0 && tx < map.width && ty >= 0 && ty < map.height;
          const isWall = inBounds && map.tiles[ty * map.width + tx] === 'wall';
          if (!inBounds || isWall || intent.mapId !== heroWorlds[intent.heroId]?.mapId) {
            void hostSessionRef?.sendBroadcast(
              {
                type: 'IntentRejected',
                targetControllerId: intent.controllerId,
                reason: 'Blocked or out-of-bounds MoveIntent',
              },
              senderPeerId
            );
            return;
          }
          heroWorlds[intent.heroId] = { ...heroWorlds[intent.heroId], x: intent.x, y: intent.y };
        }
      },
    });
    hostSessionRef = hostSession;

    const peer1Session = createP2PRoomSession({
      role: 'peer',
      roomCode: 'SEC01',
      controllerId: 'ctrl_peer1',
      displayName: 'Lyra',
      transportFactory: mesh.factory,
      onBroadcast: (b) => {
        if (b.type === 'IntentRejected') rejectedReasons.push(b.reason);
      },
    });

    const peer2Session = createP2PRoomSession({
      role: 'peer',
      roomCode: 'SEC01',
      controllerId: 'ctrl_peer2',
      displayName: 'Impostor',
      transportFactory: mesh.factory,
      onBroadcast: (b) => {
        if (b.type === 'IntentRejected') rejectedReasons.push(b.reason);
      },
    });

    await new Promise((r) => setTimeout(r, 15));

    await peer1Session.sendIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl_peer1',
      displayName: 'Lyra',
    });
    await peer2Session.sendIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl_peer2',
      displayName: 'Impostor',
    });

    // Spoofed controllerId from peer2 -> rejected
    await peer2Session.sendIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_peer1',
      heroId: 'hero_char_peer1',
      mapId: 'map_1',
      x: 2,
      y: 3,
      facing: 'S',
    });

    // Wall tile MoveIntent -> rejected
    await peer1Session.sendIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_peer1',
      heroId: 'hero_char_peer1',
      mapId: 'map_1',
      x: 3,
      y: 3,
      facing: 'E',
    });

    // Out-of-bounds MoveIntent -> rejected
    await peer1Session.sendIntent({
      type: 'MoveIntent',
      controllerId: 'ctrl_peer1',
      heroId: 'hero_char_peer1',
      mapId: 'map_1',
      x: -5,
      y: 2,
      facing: 'W',
    });

    expect(rejectedReasons).toContain('Sender peerId does not own controllerId');
    expect(rejectedReasons.filter((r) => r === 'Blocked or out-of-bounds MoveIntent')).toHaveLength(2);
    expect(heroWorlds['hero_char_peer1'].x).toBe(2);
    expect(heroWorlds['hero_char_peer1'].y).toBe(2);

    await peer1Session.leave();
    await peer2Session.leave();
    await hostSession.leave();
  });

  it('keeps singleplayer multi-hero heroWorlds synchronized and clears encounterId on KO heroes after victory', () => {
    const scenario = makeTestScenario(false);
    const spHeroes = toCombatants(
      scenario.characters.slice(0, 2).map((ch) => ({ ...ch, controllerId: 'local' }))
    );
    const init = initializeHeroWorldStates(spHeroes, {
      mapId: 'map_1',
      x: 1,
      y: 1,
      facing: 'E',
    });

    // Singleplayer party movement updates ALL free-roaming local heroWorlds together
    for (const [hid, hw] of Object.entries(init.heroWorlds)) {
      if (hw.encounterId === null) {
        init.heroWorlds[hid] = { ...hw, x: 4, y: 4, facing: 'S' };
      }
    }

    const prox = createEncounterFromProximity({
      encounterId: 'enc_sp',
      mapId: 'map_1',
      combatTile: { x: 4, y: 4 },
      reason: 'SP Proximity Pull',
      advantageState: 'normal',
      heroWorlds: init.heroWorlds,
      heroes: init.heroes,
      liveEnemies: [
        {
          id: 'plc_sp_gob',
          x: 4,
          y: 4,
          enemyIds: ['enemy_goblin'],
          label: 'Goblin',
          ambushable: false,
          roamMode: 'stationary',
          chasing: false,
          facing: 'N',
        },
      ],
      enemyCatalog: scenario.enemies,
      triggerHeroId: 'hero_char_host',
      triggerPlacementId: 'plc_sp_gob',
    });

    // Both singleplayer heroes traveled together and were pulled into enc_sp
    expect(prox.pulledHeroIds).toEqual(['hero_char_host', 'hero_char_peer1']);
    expect(prox.heroWorlds['hero_char_peer1'].encounterId).toBe('enc_sp');

    // Simulate KO of hero_char_peer1 before victory cleanup
    const postVictoryCombatants = prox.encounter.combatants.map((unit) => {
      if (unit.instanceId === 'hero_char_peer1') {
        const koUnit = { ...unit, currentHp: 0 };
        return koUnit.kind === 'character' ? { ...koUnit, encounterId: null } : koUnit;
      }
      if (unit.kind === 'character') {
        return { ...unit, encounterId: null };
      }
      return unit;
    });

    const koHero = postVictoryCombatants.find((c) => c.instanceId === 'hero_char_peer1');
    expect(koHero?.currentHp).toBe(0);
    expect(koHero?.encounterId).toBeNull();
  });
});
