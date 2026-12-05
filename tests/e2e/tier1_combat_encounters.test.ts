import { describe, expect, it } from 'vitest';
import { tossCoin } from '../../src/engine/dice';
import {
  createHeroWorldState,
  enqueueHeroTileJoiner,
  initializeHeroWorldStates,
} from '../../src/engine/encounterEngine';
import { importScenarioFile, scenarioToZipBlob } from '../../src/engine/scenarioIO';
import { blocksToScript, scriptToBlocks, validateBlocks } from '../../src/engine/scriptCodec';
import { executeEffectBlocks } from '../../src/engine/scriptRunner';
import type {
  HostBroadcast,
  LobbyState,
  PeerIntent,
  RoomPlayer,
} from '../../src/types/multiplayer';
import type {
  Character,
  CombatantState,
  CombatEncounter,
  EffectBlock,
  EncounterAdvantageState,
  PendingJoiner,
} from '../../src/types/scenario';
import {
  cloneStarterScenario,
  createCombatantFromCharacter,
  createCombatantFromEnemy,
  defaultOnAmbushBlocks,
  defaultOnCombatEnterBlocks,
} from './harness/scenarioFixtures';
import { SplitWorldHarness, insertIntoTurnQueueByAdvantage } from './harness/worldHarness';

function makeExtraHero(id: string, name: string, sp = 10): Character {
  return {
    id,
    name,
    role: 'Shadowblade',
    level: 3,
    maxHp: 28,
    maxSp: sp,
    ac: 15,
    backstory: `${name} joins from the shadows.`,
    skills: [],
    onCombatEnter: defaultOnCombatEnterBlocks(name),
    onAmbush: defaultOnAmbushBlocks(name),
  };
}

