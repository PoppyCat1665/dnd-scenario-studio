import { describe, expect, it } from 'vitest';
import { tossCoin } from '../../src/engine/dice';
import {
  assignControllerId,
  computeSpHeadsChancePct,
  createHeroWorldState,
  enqueueHeroTileJoiner,
} from '../../src/engine/encounterEngine';
import { importScenarioFile, scenarioToZipBlob } from '../../src/engine/scenarioIO';
import { blocksToScript, scriptToBlocks, validateBlocks } from '../../src/engine/scriptCodec';
import { executeEffectBlocks } from '../../src/engine/scriptRunner';
import type { HostBroadcast, PeerIntent } from '../../src/types/multiplayer';
import type { Character, CombatantState, CombatEncounter, EffectBlock } from '../../src/types/scenario';
import {
  cloneStarterScenario,
  createCombatantFromCharacter,
  createCombatantFromEnemy,
  defaultOnAmbushBlocks,
  defaultOnCombatEnterBlocks,
} from './harness/scenarioFixtures';
import { SplitWorldHarness, insertIntoTurnQueueByAdvantage } from './harness/worldHarness';

function makeHero(id: string, name: string, sp = 10): Character {
  return {
    id,
    name,
    role: 'Scout',
    level: 2,
    maxHp: 24,
    maxSp: sp,
    ac: 14,
    backstory: `${name} boundary test hero.`,
    skills: [],
    onCombatEnter: defaultOnCombatEnterBlocks(name),
    onAmbush: defaultOnAmbushBlocks(name),
  };
}

describe('Tier 2 — Feature 1 Boundary Cases: Shared Schemas & Script Types', () => {
  it('clamps computeSpHeadsChancePct to [15, 90] and defaults to 85 when spMax <= 0', () => {
    expect(computeSpHeadsChancePct(0, 10)).toBe(25);
    expect(computeSpHeadsChancePct(10, 10)).toBe(85);
    expect(computeSpHeadsChancePct(-5, 10)).toBe(15);
    expect(computeSpHeadsChancePct(20, 10)).toBe(90);
    expect(computeSpHeadsChancePct(0, 0)).toBe(85);
    expect(computeSpHeadsChancePct(5, -2)).toBe(85);
  });

  it('defaults HeroWorldState and assignControllerId to controllerId="local" and encounterId=null', () => {
    const scenario = cloneStarterScenario();
    const baseHero = createCombatantFromCharacter(scenario.characters[0]);
    const assigned = assignControllerId(baseHero);
    expect(assigned.controllerId).toBe('local');
    expect(assigned.encounterId).toBeNull();

    const hw = createHeroWorldState({
      heroId: 'char_kael',
      sourceId: 'char_kael',
      mapId: 'map_1',
      x: 0,
      y: 0,
    });
    expect(hw.controllerId).toBe('local');
    expect(hw.facing).toBe('S');
    expect(hw.encounterId).toBeNull();
  });

  it('deduplicates PendingJoiner entries with the same heroId in enqueueHeroTileJoiner', () => {
    const enc: CombatEncounter = {
      encounterId: 'enc_dup',
      mapId: 'map_1',
      combatTile: { x: 2, y: 2 },
      placementId: null,
      reason: 'proximity_pull',
      advantageState: 'normal',
      combatants: [],
      turnIndex: 0,
      actionSeq: 0,
      pendingJoiners: [],
      isBoss: false,
    };

    const lyraWorld = createHeroWorldState({
      heroId: 'char_lyra',
      sourceId: 'char_lyra',
      mapId: 'map_1',
      x: 2,
      y: 2,
    });

    const first = enqueueHeroTileJoiner(enc, lyraWorld);
    expect(first.enqueued).toBe(true);

    const dup = enqueueHeroTileJoiner(first.encounter, lyraWorld);
    expect(dup.enqueued).toBe(false);
    expect(dup.encounter.pendingJoiners).toHaveLength(1);
  });

  it('produces valid WorldSnapshot defaults when encounters, aiMessages, and ambushEvent are empty/null', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });
    const snap = world.toSnapshot();

    expect(snap.encounters).toEqual({});
    expect(snap.aiMessages).toEqual([]);
    expect(snap.dmWorldNotes).toEqual([]);
    expect(snap.ambushEvent).toBeNull();
    expect(snap.banner).toBeNull();
  });

  it('supports optional fields on PeerIntent and HostBroadcast boundary variants', () => {
    const unclaim: PeerIntent = { type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: null };
    const selfAction: PeerIntent = {
      type: 'CombatActionIntent',
      controllerId: 'ctrl_p1',
      encounterId: 'enc_1',
      actorInstanceId: 'char_lyra',
      action: { kind: 'skill', skillId: 'sk_guard' },
    };
    const rejected: HostBroadcast = {
      type: 'IntentRejected',
      targetControllerId: 'ctrl_p1',
      reason: 'Hero already claimed',
    };

    expect(unclaim.characterId).toBeNull();
    expect(selfAction.action.kind).toBe('skill');
    expect(rejected.type).toBe('IntentRejected');
  });
});

