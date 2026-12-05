import { describe, expect, it } from 'vitest';
import {
  SCENARIO_CHUNK_SIZE,
  applyLobbyIntent,
  buildInviteUrl,
  createInitialLobbyState,
  createP2PRoomSession,
  createScenarioChunkReassembler,
  finalizeLobbyStart,
  generateRoomCode,
  getOrCreateControllerId,
  markLobbyPeerDisconnected,
  parseRoomCodeFromUrl,
  splitScenarioIntoChunks,
  type P2PTransportAdapter,
  type P2PTransportFactory,
  type StorageLike,
} from '../p2pTransport';
import type { HostBroadcast, PeerIntent } from '../../types/multiplayer';
import type { Character, Scenario } from '../../types/scenario';

function makeTestCharacters(): Character[] {
  return [
    {
      id: 'hero-1',
      name: 'Lyra',
      role: 'Ranger',
      level: 3,
      maxHp: 32,
      maxSp: 12,
      ac: 15,
      backstory: 'Scout of the northern woods.',
      skills: [],
    },
    {
      id: 'hero-2',
      name: 'Thorne',
      role: 'Paladin',
      level: 3,
      maxHp: 44,
      maxSp: 8,
      ac: 18,
      backstory: 'Oathbound defender.',
      skills: [],
    },
    {
      id: 'hero-3',
      name: 'Vesper',
      role: 'Mage',
      level: 3,
      maxHp: 24,
      maxMana: 30,
      ac: 12,
      backstory: 'Arcane scholar.',
      skills: [],
    },
  ];
}

function makeTestScenario(mediaPayloadBytes = 0): Scenario {
  const mediaPool =
    mediaPayloadBytes > 0
      ? [
          {
            id: 'tex-1',
            name: 'stone-floor.png',
            kind: 'texture' as const,
            mimeType: 'image/png',
            dataUrl: `data:image/png;base64,${'A'.repeat(mediaPayloadBytes)}`,
            createdAt: '2026-12-05T00:00:00.000Z',
          },
        ]
      : undefined;

  return {
    meta: {
      id: 'scn-test',
      name: 'Crypt of Echoes',
      author: 'Studio',
      version: '1.0.0',
      summary: 'A test dungeon scenario.',
    },
    worldMarkdown: '# Crypt of Echoes',
    characters: makeTestCharacters(),
    enemies: [],
    chests: [],
    mediaPool,
  };
}

interface MockBus {
  hostFactory: P2PTransportFactory;
  peerFactory: (peerId: string) => P2PTransportFactory;
  emitPeerJoin: (peerId: string) => void;
  emitPeerLeave: (peerId: string) => void;
}

function createInMemoryMockBus(): MockBus {
  const hostIntentHandlers = new Set<(intent: PeerIntent, peerId: string) => void>();
  const hostJoinHandlers = new Set<(peerId: string) => void>();
  const hostLeaveHandlers = new Set<(peerId: string) => void>();
  const peerBroadcastHandlers = new Map<string, Set<(b: HostBroadcast, peerId: string) => void>>();

  const hostFactory: P2PTransportFactory = () => {
    const adapter: P2PTransportAdapter = {
      sendIntent() {
        throw new Error('Host does not send intents to itself');
      },
      sendBroadcast(broadcast, targetPeerId) {
        if (targetPeerId) {
          const handlers = peerBroadcastHandlers.get(targetPeerId);
          handlers?.forEach((h) => h(broadcast, 'host-peer'));
          return;
        }
        for (const handlers of peerBroadcastHandlers.values()) {
          handlers.forEach((h) => h(broadcast, 'host-peer'));
        }
      },
      onIntent(handler) {
        hostIntentHandlers.add(handler);
        return () => hostIntentHandlers.delete(handler);
      },
      onBroadcast() {
        return () => {};
      },
      onPeerJoin(handler) {
        hostJoinHandlers.add(handler);
        return () => hostJoinHandlers.delete(handler);
      },
      onPeerLeave(handler) {
        hostLeaveHandlers.add(handler);
        return () => hostLeaveHandlers.delete(handler);
      },
      getSelfPeerId: () => 'host-peer',
      leave() {
        hostIntentHandlers.clear();
        hostJoinHandlers.clear();
        hostLeaveHandlers.clear();
      },
    };
    return adapter;
  };

  const peerFactory = (peerId: string): P2PTransportFactory => {
    if (!peerBroadcastHandlers.has(peerId)) {
      peerBroadcastHandlers.set(peerId, new Set());
    }
    return () => ({
      sendIntent(intent) {
        hostIntentHandlers.forEach((h) => h(intent, peerId));
      },
      sendBroadcast() {
        throw new Error('Peer cannot send broadcasts');
      },
      onIntent() {
        return () => {};
      },
      onBroadcast(handler) {
        const set = peerBroadcastHandlers.get(peerId)!;
        set.add(handler);
        return () => set.delete(handler);
      },
      onPeerJoin() {
        return () => {};
      },
      onPeerLeave() {
        return () => {};
      },
      getSelfPeerId: () => peerId,
      leave() {
        peerBroadcastHandlers.get(peerId)?.clear();
      },
    });
  };

  return {
    hostFactory,
    peerFactory,
    emitPeerJoin(peerId) {
      hostJoinHandlers.forEach((h) => h(peerId));
    },
    emitPeerLeave(peerId) {
      hostLeaveHandlers.forEach((h) => h(peerId));
    },
  };
}