describe('Tier 1 — Feature 1: Shared Schemas & Script Types', () => {
  it('initializes HeroWorldState with mapId, coordinates, facing, controllerId, and null encounterId', () => {
    const scenario = cloneStarterScenario();
    const heroes = scenario.characters.map((c) => createCombatantFromCharacter(c));
    const single = createHeroWorldState({
      heroId: heroes[0].instanceId,
      sourceId: heroes[0].sourceId,
      mapId: 'map_1',
      x: 4,
      y: 7,
      facing: 'E',
      controllerId: 'ctrl_host',
    });
    expect(single).toEqual({
      heroId: 'char_kael',
      sourceId: 'char_kael',
      controllerId: 'ctrl_host',
      mapId: 'map_1',
      x: 4,
      y: 7,
      facing: 'E',
      encounterId: null,
    });

    const batch = initializeHeroWorldStates(heroes, {
      mapId: 'map_1',
      x: 2,
      y: 3,
      controllerByHeroId: { char_kael: 'ctrl_host', char_lyra: 'ctrl_peer1' },
    });
    expect(batch.heroWorlds['char_kael'].controllerId).toBe('ctrl_host');
    expect(batch.heroWorlds['char_lyra'].controllerId).toBe('ctrl_peer1');
    expect(batch.heroes.every((h) => h.encounterId === null)).toBe(true);
  });

  it('constructs CombatEncounter and enqueues PendingJoiner with EncounterAdvantageState', () => {
    const scenario = cloneStarterScenario();
    const hero = createCombatantFromCharacter(scenario.characters[0]);
    const advantageState: EncounterAdvantageState = 'advantage';
    const enc: CombatEncounter = {
      encounterId: 'enc_schema_1',
      mapId: 'map_1',
      combatTile: { x: 5, y: 6 },
      placementId: 'en_p1',
      reason: 'proximity_pull',
      advantageState,
      combatants: [hero],
      turnIndex: 0,
      actionSeq: 0,
      pendingJoiners: [],
      isBoss: false,
    };
    expect(enc.advantageState).toBe('advantage');
    expect(enc.turnIndex).toBe(0);
    expect(enc.actionSeq).toBe(0);
    expect(enc.pendingJoiners).toEqual([]);

    const lyraWorld = createHeroWorldState({
      heroId: 'char_lyra',
      sourceId: 'char_lyra',
      mapId: 'map_1',
      x: 5,
      y: 6,
    });
    const enq = enqueueHeroTileJoiner(enc, lyraWorld);
    expect(enq.enqueued).toBe(true);
    expect(enq.encounter.pendingJoiners).toHaveLength(1);
    const pj: PendingJoiner = enq.encounter.pendingJoiners[0];
    expect(pj.kind).toBe('character');
    expect(pj.heroId).toBe('char_lyra');
  });

  it('models LobbyState, RoomPlayer, and PeerIntent discriminated unions accurately', () => {
    const hostPlayer: RoomPlayer = {
      peerId: 'peer_h',
      controllerId: 'ctrl_h',
      displayName: 'Host',
      isHost: true,
      connected: true,
      claimedHeroId: 'char_kael',
      joinedAt: '2026-01-01T00:00:00.000Z',
    };
    const lobby: LobbyState = {
      roomCode: 'ROOM1',
      hostPeerId: 'peer_h',
      hostControllerId: 'ctrl_h',
      scenarioId: 'sc_1',
      scenarioName: 'Eldervale',
      phase: 'lobby',
      players: [hostPlayer],
      heroClaims: { char_kael: 'ctrl_h' },
    };
    const intents: PeerIntent[] = [
      { type: 'JoinLobbyIntent', controllerId: 'ctrl_p1', displayName: 'Alice' },
      { type: 'ClaimHeroIntent', controllerId: 'ctrl_p1', characterId: 'char_lyra' },
      { type: 'MoveIntent', controllerId: 'ctrl_p1', heroId: 'char_lyra', mapId: 'map_1', x: 3, y: 4, facing: 'N' },
      {
        type: 'CombatActionIntent',
        controllerId: 'ctrl_p1',
        encounterId: 'enc_1',
        actorInstanceId: 'char_lyra',
        action: { kind: 'skill', skillId: 'sk_1', targetInstanceId: 'en_1' },
      },
      { type: 'FreeRoamInteractIntent', controllerId: 'ctrl_p1', heroId: 'char_lyra', interactKind: 'ai_dm_prompt', promptText: 'Search' },
      { type: 'RequestReconnectSyncIntent', controllerId: 'ctrl_p1', displayName: 'Alice' },
    ];

    expect(lobby.heroClaims['char_kael']).toBe('ctrl_h');
    expect(intents.map((i) => i.type)).toEqual([
      'JoinLobbyIntent',
      'ClaimHeroIntent',
      'MoveIntent',
      'CombatActionIntent',
      'FreeRoamInteractIntent',
      'RequestReconnectSyncIntent',
    ]);
  });

  it('produces schema-compliant WorldSnapshot and HostBroadcast payloads from SplitWorldHarness', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({ scenario, role: 'host', hostHeroId: 'char_kael' });
    world.handleAiDmMutationsAsHost('host', [], 'Tavern', 'A clue is found.');
    const snap = world.toSnapshot('Match Started');

    const broadcasts: HostBroadcast[] = [
      { type: 'WorldSnapshot', snapshot: snap },
      { type: 'ScenarioChunk', transferId: 'tx_1', index: 0, total: 1, chunk: '{}' },
      { type: 'ScenarioPayload', scenario },
      { type: 'IntentRejected', targetControllerId: 'ctrl_p1', reason: 'Not your turn' },
    ];

    expect(snap.seq).toBe(1);
    expect(snap.banner).toBe('Match Started');
    expect(snap.aiMessages).toHaveLength(1);
    expect(snap.dmWorldNotes).toHaveLength(1);
    expect(snap.ambushEvent).toBeNull();
    expect(broadcasts[0].type).toBe('WorldSnapshot');
  });

  it('propagates onCombatEnter, onAmbush, controllerId, and encounterId into CombatantState', () => {
    const scenario = cloneStarterScenario();
    const combatant = createCombatantFromCharacter(scenario.characters[0], {
      controllerId: 'peer_abc',
      encounterId: 'enc_99',
      currentSp: 8,
    });

    expect(combatant.controllerId).toBe('peer_abc');
    expect(combatant.encounterId).toBe('enc_99');
    expect(combatant.currentSp).toBe(8);
    expect(combatant.onCombatEnter?.length).toBeGreaterThan(0);
    expect(combatant.onAmbush?.length).toBeGreaterThan(0);
  });
});