describe('Tier 2 — Feature 2 Boundary Cases: Script Slots & .vss Serialization', () => {
  it('executes empty onCombatEnter and onAmbush arrays without mutating HP, shield, or globalVars', () => {
    const scenario = cloneStarterScenario({
      onCombatEnterByHeroId: { char_kael: [] },
      onAmbushByHeroId: { char_kael: [] },
    });
    const hero = createCombatantFromCharacter(scenario.characters[0]);
    const enemy = createCombatantFromEnemy(scenario.enemies[0], 'en_empty');

    const resEnter = executeEffectBlocks(hero.onCombatEnter ?? [], hero.instanceId, enemy.instanceId, [hero, enemy], () => 0.5, {}, []);
    const resAmbush = executeEffectBlocks(hero.onAmbush ?? [], hero.instanceId, enemy.instanceId, resEnter.updatedCombatants, () => 0.5, {}, []);

    expect(resAmbush.updatedCombatants[0].shield).toBe(0);
    expect(resAmbush.updatedCombatants[1].currentHp).toBe(enemy.currentHp);
    expect(resAmbush.logs).toEqual([]);
  });

  it('round-trips characters with undefined onCombatEnter/onAmbush through .vss ZIP cleanly', async () => {
    const scenario = cloneStarterScenario();
    delete scenario.characters[0].onCombatEnter;
    delete scenario.characters[0].onAmbush;

    const blob = await scenarioToZipBlob(scenario);
    const loaded = await importScenarioFile(new File([await blob.arrayBuffer()], 'undef-scripts.vss', { type: 'application/zip' }));

    expect(loaded.characters[0].onCombatEnter).toBeUndefined();
    expect(loaded.characters[0].onAmbush).toBeUndefined();
  });

  it('round-trips nested if/coin_flip blocks in onAmbush through scriptCodec', () => {
    const nestedAmbush: EffectBlock[] = [
      {
        id: 'amb_if',
        type: 'if',
        condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
        thenBlocks: [{ id: 'amb_dmg_hi', type: 'damage', min: 10, max: 12, scope: 'target' }],
        elseBlocks: [{ id: 'amb_dmg_lo', type: 'damage', min: 4, max: 6, scope: 'target' }],
      },
    ];

    const script = blocksToScript(nestedAmbush);
    const parsed = scriptToBlocks(script);
    expect(parsed.errors).toEqual([]);
    expect(validateBlocks(parsed.blocks)).toEqual([]);
    expect(parsed.blocks[0].type).toBe('if');
  });

  it('flags invalid EffectBlocks (min > max) via validateBlocks', () => {
    const invalidBlocks: EffectBlock[] = [{ id: 'bad_1', type: 'damage', min: 15, max: 5, scope: 'target' }];
    const errors = validateBlocks(invalidBlocks);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('safely handles onAmbush when targetEnemyId is undefined without throwing', () => {
    const scenario = cloneStarterScenario();
    const hero = createCombatantFromCharacter(scenario.characters[0]);
    const res = executeEffectBlocks(hero.onAmbush ?? [], hero.instanceId, undefined, [hero], () => 0.5, {}, []);

    expect(res.updatedCombatants).toHaveLength(1);
    // scriptRunner falls back target scope to actor when targetId is undefined
    expect(res.updatedCombatants[0].currentHp).toBe(hero.maxHp - 6);
  });

  it('isolates localVars per combatant during onCombatEnter execution', () => {
    const modLocal: EffectBlock[] = [
      { id: 'loc_1', type: 'var_mod', varScope: 'local', varName: 'Charge', op: 'add', amount: 3, targetScope: 'self' },
    ];
    const scenario = cloneStarterScenario({
      onCombatEnterByHeroId: { char_kael: modLocal, char_lyra: [] },
    });
    const kael = createCombatantFromCharacter(scenario.characters[0]);
    const lyra = createCombatantFromCharacter(scenario.characters[1]);

    const res = executeEffectBlocks(kael.onCombatEnter ?? [], kael.instanceId, undefined, [kael, lyra], () => 0.5, {}, []);
    const kAfter = res.updatedCombatants.find((c) => c.instanceId === 'char_kael');
    const lAfter = res.updatedCombatants.find((c) => c.instanceId === 'char_lyra');
    expect(kAfter?.localVars?.Charge?.value).toBe(3);
    expect(lAfter?.localVars?.Charge).toBeUndefined();
  });
});

describe('Tier 2 — Feature 3 Boundary Cases: Single-Grid Localized Combat & Proximity Pull', () => {
  it('aggroRadius = 0 pulls only units on exact combatTile (distance 0) and leaves adjacent units free-roam', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 0 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 1, e0.y);

    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { aggroRadius: 0 });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(e0.encounterId).toBe(enc.encounterId);
  });

  it('pulls a unit at exact aggroRadius distance (dist === aggroRadius)', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 2, e0.y); // exact distance 2

    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { aggroRadius: 2 });
    expect(world.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
  });

  it('does NOT pull units at aggroRadius + 1 or diagonal beyond aggroRadius', () => {
    const third = makeHero('char_diag', 'Diag');
    const scenario = cloneStarterScenario({ aggroRadius: 2.5, extraCharacters: [third] });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 3, e0.y); // dist = 3 > 2.5
    world.moveHero('char_diag', e0.x + 2, e0.y + 2); // hypot(2,2) ~= 2.828 > 2.5

    world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { aggroRadius: 2.5 });
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(world.heroWorlds['char_diag'].encounterId).toBeNull();
  });

  it('always pulls triggerHeroId even if positioned outside aggroRadius', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x + 5, e0.y + 5);
    world.moveHero('char_lyra', e0.x + 6, e0.y + 6);

    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { aggroRadius: 1 });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
  });

  it('excludes benched heroes when activeHeroIds is a subset of scenario.characters', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      activeHeroIds: ['char_kael'],
      heroControllers: { char_kael: 'peer_host' },
    });

    expect(world.heroes).toHaveLength(1);
    expect(world.heroWorlds['char_lyra']).toBeUndefined();
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });
    expect(enc.combatants.filter((c) => c.kind === 'character')).toHaveLength(1);
  });

  it('does not re-pull a hero already locked in another active encounter even if within aggroRadius', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 3 });
    const world = new SplitWorldHarness({ scenario, role: 'host', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    const e1 = world.liveEnemies[1];
    e1.x = e0.x + 1;
    e1.y = e0.y;

    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 10, e0.y + 10);
    const enc1 = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { aggroRadius: 0.5, encounterId: 'enc_first' });

    world.moveHero('char_lyra', e1.x, e1.y);
    const enc2 = world.startEncounterAtTile('char_lyra', { x: e1.x, y: e1.y }, { aggroRadius: 3, encounterId: 'enc_second' });

    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc1.encounterId);
    expect(enc2.combatants.some((c) => c.instanceId === 'char_kael')).toBe(false);
  });
});

