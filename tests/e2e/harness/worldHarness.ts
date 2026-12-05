import { applyAiDmMutations, rollWorldOracle } from '../../../src/engine/aiDmEngine';
import { tossCoin } from '../../../src/engine/dice';
import {
  computeSpHeadsChancePct,
  insertIntoTurnQueueByAdvantage as engineInsertIntoTurnQueueByAdvantage,
} from '../../../src/engine/encounterEngine';
import { executeEffectBlocks } from '../../../src/engine/scriptRunner';
import type {
  AiDmChatMessage,
  AiDmMutation,
  AiLiveEnemyInstance,
  DmWorldNote,
  FloorItem,
} from '../../../src/types/aiDm';
import type {
  AmbushEventPayload,
  MultiplayerRole,
  WorldSnapshot,
} from '../../../src/types/multiplayer';
import type {
  AwardedItem,
  CombatantState,
  CombatEncounter,
  EncounterAdvantageState,
  FacingDir,
  HeroWorldState,
  LootItem,
  PendingJoiner,
  Scenario,
  VariableState,
} from '../../../src/types/scenario';
import {
  createCombatantFromCharacter,
  createCombatantFromEnemy,
  type PatrolWaypoint,
} from './scenarioFixtures';

export interface LiveWorldEnemy {
  placementId: string;
  enemyId: string;
  name: string;
  mapId: string;
  x: number;
  y: number;
  patrolPath: PatrolWaypoint[];
  patrolCursor: number;
  roamMode: 'stationary' | 'wander_chase';
  sightRange: number;
  aggroRadius: number;
  encounterId: string | null;
}

export interface WorldHarnessOptions {
  scenario: Scenario;
  role: MultiplayerRole;
  hostHeroId: string;
  mapId?: string;
  heroControllers?: Record<string, string>;
  activeHeroIds?: string[];
  rng?: () => number;
}

function manhattanOrEuclidDist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function insertIntoTurnQueueByAdvantage(
  combatants: CombatantState[],
  turnIndex: number,
  newUnit: CombatantState,
  advantageState: EncounterAdvantageState
): { combatants: CombatantState[]; turnIndex: number } {
  const res = engineInsertIntoTurnQueueByAdvantage(combatants, turnIndex, newUnit, advantageState);
  return { combatants: res.combatants, turnIndex: res.turnIndex };
}

export class SplitWorldHarness {
  public scenario: Scenario;
  public role: MultiplayerRole;
  public hostHeroId: string;
  public currentMapId: string;
  public heroWorlds: Record<string, HeroWorldState> = {};
  public heroes: CombatantState[] = [];
  public liveEnemies: LiveWorldEnemy[] = [];
  public encounters: Record<string, CombatEncounter> = {};
  public globalVars: Record<string, VariableState> = {};
  public inventory: AwardedItem[] = [];
  public equippedGear: Record<string, { weapon?: LootItem; armor?: LootItem }> = {};
  public partyGold = 0;
  public floorItems: FloorItem[] = [];
  public dmWorldNotes: DmWorldNote[] = [];
  public aiMessages: AiDmChatMessage[] = [];
  public ambushEvents: AmbushEventPayload[] = [];
  public logs: string[] = [];
  public seq = 0;
  private rng: () => number;