describe('Tier 1 — Feature 2: Character Script Slots (onCombatEnter & onAmbush) & .vss Serialization', () => {
  it('round-trips onCombatEnter and onAmbush EffectBlocks through scriptCodec with zero validation errors', () => {
    const enterBlocks = defaultOnCombatEnterBlocks('Kaelen');
    const ambushBlocks = defaultOnAmbushBlocks('Kaelen');

    const enterScript = blocksToScript(enterBlocks);
    const ambushScript = blocksToScript(ambushBlocks);

    const parsedEnter = scriptToBlocks(enterScript);
    const parsedAmbush = scriptToBlocks(ambushScript);

    expect(parsedEnter.errors).toEqual([]);
    expect(parsedAmbush.errors).toEqual([]);
    expect(validateBlocks(parsedEnter.blocks)).toEqual([]);
    expect(validateBlocks(parsedAmbush.blocks)).toEqual([]);
    expect(parsedEnter.blocks.length).toBe(enterBlocks.length);
    expect(parsedAmbush.blocks.length).toBe(ambushBlocks.length);
  });

  it('executes onCombatEnter script via scriptRunner to grant self shield and mutate globalVars', () => {
    const scenario = cloneStarterScenario();
    const customEnter: EffectBlock[] = [
      { id: 'ce_s1', type: 'shield', min: 5, max: 5, scope: 'self' },
      { id: 'ce_v1', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 2, targetScope: 'self' },
      { id: 'ce_l1', type: 'log', message: 'Kaelen enters with a ward!' },
    ];
    const hero = createCombatantFromCharacter({ ...scenario.characters[0], onCombatEnter: customEnter });
    const enemy = createCombatantFromEnemy(scenario.enemies[0], 'en_1');

    const res = executeEffectBlocks(
      hero.onCombatEnter ?? [],
      hero.instanceId,
      enemy.instanceId,
      [hero, enemy],
      () => 0.5,
      { Doom: { mode: 'single', value: 1, dict: {} } },
      []
    );

    const updatedHero = res.updatedCombatants.find((c) => c.instanceId === hero.instanceId);
    expect(updatedHero?.shield).toBe(5);
    expect(res.updatedGlobalVars.Doom.value).toBe(3);
    expect(res.logs.some((l) => l.includes('Kaelen enters with a ward!'))).toBe(true);
  });

  it('executes onAmbush script via scriptRunner against the specified target enemy only', () => {
    const scenario = cloneStarterScenario();
    const hero = createCombatantFromCharacter(scenario.characters[0]);
    const enemyA = createCombatantFromEnemy(scenario.enemies[0], 'en_a');
    const enemyB = createCombatantFromEnemy(scenario.enemies[0], 'en_b');
    const initialHpA = enemyA.currentHp;
    const initialHpB = enemyB.currentHp;

    const res = executeEffectBlocks(
      hero.onAmbush ?? [],
      hero.instanceId,
      enemyB.instanceId,
      [hero, enemyA, enemyB],
      () => 0.5,
      {},
      []
    );

    const updatedA = res.updatedCombatants.find((c) => c.instanceId === 'en_a');
    const updatedB = res.updatedCombatants.find((c) => c.instanceId === 'en_b');
    expect(updatedA?.currentHp).toBe(initialHpA);
    expect(updatedB?.currentHp).toBe(initialHpB - 6);
  });

  it('serializes and deserializes onCombatEnter, onAmbush, and aggroRadius through real .vss ZIP blob', async () => {
    const scenario = cloneStarterScenario({ aggroRadius: 4.5 });
    const blob = await scenarioToZipBlob(scenario);
    const bytes = await blob.arrayBuffer();
    const file = new File([bytes], 'eldervale-tier1.vss', { type: 'application/zip' });
    const loaded = await importScenarioFile(file);

    expect(loaded.rules?.aggroRadius).toBe(4.5);
    expect(loaded.characters[0].onCombatEnter).toEqual(scenario.characters[0].onCombatEnter);
    expect(loaded.characters[0].onAmbush).toEqual(scenario.characters[0].onAmbush);
  });

  it('preserves distinct per-character onCombatEnter and onAmbush scripts across .vss round-trip', async () => {
    const scenario = cloneStarterScenario({
      onCombatEnterByHeroId: {
        char_kael: [{ id: 'k_ce', type: 'shield', min: 7, max: 7, scope: 'self' }],
        char_lyra: [{ id: 'l_ce', type: 'heal_mana', min: 3, max: 3, scope: 'self' }],
      },
      onAmbushByHeroId: {
        char_kael: [{ id: 'k_amb', type: 'damage', min: 9, max: 9, scope: 'target' }],
        char_lyra: [{ id: 'l_amb', type: 'damage', min: 4, max: 4, scope: 'target' }],
      },
    });

    const blob = await scenarioToZipBlob(scenario);
    const loaded = await importScenarioFile(new File([await blob.arrayBuffer()], 'distinct.vss', { type: 'application/zip' }));

    const kael = loaded.characters.find((c) => c.id === 'char_kael');
    const lyra = loaded.characters.find((c) => c.id === 'char_lyra');
    expect(kael?.onCombatEnter?.[0]).toMatchObject({ type: 'shield', min: 7 });
    expect(lyra?.onCombatEnter?.[0]).toMatchObject({ type: 'heal_mana', min: 3 });
    expect(kael?.onAmbush?.[0]).toMatchObject({ type: 'damage', min: 9 });
    expect(lyra?.onAmbush?.[0]).toMatchObject({ type: 'damage', min: 4 });
  });

  it('propagates onCombatEnter, onAmbush, controllerId, and encounterId into CombatantState', () => {
    const scenario = cloneStarterScenario();
    const combatant = createCombatantFromCharacter(scenario.characters[0], {
      controllerId: 'peer_abc',
      encounterId: 'enc_99',
      currentSp: 8,
    });

    expect(combatant.controllerId).toBe('peer_abc');
    expect(combatant.encounterId).toBe('enc_99');
    expect(combatant.currentSp).toBe(8);
    expect(combatant.onCombatEnter?.length).toBeGreaterThan(0);
    expect(combatant.onAmbush?.length).toBeGreaterThan(0);
  });
});

