import { describe, expect, it } from 'vitest';
import type { AiLiveEnemyInstance } from '../../types/aiDm';
import type {
  CombatantState,
  CombatEncounter,
  EffectBlock,
  Enemy,
  HeroWorldState,
} from '../../types/scenario';
import {
  DEFAULT_AGGRO_RADIUS,
  DEFAULT_TILE_CONTACT_RADIUS,
  assignControllerId,
  computeSpHeadsChancePct,
  createEncounterFromProximity,
  createHeroWorldState,
  drainPendingJoinersPostAction,
  enqueueHeroTileJoiner,
  initializeHeroWorldStates,
  insertIntoTurnQueueByAdvantage,
  reconnectHeroToHost,
  selectFreeRoamChaseTarget,
  tickFreeRoamEnemies,
} from '../encounterEngine';

function makeHero(
  id: string,
  overrides: Partial<CombatantState> = {}
): CombatantState {
  return {
    instanceId: id,
    sourceId: `src_${id}`,
    kind: 'character',
    name: `Hero ${id}`,
    level: 2,
    maxHp: 30,
    currentHp: 30,
    maxSp: 100,
    currentSp: 100,
    shield: 0,
    ac: 14,
    initiative: 10,
    buffs: [],
    skills: [],
    ...overrides,
  };
}

function makeEnemyCombatant(
  id: string,
  overrides: Partial<CombatantState> = {}
): CombatantState {
  return {
    instanceId: id,
    sourceId: `src_${id}`,
    kind: 'enemy',
    name: `Enemy ${id}`,
    level: 1,
    maxHp: 20,
    currentHp: 20,
    shield: 0,
    ac: 12,
    initiative: 8,
    buffs: [],
    skills: [],
    ...overrides,
  };
}

function makeEnemyTemplate(
  id: string,
  overrides: Partial<Enemy> = {}
): Enemy {
  return {
    id,
    name: `Template ${id}`,
    tier: 'standard',
    level: 1,
    maxHp: 20,
    ac: 12,
    initiativeBonus: 1,
    description: 'Test enemy',
    combatSkills: [],
    ...overrides,
  };
}

function makeLiveEnemy(
  id: string,
  x: number,
  y: number,
  overrides: Partial<AiLiveEnemyInstance> = {}
): AiLiveEnemyInstance {
  return {
    id,
    x,
    y,
    enemyIds: ['goblin'],
    label: `Goblin ${id}`,
    ambushable: true,
    roamMode: 'wander_chase',
    chasing: false,
    facing: 'S',
    ...overrides,
  };
}