  constructor(options: WorldHarnessOptions) {
    this.scenario = structuredClone(options.scenario);
    this.role = options.role;
    this.hostHeroId = options.hostHeroId;
    this.rng = options.rng ?? Math.random;

    const allMaps = this.scenario.maps ?? (this.scenario.map ? [this.scenario.map] : []);
    const selectedMap =
      (options.mapId ? allMaps.find((m) => m.id === options.mapId) : undefined) ??
      allMaps.find((m) => m.placements.some((p) => p.kind === 'enemy')) ??
      allMaps[0];
    this.currentMapId = selectedMap?.id ?? 'map_default';

    const activeIds = options.activeHeroIds ?? this.scenario.characters.map((c) => c.id);
    const heroPlacements = selectedMap?.placements.filter((p) => p.kind === 'hero') ?? [];

    for (let i = 0; i < this.scenario.characters.length; i++) {
      const ch = this.scenario.characters[i];
      if (!activeIds.includes(ch.id)) continue;

      const controllerId =
        options.role === 'singleplayer'
          ? 'local'
          : options.heroControllers?.[ch.id] ?? 'local';

      const placement = heroPlacements[i] ?? heroPlacements[0];
      const x = placement?.x ?? 1;
      const y = placement?.y ?? 1;

      this.heroes.push(createCombatantFromCharacter(ch, { controllerId, encounterId: null }));
      this.heroWorlds[ch.id] = {
        heroId: ch.id,
        sourceId: ch.id,
        controllerId,
        mapId: this.currentMapId,
        x,
        y,
        facing: 'S',
        encounterId: null,
      };
    }

    const defaultAggro = this.scenario.rules?.aggroRadius ?? 2.5;
    const defaultSight = this.scenario.rules?.enemySightRange ?? 7;

    for (const p of selectedMap?.placements ?? []) {
      if (p.kind !== 'enemy') continue;
      const template = this.scenario.enemies.find((e) => e.id === p.refId);
      this.liveEnemies.push({
        placementId: p.id,
        enemyId: p.refId,
        name: template?.name ?? p.label ?? 'Enemy',
        mapId: this.currentMapId,
        x: p.x,
        y: p.y,
        patrolPath: [{ x: p.x, y: p.y }],
        patrolCursor: 0,
        roamMode: p.roamMode ?? 'wander_chase',
        sightRange: defaultSight,
        aggroRadius: defaultAggro,
        encounterId: null,
      });
    }
  }

  addPatrolEnemy(enemy: LiveWorldEnemy): void {
    this.liveEnemies.push(enemy);
  }

  moveHero(heroId: string, x: number, y: number, facing: FacingDir = 'S'): { bufferedJoin: boolean } {
    const hw = this.heroWorlds[heroId];
    if (!hw) throw new Error(`Unknown active hero ${heroId}`);
    if (hw.encounterId !== null) {
      return { bufferedJoin: false };
    }
    hw.x = x;
    hw.y = y;
    hw.facing = facing;

    const matchingEnc = Object.values(this.encounters).find(
      (enc) => enc.mapId === hw.mapId && enc.combatTile.x === x && enc.combatTile.y === y
    );
    if (matchingEnc) {
      this.enqueueJoiner(matchingEnc.encounterId, {
        id: `pj_hero_${heroId}_${matchingEnc.actionSeq}`,
        kind: 'character',
        heroId,
        enqueuedAtAction: matchingEnc.actionSeq,
      });
      return { bufferedJoin: true };
    }

    return { bufferedJoin: false };
  }

