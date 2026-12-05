import { STARTER_SCENARIO } from '../../../src/data/starterScenario';
import { importScenarioFile, scenarioToZipBlob } from '../../../src/engine/scenarioIO';
import type {
  Character,
  CombatantState,
  EffectBlock,
  Enemy,
  MapPlacement,
  Scenario,
} from '../../../src/types/scenario';

export interface PatrolWaypoint {
  x: number;
  y: number;
}

export interface PatrolEnemyConfig {
  placementId: string;
  enemyId: string;
  x: number;
  y: number;
  patrolPath: PatrolWaypoint[];
  roamMode?: 'stationary' | 'wander_chase';
  aggroRadius?: number;
}

export interface ScenarioFixtureOptions {
  aggroRadius?: number;
  coinHeadsFormula?: string;
  onCombatEnterByHeroId?: Record<string, EffectBlock[]>;
  onAmbushByHeroId?: Record<string, EffectBlock[]>;
  extraCharacters?: Character[];
  extraEnemies?: Enemy[];
  extraPlacements?: MapPlacement[];
}

export function defaultOnCombatEnterBlocks(heroName: string): EffectBlock[] {
  return [
    { id: `ce_shield_${heroName}`, type: 'shield', min: 4, max: 4, scope: 'self' },
    { id: `ce_log_${heroName}`, type: 'log', message: `${heroName} enters combat ready!` },
  ];
}

export function defaultOnAmbushBlocks(heroName: string): EffectBlock[] {
  return [
    { id: `amb_dmg_${heroName}`, type: 'damage', min: 6, max: 6, scope: 'target' },
    { id: `amb_log_${heroName}`, type: 'log', message: `${heroName} strikes from the shadows!` },
  ];
}

export function cloneStarterScenario(options: ScenarioFixtureOptions = {}): Scenario {
  const base = structuredClone(STARTER_SCENARIO);
  const characters: Character[] = base.characters.map((ch) => ({
    ...ch,
    onCombatEnter: options.onCombatEnterByHeroId?.[ch.id] ?? ch.onCombatEnter ?? defaultOnCombatEnterBlocks(ch.name),
    onAmbush: options.onAmbushByHeroId?.[ch.id] ?? ch.onAmbush ?? defaultOnAmbushBlocks(ch.name),
  }));

  if (options.extraCharacters) {
    characters.push(...structuredClone(options.extraCharacters));
  }

  const enemies = [...base.enemies, ...(options.extraEnemies ? structuredClone(options.extraEnemies) : [])];
  const maps = base.maps ? structuredClone(base.maps) : undefined;
  if (maps && maps.length > 0 && options.extraPlacements) {
    maps[0].placements.push(...structuredClone(options.extraPlacements));
  }

  return {
    ...base,
    characters,
    enemies,
    maps,
    rules: {
      coinHeadsFormula: options.coinHeadsFormula ?? base.rules?.coinHeadsFormula ?? '50 + SP * 5',
      trapDc: base.rules?.trapDc ?? 12,
      trapDamageFormula: base.rules?.trapDamageFormula ?? '4',
      turnOrderMode: base.rules?.turnOrderMode ?? 'initiative',
      critMin: base.rules?.critMin ?? 20,
      fumbleMax: base.rules?.fumbleMax ?? 1,
      customDiceSides: base.rules?.customDiceSides ?? [4, 6, 8, 10, 12, 20, 100],
      ...base.rules,
      aggroRadius: options.aggroRadius ?? base.rules?.aggroRadius ?? 2.5,
    },
  };
}

export function createCombatantFromCharacter(
  ch: Character,
  opts: {
    controllerId?: string;
    currentSp?: number;
    encounterId?: string | null;
    initiative?: number;
  } = {}
): CombatantState {
  const maxSp = ch.maxSp ?? 10;
  return {
    instanceId: ch.id,
    sourceId: ch.id,
    kind: 'character',
    name: ch.name,
    level: ch.level,
    xp: ch.xp ?? 0,
    maxHp: ch.maxHp,
    currentHp: ch.maxHp,
    maxSp,
    currentSp: opts.currentSp ?? maxSp,
    spRegen: ch.spRegen ?? 2,
    maxMana: ch.maxMana ?? 10,
    currentMana: ch.maxMana ?? 10,
    shield: 0,
    ac: ch.ac,
    initiative: opts.initiative ?? 15,
    buffs: [],
    skills: structuredClone(ch.skills),
    onTurnStart: ch.onTurnStart ? structuredClone(ch.onTurnStart) : undefined,
    onTurnEnd: ch.onTurnEnd ? structuredClone(ch.onTurnEnd) : undefined,
    onCombatStart: ch.onCombatStart ? structuredClone(ch.onCombatStart) : undefined,
    onCombatEnd: ch.onCombatEnd ? structuredClone(ch.onCombatEnd) : undefined,
    onCombatEnter: ch.onCombatEnter ? structuredClone(ch.onCombatEnter) : undefined,
    onAmbush: ch.onAmbush ? structuredClone(ch.onAmbush) : undefined,
    controllerId: opts.controllerId ?? 'local',
    encounterId: opts.encounterId ?? null,
    localVars: {},
  };
}

export function createCombatantFromEnemy(
  en: Enemy,
  instanceId: string,
  opts: {
    encounterId?: string | null;
    initiative?: number;
  } = {}
): CombatantState {
  return {
    instanceId,
    sourceId: en.id,
    kind: 'enemy',
    name: en.name,
    level: en.level ?? 1,
    maxHp: en.maxHp,
    currentHp: en.maxHp,
    maxSp: en.maxSp ?? 6,
    currentSp: en.maxSp ?? 6,
    maxMana: en.maxMana ?? 0,
    currentMana: en.maxMana ?? 0,
    shield: 0,
    ac: en.ac,
    initiative: opts.initiative ?? 10 + en.initiativeBonus,
    buffs: [],
    skills: structuredClone(en.combatSkills),
    onTurnStart: en.onTurnStart ? structuredClone(en.onTurnStart) : undefined,
    onTurnEnd: en.onTurnEnd ? structuredClone(en.onTurnEnd) : undefined,
    onCombatStart: en.onCombatStart ? structuredClone(en.onCombatStart) : undefined,
    onCombatEnd: en.onCombatEnd ? structuredClone(en.onCombatEnd) : undefined,
    encounterId: opts.encounterId ?? null,
    localVars: {},
  };
}

export async function exportScenarioToVssFile(scenario: Scenario, fileName = 'test-scenario.vss'): Promise<File> {
  const blob = await scenarioToZipBlob(scenario);
  const bytes = await blob.arrayBuffer();
  return new File([bytes], fileName, { type: 'application/zip' });
}

export async function importScenarioFromVssFile(file: File): Promise<Scenario> {
  return importScenarioFile(file);
}
