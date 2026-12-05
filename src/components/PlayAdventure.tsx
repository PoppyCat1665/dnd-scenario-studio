import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookmarkCheck,
  Bot,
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
  Chest,
  CombatantState,
  CustomTerrainDef,
  Enemy,
  LootItem,
  MapPlacement,
  Scenario,
  ScenarioMap,
  SceneChoice,
  SessionLogEntry,
  Skill,
  SkillAttackType,
  VariableDef,
  VariableState,
  VoyageScriptSave,
} from '../types/scenario';
import type {
  AiDmChatMessage,
  AiDmConfig,
  AiLiveEnemyInstance,
  AiWorldSnapshot,
  DmWorldNote,
  FloorItem,
} from '../types/aiDm';
import { evaluateCondition, executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { randomInt, rollDice, tossCoin } from '../engine/dice';
import { evaluateFormula } from '../engine/formula';
import { openChest } from '../engine/loot';
import { audioEngine } from '../engine/audioEngine';
import { exportSaveVsp, importSaveVsp } from '../engine/scenarioIO';
import {
  applyAiDmMutations,
  buildWorldContextJson,
  executeAiDmCheck,
  loadAiDmConfig,
  requestOracleNote,
  requestRollingSummary,
  requestStep1Check,
  requestStep2Resolution,
  rollWorldOracle,
  saveAiDmConfig,
  type MutableAiWorldState,
} from '../engine/aiDmEngine';
import { AiDmDrawer } from './AiDmDrawer';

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
  const baseMaps =
    scenario.maps && scenario.maps.length > 0
      ? scenario.maps
      : scenario.map
      ? [scenario.map]
      : [];

  const [liveMaps, setLiveMaps] = useState<ScenarioMap[]>(() =>
    initialSave?.aiSession?.liveMaps ?? JSON.parse(JSON.stringify(baseMaps))
  );
  const [liveEnemiesCatalog, setLiveEnemiesCatalog] = useState<Enemy[]>(() =>
    initialSave?.aiSession?.liveEnemiesCatalog ?? JSON.parse(JSON.stringify(scenario.enemies))
  );
  const [liveChests, setLiveChests] = useState<Chest[]>(() =>
    initialSave?.aiSession?.liveChests ?? JSON.parse(JSON.stringify(scenario.chests))
  );
  const [liveCustomTerrains, setLiveCustomTerrains] = useState<CustomTerrainDef[]>(() =>
    initialSave?.aiSession?.liveCustomTerrains ?? JSON.parse(JSON.stringify(scenario.customTerrains ?? []))
  );
  const [floorItems, setFloorItems] = useState<FloorItem[]>(() => initialSave?.aiSession?.floorItems ?? []);

  const [aiDmOpen, setAiDmOpen] = useState(false);
  const [aiConfigOpen, setAiConfigOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AiDmConfig>(() => loadAiDmConfig());
  const [dmWorldNotes, setDmWorldNotes] = useState<DmWorldNote[]>(() => initialSave?.aiSession?.dmWorldNotes ?? []);
  const [rollingSummary, setRollingSummary] = useState<string>(() => initialSave?.aiSession?.rollingSummary ?? '');
  const [lastSummarizedIndex, setLastSummarizedIndex] = useState<number>(
    () => initialSave?.aiSession?.lastSummarizedIndex ?? 0
  );
  const [aiMessages, setAiMessages] = useState<AiDmChatMessage[]>(() => initialSave?.aiSession?.messages ?? []);
  const [aiBusyPhase, setAiBusyPhase] = useState<string | null>(null);
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null);
  const [worldSnapshots, setWorldSnapshots] = useState<AiWorldSnapshot[]>([]);
  const [aiSelectedActorId, setAiSelectedActorId] = useState<string>('');

  const maps = liveMaps;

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
  const [showTouchControls, setShowTouchControls] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window)
  );
  const [statsCollapsed, setStatsCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight <= 520 : false
  );
  const [notifCollapsed, setNotifCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight <= 520 : false
  );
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
    step: 'start' | 'moving' | 'clicking';
    cursorX: number;
    cursorY: number;
  } | null>(null);
  const [floatingPopups, setFloatingPopups] = useState<
    Array<{ id: string; targetId: string; text: string; color: string }>
  >([]);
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
  const [liveEnemies, setLiveEnemies] = useState<AiLiveEnemyInstance[]>([]);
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
  const [combatMusicContext, setCombatMusicContext] = useState<{
    advMode: 'hero' | 'enemy' | 'none';
    isBoss: boolean;
    overrideBgmId?: string;
  }>({ advMode: 'none', isBoss: false });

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

  const startCombatWithEnemyIds = (
    enemyIds: string[],
    reason: string,
    advantage: boolean | 'hero' | 'enemy' | 'none' = 'none',
    placementId?: string,
    overrideCatalog?: Enemy[],
    overrideHeroes?: CombatantState[]
  ) => {
    const advMode: 'hero' | 'enemy' | 'none' =
      advantage === true ? 'hero' : advantage === false ? 'none' : advantage;
    const firstStrike = advMode === 'hero';
    const enemyFirst = advMode === 'enemy';
    if (enemyIds.length === 0) return;
    if (placementId) setActiveCombatPlacementId(placementId);
    const catalog = overrideCatalog ?? liveEnemiesCatalog;
    const liveFoeMatch = placementId ? liveEnemies.find((e) => e.id === placementId) : undefined;

    const spawnedEnemies: CombatantState[] = enemyIds
      .map((eid, idx): CombatantState | null => {
        const tmpl = catalog.find((e) => e.id === eid);
        if (!tmpl) return null;
        const baseLocal = buildInitialLocalVars(scenario.variables);
        const buffs: CombatantState['buffs'] = [];
        let startHp = tmpl.maxHp;
        let skipTurns = 0;
        if (idx === 0 && liveFoeMatch) {
          if (liveFoeMatch.preCombatHpDelta) {
            startHp = Math.max(1, Math.min(tmpl.maxHp, tmpl.maxHp + liveFoeMatch.preCombatHpDelta));
          }
          for (const st of liveFoeMatch.preCombatStatuses ?? []) {
            baseLocal[st.statusName] = {
              mode: 'single',
              value: st.stacks,
              dict: {},
            };
            if (st.acDelta) buffs.push({ stat: 'ac', amount: st.acDelta, turnsRemaining: st.turns ?? 2 });
            if (st.atkDelta) buffs.push({ stat: 'atk', amount: st.atkDelta, turnsRemaining: st.turns ?? 2 });
            if (st.skipTurns) skipTurns += st.skipTurns;
          }
        }
        return {
          instanceId: `enemy_${tmpl.id}_${idx}_${Date.now().toString(36)}`,
          sourceId: tmpl.id,
          kind: 'enemy',
          name: tmpl.name,
          level: tmpl.level ?? 1,
          maxHp: tmpl.maxHp,
          currentHp: startHp,
          maxSp: tmpl.maxSp ?? 100,
          currentSp: tmpl.maxSp ?? 100,
          spRegen: tmpl.spRegen ?? 15,
          maxMana: tmpl.maxMana ?? 50,
          currentMana: tmpl.maxMana ?? 50,
          shield: 0,
          skipTurns,
          ac: tmpl.ac,
          initiative: rollDice(20, 1, tmpl.initiativeBonus).total,
          buffs,
          skills: tmpl.combatSkills,
          onTurnStart: tmpl.onTurnStart,
          onTurnEnd: tmpl.onTurnEnd,
          onCombatStart: tmpl.onCombatStart,
          onCombatEnd: tmpl.onCombatEnd,
          localVars: baseLocal,
        };
      })
      .filter((x): x is CombatantState => x !== null);

    if (spawnedEnemies.length === 0) return;

    const isBoss = spawnedEnemies.some((e) => catalog.find((t) => t.id === e.sourceId)?.tier === 'boss');
    const plc = placementId ? activeMap?.placements.find((p) => p.id === placementId) : undefined;
    setCombatMusicContext({ advMode, isBoss, overrideBgmId: plc?.battleBgmId });

    const preparedHeroes = (overrideHeroes ?? heroes).map((h) => {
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
    onLog({
      category: 'system',
      title: `${firstStrike ? 'AMBUSH! First Strike: ' : 'Combat Started: '}${reason}`,
      details: [...spawnedEnemies.map((e) => `${e.name} (${e.maxHp} HP)`), ...combatStartLogs],
    });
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

    const nextLive: AiLiveEnemyInstance[] = [];

    for (const p of map.placements) {
      if (p.kind === 'enemy' && !defeatedPlacementIds.includes(p.id)) {
        const eIds = p.enemyIds && p.enemyIds.length > 0 ? p.enemyIds : p.refId ? [p.refId] : [];
        if (eIds.length === 0) continue;
        const tmpl = liveEnemiesCatalog.find((e) => e.id === eIds[0]);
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
          const tmpl = liveEnemiesCatalog.find((e) => e.id === eid);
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
    audioEngine.setOverrides(scenario.rules?.audioOverrides);
    let bgmId: string | undefined;
    if (inCombat) {
      if (combatMusicContext.overrideBgmId) {
        bgmId = combatMusicContext.overrideBgmId;
      } else if (combatMusicContext.isBoss) {
        bgmId = scenario.rules?.bossBgmId ?? 'bgm_boss';
      } else if (combatMusicContext.advMode === 'hero') {
        bgmId = scenario.rules?.advantageBgmId ?? 'bgm_advantage';
      } else if (combatMusicContext.advMode === 'enemy') {
        bgmId = scenario.rules?.disadvantageBgmId ?? 'bgm_disadvantage';
      } else {
        bgmId = scenario.rules?.battleBgmId ?? 'bgm_battle';
      }
    } else {
      bgmId = activeMap?.bgmId ?? scenario.rules?.exploreBgmId;
    }
    audioEngine.startBgm(bgmId, scenario.mediaPool ?? []);
  }, [
    inCombat,
    activeMap?.bgmId,
    combatMusicContext,
    scenario.rules?.exploreBgmId,
    scenario.rules?.battleBgmId,
    scenario.rules?.advantageBgmId,
    scenario.rules?.disadvantageBgmId,
    scenario.rules?.bossBgmId,
    scenario.rules?.audioOverrides,
    scenario.mediaPool,
  ]);

  useEffect(() => {
    return () => audioEngine.stopBgm();
  }, []);

  useEffect(() => {
    if (isVictory && activeCombatPlacementId) {
      audioEngine.playSound('sfx_victory', scenario.mediaPool ?? []);
      setDefeatedPlacementIds((prev) =>
        prev.includes(activeCombatPlacementId) ? prev : [...prev, activeCombatPlacementId]
      );
      setActiveCombatPlacementId(null);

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
        const tmpl = liveEnemiesCatalog.find((e) => e.id === foe.sourceId);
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

      curCombatants = curCombatants.map((unit) => {
        if (unit.kind !== 'character' || unit.currentHp <= 0) return unit;
        let lvl = unit.level ?? 1;
        let xp = (unit.xp ?? 0) + totalXp;
        let maxHp = unit.maxHp;
        let curHp = unit.currentHp;
        let needed = Math.max(1, evalLevelFormula(xpFormula, lvl, lvl * 100));
        while (xp >= needed) {
          xp -= needed;
          lvl += 1;
          const hpGain = evalLevelFormula(hpFormula, lvl, 8);
          maxHp += hpGain;
          curHp += hpGain;
          levelUpMsgs.push(`${unit.name} reached Lv.${lvl}! (+${hpGain} Max HP)`);
          needed = Math.max(1, evalLevelFormula(xpFormula, lvl, lvl * 100));
        }
        const weaponAtk = equippedGear[unit.sourceId]?.weapon?.atkBonus ?? 0;
        const atkBonus = evalLevelFormula(dmgFormula, lvl, lvl * 2) + weaponAtk;
        return { ...unit, level: lvl, xp, maxHp, currentHp: curHp, atkBonus };
      });

      setCombatants(curCombatants);
      setGlobalVars(curGlobal);
      setHeroes(curCombatants.filter((c) => c.kind === 'character'));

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
  }, [isVictory, activeCombatPlacementId]);

  const activeActor = combatants[turnIndex];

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

  const isBusyAnimating = Boolean(battleAnim);

  // Auto-AI for Enemy Turns (with fake player-like cursor clicking the skill button)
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

    const lowAlly = combatants.find(
      (c) => c.kind === 'enemy' && c.currentHp > 0 && c.currentHp < c.maxHp * 0.5
    );
    const healSkill = activeActor.skills.find((s) =>
      s.blocks.some((b) => b.type === 'heal')
    );
    const affordableSkills = activeActor.skills.filter(
      (s) =>
        (activeActor.currentSp ?? 100) >= (s.spCost ?? 0) &&
        (activeActor.currentMana ?? 50) >= (s.manaCost ?? 0)
    );
    const pool = affordableSkills.length > 0 ? affordableSkills : activeActor.skills;
    const chosenSkill =
      lowAlly && healSkill && pool.includes(healSkill)
        ? healSkill
        : pool[Math.floor(Math.random() * pool.length)];

    const aliveEnemies = combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
    const aliveAll = combatants.filter((c) => c.currentHp > 0);
    const target =
      chosenSkill.target === 'single_monster' || chosenSkill.target === 'random_monster' || chosenSkill.target === 'all_monsters'
        ? aliveEnemies[Math.floor(Math.random() * aliveEnemies.length)] ?? activeActor
        : chosenSkill.target === 'random_all'
        ? aliveAll[Math.floor(Math.random() * aliveAll.length)] ?? activeActor
        : chosenSkill.target === 'self'
        ? activeActor
        : aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)];
    const atkType: SkillAttackType =
      chosenSkill.attackType ??
      (chosenSkill.target === 'single_hero' || chosenSkill.target === 'random_hero' || chosenSkill.target === 'all_heroes' || chosenSkill.target === 'random_all'
        ? 'melee'
        : 'support');

    setBanner(`${activeActor.name} is choosing an action...`);
    setEnemyAiPreview({
      skillId: chosenSkill.id,
      targetId: target.instanceId,
      step: 'start',
      cursorX: 24,
      cursorY: -22,
    });

    const tMove = setTimeout(() => {
      const grid = skillGridRef.current;
      const btn = grid?.querySelector(`[data-skill-id="${chosenSkill.id}"]`) as HTMLElement | null;
      const cx = btn ? btn.offsetLeft + btn.offsetWidth * 0.6 : 90;
      const cy = btn ? btn.offsetTop + btn.offsetHeight * 0.55 : 24;
      setEnemyAiPreview({
        skillId: chosenSkill.id,
        targetId: target.instanceId,
        step: 'moving',
        cursorX: cx,
        cursorY: cy,
      });
    }, 120);

    const tClick = setTimeout(() => {
      setEnemyAiPreview((prev) => (prev ? { ...prev, step: 'clicking' } : null));
    }, 600);

    const tExecute = setTimeout(() => {
      setEnemyAiPreview(null);
      const cost = chosenSkill.spCost ?? 0;
      playSkillAnimation(activeActor.instanceId, target.instanceId, atkType, () => {
        const withSpSpent = combatants.map((c) =>
          c.instanceId === activeActor.instanceId
            ? { ...c, currentSp: Math.max(0, (c.currentSp ?? 100) - cost) }
            : c
        );
        const res = executeEffectBlocks(
          chosenSkill.blocks,
          activeActor.instanceId,
          target.instanceId,
          withSpSpent,
          Math.random,
          globalVars,
          inventory
        );
        spawnPopupsFromDiff(combatants, res.updatedCombatants);
        const summary = res.logs[0] ?? 'Executed.';
        setBanner(`${activeActor.name} used "${chosenSkill.name}" → ${summary}`);
        onLog({
          category: 'auto_skill',
          title: `[Monster] ${activeActor.name} used "${chosenSkill.name}"`,
          details: res.logs.length > 0 ? res.logs : ['Executed.'],
        });
        runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars);
      });
    }, 860);

    return () => {
      clearTimeout(tMove);
      clearTimeout(tClick);
      clearTimeout(tExecute);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCombat, turnIndex, activeActor?.instanceId, isBusyAnimating]);

  const executeHeroSkillOnTarget = (skill: Skill, explicitTargetId?: string) => {
    if (!activeActor || activeActor.kind !== 'character' || battleAnim) return;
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
    const aliveAll = combatants.filter((c) => c.currentHp > 0);
    const target =
      (explicitTargetId ? combatants.find((c) => c.instanceId === explicitTargetId) : undefined) ??
      (skill.target === 'random_monster'
        ? livingEnemies[Math.floor(Math.random() * livingEnemies.length)]
        : skill.target === 'random_hero'
        ? livingHeroes[Math.floor(Math.random() * livingHeroes.length)]
        : skill.target === 'random_all'
        ? aliveAll[Math.floor(Math.random() * aliveAll.length)]
        : skill.target === 'self'
        ? activeActor
        : combatants.find((c) => c.instanceId === selectedTargetId && c.currentHp > 0) ?? livingEnemies[0]);

    const atkType: SkillAttackType =
      skill.attackType ??
      (skill.target === 'single_monster' || skill.target === 'random_monster' || skill.target === 'all_monsters' || skill.target === 'random_all'
        ? 'melee'
        : 'support');

    playSkillAnimation(activeActor.instanceId, target?.instanceId, atkType, () => {
      audioEngine.playSound(atkType === 'magic' || atkType === 'support' ? 'sfx_magic' : 'sfx_hit', scenario.mediaPool ?? []);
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

  const handleHeroSkill = (skill: Skill) => {
    if (!activeActor || activeActor.kind !== 'character' || battleAnim) return;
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
    const rawTarget = skill.target as string;
    if (rawTarget === 'single_monster' || rawTarget === 'single_enemy') {
      setPendingConfirmSkill(null);
      setPendingTargetAction({ kind: 'skill', skill, targetSide: 'enemy' });
      setBanner(`Select a Monster target for "${skill.name}"...`);
      return;
    }
    if (rawTarget === 'single_hero' || rawTarget === 'single_ally') {
      setPendingConfirmSkill(null);
      setPendingTargetAction({ kind: 'skill', skill, targetSide: 'ally' });
      setBanner(`Select a Hero target for "${skill.name}"...`);
      return;
    }
    if (skill.target === 'random_monster' || skill.target === 'random_hero' || skill.target === 'random_all') {
      setPendingTargetAction(null);
      setPendingConfirmSkill(skill);
      const lbl =
        skill.target === 'random_monster'
          ? 'Monster'
          : skill.target === 'random_hero'
          ? 'Hero'
          : 'Any Unit';
      setBanner(`Confirm "${skill.name}" (picks a random ${lbl})...`);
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
    const isAllScopeOnly = blocks.every(
      (b) =>
        'scope' in b &&
        (b.scope === 'all_heroes' ||
          b.scope === 'all_monsters' ||
          b.scope === 'ran_hero' ||
          b.scope === 'ran_monster' ||
          b.scope === 'ran_all')
    );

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
    const chest = liveChests.find((c) => c.id === chestId);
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
    if (inCombat || isDefeat || rollOverlay || ambushPrompt) return;
    const rules = scenario.rules;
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

    if (rules?.directionalAmbushEnabled === false) {
      const leadHero = livingHeroes[0] ?? heroes[0];
      const spMax = leadHero?.maxSp ?? 100;
      const spCur = leadHero?.currentSp ?? spMax;
      const spPct = spMax > 0 ? (spCur / spMax) * 100 : 100;
      const spCoinPct = Math.max(15, Math.min(90, Math.round(25 + spPct * 0.6)));
      const flip = tossCoin(Math.random, spCoinPct);
      const ok = flip === 'Heads';
      triggerAnimatedCheck(
        'coin',
        `Encounter: ${enemyName}`,
        flip.toUpperCase(),
        ok ? `HEADS (${spCoinPct}%)! Hero Ambush — All Heroes First + 3 Shield!` : `TAILS! Normal randomized combat!`,
        ok,
        () => startCombatWithEnemyIds(enemyIds, enemyName, ok ? 'hero' : 'none', placement.id)
      );
      return;
    }

    if (encDir === 'enemy_behind') {
      setBanner(`${enemyName} struck from behind! Enemy Advantage — all enemies act first!`);
      startCombatWithEnemyIds(enemyIds, `${enemyName} (Ambushed from Behind!)`, 'enemy', placement.id);
      return;
    }

    if (encDir === 'player_behind') {
      const mode = rules?.backstabCheckMode ?? 'd20';
      if (mode === 'd20') {
        const successMin = rules?.backstabSuccessMin ?? 12;
        const fumbleMax = rules?.backstabFumbleMax ?? 1;
        const roll = rollDice(20, 1, 0);
        const adv: 'hero' | 'enemy' | 'none' =
          roll.total >= successMin ? 'hero' : roll.total <= fumbleMax ? 'enemy' : 'none';
        const ok = adv === 'hero';
        const subtitle =
          adv === 'hero'
            ? `Rolled ${roll.total} (>= ${successMin})! Hero Ambush — All Heroes First + 3 Shield!`
            : adv === 'enemy'
            ? `Rolled ${roll.total} (<= ${fumbleMax})! Fumbled — Enemy Advantage!`
            : `Rolled ${roll.total} — Normal randomized combat!`;
        triggerAnimatedCheck(
          'dice',
          `Backstab ${enemyName}! (d20)`,
          String(roll.total),
          subtitle,
          ok,
          () => startCombatWithEnemyIds(enemyIds, enemyName, adv, placement.id)
        );
      } else {
        const pct = rules?.backstabCoinHeadsPct ?? 85;
        const flip = tossCoin(Math.random, pct);
        const ok = flip === 'Heads';
        triggerAnimatedCheck(
          'coin',
          `Backstab ${enemyName}!`,
          flip.toUpperCase(),
          ok ? `HEADS (${pct}%)! Hero Ambush — All Heroes Act First + 3 Shield!` : 'TAILS! Normal randomized combat!',
          ok,
          () => startCombatWithEnemyIds(enemyIds, enemyName, ok ? 'hero' : 'none', placement.id)
        );
      }
      return;
    }

    // Face-to-face / side clash -> Level-Difference Coin Flip
    const leadHero = livingHeroes[0] ?? heroes[0];
    const heroLevel = leadHero?.level ?? 1;
    const enemyTemplates = enemyIds.map((id) => liveEnemiesCatalog.find((e) => e.id === id)).filter(Boolean);
    const enemyLevel =
      enemyTemplates.length > 0
        ? Math.round(enemyTemplates.reduce((s, e) => s + (e?.level ?? 1), 0) / enemyTemplates.length)
        : 1;
    const levelClashPct = Math.max(15, Math.min(90, 50 + (heroLevel - enemyLevel) * 12));
    const flip = tossCoin(Math.random, levelClashPct);
    const ok = flip === 'Heads';
    triggerAnimatedCheck(
      'coin',
      `Clash with ${enemyName} (Lv.${enemyLevel} vs Lv.${heroLevel})`,
      flip.toUpperCase(),
      ok
        ? `HEADS (${levelClashPct}%)! Hero Ambush — All Heroes Act First + 3 Shield!`
        : `TAILS (${levelClashPct}%)! Enemy Advantage — All Enemies Act First!`,
      ok,
      () => startCombatWithEnemyIds(enemyIds, enemyName, ok ? 'hero' : 'enemy', placement.id)
    );
  };

  const isCustomTerrainPassable = (ct: CustomTerrainDef): boolean => {
    if (ct.passable) return true;
    if (!ct.passableCondition) return false;
    const dummyActor = livingHeroes[0] ?? heroes[0];
    if (!dummyActor) return false;
    const dummyLogs: string[] = [];
    return evaluateCondition(ct.passableCondition, dummyActor, undefined, globalVars, inventory, dummyLogs, Math.random);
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
        const door = map.placements.find((p) => p.x === tx && p.y === ty && p.kind === 'door');
        if (door) {
          if (!isDoorOpen(door)) return false;
          continue; // Open door overrides underlying wall/door tile
        }
        const tile = map.tiles[ty * map.width + tx];
        if (tile === 'wall' || tile === 'water') return false;
        const ct = liveCustomTerrains.find((c) => c.id === tile);
        if (ct && !isCustomTerrainPassable(ct)) return false;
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
      } else if (p.kind === 'event' && !resolvedEventIds.includes(p.id)) {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.25 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Inspect', dist: d };
      } else if (p.kind === 'portal') {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.15 && (!best || d < best.dist)) best = { placement: p, actionLabel: p.label || 'Enter Portal', dist: d };
      } else if (p.kind === 'door' && !isDoorOpen(p)) {
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= 1.35 && (!best || d < best.dist)) best = { placement: p, actionLabel: 'Unlock Door', dist: d };
      }
    }
    for (const fi of floorItems) {
      if (fi.mapId !== map.id) continue;
      const d = Math.hypot(fi.x - px, fi.y - py);
      if (d <= 1.25 && (!best || d < best.dist)) {
        best = {
          placement: {
            id: fi.id,
            kind: 'chest',
            refId: `__floor__${fi.id}`,
            x: fi.x,
            y: fi.y,
            label: fi.item.name,
          },
          actionLabel: `Pick up ${fi.item.name}`,
          dist: d,
        };
      }
    }
    return best ? { placement: best.placement, actionLabel: best.actionLabel } : null;
  };

  const nearbyInteractable = getNearbyInteractable(partyPos.x, partyPos.y, activeMap);

  const interactWith = (p: MapPlacement) => {
    if (p.refId.startsWith('__floor__')) {
      const flId = p.refId.replace('__floor__', '');
      const fi = floorItems.find((f) => f.id === flId);
      if (fi) {
        onAwardLoot(0, [{ item: fi.item, quantity: fi.quantity }]);
        setFloorItems((prev) => prev.filter((f) => f.id !== flId));
        audioEngine.playSound('sfx_coin', scenario.mediaPool ?? []);
        setBanner(`Picked up ${fi.quantity}x ${fi.item.name}!`);
        onLog({
          category: 'loot_chest',
          title: `Picked up ${fi.item.name}`,
          details: [`Recovered ${fi.quantity}x ${fi.item.name} from (${fi.x}, ${fi.y})`],
        });
      }
      return;
    }
    if (p.kind === 'chest' && !openedChestIds.includes(p.refId)) {
      openSpecificChest(p.refId, false);
    } else if (p.kind === 'shop') {
      setActiveShop(p);
    } else if (p.kind === 'savepoint') {
      setActiveSavepoint(p);
    } else if (p.kind === 'event' && !resolvedEventIds.includes(p.id)) {
      setActiveEvent(p);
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

  // Line-of-Sight raycast blocked by walls, water, and closed doors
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
        const door = map.placements.find((p) => p.x === cx && p.y === cy && p.kind === 'door');
        if (door) {
          if (!isDoorOpen(door)) return false;
        } else {
          const tile = map.tiles[cy * map.width + cx];
          if (tile === 'wall' || tile === 'water') return false;
          const ct = liveCustomTerrains.find((c) => c.id === tile);
          if (ct?.blocksSight) return false;
        }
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
    Boolean(activeEvent || activeShop || activeSavepoint || ambushPrompt || rollOverlay || bagOpen || aiDmOpen || aiConfigOpen || aiBusyPhase);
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
        const curCt = liveCustomTerrains.find((c) => c.id === curTile);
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

          const ct = liveCustomTerrains.find((c) => c.id === tile);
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
            if (playerMoved && isBackstab(relDx, relDy, facing)) {
              encDir = 'player_behind';
            } else if (chasing && isBackstab(-relDx, -relDy, curPlayerFacing)) {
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

  // Keyboard held movement (WASD / Arrows) & [E] Interact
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
    if (evt) setResolvedEventIds((prev) => [...prev, evt.id]);

    const applyOutcome = (succeeded: boolean) => {
      if (succeeded) {
        setBanner(choice.successText);
        if (choice.combatEnemyIds && choice.combatEnemyIds.length > 0) {
          startCombatWithEnemyIds(choice.combatEnemyIds, evt?.eventTitle ?? 'Ambush');
        } else if (choice.successMapId) {
          switchMapArea(choice.successMapId, choice.successX, choice.successY);
        }
      } else {
        setBanner(choice.failText ?? 'Failed!');
        if (choice.failEnemyIds && choice.failEnemyIds.length > 0) {
          startCombatWithEnemyIds(choice.failEnemyIds, `${evt?.eventTitle ?? 'Encounter'} (Caught!)`);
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
    const freshMaps: ScenarioMap[] = JSON.parse(JSON.stringify(baseMaps));
    setLiveMaps(freshMaps);
    setLiveEnemiesCatalog(JSON.parse(JSON.stringify(scenario.enemies)));
    setLiveChests(JSON.parse(JSON.stringify(scenario.chests)));
    setLiveCustomTerrains(JSON.parse(JSON.stringify(scenario.customTerrains ?? [])));
    setFloorItems([]);
    setWorldSnapshots([]);
    setDmWorldNotes([]);
    setRollingSummary('');
    setLastSummarizedIndex(0);
    setAiMessages([]);
    setAiErrorMsg(null);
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
    if (freshMaps[0]) {
      setCurrentMapId(freshMaps[0].id);
      const heroPlc = freshMaps[0].placements.find((p) => p.kind === 'hero');
      setPartyPos({
        x: heroPlc?.x ?? 1,
        y: heroPlc?.y ?? Math.floor(freshMaps[0].height / 2),
      });
    }
  };

  const buildCurrentMutableWorldState = (): MutableAiWorldState => ({
    liveMaps,
    liveEnemiesCatalog,
    liveChests,
    liveCustomTerrains,
    liveEnemies,
    floorItems,
    currentMapId,
    partyPos: { ...partyPos },
    playerFacing,
    heroes,
    combatants,
    turnIndex,
    globalVars,
    openedChestIds,
    resolvedEventIds,
    defeatedPlacementIds,
    unlockedDoorIds,
    equippedGear,
    partyGold,
    inventory,
  });

  const handleUndoLastAiEdit = () => {
    if (worldSnapshots.length === 0) return;
    const snap = worldSnapshots[worldSnapshots.length - 1];
    setWorldSnapshots((prev) => prev.slice(0, -1));
    setLiveMaps(snap.liveMaps);
    setLiveEnemiesCatalog(snap.liveEnemiesCatalog);
    setLiveChests(snap.liveChests);
    setLiveCustomTerrains(snap.liveCustomTerrains);
    setLiveEnemies(snap.liveEnemies);
    liveEnemiesRef.current = snap.liveEnemies;
    setFloorItems(snap.floorItems);
    setCurrentMapId(snap.currentMapId);
    setPartyPos(snap.partyPos);
    partyPosRef.current = snap.partyPos;
    setPlayerFacing(snap.playerFacing);
    setHeroes(snap.heroes);
    setCombatants(snap.combatants);
    setTurnIndex(snap.turnIndex);
    setGlobalVars(snap.globalVars);
    setOpenedChestIds(snap.openedChestIds);
    setResolvedEventIds(snap.resolvedEventIds);
    setDefeatedPlacementIds(snap.defeatedPlacementIds);
    setUnlockedDoorIds(snap.unlockedDoorIds);
    setEquippedGear(snap.equippedGear);
    setDmWorldNotes(snap.dmWorldNotes);
    onRestoreState?.(snap.partyGold, snap.inventory);
    setBanner(`Undid AI Edit: "${snap.label}"`);
    setAiMessages((prev) => [
      ...prev,
      {
        id: `sys_${Date.now().toString(36)}`,
        role: 'system',
        text: `Reverted world state to before "${snap.label}".`,
        createdAt: new Date().toISOString(),
      },
    ]);
  };

  const maybeUpdateRollingSummary = async (allMsgs: AiDmChatMessage[]) => {
    if (allMsgs.length - lastSummarizedIndex < 10) return;
    const sliceEnd = Math.max(lastSummarizedIndex, allMsgs.length - 10);
    if (sliceEnd <= lastSummarizedIndex) return;
    const older = allMsgs.slice(lastSummarizedIndex, sliceEnd);
    try {
      const nextSum = await requestRollingSummary({
        config: aiConfig,
        previousSummary: rollingSummary,
        olderMessages: older,
      });
      setRollingSummary(nextSum);
      setLastSummarizedIndex(sliceEnd);
    } catch {
      // keep non-fatal if summary summarization fails
    }
  };

  const handleManualOracle = async (locationHint: string) => {
    setAiErrorMsg(null);
    setAiBusyPhase('Rolling 2d6 Oracle...');
    try {
      const oracle = rollWorldOracle();
      audioEngine.playSound('sfx_dice', scenario.mediaPool ?? []);
      const ctxJson = buildWorldContextJson({
        scenarioName: scenario.meta.name,
        worldMarkdown: scenario.worldMarkdown,
        activeMap,
        allMaps: liveMaps,
        partyPos,
        heroes,
        combatants,
        inCombat,
        liveEnemies,
        floorItems,
        inventory,
        partyGold,
        equippedGear,
        globalVars,
        mediaPool: scenario.mediaPool ?? [],
        dmWorldNotes,
        rollingSummary,
        messages: aiMessages,
      });
      const note = await requestOracleNote({
        config: aiConfig,
        locationHint,
        oracleRoll: oracle,
        activeMapId: activeMap?.id ?? currentMapId,
        worldContextJson: ctxJson,
      });
      setDmWorldNotes((prev) => [note, ...prev]);
      setAiMessages((prev) => [
        ...prev,
        {
          id: `sys_${Date.now().toString(36)}`,
          role: 'system',
          text: `2d6 Oracle rolled [${oracle.rolls[0]}+${oracle.rolls[1]}=${oracle.total}] for "${note.locationHint}". Hidden GM World Note recorded behind the screen.`,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setAiErrorMsg((err as Error).message);
    } finally {
      setAiBusyPhase(null);
    }
  };

  const handleAiDmAction = async (actionText: string) => {
    const actor =
      heroes.find((h) => h.instanceId === aiSelectedActorId && h.currentHp > 0) ??
      combatants.find((c) => c.instanceId === aiSelectedActorId && c.kind === 'character' && c.currentHp > 0) ??
      (inCombat && activeActor?.kind === 'character' ? activeActor : undefined) ??
      livingHeroes[0] ??
      heroes[0];
    if (!actor) return;

    setAiErrorMsg(null);
    const playerMsg: AiDmChatMessage = {
      id: `pl_${Date.now().toString(36)}`,
      role: 'player',
      actorName: actor.name,
      text: actionText,
      createdAt: new Date().toISOString(),
    };
    const msgsAfterPlayer = [...aiMessages, playerMsg];
    setAiMessages(msgsAfterPlayer);

    try {
      // Auto-trigger 2d6 Oracle when probing unscripted world features
      const probeKeywords = /(inspect|search|look|peer|examine|climb|descend|enter|open|dig|hatch|sewer|basement|tunnel|attic|crack|passage|hidden|secret|behind)/i;
      const oracle = probeKeywords.test(actionText) ? rollWorldOracle() : undefined;

      const ctxStep1 = buildWorldContextJson({
        scenarioName: scenario.meta.name,
        worldMarkdown: scenario.worldMarkdown,
        activeMap,
        allMaps: liveMaps,
        partyPos,
        heroes,
        combatants,
        inCombat,
        liveEnemies,
        floorItems,
        inventory,
        partyGold,
        equippedGear,
        globalVars,
        mediaPool: scenario.mediaPool ?? [],
        dmWorldNotes,
        rollingSummary,
        messages: msgsAfterPlayer,
      });

      setAiBusyPhase('Step 1: Evaluating stakes & world reality...');
      const step1 = await requestStep1Check({
        config: aiConfig,
        actor,
        actionText,
        oracleRoll: oracle,
        worldContextJson: ctxStep1,
      });

      // Establish hidden world truth BEFORE any dice roll resolves
      let updatedNotes = dmWorldNotes;
      if (step1.newWorldNote) {
        const usedOracle = oracle ?? rollWorldOracle();
        const note: DmWorldNote = {
          id: `note_${Date.now().toString(36)}`,
          mapId: activeMap?.id ?? currentMapId,
          locationHint: step1.newWorldNote.locationHint,
          oracleRolls: usedOracle.rolls,
          oracleTotal: usedOracle.total,
          oracleGuide: usedOracle.guide,
          truth: step1.newWorldNote.truth,
          createdAt: new Date().toISOString(),
        };
        updatedNotes = [note, ...dmWorldNotes];
        setDmWorldNotes(updatedNotes);
      }

      if (!step1.plausible) {
        const rejMsg: AiDmChatMessage = {
          id: `dm_${Date.now().toString(36)}`,
          role: 'dm',
          text: step1.rejectionReason || 'That action is not physically possible right now.',
          createdAt: new Date().toISOString(),
        };
        const nextMsgs = [...msgsAfterPlayer, rejMsg];
        setAiMessages(nextMsgs);
        return;
      }

      setAiBusyPhase('Rolling check...');
      const outcome = executeAiDmCheck(step1, actor, globalVars);
      if (outcome.checkType === 'coin_flip') {
        audioEngine.playSound('sfx_coin', scenario.mediaPool ?? []);
      } else if (outcome.checkType === 'dice_d20') {
        audioEngine.playSound('sfx_dice', scenario.mediaPool ?? []);
      }

      setAiBusyPhase('Step 2: Resolving consequences...');
      const ctxStep2 = buildWorldContextJson({
        scenarioName: scenario.meta.name,
        worldMarkdown: scenario.worldMarkdown,
        activeMap,
        allMaps: liveMaps,
        partyPos,
        heroes,
        combatants,
        inCombat,
        liveEnemies,
        floorItems,
        inventory,
        partyGold,
        equippedGear,
        globalVars,
        mediaPool: scenario.mediaPool ?? [],
        dmWorldNotes: updatedNotes,
        rollingSummary,
        messages: msgsAfterPlayer,
      });

      const step2 = await requestStep2Resolution({
        config: aiConfig,
        actor,
        actionText,
        step1,
        outcome,
        worldContextJson: ctxStep2,
      });

      if (step2.newWorldNote) {
        const usedOracle = oracle ?? rollWorldOracle();
        const note2: DmWorldNote = {
          id: `note_${Date.now().toString(36)}`,
          mapId: activeMap?.id ?? currentMapId,
          locationHint: step2.newWorldNote.locationHint,
          oracleRolls: usedOracle.rolls,
          oracleTotal: usedOracle.total,
          oracleGuide: usedOracle.guide,
          truth: step2.newWorldNote.truth,
          createdAt: new Date().toISOString(),
        };
        updatedNotes = [note2, ...updatedNotes];
        setDmWorldNotes(updatedNotes);
      }

      // Auto-inject hazard damage if AI omitted MODIFY_ENTITY_HP on failed check with hazard damage
      const mutations = [...step2.mutations];
      if (!outcome.success && (outcome.failDamageRolled ?? 0) > 0) {
        const alreadyHurt = mutations.some(
          (m) => m.type === 'MODIFY_ENTITY_HP' && m.targetKind === 'hero' && (m.delta ?? 0) < 0
        );
        if (!alreadyHurt) {
          const alivePool = livingHeroes.length > 0 ? livingHeroes : heroes;
          const failTargetMode = step1.failTarget ?? 'actor';
          if (failTargetMode === 'all_allies') {
            for (const h of alivePool) {
              mutations.push({
                type: 'MODIFY_ENTITY_HP',
                targetKind: 'hero',
                targetId: h.instanceId,
                targetName: h.name,
                delta: -(outcome.failDamageRolled ?? 0),
                reason: `${outcome.failDamageNotation || 'Hazard'} fail damage`,
              });
            }
          } else if (failTargetMode === 'random_ally') {
            const others = alivePool.filter((h) => h.instanceId !== actor.instanceId);
            const pool = others.length > 0 ? others : alivePool;
            const picked = pool[Math.floor(Math.random() * pool.length)] ?? actor;
            mutations.push({
              type: 'MODIFY_ENTITY_HP',
              targetKind: 'hero',
              targetId: picked.instanceId,
              targetName: picked.name,
              delta: -(outcome.failDamageRolled ?? 0),
              reason: `${outcome.failDamageNotation || 'Hazard'} fail damage`,
            });
          } else {
            mutations.push({
              type: 'MODIFY_ENTITY_HP',
              targetKind: 'hero',
              targetId: actor.instanceId,
              targetName: actor.name,
              delta: -(outcome.failDamageRolled ?? 0),
              reason: `${outcome.failDamageNotation || 'Hazard'} fail damage`,
            });
          }
        }
      }

      let mutationLogs: string[] = [];
      let combatToStart: { enemyId: string; enemyName: string; placementId: string } | undefined;
      let latestState = buildCurrentMutableWorldState();

      if (mutations.length > 0) {
        // Push snapshot before applying mutations
        const snap: AiWorldSnapshot = {
          id: `snap_${Date.now().toString(36)}`,
          label: actionText.slice(0, 36),
          createdAt: new Date().toISOString(),
          ...JSON.parse(JSON.stringify(latestState)),
          dmWorldNotes: JSON.parse(JSON.stringify(updatedNotes)),
        };
        setWorldSnapshots((prev) => [...prev.slice(-19), snap]);

        const applied = applyAiDmMutations(mutations, latestState, scenario.rules, scenario.mediaPool ?? []);
        latestState = applied.nextState;
        mutationLogs = applied.logs;
        combatToStart = applied.startCombatWithEnemy;

        setLiveMaps(latestState.liveMaps);
        setLiveEnemiesCatalog(latestState.liveEnemiesCatalog);
        setLiveChests(latestState.liveChests);
        setLiveCustomTerrains(latestState.liveCustomTerrains);
        setLiveEnemies(latestState.liveEnemies);
        liveEnemiesRef.current = latestState.liveEnemies;
        setFloorItems(latestState.floorItems);
        setCurrentMapId(latestState.currentMapId);
        setPartyPos(latestState.partyPos);
        partyPosRef.current = latestState.partyPos;
        setPlayerFacing(latestState.playerFacing);
        setHeroes(latestState.heroes);
        setCombatants(latestState.combatants);
        setGlobalVars(latestState.globalVars);
        setUnlockedDoorIds(latestState.unlockedDoorIds);
        setEquippedGear(latestState.equippedGear);
        onRestoreState?.(latestState.partyGold, latestState.inventory);

        playScriptSounds(applied.soundTriggers);
        if (applied.bgmTrigger) {
          audioEngine.startBgm(applied.bgmTrigger, scenario.mediaPool ?? []);
        }
      }

      const dmMsg: AiDmChatMessage = {
        id: `dm_${Date.now().toString(36)}`,
        role: 'dm',
        text: step2.narration,
        createdAt: new Date().toISOString(),
        checkOutcome: outcome,
        mutationLogs,
      };
      const finalMsgs = [...msgsAfterPlayer, dmMsg];
      setAiMessages(finalMsgs);

      onLog({
        category: outcome.checkType === 'coin_flip' ? 'coin_toss' : outcome.checkType === 'dice_d20' ? 'dice_luck' : 'system',
        title: `AI GM: ${actor.name} — ${actionText.slice(0, 42)}`,
        details: [step2.narration, ...mutationLogs],
      });

      const placedEnemy =
        !combatToStart && step2.startCombatWithPlacementId
          ? latestState.liveEnemies.find((e) => e.id === step2.startCombatWithPlacementId)
          : undefined;

      if (combatToStart && !inCombat) {
        startCombatWithEnemyIds(
          [combatToStart.enemyId],
          combatToStart.enemyName,
          'none',
          combatToStart.placementId,
          latestState.liveEnemiesCatalog,
          latestState.heroes
        );
      } else if (placedEnemy && !inCombat) {
        startCombatWithEnemyIds(
          placedEnemy.enemyIds,
          placedEnemy.label,
          'none',
          placedEnemy.id,
          latestState.liveEnemiesCatalog,
          latestState.heroes
        );
      } else if (inCombat && step2.consumeCombatTurn && activeActor?.kind === 'character') {
        runLifecycleAndAdvance(activeActor, latestState.combatants, latestState.globalVars);
      }

      void maybeUpdateRollingSummary(finalMsgs);
    } catch (err) {
      setAiErrorMsg((err as Error).message);
    } finally {
      setAiBusyPhase(null);
    }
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

  const handleEscapeBattle = () => {
    setCombatants([]);
    setActiveCombatPlacementId(null);
    setBanner('Escaped from battle!');
    onLog({
      category: 'system',
      title: 'Escaped Battle',
      details: ['Party retreated to explore the map.'],
    });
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
  }, [inCombat, turnIndex, activeEvent, pendingTargetAction]);

  useEffect(() => {
    const onBlur = () => setHoveredCombatantId(null);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // Map camera math (fixed 52px tile size, smoothly centered on partyPos)
  const isCompactMobile = viewportSize.h <= 520;
  const TILE_PX = isCompactMobile ? 38 : 52;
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
      {!inCombat && activeMap && (
        <>
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: mapPixelW,
              height: mapPixelH,
              transform: `translate3d(${camX}px, ${camY}px, 0)`,
            }}
          >
            {/* Visible Terrain Tiles (seamless, no grid lines) */}
            {Array.from({ length: Math.max(0, maxVisY - minVisY + 1) }, (_, ry) => {
              const y = minVisY + ry;
              return Array.from({ length: Math.max(0, maxVisX - minVisX + 1) }, (__, rx) => {
                const x = minVisX + rx;
                const tile = activeMap.tiles[y * activeMap.width + x] ?? 'grass';
                const ct = liveCustomTerrains.find((c) => c.id === tile);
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

            {/* Map Entities (Chests, Portals, Events, Doors, Shops) */}
            {activeMap.placements
              .filter((p) => p.kind !== 'hero' && p.kind !== 'enemy' && p.kind !== 'spawn_zone')
              .map((p) => {
                const chestOpened = p.kind === 'chest' && openedChestIds.includes(p.refId);
                const evtDone = p.kind === 'event' && resolvedEventIds.includes(p.id);
                if (chestOpened || evtDone) return null;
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

            {/* Dropped Floor Items */}
            {floorItems
              .filter((fi) => fi.mapId === activeMap.id)
              .map((fi) => (
                <div
                  key={fi.id}
                  onClick={() => handleMapTileClick(fi.x, fi.y)}
                  title={`${fi.item.name} (x${fi.quantity}) — Press [E] to pick up`}
                  style={{
                    position: 'absolute',
                    left: fi.x * TILE_PX + 7,
                    top: fi.y * TILE_PX + 7,
                    width: TILE_PX - 14,
                    height: TILE_PX - 14,
                    borderRadius: 6,
                    background: 'radial-gradient(circle, #fde047, #ca8a04)',
                    boxShadow: '0 0 12px rgba(250, 204, 21, 0.85)',
                    border: '2px solid #fef9c3',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    color: '#0f172a',
                    cursor: 'pointer',
                  }}
                >
                  ✨
                </div>
              ))}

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
              YOU
            </div>
          </div>

          {/* TOP-LEFT OVERLAY: Area Header + Compact Collapsible Party Stats */}
          <div
            style={{
              position: 'absolute',
              top: isCompactMobile ? 6 : 12,
              left: isCompactMobile ? 6 : 12,
              zIndex: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: isCompactMobile ? 4 : 8,
              maxWidth: isCompactMobile ? 'calc(100vw - 220px)' : 'min(330px, calc(100vw - 24px))',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: isCompactMobile ? 4 : 6,
                padding: isCompactMobile ? '4px 7px' : '7px 10px',
                borderRadius: isCompactMobile ? 8 : 10,
                background: 'rgba(13, 17, 23, 0.85)',
                backdropFilter: 'blur(8px)',
                border: '1px solid var(--border)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
              }}
            >
              <Compass size={isCompactMobile ? 13 : 15} color="var(--gold)" />
              {(!isCompactMobile || maps.length <= 1) && (
                <strong style={{ fontSize: isCompactMobile ? '0.76rem' : '0.9rem', color: '#f8fafc' }}>
                  {activeMap.name}
                </strong>
              )}
              {maps.length > 1 && (
                <select
                  value={activeMap.id}
                  onChange={(e) => switchMapArea(e.target.value)}
                  style={{
                    fontSize: isCompactMobile ? '0.7rem' : '0.74rem',
                    padding: '2px 5px',
                    maxWidth: isCompactMobile ? 145 : undefined,
                  }}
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
                      if (save.aiSession) {
                        setLiveMaps(save.aiSession.liveMaps ?? JSON.parse(JSON.stringify(baseMaps)));
                        setLiveEnemiesCatalog(
                          save.aiSession.liveEnemiesCatalog ?? JSON.parse(JSON.stringify(scenario.enemies))
                        );
                        setLiveChests(save.aiSession.liveChests ?? JSON.parse(JSON.stringify(scenario.chests)));
                        setLiveCustomTerrains(
                          save.aiSession.liveCustomTerrains ?? JSON.parse(JSON.stringify(scenario.customTerrains ?? []))
                        );
                        setFloorItems(save.aiSession.floorItems ?? []);
                        setDmWorldNotes(save.aiSession.dmWorldNotes ?? []);
                        setRollingSummary(save.aiSession.rollingSummary ?? '');
                        setLastSummarizedIndex(save.aiSession.lastSummarizedIndex ?? 0);
                        setAiMessages(save.aiSession.messages ?? []);
                      } else {
                        setLiveMaps(JSON.parse(JSON.stringify(baseMaps)));
                        setLiveEnemiesCatalog(JSON.parse(JSON.stringify(scenario.enemies)));
                        setLiveChests(JSON.parse(JSON.stringify(scenario.chests)));
                        setLiveCustomTerrains(JSON.parse(JSON.stringify(scenario.customTerrains ?? [])));
                        setFloorItems([]);
                        setDmWorldNotes([]);
                        setRollingSummary('');
                        setLastSummarizedIndex(0);
                        setAiMessages([]);
                      }
                      setWorldSnapshots([]);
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
              <button
                type="button"
                className={`btn btn-sm ${aiDmOpen ? 'btn-primary' : ''}`}
                onClick={() => setAiDmOpen((v) => !v)}
                title="Toggle AI Game Master Drawer"
              >
                <Bot size={13} color={aiDmOpen ? undefined : '#e9d5ff'} /> AI GM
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
              top: isCompactMobile ? 6 : 12,
              right: isCompactMobile ? 6 : 12,
              zIndex: 20,
              width: isCompactMobile ? 'auto' : 'min(320px, calc(100vw - 24px))',
              maxWidth: isCompactMobile ? 'min(260px, 46vw)' : undefined,
              display: 'flex',
              flexDirection: 'column',
              gap: isCompactMobile ? 4 : 8,
            }}
          >
            <div
              style={{
                padding: isCompactMobile ? '4px 8px' : '8px 10px',
                borderRadius: isCompactMobile ? 8 : 10,
                background: 'rgba(24, 18, 38, 0.88)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(168, 85, 247, 0.55)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: isCompactMobile ? 3 : 5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span
                  onClick={() => setNotifCollapsed((v) => !v)}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: isCompactMobile ? '0.72rem' : '0.78rem', fontWeight: 700, color: '#e9d5ff', cursor: 'pointer' }}
                >
                  <Bell size={12} /> Log
                  {notifCollapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span className="badge badge-gold" style={{ fontSize: isCompactMobile ? '0.68rem' : undefined }}>
                    <Coins size={11} /> {partyGold}g
                  </span>
                  <button
                    type="button"
                    className={`btn btn-sm ${bagOpen ? 'btn-primary' : ''}`}
                    onClick={() => setBagOpen((v) => !v)}
                  >
                    <Briefcase size={11} /> Bag ({inventory.reduce((acc, i) => acc + i.quantity, 0)})
                  </button>
                </div>
              </div>
              {!notifCollapsed && (
                <>
                  <div style={{ fontSize: isCompactMobile ? '0.68rem' : '0.76rem', color: '#f3e8ff' }}>
                    {banner ?? (showTouchControls ? 'Use Joystick to move • Tap Interact near objects.' : 'Move with WASD / Arrows • Press [E] near chests, doors & portals.')}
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
                  bottom: isCompactMobile ? 12 : 22,
                  left: isCompactMobile ? 12 : 22,
                  zIndex: 25,
                  width: isCompactMobile ? 92 : 118,
                  height: isCompactMobile ? 92 : 118,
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
                    width: isCompactMobile ? 36 : 46,
                    height: isCompactMobile ? 36 : 46,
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
                disabled={!nearbyInteractable}
                onClick={() => {
                  if (nearbyInteractable) interactWith(nearbyInteractable.placement);
                }}
                style={{
                  position: 'absolute',
                  bottom: isCompactMobile ? 16 : 32,
                  right: isCompactMobile ? 14 : 26,
                  zIndex: 25,
                  width: isCompactMobile ? 66 : 82,
                  height: isCompactMobile ? 66 : 82,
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
                  gap: 2,
                  fontSize: isCompactMobile ? '0.62rem' : '0.68rem',
                  fontWeight: 800,
                  cursor: nearbyInteractable ? 'pointer' : 'default',
                  touchAction: 'manipulation',
                }}
              >
                <Hand size={isCompactMobile ? 18 : 22} />
                <span>{nearbyInteractable ? nearbyInteractable.actionLabel.split(' ')[0] : 'Interact'}</span>
              </button>
            </>
          )}
        </>
      )}

      {/* ===================== FULLSCREEN BATTLE SCREEN ===================== */}
      {inCombat && (
        <div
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
            padding: isCompactMobile ? '6px 10px' : 20,
            gap: isCompactMobile ? 4 : 8,
            overflow: 'hidden',
            boxSizing: 'border-box',
          }}
        >
          {/* Top-center Battle Banner */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10, flexShrink: 0, gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span
                className="badge badge-crimson"
                style={{ fontSize: isCompactMobile ? '0.72rem' : '0.82rem', padding: isCompactMobile ? '3px 8px' : '5px 10px' }}
              >
                <Swords size={isCompactMobile ? 11 : 13} /> {activeActor?.name}'s Turn
              </span>
              {banner && (
                <span
                  style={{
                    fontSize: isCompactMobile ? '0.7rem' : '0.82rem',
                    color: '#e2e8f0',
                    background: 'rgba(0,0,0,0.45)',
                    padding: isCompactMobile ? '2px 7px' : '4px 10px',
                    borderRadius: 6,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {banner}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${aiDmOpen ? 'btn-primary' : ''}`}
                onClick={() => setAiDmOpen((v) => !v)}
                title="Open AI GM Free-Form Action Drawer"
              >
                <Bot size={13} color={aiDmOpen ? undefined : '#e9d5ff'} /> AI GM
              </button>
              {onExitToStudio && (
                <button type="button" className="btn btn-sm" onClick={onExitToStudio}>
                  <LogOut size={13} /> Studio
                </button>
              )}
            </div>
          </div>

          {/* Center Arena: Left Party Tokens vs Right Enemy Tokens */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              position: 'relative',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: isCompactMobile ? '2px 2vw' : '0 6vw',
              gap: isCompactMobile ? 12 : 40,
            }}
          >
            {/* Left Side: Player Party */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: isCompactMobile ? 6 : 28, zIndex: 5 }}>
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
                      gap: isCompactMobile ? 8 : 14,
                      cursor: h.currentHp > 0 ? 'pointer' : 'default',
                      opacity: h.currentHp <= 0 ? 0.35 : 1,
                      transform: isLunging
                        ? `translateX(${isCompactMobile ? 120 : 260}px) scale(1.08)`
                        : isHit
                        ? 'translateX(-12px)'
                        : 'translateX(0)',
                      transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    {/* HP / SP / Mana Bars to the left of token */}
                    <div style={{ width: isCompactMobile ? 96 : 115, textAlign: 'right' }}>
                      <div
                        style={{
                          fontSize: isCompactMobile ? '0.68rem' : '0.82rem',
                          fontWeight: 700,
                          color: '#f8fafc',
                          marginBottom: isCompactMobile ? 1 : 3,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {h.name}
                      </div>
                      <div style={{ fontSize: isCompactMobile ? '0.6rem' : '0.7rem', color: '#86efac', lineHeight: 1.15 }}>
                        HP {h.currentHp}/{h.maxHp} {h.shield > 0 ? `(+${h.shield})` : ''}
                      </div>
                      <div className="hp-bar-bg" style={{ height: isCompactMobile ? 4 : 6, marginBottom: isCompactMobile ? 1 : 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${hpPct}%` }} />
                      </div>
                      <div style={{ fontSize: isCompactMobile ? '0.58rem' : '0.7rem', color: '#7dd3fc', lineHeight: 1.15 }}>
                        SP {spCur}/{spMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: isCompactMobile ? 3 : 5, marginBottom: isCompactMobile ? 1 : 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${spPct}%`, background: '#38bdf8' }} />
                      </div>
                      <div style={{ fontSize: isCompactMobile ? '0.58rem' : '0.7rem', color: '#d8b4fe', lineHeight: 1.15 }}>
                        MP {manaCur}/{manaMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: isCompactMobile ? 3 : 4 }}>
                        <div className="hp-bar-fill" style={{ width: `${manaPct}%`, background: '#a855f7' }} />
                      </div>
                    </div>

                    {/* Blue Hero Circle + Active Turn Ring */}
                    <div
                      style={{
                        position: 'relative',
                        width: isCompactMobile ? 42 : 68,
                        height: isCompactMobile ? 42 : 68,
                        borderRadius: '50%',
                        background: 'radial-gradient(circle, #38bdf8, #0284c7)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#fff',
                        fontWeight: 900,
                        fontSize: isCompactMobile ? '0.64rem' : '0.88rem',
                        flexShrink: 0,
                        boxShadow: isAllyPickable
                          ? '0 0 0 4px #10b981, 0 0 18px rgba(16, 185, 129, 0.85)'
                          : isTurn
                          ? isCompactMobile
                            ? '0 0 0 3px #0f172a, 0 0 0 6px #facc15, 0 0 14px rgba(250, 204, 21, 0.7)'
                            : '0 0 0 6px #0f172a, 0 0 0 11px #facc15, 0 0 24px rgba(250, 204, 21, 0.7)'
                          : isSelectedTarget
                          ? '0 0 0 3px #34d399, 0 0 14px rgba(52, 211, 153, 0.65)'
                          : enemyAiPreview?.targetId === h.instanceId
                          ? '0 0 0 3px #ef4444, 0 0 16px rgba(239, 68, 68, 0.75)'
                          : isHit
                          ? '0 0 22px #ef4444'
                          : '0 6px 18px rgba(0,0,0,0.55)',
                        border: '2px solid #e0f2fe',
                      }}
                    >
                      {h.name.slice(0, isCompactMobile ? 4 : 5)}
                      {floatingPopups
                        .filter((p) => p.targetId === h.instanceId)
                        .map((p, pidx) => (
                          <span
                            key={p.id}
                            style={{
                              position: 'absolute',
                              top: -20 - pidx * 16,
                              left: '50%',
                              transform: 'translateX(-50%)',
                              color: p.color,
                              fontWeight: 900,
                              fontSize: isCompactMobile ? '0.75rem' : '0.9rem',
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: isCompactMobile ? 8 : 28, zIndex: 5 }}>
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
                      gap: isCompactMobile ? 8 : 14,
                      cursor: c.currentHp > 0 ? 'pointer' : 'default',
                      opacity: c.currentHp <= 0 ? 0.3 : 1,
                      transform: isLunging
                        ? `translateX(-${isCompactMobile ? 120 : 260}px) scale(1.08)`
                        : isHit
                        ? 'translateX(14px)'
                        : 'translateX(0)',
                      transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    {/* Red Enemy Circle */}
                    <div
                      style={{
                        position: 'relative',
                        width: isCompactMobile ? 44 : 72,
                        height: isCompactMobile ? 44 : 72,
                        borderRadius: '50%',
                        background: 'radial-gradient(circle, #ef4444, #991b1b)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#fff',
                        fontWeight: 900,
                        fontSize: isCompactMobile ? '0.64rem' : '0.82rem',
                        flexShrink: 0,
                        boxShadow:
                          pendingTargetAction?.targetSide === 'enemy' && c.currentHp > 0
                            ? '0 0 0 5px #facc15, 0 0 24px rgba(250, 204, 21, 0.85)'
                            : isTurn
                            ? isCompactMobile
                              ? '0 0 0 3px #0f172a, 0 0 0 6px #a855f7, 0 0 14px rgba(168, 85, 247, 0.7)'
                              : '0 0 0 5px #0f172a, 0 0 0 9px #a855f7, 0 0 22px rgba(168, 85, 247, 0.7)'
                            : isTarget && c.currentHp > 0
                            ? '0 0 0 3px #facc15, 0 0 16px rgba(250, 204, 21, 0.65)'
                            : isHit
                            ? '0 0 24px #ffffff'
                            : '0 6px 18px rgba(0,0,0,0.55)',
                        border: '2px solid #fecaca',
                      }}
                    >
                      {c.name.slice(0, isCompactMobile ? 4 : 6)}
                      {floatingPopups
                        .filter((p) => p.targetId === c.instanceId)
                        .map((p, pidx) => (
                          <span
                            key={p.id}
                            style={{
                              position: 'absolute',
                              top: -20 - pidx * 16,
                              left: '50%',
                              transform: 'translateX(-50%)',
                              color: p.color,
                              fontWeight: 900,
                              fontSize: isCompactMobile ? '0.75rem' : '0.9rem',
                              textShadow: '0 2px 6px rgba(0,0,0,0.9)',
                              whiteSpace: 'nowrap',
                              pointerEvents: 'none',
                            }}
                          >
                            {p.text}
                          </span>
                        ))}
                    </div>

                    {/* HP / SP Bars to the right of enemy token */}
                    <div style={{ width: isCompactMobile ? 100 : 120 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: isCompactMobile ? 1 : 3 }}>
                        <strong
                          style={{
                            fontSize: isCompactMobile ? '0.68rem' : '0.82rem',
                            color: '#f8fafc',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {c.name}
                        </strong>
                        {isTarget && c.currentHp > 0 && (
                          <span className="badge badge-gold" style={{ fontSize: isCompactMobile ? '0.54rem' : '0.62rem', padding: isCompactMobile ? '1px 4px' : undefined }}>
                            TARGET
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: isCompactMobile ? '0.6rem' : '0.7rem', color: '#fca5a5', lineHeight: 1.15 }}>
                        HP {c.currentHp}/{c.maxHp} {c.shield > 0 ? `(+${c.shield})` : ''}
                      </div>
                      <div className="hp-bar-bg" style={{ height: isCompactMobile ? 4 : 6, marginBottom: isCompactMobile ? 1 : 3 }}>
                        <div className="hp-bar-fill" style={{ width: `${hpPct}%`, background: '#ef4444' }} />
                      </div>
                      <div style={{ fontSize: isCompactMobile ? '0.58rem' : '0.7rem', color: '#7dd3fc', lineHeight: 1.15 }}>
                        SP {spCur}/{spMax}
                      </div>
                      <div className="hp-bar-bg" style={{ height: isCompactMobile ? 3 : 5 }}>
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
          </div>

          {/* Bottom-Center HUD: Active Player HP/SP + Usable Skills */}
          <div
            style={{
              width: 'min(760px, 100%)',
              margin: '0 auto',
              borderRadius: isCompactMobile ? 8 : 12,
              overflow: 'hidden',
              border: '1px solid var(--border)',
              boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
              zIndex: 10,
              flexShrink: 0,
            }}
          >
            {/* Purple Bar: Active Turn Player HP & SP */}
            <div
              style={{
                background: 'linear-gradient(90deg, #7e22ce, #a855f7)',
                padding: isCompactMobile ? '4px 10px' : '10px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: isCompactMobile ? 6 : 12,
              }}
            >
              <strong style={{ color: '#fff', fontSize: isCompactMobile ? '0.76rem' : '0.92rem' }}>
                {activeActor?.kind === 'character' ? `${activeActor.name} — Ready` : `${activeActor?.name} — Enemy Turn`}
              </strong>
              {activeActor && (
                <div style={{ display: 'flex', alignItems: 'center', gap: isCompactMobile ? 10 : 14, fontSize: isCompactMobile ? '0.72rem' : '0.82rem', color: '#fff', fontWeight: 700 }}>
                  <span>HP: {activeActor.currentHp}/{activeActor.maxHp}{activeActor.shield > 0 ? ` (+${activeActor.shield})` : ''}</span>
                  <span>SP: {activeActor.currentSp ?? 100}/{activeActor.maxSp ?? 100}</span>
                </div>
              )}
            </div>

            {/* Dark Grey Bar: Usable Skills / Bag / Escape */}
            <div
              style={{
                background: '#1e242c',
                padding: isCompactMobile ? '6px 8px' : 12,
                maxHeight: isCompactMobile ? '34vh' : undefined,
                overflowY: 'auto',
              }}
            >
              {activeActor?.kind === 'character' ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: isCompactMobile ? 4 : 6, marginBottom: isCompactMobile ? 6 : 10 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'skills' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('skills')}
                    >
                      <Swords size={12} /> Skills
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleLuckStrike}>
                      <Trophy size={12} /> Luck Strike
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'items' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('items')}
                    >
                      <Sparkles size={12} /> Bag ({inventory.length})
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={handleEscapeBattle} style={{ marginLeft: 'auto' }}>
                      Escape
                    </button>
                  </div>

                  {pendingConfirmSkill ? (
                    <div
                      style={{
                        padding: isCompactMobile ? '8px 10px' : '12px 16px',
                        borderRadius: 8,
                        background: 'rgba(250, 204, 21, 0.12)',
                        border: '1px solid var(--gold)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ color: 'var(--gold)', fontSize: isCompactMobile ? '0.78rem' : '0.9rem' }}>
                        Confirm "{pendingConfirmSkill.name}"? (Targets a random{' '}
                        {pendingConfirmSkill.target === 'random_monster'
                          ? 'Monster'
                          : pendingConfirmSkill.target === 'random_hero'
                          ? 'Hero'
                          : 'Unit'}
                        )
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
                        padding: isCompactMobile ? '8px 10px' : '14px 16px',
                        borderRadius: 8,
                        background: 'rgba(250, 204, 21, 0.12)',
                        border: '1px solid var(--gold)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <strong style={{ color: 'var(--gold)', fontSize: isCompactMobile ? '0.78rem' : '0.9rem' }}>
                        {pendingTargetAction.targetSide === 'ally'
                          ? 'Click a Hero token on the left to use '
                          : 'Click a Monster token on the right to use '}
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
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: isCompactMobile
                          ? 'repeat(auto-fit, minmax(150px, 1fr))'
                          : 'repeat(auto-fit, minmax(210px, 1fr))',
                        gap: isCompactMobile ? 5 : 8,
                      }}
                    >
                      {activeActor.skills.map((skill) => {
                        const cost = skill.spCost ?? 0;
                        const mCost = skill.manaCost ?? 0;
                        const canAfford =
                          (activeActor.currentSp ?? 100) >= cost &&
                          (activeActor.currentMana ?? 50) >= mCost;
                        const atkType =
                          skill.attackType ??
                          (skill.target === 'single_monster' || skill.target === 'random_monster' || skill.target === 'all_monsters' || skill.target === 'random_all'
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
                              padding: isCompactMobile ? '5px 7px' : '8px 10px',
                              borderRadius: 8,
                              border: '1px solid var(--border)',
                              background: canAfford ? 'var(--surface-2)' : 'rgba(15, 23, 42, 0.5)',
                              color: 'var(--text)',
                              cursor: canAfford ? 'pointer' : 'not-allowed',
                              opacity: canAfford ? 1 : 0.5,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: isCompactMobile ? 1 : 3,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                              <strong style={{ fontSize: isCompactMobile ? '0.74rem' : '0.84rem' }}>{skill.name}</strong>
                              <div style={{ display: 'flex', gap: 3 }}>
                                {!isCompactMobile && (
                                  <span className="badge badge-purple" style={{ fontSize: '0.65rem' }}>{atkType}</span>
                                )}
                                {cost > 0 && <span className="badge badge-cyan" style={{ fontSize: '0.62rem' }}>{cost} SP</span>}
                                {mCost > 0 && <span className="badge badge-purple" style={{ fontSize: '0.62rem' }}>{mCost} MP</span>}
                              </div>
                            </div>
                            <div style={{ fontSize: isCompactMobile ? '0.66rem' : '0.72rem', color: 'var(--gold)' }}>
                              {summarizeOutcomeRange(skill.blocks)}
                            </div>
                            {!isCompactMobile && skill.description && (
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
                      const isClicking = isPicked && enemyAiPreview?.step === 'clicking';
                      const cost = skill.spCost ?? 0;
                      const atkType =
                        skill.attackType ??
                        (skill.target === 'single_hero' || skill.target === 'random_hero' || skill.target === 'all_heroes' || skill.target === 'random_all'
                          ? 'melee'
                          : 'support');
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

                    {/* Animated Fake Mouse Cursor for Enemy AI */}
                    {enemyAiPreview && (
                      <div
                        style={{
                          position: 'absolute',
                          left: enemyAiPreview.cursorX,
                          top: enemyAiPreview.cursorY,
                          transform:
                            enemyAiPreview.step === 'clicking'
                              ? 'translate(-2px, -2px) scale(0.82)'
                              : 'translate(-2px, -2px) scale(1)',
                          transition: 'left 0.42s cubic-bezier(0.22, 1, 0.36, 1), top 0.42s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s ease',
                          pointerEvents: 'none',
                          zIndex: 40,
                        }}
                      >
                        {enemyAiPreview.step === 'clicking' && (
                          <span
                            style={{
                              position: 'absolute',
                              left: -10,
                              top: -10,
                              width: 24,
                              height: 24,
                              borderRadius: '50%',
                              border: '2px solid #facc15',
                              boxShadow: '0 0 12px #facc15',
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
                </div>
              )}
            </div>
          </div>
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
          .map((id) => liveEnemiesCatalog.find((e) => e.id === id))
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
                      startCombatWithEnemyIds(p.enemyIds, p.enemyName, 'none', p.placement.id);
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
                    aiSession: {
                      liveMaps,
                      liveEnemiesCatalog,
                      liveChests,
                      liveCustomTerrains,
                      floorItems,
                      dmWorldNotes,
                      rollingSummary,
                      lastSummarizedIndex,
                      messages: aiMessages,
                    },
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
                      aiSession: {
                        liveMaps,
                        liveEnemiesCatalog,
                        liveChests,
                        liveCustomTerrains,
                        floorItems,
                        dmWorldNotes,
                        rollingSummary,
                        lastSummarizedIndex,
                        messages: aiMessages,
                      },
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
                    setResolvedEventIds((prev) => [...prev, evt.id]);
                    if (evt.enemyIds && evt.enemyIds.length > 0) {
                      startCombatWithEnemyIds(evt.enemyIds, evt.eventTitle ?? evt.label ?? 'Ambush');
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

      {/* Victory Banner */}
      {!inCombat && !isDefeat && isVictory && (
        <div className="badge badge-emerald" style={{ padding: '8px 12px', borderRadius: 8, fontSize: '0.88rem' }}>
          <Trophy size={15} /> Victory! Area cleared — keep exploring!
        </div>
      )}

      {/* Slide-out AI DM Drawer & Config Modal */}
      <AiDmDrawer
        open={aiDmOpen}
        config={aiConfig}
        configOpen={aiConfigOpen}
        onClose={() => setAiDmOpen(false)}
        onChangeConfig={(next) => {
          setAiConfig(next);
          saveAiDmConfig(next);
        }}
        onChangeConfigOpen={setAiConfigOpen}
        actors={livingHeroes.length > 0 ? livingHeroes : heroes}
        selectedActorId={
          (livingHeroes.some((h) => h.instanceId === aiSelectedActorId)
            ? aiSelectedActorId
            : inCombat && activeActor?.kind === 'character'
            ? activeActor.instanceId
            : livingHeroes[0]?.instanceId ?? heroes[0]?.instanceId ?? '')
        }
        onChangeActorId={setAiSelectedActorId}
        messages={aiMessages}
        dmWorldNotes={dmWorldNotes}
        rollingSummary={rollingSummary}
        snapshotCount={worldSnapshots.length}
        busyPhase={aiBusyPhase}
        errorMsg={aiErrorMsg}
        onSubmitAction={handleAiDmAction}
        onManualOracle={handleManualOracle}
        onUndoLastAiEdit={handleUndoLastAiEdit}
        onClearChat={() => {
          setAiMessages([]);
          setDmWorldNotes([]);
          setRollingSummary('');
          setLastSummarizedIndex(0);
          setAiErrorMsg(null);
        }}
      />
    </div>
  );
};