  startEncounterAtTile(
    triggerHeroId: string,
    combatTile: { x: number; y: number },
    opts: {
      advantageState?: EncounterAdvantageState;
      aggroRadius?: number;
      encounterId?: string;
    } = {}
  ): CombatEncounter {
    const aggroRadius = opts.aggroRadius ?? this.scenario.rules?.aggroRadius ?? 2.5;
    const encounterId = opts.encounterId ?? `enc_${Object.keys(this.encounters).length + 1}`;
    const advantageState = opts.advantageState ?? 'normal';

    const pulledHeroes: CombatantState[] = [];
    for (const hero of this.heroes) {
      const hw = this.heroWorlds[hero.instanceId];
      if (!hw || hw.encounterId !== null || hw.mapId !== this.currentMapId) continue;
      const dist = manhattanOrEuclidDist(hw.x, hw.y, combatTile.x, combatTile.y);
      if (hero.instanceId === triggerHeroId || dist <= aggroRadius) {
        hw.encounterId = encounterId;
        hero.encounterId = encounterId;
        pulledHeroes.push(hero);
      }
    }

    const pulledEnemies: CombatantState[] = [];
    for (const en of this.liveEnemies) {
      if (en.encounterId !== null || en.mapId !== this.currentMapId) continue;
      const dist = manhattanOrEuclidDist(en.x, en.y, combatTile.x, combatTile.y);
      if (dist <= aggroRadius) {
        en.encounterId = encounterId;
        const template = this.scenario.enemies.find((e) => e.id === en.enemyId) ?? this.scenario.enemies[0];
        const enemyCombatant = createCombatantFromEnemy(template, en.placementId, { encounterId });
        pulledEnemies.push(enemyCombatant);
      }
    }

    const combatants = [...pulledHeroes, ...pulledEnemies];
    const encounter: CombatEncounter = {
      encounterId,
      mapId: this.currentMapId,
      combatTile: { ...combatTile },
      placementId: pulledEnemies[0]?.instanceId ?? null,
      reason: 'proximity_pull',
      advantageState,
      combatants,
      turnIndex: 0,
      actionSeq: 0,
      pendingJoiners: [],
      isBoss: false,
    };

    // Execute onCombatEnter for initial pulled heroes
    for (const h of pulledHeroes) {
      if (h.onCombatEnter && h.onCombatEnter.length > 0) {
        const res = executeEffectBlocks(
          h.onCombatEnter,
          h.instanceId,
          undefined,
          encounter.combatants,
          this.rng,
          this.globalVars,
          this.inventory
        );
        encounter.combatants = res.updatedCombatants;
        this.globalVars = res.updatedGlobalVars;
        this.inventory = res.updatedInventory;
        this.logs.push(...res.logs);
      }
    }

    this.encounters[encounterId] = encounter;
    this.syncHeroesFromEncounter(encounter);
    return encounter;
  }

  tickFreeRoamEnemies(): { chasedTargets: Record<string, string | null>; bufferedWalkIns: string[] } {
    const chasedTargets: Record<string, string | null> = {};
    const bufferedWalkIns: string[] = [];

    for (const en of this.liveEnemies) {
      if (en.encounterId !== null || en.roamMode === 'stationary') {
        continue;
      }

      // Free-roaming enemies ignore heroes with encounterId !== null
      let nearestHero: HeroWorldState | null = null;
      let nearestDist = Infinity;
      for (const hw of Object.values(this.heroWorlds)) {
        if (hw.encounterId !== null || hw.mapId !== en.mapId) continue;
        const d = manhattanOrEuclidDist(en.x, en.y, hw.x, hw.y);
        if (d <= en.sightRange && d < nearestDist) {
          nearestDist = d;
          nearestHero = hw;
        }
      }

      if (nearestHero) {
        chasedTargets[en.placementId] = nearestHero.heroId;
        const dx = Math.sign(nearestHero.x - en.x);
        const dy = Math.sign(nearestHero.y - en.y);
        if (dx !== 0) en.x += dx;
        else if (dy !== 0) en.y += dy;
      } else {
        chasedTargets[en.placementId] = null;
        if (en.patrolPath.length > 1) {
          en.patrolCursor = (en.patrolCursor + 1) % en.patrolPath.length;
          en.x = en.patrolPath[en.patrolCursor].x;
          en.y = en.patrolPath[en.patrolCursor].y;
        }
      }

      // Check if enemy stepped onto any active encounter's combatTile
      const matchingEnc = Object.values(this.encounters).find(
        (enc) => enc.mapId === en.mapId && enc.combatTile.x === en.x && enc.combatTile.y === en.y
      );
      if (matchingEnc) {
        en.encounterId = matchingEnc.encounterId;
        this.enqueueJoiner(matchingEnc.encounterId, {
          id: `pj_enemy_${en.placementId}_${matchingEnc.actionSeq}`,
          kind: 'enemy',
          placementId: en.placementId,
          enemyIds: [en.enemyId],
          enqueuedAtAction: matchingEnc.actionSeq,
        });
        bufferedWalkIns.push(en.placementId);
      }
    }

    return { chasedTargets, bufferedWalkIns };
  }