describe('Tier 2 — Feature 4 Boundary Cases: Free-Roam Enemy Patrol & Aggro Chase', () => {
  it('sightRange = 0 only detects a free-roaming hero on the exact same tile, not adjacent', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });
    world.liveEnemies = [];
    world.moveHero('char_kael', 5, 5);
    world.moveHero('char_lyra', 20, 20);

    world.addPatrolEnemy({
      placementId: 'blind_adj',
      enemyId: 'en_raider',
      name: 'Blind Adj',
      mapId: world.currentMapId,
      x: 6,
      y: 5,
      patrolPath: [{ x: 6, y: 5 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 0,
      aggroRadius: 1,
      encounterId: null,
    });

    const tick1 = world.tickFreeRoamEnemies();
    expect(tick1.chasedTargets['blind_adj']).toBeNull();

    world.moveHero('char_kael', 6, 5);
    const tick2 = world.tickFreeRoamEnemies();
    expect(tick2.chasedTargets['blind_adj']).toBe('char_kael');
  });

  it('chases at exact sightRange (dist === sightRange) and ignores at sightRange + 1', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });
    world.liveEnemies = [];
    world.moveHero('char_kael', 10, 5);
    world.moveHero('char_lyra', 30, 30);

    world.addPatrolEnemy({
      placementId: 'edge_sight',
      enemyId: 'en_raider',
      name: 'Edge Sight',
      mapId: world.currentMapId,
      x: 6,
      y: 5, // dist = 4
      patrolPath: [{ x: 6, y: 5 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 3,
      aggroRadius: 1,
      encounterId: null,
    });

    expect(world.tickFreeRoamEnemies().chasedTargets['edge_sight']).toBeNull();

    world.moveHero('char_kael', 9, 5); // dist = 3 === sightRange
    expect(world.tickFreeRoamEnemies().chasedTargets['edge_sight']).toBe('char_kael');
  });

  it('wraps patrolCursor back to 0 after reaching the final patrol waypoint', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });
    world.liveEnemies = [];
    world.moveHero('char_kael', 0, 0);
    world.moveHero('char_lyra', 0, 1);

    world.addPatrolEnemy({
      placementId: 'loop_patrol',
      enemyId: 'en_raider',
      name: 'Loop Patrol',
      mapId: world.currentMapId,
      x: 10,
      y: 10,
      patrolPath: [
        { x: 10, y: 10 },
        { x: 11, y: 10 },
      ],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 2,
      aggroRadius: 1,
      encounterId: null,
    });

    world.tickFreeRoamEnemies();
    expect(world.liveEnemies[0].x).toBe(11);
    world.tickFreeRoamEnemies();
    expect(world.liveEnemies[0].x).toBe(10);
    expect(world.liveEnemies[0].patrolCursor).toBe(0);
  });

  it('keeps single-waypoint wander_chase enemy stationary when no hero is in sightRange', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });
    world.liveEnemies = [];
    world.moveHero('char_kael', 0, 0);

    world.addPatrolEnemy({
      placementId: 'idle_1pt',
      enemyId: 'en_raider',
      name: 'Idle 1pt',
      mapId: world.currentMapId,
      x: 12,
      y: 12,
      patrolPath: [{ x: 12, y: 12 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 3,
      aggroRadius: 1,
      encounterId: null,
    });

    world.tickFreeRoamEnemies();
    expect(world.liveEnemies[0].x).toBe(12);
    expect(world.liveEnemies[0].y).toBe(12);
  });

  it('skips enemies already locked in an encounter (encounterId !== null) during tickFreeRoamEnemies', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    const startX = e0.x;
    const startY = e0.y;
    world.moveHero('char_kael', startX, startY);
    world.moveHero('char_lyra', startX + 2, startY);
    world.startEncounterAtTile('char_kael', { x: startX, y: startY });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets[e0.placementId]).toBeUndefined();
    expect(e0.x).toBe(startX);
    expect(e0.y).toBe(startY);
  });

  it('picks the nearer free-roaming hero when multiple free-roamers and an encounter-locked hero are in sightRange', () => {
    const third = makeHero('char_near', 'NearHero');
    const scenario = cloneStarterScenario({ aggroRadius: 0.5, extraCharacters: [third] });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Free-roamers at dist 4 and dist 2 from chaser at (e0.x + 2, e0.y)
    world.moveHero('char_lyra', e0.x + 6, e0.y);
    world.moveHero('char_near', e0.x + 4, e0.y);

    world.addPatrolEnemy({
      placementId: 'multi_chaser',
      enemyId: 'en_raider',
      name: 'Multi Chaser',
      mapId: world.currentMapId,
      x: e0.x + 2,
      y: e0.y,
      patrolPath: [{ x: e0.x + 2, y: e0.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 6,
      aggroRadius: 0.5,
      encounterId: null,
    });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets['multi_chaser']).toBe('char_near');
  });

  it('multi-tick kiting: chases across multiple ticks before buffering on combatTile and locking against further movement', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 0.5 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x - 1, e0.y); // free-roaming kiter behind combatTile
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.addPatrolEnemy({
      placementId: 'far_kited',
      enemyId: 'en_raider',
      name: 'Far Kited',
      mapId: world.currentMapId,
      x: e0.x + 3,
      y: e0.y,
      patrolPath: [{ x: e0.x + 3, y: e0.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 8,
      aggroRadius: 0.5,
      encounterId: null,
    });

    const t1 = world.tickFreeRoamEnemies();
    expect(t1.bufferedWalkIns).toEqual([]);
    expect(world.liveEnemies.find((e) => e.placementId === 'far_kited')?.x).toBe(e0.x + 2);

    const t2 = world.tickFreeRoamEnemies();
    expect(t2.bufferedWalkIns).toEqual([]);
    expect(world.liveEnemies.find((e) => e.placementId === 'far_kited')?.x).toBe(e0.x + 1);

    const t3 = world.tickFreeRoamEnemies();
    expect(t3.bufferedWalkIns).toContain('far_kited');
    expect(world.liveEnemies.find((e) => e.placementId === 'far_kited')?.x).toBe(e0.x);
    expect(world.liveEnemies.find((e) => e.placementId === 'far_kited')?.encounterId).toBe(enc.encounterId);

    // Subsequent tick before drain must NOT walk the enemy off combatTile
    const t4 = world.tickFreeRoamEnemies();
    expect(t4.bufferedWalkIns).toEqual([]);
    expect(world.liveEnemies.find((e) => e.placementId === 'far_kited')?.x).toBe(e0.x);
  });
});

