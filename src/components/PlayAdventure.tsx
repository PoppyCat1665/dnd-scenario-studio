import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookmarkCheck,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Coins,
  Compass,
  Flame,
  Gamepad2,
  Hand,
  Heart,
  LogOut,
  RotateCcw,
  Sparkles,
  Swords,
  Trophy,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AwardedItem,
  CombatantState,
  CustomTerrainDef,
  EnemyTargetRule,
  LootItem,
  MapPlacement,
  Scenario,
  SceneChoice,
  SessionLogEntry,
  Skill,
  SkillAttackType,
  VariableDef,
  VariableState,
  VoyageScriptSave,
} from '../types/scenario';
import { evaluateCondition, executeEffectBlocks, type LuckEvent } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { randomInt, rollDice, tossCoin } from '../engine/dice';
import { evaluateFormula } from '../engine/formula';
import { openChest } from '../engine/loot';
import { audioEngine } from '../engine/audioEngine';
import { exportSaveVsp, importSaveVsp } from '../engine/scenarioIO';
import { DECORATION_BY_ID } from '../data/decorations';

interface PlayAdventureProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  logs?: SessionLogEntry[];
  initialSave?: VoyageScriptSave | null;
  onAwardLoot: (gold: number, items: AwardedItem[]) => void;
  onConsumeItem: (itemId: string) => void;
  onRestoreState?: (gold: number, items: AwardedItem[]) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
  onExitToStudio?: () => void;
}

function buildInitialGlobalVars(defs: VariableDef[] = []): Record<string, VariableState> {
  const out: Record<string, VariableState> = {};
  for (const d of defs) {
    if (d.scope === 'global') {
      out[d.name] = {
        mode: d.mode,
        value: d.initialValue ?? 0,
        dict: { ...(d.initialDict ?? {}) },
      };
    }
  }
  return out;
}

function buildInitialLocalVars(defs: VariableDef[] = []): Record<string, VariableState> {
  const out: Record<string, VariableState> = {};
  for (const d of defs) {
    if (d.scope === 'local') {
      out[d.name] = {
        mode: d.mode,
        value: d.initialValue ?? 0,
        dict: { ...(d.initialDict ?? {}) },
      };
    }
  }
  return out;
}

function evalLevelFormula(formula: string | undefined, level: number, fallback: number): number {
  if (!formula) return fallback;
  const dummyActor: CombatantState = {
    instanceId: 'lvl',
    sourceId: 'lvl',
    kind: 'character',
    name: 'Hero',
    level,
    maxHp: 10,
    currentHp: 10,
    shield: 0,
    ac: 10,
    initiative: 0,
    buffs: [],
    skills: [],
  };
  const res = evaluateFormula(formula, { actor: dummyActor, target: dummyActor, globalVars: {} });
  return res.error ? fallback : Math.max(0, Math.round(res.value));
}

function buildHeroCombatants(scenario: Scenario): CombatantState[] {
  const dmgFormula = scenario.rules?.dmgPerLevelFormula ?? 'level * 2';
  return scenario.characters.map((ch) => {
    const lvl = ch.level ?? 1;
    return {
      instanceId: `hero_${ch.id}`,
      sourceId: ch.id,
      kind: 'character',
      name: ch.name,
      level: lvl,
      xp: ch.xp ?? 0,
      atkBonus: evalLevelFormula(dmgFormula, lvl, lvl * 2),
      maxHp: ch.maxHp,
      currentHp: ch.maxHp,
      maxSp: ch.maxSp ?? 100,
      currentSp: ch.maxSp ?? 100,
      spRegen: ch.spRegen ?? 15,
      maxMana: ch.maxMana ?? 50,
      currentMana: ch.maxMana ?? 50,
      shield: 0,
      ac: ch.ac,
      initiative: rollDice(20, 1, lvl).total,
      buffs: [],
      skills: ch.skills,
      onTurnStart: ch.onTurnStart,
      onTurnEnd: ch.onTurnEnd,
      onCombatStart: ch.onCombatStart,
      onCombatEnd: ch.onCombatEnd,
      localVars: buildInitialLocalVars(scenario.variables),
    };
  });
}

function formatVarStateSummary(v: VariableState): string {
  if (v.mode === 'dict') {
    const all = Object.entries(v.dict ?? {});
    const nonZero = all.filter(([, val]) => val !== 0);
    const list = nonZero.length > 0 ? nonZero : all;
    return list.length > 0 ? list.map(([k, val]) => `${k}:${val}`).join(' ') : '0';
  }
  return String(v.value);
}

function isVarStateActive(v: VariableState): boolean {
  if (v.mode === 'dict') {
    return Object.values(v.dict ?? {}).some((val) => val !== 0);
  }
  return v.value !== 0;
}

function renderVarBadges(vars: Record<string, VariableState> | undefined) {
  if (!vars) return null;
  const active = Object.entries(vars).filter(([, v]) => isVarStateActive(v));
  if (active.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
      {active.map(([name, v]) => (
        <span key={name} className="badge badge-purple">
          {`${name}: ${formatVarStateSummary(v)}`}
        </span>
      ))}
    </div>
  );
}

export const PlayAdventure: React.FC<PlayAdventureProps> = ({
  scenario,
  partyGold,
  inventory,
  logs = [],
  initialSave,
  onAwardLoot,
  onConsumeItem,
  onRestoreState,
  onLog,
  onExitToStudio,
}) => {
  const maps =
    scenario.maps && scenario.maps.length > 0
      ? scenario.maps
      : scenario.map
      ? [scenario.map]
      : [];

  const [currentMapId, setCurrentMapId] = useState<string>(initialSave?.currentMapId ?? maps[0]?.id ?? '');
  const activeMap = maps.find((m) => m.id === currentMapId) ?? maps[0];

  const [heroes, setHeroes] = useState<CombatantState[]>(() => initialSave?.heroes ?? buildHeroCombatants(scenario));
  const [globalVars, setGlobalVars] = useState<Record<string, VariableState>>(() =>
    initialSave?.globalVars ?? buildInitialGlobalVars(scenario.variables)
  );
  const [combatants, setCombatants] = useState<CombatantState[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [openedChestIds, setOpenedChestIds] = useState<string[]>(() => initialSave?.openedChestIds ?? []);
  const [resolvedEventIds, setResolvedEventIds] = useState<string[]>(() => initialSave?.resolvedEventIds ?? []);
  const [defeatedPlacementIds, setDefeatedPlacementIds] = useState<string[]>(() => initialSave?.defeatedPlacementIds ?? []);
  const [unlockedDoorIds, setUnlockedDoorIds] = useState<string[]>(() => initialSave?.unlockedDoorIds ?? []);
  const [activeCombatPlacementId, setActiveCombatPlacementId] = useState<string | null>(null);
  const [battleSubMenu, setBattleSubMenu] = useState<'skills' | 'items'>('skills');
  const [bagOpen, setBagOpen] = useState(false);
  const [equippedGear, setEquippedGear] = useState<Record<string, { weapon?: LootItem; armor?: LootItem }>>(
    () => initialSave?.equippedGear ?? {}
  );
  const [pendingBagItem, setPendingBagItem] = useState<AwardedItem | null>(null);
  const [pendingEquipItem, setPendingEquipItem] = useState<AwardedItem | null>(null);
  const [pendingTargetAction, setPendingTargetAction] = useState<
    | { kind: 'skill'; skill: Skill; targetSide: 'enemy' | 'ally' }
    | { kind: 'item'; awarded: AwardedItem; targetSide: 'enemy' | 'ally' }
    | null
  >(null);
  const [pendingConfirmSkill, setPendingConfirmSkill] = useState<Skill | null>(null);
  const [escapeBonusQueue, setEscapeBonusQueue] = useState<{
    enemyIds: string[];
    returnTurnIndex: number;
  } | null>(null);
  const [combatTransition, setCombatTransition] = useState<{
    variant: 'ambush' | 'danger' | 'normal';
    label?: 'AMBUSH!!' | 'DANGER!!';
    key: number;
  } | null>(null);
  const [combatEntryTag, setCombatEntryTag] = useState<'ambush' | 'danger' | null>(null);
  const [victoryResult, setVictoryResult] = useState<{
    totalXp: number;
    totalGold: number;
    droppedItems: AwardedItem[];
    heroSummaries: Array<{
      instanceId: string;
      name: string;
      prevLevel: number;
      newLevel: number;
      xp: number;
      xpNeeded: number;
      hpGain: number;
      atkGain: number;
      survived: boolean;
    }>;
  } | null>(null);
  const [exitFade, setExitFade] = useState<number | null>(null);
  const [showTouchControls, setShowTouchControls] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window)
  );
  const [statsCollapsed, setStatsCollapsed] = useState(false);
  const [notifCollapsed, setNotifCollapsed] = useState(false);
  const [hoveredCombatantId, setHoveredCombatantId] = useState<string | null>(null);
  const [battleAnim, setBattleAnim] = useState<{
    attackerId: string;
    targetId?: string;
    kind: SkillAttackType;
    phase: 'lunge' | 'impact' | 'return';
  } | null>(null);
  const [enemyAiPreview, setEnemyAiPreview] = useState<{
    skillId: string;
    targetId: string;
    step: 'start' | 'moving_skill' | 'clicking_skill' | 'moving_target' | 'clicking_target';
    cursorX: number;
    cursorY: number;
  } | null>(null);
  const [luckAnim, setLuckAnim] = useState<{
    actorName: string;
    skillName: string;
    events: LuckEvent[];
    phase: 'rolling' | 'settled';
  } | null>(null);
  const [floatingPopups, setFloatingPopups] = useState<
    Array<{ id: string; targetId: string; text: string; color: string }>
  >([]);
  const [swordSwing, setSwordSwing] = useState<{ facing: FacingDir; key: number } | null>(null);
  const lastSwingAtRef = useRef<number>(0);
  const battleContainerRef = useRef<HTMLDivElement>(null);
  const skillGridRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState({ w: 1280, h: 720 });
type FacingDir = 'N' | 'S' | 'E' | 'W';

const FACING_ARROW: Record<FacingDir, string> = {
  N: '▲',
  S: '▼',
  E: '▶',
  W: '◀',
};

const FACING_VEC: Record<FacingDir, [number, number]> = {
  N: [0, -1],
  S: [0, 1],
  E: [1, 0],
  W: [-1, 0],
};

function dirFromDelta(dx: number, dy: number, fallback: FacingDir = 'E'): FacingDir {
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'E' : 'W';
  return dy > 0 ? 'S' : 'N';
}

function isInSightCone(fx: number, fy: number, facing: FacingDir, tx: number, ty: number): boolean {
  const dx = tx - fx;
  const dy = ty - fy;
  const [vx, vy] = FACING_VEC[facing];
  const dot = dx * vx + dy * vy;
  const perp = Math.abs(dx * vy - dy * vx);
  return dot > 0 && perp <= dot;
}