  enqueueJoiner(encounterId: string, joiner: PendingJoiner): void {
    const enc = this.encounters[encounterId];
    if (!enc) return;
    const duplicate = enc.pendingJoiners.some(
      (p) =>
        (joiner.heroId && p.heroId === joiner.heroId) ||
        (joiner.placementId && p.placementId === joiner.placementId)
    );
    if (!duplicate) {
      enc.pendingJoiners.push(joiner);
    }
  }

  finishUnitActionAndDrain(encounterId: string): {
    ambushes: AmbushEventPayload[];
    joinedHeroIds: string[];
    joinedEnemyIds: string[];
  } {
    const enc = this.encounters[encounterId];
    if (!enc) throw new Error(`Unknown encounter ${encounterId}`);

    enc.actionSeq += 1;
    const ambushes: AmbushEventPayload[] = [];
    const joinedHeroIds: string[] = [];
    const joinedEnemyIds: string[] = [];

    const acting = enc.combatants[enc.turnIndex];
    if (acting?.onTurnEnd && acting.onTurnEnd.length > 0) {
      const endRes = executeEffectBlocks(
        acting.onTurnEnd,
        acting.instanceId,
        undefined,
        enc.combatants,
        this.rng,
        this.globalVars,
        this.inventory
      );
      enc.combatants = endRes.updatedCombatants;
      this.globalVars = endRes.updatedGlobalVars;
      this.inventory = endRes.updatedInventory;
      this.logs.push(...endRes.logs);
    }

    const queue = enc.pendingJoiners.splice(0, enc.pendingJoiners.length);
    for (const pj of queue) {
      if (pj.kind === 'character' && pj.heroId) {
        const hero = this.heroes.find((h) => h.instanceId === pj.heroId);
        const hw = this.heroWorlds[pj.heroId];
        if (!hero || !hw || enc.combatants.some((c) => c.instanceId === hero.instanceId)) {
          continue;
        }
        hw.encounterId = enc.encounterId;
        hero.encounterId = enc.encounterId;

        const inserted = insertIntoTurnQueueByAdvantage(
          enc.combatants,
          enc.turnIndex,
          hero,
          enc.advantageState
        );
        enc.combatants = inserted.combatants;
        enc.turnIndex = inserted.turnIndex;

        const livingEnemies = enc.combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
        const headsChancePct = computeSpHeadsChancePct(hero.currentSp ?? 0, hero.maxSp ?? 0);
        const coinResult = tossCoin(this.rng, headsChancePct);

        if (coinResult === 'Heads' && livingEnemies.length > 0) {
          const targetIdx = Math.min(livingEnemies.length - 1, Math.floor(this.rng() * livingEnemies.length));
          const targetEnemy = livingEnemies[targetIdx];
          let ambushLogs: string[] = [];
          if (hero.onAmbush && hero.onAmbush.length > 0) {
            const ambRes = executeEffectBlocks(
              hero.onAmbush,
              hero.instanceId,
              targetEnemy.instanceId,
              enc.combatants,
              this.rng,
              this.globalVars,
              this.inventory
            );
            enc.combatants = ambRes.updatedCombatants;
            this.globalVars = ambRes.updatedGlobalVars;
            this.inventory = ambRes.updatedInventory;
            ambushLogs = ambRes.logs;
            this.logs.push(...ambushLogs);
          }
          const payload: AmbushEventPayload = {
            id: `amb_${enc.encounterId}_${hero.instanceId}_${enc.actionSeq}`,
            encounterId: enc.encounterId,
            heroId: hero.instanceId,
            heroName: hero.name,
            targetEnemyId: targetEnemy.instanceId,
            targetEnemyName: targetEnemy.name,
            coinResult,
            headsChancePct,
            ambushTriggered: true,
            logs: ambushLogs,
          };
          ambushes.push(payload);
          this.ambushEvents.push(payload);
        } else if (livingEnemies.length > 0) {
          const payload: AmbushEventPayload = {
            id: `amb_${enc.encounterId}_${hero.instanceId}_${enc.actionSeq}`,
            encounterId: enc.encounterId,
            heroId: hero.instanceId,
            heroName: hero.name,
            targetEnemyId: livingEnemies[0].instanceId,
            targetEnemyName: livingEnemies[0].name,
            coinResult,
            headsChancePct,
            ambushTriggered: false,
            logs: [],
          };
          ambushes.push(payload);
          this.ambushEvents.push(payload);
        }

        if (hero.onCombatEnter && hero.onCombatEnter.length > 0) {
          const ceRes = executeEffectBlocks(
            hero.onCombatEnter,
            hero.instanceId,
            undefined,
            enc.combatants,
            this.rng,
            this.globalVars,
            this.inventory
          );
          enc.combatants = ceRes.updatedCombatants;
          this.globalVars = ceRes.updatedGlobalVars;
          this.inventory = ceRes.updatedInventory;
          this.logs.push(...ceRes.logs);
        }

        joinedHeroIds.push(hero.instanceId);
      } else if (pj.kind === 'enemy' && pj.placementId) {
        const live = this.liveEnemies.find((e) => e.placementId === pj.placementId);
        if (!live || enc.combatants.some((c) => c.instanceId === live.placementId)) {
          continue;
        }
        live.encounterId = enc.encounterId;
        const template = this.scenario.enemies.find((e) => e.id === live.enemyId) ?? this.scenario.enemies[0];
        const enemyCombatant = createCombatantFromEnemy(template, live.placementId, {
          encounterId: enc.encounterId,
        });
        const inserted = insertIntoTurnQueueByAdvantage(
          enc.combatants,
          enc.turnIndex,
          enemyCombatant,
          enc.advantageState
        );
        enc.combatants = inserted.combatants;
        enc.turnIndex = inserted.turnIndex;
        joinedEnemyIds.push(live.placementId);
      }
    }

    if (enc.combatants.length > 0) {
      enc.turnIndex = (enc.turnIndex + 1) % enc.combatants.length;
    }

    this.syncHeroesFromEncounter(enc);
    return { ambushes, joinedHeroIds, joinedEnemyIds };
  }