describe('Tier 2 — Feature 5 Boundary Cases: Dynamic Mid-Combat Join-Ins & SP Coin Flip', () => {
  it('does NOT buffer join when hero steps adjacent to combatTile, only on exact combatTile', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({ scenario, role: 'singleplayer', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    const adjRes = world.moveHero('char_lyra', enc.combatTile.x + 1, enc.combatTile.y);
    expect(adjRes.bufferedJoin).toBe(false);
    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(0);

    const exactRes = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(exactRes.bufferedJoin).toBe(true);
    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(1);
  });

  it('prevents an encounter-locked hero from joining a second encounter enc_B via tile step', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 0.5 });
    const world = new SplitWorldHarness({ scenario, role: 'host', hostHeroId: 'char_kael' });

    const e0 = world.liveEnemies[0];
    const e1 = world.liveEnemies[1];
    e1.x = e0.x + 6;
    e1.y = e0.y + 6;

    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e1.x, e1.y);
    const encA = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { encounterId: 'enc_A' });
    const encB = world.startEncounterAtTile('char_lyra', { x: e1.x, y: e1.y }, { encounterId: 'enc_B' });

    expect(world.heroWorlds['char_kael'].encounterId).toBe(encA.encounterId);
    const joinB = world.moveHero('char_kael', encB.combatTile.x, encB.combatTile.y);
    expect(joinB.bufferedJoin).toBe(false);
    expect(encB.pendingJoiners).toHaveLength(0);
    expect(world.heroWorlds['char_kael'].encounterId).toBe(encA.encounterId);
  });

  it('SP = 0 yields 25% headsChancePct (Tails at rng=0.25, Heads at rng=0.24) and 15% floor when negative', () => {
    expect(computeSpHeadsChancePct(0, 10)).toBe(25);
    expect(computeSpHeadsChancePct(-10, 10)).toBe(15);
    expect(tossCoin(() => 0.25, 25)).toBe('Tails');
    expect(tossCoin(() => 0.24, 25)).toBe('Heads');

    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.25,
    });
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.heroes.find((h) => h.instanceId === 'char_lyra')!.currentSp = 0;
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes[0].headsChancePct).toBe(25);
    expect(drain.ambushes[0].coinResult).toBe('Tails');
    expect(drain.ambushes[0].ambushTriggered).toBe(false);
  });

  it('SP = 10/10 yields 85% headsChancePct (Heads at rng=0.84, Tails at rng=0.85) and 90% cap when over-max', () => {
    expect(computeSpHeadsChancePct(10, 10)).toBe(85);
    expect(computeSpHeadsChancePct(15, 10)).toBe(90);
    expect(tossCoin(() => 0.84, 85)).toBe('Heads');
    expect(tossCoin(() => 0.85, 85)).toBe('Tails');

    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.84,
    });
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.heroes.find((h) => h.instanceId === 'char_lyra')!.currentSp = 10;
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes[0].headsChancePct).toBe(85);
    expect(drain.ambushes[0].coinResult).toBe('Heads');
    expect(drain.ambushes[0].ambushTriggered).toBe(true);
  });

  it('skips onAmbush safely when 0 living enemies remain while still executing onCombatEnter', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Defeat all enemies in encounter before Lyra joins
    for (const c of enc.combatants) {
      if (c.kind === 'enemy') c.currentHp = 0;
    }

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.joinedHeroIds).toEqual(['char_lyra']);
    expect(drain.ambushes).toHaveLength(0);
    const lyraAfter = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === 'char_lyra');
    expect(lyraAfter?.shield).toBe(4);
  });

  it('filters out dead enemies and selects only among living enemies for onAmbush', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 3 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.01,
    });
    const e0 = world.liveEnemies[0];
    const e1 = world.liveEnemies[1];
    e1.x = e0.x + 1;
    e1.y = e0.y;

    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 8, e0.y + 8);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Kill e0, leave e1 alive
    enc.combatants.find((c) => c.instanceId === e0.placementId)!.currentHp = 0;

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes).toHaveLength(1);
    expect(drain.ambushes[0].targetEnemyId).toBe(e1.placementId);
  });

  it('drains multiple simultaneous pendingJoiners in a single post-action drain and deduplicates repeat entries', () => {
    const third = makeHero('char_h3', 'Vex', 10);
    const scenario = cloneStarterScenario({ aggroRadius: 0.5, extraCharacters: [third] });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 6, e0.y + 6);
    world.moveHero('char_h3', e0.x + 7, e0.y + 7);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Move Lyra onto combatTile twice -> deduplicated
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    world.moveHero('char_h3', enc.combatTile.x, enc.combatTile.y);

    world.addPatrolEnemy({
      placementId: 'sim_enemy',
      enemyId: 'en_raider',
      name: 'Sim Enemy',
      mapId: world.currentMapId,
      x: enc.combatTile.x,
      y: enc.combatTile.y,
      patrolPath: [{ x: enc.combatTile.x, y: enc.combatTile.y }],
      patrolCursor: 0,
      roamMode: 'stationary',
      sightRange: 1,
      aggroRadius: 0.5,
      encounterId: null,
    });
    world.enqueueJoiner(enc.encounterId, {
      id: 'pj_sim_enemy',
      kind: 'enemy',
      placementId: 'sim_enemy',
      enemyIds: ['en_raider'],
      enqueuedAtAction: enc.actionSeq,
    });

    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(3);

    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra', 'char_h3']);
    expect(drain.joinedEnemyIds).toEqual(['sim_enemy']);
    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(0);
  });
});

