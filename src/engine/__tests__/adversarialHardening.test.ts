import { describe, expect, it } from 'vitest';
import type { AiLiveEnemyInstance } from '../../types/aiDm';
import type { CombatantState, CombatEncounter, HeroWorldState } from '../../types/scenario';
import {
  computeSpHeadsChancePct,
  enqueueHeroTileJoiner,
  insertIntoTurnQueueByAdvantage,
  reconnectHeroToHost,
  tickFreeRoamEnemies,
} from '../encounterEngine';
import { applyLobbyIntent, createInitialLobbyState } from '../p2pTransport';
import type { Character } from '../../types/scenario';

const unit = (id: string, kind: 'character' | 'enemy'): CombatantState => ({
  instanceId: id, sourceId: id, kind, name: id, level: 1, maxHp: 10, currentHp: 10,
  shield: 0, ac: 10, initiative: 5, buffs: [], skills: [],
});

const hw = (id: string, x: number, y: number, enc: string | null = null, mapId = 'm1'): HeroWorldState => ({
  heroId: id, sourceId: id, controllerId: 'local', mapId, x, y, facing: 'S', encounterId: enc,
});

const foe = (id: string, x: number, y: number, o: Partial<AiLiveEnemyInstance> = {}): AiLiveEnemyInstance => ({
  id, x, y, enemyIds: ['goblin'], label: id, ambushable: true, roamMode: 'wander_chase',
  chasing: false, facing: 'S', ...o,
});

const enc = (o: Partial<CombatEncounter> = {}): CombatEncounter => ({
  encounterId: 'e1', mapId: 'm1', combatTile: { x: 5, y: 5 }, placementId: null,
  pulledPlacementIds: [], reason: 't', advantageState: 'normal', combatants: [unit('h1', 'character')],
  turnIndex: 0, actionSeq: 0, pendingJoiners: [], isBoss: false, victoryResult: null, ...o,
});

describe('adversarial hardening: encounter engine', () => {
  it('computeSpHeadsChancePct never returns NaN for non-finite inputs', () => {
    for (const [c, m] of [[NaN, 10], [5, NaN], [Infinity, 10], [-Infinity, 10], [5, Infinity], [NaN, NaN]]) {
      const pct = computeSpHeadsChancePct(c, m);
      expect(Number.isFinite(pct)).toBe(true);
      expect(pct).toBeGreaterThanOrEqual(15);
      expect(pct).toBeLessThanOrEqual(90);
    }
  });

  it('computeSpHeadsChancePct clamps negative and overflowing SP', () => {
    expect(computeSpHeadsChancePct(-50, 100)).toBe(15);
    expect(computeSpHeadsChancePct(500, 100)).toBe(90);
  });

  it('insertIntoTurnQueueByAdvantage tolerates NaN/out-of-range turn index', () => {
    const q = [unit('a', 'character'), unit('b', 'enemy')];
    for (const idx of [NaN, -7, 99]) {
      const r = insertIntoTurnQueueByAdvantage(q, idx, unit('j', 'character'), 'normal');
      expect(r.combatants).toHaveLength(3);
      expect(Number.isInteger(r.insertIndex)).toBe(true);
      expect(Number.isInteger(r.turnIndex)).toBe(true);
    }
  });

  it('tickFreeRoamEnemies with NaN/negative dt never corrupts enemy positions', () => {
    for (const dt of [NaN, -1, Infinity]) {
      const r = tickFreeRoamEnemies({
        liveEnemies: [foe('f1', 0, 0)], heroWorlds: { h1: hw('h1', 1, 0) },
        encounters: {}, mapId: 'm1', dtSeconds: dt, useSightCone: false, rng: () => 0.5,
      });
      expect(Number.isFinite(r.liveEnemies[0].x)).toBe(true);
      expect(Number.isFinite(r.liveEnemies[0].y)).toBe(true);
    }
  });

  it('enemies ignore finished encounters and encounters on other maps', () => {
    const done = enc({ encounterId: 'done', victoryResult: 'victory' as never });
    const other = enc({ encounterId: 'other', mapId: 'm2' });
    const r = tickFreeRoamEnemies({
      liveEnemies: [foe('f1', 5, 5, { roamMode: 'static' as never })],
      heroWorlds: {}, encounters: { done, other }, mapId: 'm1', dtSeconds: 0.1,
    });
    expect(r.liveEnemies).toHaveLength(1);
    expect(r.joinedPlacements).toHaveLength(0);
    expect(r.encounters.done.pendingJoiners).toHaveLength(0);
    expect(r.encounters.other.pendingJoiners).toHaveLength(0);
  });

  it('enemy does not chase heroes locked in an encounter or on another map', () => {
    const r = tickFreeRoamEnemies({
      liveEnemies: [foe('f1', 0, 0)],
      heroWorlds: { a: hw('a', 1, 0, 'e1'), b: hw('b', 1, 0, null, 'm2') },
      encounters: {}, mapId: 'm1', dtSeconds: 0.1, useSightCone: false, rng: () => 0.9,
    });
    expect(r.liveEnemies[0].chasing).toBe(false);
  });

  it('enqueueHeroTileJoiner rejects heroes on a different map, already in an encounter, or just outside contact radius', () => {
    const e = enc();
    expect(enqueueHeroTileJoiner(e, hw('x', 5, 5, null, 'm2')).enqueued).toBe(false);
    expect(enqueueHeroTileJoiner(e, hw('x', 5, 5, 'other')).enqueued).toBe(false);
    expect(enqueueHeroTileJoiner(e, hw('x', 5.7, 5)).enqueued).toBe(false);
    expect(enqueueHeroTileJoiner(e, hw('x', 5.67, 5)).enqueued).toBe(true);
    expect(enqueueHeroTileJoiner(e, hw('h1', 5, 5)).enqueued).toBe(false);
  });

  it('reconnectHeroToHost is a no-op for unknown hero or unknown host', () => {
    const heroWorlds = { host: hw('host', 3, 3) };
    const base = { controllerId: 'p2', heroWorlds, heroes: [], encounters: {} };
    const r1 = reconnectHeroToHost({ ...base, heroId: 'ghost', hostHeroId: 'host' });
    expect(r1.heroWorlds).toBe(heroWorlds);
    expect(r1.queuedForEncounterId).toBeNull();
    const r2 = reconnectHeroToHost({ ...base, heroId: 'host', hostHeroId: 'nobody' });
    expect(r2.heroWorlds).toBe(heroWorlds);
  });
});