  reconnectHeroToHost(heroId: string): {
    teleportedTo: { mapId: string; x: number; y: number };
    bufferedIntoEncounterId: string | null;
  } {
    const hw = this.heroWorlds[heroId];
    const hostHw = this.heroWorlds[this.hostHeroId];
    if (!hw || !hostHw) {
      throw new Error(`Missing hero world state for ${heroId} or host ${this.hostHeroId}`);
    }

    hw.mapId = hostHw.mapId;
    hw.x = hostHw.x;
    hw.y = hostHw.y;

    let bufferedIntoEncounterId: string | null = null;
    if (hostHw.encounterId !== null) {
      const enc = this.encounters[hostHw.encounterId];
      if (enc) {
        const alreadyInTargetEncounter = enc.combatants.some((c) => c.instanceId === heroId);
        if (alreadyInTargetEncounter) {
          hw.encounterId = enc.encounterId;
        } else {
          this.enqueueJoiner(enc.encounterId, {
            id: `pj_reconnect_${heroId}_${enc.actionSeq}`,
            kind: 'character',
            heroId,
            enqueuedAtAction: enc.actionSeq,
          });
          bufferedIntoEncounterId = enc.encounterId;
        }
      }
    }

    return {
      teleportedTo: { mapId: hw.mapId, x: hw.x, y: hw.y },
      bufferedIntoEncounterId,
    };
  }