describe('Tier 1 — Feature 3: Single-Grid Localized Combat & Proximity Pull', () => {
  it('anchors encounter on combatTile and pulls units within aggroRadius while leaving distant units in free-roam', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const enemy0 = world.liveEnemies[0];
    world.moveHero('char_kael', enemy0.x, enemy0.y);
    world.moveHero('char_lyra', enemy0.x + 8, enemy0.y + 8);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy0.x, y: enemy0.y });

    expect(enc.combatTile).toEqual({ x: enemy0.x, y: enemy0.y });
    expect(world.ambushEvents).toHaveLength(0);
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(enemy0.encounterId).toBe(enc.encounterId);
    expect(enc.combatants.map((c) => c.instanceId)).toContain('char_kael');
    expect(enc.combatants.map((c) => c.instanceId)).not.toContain('char_lyra');
  });

  it('executes onCombatEnter for all initial pulled heroes at encounter start', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 3 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const enemy0 = world.liveEnemies[0];
    world.moveHero('char_kael', enemy0.x, enemy0.y);
    world.moveHero('char_lyra', enemy0.x + 1, enemy0.y);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy0.x, y: enemy0.y });
    const kael = enc.combatants.find((c) => c.instanceId === 'char_kael');
    const lyra = enc.combatants.find((c) => c.instanceId === 'char_lyra');

    expect(kael?.shield).toBe(4);
    expect(lyra?.shield).toBe(4);
    expect(world.logs.some((l) => l.includes('Kaelen Thorne enters combat ready!'))).toBe(true);
    expect(world.logs.some((l) => l.includes('Lyra Ashwind enters combat ready!'))).toBe(true);
  });

  it('pulls multiple nearby heroes within aggroRadius while keeping a third distant hero free-roaming', () => {
    const thirdHero = makeExtraHero('char_vex', 'Vex');
    const scenario = cloneStarterScenario({ aggroRadius: 2.5, extraCharacters: [thirdHero] });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const enemy0 = world.liveEnemies[0];
    world.moveHero('char_kael', enemy0.x, enemy0.y);
    world.moveHero('char_lyra', enemy0.x + 2, enemy0.y);
    world.moveHero('char_vex', enemy0.x + 6, enemy0.y + 6);

    const enc = world.startEncounterAtTile('char_kael', { x: enemy0.x, y: enemy0.y });
    expect(world.heroWorlds['char_kael'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_lyra'].encounterId).toBe(enc.encounterId);
    expect(world.heroWorlds['char_vex'].encounterId).toBeNull();
  });

  it('pulls multiple enemies within aggroRadius into the same encounter while leaving distant enemies free-roaming', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 2.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const enemy0 = world.liveEnemies[0];
    const enemy1 = world.liveEnemies[1];
    // Move enemy1 adjacent to enemy0 so both are pulled, and add a far enemy
    enemy1.x = enemy0.x + 1;
    enemy1.y = enemy0.y;
    world.addPatrolEnemy({
      placementId: 'p_far_enemy',
      enemyId: 'en_raider',
      name: 'Far Raider',
      mapId: world.currentMapId,
      x: enemy0.x + 10,
      y: enemy0.y + 10,
      patrolPath: [{ x: enemy0.x + 10, y: enemy0.y + 10 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 7,
      aggroRadius: 2.5,
      encounterId: null,
    });

    world.moveHero('char_kael', enemy0.x, enemy0.y);
    const enc = world.startEncounterAtTile('char_kael', { x: enemy0.x, y: enemy0.y });

    const enemyCombatants = enc.combatants.filter((c) => c.kind === 'enemy');
    expect(enemyCombatants).toHaveLength(2);
    expect(world.liveEnemies.find((e) => e.placementId === 'p_far_enemy')?.encounterId).toBeNull();
  });

  it('supports two simultaneous localized encounters on different combatTiles without cross-contamination', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1.5 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const e0 = world.liveEnemies[0];
    const e1 = world.liveEnemies[1];
    e1.x = e0.x + 6;
    e1.y = e0.y + 6;

    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e1.x, e1.y);

    const enc1 = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { encounterId: 'enc_A' });
    const enc2 = world.startEncounterAtTile('char_lyra', { x: e1.x, y: e1.y }, { encounterId: 'enc_B' });

    expect(enc1.encounterId).toBe('enc_A');
    expect(enc2.encounterId).toBe('enc_B');
    expect(world.heroWorlds['char_kael'].encounterId).toBe('enc_A');
    expect(world.heroWorlds['char_lyra'].encounterId).toBe('enc_B');
    expect(enc1.combatants.map((c) => c.instanceId)).not.toContain('char_lyra');
    expect(enc2.combatants.map((c) => c.instanceId)).not.toContain('char_kael');
  });

  it('enforces singleplayer parity with controllerId="local" on all heroes', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      heroControllers: { char_kael: 'ignored_peer', char_lyra: 'ignored_peer_2' },
    });

    expect(world.heroes.every((h) => h.controllerId === 'local')).toBe(true);
    expect(Object.values(world.heroWorlds).every((hw) => hw.controllerId === 'local')).toBe(true);
  });

  it('isolates proximity pull and tile join-in by mapId so a hero on another map at identical (x, y) is untouched', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 3 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'host',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    // Put Lyra on a different mapId at the exact same (x, y)
    world.heroWorlds['char_lyra'].mapId = 'map_cavern';
    world.heroWorlds['char_lyra'].x = e0.x;
    world.heroWorlds['char_lyra'].y = e0.y;

    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });
    expect(world.heroWorlds['char_lyra'].encounterId).toBeNull();
    expect(enc.combatants.some((c) => c.instanceId === 'char_lyra')).toBe(false);

    const moveRes = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(moveRes.bufferedJoin).toBe(false);
    expect(enc.pendingJoiners).toHaveLength(0);
  });
});