describe('adversarial hardening: lobby intents', () => {
  const chars = [{ id: 'hero-1', name: 'L' }, { id: 'hero-2', name: 'T' }] as unknown as Character[];
  const base = () => createInitialLobbyState({
    roomCode: 'abc', hostPeerId: 'peerHost', hostControllerId: 'ctrlHost', hostDisplayName: 'H',
    scenario: { meta: { id: 's', name: 'S' } } as never,
  });

  it('a foreign peer cannot hijack the host controllerId via Join or Reconnect', () => {
    const s = base();
    for (const type of ['JoinLobbyIntent', 'RequestReconnectSyncIntent'] as const) {
      const r = applyLobbyIntent(s, { type, controllerId: 'ctrlHost', displayName: 'evil' } as never, 'attacker', chars);
      expect(r.accepted).toBe(false);
      expect(r.state.hostPeerId).toBe('peerHost');
      expect(r.state.players[0].peerId).toBe('peerHost');
    }
  });

  it('the real host peer can still re-send Join without being rejected', () => {
    const r = applyLobbyIntent(base(), { type: 'JoinLobbyIntent', controllerId: 'ctrlHost', displayName: 'H2' } as never, 'peerHost', chars);
    expect(r.accepted).toBe(true);
  });

  it('claim from a peer not in the lobby or for an unknown hero is rejected', () => {
    let s = base();
    s = applyLobbyIntent(s, { type: 'JoinLobbyIntent', controllerId: 'c1', displayName: 'A' } as never, 'p1', chars).state;
    expect(applyLobbyIntent(s, { type: 'ClaimHeroIntent', controllerId: 'nope', characterId: 'hero-1' } as never, 'p9', chars).accepted).toBe(false);
    expect(applyLobbyIntent(s, { type: 'ClaimHeroIntent', controllerId: 'c1', characterId: 'zzz' } as never, 'p1', chars).accepted).toBe(false);
  });

  it('a second player cannot steal an already claimed hero', () => {
    let s = base();
    s = applyLobbyIntent(s, { type: 'JoinLobbyIntent', controllerId: 'c1', displayName: 'A' } as never, 'p1', chars).state;
    s = applyLobbyIntent(s, { type: 'JoinLobbyIntent', controllerId: 'c2', displayName: 'B' } as never, 'p2', chars).state;
    s = applyLobbyIntent(s, { type: 'ClaimHeroIntent', controllerId: 'c1', characterId: 'hero-1' } as never, 'p1', chars).state;
    const r = applyLobbyIntent(s, { type: 'ClaimHeroIntent', controllerId: 'c2', characterId: 'hero-1' } as never, 'p2', chars);
    expect(r.accepted).toBe(false);
    expect(r.state.heroClaims['hero-1']).toBe('c1');
  });

  it('new players cannot join once the match is playing, but known players can reconnect', () => {
    let s = base();
    s = applyLobbyIntent(s, { type: 'JoinLobbyIntent', controllerId: 'c1', displayName: 'A' } as never, 'p1', chars).state;
    s = { ...s, phase: 'playing' };
    expect(applyLobbyIntent(s, { type: 'JoinLobbyIntent', controllerId: 'new', displayName: 'N' } as never, 'p5', chars).accepted).toBe(false);
    expect(applyLobbyIntent(s, { type: 'RequestReconnectSyncIntent', controllerId: 'c1', displayName: 'A' } as never, 'p1b', chars).accepted).toBe(true);
    expect(applyLobbyIntent(s, { type: 'RequestReconnectSyncIntent', controllerId: 'ghost', displayName: 'G' } as never, 'p6', chars).accepted).toBe(false);
  });
});