describe('Tier 2 — Feature 6 Boundary Cases: 3-Tier Advantage Turn Queue Insertion', () => {
  const mkHero = (id: string): CombatantState => ({
    instanceId: id,
    sourceId: id,
    kind: 'character',
    name: id,
    level: 1,
    maxHp: 20,
    currentHp: 20,
    shield: 0,
    ac: 12,
    initiative: 10,
    buffs: [],
    skills: [],
  });

  const mkEnemy = (id: string): CombatantState => ({
    instanceId: id,
    sourceId: id,
    kind: 'enemy',
    name: id,
    level: 1,
    maxHp: 20,
    currentHp: 20,
    shield: 0,
    ac: 12,
    initiative: 10,
    buffs: [],
    skills: [],
  });

  it('advantage: when no same-side units remain after turnIndex, inserts after earlier block and shifts turnIndex', () => {
    const queue = [mkHero('h1'), mkEnemy('e1')];
    // Currently e1's turn (turnIndex = 1); h_join joins with advantage
    const res = insertIntoTurnQueueByAdvantage(queue, 1, mkHero('h_join'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h_join', 'e1']);
    expect(res.turnIndex).toBe(2); // e1 is still at turnIndex
    expect(res.combatants[res.turnIndex].instanceId).toBe('e1');
  });

  it('advantage: when zero same-side units exist in the queue, falls back to turnIndex + 1', () => {
    const queue = [mkEnemy('e1'), mkEnemy('e2')];
    const res = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_join'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['e1', 'h_join', 'e2']);
    expect(res.turnIndex).toBe(0);
  });

  it('normal: when acting unit is at the end of the queue (turnIndex === length - 1), inserts at the end', () => {
    const queue = [mkHero('h1'), mkEnemy('e1')];
    const res = insertIntoTurnQueueByAdvantage(queue, 1, mkHero('h_join'), 'normal');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h_join']);
    expect(res.turnIndex).toBe(1);
  });

  it('disadvantage: preserves arrival order when multiple units are appended to the bottom', () => {
    let queue = [mkHero('h1'), mkEnemy('e1')];
    queue = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_j1'), 'disadvantage').combatants;
    queue = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_j2'), 'disadvantage').combatants;
    queue = insertIntoTurnQueueByAdvantage(queue, 0, mkEnemy('e_j3'), 'disadvantage').combatants;
    expect(queue.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h_j1', 'h_j2', 'e_j3']);
  });

  it('handles empty combatants list by initializing with [newUnit] at turnIndex 0', () => {
    const res = insertIntoTurnQueueByAdvantage([], 0, mkHero('solo'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['solo']);
    expect(res.turnIndex).toBe(0);
  });

  it('clamps out-of-range turnIndex safely without throwing or producing undefined slots', () => {
    const queue = [mkHero('h1'), mkEnemy('e1')];
    const resHigh = insertIntoTurnQueueByAdvantage(queue, 99, mkHero('h_high'), 'normal');
    const resNeg = insertIntoTurnQueueByAdvantage(queue, -5, mkHero('h_neg'), 'normal');

    expect(resHigh.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h_high']);
    expect(resHigh.turnIndex).toBe(1);
    expect(resNeg.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h_neg', 'e1']);
    expect(resNeg.turnIndex).toBe(0);
  });
});