describe('Tier 1 — Feature 4: Free-Roam Enemy Patrol & Aggro Chase', () => {
  it('advances free-roaming enemy along patrolPath when no free-roaming hero is within sightRange', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    // Clear default enemies and place heroes far away
    world.liveEnemies = [];
    world.moveHero('char_kael', 0, 0);
    world.moveHero('char_lyra', 0, 1);

    world.addPatrolEnemy({
      placementId: 'patrol_1',
      enemyId: 'en_raider',
      name: 'Patrol Raider',
      mapId: world.currentMapId,
      x: 10,
      y: 10,
      patrolPath: [
        { x: 10, y: 10 },
        { x: 11, y: 10 },
        { x: 11, y: 11 },
      ],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 4,
      aggroRadius: 2.5,
      encounterId: null,
    });

    const tick1 = world.tickFreeRoamEnemies();
    expect(tick1.chasedTargets['patrol_1']).toBeNull();
    expect(world.liveEnemies[0].x).toBe(11);
    expect(world.liveEnemies[0].y).toBe(10);

    world.tickFreeRoamEnemies();
    expect(world.liveEnemies[0].x).toBe(11);
    expect(world.liveEnemies[0].y).toBe(11);
  });

  it('chases a free-roaming hero within sightRange when roamMode is wander_chase', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });
    world.liveEnemies = [];
    world.moveHero('char_kael', 5, 5);
    world.moveHero('char_lyra', 20, 20);

    world.addPatrolEnemy({
      placementId: 'chaser_1',
      enemyId: 'en_raider',
      name: 'Chaser Raider',
      mapId: world.currentMapId,
      x: 8,
      y: 5,
      patrolPath: [{ x: 8, y: 5 }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 5,
      aggroRadius: 2.5,
      encounterId: null,
    });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets['chaser_1']).toBe('char_kael');
    expect(world.liveEnemies[0].x).toBe(7);
    expect(world.liveEnemies[0].y).toBe(5);
  });

  it('completely ignores heroes locked in an active encounter (encounterId !== null)', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', 20, 20);
    world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.addPatrolEnemy({
      placementId: 'patrol_ignore',
      enemyId: 'en_raider',
      name: 'Ignore Raider',
      mapId: world.currentMapId,
      x: e0.x + 2,
      y: e0.y,
      patrolPath: [
        { x: e0.x + 2, y: e0.y },
        { x: e0.x + 3, y: e0.y },
      ],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 6,
      aggroRadius: 1,
      encounterId: null,
    });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets['patrol_ignore']).toBeNull();
    const patrol = world.liveEnemies.find((e) => e.placementId === 'patrol_ignore');
    expect(patrol?.x).toBe(e0.x + 3);
  });

  it('targets a farther free-roaming hero rather than a closer encounter-locked hero', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y);
    world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.addPatrolEnemy({
      placementId: 'selective_chaser',
      enemyId: 'en_raider',
      name: 'Selective Chaser',
      mapId: world.currentMapId,
      x: e0.x + 2,
      y: e0.y,
      patrolPath: [{ x: e0.x + 2, y: e0.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 6,
      aggroRadius: 1,
      encounterId: null,
    });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets['selective_chaser']).toBe('char_lyra');
    const chaser = world.liveEnemies.find((e) => e.placementId === 'selective_chaser');
    expect(chaser?.x).toBe(e0.x + 3);
  });

  it('keeps stationary enemies motionless even when a free-roaming hero is within sightRange', () => {
    const scenario = cloneStarterScenario();
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });
    world.liveEnemies = [];
    world.moveHero('char_kael', 5, 5);

    world.addPatrolEnemy({
      placementId: 'guard_statue',
      enemyId: 'en_raider',
      name: 'Guard Statue',
      mapId: world.currentMapId,
      x: 6,
      y: 5,
      patrolPath: [
        { x: 6, y: 5 },
        { x: 7, y: 5 },
      ],
      patrolCursor: 0,
      roamMode: 'stationary',
      sightRange: 10,
      aggroRadius: 2.5,
      encounterId: null,
    });

    const tick = world.tickFreeRoamEnemies();
    expect(tick.chasedTargets['guard_statue']).toBeUndefined();
    expect(world.liveEnemies[0].x).toBe(6);
    expect(world.liveEnemies[0].y).toBe(5);
  });

  it('buffers an enemy walk-in when a free-roaming hero kites a chasing enemy onto combatTile', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 1, e0.y);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });
    // Release lyra or use a third hero to kite: let's add a third hero outside
    const third = makeExtraHero('char_kite', 'Kiter');
    const scenario2 = cloneStarterScenario({ aggroRadius: 1, extraCharacters: [third] });
    const world2 = new SplitWorldHarness({
      scenario: scenario2,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });
    const baseEnemy = world2.liveEnemies[0];
    world2.moveHero('char_kael', baseEnemy.x, baseEnemy.y);
    world2.moveHero('char_lyra', baseEnemy.x + 10, baseEnemy.y + 10);
    world2.moveHero('char_kite', baseEnemy.x, baseEnemy.y + 1);
    const enc2 = world2.startEncounterAtTile('char_kael', { x: baseEnemy.x, y: baseEnemy.y });

    // Kiter was at y+1 with aggroRadius 1 -> pulled. Move kiter before start instead:
    expect(enc.encounterId).toBeTruthy();
    expect(enc2.encounterId).toBeTruthy();

    // Clean setup for kiting onto combatTile:
    const world3 = new SplitWorldHarness({
      scenario: cloneStarterScenario({ aggroRadius: 0.5 }),
      role: 'singleplayer',
      hostHeroId: 'char_kael',
    });
    const enA = world3.liveEnemies[0];
    world3.moveHero('char_kael', enA.x, enA.y);
    world3.moveHero('char_lyra', enA.x - 1, enA.y); // adjacent free-roamer, outside 0.5
    const enc3 = world3.startEncounterAtTile('char_kael', { x: enA.x, y: enA.y });

    // Place a chasing enemy at enA.x + 1, enA.y; it sees char_lyra at enA.x - 1 and steps onto enA.x (combatTile)
    world3.addPatrolEnemy({
      placementId: 'kited_goblin',
      enemyId: 'en_raider',
      name: 'Kited Goblin',
      mapId: world3.currentMapId,
      x: enA.x + 1,
      y: enA.y,
      patrolPath: [{ x: enA.x + 1, y: enA.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 5,
      aggroRadius: 0.5,
      encounterId: null,
    });

    const tick = world3.tickFreeRoamEnemies();
    expect(tick.chasedTargets['kited_goblin']).toBe('char_lyra');
    expect(tick.bufferedWalkIns).toContain('kited_goblin');
    expect(world3.encounters[enc3.encounterId].pendingJoiners.some((p) => p.placementId === 'kited_goblin')).toBe(true);

    const logsBeforeDrain = world3.logs.length;
    const drain3 = world3.finishUnitActionAndDrain(enc3.encounterId);
    expect(drain3.joinedEnemyIds).toContain('kited_goblin');
    expect(world3.encounters[enc3.encounterId].combatants.some((c) => c.instanceId === 'kited_goblin')).toBe(true);
    expect(world3.liveEnemies.find((e) => e.placementId === 'kited_goblin')?.encounterId).toBe(enc3.encounterId);
    expect(drain3.ambushes).toHaveLength(0);
    expect(world3.logs.length).toBe(logsBeforeDrain);
  });
});