function isBackstab(moveDx: number, moveDy: number, targetFacing: FacingDir): boolean {
  const [vx, vy] = FACING_VEC[targetFacing];
  return moveDx * vx + moveDy * vy > 0;
}

  const [ambushPrompt, setAmbushPrompt] = useState<{
    placement: MapPlacement;
    enemyName: string;
    enemyIds: string[];
    isAmbushable: boolean;
    prevPos: { x: number; y: number };
    encounterDirection?: 'player_behind' | 'enemy_behind' | 'front';
  } | null>(null);
  const [activeEvent, setActiveEvent] = useState<MapPlacement | null>(null);
  const [activeShop, setActiveShop] = useState<MapPlacement | null>(null);
  const [activeSavepoint, setActiveSavepoint] = useState<MapPlacement | null>(null);
  const vspInputRef = useRef<HTMLInputElement>(null);
  const [liveEnemies, setLiveEnemies] = useState<
    Array<{
      id: string;
      x: number;
      y: number;
      enemyIds: string[];
      label: string;
      ambushable: boolean;
      roamMode: 'stationary' | 'wander_chase';
      chasing: boolean;
      facing: FacingDir;
    }>
  >([]);
  const [playerFacing, setPlayerFacing] = useState<FacingDir>(initialSave?.playerFacing ?? 'E');
  const liveEnemiesRef = useRef(liveEnemies);
  const [rollOverlay, setRollOverlay] = useState<{
    kind: 'dice' | 'coin';
    title: string;
    rolling: boolean;
    value: string;
    subtitle: string;
    success: boolean;
    onContinue: () => void;
  } | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [partyPos, setPartyPos] = useState<{ x: number; y: number }>(() => {
    if (initialSave?.playerPos) return initialSave.playerPos;
    const heroPlc = activeMap?.placements.find((p) => p.kind === 'hero');
    return heroPlc ? { x: heroPlc.x, y: heroPlc.y } : { x: 1, y: 2 };
  });
  const partyPosRef = useRef(partyPos);
  const playerFacingRef = useRef(playerFacing);
  const keysHeldRef = useRef<Record<string, boolean>>({});
  const joystickVecRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joystickKnob, setJoystickKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastTrapTileRef = useRef<string | null>(null);
  const lastTerrainTouchRef = useRef<{ key: string; at: number } | null>(null);
  const enemyWanderRef = useRef<Record<string, { dx: number; dy: number; timer: number }>>({});
  const encounterCooldownRef = useRef<number>(0);
  const [muted, setMuted] = useState(() => audioEngine.isMuted());

  const playScriptSounds = (triggers?: Array<{ soundId: string; volume?: number }>) => {
    if (!triggers || triggers.length === 0) return;
    for (const s of triggers) {
      audioEngine.playSound(s.soundId, scenario.mediaPool ?? [], s.volume ?? 1);
    }
  };

  useEffect(() => {
    liveEnemiesRef.current = liveEnemies;
  }, [liveEnemies]);

  useEffect(() => {
    partyPosRef.current = partyPos;
  }, [partyPos]);

  useEffect(() => {
    playerFacingRef.current = playerFacing;
  }, [playerFacing]);

  const isBossEnemyIds = (enemyIds: string[]) =>
    enemyIds.some((id) => scenario.enemies.find((e) => e.id === id)?.tier === 'boss');

  const startCombatWithEnemyIds = (
    enemyIds: string[],
    reason: string,
    advantage: boolean | 'hero' | 'enemy' | 'none' = 'none',
    placementId?: string
  ) => {
    const advMode: 'hero' | 'enemy' | 'none' =
      advantage === true ? 'hero' : advantage === false ? 'none' : advantage;
    const firstStrike = advMode === 'hero';
    const enemyFirst = advMode === 'enemy';
    if (enemyIds.length === 0) return;
    if (placementId) setActiveCombatPlacementId(placementId);
    const placement = placementId ? activeMap?.placements.find((p) => p.id === placementId) : undefined;
    const spawnedEnemies: CombatantState[] = enemyIds
      .map((eid, idx): CombatantState | null => {
        const tmpl = scenario.enemies.find((e) => e.id === eid);
        if (!tmpl) return null;
        const slotSeq = placement?.enemySkillSequences?.[idx];
        return {
          instanceId: `enemy_${tmpl.id}_${idx}_${Date.now().toString(36)}`,
          sourceId: tmpl.id,
          kind: 'enemy',
          name: tmpl.name,
          level: tmpl.level ?? 1,
          maxHp: tmpl.maxHp,
          currentHp: tmpl.maxHp,
          maxSp: tmpl.maxSp ?? 100,
          currentSp: tmpl.maxSp ?? 100,
          spRegen: tmpl.spRegen ?? 15,
          maxMana: tmpl.maxMana ?? 50,
          currentMana: tmpl.maxMana ?? 50,
          shield: 0,
          ac: tmpl.ac,
          initiative: rollDice(20, 1, tmpl.initiativeBonus).total,
          buffs: [],
          skills: tmpl.combatSkills,
          skillSequence: slotSeq && slotSeq.length > 0 ? slotSeq : undefined,
          skillSeqIndex: 0,
          onTurnStart: tmpl.onTurnStart,
          onTurnEnd: tmpl.onTurnEnd,
          onCombatStart: tmpl.onCombatStart,
          onCombatEnd: tmpl.onCombatEnd,
          localVars: buildInitialLocalVars(scenario.variables),
        };
      })
      .filter((x): x is CombatantState => x !== null);

    if (spawnedEnemies.length === 0) return;

    const preparedHeroes = heroes.map((h) => {
      const freshInit = rollDice(20, 1, h.level ?? 1).total;
      return {
        ...h,
        initiative: firstStrike ? freshInit + 100 : freshInit,
        shield: firstStrike ? h.shield + 3 : h.shield,
      };
    });

    const turnMode = scenario.rules?.turnOrderMode ?? 'initiative';
    let all = firstStrike
      ? [...preparedHeroes, ...spawnedEnemies].sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'character' ? -1 : 1;
          return b.initiative - a.initiative;
        })
      : enemyFirst
      ? [...preparedHeroes, ...spawnedEnemies].sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'enemy' ? -1 : 1;
          return b.initiative - a.initiative;
        })
      : turnMode === 'fixed'
      ? [...preparedHeroes, ...spawnedEnemies]
      : turnMode === 'level'
      ? [...preparedHeroes, ...spawnedEnemies].sort((a, b) => (b.level ?? 1) - (a.level ?? 1))
      : [...preparedHeroes, ...spawnedEnemies].sort((a, b) => b.initiative - a.initiative);
    let curGlobal = globalVars;
    const combatStartLogs: string[] = [];

    for (const unit of all) {
      const startHooks = [
        ...(unit.onCombatStart ?? []),
        ...(scenario.globalCombatStart ?? []),
      ];
      if (startHooks.length > 0 && unit.currentHp > 0) {
        const res = executeEffectBlocks(startHooks, unit.instanceId, undefined, all, Math.random, curGlobal);
        all = res.updatedCombatants;
        curGlobal = res.updatedGlobalVars;
        combatStartLogs.push(...res.logs);
      }
    }

    setCombatants(all);
    setGlobalVars(curGlobal);
    setHeroes(all.filter((c) => c.kind === 'character'));
    const firstAlive = all.findIndex((c) => c.currentHp > 0);
    setTurnIndex(firstAlive >= 0 ? firstAlive : 0);
    setSelectedTargetId(spawnedEnemies[0].instanceId);
    setBattleSubMenu('skills');
    setPendingTargetAction(null);
    setPendingConfirmSkill(null);
    setEscapeBonusQueue(null);
    setVictoryResult(null);
    setCombatEntryTag(advMode === 'hero' ? 'ambush' : advMode === 'enemy' ? 'danger' : null);
    onLog({
      category: 'system',
      title: `${firstStrike ? 'AMBUSH! First Strike: ' : 'Combat Started: '}${reason}`,
      details: [...spawnedEnemies.map((e) => `${e.name} (${e.maxHp} HP)`), ...combatStartLogs],
    });
  };

  const launchCombatWithTransition = (
    enemyIds: string[],
    reason: string,
    advantage: 'hero' | 'enemy' | 'none' = 'none',
    placementId?: string,
    showCallout: boolean = true
  ) => {
    if (combatTransition) return;
    const boss = isBossEnemyIds(enemyIds);
    const variant: 'ambush' | 'danger' | 'normal' =
      !boss && showCallout && advantage === 'hero'
        ? 'ambush'
        : !boss && showCallout && advantage === 'enemy'
        ? 'danger'
        : 'normal';
    const label: 'AMBUSH!!' | 'DANGER!!' | undefined =
      variant === 'ambush' ? 'AMBUSH!!' : variant === 'danger' ? 'DANGER!!' : undefined;
    setCombatTransition({ variant, label, key: Date.now() });
    setTimeout(() => {
      startCombatWithEnemyIds(enemyIds, reason, advantage, placementId);
    }, 460);
    setTimeout(() => {
      setCombatTransition(null);
    }, 950);
  };

  // Clear combat & initialize live roaming/spawned enemies when switching map areas
  useEffect(() => {
    setCombatants([]);
    setTurnIndex(0);
    setActiveCombatPlacementId(null);
    setActiveShop(null);
    setActiveSavepoint(null);

    const map = activeMap;
    if (!map) {
      setLiveEnemies([]);
      return;
    }

    const heroPlc = map.placements.find((p) => p.kind === 'hero');
    const safeOrigin = heroPlc ? { x: heroPlc.x, y: heroPlc.y } : partyPos;

    const nextLive: Array<{
      id: string;
      x: number;
      y: number;
      enemyIds: string[];
      label: string;
      ambushable: boolean;
      roamMode: 'stationary' | 'wander_chase';
      chasing: boolean;
      facing: FacingDir;
    }> = [];

    for (const p of map.placements) {
      if (p.kind === 'enemy' && !defeatedPlacementIds.includes(p.id)) {
        const eIds = p.enemyIds && p.enemyIds.length > 0 ? p.enemyIds : p.refId ? [p.refId] : [];
        if (eIds.length === 0) continue;
        const tmpl = scenario.enemies.find((e) => e.id === eIds[0]);
        const isAmb = p.ambushable !== undefined ? p.ambushable : tmpl?.encounterBehavior !== 'direct_fight';
        const roam = p.roamMode ?? (isAmb ? 'wander_chase' : 'stationary');
        const dirs: FacingDir[] = ['N', 'S', 'E', 'W'];
        nextLive.push({
          id: p.id,
          x: p.x,
          y: p.y,
          enemyIds: eIds,
          label: p.label && p.label !== 'Enemy' ? p.label : tmpl?.name ?? 'Enemy',
          ambushable: isAmb,
          roamMode: roam,
          chasing: false,
          facing: dirs[Math.floor(Math.random() * dirs.length)],
        });
      } else if (p.kind === 'spawn_zone') {
        const pool = p.enemyIds && p.enemyIds.length > 0 ? p.enemyIds : p.refId ? [p.refId] : [];
        if (pool.length === 0) continue;
        const count = p.spawnCount ?? 2;
        const radius = p.spawnRadius ?? 6;
        const minDist = p.minPlayerDist ?? 5;
        const candidates: Array<{ x: number; y: number }> = [];
        for (let yy = Math.max(1, p.y - radius); yy <= Math.min(map.height - 2, p.y + radius); yy++) {
          for (let xx = Math.max(1, p.x - radius); xx <= Math.min(map.width - 2, p.x + radius); xx++) {
            const tile = map.tiles[yy * map.width + xx];
            if (tile === 'wall' || tile === 'water') continue;
            const distToPlayer = Math.abs(xx - safeOrigin.x) + Math.abs(yy - safeOrigin.y);
            if (distToPlayer < minDist) continue;
            const hasBlockingToken = map.placements.some(
              (pl) => pl.x === xx && pl.y === yy && (pl.kind === 'door' || pl.kind === 'portal' || pl.kind === 'shop')
            );
            if (!hasBlockingToken) candidates.push({ x: xx, y: yy });
          }
        }
        for (let i = 0; i < count && candidates.length > 0; i++) {
          const spawnId = `${p.id}_sp_${i}`;
          if (defeatedPlacementIds.includes(spawnId)) continue;
          const pickIdx = Math.floor(Math.random() * candidates.length);
          const cell = candidates.splice(pickIdx, 1)[0];
          const eid = pool[i % pool.length];
          const tmpl = scenario.enemies.find((e) => e.id === eid);
          const dirs: FacingDir[] = ['N', 'S', 'E', 'W'];
          nextLive.push({
            id: spawnId,
            x: cell.x,
            y: cell.y,
            enemyIds: [eid],
            label: tmpl?.name ?? 'Roaming Foe',
            ambushable: tmpl?.encounterBehavior !== 'direct_fight',
            roamMode: 'wander_chase',
            chasing: false,
            facing: dirs[Math.floor(Math.random() * dirs.length)],
          });
        }
      }
    }
    setLiveEnemies(nextLive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMapId, scenario.meta.id]);

  const livingEnemies = combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
  const livingHeroes =
    combatants.length > 0
      ? combatants.filter((c) => c.kind === 'character' && c.currentHp > 0)
      : heroes.filter((h) => h.currentHp > 0);

  const inCombat = combatants.length > 0 && livingEnemies.length > 0 && livingHeroes.length > 0;
  const isVictory = combatants.length > 0 && livingEnemies.length === 0;
  const isDefeat = livingHeroes.length === 0;

  useEffect(() => {
    const bgmId = inCombat ? (scenario.rules?.battleBgmId ?? 'bgm_battle') : activeMap?.bgmId;
    audioEngine.startBgm(bgmId, scenario.mediaPool ?? []);
  }, [inCombat, activeMap?.bgmId, scenario.rules?.battleBgmId, scenario.mediaPool]);

  useEffect(() => {
    return () => audioEngine.stopBgm();
  }, []);

  useEffect(() => {
    if (isVictory && !victoryResult) {
      audioEngine.playSound('sfx_victory', scenario.mediaPool ?? []);
      if (activeCombatPlacementId) {
        setDefeatedPlacementIds((prev) =>
          prev.includes(activeCombatPlacementId) ? prev : [...prev, activeCombatPlacementId]
        );
        setActiveCombatPlacementId(null);
      }

      // Run On Combat End hooks for surviving heroes
      let curCombatants = combatants;
      let curGlobal = globalVars;
      const endLogs: string[] = [];
      for (const unit of curCombatants.filter((c) => c.kind === 'character' && c.currentHp > 0)) {
        const hooks = [...(unit.onCombatEnd ?? []), ...(scenario.globalCombatEnd ?? [])];
        if (hooks.length > 0) {
          const res = executeEffectBlocks(hooks, unit.instanceId, undefined, curCombatants, Math.random, curGlobal);
          curCombatants = res.updatedCombatants;
          curGlobal = res.updatedGlobalVars;
          endLogs.push(...res.logs);
        }
      }

      // Roll Enemy XP, Gold, and Loot Drops
      const defeatedEnemies = curCombatants.filter((c) => c.kind === 'enemy');
      let totalXp = 0;
      let totalGold = 0;
      const droppedItems: AwardedItem[] = [];
      for (const foe of defeatedEnemies) {
        const tmpl = scenario.enemies.find((e) => e.id === foe.sourceId);
        if (!tmpl) continue;
        totalXp += tmpl.xpReward ?? (tmpl.level ?? 1) * 25;
        totalGold += tmpl.goldReward ?? (tmpl.level ?? 1) * 10;
        for (const drop of tmpl.lootDrops ?? []) {
          if (Math.random() * 100 <= drop.dropChance) {
            const qty = randomInt(drop.quantityMin || 1, Math.max(drop.quantityMin || 1, drop.quantityMax || 1));
            droppedItems.push({ item: drop, quantity: qty });
          }
        }
      }

      if (totalGold > 0 || droppedItems.length > 0) {
        onAwardLoot(totalGold, droppedItems);
      }

      // Apply XP & Level-Up scaling to heroes
      const xpFormula = scenario.rules?.xpToNextLevelFormula ?? 'level * 100';
      const hpFormula = scenario.rules?.hpPerLevelFormula ?? '8';
      const dmgFormula = scenario.rules?.dmgPerLevelFormula ?? 'level * 2';
      const levelUpMsgs: string[] = [];
      const heroSummaries: Array<{
        instanceId: string;
        name: string;
        prevLevel: number;
        newLevel: number;
        xp: number;
        xpNeeded: number;
        hpGain: number;
        atkGain: number;
        survived: boolean;
      }> = [];

      curCombatants = curCombatants.map((unit) => {
        if (unit.kind !== 'character') return unit;
        const prevLevel = unit.level ?? 1;
        if (unit.currentHp <= 0) {
          const neededDead = Math.max(1, evalLevelFormula(xpFormula, prevLevel, prevLevel * 100));
          heroSummaries.push({
            instanceId: unit.instanceId,
            name: unit.name,
            prevLevel,
            newLevel: prevLevel,
            xp: unit.xp ?? 0,
            xpNeeded: neededDead,
            hpGain: 0,
            atkGain: 0,
            survived: false,
          });
          return unit;
        }
        let lvl = prevLevel;
        let xp = (unit.xp ?? 0) + totalXp;
        let maxHp = unit.maxHp;
        let curHp = unit.currentHp;
        let totalHpGain = 0;
        const weaponAtk = equippedGear[unit.sourceId]?.weapon?.atkBonus ?? 0;
        const prevAtk = unit.atkBonus ?? evalLevelFormula(dmgFormula, prevLevel, prevLevel * 2) + weaponAtk;
        let needed = Math.max(1, evalLevelFormula(xpFormula, lvl, lvl * 100));
        while (xp >= needed) {
          xp -= needed;
          lvl += 1;
          const hpGain = evalLevelFormula(hpFormula, lvl, 8);
          maxHp += hpGain;
          curHp += hpGain;
          totalHpGain += hpGain;
          levelUpMsgs.push(`${unit.name} reached Lv.${lvl}! (+${hpGain} Max HP)`);
          needed = Math.max(1, evalLevelFormula(xpFormula, lvl, lvl * 100));
        }
        const atkBonus = evalLevelFormula(dmgFormula, lvl, lvl * 2) + weaponAtk;
        heroSummaries.push({
          instanceId: unit.instanceId,
          name: unit.name,
          prevLevel,
          newLevel: lvl,
          xp,
          xpNeeded: needed,
          hpGain: totalHpGain,
          atkGain: Math.max(0, atkBonus - prevAtk),
          survived: true,
        });
        return { ...unit, level: lvl, xp, maxHp, currentHp: curHp, atkBonus };
      });

      setCombatants(curCombatants);
      setGlobalVars(curGlobal);
      setHeroes(curCombatants.filter((c) => c.kind === 'character'));
      setVictoryResult({
        totalXp,
        totalGold,
        droppedItems,
        heroSummaries,
      });

      const rewardParts: string[] = [];
      if (totalXp > 0) rewardParts.push(`+${totalXp} XP`);
      if (totalGold > 0) rewardParts.push(`+${totalGold}g`);
      if (droppedItems.length > 0) {
        rewardParts.push(droppedItems.map((d) => `+${d.quantity}x ${d.item.name}`).join(', '));
      }
      if (levelUpMsgs.length > 0) rewardParts.push(...levelUpMsgs);

      if (rewardParts.length > 0 || endLogs.length > 0) {
        setBanner(`Victory! ${rewardParts.join(' • ')}`);
        onLog({
          category: 'loot_chest',
          title: 'Victory Rewards',
          details: [...rewardParts, ...endLogs],
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVictory, activeCombatPlacementId, victoryResult]);

  const handleCloseVictoryResult = () => {
    if (exitFade) return;
    setExitFade(Date.now());
    setTimeout(() => {
      setVictoryResult(null);
      setCombatants([]);
      setPendingTargetAction(null);
      setPendingConfirmSkill(null);
      setEscapeBonusQueue(null);
    }, 280);
    setTimeout(() => {
      setExitFade(null);
    }, 620);
  };

  const bonusEnemyId = escapeBonusQueue?.enemyIds[0];
  const activeActor = bonusEnemyId
    ? combatants.find((c) => c.instanceId === bonusEnemyId) ?? combatants[turnIndex]
    : combatants[turnIndex];

  const runLifecycleAndAdvance = (
    endingActor: CombatantState,
    baseCombatants: CombatantState[],
    baseGlobalVars: Record<string, VariableState>
  ) => {
    let curCombatants = baseCombatants;
    let curGlobal = baseGlobalVars;
    const hookLogs: string[] = [];

    // 1. Run Turn End hooks for endingActor
    const endBlocks = [
      ...(endingActor.onTurnEnd ?? []),
      ...(scenario.globalTurnEnd ?? []),
    ];
    if (endBlocks.length > 0 && endingActor.currentHp > 0) {
      const endRes = executeEffectBlocks(
        endBlocks,
        endingActor.instanceId,
        undefined,
        curCombatants,
        Math.random,
        curGlobal
      );
      curCombatants = endRes.updatedCombatants;
      curGlobal = endRes.updatedGlobalVars;
      hookLogs.push(...endRes.logs);
    }

    // If we are in a failed-escape bonus enemy turn queue, step through living bonus enemies first
    if (escapeBonusQueue && escapeBonusQueue.enemyIds.length > 0) {
      const remaining = escapeBonusQueue.enemyIds
        .slice(1)
        .filter((eid) => curCombatants.some((c) => c.instanceId === eid && c.currentHp > 0));
      if (remaining.length > 0) {
        setEscapeBonusQueue({ ...escapeBonusQueue, enemyIds: remaining });
        if (hookLogs.length > 0) {
          onLog({
            category: 'system',
            title: `Bonus Turn Hooks (${endingActor.name})`,
            details: hookLogs,
          });
        }
        setCombatants(curCombatants);
        setGlobalVars(curGlobal);
        setHeroes(curCombatants.filter((c) => c.kind === 'character'));
        return;
      }
      // Bonus enemy turns finished -> return to the current Hero (or next living unit if that Hero fell)
      const retIdx = escapeBonusQueue.returnTurnIndex;
      setEscapeBonusQueue(null);
      let resolvedIdx = retIdx;
      if (!curCombatants[resolvedIdx] || curCombatants[resolvedIdx].currentHp <= 0) {
        for (let step = 1; step <= curCombatants.length; step++) {
          const cand = (retIdx + step) % curCombatants.length;
          if (curCombatants[cand] && curCombatants[cand].currentHp > 0) {
            resolvedIdx = cand;
            break;
          }
        }
      }
      if (hookLogs.length > 0) {
        onLog({
          category: 'system',
          title: `Bonus Turns Complete -> ${curCombatants[resolvedIdx]?.name ?? ''}`,
          details: hookLogs,
        });
      }
      setCombatants(curCombatants);
      setGlobalVars(curGlobal);
      setHeroes(curCombatants.filter((c) => c.kind === 'character'));
      setTurnIndex(resolvedIdx);
      return;
    }

    // Find next living combatant (skipping any whose skipTurns > 0)
    let nextIdx = turnIndex;
    for (let step = 1; step <= curCombatants.length * 2; step++) {
      const cand = (turnIndex + step) % curCombatants.length;
      const candUnit = curCombatants[cand];
      if (!candUnit || candUnit.currentHp <= 0) continue;
      if ((candUnit.skipTurns ?? 0) > 0) {
        curCombatants = curCombatants.map((c, i) =>
          i === cand ? { ...c, skipTurns: Math.max(0, (c.skipTurns ?? 1) - 1) } : c
        );
        hookLogs.push(`⏭️ ${candUnit.name}'s turn was skipped!`);
        continue;
      }
      nextIdx = cand;
      break;
    }

    const nextActor = curCombatants[nextIdx];
    if (nextActor && nextActor.currentHp > 0) {
      const startBlocks = [
        ...(nextActor.onTurnStart ?? []),
        ...(scenario.globalTurnStart ?? []),
      ];
      if (startBlocks.length > 0) {
        const startRes = executeEffectBlocks(
          startBlocks,
          nextActor.instanceId,
          undefined,
          curCombatants,
          Math.random,
          curGlobal
        );
        curCombatants = startRes.updatedCombatants;
        curGlobal = startRes.updatedGlobalVars;
        hookLogs.push(...startRes.logs);
      }
    }

    if (hookLogs.length > 0) {
      onLog({
        category: 'system',
        title: `Turn Hooks (${endingActor.name} -> ${nextActor?.name ?? ''})`,
        details: hookLogs,
      });
    }

    setCombatants(curCombatants);
    setGlobalVars(curGlobal);
    setHeroes(curCombatants.filter((c) => c.kind === 'character'));
    setTurnIndex(nextIdx);
  };

  // Track fullscreen viewport dimensions for smooth player-centered camera
  useEffect(() => {
    const updateSize = () => {
      if (viewportRef.current) {
        setViewportSize({
          w: viewportRef.current.clientWidth || window.innerWidth,
          h: viewportRef.current.clientHeight || window.innerHeight,
        });
      } else {
        setViewportSize({ w: window.innerWidth, h: window.innerHeight });
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const playSkillAnimation = (
    attackerId: string,
    targetId: string | undefined,
    attackType: SkillAttackType,
    onImpact: () => void
  ) => {
    if (attackType === 'support') {
      setBattleAnim({ attackerId, targetId, kind: 'support', phase: 'impact' });
      onImpact();
      setTimeout(() => setBattleAnim(null), 260);
      return;
    }
    setBattleAnim({ attackerId, targetId, kind: attackType, phase: 'lunge' });
    setTimeout(() => {
      setBattleAnim({ attackerId, targetId, kind: attackType, phase: 'impact' });
      onImpact();
      setTimeout(() => {
        if (attackType === 'melee') {
          setBattleAnim({ attackerId, targetId, kind: 'melee', phase: 'return' });
          setTimeout(() => setBattleAnim(null), 180);
        } else {
          setBattleAnim(null);
        }
      }, 180);
    }, 220);
  };

  const spawnPopupsFromDiff = (before: CombatantState[], after: CombatantState[]) => {
    const nextPopups: Array<{ id: string; targetId: string; text: string; color: string }> = [];
    for (const a of after) {
      const b = before.find((x) => x.instanceId === a.instanceId);
      if (!b) continue;
      const hpDiff = a.currentHp - b.currentHp;
      const shdDiff = a.shield - b.shield;
      if (hpDiff < 0) {
        nextPopups.push({
          id: `pop_${a.instanceId}_hp_${Date.now()}_${Math.random()}`,
          targetId: a.instanceId,
          text: `${hpDiff} HP`,
          color: '#fca5a5',
        });
      } else if (hpDiff > 0) {
        nextPopups.push({
          id: `pop_${a.instanceId}_heal_${Date.now()}_${Math.random()}`,
          targetId: a.instanceId,
          text: `+${hpDiff} HP`,
          color: '#86efac',
        });
      }
      if (shdDiff > 0) {
        nextPopups.push({
          id: `pop_${a.instanceId}_shd_${Date.now()}_${Math.random()}`,
          targetId: a.instanceId,
          text: `+${shdDiff} SHD`,
          color: '#7dd3fc',
        });
      }
    }
    if (nextPopups.length > 0) {
      setFloatingPopups((prev) => [...prev, ...nextPopups]);
      setTimeout(() => {
        const ids = new Set(nextPopups.map((p) => p.id));
        setFloatingPopups((prev) => prev.filter((p) => !ids.has(p.id)));
      }, 950);
    }
  };

  const isBusyAnimating = Boolean(battleAnim) || Boolean(luckAnim);

  // Auto-AI for Enemy Turns (Skill Sequence + Smart AI + Two-Step Cursor Animation)
  useEffect(() => {
    if (!inCombat || !activeActor || activeActor.kind !== 'enemy' || activeActor.currentHp <= 0 || isBusyAnimating) {
      return;
    }

    const aliveHeroes = combatants.filter((c) => c.kind === 'character' && c.currentHp > 0);
    if (aliveHeroes.length === 0) return;

    // Fallback if an enemy has no skills defined
    if (activeActor.skills.length === 0) {
      const t = setTimeout(() => {
        setBanner(`${activeActor.name} hesitates and passes the turn.`);
        runLifecycleAndAdvance(activeActor, combatants, globalVars);
      }, 450);
      return () => clearTimeout(t);
    }

    const aliveEnemies = combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
    const curSp = activeActor.currentSp ?? 100;
    const curMana = activeActor.currentMana ?? 50;
    const isAffordable = (s: Skill) => curSp >= (s.spCost ?? 0) && curMana >= (s.manaCost ?? 0);

    // 1) Try configured Skill Sequence (looping, skipping unaffordable steps)
    let chosenSkill: Skill | undefined;
    let chosenRule: EnemyTargetRule = 'auto';
    let nextSeqIndex: number | undefined;

    const seq = activeActor.skillSequence;
    if (seq && seq.length > 0) {
      const startIdx = (activeActor.skillSeqIndex ?? 0) % seq.length;
      for (let offset = 0; offset < seq.length; offset++) {
        const idx = (startIdx + offset) % seq.length;
        const step = seq[idx];
        const sk = activeActor.skills.find((s) => s.id === step.skillId);
        if (sk && isAffordable(sk)) {
          chosenSkill = sk;
          chosenRule = step.targetRule ?? 'auto';
          nextSeqIndex = (idx + 1) % seq.length;
          break;
        }
      }
    }

    // 2) Priority-based Smart AI fallback (if no sequence or no sequence skill usable)
    if (!chosenSkill) {
      const affordableSkills = activeActor.skills.filter(isAffordable);
      const pool = affordableSkills.length > 0 ? affordableSkills : activeActor.skills;

      const lowAlly = aliveEnemies.find((c) => c.currentHp < c.maxHp * 0.6);
      const healOrShieldSkill = pool.find((s) =>
        s.blocks.some((b) => b.type === 'heal' || b.type === 'shield')
      );
      const buffSkill = pool.find((s) =>
        s.blocks.some((b) => b.type === 'buff' || b.type === 'shield')
      );
      const hasUnbuffedAlly = aliveEnemies.some((c) => c.buffs.length === 0 || c.shield === 0);
      const attackSkills = pool.filter(
        (s) =>
          s.target === 'single_enemy' ||
          s.target === 'random_enemy' ||
          s.target === 'all_enemies' ||
          s.blocks.some((b) => b.type === 'damage' || b.type === 'var_damage')
      );

      if (lowAlly && healOrShieldSkill) {
        chosenSkill = healOrShieldSkill;
      } else if (buffSkill && hasUnbuffedAlly && Math.random() < 0.3) {
        chosenSkill = buffSkill;
      } else if (attackSkills.length > 0) {
        chosenSkill = attackSkills[Math.floor(Math.random() * attackSkills.length)];
      } else {
        chosenSkill = pool[Math.floor(Math.random() * pool.length)];
      }
    }

    // 3) Smart Target Selection (respects skill.target + optional per-step targetRule)
    const pickEnemyTarget = (skill: Skill, rule: EnemyTargetRule): CombatantState => {
      const isAllySkill =
        skill.target === 'self' ||
        skill.target === 'single_ally' ||
        skill.target === 'random_ally' ||
        skill.target === 'all_allies';

      if (skill.target === 'self') return activeActor;

      if (isAllySkill) {
        if (rule === 'self') return activeActor;
        if (rule === 'random') {
          return aliveEnemies[Math.floor(Math.random() * aliveEnemies.length)] ?? activeActor;
        }
        if (rule === 'unbuffed_ally') {
          return aliveEnemies.find((c) => c.buffs.length === 0) ?? activeActor;
        }
        if (rule === 'lowest_hp_ally' || rule === 'lowest_hp') {
          return [...aliveEnemies].sort((a, b) => a.currentHp / a.maxHp - b.currentHp / b.maxHp)[0] ?? activeActor;
        }
        if (rule === 'highest_hp') {
          return [...aliveEnemies].sort((a, b) => b.currentHp - a.currentHp)[0] ?? activeActor;
        }
        // Auto smart ally targeting
        const hasHealOrShield = skill.blocks.some((b) => b.type === 'heal' || b.type === 'shield');
        if (hasHealOrShield) {
          return [...aliveEnemies].sort((a, b) => a.currentHp / a.maxHp - b.currentHp / b.maxHp)[0] ?? activeActor;
        }
        return aliveEnemies.find((c) => c.buffs.length === 0) ?? activeActor;
      }

      // Hero-targeting skill
      if (rule === 'random') {
        return aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)];
      }
      if (rule === 'highest_hp') {
        return [...aliveHeroes].sort((a, b) => b.currentHp - a.currentHp)[0];
      }
      // 'auto' or 'lowest_hp' -> focus lowest HP% hero
      return [...aliveHeroes].sort((a, b) => {
        const pctDiff = a.currentHp / a.maxHp - b.currentHp / b.maxHp;
        return pctDiff !== 0 ? pctDiff : a.currentHp - b.currentHp;
      })[0];
    };

    const target = pickEnemyTarget(chosenSkill, chosenRule);
    const isAllyTargeted = target.kind === 'enemy';
    const rawAtkType: SkillAttackType =
      chosenSkill.attackType ??
      (chosenSkill.target === 'single_enemy' || chosenSkill.target === 'random_enemy' || chosenSkill.target === 'all_enemies'
        ? 'melee'
        : 'support');
    const atkType: SkillAttackType = isAllyTargeted ? 'support' : rawAtkType;

    const getRelCenter = (el: HTMLElement | null, fallbackX: number, fallbackY: number) => {
      const container = battleContainerRef.current;
      if (!el || !container) return { x: fallbackX, y: fallbackY };
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      return {
        x: eRect.left - cRect.left + eRect.width * 0.55,
        y: eRect.top - cRect.top + eRect.height * 0.52,
      };
    };

    const gridEl = skillGridRef.current;
    const startPos = getRelCenter(gridEl, 40, 420);

    setBanner(`${activeActor.name} is choosing an action...`);
    setEnemyAiPreview({
      skillId: chosenSkill.id,
      targetId: target.instanceId,
      step: 'start',
      cursorX: startPos.x,
      cursorY: startPos.y,
    });

    const tMoveSkill = setTimeout(() => {
      const btn = skillGridRef.current?.querySelector(`[data-skill-id="${chosenSkill.id}"]`) as HTMLElement | null;
      const pos = getRelCenter(btn, startPos.x + 80, startPos.y);
      setEnemyAiPreview({
        skillId: chosenSkill.id,
        targetId: target.instanceId,
        step: 'moving_skill',
        cursorX: pos.x,
        cursorY: pos.y,
      });
    }, 100);

    const tClickSkill = setTimeout(() => {
      setEnemyAiPreview((prev) => (prev ? { ...prev, step: 'clicking_skill' } : null));
    }, 520);

    const tMoveTarget = setTimeout(() => {
      setBanner(
        isAllyTargeted
          ? `${activeActor.name} targets ${target.instanceId === activeActor.instanceId ? 'self' : target.name} with "${chosenSkill.name}"...`
          : `${activeActor.name} targets ${target.name} with "${chosenSkill.name}"...`
      );
      const tokenEl = battleContainerRef.current?.querySelector(
        `[data-combatant-id="${target.instanceId}"]`
      ) as HTMLElement | null;
      const pos = getRelCenter(tokenEl, isAllyTargeted ? 720 : 220, 220);
      setEnemyAiPreview((prev) =>
        prev
          ? {
              ...prev,
              step: 'moving_target',
              cursorX: pos.x,
              cursorY: pos.y,
            }
          : null
      );
    }, 760);

    const tClickTarget = setTimeout(() => {
      setEnemyAiPreview((prev) => (prev ? { ...prev, step: 'clicking_target' } : null));
    }, 1200);

    const tExecute = setTimeout(() => {
      setEnemyAiPreview(null);
      const spCost = chosenSkill.spCost ?? 0;
      const manaCost = chosenSkill.manaCost ?? 0;
      const withSpent = combatants.map((c) =>
        c.instanceId === activeActor.instanceId
          ? {
              ...c,
              currentSp: Math.max(0, (c.currentSp ?? 100) - spCost),
              currentMana: Math.max(0, (c.currentMana ?? 50) - manaCost),
              ...(nextSeqIndex !== undefined ? { skillSeqIndex: nextSeqIndex } : {}),
            }
          : c
      );
      const res = executeEffectBlocks(
        chosenSkill.blocks,
        activeActor.instanceId,
        target.instanceId,
        withSpent,
        Math.random,
        globalVars,
        inventory
      );

      const finishEnemySkill = () => {
        playSkillAnimation(activeActor.instanceId, target.instanceId, atkType, () => {
          playScriptSounds(res.soundTriggers);
          spawnPopupsFromDiff(combatants, res.updatedCombatants);
          const summary = res.logs[0] ?? 'Executed.';
          setBanner(`${activeActor.name} used "${chosenSkill.name}" → ${summary}`);
          onLog({
            category: 'auto_skill',
            title: `[Enemy] ${activeActor.name} used "${chosenSkill.name}" (${target.name})`,
            details: res.logs.length > 0 ? res.logs : ['Executed.'],
          });
          runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars);
        });
      };

      if (res.luckEvents && res.luckEvents.length > 0) {
        playLuckAnimation(activeActor.name, chosenSkill.name, res.luckEvents, finishEnemySkill);
      } else {
        finishEnemySkill();
      }
    }, 1450);

    return () => {
      clearTimeout(tMoveSkill);
      clearTimeout(tClickSkill);
      clearTimeout(tMoveTarget);
      clearTimeout(tClickTarget);
      clearTimeout(tExecute);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCombat, turnIndex, activeActor?.instanceId, isBusyAnimating]);

  const playLuckAnimation = (
    actorName: string,
    skillName: string,
    events: LuckEvent[],
    onDone: () => void
  ) => {
    const hasCoin = events.some((e) => e.kind === 'coin');
    const hasDice = events.some((e) => e.kind === 'dice');
    if (hasCoin) audioEngine.playSound('sfx_coin', scenario.mediaPool ?? []);
    if (hasDice) audioEngine.playSound('sfx_dice', scenario.mediaPool ?? []);
    setLuckAnim({ actorName, skillName, events, phase: 'rolling' });
    setTimeout(() => {
      setLuckAnim((prev) => (prev ? { ...prev, phase: 'settled' } : null));
      setTimeout(() => {
        setLuckAnim(null);
        onDone();
      }, 500);
    }, 520);
  };

  const executeHeroSkillOnTarget = (skill: Skill, explicitTargetId?: string) => {
    if (!activeActor || activeActor.kind !== 'character' || battleAnim || luckAnim) return;
    const cost = skill.spCost ?? 0;
    const mCost = skill.manaCost ?? 0;
    const curSp = activeActor.currentSp ?? 100;
    const curMana = activeActor.currentMana ?? 50;
    if (curSp < cost) {
      setBanner(`Not enough Sanity (SP) for ${skill.name}! (Need ${cost} SP)`);
      return;
    }
    if (curMana < mCost) {
      setBanner(`Not enough Mana for ${skill.name}! (Need ${mCost} Mana)`);
      return;
    }

    setPendingTargetAction(null);
    setPendingConfirmSkill(null);
    const target =
      (explicitTargetId ? combatants.find((c) => c.instanceId === explicitTargetId) : undefined) ??
      (skill.target === 'random_enemy'
        ? livingEnemies[Math.floor(Math.random() * livingEnemies.length)]
        : skill.target === 'random_ally'
        ? livingHeroes[Math.floor(Math.random() * livingHeroes.length)]
        : skill.target === 'self'
        ? activeActor
        : combatants.find((c) => c.instanceId === selectedTargetId && c.currentHp > 0) ?? livingEnemies[0]);

    const atkType: SkillAttackType =
      skill.attackType ??
      (skill.target === 'single_enemy' || skill.target === 'random_enemy' || skill.target === 'all_enemies'
        ? 'melee'
        : 'support');

    const withSpSpent = combatants.map((c) =>
      c.instanceId === activeActor.instanceId
        ? {
            ...c,
            currentSp: Math.max(0, (c.currentSp ?? 100) - cost),
            currentMana: Math.max(0, (c.currentMana ?? 50) - mCost),
          }
        : c
    );
    const res = executeEffectBlocks(
      skill.blocks,
      activeActor.instanceId,
      target?.instanceId,
      withSpSpent,
      Math.random,
      globalVars,
      inventory
    );

    const finishHeroSkill = () => {
      playSkillAnimation(activeActor.instanceId, target?.instanceId, atkType, () => {
        audioEngine.playSound(atkType === 'magic' || atkType === 'support' ? 'sfx_magic' : 'sfx_hit', scenario.mediaPool ?? []);
        playScriptSounds(res.soundTriggers);
        spawnPopupsFromDiff(combatants, res.updatedCombatants);
        if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
        const summary = res.logs[0] ?? 'Executed.';
        setBanner(`${activeActor.name} used "${skill.name}" → ${summary}`);
        onLog({
          category: 'auto_skill',
          title: `${activeActor.name} used "${skill.name}"`,
          details: res.logs.length > 0 ? res.logs : ['Executed.'],
        });
        runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars);
      });
    };

    if (res.luckEvents && res.luckEvents.length > 0) {
      playLuckAnimation(activeActor.name, skill.name, res.luckEvents, finishHeroSkill);
    } else {
      finishHeroSkill();
    }
  };

  const handleHeroSkill = (skill: Skill) => {
    if (!activeActor || activeActor.kind !== 'character' || battleAnim || luckAnim) return;
    const cost = skill.spCost ?? 0;
    const mCost = skill.manaCost ?? 0;
    const curSp = activeActor.currentSp ?? 100;
    const curMana = activeActor.currentMana ?? 50;
    if (curSp < cost) {
      setBanner(`Not enough Sanity (SP) for ${skill.name}! (Need ${cost} SP)`);
      return;
    }
    if (curMana < mCost) {
      setBanner(`Not enough Mana for ${skill.name}! (Need ${mCost} Mana)`);
      return;
    }
    if (skill.target === 'single_enemy') {
      setPendingConfirmSkill(null);
      setPendingTargetAction({ kind: 'skill', skill, targetSide: 'enemy' });
      setBanner(`Select an Enemy target for "${skill.name}"...`);
      return;
    }
    if (skill.target === 'single_ally') {
      setPendingConfirmSkill(null);
      setPendingTargetAction({ kind: 'skill', skill, targetSide: 'ally' });
      setBanner(`Select an Ally target for "${skill.name}"...`);
      return;
    }
    if (skill.target === 'random_enemy' || skill.target === 'random_ally') {
      setPendingTargetAction(null);
      setPendingConfirmSkill(skill);
      setBanner(`Confirm "${skill.name}" (picks a random ${skill.target === 'random_enemy' ? 'Enemy' : 'Ally'})...`);
      return;
    }
    executeHeroSkillOnTarget(skill);
  };

  const equipItemOnHero = (awarded: AwardedItem, heroInstanceId: string) => {
    const item = awarded.item;
    if (item.type !== 'weapon' && item.type !== 'armor') return;
    setPendingEquipItem(null);
    const targetHero = heroes.find((h) => h.instanceId === heroInstanceId);
    if (!targetHero) return;

    const prevGear = equippedGear[targetHero.sourceId] ?? {};
    const slot = item.type === 'weapon' ? 'weapon' : 'armor';
    const prevInSlot = prevGear[slot];
    const nextGear = { ...prevGear, [slot]: item };
    setEquippedGear((prev) => ({ ...prev, [targetHero.sourceId]: nextGear }));

    const dmgFormula = scenario.rules?.dmgPerLevelFormula ?? 'level * 2';
    const applyGear = (list: CombatantState[]) =>
      list.map((c) => {
        if (c.sourceId !== targetHero.sourceId) return c;
        const lvl = c.level ?? 1;
        const baseAtk = evalLevelFormula(dmgFormula, lvl, lvl * 2);
        const newAtk = baseAtk + (nextGear.weapon?.atkBonus ?? 0);
        const acDiff = (nextGear.armor?.acBonus ?? 0) - (prevInSlot?.acBonus ?? 0);
        return { ...c, atkBonus: newAtk, ac: c.ac + acDiff };
      });
    setHeroes(applyGear);
    if (combatants.length > 0) setCombatants(applyGear);

    onConsumeItem(item.id);
    if (prevInSlot) {
      onAwardLoot(0, [{ item: prevInSlot, quantity: 1 }]);
    }
    const statMsg =
      item.type === 'weapon' ? `+${item.atkBonus ?? 3} Atk` : `+${item.acBonus ?? 2} AC`;
    setBanner(`Equipped ${item.name} (${statMsg}) on ${targetHero.name}!`);
    onLog({
      category: 'item_use',
      title: `Equipped ${item.name}`,
      details: [`${targetHero.name} equipped ${item.name} (${statMsg})`],
    });
  };

  const handleUseItem = (awarded: AwardedItem, explicitTargetId?: string) => {
    const blocks = awarded.item.useBlocks ?? [];
    if (blocks.length === 0) {
      onLog({
        category: 'item_use',
        title: `Used ${awarded.item.name}`,
        details: [awarded.item.description || 'Item used.'],
      });
      onConsumeItem(awarded.item.id);
      return;
    }

    const isDamageItem = blocks.some((b) => b.type === 'damage');
    const isAllScopeOnly = blocks.every((b) => 'scope' in b && (b.scope === 'all_allies' || b.scope === 'all_enemies'));

    if (!explicitTargetId && !isAllScopeOnly) {
      if (inCombat) {
        const side = isDamageItem ? 'enemy' : 'ally';
        setPendingTargetAction({ kind: 'item', awarded, targetSide: side });
        setBanner(`Select ${side === 'enemy' ? 'an Enemy' : 'an Ally'} target for ${awarded.item.name}...`);
        return;
      }
      if (heroes.length > 1) {
        setPendingBagItem(awarded);
        return;
      }
    }

    setPendingTargetAction(null);
    setPendingBagItem(null);
    const pool = combatants.length > 0 ? combatants : heroes;
    const chosenUnit = explicitTargetId ? pool.find((c) => c.instanceId === explicitTargetId) : undefined;
    const actor =
      (!isDamageItem && chosenUnit) ||
      (activeActor && activeActor.kind === 'character' ? activeActor : undefined) ||
      pool.find((c) => c.kind === 'character' && c.currentHp > 0) ||
      pool[0];
    if (!actor) return;

    const targetId = chosenUnit ? chosenUnit.instanceId : actor.instanceId;
    const res = executeEffectBlocks(blocks, actor.instanceId, targetId, pool, Math.random, globalVars, inventory);
    if (inCombat) spawnPopupsFromDiff(pool, res.updatedCombatants);
    if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
    setGlobalVars(res.updatedGlobalVars);
    if (combatants.length > 0) {
      setCombatants(res.updatedCombatants);
      setHeroes(res.updatedCombatants.filter((c) => c.kind === 'character'));
    } else {
      setHeroes(res.updatedCombatants);
    }
    setBanner(`Used ${awarded.item.name} on ${chosenUnit?.name ?? actor.name}${res.logs[0] ? ` → ${res.logs[0]}` : ''}`);
    onLog({
      category: 'item_use',
      title: `${actor.name} used ${awarded.item.name}${chosenUnit && chosenUnit.instanceId !== actor.instanceId ? ` on ${chosenUnit.name}` : ''}`,
      details: res.logs,
    });
    onConsumeItem(awarded.item.id);
  };

  const openSpecificChest = (chestId: string, bypassLock = false) => {
    const chest = scenario.chests.find((c) => c.id === chestId);
    if (!chest || openedChestIds.includes(chest.id)) return;
    if (chest.locked && !bypassLock) {
      const dc = chest.lockDc ?? 12;
      const roll = rollDice(20, 1, 0, 'normal', dc);
      onLog({
        category: 'dice_luck',
        title: `Lockpick Luck Check: ${chest.name}`,
        details: [`Rolled d20: ${roll.total} vs DC ${dc} -> ${roll.success ? 'UNLOCKED!' : 'FAILED'}`],
      });
      if (!roll.success) {
        setBanner(`Lockpick roll ${roll.total} failed (needed DC ${dc}). Try again or force open!`);
        return;
      }
    }

    const res = openChest(chest);
    onAwardLoot(res.gold, res.items);
    setOpenedChestIds((prev) => [...prev, chest.id]);
    const itemLines =
      res.items.length > 0
        ? res.items.map((it) => `+${it.quantity}x ${it.item.name}`)
        : ['No items dropped.'];
    setBanner(`Looted ${chest.name}: +${res.gold} Gold, ${itemLines.join(', ')}`);
    onLog({
      category: 'loot_chest',
      title: `Looted ${chest.name}`,
      details: [`+${res.gold} Gold`, ...itemLines],
    });
  };

  const switchMapArea = (targetMapId: string, entryX?: number, entryY?: number) => {
    const targetMap = maps.find((m) => m.id === targetMapId);
    if (!targetMap) return;
    setCurrentMapId(targetMap.id);
    const heroPlc = targetMap.placements.find((p) => p.kind === 'hero');
    setPartyPos({
      x: entryX ?? heroPlc?.x ?? 1,
      y: entryY ?? heroPlc?.y ?? Math.floor(targetMap.height / 2),
    });
    setBanner(`Entered area: ${targetMap.name}`);
    onLog({
      category: 'system',
      title: `Entered Map Area: ${targetMap.name}`,
      details: [`Moved to ${targetMap.name}.`],
    });
  };

  const isDoorOpen = (door: MapPlacement): boolean => {
    if (unlockedDoorIds.includes(door.id)) return true;
    const cond = door.doorCondition;
    if (!cond) return true;
    switch (cond.kind) {
      case 'has_item': {
        if (cond.consumeKey) return false;
        const qty = inventory
          .filter((e) => e.item.name.toLowerCase() === cond.itemName.toLowerCase())
          .reduce((s, e) => s + e.quantity, 0);
        return qty >= (cond.minQty ?? 1);
      }
      case 'enemy_defeated':
        return defeatedPlacementIds.includes(cond.placementId);
      case 'event_resolved':
        return resolvedEventIds.includes(cond.placementId);
      case 'global_var': {
        const entry = globalVars[cond.varName];
        const actual = entry
          ? entry.mode === 'dict'
            ? cond.field
              ? entry.dict?.[cond.field] ?? 0
              : Object.values(entry.dict ?? {})[0] ?? 0
            : entry.value
          : 0;
        switch (cond.op) {
          case '>=': return actual >= cond.value;
          case '>': return actual > cond.value;
          case '<=': return actual <= cond.value;
          case '<': return actual < cond.value;
          case '==': return actual === cond.value;
        }
      }
    }
  };

  const resolveDirectionalEncounter = (
    placement: MapPlacement,
    enemyName: string,
    enemyIds: string[],
    isAmbushable: boolean,
    prevPos: { x: number; y: number },
    encDir: 'player_behind' | 'enemy_behind' | 'front'
  ) => {
    if (inCombat || isDefeat || rollOverlay || ambushPrompt || combatTransition) return;
    if (!isAmbushable) {
      // Guardian: show Engage & Fight / I'm not ready (Step Back)
      setAmbushPrompt({
        placement,
        enemyName,
        enemyIds,
        isAmbushable: false,
        prevPos,
        encounterDirection: encDir,
      });
      return;
    }

    if (isBossEnemyIds(enemyIds)) {
      setBanner(`Encountered ${enemyName}!`);
      launchCombatWithTransition(enemyIds, enemyName, 'none', placement.id, false);
      return;
    }

    // Non-boss enemy struck/caught us -> DANGER!! (Enemies act first)
    setBanner(`⚠️ ${enemyName} caught you! DANGER!! — Enemies act first!`);
    launchCombatWithTransition(enemyIds, `${enemyName} (DANGER!)`, 'enemy', placement.id, true);
  };

  const isCustomTerrainPassable = (ct: CustomTerrainDef): boolean => {
    if (ct.passable) return true;
    if (!ct.passableCondition) return false;
    const dummyActor = livingHeroes[0] ?? heroes[0];
    if (!dummyActor) return false;
    const dummyLogs: string[] = [];
    return evaluateCondition(ct.passableCondition, dummyActor, undefined, globalVars, inventory, dummyLogs, Math.random);
  };

  const isEventOrDecoGone = (p: MapPlacement): boolean => {
    if (!resolvedEventIds.includes(p.id)) return false;
    if (p.kind === 'event') return !p.persistAfterResolve;
    if (p.kind === 'decoration' && p.interactable) return p.persistAfterResolve === false;
    return false;
  };

  const canStandAt = (px: number, py: number, map: NonNullable<typeof activeMap>, radius = 0.33): boolean => {
    const cx = px + 0.5;
    const cy = py + 0.5;
    const minTx = Math.floor(cx - radius);
    const maxTx = Math.floor(cx + radius);
    const minTy = Math.floor(cy - radius);
    const maxTy = Math.floor(cy + radius);
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (tx < 0 || tx >= map.width || ty < 0 || ty >= map.height) return false;
        const tile = map.tiles[ty * map.width + tx];
        if (tile === 'wall' || tile === 'water') return false;
        const ct = (scenario.customTerrains ?? []).find((c) => c.id === tile);
        if (ct && !isCustomTerrainPassable(ct)) return false;
        const door = map.placements.find((p) => p.x === tx && p.y === ty && p.kind === 'door');
        if (door && !isDoorOpen(door)) return false;
        const solidDeco = map.placements.find(
          (p) =>
            p.x === tx &&
            p.y === ty &&
            p.kind === 'decoration' &&
            !isEventOrDecoGone(p) &&
            p.passable === false
        );
        if (solidDeco) return false;
      }
    }
    return true;
  };

  const triggerCustomTerrainTouch = (ct: CustomTerrainDef) => {
    if (ct.onTouchSoundId) {
      audioEngine.playSound(ct.onTouchSoundId, scenario.mediaPool ?? []);
    }
    if ((ct.damageOnTouch ?? 0) > 0) {
      const dmg = ct.damageOnTouch ?? 0;
      const hitFirst = (list: CombatantState[]) => {
        let applied = false;
        return list.map((c) => {
          if (!applied && c.kind === 'character' && c.currentHp > 0) {
            applied = true;
            return { ...c, currentHp: Math.max(0, c.currentHp - dmg) };
          }
          return c;
        });
      };
      setHeroes(hitFirst);
      if (combatants.length > 0) setCombatants(hitFirst);
      setBanner(`${ct.name} dealt ${dmg} damage!`);
    }
    if (ct.onTouchBlocks && ct.onTouchBlocks.length > 0) {
      const actor = livingHeroes[0] ?? heroes[0];
      if (actor) {
        const res = executeEffectBlocks(
          ct.onTouchBlocks,
          actor.instanceId,
          actor.instanceId,
          heroes,
          Math.random,
          globalVars,
          inventory
        );
        playScriptSounds(res.soundTriggers);
        setHeroes(res.updatedCombatants);
        setGlobalVars(res.updatedGlobalVars);
        if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
        if (res.logs.length > 0) setBanner(`${ct.name}: ${res.logs[0]}`);
      }
    }
  };

  const triggerTrapAtTile = (tx: number, ty: number) => {
    const roll = rollDice(20, 1, 0, 'normal', 12);
    if (roll.success) {
      setBanner(`Trap at (${tx},${ty}) — Luck Roll ${roll.total} (DC 12) dodged it!`);
      onLog({
        category: 'dice_luck',
        title: `Trap Dodge (d20 vs DC 12)`,
        details: [`Rolled ${roll.total} -> DODGED!`],
      });
    } else {
      const dmg = randomInt(3, 5);
      setBanner(`Trap hit at (${tx},${ty})! Luck Roll ${roll.total} failed — Party takes ${dmg} damage.`);
      const hitFirst = (list: CombatantState[]) => {
        let applied = false;
        return list.map((c) => {
          if (!applied && c.kind === 'character' && c.currentHp > 0) {
            applied = true;
            return { ...c, currentHp: Math.max(0, c.currentHp - dmg) };
          }
          return c;
        });
      };
      setHeroes(hitFirst);
      if (combatants.length > 0) setCombatants(hitFirst);
      onLog({
        category: 'dice_luck',
        title: `Trap Triggered!`,
        details: [`Rolled ${roll.total} vs DC 12 -> FAIL, took ${dmg} damage.`],
      });
    }
  };

  const getNearbyInteractable = (
    px: number,
    py: number,
    map: typeof activeMap
  ): { placement: MapPlacement; actionLabel: string } | null => {
    if (!map) return null;
    let best: { placement: MapPlacement; actionLabel: string; dist: number } | null = null;
    for (const p of map.placements) {
      if (p.kind === 'chest' && !openedChestIds.includes(p.refId)) {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.25 && (!best || d < best.dist)) best = { placement: p, actionLabel: 'Open Chest', dist: d };
      } else if (p.kind === 'shop') {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.25 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Shop', dist: d };
      } else if (p.kind === 'savepoint') {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.25 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Save (.vsp)', dist: d };
      } else if (p.kind === 'event' && !isEventOrDecoGone(p)) {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.25 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Inspect', dist: d };
      } else if (p.kind === 'decoration' && p.interactable && !isEventOrDecoGone(p)) {
        const d = Math.hypot(p.x - px, p.y - py);
        const defName = DECORATION_BY_ID[p.decorationId ?? p.refId]?.name;
        if (d <= 1.25 && (!best || d < best.dist)) {
          best = { placement: p, actionLabel: p.label || defName || 'Inspect', dist: d };
        }
      } else if (p.kind === 'portal') {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.15 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Enter Portal', dist: d };
      } else if (p.kind === 'door' && !isDoorOpen(p)) {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.35 && (!best || d < best.dist)) best = { placement: p, actionLabel: 'Unlock Door', dist: d };
      }
    }
    return best ? { placement: best.placement, actionLabel: best.actionLabel } : null;
  };

  const nearbyInteractable = getNearbyInteractable(partyPos.x, partyPos.y, activeMap);

  const runPlacementInteractBlocks = (p: MapPlacement) => {
    if (!p.onInteractBlocks || p.onInteractBlocks.length === 0) return;
    const actor = livingHeroes[0] ?? heroes[0];
    if (!actor) return;
    const res = executeEffectBlocks(
      p.onInteractBlocks,
      actor.instanceId,
      actor.instanceId,
      heroes,
      Math.random,
      globalVars,
      inventory
    );
    playScriptSounds(res.soundTriggers);
    setHeroes(res.updatedCombatants.filter((c) => c.kind === 'character'));
    setGlobalVars(res.updatedGlobalVars);
    if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
    if (res.logs.length > 0) {
      setBanner(res.logs[0]);
      onLog({
        category: 'auto_skill',
        title: `${p.eventTitle ?? p.label ?? DECORATION_BY_ID[p.decorationId ?? p.refId]?.name ?? 'Interact'}`,
        details: res.logs,
      });
    }
  };

  const interactWith = (p: MapPlacement) => {
    if (p.kind === 'chest' && !openedChestIds.includes(p.refId)) {
      openSpecificChest(p.refId, false);
    } else if (p.kind === 'shop') {
      setActiveShop(p);
    } else if (p.kind === 'savepoint') {
      setActiveSavepoint(p);
    } else if (p.kind === 'event' && !isEventOrDecoGone(p)) {
      setActiveEvent(p);
    } else if (p.kind === 'decoration' && p.interactable && !isEventOrDecoGone(p)) {
      const hasModalContent =
        Boolean(p.eventNarrative?.trim()) || (p.eventChoices && p.eventChoices.length > 0);
      if (hasModalContent) {
        setActiveEvent(p);
      } else {
        runPlacementInteractBlocks(p);
        setResolvedEventIds((prev) => (prev.includes(p.id) ? prev : [...prev, p.id]));
      }
    } else if (p.kind === 'portal') {
      switchMapArea(p.refId, p.targetX, p.targetY);
    } else if (p.kind === 'door' && !isDoorOpen(p)) {
      const cond = p.doorCondition;
      if (cond?.kind === 'has_item') {
        const needed = cond.minQty ?? 1;
        const matching = inventory.filter((e) => e.item.name.toLowerCase() === cond.itemName.toLowerCase());
        const totalQty = matching.reduce((s, e) => s + e.quantity, 0);
        if (cond.consumeKey && totalQty >= needed) {
          for (let i = 0; i < needed; i++) {
            const first = inventory.find((e) => e.item.name.toLowerCase() === cond.itemName.toLowerCase());
            if (first) onConsumeItem(first.item.id);
          }
          setUnlockedDoorIds((prev) => [...prev, p.id]);
          setBanner(`Unlocked ${p.label ?? 'Door'} using ${cond.itemName}!`);
        } else {
          setBanner(`${p.label ?? 'Door'} is locked! Requires ${needed}x ${cond.itemName}.`);
        }
      } else if (cond?.kind === 'enemy_defeated') {
        setBanner(`${p.label ?? 'Door'} is sealed until its guardian is defeated!`);
      } else if (cond?.kind === 'event_resolved') {
        setBanner(`${p.label ?? 'Door'} is sealed until a nearby event is resolved!`);
      } else if (cond?.kind === 'global_var') {
        setBanner(
          `${p.label ?? 'Door'} requires ${cond.varName}${cond.field ? `["${cond.field}"]` : ''} ${cond.op} ${cond.value}.`
        );
      } else {
        setUnlockedDoorIds((prev) => [...prev, p.id]);
        setBanner(`Opened ${p.label ?? 'Door'}!`);
      }
    }
  };

  // Line-of-Sight raycast blocked by walls, water, closed doors, and sight-blocking decorations
  const hasLineOfSight = (x0: number, y0: number, x1: number, y1: number): boolean => {
    const map = activeMap;
    if (!map) return false;
    let cx = x0;
    let cy = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    let steps = 0;
    while ((cx !== x1 || cy !== y1) && steps++ < 100) {
      if (!(cx === x0 && cy === y0)) {
        const tile = map.tiles[cy * map.width + cx];
        if (tile === 'wall' || tile === 'water') return false;
        const ct = (scenario.customTerrains ?? []).find((c) => c.id === tile);
        if (ct?.blocksSight) return false;
        const door = map.placements.find((p) => p.x === cx && p.y === cy && p.kind === 'door');
        if (door && !isDoorOpen(door)) return false;
        const sightDeco = map.placements.find(
          (p) =>
            p.x === cx &&
            p.y === cy &&
            p.kind === 'decoration' &&
            !isEventOrDecoGone(p) &&
            p.blocksSight === true
        );
        if (sightDeco) return false;
      }
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }
    return true;
  };

  const isMapPaused =
    inCombat ||
    isDefeat ||
    Boolean(activeEvent || activeShop || activeSavepoint || ambushPrompt || rollOverlay || combatTransition || victoryResult || exitFade || bagOpen);
  const resolveEncounterRef = useRef(resolveDirectionalEncounter);
  useEffect(() => {
    resolveEncounterRef.current = resolveDirectionalEncounter;
  });
  useEffect(() => {
    if (isMapPaused) {
      keysHeldRef.current = {};
    } else {
      encounterCooldownRef.current = performance.now() + 1200;
    }
  }, [isMapPaused]);

  // 60fps smooth 2D movement, enemy patrol/sight-cone/chase, and contact encounter loop
  useEffect(() => {
    if (isMapPaused) return;
    const map = activeMap;
    if (!map) return;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // 1. Player continuous movement (keyboard + mobile joystick)
      const keys = keysHeldRef.current;
      let vx = joystickVecRef.current.x;
      let vy = joystickVecRef.current.y;
      if (keys['w'] || keys['W'] || keys['ArrowUp']) vy -= 1;
      if (keys['s'] || keys['S'] || keys['ArrowDown']) vy += 1;
      if (keys['a'] || keys['A'] || keys['ArrowLeft']) vx -= 1;
      if (keys['d'] || keys['D'] || keys['ArrowRight']) vx += 1;

      const mag = Math.hypot(vx, vy);
      let px = partyPosRef.current.x;
      let py = partyPosRef.current.y;
      let curPlayerFacing = playerFacingRef.current;
      let playerMoved = false;

      if (mag > 0.08) {
        const nxDir = vx / Math.max(1, mag);
        const nyDir = vy / Math.max(1, mag);
        const curTile = map.tiles[Math.floor(py + 0.5) * map.width + Math.floor(px + 0.5)];
        const curCt = (scenario.customTerrains ?? []).find((c) => c.id === curTile);
        const speed = 4.8 * (curCt?.speedMultiplier ?? 1); // tiles per second
        const stepX = nxDir * speed * dt;
        const stepY = nyDir * speed * dt;

        if (canStandAt(px + stepX, py, map)) {
          px += stepX;
          playerMoved = true;
        }
        if (canStandAt(px, py + stepY, map)) {
          py += stepY;
          playerMoved = true;
        }
        curPlayerFacing = dirFromDelta(nxDir, nyDir, curPlayerFacing);
        if (curPlayerFacing !== playerFacingRef.current) {
          playerFacingRef.current = curPlayerFacing;
          setPlayerFacing(curPlayerFacing);
        }
        if (playerMoved) {
          partyPosRef.current = { x: px, y: py };
          setPartyPos({ x: px, y: py });

          // Trap & custom terrain touch checks
          const tileX = Math.floor(px + 0.5);
          const tileY = Math.floor(py + 0.5);
          const tileKey = `${tileX}_${tileY}`;
          const tile = map.tiles[tileY * map.width + tileX];
          if (tile === 'trap') {
            if (lastTrapTileRef.current !== tileKey) {
              lastTrapTileRef.current = tileKey;
              audioEngine.playSound('sfx_trap', scenario.mediaPool ?? []);
              triggerTrapAtTile(tileX, tileY);
            }
          } else {
            lastTrapTileRef.current = null;
          }

          const ct = (scenario.customTerrains ?? []).find((c) => c.id === tile);
          if (ct && ((ct.damageOnTouch ?? 0) > 0 || (ct.onTouchBlocks?.length ?? 0) > 0 || ct.onTouchSoundId)) {
            const cdMs = (ct.touchCooldownSec ?? 0) * 1000;
            const prevTouch = lastTerrainTouchRef.current;
            const shouldTrigger =
              !prevTouch ||
              prevTouch.key !== tileKey ||
              (cdMs > 0 && now - prevTouch.at >= cdMs);
            if (shouldTrigger) {
              lastTerrainTouchRef.current = { key: tileKey, at: now };
              triggerCustomTerrainTouch(ct);
            }
          } else {
            lastTerrainTouchRef.current = null;
          }
        }
      }

      // 2. Smooth 60fps enemy patrol / sight-cone / chase
      const sightRange = scenario.rules?.enemySightRange ?? 7;
      const useCone =
        (scenario.rules?.directionalAmbushEnabled ?? true) && (scenario.rules?.enemySightConeEnabled ?? true);
      const prevEnemies = liveEnemiesRef.current;
      let caughtBy: {
        foe: (typeof prevEnemies)[number];
        encDir: 'player_behind' | 'enemy_behind' | 'front';
      } | null = null;
      let enemiesChanged = false;

      const nextEnemies = prevEnemies.map((foe) => {
        if (defeatedPlacementIds.includes(foe.id) || foe.id === activeCombatPlacementId) return foe;
        let fx = foe.x;
        let fy = foe.y;
        let chasing = foe.chasing;
        let facing = foe.facing;

        if (foe.roamMode === 'wander_chase') {
          const dist = Math.hypot(px - fx, py - fy);
          const hasLOS =
            dist <= sightRange &&
            hasLineOfSight(Math.floor(fx + 0.5), Math.floor(fy + 0.5), Math.floor(px + 0.5), Math.floor(py + 0.5));
          const seesPlayer = hasLOS && (!useCone || foe.chasing || isInSightCone(fx, fy, foe.facing, px, py));

          if (seesPlayer) {
            chasing = true;
            const dLen = Math.hypot(px - fx, py - fy) || 1;
            const exDir = (px - fx) / dLen;
            const eyDir = (py - fy) / dLen;
            const chaseSpeed = 2.9;
            if (canStandAt(fx + exDir * chaseSpeed * dt, fy, map, 0.3)) {
              fx += exDir * chaseSpeed * dt;
            }
            if (canStandAt(fx, fy + eyDir * chaseSpeed * dt, map, 0.3)) {
              fy += eyDir * chaseSpeed * dt;
            }
            facing = dirFromDelta(exDir, eyDir, facing);
          } else {
            chasing = false;
            let w = enemyWanderRef.current[foe.id];
            if (!w || w.timer <= 0) {
              const angle = Math.random() * Math.PI * 2;
              const pause = Math.random() < 0.3;
              w = {
                dx: pause ? 0 : Math.cos(angle),
                dy: pause ? 0 : Math.sin(angle),
                timer: 1.0 + Math.random() * 1.4,
              };
              enemyWanderRef.current[foe.id] = w;
            }
            w.timer -= dt;
            if (w.dx !== 0 || w.dy !== 0) {
              const wanderSpeed = 1.65;
              let moved = false;
              if (canStandAt(fx + w.dx * wanderSpeed * dt, fy, map, 0.3)) {
                fx += w.dx * wanderSpeed * dt;
                moved = true;
              } else {
                w.dx = -w.dx;
              }
              if (canStandAt(fx, fy + w.dy * wanderSpeed * dt, map, 0.3)) {
                fy += w.dy * wanderSpeed * dt;
                moved = true;
              } else {
                w.dy = -w.dy;
              }
              if (moved) facing = dirFromDelta(w.dx, w.dy, facing);
            }
          }
        }

        if (fx !== foe.x || fy !== foe.y || chasing !== foe.chasing || facing !== foe.facing) {
          enemiesChanged = true;
        }

        // Contact collision check
        if (!caughtBy && now > encounterCooldownRef.current) {
          const contactDist = Math.hypot(px - fx, py - fy);
          if (contactDist < 0.68) {
            const relDx = fx - px;
            const relDy = fy - py;
            let encDir: 'player_behind' | 'enemy_behind' | 'front' = 'front';
            if (chasing && isBackstab(-relDx, -relDy, curPlayerFacing)) {
              encDir = 'enemy_behind';
            }
            caughtBy = { foe: { ...foe, x: fx, y: fy, chasing, facing }, encDir };
          }
        }

        return { ...foe, x: fx, y: fy, chasing, facing };
      });

      if (enemiesChanged) {
        liveEnemiesRef.current = nextEnemies;
        setLiveEnemies(nextEnemies);
      }

      if (caughtBy) {
        const { foe, encDir } = caughtBy as {
          foe: (typeof prevEnemies)[number];
          encDir: 'player_behind' | 'enemy_behind' | 'front';
        };
        encounterCooldownRef.current = now + 900;
        // Compute safe step-back position away from Guardian
        const awayLen = Math.hypot(px - foe.x, py - foe.y) || 1;
        const backX = foe.x + ((px - foe.x) / awayLen) * 0.98;
        const backY = foe.y + ((py - foe.y) / awayLen) * 0.98;
        const prevSafe = canStandAt(backX, backY, map) ? { x: backX, y: backY } : { x: px, y: py };

        resolveEncounterRef.current(
          {
            id: foe.id,
            kind: 'enemy',
            refId: foe.enemyIds[0] ?? '',
            enemyIds: foe.enemyIds,
            ambushable: foe.ambushable,
            x: Math.round(foe.x),
            y: Math.round(foe.y),
            label: foe.label,
          },
          foe.label,
          foe.enemyIds,
          foe.ambushable,
          prevSafe,
          encDir
        );
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMapPaused, activeMap, defeatedPlacementIds]);

  const swingSword = (overrideFacing?: FacingDir) => {
    if (isMapPaused || !activeMap) return;
    const now = performance.now();
    if (now - lastSwingAtRef.current < 340) return;
    lastSwingAtRef.current = now;

    const facing = overrideFacing ?? playerFacingRef.current;
    if (overrideFacing) {
      playerFacingRef.current = overrideFacing;
      setPlayerFacing(overrideFacing);
    }
    const [fxDir, fyDir] = FACING_VEC[facing];
    setSwordSwing({ facing, key: Date.now() });
    audioEngine.playSound('sfx_sword', scenario.mediaPool ?? []);
    setTimeout(() => {
      setSwordSwing((cur) => (cur && Date.now() - cur.key >= 300 ? null : cur));
    }, 320);

    const px = partyPosRef.current.x;
    const py = partyPosRef.current.y;
    const hitFoe = liveEnemiesRef.current.find((foe) => {
      if (defeatedPlacementIds.includes(foe.id) || foe.id === activeCombatPlacementId) return false;
      const dx = foe.x - px;
      const dy = foe.y - py;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.55) return false;
      const dot = dx * fxDir + dy * fyDir;
      return dist < 0.75 || dot >= 0.15 * dist;
    });

    if (hitFoe) {
      encounterCooldownRef.current = now + 900;
      if (!hitFoe.ambushable) {
        resolveEncounterRef.current(
          {
            id: hitFoe.id,
            kind: 'enemy',
            refId: hitFoe.enemyIds[0] ?? '',
            enemyIds: hitFoe.enemyIds,
            ambushable: false,
            x: Math.round(hitFoe.x),
            y: Math.round(hitFoe.y),
            label: hitFoe.label,
          },
          hitFoe.label,
          hitFoe.enemyIds,
          false,
          { x: px, y: py },
          'front'
        );
      } else if (isBossEnemyIds(hitFoe.enemyIds)) {
        setBanner(`⚔️ Engaged ${hitFoe.label}!`);
        launchCombatWithTransition(hitFoe.enemyIds, hitFoe.label, 'none', hitFoe.id, false);
      } else if (!hitFoe.chasing) {
        setBanner(`⚔️ AMBUSH!! Struck ${hitFoe.label} unaware — All Heroes First + 3 Shield!`);
        launchCombatWithTransition(hitFoe.enemyIds, `${hitFoe.label} (AMBUSH!)`, 'hero', hitFoe.id, true);
      } else {
        setBanner(`⚔️ Sword Clash with ${hitFoe.label}!`);
        launchCombatWithTransition(hitFoe.enemyIds, hitFoe.label, 'none', hitFoe.id, false);
      }
    }
  };

  // Keyboard held movement (WASD / Arrows), [E] Interact, and [Space]/[F] Swing Sword
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeEvent || activeShop || activeSavepoint || rollOverlay || ambushPrompt || inCombat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (['w', 'W', 'a', 'A', 's', 'S', 'd', 'D', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        keysHeldRef.current[e.key] = true;
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        const near = getNearbyInteractable(partyPosRef.current.x, partyPosRef.current.y, activeMap);
        if (near) interactWith(near.placement);
      } else if (e.key === ' ' || e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        swingSword();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current[e.key] = false;
    };
    const onBlur = () => {
      keysHeldRef.current = {};
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  });

  const handleMapTileClick = (x: number, y: number) => {
    const map = activeMap;
    if (!map) return;
    const token = map.placements.find((p) => p.x === x && p.y === y);

    // Clicking an enemy token in combat targets it
    if (token && token.kind === 'enemy' && inCombat) {
      const nodeIds = token.enemyIds && token.enemyIds.length > 0 ? token.enemyIds : [token.refId];
      const match = livingEnemies.find((e) => nodeIds.includes(e.sourceId));
      if (match) {
        setSelectedTargetId(match.instanceId);
        setBanner(`Targeted ${match.name} on the map!`);
      }
    }
  };

  const triggerAnimatedCheck = (
    kind: 'dice' | 'coin',
    title: string,
    finalValue: string,
    subtitle: string,
    success: boolean,
    onContinue: () => void
  ) => {
    setRollOverlay({
      kind,
      title,
      rolling: true,
      value: kind === 'coin' ? '...' : String(Math.floor(Math.random() * 20) + 1),
      subtitle: kind === 'coin' ? 'Flipping coin...' : 'Rolling d20...',
      success,
      onContinue,
    });

    if (kind === 'dice') {
      let ticks = 0;
      const interval = setInterval(() => {
        ticks += 1;
        setRollOverlay((prev) =>
          prev ? { ...prev, value: String(Math.floor(Math.random() * 20) + 1) } : null
        );
        if (ticks >= 8) {
          clearInterval(interval);
          setRollOverlay((prev) =>
            prev ? { ...prev, rolling: false, value: finalValue, subtitle } : null
          );
        }
      }, 70);
    } else {
      setTimeout(() => {
        setRollOverlay((prev) =>
          prev ? { ...prev, rolling: false, value: finalValue, subtitle } : null
        );
      }, 650);
    }
  };

  const handleEventChoice = (choice: SceneChoice) => {
    const evt = activeEvent;
    setActiveEvent(null);
    if (evt) {
      setResolvedEventIds((prev) => (prev.includes(evt.id) ? prev : [...prev, evt.id]));
      if (evt.onInteractBlocks && evt.onInteractBlocks.length > 0) {
        runPlacementInteractBlocks(evt);
      }
    }

    const applyOutcome = (succeeded: boolean) => {
      if (succeeded) {
        setBanner(choice.successText);
        if (choice.combatEnemyIds && choice.combatEnemyIds.length > 0) {
          launchCombatWithTransition(choice.combatEnemyIds, evt?.eventTitle ?? 'Ambush', 'none', undefined, false);
        } else if (choice.successMapId) {
          switchMapArea(choice.successMapId, choice.successX, choice.successY);
        }
      } else {
        setBanner(choice.failText ?? 'Failed!');
        if (choice.failEnemyIds && choice.failEnemyIds.length > 0) {
          launchCombatWithTransition(choice.failEnemyIds, `${evt?.eventTitle ?? 'Encounter'} (Caught!)`, 'none', undefined, false);
        }
      }
    };

    if (choice.checkType === 'dice_d20') {
      const dc = choice.dc ?? 12;
      const roll = rollDice(20, 1, 0, 'normal', dc);
      const succeeded = Boolean(roll.success);
      onLog({
        category: 'dice_luck',
        title: `${choice.label}`,
        details: [`Rolled d20: ${roll.total} vs DC ${dc} -> ${succeeded ? 'SUCCESS' : 'FAIL'}`],
      });
      triggerAnimatedCheck(
        'dice',
        evt?.eventTitle ?? 'Luck Check',
        String(roll.total),
        `Rolled ${roll.total} vs DC ${dc} — ${succeeded ? 'SUCCESS!' : 'CAUGHT!'}`,
        succeeded,
        () => applyOutcome(succeeded)
      );
      return;
    }

    if (choice.checkType === 'coin_toss') {
      const leadHero = livingHeroes[0] ?? heroes[0];
      const pct =
        scenario.rules?.coinHeadsFormula && leadHero
          ? evaluateFormula(scenario.rules.coinHeadsFormula, {
              actor: leadHero,
              target: leadHero,
              globalVars,
            }).value
          : 50;
      const flip = tossCoin(Math.random, pct);
      const expected = choice.expectedCoin ?? 'Heads';
      const succeeded = flip === expected;
      onLog({
        category: 'coin_toss',
        title: `Fate Coin Toss (${Math.max(0, Math.min(100, pct))}% Heads): ${flip}`,
        details: [`Needed ${expected}, got ${flip} -> ${succeeded ? 'SUCCESS' : 'FAIL'}`],
      });
      triggerAnimatedCheck(
        'coin',
        evt?.eventTitle ?? 'Fate Coin Toss',
        flip.toUpperCase(),
        `Landed on ${flip} (needed ${expected}) — ${succeeded ? 'SUCCESS!' : 'AMBUSH!'}`,
        succeeded,
        () => applyOutcome(succeeded)
      );
      return;
    }

    applyOutcome(true);
  };

  const restartAdventure = () => {
    setHeroes(buildHeroCombatants(scenario));
    setGlobalVars(buildInitialGlobalVars(scenario.variables));
    setOpenedChestIds([]);
    setResolvedEventIds([]);
    setDefeatedPlacementIds([]);
    setUnlockedDoorIds([]);
    setEquippedGear({});
    setPendingEquipItem(null);
    setActiveCombatPlacementId(null);
    setAmbushPrompt(null);
    setActiveEvent(null);
    setCombatants([]);
    setBanner('Adventure restarted!');
    if (maps[0]) switchMapArea(maps[0].id);
  };

  const handleLuckStrike = () => {
    if (!activeActor || activeActor.kind !== 'character') return;
    const target =
      combatants.find((c) => c.instanceId === selectedTargetId && c.currentHp > 0) ??
      livingEnemies[0];
    if (!target) return;

    const roll = rollDice(20, 1, 0, 'normal', 11);
    const dmg = roll.success ? randomInt(10, 16) : randomInt(3, 5);
    const updated = combatants.map((c) => {
      if (c.instanceId !== target.instanceId) return c;
      let rem = dmg;
      const abs = Math.min(c.shield, rem);
      rem -= abs;
      return { ...c, shield: c.shield - abs, currentHp: Math.max(0, c.currentHp - rem) };
    });
    onLog({
      category: 'dice_luck',
      title: `${activeActor.name} Luck Strike (d20 vs DC 11)`,
      details: [`Rolled ${roll.total} -> ${roll.success ? 'CRITICAL HIT!' : 'GRAZE'} (${dmg} DMG to ${target.name})`],
    });
    triggerAnimatedCheck(
      'dice',
      'Critical Luck Strike',
      String(roll.total),
      `${roll.success ? 'CRITICAL HIT!' : 'GRAZE!'} Dealt ${dmg} DMG to ${target.name}`,
      Boolean(roll.success),
      () => runLifecycleAndAdvance(activeActor, updated, globalVars)
    );
  };

  const activeCombatPlacement = activeCombatPlacementId
    ? activeMap?.placements.find((p) => p.id === activeCombatPlacementId)
    : undefined;
  const isBossCombat =
    activeCombatPlacement?.ambushable === false ||
    combatants.some((c) => {
      if (c.kind !== 'enemy') return false;
      const tmpl = scenario.enemies.find((e) => e.id === c.sourceId);
      return tmpl?.tier === 'boss' || tmpl?.encounterBehavior === 'direct_fight';
    });

  const handleEscapeBattle = () => {
    if (!inCombat || isBossCombat || battleAnim || luckAnim || escapeBonusQueue || activeActor?.kind !== 'character') return;
    setPendingTargetAction(null);
    setPendingConfirmSkill(null);

    const totalHeroes = Math.max(1, battleHeroes.length);
    const totalEnemies = Math.max(1, battleEnemies.length);
    const allyLivingPct = (livingHeroes.length / totalHeroes) * 100;
    const enemyLivingPct = (livingEnemies.length / totalEnemies) * 100;
    const avgHeroLv = battleHeroes.reduce((s, h) => s + (h.level ?? 1), 0) / totalHeroes;
    const avgEnemyLv = battleEnemies.reduce((s, e) => s + (e.level ?? 1), 0) / totalEnemies;
    const chancePct = Math.max(
      10,
      Math.min(95, Math.round(50 + (allyLivingPct - enemyLivingPct) * 0.35 + (avgHeroLv - avgEnemyLv) * 6))
    );

    const flip = tossCoin(Math.random, chancePct);
    const succeeded = flip === 'Heads';
    const escapedPlacementId = activeCombatPlacementId;

    playLuckAnimation(
      activeActor.name,
      'Escape Attempt',
      [{ kind: 'coin', result: flip, chancePct, label: `Escape (${chancePct}% Heads)` }],
      () => {
        if (succeeded) {
          if (escapedPlacementId && !isBossCombat) {
            setDefeatedPlacementIds((prev) =>
              prev.includes(escapedPlacementId) ? prev : [...prev, escapedPlacementId]
            );
          }
          setCombatants([]);
          setActiveCombatPlacementId(null);
          setPendingTargetAction(null);
          setPendingConfirmSkill(null);
          setEscapeBonusQueue(null);
          setBanner('Escaped from battle!');
          onLog({
            category: 'coin_toss',
            title: `Escaped Battle (${chancePct}% Heads -> HEADS)`,
            details: [
              `Allies: ${livingHeroes.length}/${totalHeroes} (${Math.round(allyLivingPct)}%) vs Enemies: ${livingEnemies.length}/${totalEnemies} (${Math.round(enemyLivingPct)}%), Lv gap ${(avgHeroLv - avgEnemyLv).toFixed(1)}`,
              'Party retreated safely to explore the map.',
            ],
          });
        } else {
          const bonusIds = livingEnemies.map((e) => e.instanceId);
          setBanner(`Escape failed (${chancePct}% Heads -> TAILS)! Enemies get 1 bonus turn!`);
          onLog({
            category: 'coin_toss',
            title: `Escape Failed (${chancePct}% Heads -> TAILS)`,
            details: [
              `Allies: ${livingHeroes.length}/${totalHeroes} (${Math.round(allyLivingPct)}%) vs Enemies: ${livingEnemies.length}/${totalEnemies} (${Math.round(enemyLivingPct)}%), Lv gap ${(avgHeroLv - avgEnemyLv).toFixed(1)}`,
              `${bonusIds.length} living enemy unit(s) get 1 bonus turn before ${activeActor.name} acts.`,
            ],
          });
          if (bonusIds.length > 0) {
            setEscapeBonusQueue({ enemyIds: bonusIds, returnTurnIndex: turnIndex });
          }
        }
      }
    );
  };

  const displayHeroes =
    combatants.length > 0 ? combatants.filter((c) => c.kind === 'character') : heroes;
  const battleHeroes = combatants.filter((c) => c.kind === 'character');
  const battleEnemies = combatants.filter((c) => c.kind === 'enemy');
  const hoveredCombatant = hoveredCombatantId
    ? combatants.find((c) => c.instanceId === hoveredCombatantId) ?? null
    : null;

  useEffect(() => {
    setHoveredCombatantId(null);
    setPendingConfirmSkill(null);
    if (!inCombat) {
      setPendingTargetAction(null);
      setEscapeBonusQueue(null);
    }
  }, [inCombat, turnIndex, activeEvent, pendingTargetAction]);

  useEffect(() => {
    const onBlur = () => setHoveredCombatantId(null);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // Map camera math (fixed 52px tile size, smoothly centered on partyPos)
  const TILE_PX = 52;
  const mapPixelW = (activeMap?.width ?? 10) * TILE_PX;
  const mapPixelH = (activeMap?.height ?? 8) * TILE_PX;
  const camX =
    mapPixelW <= viewportSize.w
      ? (viewportSize.w - mapPixelW) / 2
      : Math.min(0, Math.max(viewportSize.w - mapPixelW, viewportSize.w / 2 - (partyPos.x + 0.5) * TILE_PX));
  const camY =
    mapPixelH <= viewportSize.h
      ? (viewportSize.h - mapPixelH) / 2
      : Math.min(0, Math.max(viewportSize.h - mapPixelH, viewportSize.h / 2 - (partyPos.y + 0.5) * TILE_PX));

  // Slice visible tile window for 60fps even on 100x100 maps
  const minVisX = Math.max(0, Math.floor(-camX / TILE_PX) - 2);
  const maxVisX = activeMap ? Math.min(activeMap.width - 1, Math.ceil((viewportSize.w - camX) / TILE_PX) + 2) : 0;
  const minVisY = Math.max(0, Math.floor(-camY / TILE_PX) - 2);
  const maxVisY = activeMap ? Math.min(activeMap.height - 1, Math.ceil((viewportSize.h - camY) / TILE_PX) + 2) : 0;

  return (
    <div
      ref={viewportRef}
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: '#090d12',
        userSelect: 'none',
      }}
    >
      {/* ===================== FULLSCREEN MAP SCREEN ===================== */}
      {!(inCombat || Boolean(victoryResult)) && activeMap && (
        <>
          <div
            onPointerDown={(e) => {
              if (e.button !== 0 || e.pointerType === 'touch') return;
              const rect = viewportRef.current?.getBoundingClientRect();
              if (!rect) {
                swingSword();
                return;
              }
              const worldX = (e.clientX - rect.left - camX) / TILE_PX;
              const worldY = (e.clientY - rect.top - camY) / TILE_PX;
              const dx = worldX - (partyPosRef.current.x + 0.5);
              const dy = worldY - (partyPosRef.current.y + 0.5);
              const aimed = dirFromDelta(dx, dy, playerFacingRef.current);
              swingSword(aimed);
            }}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: mapPixelW,
              height: mapPixelH,
              transform: `translate3d(${camX}px, ${camY}px, 0)`,
              cursor: 'crosshair',
            }}
          >
            {/* Visible Terrain Tiles (seamless, no grid lines) */}
            {Array.from({ length: Math.max(0, maxVisY - minVisY + 1) }, (_, ry) => {
              const y = minVisY + ry;
              return Array.from({ length: Math.max(0, maxVisX - minVisX + 1) }, (__, rx) => {
                const x = minVisX + rx;
                const tile = activeMap.tiles[y * activeMap.width + x] ?? 'grass';
                const ct = (scenario.customTerrains ?? []).find((c) => c.id === tile);
                const tex = ct?.textureId ? (scenario.mediaPool ?? []).find((m) => m.id === ct.textureId) : undefined;
                const bg = tex
                  ? `url(${tex.dataUrl}) center/cover`
                  : ct
                  ? ct.color
                  : tile === 'wall'
                  ? 'linear-gradient(145deg, #1f2937, #0f172a)'
                  : tile === 'water'
                  ? 'linear-gradient(145deg, #1d4ed8, #1e3a8a)'
                  : tile === 'lava'
                  ? 'linear-gradient(145deg, #dc2626, #991b1b)'
                  : tile === 'grass'
                  ? '#1b4332'
                  : tile === 'stone'
                  ? '#2b3445'
                  : tile === 'door'
                  ? '#78350f'
                  : '#3b2d54';
                return (
                  <div
                    key={`${x}_${y}`}
                    onClick={() => handleMapTileClick(x, y)}
                    style={{
                      position: 'absolute',
                      left: x * TILE_PX,
                      top: y * TILE_PX,
                      width: TILE_PX,
                      height: TILE_PX,
                      background: bg,
                      imageRendering: 'pixelated',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '1rem',
                    }}
                  >
                    {tile === 'trap' ? <span title="Suspicious floor" style={{ opacity: 0.55 }}>⚠</span> : null}
                    {tile === 'door' ? <span>🚪</span> : null}
                  </div>
                );
              });
            })}

            {/* Map Entities (Decorations, Chests, Portals, Events, Doors, Shops) */}
            {activeMap.placements
              .filter((p) => p.kind !== 'hero' && p.kind !== 'enemy' && p.kind !== 'spawn_zone')
              .map((p) => {
                const chestOpened = p.kind === 'chest' && openedChestIds.includes(p.refId);
                const evtDone = isEventOrDecoGone(p);
                if (chestOpened || evtDone) return null;

                if (p.kind === 'decoration') {
                  const def = DECORATION_BY_ID[p.decorationId ?? p.refId];
                  return (
                    <div
                      key={p.id}
                      onClick={() => handleMapTileClick(p.x, p.y)}
                      title={p.label || def?.name || 'Decoration'}
                      style={{
                        position: 'absolute',
                        left: p.x * TILE_PX + 2,
                        top: p.y * TILE_PX + 2,
                        width: TILE_PX - 4,
                        height: TILE_PX - 4,
                        borderRadius: '50%',
                        background: def?.glowColor
                          ? `radial-gradient(circle, ${def.glowColor} 0%, transparent 72%)`
                          : 'transparent',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: `${Math.max(16, Math.round(TILE_PX * 0.62))}px`,
                        lineHeight: 1,
                        filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.75))',
                        cursor: p.interactable ? 'pointer' : 'default',
                        zIndex: p.passable === false ? 3 : 2,
                      }}
                    >
                      {def?.icon ?? '🪴'}
                    </div>
                  );
                }

                const doorOpen = p.kind === 'door' && isDoorOpen(p);

                return (
                  <div
                    key={p.id}
                    onClick={() => handleMapTileClick(p.x, p.y)}
                    title={p.label ?? p.kind}
                    style={{
                      position: 'absolute',
                      left: p.x * TILE_PX + 6,
                      top: p.y * TILE_PX + 6,
                      width: TILE_PX - 12,
                      height: TILE_PX - 12,
                      borderRadius: p.kind === 'portal' ? '50%' : 8,
                      background:
                        p.kind === 'portal'
                          ? 'radial-gradient(circle, #38bdf8, #0369a1)'
                          : p.kind === 'event'
                          ? 'radial-gradient(circle, #a855f7, #6b21a8)'
                          : p.kind === 'shop'
                          ? 'radial-gradient(circle, #14b8a6, #0f766e)'
                          : p.kind === 'savepoint'
                          ? 'radial-gradient(circle, #34d399, #059669)'
                          : p.kind === 'door'
                          ? doorOpen
                            ? 'radial-gradient(circle, #10b981, #047857)'
                            : 'radial-gradient(circle, #d97706, #92400e)'
                          : 'radial-gradient(circle, #f59e0b, #b45309)',
                      boxShadow:
                        p.kind === 'portal'
                          ? '0 0 14px rgba(56, 189, 248, 0.85)'
                          : p.kind === 'event'
                          ? '0 0 12px rgba(168, 85, 247, 0.8)'
                          : p.kind === 'shop'
                          ? '0 0 12px rgba(20, 184, 166, 0.8)'
                          : p.kind === 'savepoint'
                          ? '0 0 14px rgba(52, 211, 153, 0.85)'
                          : p.kind === 'door' && !doorOpen
                          ? '0 0 12px rgba(245, 158, 11, 0.8)'
                          : '0 4px 10px rgba(0,0,0,0.6)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      border: '2px solid rgba(255,255,255,0.65)',
                    }}
                  >
                    {p.kind === 'portal'
                      ? '🌀'
                      : p.kind === 'event'
                      ? '❗'
                      : p.kind === 'chest'
                      ? '📦'
                      : p.kind === 'shop'
                      ? '🛍️'
                      : p.kind === 'savepoint'
                      ? '💾'
                      : p.kind === 'door'
                      ? doorOpen
                        ? '🔓'
                        : '🔒'
                      : p.kind}
                  </div>
                );
              })}

            {/* Live Roaming / Chasing / Guardian Enemies */}
            {liveEnemies
              .filter((e) => !defeatedPlacementIds.includes(e.id))
              .map((foe) => {
                const arrowStyle: React.CSSProperties = {
                  position: 'absolute',
                  fontSize: '0.62rem',
                  lineHeight: 1,
                  color: '#fde047',
                  textShadow: '0 1px 3px rgba(0,0,0,0.95)',
                  pointerEvents: 'none',
                  ...(foe.facing === 'N'
                    ? { top: -8, left: '50%', transform: 'translateX(-50%)' }
                    : foe.facing === 'S'
                    ? { bottom: -8, left: '50%', transform: 'translateX(-50%)' }
                    : foe.facing === 'E'
                    ? { right: -8, top: '50%', transform: 'translateY(-50%)' }
                    : { left: -8, top: '50%', transform: 'translateY(-50%)' }),
                };
                return (
                  <div
                    key={foe.id}
                    onClick={() => handleMapTileClick(foe.x, foe.y)}
                    title={`${foe.label} (Facing ${foe.facing})${foe.chasing ? ' (Chasing!)' : foe.roamMode === 'stationary' ? ' (Guardian)' : ''}`}
                    style={{
                      position: 'absolute',
                      left: foe.x * TILE_PX + 6,
                      top: foe.y * TILE_PX + 6,
                      width: TILE_PX - 12,
                      height: TILE_PX - 12,
                      borderRadius: '50%',
                      background: foe.chasing
                        ? 'radial-gradient(circle, #f87171, #b91c1c)'
                        : 'radial-gradient(circle, #ef4444, #991b1b)',
                      boxShadow: foe.chasing
                        ? '0 0 18px rgba(239, 68, 68, 0.95), 0 0 0 3px rgba(254, 202, 202, 0.7)'
                        : '0 0 14px rgba(239, 68, 68, 0.7)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      border: foe.roamMode === 'stationary' ? '2px solid #fbbf24' : '2px solid rgba(255,255,255,0.65)',
                    }}
                  >
                    <span style={arrowStyle}>{FACING_ARROW[foe.facing]}</span>
                    {foe.chasing ? '😡' : foe.enemyIds.length > 1 ? `x${foe.enemyIds.length}` : foe.label.slice(0, 3)}
                  </div>
                );
              })}

            {/* Floating [E] Interact Prompt on Map */}
            {nearbyInteractable && (
              <div
                onClick={() => interactWith(nearbyInteractable.placement)}
                style={{
                  position: 'absolute',
                  left: (nearbyInteractable.placement.x + 0.5) * TILE_PX,
                  top: nearbyInteractable.placement.y * TILE_PX - 10,
                  transform: 'translate(-50%, -100%)',
                  zIndex: 15,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: 'rgba(13, 17, 23, 0.94)',
                  border: '1px solid var(--gold)',
                  color: '#fef08a',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.65)',
                  cursor: 'pointer',
                }}
              >
                <span style={{ color: '#fff', background: 'rgba(250, 204, 21, 0.25)', padding: '1px 5px', borderRadius: 4, marginRight: 5 }}>
                  E
                </span>
                {nearbyInteractable.actionLabel}
              </div>
            )}

            {/* Player Token ("You") */}
            <div
              style={{
                position: 'absolute',
                left: partyPos.x * TILE_PX + 6,
                top: partyPos.y * TILE_PX + 6,
                width: TILE_PX - 12,
                height: TILE_PX - 12,
                borderRadius: '50%',
                background: 'radial-gradient(circle, #38bdf8, #0284c7)',
                border: '2px solid #ffffff',
                boxShadow: '0 0 18px rgba(56, 189, 248, 0.9)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                fontSize: '0.75rem',
                fontWeight: 900,
                pointerEvents: 'none',
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  fontSize: '0.62rem',
                  lineHeight: 1,
                  color: '#e0f2fe',
                  textShadow: '0 1px 3px rgba(0,0,0,0.95)',
                  pointerEvents: 'none',
                  ...(playerFacing === 'N'
                    ? { top: -8, left: '50%', transform: 'translateX(-50%)' }
                    : playerFacing === 'S'
                    ? { bottom: -8, left: '50%', transform: 'translateX(-50%)' }
                    : playerFacing === 'E'
                    ? { right: -8, top: '50%', transform: 'translateY(-50%)' }
                    : { left: -8, top: '50%', transform: 'translateY(-50%)' }),
                }}
              >
                {FACING_ARROW[playerFacing]}
              </span>
              {swordSwing && (
                <div
                  key={swordSwing.key}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: TILE_PX * 2.2,
                    height: TILE_PX * 2.2,
                    marginLeft: -(TILE_PX * 1.1),
                    marginTop: -(TILE_PX * 1.1),
                    pointerEvents: 'none',
                    zIndex: 30,
                    transform:
                      swordSwing.facing === 'N'
                        ? 'rotate(0deg)'
                        : swordSwing.facing === 'E'
                        ? 'rotate(90deg)'
                        : swordSwing.facing === 'S'
                        ? 'rotate(180deg)'
                        : 'rotate(-90deg)',
                  }}
                >
                  <div
                    className="anim-sword-sweep"
                    style={{
                      width: '100%',
                      height: '100%',
                      position: 'relative',
                      borderRadius: '50%',
                      borderTop: '6px solid #fef08a',
                      borderRight: '4px solid rgba(250, 204, 21, 0.55)',
                      borderLeft: '4px solid transparent',
                      borderBottom: '4px solid transparent',
                      boxShadow: '0 -6px 22px rgba(250, 204, 21, 0.95)',
                    }}
                  >
                    <svg
                      width="32"
                      height="32"
                      viewBox="0 0 24 24"
                      style={{
                        position: 'absolute',
                        left: '50%',
                        top: -14,
                        transform: 'translateX(-50%) rotate(-45deg)',
                        filter: 'drop-shadow(0 0 6px #fde047)',
                      }}
                    >
                      <path
                        d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"
                        stroke="#fef08a"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                      />
                    </svg>
                  </div>
                </div>
              )}
              YOU
            </div>
          </div>

          {/* TOP-LEFT OVERLAY: Area Header + Compact Collapsible Party Stats */}
          <div
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              zIndex: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              maxWidth: 'min(330px, calc(100vw - 24px))',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 6,
                padding: '7px 10px',
                borderRadius: 10,
                background: 'rgba(13, 17, 23, 0.85)',
                backdropFilter: 'blur(8px)',
                border: '1px solid var(--border)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
              }}
            >
              <Compass size={15} color="var(--gold)" />
              <strong style={{ fontSize: '0.9rem', color: '#f8fafc' }}>{activeMap.name}</strong>
              {maps.length > 1 && (
                <select
                  value={activeMap.id}
                  onChange={(e) => switchMapArea(e.target.value)}
                  style={{ fontSize: '0.74rem', padding: '2px 5px' }}
                >
                  {maps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                ref={vspInputRef}
                type="file"
                accept=".vsp"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    try {
                      const save = await importSaveVsp(f);
                      setCurrentMapId(save.currentMapId);
                      setPartyPos(save.playerPos);
                      partyPosRef.current = save.playerPos;
                      setPlayerFacing(save.playerFacing ?? 'E');
                      setHeroes(save.heroes);
                      setGlobalVars(save.globalVars ?? {});
                      setOpenedChestIds(save.openedChestIds ?? []);
                      setResolvedEventIds(save.resolvedEventIds ?? []);
                      setDefeatedPlacementIds(save.defeatedPlacementIds ?? []);
                      setUnlockedDoorIds(save.unlockedDoorIds ?? []);
                      setEquippedGear(save.equippedGear ?? {});
                      onRestoreState?.(save.partyGold ?? 0, save.inventory ?? []);
                      setBanner(`Loaded save from ${new Date(save.savedAt).toLocaleString()}!`);
                      onLog({
                        category: 'system',
                        title: 'Loaded .vsp Save',
                        details: [`Restored "${save.scenarioName}" at (${save.playerPos.x}, ${save.playerPos.y})`],
                      });
                    } catch (err) {
                      setBanner(`Failed to load .vsp: ${(err as Error).message}`);
                    }
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => vspInputRef.current?.click()}
                title="Load .vsp Save File"
              >
                <Upload size={13} color="var(--emerald)" />
              </button>
              <button type="button" className="btn btn-sm" onClick={restartAdventure} title="Restart Adventure">
                <RotateCcw size={13} />
              </button>
              <button
                type="button"
                className={`btn btn-sm ${showTouchControls ? 'btn-primary' : ''}`}
                onClick={() => setShowTouchControls((v) => !v)}
                title="Toggle Mobile Joystick & Interact Controls"
              >
                <Gamepad2 size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const next = !muted;
                  audioEngine.setMuted(next);
                  setMuted(next);
                }}
                title={muted ? 'Unmute Audio' : 'Mute Audio'}
              >
                {muted ? <VolumeX size={13} color="var(--crimson)" /> : <Volume2 size={13} color="var(--emerald)" />}
              </button>
              {onExitToStudio && (
                <button type="button" className="btn btn-sm" onClick={onExitToStudio} title="Exit to Studio">
                  <LogOut size={13} /> Studio
                </button>
              )}
            </div>

            {/* Compact Collapsible Party Stats (Top-Left) */}
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(13, 17, 23, 0.88)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(250, 204, 21, 0.4)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', gap: 8 }}
                onClick={() => setStatsCollapsed((v) => !v)}
              >
                <strong style={{ fontSize: '0.78rem', color: 'var(--gold)' }}>Party Stats</strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  {Object.entries(globalVars).map(([name, v]) => (
                    <span key={name} className="badge badge-purple" style={{ fontSize: '0.65rem' }}>
                      <Flame size={9} /> {name}: {formatVarStateSummary(v)}
                    </span>
                  ))}
                  {statsCollapsed ? <ChevronDown size={14} color="var(--muted)" /> : <ChevronUp size={14} color="var(--muted)" />}
                </div>
              </div>
              {!statsCollapsed &&
                displayHeroes.map((h) => {
                  const hpPct = h.maxHp > 0 ? Math.max(0, Math.min(100, (h.currentHp / h.maxHp) * 100)) : 0;
                  const spMax = h.maxSp ?? 100;
                  const spCur = h.currentSp ?? spMax;
                  const spPct = spMax > 0 ? Math.max(0, Math.min(100, (spCur / spMax) * 100)) : 0;
                  const manaMax = h.maxMana ?? 50;
                  const manaCur = h.currentMana ?? manaMax;
                  const manaPct = manaMax > 0 ? Math.max(0, Math.min(100, (manaCur / manaMax) * 100)) : 0;
                  const gear = equippedGear[h.sourceId];
                  const xpNeeded = evalLevelFormula(
                    scenario.rules?.xpToNextLevelFormula ?? 'level * 100',
                    h.level ?? 1,
                    (h.level ?? 1) * 100
                  );
                  return (
                    <div key={h.instanceId} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem' }}>
                        <strong>
                          {h.name} <span style={{ color: 'var(--gold)', fontWeight: 600 }}>Lv.{h.level ?? 1}</span>
                        </strong>
                        <span>
                          <Heart size={10} color="var(--emerald)" style={{ verticalAlign: 'middle' }} /> {h.currentHp}/{h.maxHp}
                          {h.shield > 0 ? ` (+${h.shield})` : ''} • Sanity {spCur}/{spMax} • Mana {manaCur}/{manaMax}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.64rem', color: 'var(--muted)' }}>
                        <span>XP {h.xp ?? 0}/{xpNeeded} • AC {h.ac} • Atk +{h.atkBonus ?? 0}</span>
                        {(gear?.weapon || gear?.armor) && (
                          <span style={{ color: '#fde68a' }}>
                            {gear.weapon ? `⚔ ${gear.weapon.name}` : ''}
                            {gear.weapon && gear.armor ? ' • ' : ''}
                            {gear.armor ? `🛡 ${gear.armor.name}` : ''}
                          </span>
                        )}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 5 }}>
                        <div className="hp-bar-fill" style={{ width: `${hpPct}%` }} />
                      </div>
                      <div className="hp-bar-bg" style={{ height: 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${spPct}%`, background: '#38bdf8' }} />
                      </div>
                      <div className="hp-bar-bg" style={{ height: 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${manaPct}%`, background: '#a855f7' }} />
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* TOP-RIGHT OVERLAY: Collapsible Notifications + Bag / Items */}
          <div
            style={{
              position: 'absolute',
              top: 12,
              right: 12,
              zIndex: 20,
              width: 'min(320px, calc(100vw - 24px))',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(24, 18, 38, 0.88)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(168, 85, 247, 0.55)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span
                  onClick={() => setNotifCollapsed((v) => !v)}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 700, color: '#e9d5ff', cursor: 'pointer' }}
                >
                  <Bell size={13} /> Log
                  {notifCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="badge badge-gold"><Coins size={12} /> {partyGold}g</span>
                  <button
                    type="button"
                    className={`btn btn-sm ${bagOpen ? 'btn-primary' : ''}`}
                    onClick={() => setBagOpen((v) => !v)}
                  >
                    <Briefcase size={12} /> Bag ({inventory.reduce((acc, i) => acc + i.quantity, 0)})
                  </button>
                </div>
              </div>
              {!notifCollapsed && (
                <>
                  <div style={{ fontSize: '0.76rem', color: '#f3e8ff' }}>
                    {banner ?? 'Move with WASD / Arrows • Press [E] near chests, doors & portals.'}
                  </div>
                  {logs.slice(0, 2).map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        fontSize: '0.7rem',
                        color: '#cbd5e1',
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                        paddingTop: 4,
                      }}
                    >
                      <strong style={{ color: '#e9d5ff' }}>{entry.title}</strong>
                      {entry.details[0] ? ` — ${entry.details[0]}` : ''}
                    </div>
                  ))}
                </>
              )}
            </div>

            {bagOpen && (
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'rgba(13, 17, 23, 0.94)',
                  border: '1px solid var(--cyan)',
                  boxShadow: '0 10px 26px rgba(0,0,0,0.6)',
                  maxHeight: 240,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: '0.82rem', color: 'var(--cyan)' }}>Party Bag</strong>
                {pendingBagItem && (
                  <div
                    style={{
                      padding: 8,
                      borderRadius: 6,
                      background: 'rgba(56, 189, 248, 0.12)',
                      border: '1px solid var(--cyan)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#e0f2fe' }}>
                        Use {pendingBagItem.item.name} on:
                      </span>
                      <button type="button" className="btn btn-sm" onClick={() => setPendingBagItem(null)}>
                        Cancel
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {heroes.map((h) => (
                        <button
                          key={h.instanceId}
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleUseItem(pendingBagItem, h.instanceId)}
                        >
                          {h.name} ({h.currentHp}/{h.maxHp})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {pendingEquipItem && (
                  <div
                    style={{
                      padding: 8,
                      borderRadius: 6,
                      background: 'rgba(250, 204, 21, 0.12)',
                      border: '1px solid var(--gold)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#fef08a' }}>
                        Equip {pendingEquipItem.item.name} on:
                      </span>
                      <button type="button" className="btn btn-sm" onClick={() => setPendingEquipItem(null)}>
                        Cancel
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {heroes.map((h) => (
                        <button
                          key={h.instanceId}
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => equipItemOnHero(pendingEquipItem, h.instanceId)}
                        >
                          {h.name} (Lv.{h.level ?? 1})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {inventory.length === 0 ? (
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No items collected yet.</span>
                ) : (
                  inventory.map((entry) => {
                    const isGear = entry.item.type === 'weapon' || entry.item.type === 'armor';
                    return (
                      <div
                        key={entry.item.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'var(--surface-2)',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '0.78rem', fontWeight: 600 }}>
                            {entry.item.name} ×{entry.quantity}
                            {entry.item.type === 'weapon' && (
                              <span className="badge badge-crimson" style={{ marginLeft: 6, fontSize: '0.65rem' }}>
                                +{entry.item.atkBonus ?? 3} Atk
                              </span>
                            )}
                            {entry.item.type === 'armor' && (
                              <span className="badge badge-cyan" style={{ marginLeft: 6, fontSize: '0.65rem' }}>
                                +{entry.item.acBonus ?? 2} AC
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>{entry.item.description}</div>
                        </div>
                        {isGear ? (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => setPendingEquipItem(entry)}>
                            Equip
                          </button>
                        ) : (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => handleUseItem(entry)}>
                            Use
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* MOBILE TOUCH CONTROLS: Virtual Analog Joystick (Bottom-Left) & Interact Button (Bottom-Right) */}
          {showTouchControls && (
            <>
              <div
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = rect.left + rect.width / 2;
                  const cy = rect.top + rect.height / 2;
                  const maxR = rect.width * 0.36;
                  const dx = e.clientX - cx;
                  const dy = e.clientY - cy;
                  const dist = Math.hypot(dx, dy);
                  const clamp = dist > maxR ? maxR / dist : 1;
                  const kx = dx * clamp;
                  const ky = dy * clamp;
                  joystickVecRef.current = { x: kx / maxR, y: ky / maxR };
                  setJoystickKnob({ x: kx, y: ky });
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 0 && e.pointerType === 'mouse') return;
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = rect.left + rect.width / 2;
                  const cy = rect.top + rect.height / 2;
                  const maxR = rect.width * 0.36;
                  const dx = e.clientX - cx;
                  const dy = e.clientY - cy;
                  const dist = Math.hypot(dx, dy);
                  const clamp = dist > maxR ? maxR / dist : 1;
                  const kx = dx * clamp;
                  const ky = dy * clamp;
                  joystickVecRef.current = { x: kx / maxR, y: ky / maxR };
                  setJoystickKnob({ x: kx, y: ky });
                }}
                onPointerUp={() => {
                  joystickVecRef.current = { x: 0, y: 0 };
                  setJoystickKnob({ x: 0, y: 0 });
                }}
                onPointerCancel={() => {
                  joystickVecRef.current = { x: 0, y: 0 };
                  setJoystickKnob({ x: 0, y: 0 });
                }}
                style={{
                  position: 'absolute',
                  bottom: 22,
                  left: 22,
                  zIndex: 25,
                  width: 118,
                  height: 118,
                  borderRadius: '50%',
                  background: 'rgba(13, 17, 23, 0.55)',
                  backdropFilter: 'blur(6px)',
                  border: '2px solid rgba(56, 189, 248, 0.45)',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  touchAction: 'none',
                }}
              >
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: '50%',
                    background: 'radial-gradient(circle, rgba(56, 189, 248, 0.9), rgba(2, 132, 199, 0.85))',
                    border: '2px solid #e0f2fe',
                    boxShadow: '0 4px 12px rgba(56, 189, 248, 0.5)',
                    transform: `translate3d(${joystickKnob.x}px, ${joystickKnob.y}px, 0)`,
                    pointerEvents: 'none',
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => swingSword()}
                style={{
                  position: 'absolute',
                  bottom: 32,
                  right: 118,
                  zIndex: 25,
                  width: 72,
                  height: 72,
                  borderRadius: '50%',
                  background: 'radial-gradient(circle, #ef4444, #991b1b)',
                  border: '2px solid #fecaca',
                  boxShadow: '0 0 18px rgba(239, 68, 68, 0.55)',
                  color: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  fontSize: '0.66rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  touchAction: 'manipulation',
                }}
                title="Swing Sword (Space)"
              >
                <Swords size={20} />
                <span>Sword</span>
              </button>

              <button
                type="button"
                disabled={!nearbyInteractable}
                onClick={() => {
                  if (nearbyInteractable) interactWith(nearbyInteractable.placement);
                }}
                style={{
                  position: 'absolute',
                  bottom: 32,
                  right: 26,
                  zIndex: 25,
                  width: 82,
                  height: 82,
                  borderRadius: '50%',
                  background: nearbyInteractable
                    ? 'radial-gradient(circle, #facc15, #ca8a04)'
                    : 'rgba(13, 17, 23, 0.65)',
                  border: nearbyInteractable ? '2px solid #fef08a' : '2px solid rgba(148, 163, 184, 0.35)',
                  boxShadow: nearbyInteractable
                    ? '0 0 22px rgba(250, 204, 21, 0.65)'
                    : '0 8px 24px rgba(0,0,0,0.45)',
                  color: nearbyInteractable ? '#0f172a' : '#94a3b8',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  cursor: nearbyInteractable ? 'pointer' : 'default',
                  touchAction: 'manipulation',
                }}
              >
                <Hand size={22} />
                <span>{nearbyInteractable ? nearbyInteractable.actionLabel.split(' ')[0] : 'Interact'}</span>
              </button>
            </>
          )}
        </>
      )}

      {/* ===================== FULLSCREEN BATTLE SCREEN ===================== */}
      {(inCombat || Boolean(victoryResult)) && (
        <div
          ref={battleContainerRef}
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('[data-combatant-token]')) {
              setHoveredCombatantId(null);
            }
          }}
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            background: 'radial-gradient(circle at 50% 42%, #1e293b 0%, #0f172a 60%, #090d12 100%)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: 20,
            boxSizing: 'border-box',
          }}
        >
          {/* Top-center Battle Banner */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="badge badge-crimson" style={{ fontSize: '0.82rem', padding: '5px 10px' }}>
                <Swords size={13} /> {activeActor?.name}'s Turn
              </span>
              {banner && (
                <span style={{ fontSize: '0.82rem', color: '#e2e8f0', background: 'rgba(0,0,0,0.45)', padding: '4px 10px', borderRadius: 6 }}>
                  {banner}
                </span>
              )}
            </div>
            {onExitToStudio && (
              <button type="button" className="btn btn-sm" onClick={onExitToStudio}>
                <LogOut size={13} /> Studio
              </button>
            )}
          </div>

          {combatEntryTag && (
            <div
              style={{
                position: 'absolute',
                top: 14,
                left: '50%',
                transform: 'translateX(-50%) skewX(-12deg)',
                zIndex: 12,
                pointerEvents: 'none',
                padding: '5px 22px',
                background:
                  combatEntryTag === 'ambush'
                    ? 'linear-gradient(135deg, rgba(6,78,59,0.96), rgba(16,185,129,0.92))'
                    : 'linear-gradient(135deg, rgba(127,29,29,0.96), rgba(220,38,38,0.92))',
                border: combatEntryTag === 'ambush' ? '2px solid #fde047' : '2px solid #fca5a5',
                boxShadow:
                  combatEntryTag === 'ambush'
                    ? '0 0 22px rgba(250,204,21,0.55), 0 6px 18px rgba(0,0,0,0.7)'
                    : '0 0 22px rgba(239,68,68,0.6), 0 6px 18px rgba(0,0,0,0.7)',
                color: combatEntryTag === 'ambush' ? '#fef08a' : '#fff',
                fontSize: '1.15rem',
                fontWeight: 900,
                letterSpacing: '0.1em',
                textShadow: '0 2px 8px rgba(0,0,0,0.85)',
                userSelect: 'none',
              }}
            >
              {combatEntryTag === 'ambush' ? 'AMBUSH!!' : 'DANGER!!'}
            </div>
          )}

          {/* Center Arena: Left Party Tokens vs Right Enemy Tokens */}
          <div
            style={{
              flex: 1,
              position: 'relative',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '0 6vw',
              gap: 40,
            }}
          >
            {/* Left Side: Player Party */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 28, zIndex: 5 }}>
              {battleHeroes.map((h) => {
                const isTurn = activeActor?.instanceId === h.instanceId;
                const isAllyPickable = pendingTargetAction?.targetSide === 'ally' && h.currentHp > 0;
                const isSelectedTarget = selectedTargetId === h.instanceId;
                const hpPct = h.maxHp > 0 ? Math.max(0, Math.min(100, (h.currentHp / h.maxHp) * 100)) : 0;
                const spMax = h.maxSp ?? 100;
                const spCur = h.currentSp ?? spMax;
                const spPct = spMax > 0 ? Math.max(0, Math.min(100, (spCur / spMax) * 100)) : 0;
                const manaMax = h.maxMana ?? 50;
                const manaCur = h.currentMana ?? manaMax;
                const manaPct = manaMax > 0 ? Math.max(0, Math.min(100, (manaCur / manaMax) * 100)) : 0;
                const isLunging =
                  battleAnim?.attackerId === h.instanceId &&
                  battleAnim.kind === 'melee' &&
                  (battleAnim.phase === 'lunge' || battleAnim.phase === 'impact');
                const isHit = battleAnim?.targetId === h.instanceId && battleAnim.phase === 'impact';

                return (
                  <div
                    key={h.instanceId}
                    data-combatant-token="true"
                    onClick={() => {
                      if (h.currentHp <= 0) return;
                      if (pendingTargetAction?.targetSide === 'ally') {
                        if (pendingTargetAction.kind === 'skill') {
                          executeHeroSkillOnTarget(pendingTargetAction.skill, h.instanceId);
                        } else {
                          handleUseItem(pendingTargetAction.awarded, h.instanceId);
                        }
                        return;
                      }
                      setSelectedTargetId(h.instanceId);
                    }}
                    onMouseEnter={() => setHoveredCombatantId(h.instanceId)}
                    onMouseLeave={() => setHoveredCombatantId((cur) => (cur === h.instanceId ? null : cur))}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      cursor: h.currentHp > 0 ? 'pointer' : 'default',
                      opacity: h.currentHp <= 0 ? 0.35 : 1,
                      transform: isLunging ? 'translateX(260px) scale(1.08)' : isHit ? 'translateX(-12px)' : 'translateX(0)',
                      transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    {/* HP / Mana Bars to the left of token */}
                    <div style={{ width: 115, textAlign: 'right' }}>
                      <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#f8fafc', marginBottom: 3 }}>
                        {h.name}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#86efac' }}>
                        HP {h.currentHp}/{h.maxHp} {h.shield > 0 ? `(+${h.shield})` : ''}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 6, marginBottom: 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${hpPct}%` }} />
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#7dd3fc' }}>
                        Sanity {spCur}/{spMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 5, marginBottom: 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${spPct}%`, background: '#38bdf8' }} />
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#d8b4fe' }}>
                        Mana {manaCur}/{manaMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 4 }}>
                        <div className="hp-bar-fill" style={{ width: `${manaPct}%`, background: '#a855f7' }} />
                      </div>
                    </div>

                    {/* Blue Hero Circle + Active Turn Ring */}
                    <div
                      data-combatant-id={h.instanceId}
                      style={{
                        position: 'relative',
                        width: 68,
                        height: 68,
                        borderRadius: '50%',
                        background: 'radial-gradient(circle, #38bdf8, #0284c7)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#fff',
                        fontWeight: 900,
                        fontSize: '0.88rem',
                        boxShadow: isAllyPickable
                          ? '0 0 0 5px #10b981, 0 0 24px rgba(16, 185, 129, 0.85)'
                          : enemyAiPreview?.targetId === h.instanceId &&
                            (enemyAiPreview.step === 'moving_target' || enemyAiPreview.step === 'clicking_target')
                          ? '0 0 0 5px #ef4444, 0 0 24px rgba(239, 68, 68, 0.85)'
                          : isTurn
                          ? '0 0 0 6px #0f172a, 0 0 0 11px #facc15, 0 0 24px rgba(250, 204, 21, 0.7)'
                          : isSelectedTarget
                          ? '0 0 0 4px #34d399, 0 0 18px rgba(52, 211, 153, 0.65)'
                          : isHit
                          ? '0 0 22px #ef4444'
                          : '0 6px 18px rgba(0,0,0,0.55)',
                        border: '2px solid #e0f2fe',
                      }}
                    >
                      {h.name.slice(0, 5)}
                      {floatingPopups
                        .filter((p) => p.targetId === h.instanceId)
                        .map((p, pidx) => (
                          <span
                            key={p.id}
                            style={{
                              position: 'absolute',
                              top: -22 - pidx * 18,
                              left: '50%',
                              transform: 'translateX(-50%)',
                              color: p.color,
                              fontWeight: 900,
                              fontSize: '0.9rem',
                              textShadow: '0 2px 6px rgba(0,0,0,0.9)',
                              whiteSpace: 'nowrap',
                              pointerEvents: 'none',
                            }}
                          >
                            {p.text}
                          </span>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Ranged / Magic Projectile Visual */}
            {battleAnim && (battleAnim.kind === 'ranged' || battleAnim.kind === 'magic') && (
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform:
                    battleAnim.phase === 'lunge'
                      ? 'translate(-120px, -50%) scale(1)'
                      : 'translate(140px, -50%) scale(1.5)',
                  transition: 'transform 0.2s ease-out',
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  background: battleAnim.kind === 'magic' ? '#c084fc' : '#facc15',
                  boxShadow: `0 0 24px ${battleAnim.kind === 'magic' ? '#a855f7' : '#eab308'}`,
                  pointerEvents: 'none',
                  zIndex: 20,
                }}
              />
            )}

            {/* Right Side: Enemy Tokens */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 28, zIndex: 5 }}>
              {battleEnemies.map((c) => {
                const isTarget = selectedTargetId === c.instanceId;
                const isTurn = activeActor?.instanceId === c.instanceId;
                const hpPct = c.maxHp > 0 ? Math.max(0, Math.min(100, (c.currentHp / c.maxHp) * 100)) : 0;
                const spMax = c.maxSp ?? 100;
                const spCur = c.currentSp ?? spMax;
                const spPct = spMax > 0 ? Math.max(0, Math.min(100, (spCur / spMax) * 100)) : 0;
                const isLunging =
                  battleAnim?.attackerId === c.instanceId &&
                  battleAnim.kind === 'melee' &&
                  (battleAnim.phase === 'lunge' || battleAnim.phase === 'impact');
                const isHit = battleAnim?.targetId === c.instanceId && battleAnim.phase === 'impact';

                return (
                  <div
                    key={c.instanceId}
                    data-combatant-token="true"
                    onClick={() => {
                      if (c.currentHp <= 0) return;
                      if (pendingTargetAction?.targetSide === 'enemy') {
                        if (pendingTargetAction.kind === 'skill') {
                          executeHeroSkillOnTarget(pendingTargetAction.skill, c.instanceId);
                        } else {
                          handleUseItem(pendingTargetAction.awarded, c.instanceId);
                        }
                        return;
                      }
                      setSelectedTargetId(c.instanceId);
                    }}
                    onMouseEnter={() => setHoveredCombatantId(c.instanceId)}
                    onMouseLeave={() => setHoveredCombatantId((cur) => (cur === c.instanceId ? null : cur))}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      cursor: c.currentHp > 0 ? 'pointer' : 'default',
                      opacity: c.currentHp <= 0 ? 0.3 : 1,
                      transform: isLunging ? 'translateX(-260px) scale(1.08)' : isHit ? 'translateX(14px)' : 'translateX(0)',
                      transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    {/* Red Enemy Circle */}
                    <div
                      data-combatant-id={c.instanceId}
                      style={{
                        position: 'relative',
                        width: 72,
                        height: 72,
                        borderRadius: '50%',
                        background: 'radial-gradient(circle, #ef4444, #991b1b)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#fff',
                        fontWeight: 900,
                        fontSize: '0.82rem',
                        boxShadow:
                          enemyAiPreview?.targetId === c.instanceId &&
                          (enemyAiPreview.step === 'moving_target' || enemyAiPreview.step === 'clicking_target')
                            ? '0 0 0 5px #10b981, 0 0 24px rgba(16, 185, 129, 0.85)'
                            : isTurn
                            ? '0 0 0 5px #0f172a, 0 0 0 9px #a855f7, 0 0 22px rgba(168, 85, 247, 0.7)'
                            : isTarget && c.currentHp > 0
                            ? '0 0 0 4px #facc15, 0 0 20px rgba(250, 204, 21, 0.65)'
                            : isHit
                            ? '0 0 24px #ffffff'
                            : '0 6px 18px rgba(0,0,0,0.55)',
                        border: '2px solid #fecaca',
                      }}
                    >
                      {c.name.slice(0, 6)}
                      {floatingPopups
                        .filter((p) => p.targetId === c.instanceId)
                        .map((p, pidx) => (
                          <span
                            key={p.id}
                            style={{
                              position: 'absolute',
                              top: -22 - pidx * 18,
                              left: '50%',
                              transform: 'translateX(-50%)',
                              color: p.color,
                              fontWeight: 900,
                              fontSize: '0.9rem',
                              textShadow: '0 2px 6px rgba(0,0,0,0.9)',
                              whiteSpace: 'nowrap',
                              pointerEvents: 'none',
                            }}
                          >
                            {p.text}
                          </span>
                        ))}
                    </div>

                    {/* HP / Mana Bars to the right of enemy token */}
                    <div style={{ width: 120 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                        <strong style={{ fontSize: '0.82rem', color: '#f8fafc' }}>{c.name}</strong>
                        {isTarget && c.currentHp > 0 && (
                          <span className="badge badge-gold" style={{ fontSize: '0.62rem' }}>TARGET</span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#fca5a5' }}>
                        HP {c.currentHp}/{c.maxHp} {c.shield > 0 ? `(+${c.shield})` : ''}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 6, marginBottom: 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${hpPct}%`, background: '#ef4444' }} />
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#7dd3fc' }}>
                        SP {spCur}/{spMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: 5 }}>
                        <div className="hp-bar-fill" style={{ width: `${spPct}%`, background: '#38bdf8' }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Hover Tooltip: Shows full stats, buffs, and Burn/Bleed/etc stacks */}
            {hoveredCombatant && (
              <div
                style={{
                  position: 'absolute',
                  top: 10,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 30,
                  minWidth: 260,
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'rgba(13, 17, 23, 0.95)',
                  border: '1px solid var(--gold)',
                  boxShadow: '0 10px 28px rgba(0,0,0,0.7)',
                  pointerEvents: 'none',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong style={{ color: 'var(--gold)' }}>{hoveredCombatant.name}</strong>
                  <span className="badge badge-cyan">AC {hoveredCombatant.ac}</span>
                </div>
                <div style={{ fontSize: '0.76rem', color: '#e2e8f0', marginBottom: 6 }}>
                  HP: {hoveredCombatant.currentHp}/{hoveredCombatant.maxHp} • Shield: {hoveredCombatant.shield} • SP: {hoveredCombatant.currentSp ?? 100}/{hoveredCombatant.maxSp ?? 100}
                </div>
                {hoveredCombatant.buffs.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                    {hoveredCombatant.buffs.map((b, i) => (
                      <span key={i} className="badge badge-emerald" style={{ fontSize: '0.68rem' }}>
                        {b.stat.toUpperCase()} {b.amount >= 0 ? `+${b.amount}` : b.amount} ({b.turnsRemaining}t)
                      </span>
                    ))}
                  </div>
                )}
                {renderVarBadges(hoveredCombatant.localVars)}
                {(!hoveredCombatant.localVars ||
                  Object.values(hoveredCombatant.localVars).every((v) => !isVarStateActive(v))) &&
                  hoveredCombatant.buffs.length === 0 && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>No active status effects.</div>
                  )}
              </div>
            )}
            {luckAnim && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 14,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 35,
                  pointerEvents: 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 18px',
                  borderRadius: 14,
                  background: 'rgba(15, 23, 42, 0.92)',
                  border: '1px solid rgba(250, 204, 21, 0.5)',
                  boxShadow: '0 10px 28px rgba(0,0,0,0.75)',
                }}
              >
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#e2e8f0' }}>
                  {luckAnim.actorName} — <span style={{ color: 'var(--gold)' }}>{luckAnim.skillName}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
                  {luckAnim.events.map((ev, idx) =>
                    ev.kind === 'coin' ? (
                      <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                        <div
                          className={luckAnim.phase === 'rolling' ? 'anim-coin-spin' : ''}
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: '50%',
                            background:
                              luckAnim.phase === 'rolling'
                                ? 'radial-gradient(circle, #fde047, #ca8a04)'
                                : ev.result === 'Heads'
                                ? 'radial-gradient(circle, #fde047, #eab308)'
                                : 'radial-gradient(circle, #cbd5e1, #475569)',
                            border: '3px solid #fef08a',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 900,
                            fontSize: '0.78rem',
                            color: luckAnim.phase === 'rolling' || ev.result === 'Heads' ? '#422006' : '#f8fafc',
                            boxShadow:
                              luckAnim.phase === 'settled' && ev.result === 'Heads'
                                ? '0 0 18px rgba(250, 204, 21, 0.85)'
                                : '0 4px 12px rgba(0,0,0,0.5)',
                          }}
                        >
                          {luckAnim.phase === 'rolling' ? '?' : ev.result === 'Heads' ? 'HEADS' : 'TAILS'}
                        </div>
                        <span style={{ fontSize: '0.68rem', color: '#94a3b8' }}>{ev.label}</span>
                      </div>
                    ) : (
                      <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                        <div
                          className={luckAnim.phase === 'rolling' ? 'anim-dice-tumble' : ''}
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: 10,
                            background:
                              luckAnim.phase === 'rolling'
                                ? 'linear-gradient(135deg, #6366f1, #4338ca)'
                                : ev.pass
                                ? 'linear-gradient(135deg, #10b981, #047857)'
                                : 'linear-gradient(135deg, #ef4444, #991b1b)',
                            border: '2px solid #e0e7ff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 900,
                            fontSize: '1.05rem',
                            color: '#fff',
                            boxShadow:
                              luckAnim.phase === 'settled'
                                ? ev.pass
                                  ? '0 0 18px rgba(16, 185, 129, 0.85)'
                                  : '0 0 18px rgba(239, 68, 68, 0.8)'
                                : '0 4px 12px rgba(0,0,0,0.5)',
                          }}
                        >
                          {luckAnim.phase === 'rolling' ? `d${ev.sides}` : ev.roll}
                        </div>
                        <span style={{ fontSize: '0.68rem', color: '#94a3b8' }}>
                          {ev.label} {luckAnim.phase === 'settled' ? (ev.pass ? '✓' : '✗') : ''}
                        </span>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom-Center HUD: Active Player HP/SP + Usable Skills */}
          <div
            style={{
              width: 'min(760px, 100%)',
              margin: '0 auto',
              borderRadius: 12,
              overflow: 'hidden',
              border: '1px solid var(--border)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
              zIndex: 10,
            }}
          >
            {/* Purple Bar: Active Turn Player HP & SP */}
            <div
              style={{
                background: 'linear-gradient(90deg, #7e22ce, #a855f7)',
                padding: '10px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <strong style={{ color: '#fff', fontSize: '0.92rem' }}>
                {activeActor?.kind === 'character' ? `${activeActor.name} — Ready` : `${activeActor?.name} — Enemy Turn`}
              </strong>
              {activeActor && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: '0.82rem', color: '#fff', fontWeight: 700 }}>
                  <span>HP: {activeActor.currentHp}/{activeActor.maxHp}{activeActor.shield > 0 ? ` (+${activeActor.shield})` : ''}</span>
                  <span>SP: {activeActor.currentSp ?? 100}/{activeActor.maxSp ?? 100}</span>
                </div>
              )}
            </div>

            {/* Dark Grey Bar: Usable Skills / Bag / Escape */}
            <div style={{ background: '#1e242c', padding: 12 }}>
              {activeActor?.kind === 'character' ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'skills' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('skills')}
                    >
                      <Swords size={13} /> Skills
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleLuckStrike}>
                      <Trophy size={13} /> Luck Strike
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'items' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('items')}
                    >
                      <Sparkles size={13} /> Bag ({inventory.length})
                    </button>
                    {!isBossCombat && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={handleEscapeBattle} style={{ marginLeft: 'auto' }}>
                        Escape
                      </button>
                    )}
                  </div>

                  {pendingConfirmSkill ? (
                    <div
                      style={{
                        padding: '12px 16px',
                        borderRadius: 8,
                        background: 'rgba(250, 204, 21, 0.12)',
                        border: '1px solid var(--gold)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ color: 'var(--gold)', fontSize: '0.9rem' }}>
                        Confirm "{pendingConfirmSkill.name}"? (Targets a random{' '}
                        {pendingConfirmSkill.target === 'random_enemy' ? 'Enemy' : 'Ally'})
                      </strong>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => executeHeroSkillOnTarget(pendingConfirmSkill)}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => setPendingConfirmSkill(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : pendingTargetAction ? (
                    <div
                      style={{
                        padding: '14px 16px',
                        borderRadius: 8,
                        background: 'rgba(250, 204, 21, 0.12)',
                        border: '1px solid var(--gold)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                      }}
                    >
                      <strong style={{ color: 'var(--gold)', fontSize: '0.9rem' }}>
                        {pendingTargetAction.targetSide === 'ally'
                          ? 'Click an Ally token on the left to use '
                          : 'Click an Enemy token on the right to use '}
                        "{pendingTargetAction.kind === 'skill' ? pendingTargetAction.skill.name : pendingTargetAction.awarded.item.name}"
                      </strong>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setPendingTargetAction(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : battleSubMenu === 'skills' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
                      {activeActor.skills.map((skill) => {
                        const cost = skill.spCost ?? 0;
                        const mCost = skill.manaCost ?? 0;
                        const canAfford =
                          (activeActor.currentSp ?? 100) >= cost &&
                          (activeActor.currentMana ?? 50) >= mCost;
                        const atkType =
                          skill.attackType ??
                          (skill.target === 'single_enemy' || skill.target === 'random_enemy' || skill.target === 'all_enemies'
                            ? 'melee'
                            : 'support');
                        return (
                          <button
                            key={skill.id}
                            type="button"
                            disabled={!canAfford || Boolean(battleAnim)}
                            onClick={() => handleHeroSkill(skill)}
                            style={{
                              textAlign: 'left',
                              padding: '8px 10px',
                              borderRadius: 8,
                              border: '1px solid var(--border)',
                              background: canAfford ? 'var(--surface-2)' : 'rgba(15, 23, 42, 0.5)',
                              color: 'var(--text)',
                              cursor: canAfford ? 'pointer' : 'not-allowed',
                              opacity: canAfford ? 1 : 0.5,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 3,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: '0.84rem' }}>{skill.name}</strong>
                              <div style={{ display: 'flex', gap: 4 }}>
                                <span className="badge badge-purple" style={{ fontSize: '0.65rem' }}>{atkType}</span>
                                {cost > 0 && <span className="badge badge-cyan" style={{ fontSize: '0.65rem' }}>{cost} SP</span>}
                                {mCost > 0 && <span className="badge badge-purple" style={{ fontSize: '0.65rem' }}>{mCost} Mana</span>}
                              </div>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--gold)' }}>{summarizeOutcomeRange(skill.blocks)}</div>
                            {skill.description && (
                              <div style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>{skill.description}</div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {inventory.length === 0 ? (
                        <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Bag is empty.</span>
                      ) : (
                        inventory.map((entry) => (
                          <button
                            key={entry.item.id}
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleUseItem(entry)}
                          >
                            Use {entry.item.name} (×{entry.quantity})
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ position: 'relative' }}>
                  <div style={{ fontSize: '0.76rem', color: '#e9d5ff', marginBottom: 8, fontWeight: 700 }}>
                    {activeActor?.name} is selecting a skill...
                  </div>
                  <div
                    ref={skillGridRef}
                    style={{
                      position: 'relative',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                      gap: 8,
                    }}
                  >
                    {(activeActor?.skills ?? []).map((skill) => {
                      const isPicked = enemyAiPreview?.skillId === skill.id;
                      const isClicking = isPicked && enemyAiPreview?.step === 'clicking_skill';
                      const cost = skill.spCost ?? 0;
                      const atkType =
                        skill.attackType ??
                        (skill.target === 'single_enemy' || skill.target === 'all_enemies' ? 'melee' : 'support');
                      return (
                        <div
                          key={skill.id}
                          data-skill-id={skill.id}
                          style={{
                            textAlign: 'left',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: `1px solid ${isPicked ? '#facc15' : 'var(--border)'}`,
                            background: isClicking
                              ? 'rgba(220, 38, 38, 0.35)'
                              : isPicked
                              ? 'rgba(250, 204, 21, 0.14)'
                              : 'var(--surface-2)',
                            transform: isClicking ? 'scale(0.96)' : 'scale(1)',
                            transition: 'all 0.14s ease',
                            color: 'var(--text)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 3,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <strong style={{ fontSize: '0.84rem' }}>{skill.name}</strong>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <span className="badge badge-purple" style={{ fontSize: '0.65rem' }}>{atkType}</span>
                              {cost > 0 && <span className="badge badge-cyan" style={{ fontSize: '0.65rem' }}>{cost} SP</span>}
                            </div>
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--gold)' }}>{summarizeOutcomeRange(skill.blocks)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Animated Fake Mouse Cursor for Enemy AI (spans skill bar + battle stage) */}
          {enemyAiPreview && (
            <div
              style={{
                position: 'absolute',
                left: enemyAiPreview.cursorX,
                top: enemyAiPreview.cursorY,
                transform:
                  enemyAiPreview.step === 'clicking_skill' || enemyAiPreview.step === 'clicking_target'
                    ? 'translate(-2px, -2px) scale(0.82)'
                    : 'translate(-2px, -2px) scale(1)',
                transition: 'left 0.4s cubic-bezier(0.22, 1, 0.36, 1), top 0.4s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s ease',
                pointerEvents: 'none',
                zIndex: 60,
              }}
            >
              {(enemyAiPreview.step === 'clicking_skill' || enemyAiPreview.step === 'clicking_target') && (
                <span
                  style={{
                    position: 'absolute',
                    left: -10,
                    top: -10,
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    border: `2px solid ${enemyAiPreview.step === 'clicking_target' ? '#ef4444' : '#facc15'}`,
                    boxShadow: `0 0 12px ${enemyAiPreview.step === 'clicking_target' ? '#ef4444' : '#facc15'}`,
                  }}
                />
              )}
              <svg width="24" height="24" viewBox="0 0 24 24" style={{ filter: 'drop-shadow(0 3px 5px rgba(0,0,0,0.85))' }}>
                <path
                  d="M4 2 L4 19 L9 14.5 L12.5 21.5 L15 20.2 L11.5 13.2 L18 13 Z"
                  fill="#ffffff"
                  stroke="#0f172a"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}
        </div>
      )}

      {/* Defeat Overlay */}
      {isDefeat && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
          }}
        >
          <div className="card" style={{ borderColor: 'var(--crimson)', background: 'var(--crimson-soft)', textAlign: 'center', padding: 24 }}>
            <h2 style={{ margin: '0 0 12px 0', color: '#fca5a5' }}>Party Defeated!</h2>
            <button type="button" className="btn btn-primary" onClick={restartAdventure}>
              <RotateCcw size={14} /> Restart Adventure
            </button>
          </div>
        </div>
      )}

      {/* Guardian vs Directional Encounter Prompt */}
      {ambushPrompt && (() => {
        const leadHero = livingHeroes[0] ?? heroes[0];
        const heroLevel = leadHero?.level ?? 1;
        const spMax = leadHero?.maxSp ?? 100;
        const spCur = leadHero?.currentSp ?? spMax;
        const spPct = spMax > 0 ? (spCur / spMax) * 100 : 100;
        const spCoinPct = Math.max(15, Math.min(90, Math.round(25 + spPct * 0.6)));
        const enemyTemplates = ambushPrompt.enemyIds
          .map((id) => scenario.enemies.find((e) => e.id === id))
          .filter(Boolean);
        const enemyLevel =
          enemyTemplates.length > 0
            ? Math.round(enemyTemplates.reduce((s, e) => s + (e?.level ?? 1), 0) / enemyTemplates.length)
            : 1;
        const levelClashPct = Math.max(15, Math.min(90, 50 + (heroLevel - enemyLevel) * 12));
        const encDir = ambushPrompt.encounterDirection ?? 'front';

        const badgeLabel = !ambushPrompt.isAmbushable
          ? 'GUARDIAN'
          : encDir === 'enemy_behind'
          ? 'AMBUSHED!'
          : encDir === 'player_behind'
          ? 'BACKSTAB!'
          : 'CLASH';

        return (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 55,
            padding: 20,
          }}
        >
          <div className="card" style={{ maxWidth: 480, width: '100%', borderColor: 'var(--crimson)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span className="badge badge-crimson">{badgeLabel}</span>
              <h3 style={{ margin: 0 }}>{ambushPrompt.enemyName}</h3>
            </div>
            <p style={{ color: '#d0d7de', margin: '0 0 14px 0' }}>
              {!ambushPrompt.isAmbushable ? (
                <>
                  You encountered <strong>{ambushPrompt.enemyName}</strong> ({ambushPrompt.enemyIds.length}{' '}
                  {ambushPrompt.enemyIds.length === 1 ? 'enemy' : 'enemies'}). This Guardian blocks the way — engage in battle or step back?
                </>
              ) : encDir === 'enemy_behind' ? (
                <>
                  <strong>{ambushPrompt.enemyName}</strong> struck you from behind!{' '}
                  <strong style={{ color: '#fca5a5' }}>Enemy Advantage — all enemies act first!</strong>
                </>
              ) : encDir === 'player_behind' ? (
                <>
                  You snuck up behind <strong>{ambushPrompt.enemyName}</strong>! Flip a coin (<strong>85% Heads</strong>) for{' '}
                  <strong style={{ color: '#86efac' }}>Hero Ambush (All Heroes First + 3 Shield)</strong>, or try to slip past.
                </>
              ) : (
                <>
                  Face-to-face clash with <strong>{ambushPrompt.enemyName}</strong> (Lv.{enemyLevel} vs your Lv.{heroLevel})! Coin Flip (
                  <strong>{levelClashPct}% Heads</strong>): Heads = Hero Ambush, Tails = Enemy Advantage!
                </>
              )}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {ambushPrompt.isAmbushable && encDir === 'enemy_behind' && (
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() => {
                    const p = ambushPrompt;
                    setAmbushPrompt(null);
                    startCombatWithEnemyIds(p.enemyIds, `${p.enemyName} (Enemy Advantage!)`, 'enemy', p.placement.id);
                  }}
                >
                  <span>⚠️ Brace for Ambush! (All Enemies Act First)</span>
                  <span className="badge badge-crimson">Enemy Advantage</span>
                </button>
              )}

              {ambushPrompt.isAmbushable && encDir === 'player_behind' && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      const flip = tossCoin(Math.random, 85);
                      const ok = flip === 'Heads';
                      triggerAnimatedCheck(
                        'coin',
                        `Backstab ${p.enemyName}`,
                        flip.toUpperCase(),
                        ok ? `HEADS (85%)! Hero Ambush — All Heroes First + 3 Shield!` : `TAILS! Normal randomized combat!`,
                        ok,
                        () => startCombatWithEnemyIds(p.enemyIds, p.enemyName, ok ? 'hero' : 'none', p.placement.id)
                      );
                    }}
                  >
                    <span>🗡️ Backstab Ambush! (All Heroes Act First)</span>
                    <span className="badge badge-gold">Coin (85% Heads)</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      const flip = tossCoin(Math.random, spCoinPct);
                      const ok = flip === 'Heads';
                      triggerAnimatedCheck(
                        'coin',
                        `Escape ${p.enemyName}`,
                        flip.toUpperCase(),
                        ok ? 'HEADS! Slipped away safely!' : 'TAILS! Caught in battle!',
                        ok,
                        () => {
                          if (ok) {
                            setPartyPos(p.prevPos);
                            setLiveEnemies((prev) =>
                              prev.map((e) => (e.id === p.placement.id ? { ...e, chasing: false } : e))
                            );
                            setBanner(`Escaped from ${p.enemyName}!`);
                          } else {
                            startCombatWithEnemyIds(p.enemyIds, `${p.enemyName} (Caught!)`, 'none', p.placement.id);
                          }
                        }
                      );
                    }}
                  >
                    <span>🥷 Escape / Slip Past</span>
                    <span className="badge badge-purple">Coin ({spCoinPct}% Heads • SP)</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      startCombatWithEnemyIds(p.enemyIds, p.enemyName, 'none', p.placement.id);
                    }}
                  >
                    <span>⚔️ Fight! (Random Turn Order)</span>
                    <span className="badge badge-crimson">Direct</span>
                  </button>
                </>
              )}

              {ambushPrompt.isAmbushable && encDir === 'front' && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      const flip = tossCoin(Math.random, levelClashPct);
                      const ok = flip === 'Heads';
                      triggerAnimatedCheck(
                        'coin',
                        `Clash ${p.enemyName}`,
                        flip.toUpperCase(),
                        ok
                          ? `HEADS (${levelClashPct}%)! Hero Ambush — All Heroes First + 3 Shield!`
                          : `TAILS! Enemy Advantage — All Enemies Act First!`,
                        ok,
                        () => startCombatWithEnemyIds(p.enemyIds, p.enemyName, ok ? 'hero' : 'enemy', p.placement.id)
                      );
                    }}
                  >
                    <span>⚔️ Clash for Initiative!</span>
                    <span className="badge badge-gold">Coin ({levelClashPct}% Heads • Lv)</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      const flip = tossCoin(Math.random, spCoinPct);
                      const ok = flip === 'Heads';
                      triggerAnimatedCheck(
                        'coin',
                        `Escape ${p.enemyName}`,
                        flip.toUpperCase(),
                        ok ? 'HEADS! Slipped away safely!' : 'TAILS! Caught in battle!',
                        ok,
                        () => {
                          if (ok) {
                            setPartyPos(p.prevPos);
                            setLiveEnemies((prev) =>
                              prev.map((e) => (e.id === p.placement.id ? { ...e, chasing: false } : e))
                            );
                            setBanner(`Escaped from ${p.enemyName}!`);
                          } else {
                            startCombatWithEnemyIds(p.enemyIds, `${p.enemyName} (Caught!)`, 'none', p.placement.id);
                          }
                        }
                      );
                    }}
                  >
                    <span>🥷 Escape / Slip Past</span>
                    <span className="badge badge-purple">Coin ({spCoinPct}% Heads • SP)</span>
                  </button>
                </>
              )}

              {!ambushPrompt.isAmbushable && (
                <>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      launchCombatWithTransition(p.enemyIds, p.enemyName, 'none', p.placement.id, false);
                    }}
                  >
                    <span>⚔️ Engage &amp; Fight!</span>
                    <span className="badge badge-crimson">Direct</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      const p = ambushPrompt;
                      setAmbushPrompt(null);
                      setPartyPos(p.prevPos);
                      setBanner(`Stepped back from ${p.enemyName}.`);
                    }}
                  >
                    <span>↩️ I&apos;m not ready (Step Back)</span>
                    <span className="badge badge-cyan">Retreat</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Persona/JRPG-style Combat Entry Transition */}
      {combatTransition && (
        <div
          key={combatTransition.key}
          className="combat-transition-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            pointerEvents: 'all',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background:
              combatTransition.variant === 'ambush'
                ? 'radial-gradient(circle, rgba(18,32,26,0.97) 0%, rgba(4,6,12,0.99) 75%)'
                : combatTransition.variant === 'danger'
                ? 'radial-gradient(circle, rgba(36,10,14,0.97) 0%, rgba(6,4,8,0.99) 75%)'
                : 'radial-gradient(circle, rgba(14,18,34,0.97) 0%, rgba(4,6,12,0.99) 75%)',
          }}
        >
          {/* Screen flash */}
          <div
            className="combat-transition-flash"
            style={{
              position: 'absolute',
              inset: 0,
              background:
                combatTransition.variant === 'ambush'
                  ? 'rgba(254, 240, 138, 0.85)'
                  : combatTransition.variant === 'danger'
                  ? 'rgba(254, 202, 202, 0.85)'
                  : 'rgba(224, 231, 255, 0.8)',
            }}
          />
          {/* Diagonal slash bars */}
          <div
            className="combat-slash-bar"
            style={{
              position: 'absolute',
              top: '18%',
              left: '-20%',
              width: '140%',
              height: 44,
              background:
                combatTransition.variant === 'ambush'
                  ? 'linear-gradient(90deg, transparent, #facc15, #34d399, transparent)'
                  : combatTransition.variant === 'danger'
                  ? 'linear-gradient(90deg, transparent, #ef4444, #991b1b, transparent)'
                  : 'linear-gradient(90deg, transparent, #60a5fa, #a855f7, transparent)',
              boxShadow: '0 0 28px rgba(0,0,0,0.6)',
            }}
          />
          <div
            className="combat-slash-bar-rev"
            style={{
              position: 'absolute',
              top: '44%',
              left: '-20%',
              width: '140%',
              height: 76,
              background:
                combatTransition.variant === 'ambush'
                  ? 'linear-gradient(90deg, transparent, rgba(16,185,129,0.92), rgba(250,204,21,0.95), transparent)'
                  : combatTransition.variant === 'danger'
                  ? 'linear-gradient(90deg, transparent, rgba(185,28,28,0.95), rgba(248,113,113,0.95), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(79,70,229,0.9), rgba(56,189,248,0.9), transparent)',
              boxShadow: '0 0 36px rgba(0,0,0,0.75)',
            }}
          />
          <div
            className="combat-slash-bar"
            style={{
              position: 'absolute',
              top: '72%',
              left: '-20%',
              width: '140%',
              height: 36,
              background:
                combatTransition.variant === 'ambush'
                  ? 'linear-gradient(90deg, transparent, #34d399, #facc15, transparent)'
                  : combatTransition.variant === 'danger'
                  ? 'linear-gradient(90deg, transparent, #dc2626, #f87171, transparent)'
                  : 'linear-gradient(90deg, transparent, #818cf8, #38bdf8, transparent)',
              boxShadow: '0 0 24px rgba(0,0,0,0.6)',
            }}
          />
          {/* AMBUSH!! / DANGER!! Banner */}
          {combatTransition.label && (
            <div
              className="combat-banner-slam"
              style={{
                position: 'relative',
                zIndex: 2,
                padding: '14px 44px',
                background:
                  combatTransition.variant === 'ambush'
                    ? 'linear-gradient(135deg, rgba(6,78,59,0.96), rgba(16,185,129,0.92))'
                    : 'linear-gradient(135deg, rgba(127,29,29,0.96), rgba(220,38,38,0.92))',
                border:
                  combatTransition.variant === 'ambush'
                    ? '3px solid #fde047'
                    : '3px solid #fca5a5',
                boxShadow:
                  combatTransition.variant === 'ambush'
                    ? '0 0 48px rgba(250,204,21,0.75), 0 10px 30px rgba(0,0,0,0.8)'
                    : '0 0 48px rgba(239,68,68,0.8), 0 10px 30px rgba(0,0,0,0.8)',
                color: combatTransition.variant === 'ambush' ? '#fef08a' : '#fff',
                fontSize: 'clamp(2.2rem, 6vw, 4rem)',
                fontWeight: 900,
                letterSpacing: '0.1em',
                textShadow: '0 4px 14px rgba(0,0,0,0.85)',
                userSelect: 'none',
              }}
            >
              {combatTransition.label}
            </div>
          )}
        </div>
      )}

      {/* Savepoint Node Modal (.vsp) */}
      {activeSavepoint && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 55,
            padding: 20,
          }}
        >
          <div className="card" style={{ maxWidth: 460, width: '100%', borderColor: '#10b981' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-emerald">SAVEPOINT</span>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <BookmarkCheck size={17} color="#34d399" /> {activeSavepoint.label ?? 'Crystal Savepoint'}
                </h3>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setActiveSavepoint(null)}>
                Close
              </button>
            </div>
            <p style={{ fontSize: '0.88rem', color: '#d0d7de', marginTop: 0 }}>
              {activeSavepoint.eventNarrative ||
                'A warm crystal hums softly. Download your .vsp (VoyageScript Progress) save file to continue later!'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const savePayload: VoyageScriptSave = {
                    format: 'voyagescript-save',
                    version: 1,
                    savedAt: new Date().toISOString(),
                    scenarioId: scenario.meta.id,
                    scenarioName: scenario.meta.name,
                    currentMapId,
                    playerPos: { x: Math.round(partyPos.x), y: Math.round(partyPos.y) },
                    playerFacing,
                    heroes,
                    globalVars,
                    openedChestIds,
                    resolvedEventIds,
                    defeatedPlacementIds,
                    unlockedDoorIds,
                    partyGold,
                    inventory,
                    equippedGear,
                  };
                  exportSaveVsp(savePayload);
                  setBanner('Saved progress to .vsp file!');
                  onLog({
                    category: 'system',
                    title: 'Saved .vsp Progress',
                    details: [`Area: ${activeMap?.name ?? currentMapId}`],
                  });
                }}
              >
                <BookmarkCheck size={14} /> Save &amp; Download .vsp
              </button>
              {onExitToStudio && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const savePayload: VoyageScriptSave = {
                      format: 'voyagescript-save',
                      version: 1,
                      savedAt: new Date().toISOString(),
                      scenarioId: scenario.meta.id,
                      scenarioName: scenario.meta.name,
                      currentMapId,
                      playerPos: { x: Math.round(partyPos.x), y: Math.round(partyPos.y) },
                      playerFacing,
                      heroes,
                      globalVars,
                      openedChestIds,
                      resolvedEventIds,
                      defeatedPlacementIds,
                      unlockedDoorIds,
                      partyGold,
                      inventory,
                      equippedGear,
                    };
                    exportSaveVsp(savePayload);
                    setActiveSavepoint(null);
                    onExitToStudio();
                  }}
                >
                  <LogOut size={14} /> Save &amp; Quit
                </button>
              )}
              <button type="button" className="btn" onClick={() => setActiveSavepoint(null)}>
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shop Node Modal */}
      {activeShop && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 55,
            padding: 20,
          }}
        >
          <div className="card" style={{ maxWidth: 540, width: '100%', borderColor: '#14b8a6' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-cyan">SHOP</span>
                <h3 style={{ margin: 0 }}>{activeShop.shopName ?? activeShop.label ?? 'Merchant'}</h3>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-gold"><Coins size={12} /> {partyGold}g</span>
                <button type="button" className="btn btn-sm" onClick={() => setActiveShop(null)}>
                  Leave
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '60vh', overflowY: 'auto' }}>
              {(activeShop.shopItems ?? []).length === 0 ? (
                <p className="muted">This merchant has nothing in stock.</p>
              ) : (
                (activeShop.shopItems ?? []).map((si) => {
                  const canAfford = partyGold >= si.price;
                  return (
                    <div
                      key={si.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>
                          {si.item.name}
                          {si.item.type === 'weapon' && (
                            <span className="badge badge-crimson" style={{ marginLeft: 6, fontSize: '0.66rem' }}>
                              +{si.item.atkBonus ?? 3} Atk
                            </span>
                          )}
                          {si.item.type === 'armor' && (
                            <span className="badge badge-cyan" style={{ marginLeft: 6, fontSize: '0.66rem' }}>
                              +{si.item.acBonus ?? 2} AC
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{si.item.description}</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!canAfford}
                        onClick={() => {
                          if (!canAfford) return;
                          onAwardLoot(-si.price, [{ item: si.item, quantity: 1 }]);
                          setBanner(`Bought ${si.item.name} for ${si.price}g!`);
                        }}
                      >
                        Buy ({si.price}g)
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Animated Dice / Coin Toss Result Overlay */}
      {rollOverlay && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
            padding: 20,
          }}
        >
          <div className="card" style={{ maxWidth: 360, width: '100%', textAlign: 'center', padding: 24 }}>
            <h3 style={{ margin: '0 0 14px 0' }}>{rollOverlay.title}</h3>
            <div
              className={rollOverlay.kind === 'dice' ? 'anim-dice-tumble' : 'anim-coin-spin'}
              style={{
                width: 96,
                height: 96,
                margin: '0 auto 14px auto',
                borderRadius: rollOverlay.kind === 'coin' ? '50%' : 16,
                background: rollOverlay.rolling
                  ? 'var(--gold-soft)'
                  : rollOverlay.success
                  ? 'var(--emerald-soft)'
                  : 'var(--crimson-soft)',
                border: `3px solid ${
                  rollOverlay.rolling
                    ? 'var(--gold)'
                    : rollOverlay.success
                    ? 'var(--emerald)'
                    : 'var(--crimson)'
                }`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: rollOverlay.kind === 'coin' ? '1.1rem' : '2.1rem',
                fontWeight: 900,
                color: rollOverlay.rolling
                  ? 'var(--gold)'
                  : rollOverlay.success
                  ? 'var(--emerald)'
                  : 'var(--crimson)',
              }}
            >
              {rollOverlay.value}
            </div>
            <div style={{ fontSize: '0.95rem', marginBottom: 16, color: '#e6edf3', fontWeight: 600 }}>
              {rollOverlay.subtitle}
            </div>
            {!rollOverlay.rolling && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const fn = rollOverlay.onContinue;
                  setRollOverlay(null);
                  fn();
                }}
              >
                Continue
              </button>
            )}
          </div>
        </div>
      )}

      {/* Map-Triggered Event Popup Modal */}
      {activeEvent && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
            padding: 20,
          }}
        >
          <div className="card" style={{ maxWidth: 540, width: '100%', borderColor: 'var(--purple)', boxShadow: '0 12px 40px rgba(0,0,0,0.7)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span className="badge badge-purple">Event</span>
              <h3 style={{ margin: 0 }}>{activeEvent.eventTitle ?? activeEvent.label ?? 'Encounter'}</h3>
            </div>
            <p style={{ color: '#d0d7de', margin: '0 0 14px 0' }}>
              {activeEvent.eventNarrative ?? 'Choose your action:'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(activeEvent.eventChoices ?? []).length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ justifyContent: 'space-between', padding: '10px 12px' }}
                  onClick={() => {
                    const evt = activeEvent;
                    setActiveEvent(null);
                    setResolvedEventIds((prev) => (prev.includes(evt.id) ? prev : [...prev, evt.id]));
                    if (evt.onInteractBlocks && evt.onInteractBlocks.length > 0) {
                      runPlacementInteractBlocks(evt);
                    }
                    if (evt.enemyIds && evt.enemyIds.length > 0) {
                      launchCombatWithTransition(evt.enemyIds, evt.eventTitle ?? evt.label ?? 'Ambush', 'none', undefined, false);
                    }
                  }}
                >
                  <span>{activeEvent.enemyIds && activeEvent.enemyIds.length > 0 ? 'Engage!' : 'Continue'}</span>
                  {activeEvent.enemyIds && activeEvent.enemyIds.length > 0 && (
                    <span className="badge badge-crimson">Combat</span>
                  )}
                </button>
              ) : (
                (activeEvent.eventChoices ?? []).map((choice) => (
                  <button
                    key={choice.id}
                    type="button"
                    className="btn"
                    style={{ justifyContent: 'space-between', padding: '10px 12px' }}
                    onClick={() => handleEventChoice(choice)}
                  >
                    <span>{choice.label}</span>
                    <span className={`badge ${choice.checkType === 'none' ? 'badge-crimson' : 'badge-purple'}`}>
                      {choice.checkType === 'dice_d20'
                        ? `Luck d20 >= ${choice.dc ?? 12}`
                        : choice.checkType === 'coin_toss'
                        ? `Coin (${choice.expectedCoin ?? 'Heads'})`
                        : 'Engage'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Victory Result Screen */}
      {victoryResult && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 82,
            background: 'rgba(6, 9, 16, 0.84)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            className="victory-card-slam"
            style={{
              maxWidth: 660,
              width: '100%',
              background: 'linear-gradient(155deg, rgba(16, 22, 36, 0.98) 0%, rgba(10, 14, 24, 0.98) 100%)',
              border: '2px solid rgba(250, 204, 21, 0.75)',
              boxShadow: '0 0 50px rgba(250, 204, 21, 0.2), 0 20px 50px rgba(0, 0, 0, 0.85)',
              borderRadius: 12,
              overflow: 'hidden',
            }}
          >
            {/* Slanted Header */}
            <div
              style={{
                background: 'linear-gradient(105deg, #facc15 0%, #f59e0b 65%, #d97706 100%)',
                padding: '14px 24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, transform: 'skewX(-8deg)' }}>
                <Trophy size={24} color="#111827" />
                <span
                  style={{
                    color: '#111827',
                    fontSize: '1.55rem',
                    fontWeight: 900,
                    letterSpacing: '0.08em',
                  }}
                >
                  VICTORY!!
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    background: 'rgba(17, 24, 39, 0.88)',
                    color: '#fde047',
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontWeight: 800,
                    fontSize: '0.88rem',
                  }}
                >
                  +{victoryResult.totalXp} XP
                </span>
                <span
                  style={{
                    background: 'rgba(17, 24, 39, 0.88)',
                    color: '#fbbf24',
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontWeight: 800,
                    fontSize: '0.88rem',
                  }}
                >
                  +{victoryResult.totalGold} Gold
                </span>
              </div>
            </div>

            <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Party Levels & Stat Gains */}
              <div>
                <div
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    letterSpacing: '0.1em',
                    color: '#94a3b8',
                    textTransform: 'uppercase',
                    marginBottom: 8,
                  }}
                >
                  Party Experience &amp; Growth
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {victoryResult.heroSummaries.map((h) => {
                    const leveledUp = h.newLevel > h.prevLevel;
                    const xpPct = Math.max(0, Math.min(100, Math.round((h.xp / Math.max(1, h.xpNeeded)) * 100)));
                    return (
                      <div
                        key={h.instanceId}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: leveledUp ? 'rgba(250, 204, 21, 0.08)' : 'rgba(255, 255, 255, 0.03)',
                          border: leveledUp ? '1px solid rgba(250, 204, 21, 0.45)' : '1px solid rgba(148, 163, 184, 0.16)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <strong style={{ color: h.survived ? '#f8fafc' : '#94a3b8', fontSize: '0.96rem' }}>
                              {h.name}
                            </strong>
                            {!h.survived && (
                              <span className="badge badge-crimson" style={{ fontSize: '0.7rem' }}>KO (No XP)</span>
                            )}
                            {leveledUp && (
                              <span
                                style={{
                                  background: 'linear-gradient(90deg, #facc15, #f59e0b)',
                                  color: '#111827',
                                  padding: '2px 8px',
                                  borderRadius: 4,
                                  fontWeight: 900,
                                  fontSize: '0.72rem',
                                  letterSpacing: '0.06em',
                                  transform: 'skewX(-8deg)',
                                }}
                              >
                                LEVEL UP!
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.84rem' }}>
                            {leveledUp ? (
                              <span style={{ color: '#fde047', fontWeight: 800 }}>
                                Lv.{h.prevLevel} → Lv.{h.newLevel}
                              </span>
                            ) : (
                              <span style={{ color: '#cbd5e1', fontWeight: 700 }}>Lv.{h.newLevel}</span>
                            )}
                            {h.hpGain > 0 && (
                              <span style={{ color: '#4ade80', fontWeight: 700 }}>+{h.hpGain} Max HP</span>
                            )}
                            {h.atkGain > 0 && (
                              <span style={{ color: '#fb923c', fontWeight: 700 }}>+{h.atkGain} ATK</span>
                            )}
                          </div>
                        </div>
                        {/* XP Bar */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div
                            style={{
                              flex: 1,
                              height: 7,
                              borderRadius: 999,
                              background: 'rgba(15, 23, 42, 0.9)',
                              overflow: 'hidden',
                              border: '1px solid rgba(148, 163, 184, 0.2)',
                            }}
                          >
                            <div
                              style={{
                                width: `${xpPct}%`,
                                height: '100%',
                                background: leveledUp
                                  ? 'linear-gradient(90deg, #facc15, #4ade80)'
                                  : 'linear-gradient(90deg, #38bdf8, #818cf8)',
                                transition: 'width 0.35s ease',
                              }}
                            />
                          </div>
                          <span style={{ fontSize: '0.75rem', color: '#94a3b8', minWidth: 88, textAlign: 'right' }}>
                            {h.xp} / {h.xpNeeded} XP
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Loot Obtained */}
              <div>
                <div
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    letterSpacing: '0.1em',
                    color: '#94a3b8',
                    textTransform: 'uppercase',
                    marginBottom: 8,
                  }}
                >
                  Items Obtained
                </div>
                {victoryResult.droppedItems.length === 0 ? (
                  <div style={{ fontSize: '0.84rem', color: '#64748b', fontStyle: 'italic' }}>
                    No items dropped.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {victoryResult.droppedItems.map((drop, i) => (
                      <div
                        key={`${drop.item.id}_${i}`}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          background: 'rgba(56, 189, 248, 0.1)',
                          border: '1px solid rgba(56, 189, 248, 0.35)',
                          color: '#e0f2fe',
                          fontSize: '0.85rem',
                          fontWeight: 700,
                        }}
                      >
                        {drop.quantity}x {drop.item.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleCloseVictoryResult}
                  style={{
                    padding: '10px 26px',
                    fontWeight: 800,
                    letterSpacing: '0.05em',
                    transform: 'skewX(-6deg)',
                  }}
                >
                  Continue to Map →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Smooth Screen Cross-Fade Curtain (Result Screen -> Map) */}
      {exitFade && (
        <div
          key={exitFade}
          className="screen-cross-fade"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 95,
            background: 'rgba(4, 6, 12, 0.98)',
            pointerEvents: 'all',
          }}
        />
      )}
    </div>
  );
};