describe('p2pTransport helpers', () => {
  it('generates room codes and builds/parses invite URLs', () => {
    const code = generateRoomCode(6);
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    const invite = buildInviteUrl('ab12cd', 'https://example.github.io/voyagescript/');
    expect(invite).toBe('https://example.github.io/voyagescript/?mode=play&room=AB12CD');

    expect(parseRoomCodeFromUrl(invite)).toBe('AB12CD');
    expect(parseRoomCodeFromUrl('?mode=play&room=xyz789')).toBe('XYZ789');
    expect(parseRoomCodeFromUrl('mode=play')).toBeNull();
    expect(parseRoomCodeFromUrl('')).toBeNull();
  });

  it('creates and persists controllerId in storage', () => {
    const store = new Map<string, string>();
    const mockStorage: StorageLike = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
      },
    };

    const first = getOrCreateControllerId(mockStorage);
    const second = getOrCreateControllerId(mockStorage);
    expect(first).toBe(second);
    expect(first.startsWith('ctrl_')).toBe(true);

    const noStorage = getOrCreateControllerId(null);
    expect(noStorage.startsWith('ctrl_')).toBe(true);
  });
});

describe('lobby state machine', () => {
  it('enforces 1 hero per player, lock/unclaim, reconnect re-binding, and benches unclaimed heroes', () => {
    const scenario = makeTestScenario();
    let lobby = createInitialLobbyState({
      roomCode: 'ROOM42',
      hostPeerId: 'host-peer',
      hostControllerId: 'ctrl-host',
      hostDisplayName: 'Alice',
      scenario,
    });

    // Peer 1 joins
    const join1 = applyLobbyIntent(
      lobby,
      { type: 'JoinLobbyIntent', controllerId: 'ctrl-p1', displayName: 'Bob' },
      'peer-1',
      scenario.characters,
    );
    expect(join1.accepted).toBe(true);
    lobby = join1.state;
    expect(lobby.players).toHaveLength(2);

    // Host claims hero-1
    const hostClaim = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-host', characterId: 'hero-1' },
      'host-peer',
      scenario.characters,
    );
    expect(hostClaim.accepted).toBe(true);
    lobby = hostClaim.state;
    expect(lobby.heroClaims['hero-1']).toBe('ctrl-host');

    // Peer 1 tries to claim already-locked hero-1 -> rejected
    const conflictClaim = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-1' },
      'peer-1',
      scenario.characters,
    );
    expect(conflictClaim.accepted).toBe(false);
    expect(conflictClaim.reason).toContain('already claimed');

    // Peer 1 claims hero-2, then switches to hero-3 -> hero-2 is released
    const p1Claim2 = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-2' },
      'peer-1',
      scenario.characters,
    );
    expect(p1Claim2.accepted).toBe(true);
    lobby = p1Claim2.state;
    expect(lobby.heroClaims['hero-2']).toBe('ctrl-p1');

    const p1Switch3 = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-3' },
      'peer-1',
      scenario.characters,
    );
    expect(p1Switch3.accepted).toBe(true);
    lobby = p1Switch3.state;
    expect(lobby.heroClaims['hero-2']).toBeUndefined();
    expect(lobby.heroClaims['hero-3']).toBe('ctrl-p1');

    // Peer 1 unclaims -> null
    const p1Unclaim = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: null },
      'peer-1',
      scenario.characters,
    );
    expect(p1Unclaim.accepted).toBe(true);
    lobby = p1Unclaim.state;
    expect(lobby.heroClaims['hero-3']).toBeUndefined();

    // Re-claim hero-2 for Peer 1, then disconnect Peer 1
    lobby = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-2' },
      'peer-1',
      scenario.characters,
    ).state;

    lobby = markLobbyPeerDisconnected(lobby, 'peer-1');
    const disconnectedP1 = lobby.players.find((p) => p.controllerId === 'ctrl-p1');
    expect(disconnectedP1?.connected).toBe(false);
    expect(disconnectedP1?.claimedHeroId).toBe('hero-2');
    expect(lobby.heroClaims['hero-2']).toBe('ctrl-p1');

    // Peer 1 reconnects with a new WebRTC peerId and same controllerId
    const reconnect = applyLobbyIntent(
      lobby,
      { type: 'RequestReconnectSyncIntent', controllerId: 'ctrl-p1', displayName: 'Bob' },
      'peer-1-reconnected',
      scenario.characters,
    );
    expect(reconnect.accepted).toBe(true);
    lobby = reconnect.state;
    const reconnectedP1 = lobby.players.find((p) => p.controllerId === 'ctrl-p1');
    expect(reconnectedP1?.peerId).toBe('peer-1-reconnected');
    expect(reconnectedP1?.connected).toBe(true);
    expect(reconnectedP1?.claimedHeroId).toBe('hero-2');

    // Finalize match start: hero-1 & hero-2 spawned with controllerId, hero-3 benched
    const finalized = finalizeLobbyStart(lobby, scenario);
    expect(finalized.lobbyState.phase).toBe('playing');
    expect(finalized.claimedHeroes.map((h) => [h.id, h.controllerId])).toEqual([
      ['hero-1', 'ctrl-host'],
      ['hero-2', 'ctrl-p1'],
    ]);
    expect(finalized.benchedHeroIds).toEqual(['hero-3']);

    // Claims are rejected once phase === 'playing'
    const lateClaim = applyLobbyIntent(
      finalized.lobbyState,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-3' },
      'peer-1-reconnected',
      scenario.characters,
    );
    expect(lateClaim.accepted).toBe(false);
  });

  it('rejects ClaimHeroIntent spoofing and handles reconnect race before onPeerLeave fires', () => {
    const scenario = makeTestScenario();
    let lobby = createInitialLobbyState({
      roomCode: 'SEC101',
      hostPeerId: 'host-peer',
      hostControllerId: 'ctrl-host',
      hostDisplayName: 'Alice',
      scenario,
    });

    lobby = applyLobbyIntent(
      lobby,
      { type: 'JoinLobbyIntent', controllerId: 'ctrl-p1', displayName: 'Bob' },
      'peer-1',
      scenario.characters,
    ).state;

    lobby = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-host', characterId: 'hero-1' },
      'host-peer',
      scenario.characters,
    ).state;

    // Peer-1 tries to spoof host's controllerId to unclaim hero-1 -> rejected
    const spoofUnclaim = applyLobbyIntent(
      lobby,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-host', characterId: null },
      'peer-1',
      scenario.characters,
    );
    expect(spoofUnclaim.accepted).toBe(false);
    expect(spoofUnclaim.reason).toContain('peerId does not match');
    expect(spoofUnclaim.state.heroClaims['hero-1']).toBe('ctrl-host');

    // Reconnect race: Peer-1 reconnects with a new peerId via JoinLobbyIntent BEFORE onPeerLeave fires for 'peer-1'
    const joinRace = applyLobbyIntent(
      lobby,
      { type: 'JoinLobbyIntent', controllerId: 'ctrl-p1', displayName: 'Bob' },
      'peer-1-reconnected',
      scenario.characters,
    );
    expect(joinRace.accepted).toBe(true);
    expect(joinRace.state.players.find((p) => p.controllerId === 'ctrl-p1')).toMatchObject({
      peerId: 'peer-1-reconnected',
      connected: true,
    });

    // Old peerId can no longer issue ClaimHeroIntent after re-bind
    const stalePeerClaim = applyLobbyIntent(
      joinRace.state,
      { type: 'ClaimHeroIntent', controllerId: 'ctrl-p1', characterId: 'hero-2' },
      'peer-1',
      scenario.characters,
    );
    expect(stalePeerClaim.accepted).toBe(false);
    expect(stalePeerClaim.reason).toContain('peerId does not match');

    // Reconnect race via RequestReconnectSyncIntent while connected === true also re-binds peerId
    const syncRace = applyLobbyIntent(
      joinRace.state,
      { type: 'RequestReconnectSyncIntent', controllerId: 'ctrl-p1', displayName: 'Bob' },
      'peer-1-reconnected-2',
      scenario.characters,
    );
    expect(syncRace.accepted).toBe(true);
    expect(syncRace.state.players.find((p) => p.controllerId === 'ctrl-p1')).toMatchObject({
      peerId: 'peer-1-reconnected-2',
      connected: true,
    });
  });
});