describe('Tier 1 — Feature 5: Dynamic Mid-Combat Join-Ins & SP Coin Flip', () => {
  it('buffers a joining hero on combatTile into pendingJoiners until post-action drain', () => {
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

    const moveRes = world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    expect(moveRes.bufferedJoin).toBe(true);
    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(1);
    // Not yet in combatants before action finishes
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'char_lyra')).toBe(false);

    const drain = world.finishUnitActionAndDrain(enc.encounterId);
    expect(drain.joinedHeroIds).toEqual(['char_lyra']);
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'char_lyra')).toBe(true);
    expect(world.encounters[enc.encounterId].pendingJoiners).toHaveLength(0);
  });

  it('triggers onAmbush against a random living enemy AND onCombatEnter when SP coin flip is Heads', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.01, // guaranteed Heads
    });

    const e0 = world.liveEnemies[0];
    const initialEnemyHp = scenario.enemies.find((e) => e.id === e0.enemyId)!.maxHp;
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes).toHaveLength(1);
    expect(drain.ambushes[0].coinResult).toBe('Heads');
    expect(drain.ambushes[0].ambushTriggered).toBe(true);
    expect(drain.ambushes[0].targetEnemyId).toBe(e0.placementId);

    const enemyAfter = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === e0.placementId);
    const lyraAfter = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === 'char_lyra');
    expect(enemyAfter?.currentHp).toBe(initialEnemyHp - 6);
    expect(lyraAfter?.shield).toBe(4);
  });

  it('skips onAmbush but still executes onCombatEnter when SP coin flip is Tails', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.99, // guaranteed Tails unless 100%
    });

    const e0 = world.liveEnemies[0];
    const initialEnemyHp = scenario.enemies.find((e) => e.id === e0.enemyId)!.maxHp;
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 5, e0.y + 5);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Lower Lyra's SP so headsChancePct < 99 (e.g. 5 SP -> 50%)
    const lyraHero = world.heroes.find((h) => h.instanceId === 'char_lyra')!;
    lyraHero.currentSp = 5;

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.ambushes[0].coinResult).toBe('Tails');
    expect(drain.ambushes[0].ambushTriggered).toBe(false);

    const enemyAfter = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === e0.placementId);
    const lyraAfter = world.encounters[enc.encounterId].combatants.find((c) => c.instanceId === 'char_lyra');
    expect(enemyAfter?.currentHp).toBe(initialEnemyHp);
    expect(lyraAfter?.shield).toBe(4);
  });

  it('uses real dice.ts tossCoin with SP-weighted headsChancePct', () => {
    expect(tossCoin(() => 0.49, 50)).toBe('Heads');
    expect(tossCoin(() => 0.5, 50)).toBe('Tails');
    expect(tossCoin(() => 0.79, 80)).toBe('Heads');
    expect(tossCoin(() => 0.8, 80)).toBe('Tails');
  });

  it('selects a random living enemy for onAmbush based on rng() when >= 2 living enemies are in the encounter', () => {
    const runWithTargetRng = (targetRng: number): string => {
      let inDrain = false;
      const calls = [0.01, targetRng];
      let idx = 0;
      const scenario = cloneStarterScenario({ aggroRadius: 2.5 });
      const world = new SplitWorldHarness({
        scenario,
        role: 'singleplayer',
        hostHeroId: 'char_kael',
        rng: () => (inDrain ? (calls[idx++] ?? 0.5) : 0.5),
      });

      const e0 = world.liveEnemies[0];
      const e1 = world.liveEnemies[1];
      e1.x = e0.x + 1;
      e1.y = e0.y;

      world.moveHero('char_kael', e0.x, e0.y);
      world.moveHero('char_lyra', e0.x + 8, e0.y + 8);
      const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });
      expect(enc.combatants.filter((c) => c.kind === 'enemy')).toHaveLength(2);

      world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
      inDrain = true;
      const drain = world.finishUnitActionAndDrain(enc.encounterId);
      expect(drain.ambushes[0].ambushTriggered).toBe(true);
      return drain.ambushes[0].targetEnemyId;
    };

    const lowPick = runWithTargetRng(0.01);
    const highPick = runWithTargetRng(0.99);
    expect(lowPick).not.toBe(highPick);
  });

  it('joins a walk-in enemy at post-action boundary without firing onCombatEnter or onAmbush', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.05,
    });

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 10, e0.y + 10);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });
    const logsBefore = world.logs.length;

    world.addPatrolEnemy({
      placementId: 'walkin_raider',
      enemyId: 'en_raider',
      name: 'Walk-In Raider',
      mapId: world.currentMapId,
      x: enc.combatTile.x + 1,
      y: enc.combatTile.y,
      patrolPath: [
        { x: enc.combatTile.x + 1, y: enc.combatTile.y },
        { x: enc.combatTile.x, y: enc.combatTile.y },
      ],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 2,
      aggroRadius: 1,
      encounterId: null,
    });

    world.tickFreeRoamEnemies();
    const drain = world.finishUnitActionAndDrain(enc.encounterId);

    expect(drain.joinedEnemyIds).toEqual(['walkin_raider']);
    expect(drain.ambushes).toHaveLength(0);
    expect(world.logs.length).toBe(logsBefore);
    expect(world.encounters[enc.encounterId].combatants.some((c) => c.instanceId === 'walkin_raider')).toBe(true);
  });

  it('executes acting unit onTurnEnd before draining pendingJoiners', () => {
    const scenario = cloneStarterScenario({
      aggroRadius: 1,
      onCombatEnterByHeroId: {
        char_kael: [],
        char_lyra: [{ id: 'lyra_ce_var', type: 'var_mod', varScope: 'global', varName: 'OrderCheck', op: 'add', amount: 5, targetScope: 'self' }],
      },
    });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.99,
    });
    world.globalVars = { OrderCheck: { mode: 'single', value: 1, dict: {} } };

    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 8, e0.y + 8);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y });

    // Attach onTurnEnd to acting unit (char_kael) that sets OrderCheck = 10:
    // If onTurnEnd runs first: 1 -> set 10 -> add 5 = 15 (vs 1 -> add 5 -> set 10 = 10)
    enc.combatants[0].onTurnEnd = [
      { id: 'kael_te_var', type: 'var_mod', varScope: 'global', varName: 'OrderCheck', op: 'set', amount: 10, targetScope: 'self' },
    ];
    world.heroes.find((h) => h.instanceId === 'char_lyra')!.currentSp = 0;

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    world.finishUnitActionAndDrain(enc.encounterId);

    expect(world.globalVars.OrderCheck.value).toBe(15);
  });
});