describe('encounterEngine', () => {
  describe('1. Singleplayer Parity & Initialization', () => {
    it('exports expected default radii and computes SP heads chance with clamping', () => {
      expect(DEFAULT_AGGRO_RADIUS).toBe(2.5);
      expect(DEFAULT_TILE_CONTACT_RADIUS).toBe(0.68);

      expect(computeSpHeadsChancePct(0, 100)).toBe(25);
      expect(computeSpHeadsChancePct(50, 100)).toBe(55);
      expect(computeSpHeadsChancePct(100, 100)).toBe(85);
      expect(computeSpHeadsChancePct(200, 100)).toBe(90);
      expect(computeSpHeadsChancePct(-40, 100)).toBe(15);
      expect(computeSpHeadsChancePct(0, 0)).toBe(85);
      expect(computeSpHeadsChancePct(10, -5)).toBe(85);
    });

    it('creates hero world states and assigns local controllerId by default for singleplayer parity', () => {
      const hw = createHeroWorldState({
        heroId: 'h1',
        sourceId: 'c1',
        mapId: 'map_1',
        x: 4,
        y: 5,
      });
      expect(hw).toEqual({
        heroId: 'h1',
        sourceId: 'c1',
        controllerId: 'local',
        mapId: 'map_1',
        x: 4,
        y: 5,
        facing: 'S',
        encounterId: null,
      });

      const h1 = assignControllerId(makeHero('h1'));
      expect(h1.controllerId).toBe('local');
      expect(h1.encounterId).toBeNull();

      const h2 = makeHero('h2');
      const init = initializeHeroWorldStates([h1, h2], {
        mapId: 'map_1',
        x: 2,
        y: 3,
        facing: 'E',
        controllerByHeroId: { h2: 'peer_2' },
      });

      expect(init.heroWorlds.h1.controllerId).toBe('local');
      expect(init.heroWorlds.h1.facing).toBe('E');
      expect(init.heroWorlds.h1.encounterId).toBeNull();
      expect(init.heroWorlds.h2.controllerId).toBe('peer_2');
      expect(init.heroes.map((h) => h.controllerId)).toEqual(['local', 'peer_2']);
    });
  });

  describe('2. Single-Grid Localized Combat & Proximity Pull', () => {
    it('pulls only heroes and enemies within aggroRadius, leaving distant entities in free-roam', () => {
      const onCombatEnter: EffectBlock[] = [
        { id: 'ce_1', type: 'shield', min: 4, max: 4, scope: 'self' },
      ];
      const onCombatStart: EffectBlock[] = [
        { id: 'cs_1', type: 'buff', stat: 'atk', amount: 2, turns: 2, scope: 'self' },
      ];
      const globalCombatStart: EffectBlock[] = [
        { id: 'gs_1', type: 'log', message: 'Global start' },
      ];

      const hNear = makeHero('h_near', { level: 3, onCombatEnter, onCombatStart });
      const hFar = makeHero('h_far', { level: 5 });
      const hOtherEnc = makeHero('h_busy');

      const heroWorlds: Record<string, HeroWorldState> = {
        h_near: createHeroWorldState({ heroId: 'h_near', sourceId: 'c1', mapId: 'm1', x: 5, y: 5 }),
        h_far: createHeroWorldState({ heroId: 'h_far', sourceId: 'c2', mapId: 'm1', x: 10, y: 5 }),
        h_busy: createHeroWorldState({
          heroId: 'h_busy',
          sourceId: 'c3',
          mapId: 'm1',
          x: 5,
          y: 5,
          encounterId: 'enc_other',
        }),
      };

      const liveEnemies: AiLiveEnemyInstance[] = [
        makeLiveEnemy('e_near', 6, 5, { enemyIds: ['goblin'] }),
        makeLiveEnemy('e_far', 12, 12, { enemyIds: ['goblin'] }),
      ];

      const goblin = makeEnemyTemplate('goblin', {
        onCombatStart: [{ id: 'ecs', type: 'shield', min: 2, max: 2, scope: 'self' }],
      });

      const res = createEncounterFromProximity({
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        reason: 'Goblin Ambush',
        advantageState: 'normal',
        heroWorlds,
        heroes: [hNear, hFar, hOtherEnc],
        liveEnemies,
        enemyCatalog: [goblin],
        rules: { aggroRadius: 2.5, turnOrderMode: 'initiative' },
        globalCombatStart,
        rng: () => 0.5,
      });

      expect(res.pulledHeroIds).toEqual(['h_near']);
      expect(res.pulledPlacementIds).toEqual(['e_near']);
      expect(res.heroWorlds.h_near.encounterId).toBe('enc_1');
      expect(res.heroWorlds.h_far.encounterId).toBeNull();
      expect(res.heroWorlds.h_busy.encounterId).toBe('enc_other');

      // Distant enemy remains in free-roam
      expect(res.liveEnemies.map((e) => e.id)).toEqual(['e_far']);

      // Combatants include only pulled hero & spawned enemy
      expect(res.encounter.combatants).toHaveLength(2);
      const heroInEnc = res.encounter.combatants.find((c) => c.instanceId === 'h_near')!;
      const enemyInEnc = res.encounter.combatants.find((c) => c.kind === 'enemy')!;
      expect(heroInEnc.encounterId).toBe('enc_1');
      expect(heroInEnc.shield).toBe(4); // onCombatEnter ran
      expect(heroInEnc.buffs).toHaveLength(1); // onCombatStart ran
      expect(enemyInEnc.encounterId).toBe('enc_1');
      expect(enemyInEnc.shield).toBe(2); // enemy onCombatStart ran
      expect(res.logs.filter((l) => l === 'Global start')).toHaveLength(2);
    });

    it('respects advantageState (advantage/disadvantage) and turnOrderMode (fixed/level/initiative)', () => {
      const hLow = makeHero('h_low', { level: 1 });
      const hHigh = makeHero('h_high', { level: 5 });
      const heroWorlds: Record<string, HeroWorldState> = {
        h_low: createHeroWorldState({ heroId: 'h_low', sourceId: 'c1', mapId: 'm1', x: 5, y: 5 }),
        h_high: createHeroWorldState({ heroId: 'h_high', sourceId: 'c2', mapId: 'm1', x: 5, y: 5 }),
      };
      const liveEnemies = [makeLiveEnemy('e1', 5, 5, { enemyIds: ['boss'] })];
      const boss = makeEnemyTemplate('boss', { tier: 'boss', level: 10, initiativeBonus: 5 });

      const advRes = createEncounterFromProximity({
        encounterId: 'enc_adv',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        reason: 'First Strike',
        advantageState: 'advantage',
        heroWorlds,
        heroes: [hLow, hHigh],
        liveEnemies,
        enemyCatalog: [boss],
        rules: { turnOrderMode: 'level' },
        rng: () => 0.5,
      });

      expect(advRes.encounter.isBoss).toBe(true);
      expect(advRes.encounter.combatants.map((c) => c.kind)).toEqual([
        'character',
        'character',
        'enemy',
      ]);
      expect(advRes.encounter.combatants[0].instanceId).toBe('h_high');
      expect(advRes.encounter.combatants[1].instanceId).toBe('h_low');

      const disRes = createEncounterFromProximity({
        encounterId: 'enc_dis',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        reason: 'Ambushed',
        advantageState: 'disadvantage',
        heroWorlds,
        heroes: [hLow, hHigh],
        liveEnemies,
        enemyCatalog: [boss],
        rules: { turnOrderMode: 'fixed' },
        rng: () => 0.5,
      });
      expect(disRes.encounter.combatants[0].kind).toBe('enemy');
      expect(disRes.encounter.combatants.slice(1).map((c) => c.instanceId)).toEqual([
        'h_low',
        'h_high',
      ]);
    });
  });

  describe('3. Free-Roam Enemy Patrol & Aggro Chase', () => {
    it('selectFreeRoamChaseTarget ignores heroes locked inside an active encounter', () => {
      const enemy = makeLiveEnemy('e1', 5, 5, { facing: 'E' });
      const lockedHero = createHeroWorldState({
        heroId: 'h_locked',
        sourceId: 'c1',
        mapId: 'm1',
        x: 6,
        y: 5,
        encounterId: 'enc_1',
      });
      const freeHero = createHeroWorldState({
        heroId: 'h_free',
        sourceId: 'c2',
        mapId: 'm1',
        x: 8,
        y: 5,
        encounterId: null,
      });

      const target = selectFreeRoamChaseTarget(enemy, [lockedHero, freeHero], 'm1', {
        sightRange: 7,
        useSightCone: true,
      });
      expect(target?.heroId).toBe('h_free');

      // If only locked heroes are nearby, returns null
      expect(
        selectFreeRoamChaseTarget(enemy, [lockedHero], 'm1', { sightRange: 7 })
      ).toBeNull();
    });

    it('tickFreeRoamEnemies chases free-roaming heroes and buffers enemies stepping onto enc.combatTile without duplicates', () => {
      const heroWorlds: Record<string, HeroWorldState> = {
        h_locked: createHeroWorldState({
          heroId: 'h_locked',
          sourceId: 'c1',
          mapId: 'm1',
          x: 10,
          y: 5,
          encounterId: 'enc_1',
        }),
        h_kiter: createHeroWorldState({
          heroId: 'h_kiter',
          sourceId: 'c2',
          mapId: 'm1',
          x: 10,
          y: 5,
          encounterId: null,
        }),
      };

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 10, y: 5 },
        placementId: 'e_init',
        reason: 'Skirmish',
        advantageState: 'normal',
        combatants: [makeHero('h_locked', { encounterId: 'enc_1' })],
        turnIndex: 0,
        actionSeq: 3,
        pendingJoiners: [],
        isBoss: false,
      };

      const chasingEnemy = makeLiveEnemy('e_chaser', 9.2, 5, {
        facing: 'E',
        enemyIds: ['goblin'],
      });
      const farEnemy = makeLiveEnemy('e_far', 2, 2, {
        roamMode: 'stationary',
      });

      const tick1 = tickFreeRoamEnemies({
        liveEnemies: [chasingEnemy, farEnemy],
        heroWorlds,
        encounters: { enc_1: enc },
        mapId: 'm1',
        dtSeconds: 0.25, // moves 2.9 * 0.25 = 0.725 -> x = 9.925, dist to (10,5) = 0.075 < 0.68
        rng: () => 0.5,
      });

      expect(tick1.joinedPlacements).toEqual([
        { encounterId: 'enc_1', placementId: 'e_chaser' },
      ]);
      // Pulled enemy is removed from liveEnemies
      expect(tick1.liveEnemies.map((e) => e.id)).toEqual(['e_far']);
      expect(tick1.encounters.enc_1.pendingJoiners).toEqual([
        {
          id: 'join_enemy_e_chaser_3',
          kind: 'enemy',
          placementId: 'e_chaser',
          enemyIds: ['goblin'],
          enqueuedAtAction: 3,
        },
      ]);

      // Completed encounter (victoryResult != null) does not capture free-roam enemies
      const completedEnc: CombatEncounter = {
        ...enc,
        encounterId: 'enc_done',
        victoryResult: {
          totalXp: 10,
          totalGold: 5,
          droppedItems: [],
          levelUpMsgs: [],
          endLogs: [],
        },
      };
      const tickCompleted = tickFreeRoamEnemies({
        liveEnemies: [makeLiveEnemy('e_walk', 10, 5, { roamMode: 'stationary' })],
        heroWorlds,
        encounters: { enc_done: completedEnc },
        mapId: 'm1',
        dtSeconds: 0.1,
        rng: () => 0.5,
      });
      expect(tickCompleted.joinedPlacements).toEqual([]);
      expect(tickCompleted.liveEnemies).toHaveLength(1);
      expect(tickCompleted.encounters.enc_done.pendingJoiners).toEqual([]);
    });
  });

  describe('4. Dynamic Mid-Combat Join-Ins & Post-Action Buffer', () => {
    it('enqueues free-roaming hero on combatTile without duplicates', () => {
      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Fight',
        advantageState: 'normal',
        combatants: [makeHero('h1', { encounterId: 'enc_1' })],
        turnIndex: 0,
        actionSeq: 2,
        pendingJoiners: [],
        isBoss: false,
      };

      const hwNear = createHeroWorldState({
        heroId: 'h2',
        sourceId: 'c2',
        mapId: 'm1',
        x: 5.2,
        y: 5.1,
      });
      const hwFar = createHeroWorldState({
        heroId: 'h3',
        sourceId: 'c3',
        mapId: 'm1',
        x: 8,
        y: 5,
      });

      expect(enqueueHeroTileJoiner(enc, hwFar).enqueued).toBe(false);

      const res1 = enqueueHeroTileJoiner(enc, hwNear);
      expect(res1.enqueued).toBe(true);
      expect(res1.encounter.pendingJoiners).toHaveLength(1);

      // Duplicate check
      const res2 = enqueueHeroTileJoiner(res1.encounter, hwNear);
      expect(res2.enqueued).toBe(false);
      expect(res2.encounter.pendingJoiners).toHaveLength(1);
    });

    it('drains hero joiner on Heads: fires onAmbush against random living enemy AND always fires onCombatEnter', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const hJoin = makeHero('h2', {
        currentSp: 100,
        maxSp: 100,
        onAmbush: [{ id: 'a1', type: 'damage', min: 9, max: 9, scope: 'target' }],
        onCombatEnter: [{ id: 'ce1', type: 'shield', min: 5, max: 5, scope: 'self' }],
      });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1', currentHp: 20 });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Fight',
        advantageState: 'normal',
        combatants: [h1, e1],
        turnIndex: 0,
        actionSeq: 4,
        pendingJoiners: [
          { id: 'j1', kind: 'character', heroId: 'h2', enqueuedAtAction: 4 },
        ],
        isBoss: false,
      };

      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        h2: createHeroWorldState({ heroId: 'h2', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
      };

      // rng = 0.1 -> 10 < 85 -> Heads
      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds,
        heroes: [h1, hJoin],
        enemyCatalog: [],
        rng: () => 0.1,
      });

      expect(res.encounter.pendingJoiners).toEqual([]);
      expect(res.heroWorlds.h2.encounterId).toBe('enc_1');
      expect(res.ambushEvents).toHaveLength(1);
      expect(res.ambushEvents[0]).toMatchObject({
        encounterId: 'enc_1',
        heroId: 'h2',
        targetEnemyId: 'e1',
        coinResult: 'Heads',
        headsChancePct: 85,
        ambushTriggered: true,
      });

      const updatedE1 = res.encounter.combatants.find((c) => c.instanceId === 'e1')!;
      const updatedH2 = res.encounter.combatants.find((c) => c.instanceId === 'h2')!;
      expect(updatedE1.currentHp).toBe(11); // 20 - 9 ambush damage
      expect(updatedH2.shield).toBe(5); // onCombatEnter shield
      expect(updatedH2.encounterId).toBe('enc_1');
    });

    it('drains hero joiner on Tails without firing onAmbush, and drains enemy joiner without firing onCombatEnter or onAmbush', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const hJoin = makeHero('h2', {
        currentSp: 0,
        maxSp: 100, // 25% heads chance
        onAmbush: [{ id: 'a1', type: 'damage', min: 9, max: 9, scope: 'target' }],
        onCombatEnter: [{ id: 'ce1', type: 'shield', min: 5, max: 5, scope: 'self' }],
      });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1', currentHp: 20 });
      const goblin = makeEnemyTemplate('goblin', {
        onCombatStart: [{ id: 'ecs', type: 'shield', min: 99, max: 99, scope: 'self' }],
      });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Fight',
        advantageState: 'normal',
        combatants: [h1, e1],
        turnIndex: 0,
        actionSeq: 5,
        pendingJoiners: [
          { id: 'j_hero', kind: 'character', heroId: 'h2', enqueuedAtAction: 5 },
          { id: 'j_enemy', kind: 'enemy', placementId: 'e_walkin', enemyIds: ['goblin'], enqueuedAtAction: 5 },
        ],
        isBoss: false,
      };

      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        h2: createHeroWorldState({ heroId: 'h2', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
      };

      // rng = 0.9 -> 90 >= 25 -> Tails
      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds,
        heroes: [h1, hJoin],
        enemyCatalog: [goblin],
        rng: () => 0.9,
      });

      expect(res.ambushEvents).toHaveLength(1);
      expect(res.ambushEvents[0].coinResult).toBe('Tails');
      expect(res.ambushEvents[0].ambushTriggered).toBe(false);

      const updatedE1 = res.encounter.combatants.find((c) => c.instanceId === 'e1')!;
      const updatedH2 = res.encounter.combatants.find((c) => c.instanceId === 'h2')!;
      const walkinGoblin = res.encounter.combatants.find((c) => c.instanceId.startsWith('enemy_e_walkin'))!;

      expect(updatedE1.currentHp).toBe(20); // No ambush damage
      expect(updatedH2.shield).toBe(5); // onCombatEnter still ran
      expect(walkinGoblin.encounterId).toBe('enc_1');
      expect(walkinGoblin.shield).toBe(0); // No onCombatEnter/onCombatStart/onAmbush on walk-in
    });

    it('sets ambushTriggered: false when 0 living enemies remain on Heads, while still firing onCombatEnter and preserving turn order', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const hJoin = makeHero('h2', {
        currentSp: 100,
        maxSp: 100,
        onAmbush: [{ id: 'a1', type: 'log', message: 'Should not run' }],
        onCombatEnter: [{ id: 'ce1', type: 'shield', min: 7, max: 7, scope: 'self' }],
      });
      const deadEnemy = makeEnemyCombatant('e_dead', { encounterId: 'enc_1', currentHp: 0 });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Cleared',
        advantageState: 'normal',
        combatants: [h1, deadEnemy],
        turnIndex: 0,
        actionSeq: 2,
        pendingJoiners: [
          { id: 'j_hero', kind: 'character', heroId: 'h2', enqueuedAtAction: 2 },
        ],
        isBoss: false,
      };

      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        h2: createHeroWorldState({ heroId: 'h2', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
      };

      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds,
        heroes: [h1, hJoin],
        enemyCatalog: [],
        rng: () => 0.1, // Heads, but 0 living enemies
      });

      expect(res.ambushEvents).toHaveLength(1);
      expect(res.ambushEvents[0]).toMatchObject({
        coinResult: 'Heads',
        ambushTriggered: false,
        targetEnemyId: '',
      });
      expect(res.logs).not.toContain('Should not run');
      expect(res.encounter.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'e_dead']);
      expect(res.encounter.turnIndex).toBe(0);
      expect(res.encounter.combatants.find((c) => c.instanceId === 'h2')?.shield).toBe(7);
    });
  });

  describe('5. 3-Tier Advantage-Based Turn Queue Insertion', () => {
    it('inserts with advantage after side block and shifts turnIndex when insertIndex <= currentTurnIndex', () => {
      const h1 = makeHero('h1');
      const h2 = makeHero('h2');
      const e1 = makeEnemyCombatant('e1');
      const e2 = makeEnemyCombatant('e2');
      const h3 = makeHero('h3');

      // Acting unit is h1 (index 0): h3 joins after [h1, h2] -> index 2, turnIndex stays 0
      const resSameSide = insertIntoTurnQueueByAdvantage([h1, h2, e1, e2], 0, h3, 'advantage');
      expect(resSameSide.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'h3', 'e1', 'e2']);
      expect(resSameSide.insertIndex).toBe(2);
      expect(resSameSide.turnIndex).toBe(0);

      // Acting unit is e1 (index 2): h3 joins after [h1, h2] -> index 2 <= 2 -> turnIndex shifts to 3 (still e1)
      const resOtherSide = insertIntoTurnQueueByAdvantage([h1, h2, e1, e2], 2, h3, 'advantage');
      expect(resOtherSide.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'h3', 'e1', 'e2']);
      expect(resOtherSide.insertIndex).toBe(2);
      expect(resOtherSide.turnIndex).toBe(3);
    });

    it('inserts with normal directly at currentTurnIndex + 1', () => {
      const h1 = makeHero('h1');
      const e1 = makeEnemyCombatant('e1');
      const h2 = makeHero('h2');

      const res = insertIntoTurnQueueByAdvantage([h1, e1], 0, h2, 'normal');
      expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'e1']);
      expect(res.insertIndex).toBe(1);
      expect(res.turnIndex).toBe(0);
    });

    it('inserts with disadvantage at the very bottom of the turn order list', () => {
      const h1 = makeHero('h1');
      const e1 = makeEnemyCombatant('e1');
      const h2 = makeHero('h2');

      const res = insertIntoTurnQueueByAdvantage([h1, e1], 0, h2, 'disadvantage');
      expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h2']);
      expect(res.insertIndex).toBe(2);
      expect(res.turnIndex).toBe(0);
    });

    it('handles enemy joiners across all 3 tiers, interleaved queues, empty queue, and advantage fallback when side is absent', () => {
      const h1 = makeHero('h1');
      const h2 = makeHero('h2');
      const e1 = makeEnemyCombatant('e1');
      const e2 = makeEnemyCombatant('e2');
      const eJoin = makeEnemyCombatant('e_join');

      // Empty queue
      const emptyRes = insertIntoTurnQueueByAdvantage([], 0, eJoin, 'advantage');
      expect(emptyRes.combatants.map((c) => c.instanceId)).toEqual(['e_join']);
      expect(emptyRes.turnIndex).toBe(0);
      expect(emptyRes.insertIndex).toBe(0);

      // Interleaved queue [h1, e1, h2, e2]: enemy joins with advantage while h1 (index 0) is acting -> first enemy block is [e1] at index 1 -> insert at 2
      const interleavedAdv = insertIntoTurnQueueByAdvantage([h1, e1, h2, e2], 0, eJoin, 'advantage');
      expect(interleavedAdv.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'e_join', 'h2', 'e2']);
      expect(interleavedAdv.insertIndex).toBe(2);
      expect(interleavedAdv.turnIndex).toBe(0);

      // Enemy joins with advantage when no enemies exist in queue -> fallback to clampedCurrent + 1
      const noEnemyFallback = insertIntoTurnQueueByAdvantage([h1, h2], 5, eJoin, 'advantage');
      expect(noEnemyFallback.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'e_join']);
      expect(noEnemyFallback.insertIndex).toBe(2);
      expect(noEnemyFallback.turnIndex).toBe(1);

      // Enemy joins with normal
      const enemyNormal = insertIntoTurnQueueByAdvantage([h1, e1, h2], 1, eJoin, 'normal');
      expect(enemyNormal.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'e_join', 'h2']);
      expect(enemyNormal.insertIndex).toBe(2);
      expect(enemyNormal.turnIndex).toBe(1);

      // Enemy joins with disadvantage
      const enemyDisadv = insertIntoTurnQueueByAdvantage([h1, e1, h2], 0, eJoin, 'disadvantage');
      expect(enemyDisadv.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h2', 'e_join']);
      expect(enemyDisadv.insertIndex).toBe(3);
      expect(enemyDisadv.turnIndex).toBe(0);
    });
  });

  describe('6. Reconnect Recovery Helper', () => {
    it('re-binds controllerId, teleports hero to Host tile, and buffers into Host encounter without duplicates', () => {
      const hHost = makeHero('h_host', { controllerId: 'host', encounterId: 'enc_1' });
      const hPeer = makeHero('h_peer', { controllerId: 'old_peer', encounterId: null });

      const heroWorlds: Record<string, HeroWorldState> = {
        h_host: createHeroWorldState({
          heroId: 'h_host',
          sourceId: 'c1',
          mapId: 'dungeon_2',
          x: 7,
          y: 9,
          facing: 'N',
          controllerId: 'host',
          encounterId: 'enc_1',
        }),
        h_peer: createHeroWorldState({
          heroId: 'h_peer',
          sourceId: 'c2',
          mapId: 'town_1',
          x: 1,
          y: 1,
          facing: 'S',
          controllerId: 'old_peer',
          encounterId: null,
        }),
      };

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'dungeon_2',
        combatTile: { x: 7, y: 9 },
        placementId: null,
        reason: 'Boss',
        advantageState: 'normal',
        combatants: [hHost],
        turnIndex: 0,
        actionSeq: 6,
        pendingJoiners: [],
        isBoss: false,
      };

      const res1 = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer_conn',
        hostHeroId: 'h_host',
        heroWorlds,
        heroes: [hHost, hPeer],
        encounters: { enc_1: enc },
      });

      expect(res1.queuedForEncounterId).toBe('enc_1');
      expect(res1.heroWorlds.h_peer).toMatchObject({
        controllerId: 'new_peer_conn',
        mapId: 'dungeon_2',
        x: 7,
        y: 9,
        facing: 'N',
        encounterId: null,
      });
      expect(res1.heroes.find((h) => h.instanceId === 'h_peer')?.controllerId).toBe('new_peer_conn');
      expect(res1.encounters.enc_1.pendingJoiners).toEqual([
        {
          id: 'join_hero_h_peer_6',
          kind: 'character',
          heroId: 'h_peer',
          enqueuedAtAction: 6,
        },
      ]);

      // Idempotent second call does not duplicate pendingJoiners
      const res2 = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer_conn',
        hostHeroId: 'h_host',
        heroWorlds: res1.heroWorlds,
        heroes: res1.heroes,
        encounters: res1.encounters,
      });
      expect(res2.encounters.enc_1.pendingJoiners).toHaveLength(1);
    });

    it('updates active encounter combatant controllerId when alreadyInTargetEncounter is true and handles free-roam host', () => {
      const hHost = makeHero('h_host', { controllerId: 'host', encounterId: 'enc_1' });
      const hPeerInCombat = makeHero('h_peer', { controllerId: 'old_peer', encounterId: 'enc_1' });

      const heroWorlds: Record<string, HeroWorldState> = {
        h_host: createHeroWorldState({
          heroId: 'h_host',
          sourceId: 'c1',
          mapId: 'dungeon_2',
          x: 7,
          y: 9,
          facing: 'E',
          controllerId: 'host',
          encounterId: 'enc_1',
        }),
        h_peer: createHeroWorldState({
          heroId: 'h_peer',
          sourceId: 'c2',
          mapId: 'town_1',
          x: 2,
          y: 2,
          facing: 'S',
          controllerId: 'old_peer',
          encounterId: 'enc_1',
        }),
      };

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'dungeon_2',
        combatTile: { x: 7, y: 9 },
        placementId: null,
        reason: 'Boss',
        advantageState: 'normal',
        combatants: [hHost, hPeerInCombat],
        turnIndex: 0,
        actionSeq: 6,
        pendingJoiners: [],
        isBoss: false,
      };

      const resInCombat = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer',
        hostHeroId: 'h_host',
        heroWorlds,
        heroes: [hHost, hPeerInCombat],
        encounters: { enc_1: enc },
      });

      expect(resInCombat.queuedForEncounterId).toBeNull();
      expect(resInCombat.heroWorlds.h_peer.encounterId).toBe('enc_1');
      expect(resInCombat.heroWorlds.h_peer.controllerId).toBe('new_peer');
      expect(resInCombat.encounters.enc_1.pendingJoiners).toHaveLength(0);
      expect(
        resInCombat.encounters.enc_1.combatants.find((c) => c.instanceId === 'h_peer')?.controllerId
      ).toBe('new_peer');

      // Free-roam host (encounterId: null) clears stale encounterId and does not queue
      const freeRoamRes = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer_2',
        hostHeroId: 'h_host',
        heroWorlds: {
          ...heroWorlds,
          h_host: { ...heroWorlds.h_host, encounterId: null },
        },
        heroes: [hHost, hPeerInCombat],
        encounters: { enc_1: enc },
      });

      expect(freeRoamRes.queuedForEncounterId).toBeNull();
      expect(freeRoamRes.heroWorlds.h_peer).toMatchObject({
        controllerId: 'new_peer_2',
        mapId: 'dungeon_2',
        x: 7,
        y: 9,
        facing: 'E',
        encounterId: null,
      });
      expect(freeRoamRes.heroes.find((h) => h.instanceId === 'h_peer')?.encounterId).toBeNull();
    });
  });

  describe('7. Tier 5 Hardening Edge Cases', () => {
    it('populates pulledPlacementIds on createEncounterFromProximity and deduplicates walk-ins in drainPendingJoinersPostAction', () => {
      const h1 = makeHero('h1');
      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5 }),
      };
      const liveEnemies: AiLiveEnemyInstance[] = [
        makeLiveEnemy('e_primary', 5, 5, { enemyIds: ['goblin'] }),
        makeLiveEnemy('e_secondary', 6, 5, { enemyIds: ['goblin'] }),
        makeLiveEnemy('e_far', 15, 15, { enemyIds: ['goblin'] }),
      ];
      const goblin = makeEnemyTemplate('goblin');

      const created = createEncounterFromProximity({
        encounterId: 'enc_pull',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        reason: 'Proximity Pull',
        advantageState: 'normal',
        heroWorlds,
        heroes: [h1],
        liveEnemies,
        enemyCatalog: [goblin],
        triggerPlacementId: 'e_primary',
        rules: { aggroRadius: 2.5 },
        rng: () => 0.5,
      });

      expect(created.encounter.pulledPlacementIds).toEqual(['e_primary', 'e_secondary']);

      // Now simulate walk-ins including a duplicate placementId and a new placementId
      const drained = drainPendingJoinersPostAction({
        encounter: {
          ...created.encounter,
          pendingJoiners: [
            { id: 'j_dup', kind: 'enemy', placementId: 'e_secondary', enemyIds: ['goblin'], enqueuedAtAction: 1 },
            { id: 'j_new', kind: 'enemy', placementId: 'e_walkin', enemyIds: ['goblin'], enqueuedAtAction: 2 },
          ],
        },
        heroWorlds: created.heroWorlds,
        heroes: created.heroes,
        enemyCatalog: [goblin],
        rng: () => 0.5,
      });

      expect(drained.encounter.pulledPlacementIds).toEqual(['e_primary', 'e_secondary', 'e_walkin']);
    });

    it('guards 0-HP hero joiners from tossCoin, onAmbush, and onCombatEnter', () => {
      let rngCalls = 0;
      const countingRng = () => {
        rngCalls += 1;
        return 0.1;
      };

      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const hDead = makeHero('h_dead', {
        currentHp: 0,
        currentSp: 100,
        maxSp: 100,
        onAmbush: [{ id: 'a1', type: 'damage', min: 9, max: 9, scope: 'target' }],
        onCombatEnter: [{ id: 'ce1', type: 'shield', min: 6, max: 6, scope: 'self' }],
      });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1', currentHp: 20 });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Fight',
        advantageState: 'normal',
        combatants: [h1, e1],
        turnIndex: 0,
        actionSeq: 3,
        pendingJoiners: [
          { id: 'j_dead', kind: 'character', heroId: 'h_dead', enqueuedAtAction: 3 },
        ],
        isBoss: false,
      };

      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        h_dead: createHeroWorldState({ heroId: 'h_dead', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
      };

      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds,
        heroes: [h1, hDead],
        enemyCatalog: [],
        rng: countingRng,
      });

      expect(rngCalls).toBe(0);
      expect(res.ambushEvents).toEqual([]);
      expect(res.logs).toEqual([]);
      expect(res.encounter.combatants.find((c) => c.instanceId === 'e1')?.currentHp).toBe(20);
      const joinedDead = res.encounter.combatants.find((c) => c.instanceId === 'h_dead');
      expect(joinedDead).toBeDefined();
      expect(joinedDead?.shield).toBe(0);
      expect(res.heroWorlds.h_dead.encounterId).toBe('enc_1');
    });

    it('preserves multi-joiner arrival order under normal advantageState', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const h2 = makeHero('h2', { currentSp: 0, maxSp: 100 });
      const h3 = makeHero('h3', { currentSp: 0, maxSp: 100 });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1' });
      const goblin = makeEnemyTemplate('goblin');

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Multi-join',
        advantageState: 'normal',
        combatants: [h1, e1],
        turnIndex: 0,
        actionSeq: 2,
        pendingJoiners: [
          { id: 'j1', kind: 'character', heroId: 'h2', enqueuedAtAction: 2 },
          { id: 'j2', kind: 'character', heroId: 'h3', enqueuedAtAction: 2 },
          { id: 'j3', kind: 'enemy', placementId: 'e_walk', enemyIds: ['goblin'], enqueuedAtAction: 2 },
        ],
        isBoss: false,
      };

      const heroWorlds: Record<string, HeroWorldState> = {
        h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        h2: createHeroWorldState({ heroId: 'h2', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
        h3: createHeroWorldState({ heroId: 'h3', sourceId: 'c3', mapId: 'm1', x: 5, y: 5, encounterId: null }),
      };

      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds,
        heroes: [h1, h2, h3],
        enemyCatalog: [goblin],
        rng: () => 0.9,
      });

      expect(res.encounter.combatants.map((c) => c.instanceId)).toEqual([
        'h1',
        'h2',
        'h3',
        'enemy_e_walk_a2_goblin_0',
        'e1',
      ]);
      expect(res.encounter.turnIndex).toBe(0);
    });

    it('sets isBoss = true when a boss enemy walks into an active encounter', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1' });
      const boss = makeEnemyTemplate('dragon_boss', { tier: 'boss', maxHp: 120 });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Skirmish',
        advantageState: 'normal',
        combatants: [h1, e1],
        turnIndex: 0,
        actionSeq: 1,
        pendingJoiners: [
          { id: 'j_boss', kind: 'enemy', placementId: 'p_boss', enemyIds: ['dragon_boss'], enqueuedAtAction: 1 },
        ],
        isBoss: false,
      };

      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds: {
          h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
        },
        heroes: [h1],
        enemyCatalog: [boss],
        rng: () => 0.5,
      });

      expect(res.encounter.isBoss).toBe(true);
      expect(res.encounter.pulledPlacementIds).toEqual(['p_boss']);
    });

    it('safely clamps targetIdx when rng() === 1.0 during hero ambush', () => {
      const h1 = makeHero('h1', { encounterId: 'enc_1' });
      const hJoin = makeHero('h2', {
        currentSp: 100,
        maxSp: 100,
        onAmbush: [{ id: 'a1', type: 'damage', min: 5, max: 5, scope: 'target' }],
      });
      const e1 = makeEnemyCombatant('e1', { encounterId: 'enc_1', currentHp: 20 });
      const e2 = makeEnemyCombatant('e2', { encounterId: 'enc_1', currentHp: 20 });

      const enc: CombatEncounter = {
        encounterId: 'enc_1',
        mapId: 'm1',
        combatTile: { x: 5, y: 5 },
        placementId: null,
        reason: 'Fight',
        advantageState: 'normal',
        combatants: [h1, e1, e2],
        turnIndex: 0,
        actionSeq: 1,
        pendingJoiners: [
          { id: 'j_h2', kind: 'character', heroId: 'h2', enqueuedAtAction: 1 },
        ],
        isBoss: false,
      };

      // First call to rng() is tossCoin (needs < 0.85 for Heads), second call is targetIdx (1.0)
      let call = 0;
      const edgeRng = () => {
        call += 1;
        if (call === 1) return 0.1;
        if (call === 2) return 1.0;
        return 0.5;
      };

      const res = drainPendingJoinersPostAction({
        encounter: enc,
        heroWorlds: {
          h1: createHeroWorldState({ heroId: 'h1', sourceId: 'c1', mapId: 'm1', x: 5, y: 5, encounterId: 'enc_1' }),
          h2: createHeroWorldState({ heroId: 'h2', sourceId: 'c2', mapId: 'm1', x: 5, y: 5, encounterId: null }),
        },
        heroes: [h1, hJoin],
        enemyCatalog: [],
        rng: edgeRng,
      });

      expect(res.ambushEvents).toHaveLength(1);
      expect(res.ambushEvents[0].ambushTriggered).toBe(true);
      expect(res.ambushEvents[0].targetEnemyId).toBe('e2');
      expect(res.encounter.combatants.find((c) => c.instanceId === 'e2')?.currentHp).toBe(15);
    });

    it('removes ghost combatant and pendingJoiner from other encounters and adjusts turnIndex on reconnectHeroToHost', () => {
      const hHost = makeHero('h_host', { controllerId: 'host', encounterId: 'enc_new' });
      const hOther = makeHero('h_other', { controllerId: 'other', encounterId: 'enc_old' });
      const hPeer = makeHero('h_peer', { controllerId: 'old_peer', encounterId: 'enc_old' });
      const eOld = makeEnemyCombatant('e_old', { encounterId: 'enc_old' });

      const heroWorlds: Record<string, HeroWorldState> = {
        h_host: createHeroWorldState({
          heroId: 'h_host',
          sourceId: 'c1',
          mapId: 'm2',
          x: 4,
          y: 4,
          facing: 'N',
          controllerId: 'host',
          encounterId: 'enc_new',
        }),
        h_peer: createHeroWorldState({
          heroId: 'h_peer',
          sourceId: 'c2',
          mapId: 'm1',
          x: 1,
          y: 1,
          facing: 'S',
          controllerId: 'old_peer',
          encounterId: 'enc_old',
        }),
      };

      const encOld: CombatEncounter = {
        encounterId: 'enc_old',
        mapId: 'm1',
        combatTile: { x: 1, y: 1 },
        placementId: null,
        reason: 'Old Fight',
        advantageState: 'normal',
        combatants: [hOther, hPeer, eOld],
        turnIndex: 2, // eOld is acting; removing hPeer (index 1) should shift turnIndex to 1
        actionSeq: 3,
        pendingJoiners: [
          { id: 'j_ghost', kind: 'character', heroId: 'h_peer', enqueuedAtAction: 3 },
        ],
        isBoss: false,
      };

      const encNew: CombatEncounter = {
        encounterId: 'enc_new',
        mapId: 'm2',
        combatTile: { x: 4, y: 4 },
        placementId: null,
        reason: 'New Fight',
        advantageState: 'normal',
        combatants: [hHost],
        turnIndex: 0,
        actionSeq: 1,
        pendingJoiners: [],
        isBoss: false,
      };

      const res = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer',
        hostHeroId: 'h_host',
        heroWorlds,
        heroes: [hHost, hOther, hPeer],
        encounters: { enc_old: encOld, enc_new: encNew },
      });

      expect(res.queuedForEncounterId).toBe('enc_new');
      expect(res.encounters.enc_old.combatants.map((c) => c.instanceId)).toEqual(['h_other', 'e_old']);
      expect(res.encounters.enc_old.pendingJoiners).toEqual([]);
      expect(res.encounters.enc_old.turnIndex).toBe(1);
      expect(res.encounters.enc_new.pendingJoiners.map((j) => j.heroId)).toEqual(['h_peer']);

      // Also test clamping when ghost combatant was at the end and turnIndex pointed to it
      const encTail: CombatEncounter = {
        ...encOld,
        encounterId: 'enc_tail',
        combatants: [hOther, eOld, hPeer],
        turnIndex: 2,
        pendingJoiners: [],
      };
      const resFreeRoam = reconnectHeroToHost({
        heroId: 'h_peer',
        controllerId: 'new_peer_2',
        hostHeroId: 'h_host',
        heroWorlds: {
          ...heroWorlds,
          h_host: { ...heroWorlds.h_host, encounterId: null },
        },
        heroes: [hHost, hOther, hPeer],
        encounters: { enc_tail: encTail },
      });

      expect(resFreeRoam.encounters.enc_tail.combatants.map((c) => c.instanceId)).toEqual([
        'h_other',
        'e_old',
      ]);
      expect(resFreeRoam.encounters.enc_tail.turnIndex).toBe(1);
    });
  });
});