describe('ScenarioChunk splitting and reassembly', () => {
  it('splits large mediaPool scenarios and reassembles out-of-order chunks', () => {
    const largeScenario = makeTestScenario(SCENARIO_CHUNK_SIZE * 2 + 1234);
    const chunks = splitScenarioIntoChunks(largeScenario, 'xfer-1');
    expect(chunks.length).toBeGreaterThan(2);

    const reassembler = createScenarioChunkReassembler();
    const reversed = [...chunks].reverse();

    // Push duplicate first to verify idempotency
    expect(reassembler.push(reversed[0])).toBeNull();

    let result: Scenario | null = null;
    for (const chunk of reversed) {
      result = reassembler.push(chunk);
    }

    expect(result).not.toBeNull();
    expect(result?.meta.id).toBe(largeScenario.meta.id);
    expect(result?.mediaPool?.[0].dataUrl.length).toBe(largeScenario.mediaPool?.[0].dataUrl.length);
  });

  it('rejects non-integer ScenarioChunk index or total', () => {
    const reassembler = createScenarioChunkReassembler();

    expect(() =>
      reassembler.push({
        type: 'ScenarioChunk',
        transferId: 'bad-1',
        index: 0.5,
        total: 2,
        chunk: '{}',
      }),
    ).toThrow(/Invalid scenario chunk index/);

    expect(() =>
      reassembler.push({
        type: 'ScenarioChunk',
        transferId: 'bad-2',
        index: 0,
        total: 1.5,
        chunk: '{}',
      }),
    ).toThrow(/Invalid scenario chunk index/);

    expect(() =>
      reassembler.push({
        type: 'ScenarioChunk',
        transferId: 'bad-3',
        index: 0,
        total: Number.NaN,
        chunk: '{}',
      }),
    ).toThrow(/Invalid scenario chunk index/);
  });
});