describe('Tier 1 — Feature 6: 3-Tier Advantage Turn Queue Insertion', () => {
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

  it('advantage: inserts joining hero right after the end of the current hero block when a hero is acting', () => {
    const queue = [mkHero('h1'), mkHero('h2'), mkEnemy('e1')];
    const res = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_join'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h2', 'h_join', 'e1']);
    expect(res.turnIndex).toBe(0);
  });

  it('advantage: inserts joining hero right after the upcoming hero block when an enemy is acting', () => {
    const queue = [mkEnemy('e1'), mkHero('h1'), mkHero('h2'), mkEnemy('e2')];
    const res = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_join'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['e1', 'h1', 'h2', 'h_join', 'e2']);
    expect(res.turnIndex).toBe(0);
  });

  it('advantage: on an interleaved queue [h1, e1, h2, e2] when e1 is acting, searches from index 0 for first hero block', () => {
    const queue = [mkHero('h1'), mkEnemy('e1'), mkHero('h2'), mkEnemy('e2')];
    const res = insertIntoTurnQueueByAdvantage(queue, 1, mkHero('h_join'), 'advantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'h_join', 'e1', 'h2', 'e2']);
    expect(res.turnIndex).toBe(2);
    expect(res.combatants[res.turnIndex].instanceId).toBe('e1');
  });

  it('normal: inserts joining unit immediately after the acting unit (turnIndex + 1)', () => {
    const queue = [mkHero('h1'), mkEnemy('e1'), mkHero('h2')];
    const res = insertIntoTurnQueueByAdvantage(queue, 0, mkEnemy('e_join'), 'normal');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e_join', 'e1', 'h2']);
    expect(res.turnIndex).toBe(0);
  });

  it('disadvantage: appends joining unit to the very bottom of the turn order list', () => {
    const queue = [mkHero('h1'), mkEnemy('e1'), mkHero('h2')];
    const res = insertIntoTurnQueueByAdvantage(queue, 0, mkHero('h_join'), 'disadvantage');
    expect(res.combatants.map((c) => c.instanceId)).toEqual(['h1', 'e1', 'h2', 'h_join']);
    expect(res.turnIndex).toBe(0);
  });

  it('worldHarness normal advantageState inserts joining hero at turnIndex + 1 so they act next', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 8, e0.y + 8);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { advantageState: 'normal' });

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    world.finishUnitActionAndDrain(enc.encounterId);

    const updatedEnc = world.encounters[enc.encounterId];
    expect(updatedEnc.combatants.map((c) => c.instanceId)).toEqual(['char_kael', 'char_lyra', e0.placementId]);
    expect(updatedEnc.combatants[updatedEnc.turnIndex].instanceId).toBe('char_lyra');
  });

  it('worldHarness disadvantage places both a joining hero and walk-in enemy at the bottom of the turn order', () => {
    const scenario = cloneStarterScenario({ aggroRadius: 1 });
    const world = new SplitWorldHarness({
      scenario,
      role: 'singleplayer',
      hostHeroId: 'char_kael',
      rng: () => 0.5,
    });
    const e0 = world.liveEnemies[0];
    world.moveHero('char_kael', e0.x, e0.y);
    world.moveHero('char_lyra', e0.x + 8, e0.y + 8);
    const enc = world.startEncounterAtTile('char_kael', { x: e0.x, y: e0.y }, { advantageState: 'disadvantage' });

    world.moveHero('char_lyra', enc.combatTile.x, enc.combatTile.y);
    world.addPatrolEnemy({
      placementId: 'walkin_e',
      enemyId: 'en_raider',
      name: 'Walk-In E',
      mapId: world.currentMapId,
      x: enc.combatTile.x + 1,
      y: enc.combatTile.y,
      patrolPath: [{ x: enc.combatTile.x + 1, y: enc.combatTile.y }],
      patrolCursor: 0,
      roamMode: 'wander_chase',
      sightRange: 2,
      aggroRadius: 1,
      encounterId: null,
    });
    // Step walkin_e onto combatTile via enqueueJoiner (or patrol)
    world.enqueueJoiner(enc.encounterId, {
      id: 'pj_walkin_e',
      kind: 'enemy',
      placementId: 'walkin_e',
      enemyIds: ['en_raider'],
      enqueuedAtAction: enc.actionSeq,
    });

    world.finishUnitActionAndDrain(enc.encounterId);
    const ids = world.encounters[enc.encounterId].combatants.map((c) => c.instanceId);
    expect(ids).toEqual(['char_kael', e0.placementId, 'char_lyra', 'walkin_e']);
  });
});