  handleAiDmMutationsAsHost(
    callerRole: MultiplayerRole,
    mutations: AiDmMutation[],
    locationHint = 'Unknown Room',
    truth = 'AI DM oracle verdict'
  ): { accepted: boolean; reason?: string; note?: DmWorldNote } {
    if (callerRole === 'peer') {
      return { accepted: false, reason: 'Only Host may execute AI DM engine' };
    }

    const oracle = rollWorldOracle(this.rng);
    const note: DmWorldNote = {
      id: `note_${this.dmWorldNotes.length + 1}`,
      mapId: this.currentMapId,
      locationHint,
      oracleRolls: oracle.rolls,
      oracleTotal: oracle.total,
      oracleGuide: oracle.guide,
      truth,
      createdAt: new Date(0).toISOString(),
    };
    this.dmWorldNotes.push(note);

    const activeEnc = Object.values(this.encounters)[0];
    const aiLiveEnemies: AiLiveEnemyInstance[] = this.liveEnemies.map((e) => ({
      id: e.placementId,
      x: e.x,
      y: e.y,
      enemyIds: [e.enemyId],
      label: e.name,
      ambushable: true,
      roamMode: e.roamMode,
      chasing: false,
      facing: 'S',
    }));

    const res = applyAiDmMutations(
      mutations,
      {
        liveMaps: this.scenario.maps ?? [],
        liveEnemiesCatalog: this.scenario.enemies,
        liveChests: this.scenario.chests,
        liveCustomTerrains: this.scenario.customTerrains ?? [],
        liveEnemies: aiLiveEnemies,
        floorItems: this.floorItems,
        currentMapId: this.currentMapId,
        partyPos: {
          x: this.heroWorlds[this.hostHeroId]?.x ?? 1,
          y: this.heroWorlds[this.hostHeroId]?.y ?? 1,
        },
        playerFacing: this.heroWorlds[this.hostHeroId]?.facing ?? 'S',
        heroes: this.heroes,
        combatants: activeEnc ? activeEnc.combatants : [],
        turnIndex: activeEnc ? activeEnc.turnIndex : 0,
        globalVars: this.globalVars,
        openedChestIds: [],
        resolvedEventIds: [],
        defeatedPlacementIds: [],
        unlockedDoorIds: [],
        equippedGear: this.equippedGear,
        partyGold: this.partyGold,
        inventory: this.inventory,
      },
      this.scenario.rules,
      this.scenario.mediaPool ?? [],
      this.rng
    );

    this.heroes = res.nextState.heroes;
    this.globalVars = res.nextState.globalVars;
    this.inventory = res.nextState.inventory;
    this.floorItems = res.nextState.floorItems;
    if (activeEnc) {
      activeEnc.combatants = res.nextState.combatants;
    }
    this.logs.push(...res.logs);
    this.aiMessages.push({
      id: `ai_msg_${this.aiMessages.length + 1}`,
      role: 'dm',
      text: truth,
      createdAt: new Date(0).toISOString(),
      mutationLogs: res.logs,
    });

    return { accepted: true, note };
  }

  toSnapshot(banner: string | null = null): WorldSnapshot {
    this.seq += 1;
    return {
      seq: this.seq,
      timestamp: this.seq * 1000,
      currentMapId: this.currentMapId,
      heroWorlds: structuredClone(this.heroWorlds),
      heroes: structuredClone(this.heroes),
      liveEnemies: this.liveEnemies.map((e) => ({
        id: e.placementId,
        x: e.x,
        y: e.y,
        enemyIds: [e.enemyId],
        label: e.name,
        ambushable: true,
        roamMode: e.roamMode,
        chasing: false,
        facing: 'S',
      })),
      encounters: structuredClone(this.encounters),
      globalVars: structuredClone(this.globalVars),
      partyGold: this.partyGold,
      inventory: structuredClone(this.inventory),
      equippedGear: structuredClone(this.equippedGear),
      openedChestIds: [],
      resolvedEventIds: [],
      defeatedPlacementIds: [],
      unlockedDoorIds: [],
      floorItems: structuredClone(this.floorItems),
      logs: [],
      aiMessages: structuredClone(this.aiMessages),
      dmWorldNotes: structuredClone(this.dmWorldNotes),
      ambushEvent: this.ambushEvents[this.ambushEvents.length - 1] ?? null,
      banner,
    };
  }

  private syncHeroesFromEncounter(enc: CombatEncounter): void {
    for (const c of enc.combatants) {
      if (c.kind !== 'character') continue;
      const idx = this.heroes.findIndex((h) => h.instanceId === c.instanceId);
      if (idx !== -1) {
        this.heroes[idx] = structuredClone(c);
      }
    }
  }
}