describe('createP2PRoomSession with mock transport', () => {
  it('transfers small and large chunked scenarios and routes intents/broadcasts', async () => {
    const bus = createInMemoryMockBus();
    const hostIntents: Array<{ intent: PeerIntent; peerId: string }> = [];
    const peerBroadcasts: HostBroadcast[] = [];
    const joinedPeers: string[] = [];

    const hostSession = createP2PRoomSession({
      role: 'host',
      roomCode: 'TEST99',
      controllerId: 'ctrl-host',
      displayName: 'Host',
      transportFactory: bus.hostFactory,
      onIntent: (intent, peerId) => hostIntents.push({ intent, peerId }),
      onPeerJoin: (peerId) => joinedPeers.push(peerId),
    });

    const peerSession = createP2PRoomSession({
      role: 'peer',
      roomCode: 'TEST99',
      controllerId: 'ctrl-peer-1',
      displayName: 'PeerOne',
      transportFactory: bus.peerFactory('peer-1'),
      onBroadcast: (broadcast) => peerBroadcasts.push(broadcast),
    });

    bus.emitPeerJoin('peer-1');
    expect(joinedPeers).toEqual(['peer-1']);

    await peerSession.sendIntent({
      type: 'JoinLobbyIntent',
      controllerId: 'ctrl-peer-1',
      displayName: 'PeerOne',
    });
    expect(hostIntents).toHaveLength(1);
    expect(hostIntents[0].peerId).toBe('peer-1');

    // Small scenario -> direct ScenarioPayload
    const smallScenario = makeTestScenario(0);
    await hostSession.sendScenario(smallScenario, 'peer-1');
    expect(peerBroadcasts).toHaveLength(1);
    expect(peerBroadcasts[0].type).toBe('ScenarioPayload');

    // Large scenario (>16KB) -> chunked over wire, reassembled into single ScenarioPayload
    const largeScenario = makeTestScenario(SCENARIO_CHUNK_SIZE * 2 + 500);
    await hostSession.sendScenario(largeScenario, 'peer-1');
    expect(peerBroadcasts).toHaveLength(2);
    expect(peerBroadcasts[1].type).toBe('ScenarioPayload');
    if (peerBroadcasts[1].type === 'ScenarioPayload') {
      expect(peerBroadcasts[1].scenario.mediaPool?.[0].dataUrl.length).toBe(
        largeScenario.mediaPool?.[0].dataUrl.length,
      );
    }

    await peerSession.leave();
    await hostSession.leave();
  });
});
