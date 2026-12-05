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
  Character,
  Chest,
  CombatantState,
  CombatEncounter,
  CustomTerrainDef,
  EncounterAdvantageState,
  Enemy,
  HeroWorldState,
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
import type {
  AmbushEventPayload,
  LobbyState,
  MultiplayerRole,
  PeerIntent,
  WorldSnapshot,
} from '../types/multiplayer';
import { evaluateCondition, executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { randomInt, rollDice, tossCoin } from '../engine/dice';
import { evaluateFormula } from '../engine/formula';
import { openChest } from '../engine/loot';
import { audioEngine } from '../engine/audioEngine';
import { exportSaveVsp, importSaveVsp } from '../engine/scenarioIO';
import {
  createEncounterFromProximity,
  DEFAULT_TILE_CONTACT_RADIUS,
  drainPendingJoinersPostAction,
  enqueueHeroTileJoiner,
  initializeHeroWorldStates,
  reconnectHeroToHost,
  tickFreeRoamEnemies,
  type EnemyWanderState,
} from '../engine/encounterEngine';
import type { P2PRoomSession } from '../engine/p2pTransport';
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
  multiplayerRole?: MultiplayerRole;
  localControllerId?: string;
  p2pSession?: P2PRoomSession | null;
  claimedHeroes?: Array<Character & { controllerId: string }>;
  lobbyState?: LobbyState | null;
  initialWorldSnapshot?: WorldSnapshot | null;
  onRegisterWorldSnapshotHandler?: (handler: ((snap: WorldSnapshot) => void) | null) => void;
  onRegisterPeerIntentHandler?: (handler: ((intent: PeerIntent, peerId: string) => void) | null) => void;
  onRegisterIntentRejectedHandler?: (handler: ((reason: string) => void) | null) => void;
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

function buildHeroCombatants(
  scenario: Scenario,
  claimedHeroes?: Array<Character & { controllerId: string }>
): CombatantState[] {
  const dmgFormula = scenario.rules?.dmgPerLevelFormula ?? 'level * 2';
  const sourceChars: Array<Character & { controllerId?: string }> =
    claimedHeroes && claimedHeroes.length > 0 ? claimedHeroes : scenario.characters;
  return sourceChars.map((ch) => {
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
      onCombatEnter: ch.onCombatEnter,
      onAmbush: ch.onAmbush,
      controllerId: ch.controllerId ?? 'local',
      encounterId: null,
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
  multiplayerRole = 'singleplayer',
  localControllerId = 'local',
  p2pSession = null,
  claimedHeroes,
  lobbyState = null,
  initialWorldSnapshot = null,
  onRegisterWorldSnapshotHandler,
  onRegisterPeerIntentHandler,
  onRegisterIntentRejectedHandler,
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

  const [heroes, setHeroes] = useState<CombatantState[]>(() =>
    initialSave?.heroes ?? buildHeroCombatants(scenario, claimedHeroes)
  );
  const [heroWorlds, setHeroWorlds] = useState<Record<string, HeroWorldState>>(() => {
    const initHeroList = initialSave?.heroes ?? buildHeroCombatants(scenario, claimedHeroes);
    const startMap = initialSave?.currentMapId ?? baseMaps[0]?.id ?? '';
    const mapObj = baseMaps.find((m) => m.id === startMap) ?? baseMaps[0];
    const heroPlc = mapObj?.placements.find((p) => p.kind === 'hero');
    const spawn = initialSave?.playerPos ?? (heroPlc ? { x: heroPlc.x, y: heroPlc.y } : { x: 1, y: 2 });
    return initializeHeroWorldStates(initHeroList, {
      mapId: startMap,
      x: spawn.x,
      y: spawn.y,
      facing: initialSave?.playerFacing ?? 'E',
      defaultControllerId: 'local',
    }).heroWorlds;
  });
  const [encounters, setEncounters] = useState<Record<string, CombatEncounter>>({});
  const [activeAmbushEvent, setActiveAmbushEvent] = useState<AmbushEventPayload | null>(null);
  const [globalVars, setGlobalVars] = useState<Record<string, VariableState>>(() =>
    initialSave?.globalVars ?? buildInitialGlobalVars(scenario.variables)
  );
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [openedChestIds, setOpenedChestIds] = useState<string[]>(() => initialSave?.openedChestIds ?? []);
  const [resolvedEventIds, setResolvedEventIds] = useState<string[]>(() => initialSave?.resolvedEventIds ?? []);
  const [defeatedPlacementIds, setDefeatedPlacementIds] = useState<string[]>(() => initialSave?.defeatedPlacementIds ?? []);
  const [unlockedDoorIds, setUnlockedDoorIds] = useState<string[]>(() => initialSave?.unlockedDoorIds ?? []);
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

  const localHeroId =
    multiplayerRole !== 'singleplayer'
      ? heroes.find((h) => h.controllerId === localControllerId)?.instanceId ?? heroes[0]?.instanceId ?? ''
      : heroes[0]?.instanceId ?? '';
  const localHeroWorld = heroWorlds[localHeroId];
  const localEncounterId = localHeroWorld?.encounterId ?? null;
  const localEncounter = localEncounterId ? encounters[localEncounterId] ?? null : null;
  const combatants = localEncounter ? localEncounter.combatants : [];
  const turnIndex = localEncounter ? localEncounter.turnIndex : 0;

  const heroWorldsRef = useRef(heroWorlds);
  heroWorldsRef.current = heroWorlds;
  const heroesRef = useRef(heroes);
  heroesRef.current = heroes;
  const encountersRef = useRef(encounters);
  encountersRef.current = encounters;
  const globalVarsRef = useRef(globalVars);
  globalVarsRef.current = globalVars;
  const lobbyStateRef = useRef(lobbyState);
  lobbyStateRef.current = lobbyState;
  const activeMapRef = useRef(activeMap);
  activeMapRef.current = activeMap;
  const latestWorldSnapshotDataRef = useRef({
    partyGold,
    inventory,
    equippedGear,
    openedChestIds,
    resolvedEventIds,
    unlockedDoorIds,
    floorItems,
    aiMessages,
    dmWorldNotes,
    banner,
    currentMapId,
    liveMaps,
    liveEnemiesCatalog,
    liveChests,
    liveCustomTerrains,
    globalVars,
    logs,
    defeatedPlacementIds,
    p2pSession,
  });
  latestWorldSnapshotDataRef.current = {
    partyGold,
    inventory,
    equippedGear,
    openedChestIds,
    resolvedEventIds,
    unlockedDoorIds,
    floorItems,
    aiMessages,
    dmWorldNotes,
    banner,
    currentMapId,
    liveMaps,
    liveEnemiesCatalog,
    liveChests,
    liveCustomTerrains,
    globalVars,
    logs,
    defeatedPlacementIds,
    p2pSession,
  };
  const enemyWanderEngineRef = useRef<Record<string, EnemyWanderState>>({});
  const snapshotSeqRef = useRef(0);
  const lastAppliedSeqRef = useRef(-1);
  const lastMoveSyncAtRef = useRef(0);
  const lastMoveIntentAtRef = useRef(0);

  const setCombatants = (
    updater: CombatantState[] | ((prev: CombatantState[]) => CombatantState[]),
    targetEncId: string | null = localEncounterId
  ) => {
    if (!targetEncId) return;
    setEncounters((prev) => {
      const enc = prev[targetEncId];
      if (!enc) return prev;
      const nextCombatants = typeof updater === 'function' ? updater(enc.combatants) : updater;
      const next = {
        ...prev,
        [targetEncId]: { ...enc, combatants: nextCombatants },
      };
      encountersRef.current = next;
      return next;
    });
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

  const broadcastWorldSnapshot = (overrides?: {
    heroWorlds?: Record<string, HeroWorldState>;
    heroes?: CombatantState[];
    liveEnemies?: AiLiveEnemyInstance[];
    encounters?: Record<string, CombatEncounter>;
    globalVars?: Record<string, VariableState>;
    ambushEvent?: AmbushEventPayload | null;
    banner?: string | null;
    currentMapId?: string;
    openedChestIds?: string[];
    resolvedEventIds?: string[];
    defeatedPlacementIds?: string[];
    unlockedDoorIds?: string[];
    floorItems?: FloorItem[];
    aiMessages?: AiDmChatMessage[];
    dmWorldNotes?: DmWorldNote[];
    partyGold?: number;
    inventory?: AwardedItem[];
    equippedGear?: Record<string, { weapon?: LootItem; armor?: LootItem }>;
  }) => {
    const latest = latestWorldSnapshotDataRef.current;
    if (multiplayerRole !== 'host' || !latest.p2pSession) return;
    snapshotSeqRef.current += 1;
    const snapshot: WorldSnapshot = {
      seq: snapshotSeqRef.current,
      timestamp: Date.now(),
      currentMapId: overrides?.currentMapId ?? latest.currentMapId,
      heroWorlds: overrides?.heroWorlds ?? heroWorldsRef.current,
      heroes: overrides?.heroes ?? heroesRef.current,
      liveEnemies: overrides?.liveEnemies ?? liveEnemiesRef.current,
      encounters: overrides?.encounters ?? encountersRef.current,
      globalVars: overrides?.globalVars ?? latest.globalVars,
      partyGold: overrides?.partyGold ?? latest.partyGold,
      inventory: overrides?.inventory ?? latest.inventory,
      equippedGear: overrides?.equippedGear ?? latest.equippedGear,
      openedChestIds: overrides?.openedChestIds ?? latest.openedChestIds,
      resolvedEventIds: overrides?.resolvedEventIds ?? latest.resolvedEventIds,
      defeatedPlacementIds: overrides?.defeatedPlacementIds ?? latest.defeatedPlacementIds,
      unlockedDoorIds: overrides?.unlockedDoorIds ?? latest.unlockedDoorIds,
      floorItems: overrides?.floorItems ?? latest.floorItems,
      liveMaps: latest.liveMaps,
      liveEnemiesCatalog: latest.liveEnemiesCatalog,
      liveChests: latest.liveChests,
      liveCustomTerrains: latest.liveCustomTerrains,
      logs: latest.logs,
      aiMessages: overrides?.aiMessages ?? latest.aiMessages,
      dmWorldNotes: overrides?.dmWorldNotes ?? latest.dmWorldNotes,
      ambushEvent: overrides?.ambushEvent ?? null,
      banner: overrides?.banner !== undefined ? overrides.banner : latest.banner,
    };
    void latest.p2pSession.sendBroadcast({ type: 'WorldSnapshot', snapshot });
  };

  const applyWorldSnapshot = (snap: WorldSnapshot) => {
    if (multiplayerRole !== 'peer') return;
    if (snap.seq <= lastAppliedSeqRef.current) return;
    lastAppliedSeqRef.current = snap.seq;

    heroWorldsRef.current = snap.heroWorlds;
    setHeroWorlds(snap.heroWorlds);
    heroesRef.current = snap.heroes;
    setHeroes(snap.heroes);
    liveEnemiesRef.current = snap.liveEnemies;
    setLiveEnemies(snap.liveEnemies);
    encountersRef.current = snap.encounters;
    setEncounters(snap.encounters);
    globalVarsRef.current = snap.globalVars;
    setGlobalVars(snap.globalVars);
    setEquippedGear(snap.equippedGear);
    setOpenedChestIds(snap.openedChestIds);
    setResolvedEventIds(snap.resolvedEventIds);
    setDefeatedPlacementIds(snap.defeatedPlacementIds);
    setUnlockedDoorIds(snap.unlockedDoorIds);
    setFloorItems(snap.floorItems);
    if (snap.liveMaps) setLiveMaps(snap.liveMaps);
    if (snap.liveEnemiesCatalog) setLiveEnemiesCatalog(snap.liveEnemiesCatalog);
    if (snap.liveChests) setLiveChests(snap.liveChests);
    if (snap.liveCustomTerrains) setLiveCustomTerrains(snap.liveCustomTerrains);
    if (snap.aiMessages) setAiMessages(snap.aiMessages);
    if (snap.dmWorldNotes) setDmWorldNotes(snap.dmWorldNotes);
    if (snap.ambushEvent) setActiveAmbushEvent(snap.ambushEvent);
    if (snap.banner !== undefined) setBanner(snap.banner);
    onRestoreState?.(snap.partyGold, snap.inventory);

    const myHero =
      snap.heroes.find((h) => h.controllerId === localControllerId) ?? snap.heroes[0];
    const myHw = myHero ? snap.heroWorlds[myHero.instanceId] : undefined;
    if (myHw) {
      if (myHw.mapId !== currentMapId) setCurrentMapId(myHw.mapId);
      const drift = Math.hypot(myHw.x - partyPosRef.current.x, myHw.y - partyPosRef.current.y);
      if (drift > 1.5 || myHw.mapId !== currentMapId || myHw.encounterId !== null) {
        const nextPos = { x: myHw.x, y: myHw.y };
        partyPosRef.current = nextPos;
        setPartyPos(nextPos);
        playerFacingRef.current = myHw.facing;
        setPlayerFacing(myHw.facing);
      }
    } else if (snap.currentMapId !== currentMapId) {
      setCurrentMapId(snap.currentMapId);
    }
  };

  useEffect(() => {
    if (multiplayerRole === 'peer' && initialWorldSnapshot) {
      applyWorldSnapshot(initialWorldSnapshot);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!onRegisterWorldSnapshotHandler) return;
    onRegisterWorldSnapshotHandler((snap) => {
      applyWorldSnapshot(snap);
    });
    return () => onRegisterWorldSnapshotHandler(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onRegisterWorldSnapshotHandler, localControllerId, currentMapId]);

  useEffect(() => {
    if (!onRegisterIntentRejectedHandler) return;
    onRegisterIntentRejectedHandler((reason) => {
      setBanner(`Action rejected: ${reason}`);
    });
    return () => onRegisterIntentRejectedHandler(null);
  }, [onRegisterIntentRejectedHandler]);

  const startCombatWithEnemyIds = (
    enemyIds: string[],
    reason: string,
    advantage: boolean | 'hero' | 'enemy' | 'none' = 'none',
    placementId?: string,
    overrideCatalog?: Enemy[],
    overrideHeroes?: CombatantState[],
    triggerHeroIdOverride?: string,
    combatTileOverride?: { x: number; y: number }
  ) => {
    const advMode: 'hero' | 'enemy' | 'none' =
      advantage === true ? 'hero' : advantage === false ? 'none' : advantage;
    const advantageState: EncounterAdvantageState =
      advMode === 'hero' ? 'advantage' : advMode === 'enemy' ? 'disadvantage' : 'normal';
    if (enemyIds.length === 0) return;
    const catalog = overrideCatalog ?? liveEnemiesCatalog;
    const plc = placementId ? activeMap?.placements.find((p) => p.id === placementId) : undefined;
    const liveFoeMatch = placementId ? liveEnemiesRef.current.find((e) => e.id === placementId) : undefined;
    const trigHeroId = triggerHeroIdOverride ?? localHeroId;
    const trigHw = heroWorldsRef.current[trigHeroId];
    const combatTile = combatTileOverride
      ? combatTileOverride
      : liveFoeMatch
      ? { x: Math.round(liveFoeMatch.x), y: Math.round(liveFoeMatch.y) }
      : plc
      ? { x: plc.x, y: plc.y }
      : { x: Math.round(trigHw?.x ?? partyPosRef.current.x), y: Math.round(trigHw?.y ?? partyPosRef.current.y) };

    const encId = `enc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const proxRes = createEncounterFromProximity({
      encounterId: encId,
      mapId: trigHw?.mapId ?? currentMapId,
      combatTile,
      reason,
      advantageState,
      heroWorlds: heroWorldsRef.current,
      heroes: overrideHeroes ?? heroesRef.current,
      liveEnemies: liveEnemiesRef.current,
      enemyCatalog: catalog,
      placement: plc,
      rules: scenario.rules,
      triggerHeroId: trigHeroId || undefined,
      triggerPlacementId: placementId,
      fallbackEnemyIds: enemyIds,
      globalCombatStart: scenario.globalCombatStart,
      globalVars: globalVarsRef.current,
      inventory,
    });

    const spawnedEnemies = proxRes.encounter.combatants.filter((c) => c.kind === 'enemy');
    if (spawnedEnemies.length === 0) return;

    const isLocalEncounter = !triggerHeroIdOverride || triggerHeroIdOverride === localHeroId;
    if (isLocalEncounter) {
      const isBoss = spawnedEnemies.some((e) => catalog.find((t) => t.id === e.sourceId)?.tier === 'boss');
      setCombatMusicContext({ advMode, isBoss, overrideBgmId: plc?.battleBgmId });
    }

    const nextEncounters = {
      ...encountersRef.current,
      [encId]: proxRes.encounter,
    };
    encountersRef.current = nextEncounters;
    setEncounters(nextEncounters);

    heroWorldsRef.current = proxRes.heroWorlds;
    setHeroWorlds(proxRes.heroWorlds);

    heroesRef.current = proxRes.heroes;
    setHeroes(proxRes.heroes);

    liveEnemiesRef.current = proxRes.liveEnemies;
    setLiveEnemies(proxRes.liveEnemies);

    globalVarsRef.current = proxRes.globalVars;
    setGlobalVars(proxRes.globalVars);

    if (proxRes.goldDelta !== 0) onAwardLoot(proxRes.goldDelta, []);
    if (isLocalEncounter) {
      setSelectedTargetId(spawnedEnemies[0].instanceId);
      setBattleSubMenu('skills');
    }
    const firstStrike = advMode === 'hero';
    onLog({
      category: 'system',
      title: `${firstStrike ? 'AMBUSH! First Strike: ' : 'Combat Started: '}${reason}`,
      details: [...spawnedEnemies.map((e) => `${e.name} (${e.maxHp} HP)`), ...proxRes.logs],
    });
    broadcastWorldSnapshot({
      heroWorlds: proxRes.heroWorlds,
      heroes: proxRes.heroes,
      liveEnemies: proxRes.liveEnemies,
      encounters: nextEncounters,
      globalVars: proxRes.globalVars,
    });
  };

  // Clear combat & initialize live roaming/spawned enemies when switching map areas
  useEffect(() => {
    if (multiplayerRole === 'peer') return;
    setEncounters({});
    encountersRef.current = {};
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
    if (multiplayerRole === 'peer') return;
    const wonEncounters = Object.values(encounters).filter(
      (enc) =>
        enc.victoryResult == null &&
        enc.combatants.length > 0 &&
        enc.combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0).length === 0
    );
    if (wonEncounters.length === 0) return;

    audioEngine.playSound('sfx_victory', scenario.mediaPool ?? []);

    let nextDefeated = [...defeatedPlacementIds];
    let nextHeroWorlds = { ...heroWorldsRef.current };
    let nextHeroes = [...heroesRef.current];
    let curGlobal = { ...globalVarsRef.current };
    const nextEncounters = { ...encountersRef.current };
    const allRewardParts: string[] = [];
    const allEndLogs: string[] = [];
    let totalGoldAward = 0;
    const allDroppedItems: AwardedItem[] = [];

    for (const enc of wonEncounters) {
      if (enc.placementId && !nextDefeated.includes(enc.placementId)) {
        nextDefeated.push(enc.placementId);
      }

      let curCombatants = enc.combatants;
      for (const unit of curCombatants.filter((c) => c.kind === 'character' && c.currentHp > 0)) {
        const hooks = [...(unit.onCombatEnd ?? []), ...(scenario.globalCombatEnd ?? [])];
        if (hooks.length > 0) {
          const res = executeEffectBlocks(hooks, unit.instanceId, undefined, curCombatants, Math.random, curGlobal);
          curCombatants = res.updatedCombatants;
          curGlobal = res.updatedGlobalVars;
          allEndLogs.push(...res.logs);
        }
      }

      const defeatedEnemies = curCombatants.filter((c) => c.kind === 'enemy');
      let totalXp = 0;
      let totalGold = 0;
      for (const foe of defeatedEnemies) {
        const tmpl = liveEnemiesCatalog.find((e) => e.id === foe.sourceId);
        if (!tmpl) continue;
        totalXp += tmpl.xpReward ?? (tmpl.level ?? 1) * 25;
        totalGold += tmpl.goldReward ?? (tmpl.level ?? 1) * 10;
        for (const drop of tmpl.lootDrops ?? []) {
          if (Math.random() * 100 <= drop.dropChance) {
            const qty = randomInt(drop.quantityMin || 1, Math.max(drop.quantityMin || 1, drop.quantityMax || 1));
            allDroppedItems.push({ item: drop, quantity: qty });
          }
        }
      }
      totalGoldAward += totalGold;

      const xpFormula = scenario.rules?.xpToNextLevelFormula ?? 'level * 100';
      const hpFormula = scenario.rules?.hpPerLevelFormula ?? '8';
      const dmgFormula = scenario.rules?.dmgPerLevelFormula ?? 'level * 2';
      const levelUpMsgs: string[] = [];

      curCombatants = curCombatants.map((unit) => {
        if (unit.kind !== 'character') return unit;
        if (unit.currentHp <= 0) return { ...unit, encounterId: null };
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
        return { ...unit, level: lvl, xp, maxHp, currentHp: curHp, atkBonus, encounterId: null };
      });

      const updatedHeroMap = new Map<string, CombatantState>();
      for (const c of curCombatants) {
        if (c.kind === 'character') updatedHeroMap.set(c.instanceId, c);
      }
      nextHeroes = nextHeroes.map((h) => {
        const up = updatedHeroMap.get(h.instanceId);
        if (up) return up;
        return h.encounterId === enc.encounterId ? { ...h, encounterId: null } : h;
      });
      for (const [hid, hw] of Object.entries(nextHeroWorlds)) {
        if (hw.encounterId === enc.encounterId) {
          nextHeroWorlds[hid] = { ...hw, encounterId: null };
        }
      }
      delete nextEncounters[enc.encounterId];

      if (totalXp > 0) allRewardParts.push(`+${totalXp} XP`);
      if (totalGold > 0) allRewardParts.push(`+${totalGold}g`);
      if (levelUpMsgs.length > 0) allRewardParts.push(...levelUpMsgs);
    }

    if (allDroppedItems.length > 0) {
      allRewardParts.push(allDroppedItems.map((d) => `+${d.quantity}x ${d.item.name}`).join(', '));
    }
    if (totalGoldAward > 0 || allDroppedItems.length > 0) {
      onAwardLoot(totalGoldAward, allDroppedItems);
    }

    setDefeatedPlacementIds(nextDefeated);
    encountersRef.current = nextEncounters;
    setEncounters(nextEncounters);
    heroWorldsRef.current = nextHeroWorlds;
    setHeroWorlds(nextHeroWorlds);
    heroesRef.current = nextHeroes;
    setHeroes(nextHeroes);
    globalVarsRef.current = curGlobal;
    setGlobalVars(curGlobal);

    const nextBanner = allRewardParts.length > 0 ? `Victory! ${allRewardParts.join(' • ')}` : banner;
    if (allRewardParts.length > 0 || allEndLogs.length > 0) {
      setBanner(nextBanner);
      onLog({
        category: 'loot_chest',
        title: 'Victory Rewards',
        details: [...allRewardParts, ...allEndLogs],
      });
    }

    broadcastWorldSnapshot({
      heroWorlds: nextHeroWorlds,
      heroes: nextHeroes,
      encounters: nextEncounters,
      globalVars: curGlobal,
      defeatedPlacementIds: nextDefeated,
      banner: nextBanner,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encounters, multiplayerRole]);

  const activeActor = combatants[turnIndex];

  const runLifecycleAndAdvance = (
    endingActor: CombatantState,
    baseCombatants: CombatantState[],
    baseGlobalVars: Record<string, VariableState>,
    targetEncounterId?: string
  ) => {
    const encId = targetEncounterId ?? localEncounterId;
    const baseEnc = encId ? encountersRef.current[encId] : undefined;
    if (!baseEnc) return;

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

    // 2. Drain any pending mid-combat hero/enemy joiners at post-action boundary
    let nextHeroWorlds = heroWorldsRef.current;
    let nextHeroes = heroesRef.current;
    let curTurnIndex = baseEnc.turnIndex;
    let latestAmbush: AmbushEventPayload | null = null;

    if (baseEnc.pendingJoiners.length > 0) {
      const drainRes = drainPendingJoinersPostAction({
        encounter: {
          ...baseEnc,
          combatants: curCombatants,
          turnIndex: curTurnIndex,
          actionSeq: baseEnc.actionSeq + 1,
        },
        heroWorlds: nextHeroWorlds,
        heroes: nextHeroes,
        enemyCatalog: liveEnemiesCatalog,
        globalVars: curGlobal,
        inventory,
      });
      curCombatants = drainRes.encounter.combatants;
      curTurnIndex = drainRes.encounter.turnIndex;
      nextHeroWorlds = drainRes.heroWorlds;
      nextHeroes = drainRes.heroes;
      curGlobal = drainRes.globalVars;
      if (drainRes.goldDelta !== 0) onAwardLoot(drainRes.goldDelta, []);
      hookLogs.push(...drainRes.logs);

      if (drainRes.ambushEvents.length > 0) {
        latestAmbush = drainRes.ambushEvents[drainRes.ambushEvents.length - 1];
        setActiveAmbushEvent(latestAmbush);
        for (const ev of drainRes.ambushEvents) {
          onLog({
            category: 'coin_toss',
            title: ev.ambushTriggered
              ? `AMBUSH! ${ev.heroName} joined (${ev.coinResult}, ${ev.headsChancePct}% Heads)`
              : `${ev.heroName} joined (${ev.coinResult}, ${ev.headsChancePct}% Heads)`,
            details: ev.logs.length > 0 ? ev.logs : [`Target: ${ev.targetEnemyName || 'N/A'}`],
          });
        }
        setBanner(
          latestAmbush.ambushTriggered
            ? `⚡ ${latestAmbush.heroName} won SP Coin Flip (${latestAmbush.headsChancePct}%) — AMBUSH on ${latestAmbush.targetEnemyName}!`
            : `⚔️ ${latestAmbush.heroName} joined the battle! (Coin: ${latestAmbush.coinResult})`
        );
      }
    }

    // 3. Find next living combatant (skipping any whose skipTurns > 0)
    let nextIdx = curTurnIndex;
    for (let step = 1; step <= curCombatants.length * 2; step++) {
      const cand = (curTurnIndex + step) % curCombatants.length;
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

    const updatedEnc: CombatEncounter = {
      ...baseEnc,
      combatants: curCombatants,
      turnIndex: nextIdx,
      actionSeq: baseEnc.actionSeq + 1,
      pendingJoiners: [],
    };
    const nextEncounters = { ...encountersRef.current, [encId!]: updatedEnc };
    encountersRef.current = nextEncounters;
    setEncounters(nextEncounters);

    const combatantHeroMap = new Map<string, CombatantState>();
    for (const c of curCombatants) {
      if (c.kind === 'character') combatantHeroMap.set(c.instanceId, c);
    }
    const mergedHeroes = nextHeroes.map((h) => combatantHeroMap.get(h.instanceId) ?? h);

    heroWorldsRef.current = nextHeroWorlds;
    setHeroWorlds(nextHeroWorlds);
    heroesRef.current = mergedHeroes;
    setHeroes(mergedHeroes);
    globalVarsRef.current = curGlobal;
    setGlobalVars(curGlobal);

    broadcastWorldSnapshot({
      heroWorlds: nextHeroWorlds,
      heroes: mergedHeroes,
      encounters: nextEncounters,
      globalVars: curGlobal,
      ambushEvent: latestAmbush,
    });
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

  const isLocalPlayersTurn =
    multiplayerRole === 'singleplayer' ||
    Boolean(activeActor && activeActor.kind === 'character' && activeActor.controllerId === localControllerId);

  // Auto-AI for Enemy Turns (Host / Singleplayer only)
  useEffect(() => {
    if (multiplayerRole === 'peer') return;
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
      const encId = localEncounterId;
      playSkillAnimation(activeActor.instanceId, target.instanceId, atkType, () => {
        const latestEnc = encId ? encountersRef.current[encId] : undefined;
        const latestCombatants = latestEnc?.combatants ?? combatants;
        const latestSnap = latestWorldSnapshotDataRef.current;
        const withSpSpent = latestCombatants.map((c) =>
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
          latestSnap.globalVars,
          latestSnap.inventory
        );
        spawnPopupsFromDiff(latestCombatants, res.updatedCombatants);
        const summary = res.logs[0] ?? 'Executed.';
        setBanner(`${activeActor.name} used "${chosenSkill.name}" → ${summary}`);
        onLog({
          category: 'auto_skill',
          title: `[Monster] ${activeActor.name} used "${chosenSkill.name}"`,
          details: res.logs.length > 0 ? res.logs : ['Executed.'],
        });
        runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars, encId ?? undefined);
      });
    }, 860);

    return () => {
      clearTimeout(tMove);
      clearTimeout(tClick);
      clearTimeout(tExecute);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCombat, turnIndex, activeActor?.instanceId, isBusyAnimating, multiplayerRole]);

  // Host-only background Auto-AI for split-world encounters that the Host's hero is not currently in
  useEffect(() => {
    if (multiplayerRole !== 'host') return;
    const bgEnc = Object.values(encounters).find((enc) => {
      if (enc.encounterId === localEncounterId || enc.victoryResult != null) return false;
      const actor = enc.combatants[enc.turnIndex];
      const hasAliveHeroes = enc.combatants.some((c) => c.kind === 'character' && c.currentHp > 0);
      const hasAliveEnemies = enc.combatants.some((c) => c.kind === 'enemy' && c.currentHp > 0);
      return Boolean(actor && actor.kind === 'enemy' && actor.currentHp > 0 && hasAliveHeroes && hasAliveEnemies);
    });
    if (!bgEnc) return;
    const bgActor = bgEnc.combatants[bgEnc.turnIndex];
    if (!bgActor) return;

    const timer = setTimeout(() => {
      const latestEnc = encountersRef.current[bgEnc.encounterId];
      if (!latestEnc) return;
      const actor = latestEnc.combatants[latestEnc.turnIndex];
      if (!actor || actor.kind !== 'enemy' || actor.currentHp <= 0) return;
      const aliveHeroes = latestEnc.combatants.filter((c) => c.kind === 'character' && c.currentHp > 0);
      if (aliveHeroes.length === 0) return;
      if (actor.skills.length === 0) {
        runLifecycleAndAdvance(actor, latestEnc.combatants, globalVarsRef.current, latestEnc.encounterId);
        return;
      }
      const chosenSkill = actor.skills[Math.floor(Math.random() * actor.skills.length)];
      const target = aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)];
      const res = executeEffectBlocks(
        chosenSkill.blocks,
        actor.instanceId,
        target?.instanceId,
        latestEnc.combatants,
        Math.random,
        globalVarsRef.current,
        inventory
      );
      runLifecycleAndAdvance(actor, res.updatedCombatants, res.updatedGlobalVars, latestEnc.encounterId);
    }, 650);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encounters, localEncounterId, multiplayerRole]);

  const executeHeroSkillOnTarget = (skill: Skill, explicitTargetId?: string) => {
    if (!activeActor || activeActor.kind !== 'character' || battleAnim) return;
    if (!isLocalPlayersTurn) {
      setBanner(`Waiting for ${activeActor.name}'s player...`);
      return;
    }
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

    if (multiplayerRole === 'peer') {
      if (p2pSession && localEncounterId) {
        void p2pSession.sendIntent({
          type: 'CombatActionIntent',
          controllerId: localControllerId,
          encounterId: localEncounterId,
          actorInstanceId: activeActor.instanceId,
          action: {
            kind: 'skill',
            skillId: skill.id,
            targetInstanceId: explicitTargetId ?? target?.instanceId,
          },
        });
      }
      return;
    }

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
    if (multiplayerRole === 'peer') {
      if (p2pSession) {
        void p2pSession.sendIntent({
          type: 'CombatActionIntent',
          controllerId: localControllerId,
          encounterId: localEncounterId ?? '',
          actorInstanceId: heroInstanceId,
          action: { kind: 'equip', itemId: item.id, heroInstanceId },
        });
      }
      return;
    }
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
    if (multiplayerRole === 'peer') {
      if (p2pSession && inCombat && localEncounterId && activeActor) {
        void p2pSession.sendIntent({
          type: 'CombatActionIntent',
          controllerId: localControllerId,
          encounterId: localEncounterId,
          actorInstanceId: activeActor.instanceId,
          action: {
            kind: 'item',
            itemId: awarded.item.id,
            targetInstanceId: explicitTargetId,
          },
        });
      }
      return;
    }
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
    const nextPos = {
      x: entryX ?? heroPlc?.x ?? 1,
      y: entryY ?? heroPlc?.y ?? Math.floor(targetMap.height / 2),
    };
    setPartyPos(nextPos);
    partyPosRef.current = nextPos;
    const nextHeroWorlds = { ...heroWorldsRef.current };
    for (const [hid, hw] of Object.entries(nextHeroWorlds)) {
      if (
        (multiplayerRole === 'singleplayer' && hw.controllerId === 'local') ||
        hid === localHeroId
      ) {
        nextHeroWorlds[hid] = {
          ...hw,
          mapId: targetMap.id,
          x: nextPos.x,
          y: nextPos.y,
        };
      }
    }
    heroWorldsRef.current = nextHeroWorlds;
    setHeroWorlds(nextHeroWorlds);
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
    if (multiplayerRole === 'peer') {
      if (!p2pSession) return;
      if (p.kind === 'shop') {
        setActiveShop(p);
        return;
      }
      if (p.kind === 'event' && !resolvedEventIds.includes(p.id)) {
        setActiveEvent(p);
        return;
      }
      if (p.kind === 'savepoint') {
        setActiveSavepoint(p);
        return;
      }
      const interactKind =
        p.kind === 'chest'
          ? 'chest'
          : p.kind === 'door'
          ? 'door'
          : p.kind === 'portal'
          ? 'portal'
          : 'chest';
      void p2pSession.sendIntent({
        type: 'FreeRoamInteractIntent',
        controllerId: localControllerId,
        heroId: localHeroId,
        interactKind,
        placementId: p.id,
      });
      return;
    }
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

  const isLocalInputPaused =
    inCombat ||
    isDefeat ||
    Boolean(activeEvent || activeShop || activeSavepoint || ambushPrompt || rollOverlay || bagOpen || aiDmOpen || aiConfigOpen || aiBusyPhase);
  const isMapPaused = multiplayerRole === 'singleplayer' ? isLocalInputPaused : false;
  const resolveEncounterRef = useRef(resolveDirectionalEncounter);
  useEffect(() => {
    resolveEncounterRef.current = resolveDirectionalEncounter;
  });
  useEffect(() => {
    if (isLocalInputPaused) {
      keysHeldRef.current = {};
    } else {
      encounterCooldownRef.current = performance.now() + 1200;
    }
  }, [isLocalInputPaused]);

  // 60fps smooth 2D movement, split-world enemy patrol/chase, and contact encounter loop
  useEffect(() => {
    if (isMapPaused) return;
    const map = activeMap;
    if (!map) return;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      let px = partyPosRef.current.x;
      let py = partyPosRef.current.y;
      let curPlayerFacing = playerFacingRef.current;
      let playerMoved = false;

      // 1. Local player continuous movement (paused when in combat or modal)
      if (!isLocalInputPaused) {
        const keys = keysHeldRef.current;
        let vx = joystickVecRef.current.x;
        let vy = joystickVecRef.current.y;
        if (keys['w'] || keys['W'] || keys['ArrowUp']) vy -= 1;
        if (keys['s'] || keys['S'] || keys['ArrowDown']) vy += 1;
        if (keys['a'] || keys['A'] || keys['ArrowLeft']) vx -= 1;
        if (keys['d'] || keys['D'] || keys['ArrowRight']) vx += 1;

        const mag = Math.hypot(vx, vy);
        if (mag > 0.08) {
          const nxDir = vx / Math.max(1, mag);
          const nyDir = vy / Math.max(1, mag);
          const curTile = map.tiles[Math.floor(py + 0.5) * map.width + Math.floor(px + 0.5)];
          const curCt = liveCustomTerrains.find((c) => c.id === curTile);
          const speed = 4.8 * (curCt?.speedMultiplier ?? 1);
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

            if (multiplayerRole === 'singleplayer') {
              const nextHwMap = { ...heroWorldsRef.current };
              let hwChanged = false;
              for (const [hid, hw] of Object.entries(nextHwMap)) {
                if (hw.encounterId === null) {
                  nextHwMap[hid] = {
                    ...hw,
                    mapId: map.id,
                    x: px,
                    y: py,
                    facing: curPlayerFacing,
                  };
                  hwChanged = true;
                }
              }
              if (hwChanged) {
                heroWorldsRef.current = nextHwMap;
                setHeroWorlds(nextHwMap);
              }
            } else if (localHeroId && heroWorldsRef.current[localHeroId]) {
              const updatedHw: HeroWorldState = {
                ...heroWorldsRef.current[localHeroId],
                mapId: map.id,
                x: px,
                y: py,
                facing: curPlayerFacing,
              };
              const nextHwMap = { ...heroWorldsRef.current, [localHeroId]: updatedHw };
              heroWorldsRef.current = nextHwMap;
              setHeroWorlds(nextHwMap);

              if (multiplayerRole === 'peer' && p2pSession && now - lastMoveIntentAtRef.current >= 60) {
                lastMoveIntentAtRef.current = now;
                void p2pSession.sendIntent({
                  type: 'MoveIntent',
                  controllerId: localControllerId,
                  heroId: localHeroId,
                  mapId: map.id,
                  x: px,
                  y: py,
                  facing: curPlayerFacing,
                });
              }
            }

            if (multiplayerRole !== 'peer') {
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
        }
      }

      // 2. Host / Singleplayer authoritative free-roam enemy tick, tile join-ins, & proximity pulls
      if (multiplayerRole !== 'peer') {
        let curEncounters = encountersRef.current;
        let encChanged = false;

        // Check if any free-roaming hero stepped onto an active encounter's combatTile
        for (const hw of Object.values(heroWorldsRef.current)) {
          if (hw.encounterId !== null || hw.mapId !== map.id) continue;
          for (const enc of Object.values(curEncounters)) {
            if (enc.mapId !== map.id || enc.victoryResult != null) continue;
            const joinRes = enqueueHeroTileJoiner(enc, hw, DEFAULT_TILE_CONTACT_RADIUS);
            if (joinRes.enqueued) {
              curEncounters = { ...curEncounters, [enc.encounterId]: joinRes.encounter };
              encChanged = true;
              setBanner(`${heroesRef.current.find((h) => h.instanceId === hw.heroId)?.name ?? 'Hero'} stepped onto battle tile — joining after current action!`);
            }
          }
        }

        const sightRange = scenario.rules?.enemySightRange ?? 7;
        const useCone =
          (scenario.rules?.directionalAmbushEnabled ?? true) && (scenario.rules?.enemySightConeEnabled ?? true);
        const prevEnemies = liveEnemiesRef.current;

        const tickRes = tickFreeRoamEnemies({
          liveEnemies: prevEnemies.filter((f) => !defeatedPlacementIds.includes(f.id)),
          heroWorlds: heroWorldsRef.current,
          encounters: curEncounters,
          mapId: map.id,
          dtSeconds: dt,
          sightRange,
          useSightCone: useCone,
          tileContactRadius: DEFAULT_TILE_CONTACT_RADIUS,
          canStandAt: (tx, ty) => canStandAt(tx, ty, map, 0.3),
          hasLineOfSight,
          wanderStates: enemyWanderEngineRef.current,
        });

        enemyWanderEngineRef.current = tickRes.wanderStates;
        if (tickRes.joinedPlacements.length > 0) {
          encChanged = true;
          curEncounters = tickRes.encounters;
          setBanner('A roaming enemy walked onto the battle tile and will join after the current action!');
        }

        if (encChanged) {
          encountersRef.current = curEncounters;
          setEncounters(curEncounters);
        }

        const enemiesChanged =
          tickRes.liveEnemies.length !== prevEnemies.length ||
          tickRes.liveEnemies.some((e, idx) => {
            const p = prevEnemies[idx];
            return !p || e.x !== p.x || e.y !== p.y || e.chasing !== p.chasing || e.facing !== p.facing;
          });

        if (enemiesChanged) {
          liveEnemiesRef.current = tickRes.liveEnemies;
          setLiveEnemies(tickRes.liveEnemies);
        }

        // Contact collision check for free-roaming heroes
        if (now > encounterCooldownRef.current) {
          for (const hw of Object.values(heroWorldsRef.current)) {
            if (hw.encounterId !== null || hw.mapId !== map.id) continue;
            const collided = tickRes.liveEnemies.find(
              (foe) => Math.hypot(hw.x - foe.x, hw.y - foe.y) < DEFAULT_TILE_CONTACT_RADIUS
            );
            if (collided) {
              encounterCooldownRef.current = now + 900;
              if (hw.heroId === localHeroId) {
                const relDx = collided.x - hw.x;
                const relDy = collided.y - hw.y;
                let encDir: 'player_behind' | 'enemy_behind' | 'front' = 'front';
                if (playerMoved && isBackstab(relDx, relDy, collided.facing)) {
                  encDir = 'player_behind';
                } else if (collided.chasing && isBackstab(-relDx, -relDy, hw.facing)) {
                  encDir = 'enemy_behind';
                }
                const awayLen = Math.hypot(hw.x - collided.x, hw.y - collided.y) || 1;
                const backX = collided.x + ((hw.x - collided.x) / awayLen) * 0.98;
                const backY = collided.y + ((hw.y - collided.y) / awayLen) * 0.98;
                const prevSafe = canStandAt(backX, backY, map) ? { x: backX, y: backY } : { x: hw.x, y: hw.y };

                resolveEncounterRef.current(
                  {
                    id: collided.id,
                    kind: 'enemy',
                    refId: collided.enemyIds[0] ?? '',
                    enemyIds: collided.enemyIds,
                    ambushable: collided.ambushable,
                    x: Math.round(collided.x),
                    y: Math.round(collided.y),
                    label: collided.label,
                  },
                  collided.label,
                  collided.enemyIds,
                  collided.ambushable,
                  prevSafe,
                  encDir
                );
              } else {
                // Peer hero collided with a roaming enemy: Host starts split-world encounter for that Peer
                startCombatWithEnemyIds(
                  collided.enemyIds,
                  collided.label,
                  'none',
                  collided.id,
                  undefined,
                  undefined,
                  hw.heroId,
                  { x: Math.round(collided.x), y: Math.round(collided.y) }
                );
              }
              break;
            }
          }
        }

        if (
          multiplayerRole === 'host' &&
          (playerMoved || enemiesChanged || encChanged) &&
          now - lastMoveSyncAtRef.current >= 65
        ) {
          lastMoveSyncAtRef.current = now;
          broadcastWorldSnapshot({
            heroWorlds: heroWorldsRef.current,
            liveEnemies: tickRes.liveEnemies,
            encounters: encountersRef.current,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMapPaused, isLocalInputPaused, activeMap, defeatedPlacementIds, multiplayerRole, localHeroId]);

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
    if (multiplayerRole === 'peer') {
      if (p2pSession && evt) {
        void p2pSession.sendIntent({
          type: 'FreeRoamInteractIntent',
          controllerId: localControllerId,
          heroId: localHeroId,
          interactKind: 'event_choice',
          placementId: evt.id,
          choiceId: choice.id,
        });
      }
      return;
    }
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
    if (multiplayerRole === 'peer') return;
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
    const freshHeroes = buildHeroCombatants(scenario, claimedHeroes);
    const startMapId = freshMaps[0]?.id ?? '';
    const heroPlc = freshMaps[0]?.placements.find((p) => p.kind === 'hero');
    const spawn = {
      x: heroPlc?.x ?? 1,
      y: heroPlc?.y ?? Math.floor((freshMaps[0]?.height ?? 8) / 2),
    };
    const initHw = initializeHeroWorldStates(freshHeroes, {
      mapId: startMapId,
      x: spawn.x,
      y: spawn.y,
      facing: 'E',
      defaultControllerId: 'local',
    });
    setHeroes(initHw.heroes);
    heroesRef.current = initHw.heroes;
    setHeroWorlds(initHw.heroWorlds);
    heroWorldsRef.current = initHw.heroWorlds;
    setEncounters({});
    encountersRef.current = {};
    setGlobalVars(buildInitialGlobalVars(scenario.variables));
    setOpenedChestIds([]);
    setResolvedEventIds([]);
    setDefeatedPlacementIds([]);
    setUnlockedDoorIds([]);
    setEquippedGear({});
    setPendingEquipItem(null);
    setAmbushPrompt(null);
    setActiveEvent(null);
    setBanner('Adventure restarted!');
    if (freshMaps[0]) {
      setCurrentMapId(freshMaps[0].id);
      setPartyPos(spawn);
    }
    broadcastWorldSnapshot({
      currentMapId: startMapId,
      heroWorlds: initHw.heroWorlds,
      heroes: initHw.heroes,
      encounters: {},
      banner: 'Adventure restarted!',
    });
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
    if (localEncounterId) {
      setEncounters((prev) => {
        const enc = prev[localEncounterId];
        if (!enc) return prev;
        const next = {
          ...prev,
          [localEncounterId]: { ...enc, combatants: snap.combatants, turnIndex: snap.turnIndex },
        };
        encountersRef.current = next;
        return next;
      });
    }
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

  const handleAiDmAction = async (actionText: string, overrideActorId?: string) => {
    if (multiplayerRole === 'peer') {
      if (!p2pSession) return;
      void p2pSession.sendIntent({
        type: 'FreeRoamInteractIntent',
        controllerId: localControllerId,
        heroId: localHeroId,
        interactKind: 'ai_dm_prompt',
        promptText: actionText,
      });
      return;
    }

    const targetId = overrideActorId ?? aiSelectedActorId;
    const actor =
      heroes.find((h) => h.instanceId === targetId && h.currentHp > 0) ??
      combatants.find((c) => c.instanceId === targetId && c.kind === 'character' && c.currentHp > 0) ??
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

      broadcastWorldSnapshot({
        aiMessages: finalMsgs,
        dmWorldNotes: updatedNotes,
        liveEnemies: latestState.liveEnemies,
        floorItems: latestState.floorItems,
        heroes: latestState.heroes,
        globalVars: latestState.globalVars,
        unlockedDoorIds: latestState.unlockedDoorIds,
        equippedGear: latestState.equippedGear,
        partyGold: latestState.partyGold,
        inventory: latestState.inventory,
      });

      void maybeUpdateRollingSummary(finalMsgs);
    } catch (err) {
      setAiErrorMsg((err as Error).message);
    } finally {
      setAiBusyPhase(null);
    }
  };

  const handleLuckStrike = () => {
    if (!activeActor || activeActor.kind !== 'character') return;
    if (!isLocalPlayersTurn) {
      setBanner(`Waiting for ${activeActor.name}'s player...`);
      return;
    }
    if (multiplayerRole === 'peer') {
      const firstSkill = activeActor.skills[0];
      if (firstSkill && p2pSession && localEncounterId) {
        void p2pSession.sendIntent({
          type: 'CombatActionIntent',
          controllerId: localControllerId,
          encounterId: localEncounterId,
          actorInstanceId: activeActor.instanceId,
          action: { kind: 'skill', skillId: firstSkill.id, targetInstanceId: selectedTargetId || undefined },
        });
      }
      return;
    }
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
    if (multiplayerRole === 'peer' || !localEncounterId) return;
    const nextEncounters = { ...encountersRef.current };
    delete nextEncounters[localEncounterId];
    const nextHeroWorlds = { ...heroWorldsRef.current };
    for (const [hid, hw] of Object.entries(nextHeroWorlds)) {
      if (hw.encounterId === localEncounterId) {
        nextHeroWorlds[hid] = { ...hw, encounterId: null };
      }
    }
    const nextHeroes = heroesRef.current.map((h) =>
      h.encounterId === localEncounterId ? { ...h, encounterId: null } : h
    );
    encountersRef.current = nextEncounters;
    setEncounters(nextEncounters);
    heroWorldsRef.current = nextHeroWorlds;
    setHeroWorlds(nextHeroWorlds);
    heroesRef.current = nextHeroes;
    setHeroes(nextHeroes);
    setBanner('Escaped from battle!');
    onLog({
      category: 'system',
      title: 'Escaped Battle',
      details: ['Party retreated to explore the map.'],
    });
    broadcastWorldSnapshot({
      heroWorlds: nextHeroWorlds,
      heroes: nextHeroes,
      encounters: nextEncounters,
      banner: 'Escaped from battle!',
    });
  };

  // Host-authoritative PeerIntent handler
  const handlePeerIntentRef = useRef<(intent: PeerIntent, peerId: string) => void>(() => {});
  handlePeerIntentRef.current = (intent: PeerIntent, peerId: string) => {
    if (multiplayerRole !== 'host') return;
    const reject = (reason: string) => {
      void p2pSession?.sendBroadcast(
        { type: 'IntentRejected', targetControllerId: intent.controllerId, reason },
        peerId
      );
    };

    const verifyPeerControllerOwnership = (controllerId: string): boolean => {
      const curLobby = lobbyStateRef.current;
      if (!curLobby) return true;
      return curLobby.players.some(
        (p) => p.peerId === peerId && p.controllerId === controllerId
      );
    };

    if (intent.type === 'MoveIntent') {
      if (!verifyPeerControllerOwnership(intent.controllerId)) {
        reject('Sender peerId does not own controllerId');
        return;
      }
      const hw = heroWorldsRef.current[intent.heroId];
      if (!hw || hw.controllerId !== intent.controllerId) {
        reject('Invalid hero controller for MoveIntent');
        return;
      }
      if (hw.encounterId !== null) {
        reject('Cannot move while locked in combat');
        return;
      }
      if (intent.mapId !== hw.mapId) {
        reject('Invalid mapId for MoveIntent');
        return;
      }
      const moveMap =
        latestWorldSnapshotDataRef.current.liveMaps.find((m) => m.id === intent.mapId) ??
        activeMapRef.current;
      if (moveMap && !canStandAt(intent.x, intent.y, moveMap)) {
        reject('Blocked or out-of-bounds MoveIntent');
        return;
      }
      const nextHw: HeroWorldState = {
        ...hw,
        mapId: intent.mapId,
        x: intent.x,
        y: intent.y,
        facing: intent.facing,
      };
      const nextHeroWorlds = { ...heroWorldsRef.current, [intent.heroId]: nextHw };
      heroWorldsRef.current = nextHeroWorlds;
      setHeroWorlds(nextHeroWorlds);

      let curEncounters = encountersRef.current;
      let encUpdated = false;
      for (const enc of Object.values(curEncounters)) {
        if (enc.mapId !== intent.mapId || enc.victoryResult != null) continue;
        const joinRes = enqueueHeroTileJoiner(enc, nextHw, DEFAULT_TILE_CONTACT_RADIUS);
        if (joinRes.enqueued) {
          curEncounters = { ...curEncounters, [enc.encounterId]: joinRes.encounter };
          encUpdated = true;
        }
      }
      if (encUpdated) {
        encountersRef.current = curEncounters;
        setEncounters(curEncounters);
        broadcastWorldSnapshot({ heroWorlds: nextHeroWorlds, encounters: curEncounters });
      }
      return;
    }

    if (intent.type === 'CombatActionIntent') {
      if (!verifyPeerControllerOwnership(intent.controllerId)) {
        reject('Sender peerId does not own controllerId');
        return;
      }
      if (intent.action.kind === 'equip') {
        const equipAction = intent.action;
        const hero = heroesRef.current.find((h) => h.instanceId === equipAction.heroInstanceId);
        if (!hero || hero.controllerId !== intent.controllerId) {
          reject('You do not control that hero');
          return;
        }
        const awarded = inventory.find((e) => e.item.id === equipAction.itemId);
        if (!awarded) {
          reject('Item not found in inventory');
          return;
        }
        equipItemOnHero(awarded, hero.instanceId);
        broadcastWorldSnapshot();
        return;
      }

      const enc = encountersRef.current[intent.encounterId];
      if (!enc) {
        reject('Encounter not found');
        return;
      }
      const actor = enc.combatants[enc.turnIndex];
      if (!actor || actor.instanceId !== intent.actorInstanceId || actor.controllerId !== intent.controllerId) {
        reject('Not your turn');
        return;
      }

      if (intent.action.kind === 'skill') {
        const skillId = intent.action.skillId;
        const skill = actor.skills.find((s) => s.id === skillId);
        if (!skill) {
          reject('Skill not found');
          return;
        }
        const cost = skill.spCost ?? 0;
        const mCost = skill.manaCost ?? 0;
        if ((actor.currentSp ?? 100) < cost || (actor.currentMana ?? 50) < mCost) {
          reject('Insufficient SP or Mana');
          return;
        }
        const targetId = intent.action.targetInstanceId;
        const withSpSpent = enc.combatants.map((c) =>
          c.instanceId === actor.instanceId
            ? {
                ...c,
                currentSp: Math.max(0, (c.currentSp ?? 100) - cost),
                currentMana: Math.max(0, (c.currentMana ?? 50) - mCost),
              }
            : c
        );
        const res = executeEffectBlocks(
          skill.blocks,
          actor.instanceId,
          targetId,
          withSpSpent,
          Math.random,
          globalVarsRef.current,
          inventory
        );
        if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
        onLog({
          category: 'auto_skill',
          title: `${actor.name} used "${skill.name}"`,
          details: res.logs.length > 0 ? res.logs : ['Executed.'],
        });
        runLifecycleAndAdvance(actor, res.updatedCombatants, res.updatedGlobalVars, enc.encounterId);
        return;
      }

      if (intent.action.kind === 'item') {
        const itemId = intent.action.itemId;
        const awarded = inventory.find((e) => e.item.id === itemId);
        if (!awarded) {
          reject('Item not in inventory');
          return;
        }
        const blocks = awarded.item.useBlocks ?? [];
        const targetId = intent.action.targetInstanceId ?? actor.instanceId;
        const res = executeEffectBlocks(
          blocks,
          actor.instanceId,
          targetId,
          enc.combatants,
          Math.random,
          globalVarsRef.current,
          inventory
        );
        if (res.goldDelta !== 0) onAwardLoot(res.goldDelta, []);
        onConsumeItem(awarded.item.id);
        const nextEncounters = {
          ...encountersRef.current,
          [enc.encounterId]: { ...enc, combatants: res.updatedCombatants },
        };
        encountersRef.current = nextEncounters;
        setEncounters(nextEncounters);
        globalVarsRef.current = res.updatedGlobalVars;
        setGlobalVars(res.updatedGlobalVars);
        broadcastWorldSnapshot({
          encounters: nextEncounters,
          globalVars: res.updatedGlobalVars,
        });
      }
      return;
    }

    if (intent.type === 'FreeRoamInteractIntent') {
      if (!verifyPeerControllerOwnership(intent.controllerId)) {
        reject('Sender peerId does not own controllerId');
        return;
      }
      const hw = heroWorldsRef.current[intent.heroId];
      if (!hw || hw.controllerId !== intent.controllerId) {
        reject('Invalid hero controller for interaction');
        return;
      }
      const targetMap = maps.find((m) => m.id === hw.mapId) ?? activeMap;
      const plc = intent.placementId ? targetMap?.placements.find((p) => p.id === intent.placementId) : undefined;

      if (intent.interactKind === 'ai_dm_prompt' && intent.promptText) {
        void handleAiDmAction(intent.promptText, intent.heroId);
        return;
      }
      if (intent.interactKind === 'chest' && plc) {
        interactWith(plc);
        broadcastWorldSnapshot();
        return;
      }
      if (intent.interactKind === 'door' && plc) {
        interactWith(plc);
        broadcastWorldSnapshot();
        return;
      }
      if (intent.interactKind === 'portal' && plc) {
        const destMapId = plc.refId;
        const nextX = plc.targetX ?? 1;
        const nextY = plc.targetY ?? 2;
        const nextHw: HeroWorldState = { ...hw, mapId: destMapId, x: nextX, y: nextY };
        const nextHeroWorlds = { ...heroWorldsRef.current, [intent.heroId]: nextHw };
        heroWorldsRef.current = nextHeroWorlds;
        setHeroWorlds(nextHeroWorlds);
        broadcastWorldSnapshot({ heroWorlds: nextHeroWorlds });
        return;
      }
      if (intent.interactKind === 'event_choice' && plc && intent.choiceId) {
        const choice = (plc.eventChoices ?? []).find((c) => c.id === intent.choiceId);
        if (choice) {
          setResolvedEventIds((prev) => [...prev, plc.id]);
          if (choice.combatEnemyIds && choice.combatEnemyIds.length > 0) {
            startCombatWithEnemyIds(choice.combatEnemyIds, plc.eventTitle ?? 'Event', 'none', plc.id, undefined, undefined, intent.heroId);
          } else {
            broadcastWorldSnapshot({ resolvedEventIds: [...resolvedEventIds, plc.id] });
          }
        }
        return;
      }
      if (intent.interactKind === 'shop_buy' && plc && intent.shopItemId) {
        const si = (plc.shopItems ?? []).find((s) => s.item.id === intent.shopItemId);
        const latestSnap = latestWorldSnapshotDataRef.current;
        if (si && latestSnap.partyGold >= si.price) {
          onAwardLoot(-si.price, [{ item: si.item, quantity: 1 }]);
          const curInv = latestSnap.inventory;
          const existingIdx = curInv.findIndex((e) => e.item.id === si.item.id);
          const nextInv =
            existingIdx >= 0
              ? curInv.map((e, i) => (i === existingIdx ? { ...e, quantity: e.quantity + 1 } : e))
              : [...curInv, { item: si.item, quantity: 1 }];
          broadcastWorldSnapshot({
            partyGold: latestSnap.partyGold - si.price,
            inventory: nextInv,
          });
        } else {
          reject('Not enough gold or item unavailable');
        }
      }
      return;
    }

    if (intent.type === 'RequestReconnectSyncIntent') {
      const hero = heroesRef.current.find((h) => h.controllerId === intent.controllerId);
      if (!hero) {
        broadcastWorldSnapshot();
        return;
      }
      const recon = reconnectHeroToHost({
        heroId: hero.instanceId,
        controllerId: intent.controllerId,
        hostHeroId: localHeroId,
        heroWorlds: heroWorldsRef.current,
        heroes: heroesRef.current,
        encounters: encountersRef.current,
      });
      heroWorldsRef.current = recon.heroWorlds;
      setHeroWorlds(recon.heroWorlds);
      heroesRef.current = recon.heroes;
      setHeroes(recon.heroes);
      encountersRef.current = recon.encounters;
      setEncounters(recon.encounters);
      const reconMsg = recon.queuedForEncounterId
        ? `${hero.name} reconnected and is joining Host's active battle!`
        : `${hero.name} reconnected at Host's location.`;
      setBanner(reconMsg);
      broadcastWorldSnapshot({
        heroWorlds: recon.heroWorlds,
        heroes: recon.heroes,
        encounters: recon.encounters,
        banner: reconMsg,
      });
    }
  };

  useEffect(() => {
    if (!onRegisterPeerIntentHandler) return;
    onRegisterPeerIntentHandler((intent, peerId) => {
      handlePeerIntentRef.current(intent, peerId);
    });
    return () => onRegisterPeerIntentHandler(null);
  }, [onRegisterPeerIntentHandler]);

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

  // Map camera math (fixed 52px tile size, smoothly centered on local hero)
  const camPos = localHeroWorld ? { x: localHeroWorld.x, y: localHeroWorld.y } : partyPos;
  const isCompactMobile = viewportSize.h <= 520;
  const TILE_PX = isCompactMobile ? 38 : 52;
  const mapPixelW = (activeMap?.width ?? 10) * TILE_PX;
  const mapPixelH = (activeMap?.height ?? 8) * TILE_PX;
  const camX =
    mapPixelW <= viewportSize.w
      ? (viewportSize.w - mapPixelW) / 2
      : Math.min(0, Math.max(viewportSize.w - mapPixelW, viewportSize.w / 2 - (camPos.x + 0.5) * TILE_PX));
  const camY =
    mapPixelH <= viewportSize.h
      ? (viewportSize.h - mapPixelH) / 2
      : Math.min(0, Math.max(viewportSize.h - mapPixelH, viewportSize.h / 2 - (camPos.y + 0.5) * TILE_PX));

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

            {/* Active Split-World Encounter Markers */}
            {Object.values(encounters)
              .filter((enc) => enc.mapId === activeMap.id && enc.victoryResult == null)
              .map((enc) => (
                <div
                  key={enc.encounterId}
                  style={{
                    position: 'absolute',
                    left: enc.combatTile.x * TILE_PX + 4,
                    top: enc.combatTile.y * TILE_PX + 4,
                    width: TILE_PX - 8,
                    height: TILE_PX - 8,
                    borderRadius: '50%',
                    border: '2px dashed #f59e0b',
                    background: 'rgba(245, 158, 11, 0.22)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.85rem',
                    zIndex: 8,
                    pointerEvents: 'none',
                  }}
                  title={`Active Battle: ${enc.reason} (Step onto tile to join!)`}
                >
                  ⚔️
                </div>
              ))}

            {/* All Active Hero Tokens (Split-World / Co-op) */}
            {(Object.keys(heroWorlds).length > 0
              ? Object.values(heroWorlds).filter(
                  (hw) =>
                    hw.mapId === activeMap.id &&
                    (multiplayerRole !== 'singleplayer' ||
                      hw.heroId === localHeroId ||
                      hw.controllerId !== 'local')
                )
              : [
                  {
                    heroId: localHeroId || 'local_hero',
                    sourceId: '',
                    controllerId: localControllerId,
                    mapId: activeMap.id,
                    x: partyPos.x,
                    y: partyPos.y,
                    facing: playerFacing,
                    encounterId: null,
                  },
                ]
            ).map((hw) => {
              const isLocal = hw.heroId === localHeroId || Object.keys(heroWorlds).length === 0;
              const heroMeta = heroes.find((h) => h.instanceId === hw.heroId);
              const label = isLocal ? 'YOU' : (heroMeta?.name ?? 'P2').slice(0, 4).toUpperCase();
              return (
                <div
                  key={hw.heroId}
                  style={{
                    position: 'absolute',
                    left: hw.x * TILE_PX + 6,
                    top: hw.y * TILE_PX + 6,
                    width: TILE_PX - 12,
                    height: TILE_PX - 12,
                    borderRadius: '50%',
                    background: isLocal
                      ? 'radial-gradient(circle, #38bdf8, #0284c7)'
                      : 'radial-gradient(circle, #34d399, #059669)',
                    border: hw.encounterId ? '2px solid #f59e0b' : '2px solid #ffffff',
                    boxShadow: isLocal
                      ? '0 0 18px rgba(56, 189, 248, 0.9)'
                      : '0 0 12px rgba(52, 211, 153, 0.75)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    fontSize: '0.68rem',
                    fontWeight: 900,
                    zIndex: isLocal ? 12 : 11,
                    pointerEvents: 'none',
                  }}
                >
                  <span
                    style={{
                      position: 'absolute',
                      fontSize: '0.62rem',
                      lineHeight: 1,
                      color: isLocal ? '#e0f2fe' : '#d1fae5',
                      textShadow: '0 1px 3px rgba(0,0,0,0.95)',
                      pointerEvents: 'none',
                      ...(hw.facing === 'N'
                        ? { top: -8, left: '50%', transform: 'translateX(-50%)' }
                        : hw.facing === 'S'
                        ? { bottom: -8, left: '50%', transform: 'translateX(-50%)' }
                        : hw.facing === 'E'
                        ? { right: -8, top: '50%', transform: 'translateY(-50%)' }
                        : { left: -8, top: '50%', transform: 'translateY(-50%)' }),
                    }}
                  >
                    {FACING_ARROW[hw.facing]}
                  </span>
                  {label}
                </div>
              );
            })}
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
                      const restoredHw = initializeHeroWorldStates(save.heroes, {
                        mapId: save.currentMapId,
                        x: save.playerPos.x,
                        y: save.playerPos.y,
                        facing: save.playerFacing ?? 'E',
                        defaultControllerId: 'local',
                      });
                      setHeroes(restoredHw.heroes);
                      heroesRef.current = restoredHw.heroes;
                      setHeroWorlds(restoredHw.heroWorlds);
                      heroWorldsRef.current = restoredHw.heroWorlds;
                      setEncounters({});
                      encountersRef.current = {};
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
                {activeActor?.kind === 'character'
                  ? isLocalPlayersTurn
                    ? `${activeActor.name} — Ready`
                    : `Waiting for ${activeActor.name}'s player...`
                  : `${activeActor?.name} — Enemy Turn`}
              </strong>
              {activeActor && (
                <div style={{ display: 'flex', alignItems: 'center', gap: isCompactMobile ? 10 : 14, fontSize: isCompactMobile ? '0.72rem' : '0.82rem', color: '#fff', fontWeight: 700 }}>
                  <span>HP: {activeActor.currentHp}/{activeActor.maxHp}{activeActor.shield > 0 ? ` (+${activeActor.shield})` : ''}</span>
                  <span>SP: {activeActor.currentSp ?? 100}/{activeActor.maxSp ?? 100}</span>
                </div>
              )}
            </div>

            {activeAmbushEvent && (
              <div
                style={{
                  background: activeAmbushEvent.ambushTriggered
                    ? 'rgba(250, 204, 21, 0.18)'
                    : 'rgba(56, 189, 248, 0.14)',
                  borderBottom: '1px solid rgba(255,255,255,0.12)',
                  padding: '6px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: '0.78rem',
                  color: '#fef08a',
                }}
              >
                <span>
                  {activeAmbushEvent.ambushTriggered
                    ? `⚡ AMBUSH! ${activeAmbushEvent.heroName} flipped Heads (${activeAmbushEvent.headsChancePct}%) vs ${activeAmbushEvent.targetEnemyName}`
                    : `⚔️ ${activeAmbushEvent.heroName} joined (${activeAmbushEvent.coinResult}, ${activeAmbushEvent.headsChancePct}% Heads)`}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '1px 6px', fontSize: '0.7rem' }}
                  onClick={() => setActiveAmbushEvent(null)}
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Dark Grey Bar: Usable Skills / Bag / Escape */}
            <div
              style={{
                background: '#1e242c',
                padding: isCompactMobile ? '6px 8px' : 12,
                maxHeight: isCompactMobile ? '34vh' : undefined,
                overflowY: 'auto',
              }}
            >
              {activeActor?.kind === 'character' && !isLocalPlayersTurn ? (
                <div style={{ padding: '10px 4px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.86rem' }}>
                  Waiting for <strong style={{ color: 'var(--gold)' }}>{activeActor.name}</strong>&apos;s player to act...
                </div>
              ) : activeActor?.kind === 'character' ? (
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
                    {multiplayerRole !== 'peer' && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={handleEscapeBattle} style={{ marginLeft: 'auto' }}>
                        Escape
                      </button>
                    )}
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

      {/* Slide-out AI DM Drawer & Config Modal (Host-only BYOK config) */}
      <AiDmDrawer
        open={aiDmOpen}
        config={aiConfig}
        configOpen={multiplayerRole === 'peer' ? false : aiConfigOpen}
        onClose={() => setAiDmOpen(false)}
        onChangeConfig={(next) => {
          if (multiplayerRole === 'peer') return;
          setAiConfig(next);
          saveAiDmConfig(next);
        }}
        onChangeConfigOpen={(open) => {
          if (multiplayerRole === 'peer') return;
          setAiConfigOpen(open);
        }}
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
        onSubmitAction={(txt) => void handleAiDmAction(txt)}
        onManualOracle={(hint) => {
          if (multiplayerRole === 'peer') return;
          void handleManualOracle(hint);
        }}
        onUndoLastAiEdit={() => {
          if (multiplayerRole === 'peer') return;
          handleUndoLastAiEdit();
        }}
        onClearChat={() => {
          if (multiplayerRole === 'peer') return;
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
