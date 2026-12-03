import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Coins,
  Compass,
  Flame,
  Heart,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import type {
  AwardedItem,
  CombatantState,
  MapPlacement,
  Scenario,
  SceneChoice,
  SessionLogEntry,
  Skill,
  VariableDef,
  VariableState,
} from '../types/scenario';
import { executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { randomInt, rollDice, tossCoin } from '../engine/dice';
import { evaluateFormula } from '../engine/formula';
import { openChest } from '../engine/loot';

interface PlayAdventureProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  onAwardLoot: (gold: number, items: AwardedItem[]) => void;
  onConsumeItem: (itemId: string) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
}

function buildInitialGlobalVars(defs: VariableDef[] = []): Record<string, VariableState> {
  const out: Record<string, VariableState> = {};
  for (const d of defs) {
    if (d.scope === 'global') {
      out[d.name] = {
        mode: d.mode,
        value: d.initialValue ?? 0,
        potency: d.initialPotency ?? 0,
        count: d.initialCount ?? 0,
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
        potency: d.initialPotency ?? 0,
        count: d.initialCount ?? 0,
      };
    }
  }
  return out;
}

function buildHeroCombatants(scenario: Scenario): CombatantState[] {
  return scenario.characters.map((ch) => ({
    instanceId: `hero_${ch.id}`,
    sourceId: ch.id,
    kind: 'character',
    name: ch.name,
    maxHp: ch.maxHp,
    currentHp: ch.maxHp,
    shield: 0,
    ac: ch.ac,
    initiative: rollDice(20, 1, Math.floor((ch.stats.dex - 10) / 2)).total,
    buffs: [],
    skills: ch.skills,
    onTurnStart: ch.onTurnStart,
    onTurnEnd: ch.onTurnEnd,
    onCombatStart: ch.onCombatStart,
    onCombatEnd: ch.onCombatEnd,
    localVars: buildInitialLocalVars(scenario.variables),
  }));
}

function renderVarBadges(vars: Record<string, VariableState> | undefined) {
  if (!vars) return null;
  const active = Object.entries(vars).filter(([, v]) =>
    v.mode === 'potency_count' ? v.potency > 0 || v.count > 0 : v.value !== 0
  );
  if (active.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
      {active.map(([name, v]) => (
        <span key={name} className="badge badge-purple">
          {v.mode === 'potency_count'
            ? `${name}: ${v.potency}P / ${v.count}C`
            : `${name}: ${v.value}`}
        </span>
      ))}
    </div>
  );
}

export const PlayAdventure: React.FC<PlayAdventureProps> = ({
  scenario,
  partyGold,
  inventory,
  onAwardLoot,
  onConsumeItem,
  onLog,
}) => {
  const maps =
    scenario.maps && scenario.maps.length > 0
      ? scenario.maps
      : scenario.map
      ? [scenario.map]
      : [];

  const [currentMapId, setCurrentMapId] = useState<string>(maps[0]?.id ?? '');
  const activeMap = maps.find((m) => m.id === currentMapId) ?? maps[0];

  const [heroes, setHeroes] = useState<CombatantState[]>(() => buildHeroCombatants(scenario));
  const [globalVars, setGlobalVars] = useState<Record<string, VariableState>>(() =>
    buildInitialGlobalVars(scenario.variables)
  );
  const [combatants, setCombatants] = useState<CombatantState[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [openedChestIds, setOpenedChestIds] = useState<string[]>([]);
  const [resolvedEventIds, setResolvedEventIds] = useState<string[]>([]);
  const [defeatedPlacementIds, setDefeatedPlacementIds] = useState<string[]>([]);
  const [activeCombatPlacementId, setActiveCombatPlacementId] = useState<string | null>(null);
  const [battleSubMenu, setBattleSubMenu] = useState<'skills' | 'items'>('skills');
  const [ambushPrompt, setAmbushPrompt] = useState<{
    placement: MapPlacement;
    enemyName: string;
    enemyIds: string[];
  } | null>(null);
  const [activeEvent, setActiveEvent] = useState<MapPlacement | null>(null);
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
    const heroPlc = activeMap?.placements.find((p) => p.kind === 'hero');
    return heroPlc ? { x: heroPlc.x, y: heroPlc.y } : { x: 1, y: 2 };
  });

  const startCombatWithEnemyIds = (
    enemyIds: string[],
    reason: string,
    firstStrike = false,
    placementId?: string
  ) => {
    if (enemyIds.length === 0) return;
    if (placementId) setActiveCombatPlacementId(placementId);
    const spawnedEnemies: CombatantState[] = enemyIds
      .map((eid, idx): CombatantState | null => {
        const tmpl = scenario.enemies.find((e) => e.id === eid);
        if (!tmpl) return null;
        return {
          instanceId: `enemy_${tmpl.id}_${idx}_${Date.now().toString(36)}`,
          sourceId: tmpl.id,
          kind: 'enemy',
          name: tmpl.name,
          maxHp: tmpl.maxHp,
          currentHp: tmpl.maxHp,
          shield: 0,
          ac: tmpl.ac,
          initiative: rollDice(20, 1, tmpl.initiativeBonus).total,
          buffs: [],
          skills: tmpl.combatSkills,
          onTurnStart: tmpl.onTurnStart,
          onTurnEnd: tmpl.onTurnEnd,
          onCombatStart: tmpl.onCombatStart,
          onCombatEnd: tmpl.onCombatEnd,
          localVars: buildInitialLocalVars(scenario.variables),
        };
      })
      .filter((x): x is CombatantState => x !== null);

    if (spawnedEnemies.length === 0) return;

    const preparedHeroes = heroes.map((h) => ({
      ...h,
      initiative: firstStrike ? h.initiative + 100 : h.initiative,
      shield: firstStrike ? h.shield + 3 : h.shield,
    }));

    let all = [...preparedHeroes, ...spawnedEnemies].sort(
      (a, b) => b.initiative - a.initiative
    );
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

  // Clear combat when switching map areas (enemies trigger when approached on the map!)
  useEffect(() => {
    setCombatants([]);
    setTurnIndex(0);
    setActiveCombatPlacementId(null);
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
    if (isVictory && activeCombatPlacementId) {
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
      if (endLogs.length > 0) {
        setCombatants(curCombatants);
        setGlobalVars(curGlobal);
        setHeroes(curCombatants.filter((c) => c.kind === 'character'));
        onLog({
          category: 'system',
          title: 'On Combat End Hooks',
          details: endLogs,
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

    // Find next living combatant
    let nextIdx = turnIndex;
    for (let step = 1; step <= curCombatants.length; step++) {
      const cand = (turnIndex + step) % curCombatants.length;
      if (curCombatants[cand].currentHp > 0) {
        nextIdx = cand;
        break;
      }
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

  // Auto-AI for Enemy Turns
  useEffect(() => {
    if (!inCombat || !activeActor || activeActor.kind !== 'enemy' || activeActor.currentHp <= 0) {
      return;
    }

    const timer = setTimeout(() => {
      const aliveHeroes = combatants.filter((c) => c.kind === 'character' && c.currentHp > 0);
      if (aliveHeroes.length === 0 || activeActor.skills.length === 0) return;

      const lowAlly = combatants.find(
        (c) => c.kind === 'enemy' && c.currentHp > 0 && c.currentHp < c.maxHp * 0.5
      );
      const healSkill = activeActor.skills.find((s) =>
        s.blocks.some((b) => b.type === 'heal')
      );
      const chosenSkill =
        lowAlly && healSkill
          ? healSkill
          : activeActor.skills[Math.floor(Math.random() * activeActor.skills.length)];

      const target = aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)];
      const res = executeEffectBlocks(
        chosenSkill.blocks,
        activeActor.instanceId,
        target.instanceId,
        combatants,
        Math.random,
        globalVars,
        inventory
      );

      onLog({
        category: 'auto_skill',
        title: `[Enemy AI] ${activeActor.name} used "${chosenSkill.name}"`,
        details: res.logs.length > 0 ? res.logs : ['Executed.'],
      });
      runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars);
    }, 550);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCombat, turnIndex, activeActor?.instanceId]);

  const handleHeroSkill = (skill: Skill) => {
    if (!activeActor || activeActor.kind !== 'character') return;
    const target =
      combatants.find((c) => c.instanceId === selectedTargetId && c.currentHp > 0) ??
      livingEnemies[0];

    const res = executeEffectBlocks(
      skill.blocks,
      activeActor.instanceId,
      target?.instanceId,
      combatants,
      Math.random,
      globalVars,
      inventory
    );
    onLog({
      category: 'auto_skill',
      title: `${activeActor.name} auto-executed "${skill.name}"`,
      details: res.logs.length > 0 ? res.logs : ['Executed.'],
    });
    runLifecycleAndAdvance(activeActor, res.updatedCombatants, res.updatedGlobalVars);
  };

  const handleUseItem = (awarded: AwardedItem) => {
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

    const pool = combatants.length > 0 ? combatants : heroes;
    const actor =
      activeActor && activeActor.kind === 'character'
        ? activeActor
        : pool.find((c) => c.kind === 'character' && c.currentHp > 0) ?? pool[0];
    if (!actor) return;

    const res = executeEffectBlocks(blocks, actor.instanceId, actor.instanceId, pool, Math.random, globalVars);
    setGlobalVars(res.updatedGlobalVars);
    if (combatants.length > 0) {
      setCombatants(res.updatedCombatants);
      setHeroes(res.updatedCombatants.filter((c) => c.kind === 'character'));
    } else {
      setHeroes(res.updatedCombatants);
    }
    onLog({
      category: 'item_use',
      title: `${actor.name} used ${awarded.item.name}`,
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

  const movePartyBy = (dx: number, dy: number) => {
    const map = activeMap;
    if (!map) return;
    const nx = partyPos.x + dx;
    const ny = partyPos.y + dy;
    if (nx < 0 || nx >= map.width || ny < 0 || ny >= map.height) return;

    const tile = map.tiles[ny * map.width + nx];
    if (tile === 'wall' || tile === 'water') {
      setBanner(`Blocked by ${tile}.`);
      return;
    }

    setPartyPos({ x: nx, y: ny });

    if (tile === 'trap') {
      const roll = rollDice(20, 1, 0, 'normal', 12);
      if (roll.success) {
        setBanner(`Trap at (${nx},${ny}) — Luck Roll ${roll.total} (DC 12) dodged it!`);
        onLog({
          category: 'dice_luck',
          title: `Trap Dodge (d20 vs DC 12)`,
          details: [`Rolled ${roll.total} -> DODGED!`],
        });
      } else {
        const dmg = randomInt(3, 5);
        setBanner(`Trap hit at (${nx},${ny})! Luck Roll ${roll.total} failed — Party takes ${dmg} damage.`);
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
    }

    const token = map.placements.find((p) => p.x === nx && p.y === ny);
    if (token && token.kind === 'chest' && !openedChestIds.includes(token.refId)) {
      openSpecificChest(token.refId, false);
    } else if (token && token.kind === 'portal') {
      switchMapArea(token.refId, token.targetX, token.targetY);
    } else if (token && token.kind === 'event' && !resolvedEventIds.includes(token.id)) {
      setActiveEvent(token);
    } else if (token && token.kind === 'enemy' && !defeatedPlacementIds.includes(token.id)) {
      const nodeEnemyIds =
        token.enemyIds && token.enemyIds.length > 0
          ? token.enemyIds
          : token.refId
          ? [token.refId]
          : [];
      const tmpl = scenario.enemies.find((e) => e.id === nodeEnemyIds[0]);
      const encounterName =
        token.label && token.label !== 'Enemy'
          ? token.label
          : nodeEnemyIds.length > 1
          ? `${tmpl?.name ?? 'Enemy'} + ${nodeEnemyIds.length - 1} more`
          : tmpl?.name ?? 'Enemy';
      const isAmbushable =
        token.ambushable !== undefined
          ? token.ambushable
          : tmpl?.encounterBehavior !== 'direct_fight';
      if (!isAmbushable) {
        startCombatWithEnemyIds(nodeEnemyIds, encounterName, false, token.id);
      } else {
        setAmbushPrompt({
          placement: token,
          enemyName: encounterName,
          enemyIds: nodeEnemyIds,
        });
      }
    }
  };

  // WASD / Arrow Key movement
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeEvent || rollOverlay || ambushPrompt || inCombat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
        e.preventDefault();
        movePartyBy(0, -1);
      } else if (e.key === 's' || e.key === 'S' || e.key === 'ArrowDown') {
        e.preventDefault();
        movePartyBy(0, 1);
      } else if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
        e.preventDefault();
        movePartyBy(-1, 0);
      } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
        e.preventDefault();
        movePartyBy(1, 0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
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
    setHeroes(buildHeroCombatants(scenario));
    setGlobalVars(buildInitialGlobalVars(scenario.variables));
    setOpenedChestIds([]);
    setResolvedEventIds([]);
    setDefeatedPlacementIds([]);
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Party Status & Global Vars */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          {displayHeroes.map((h) => (
            <div key={h.instanceId} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Heart size={14} color={h.currentHp > 0 ? 'var(--emerald)' : 'var(--crimson)'} />
              <strong>{h.name}</strong>
              <span className="badge badge-emerald">{h.currentHp}/{h.maxHp} HP</span>
              {h.shield > 0 && <span className="badge badge-cyan">{h.shield} SHD</span>}
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {Object.entries(globalVars).map(([name, v]) => (
            <span key={name} className="badge badge-purple">
              <Flame size={12} /> {name}: {v.mode === 'potency_count' ? `${v.potency}P/${v.count}C` : v.value}
            </span>
          ))}
          <span className="badge badge-gold"><Coins size={13} /> {partyGold} Gold</span>
          <button type="button" className="btn btn-sm" onClick={restartAdventure}>
            <RotateCcw size={13} /> Restart
          </button>
        </div>
      </div>

      {banner && (
        <div className="card" style={{ borderColor: 'var(--gold)', background: 'var(--gold-soft)', fontSize: '0.9rem' }}>
          {banner}
        </div>
      )}

      {/* Area Header */}
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="badge badge-purple"><Compass size={12} /> {activeMap?.name ?? scenario.meta.name}</span>
          <span style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
            Explore with WASD / Arrow Keys. Step onto gates, portals, or chests to interact.
          </span>
        </div>
      </div>

      {/* Seamless 2D Game World Map (No Grid Lines) */}
      {activeMap && (
        <div className="card" style={{ overflowX: 'auto' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <MapIcon size={15} color="var(--gold)" />
              <strong>{activeMap.name}</strong>
              {maps.length > 1 && (
                <select
                  value={activeMap.id}
                  onChange={(e) => switchMapArea(e.target.value)}
                  style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                >
                  {maps.map((m) => (
                    <option key={m.id} value={m.id}>
                      Area: {m.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                WASD / Arrows to walk • Walk into portals/chests
              </span>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(0, -1)} title="Move North (W)"><ArrowUp size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(-1, 0)} title="Move West (A)"><ArrowLeft size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(0, 1)} title="Move South (S)"><ArrowDown size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(1, 0)} title="Move East (D)"><ArrowRight size={13} /></button>
            </div>
          </div>

          <div
            style={{
              position: 'relative',
              width: activeMap.width * 44,
              height: activeMap.height * 44,
              borderRadius: 10,
              overflow: 'hidden',
              boxShadow: 'inset 0 0 28px rgba(0,0,0,0.65)',
              border: '2px solid var(--border)',
            }}
          >
            {/* Seamless Terrain Layer (zero borders, zero gaps) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${activeMap.width}, 44px)`,
                gridTemplateRows: `repeat(${activeMap.height}, 44px)`,
                gap: 0,
              }}
            >
              {activeMap.tiles.map((tile, idx) => {
                const x = idx % activeMap.width;
                const y = Math.floor(idx / activeMap.width);
                const bg =
                  tile === 'wall'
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
                      width: 44,
                      height: 44,
                      background: bg,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.9rem',
                    }}
                  >
                    {tile === 'trap' ? <span title="Suspicious floor" style={{ opacity: 0.55 }}>⚠</span> : null}
                    {tile === 'door' ? <span>🚪</span> : null}
                  </div>
                );
              })}
            </div>

            {/* Interactive 2D Entities Overlay */}
            {activeMap.placements
              .filter((p) => p.kind !== 'hero')
              .map((p) => {
                const chestOpened = p.kind === 'chest' && openedChestIds.includes(p.refId);
                const evtDone = p.kind === 'event' && resolvedEventIds.includes(p.id);
                const enemyDead = p.kind === 'enemy' && defeatedPlacementIds.includes(p.id);
                if (chestOpened || evtDone || enemyDead) return null;

                return (
                  <div
                    key={p.id}
                    onClick={() => handleMapTileClick(p.x, p.y)}
                    title={p.label ?? p.kind}
                    style={{
                      position: 'absolute',
                      left: p.x * 44 + 4,
                      top: p.y * 44 + 4,
                      width: 36,
                      height: 36,
                      borderRadius: p.kind === 'portal' ? '50%' : 8,
                      background:
                        p.kind === 'enemy'
                          ? 'radial-gradient(circle, #ef4444, #991b1b)'
                          : p.kind === 'portal'
                          ? 'radial-gradient(circle, #38bdf8, #0369a1)'
                          : p.kind === 'event'
                          ? 'radial-gradient(circle, #a855f7, #6b21a8)'
                          : 'radial-gradient(circle, #facc15, #a16207)',
                      boxShadow:
                        p.kind === 'portal'
                          ? '0 0 12px rgba(56, 189, 248, 0.8)'
                          : p.kind === 'event'
                          ? '0 0 10px rgba(168, 85, 247, 0.8)'
                          : '0 3px 8px rgba(0,0,0,0.55)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      cursor: p.kind === 'enemy' ? 'pointer' : 'default',
                      border: '2px solid rgba(255,255,255,0.5)',
                    }}
                  >
                    {p.kind === 'portal' ? '🌀' : p.kind === 'event' ? '❗' : (p.label ?? p.kind).slice(0, 4)}
                  </div>
                );
              })}

            {/* Smoothly Animated Party Sprite */}
            <div
              style={{
                position: 'absolute',
                left: partyPos.x * 44 + 4,
                top: partyPos.y * 44 + 4,
                width: 36,
                height: 36,
                borderRadius: '50%',
                background: 'radial-gradient(circle, #34d399, #047857)',
                border: '2px solid #fef08a',
                boxShadow: '0 0 14px rgba(16, 185, 129, 0.8)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                fontSize: '0.7rem',
                fontWeight: 800,
                transition: 'left 0.14s ease, top 0.14s ease',
                pointerEvents: 'none',
              }}
            >
              YOU
            </div>
          </div>
        </div>
      )}

      {/* Party Inventory */}
      {inventory.length > 0 && (
        <div className="card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={14} color="var(--cyan)" /> Bag:
          </strong>
          {inventory.map((entry) => (
            <button
              key={entry.item.id}
              type="button"
              className="btn btn-sm"
              onClick={() => handleUseItem(entry)}
              title={entry.item.description}
            >
              Use {entry.item.name} (x{entry.quantity})
            </button>
          ))}
        </div>
      )}

      {/* Tactical Combat UI */}
      {inCombat && (
        <div
          className="card"
          style={{
            background: 'linear-gradient(135deg, #1a0b12 0%, #11161d 55%, #19120b 100%)',
            border: '2px solid var(--crimson)',
            boxShadow: '0 10px 30px rgba(239, 68, 68, 0.2)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {/* Turn Banner */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div
              style={{
                background: activeActor?.kind === 'character' ? '#dc2626' : '#7e22ce',
                color: '#fff',
                padding: '6px 16px',
                fontWeight: 900,
                letterSpacing: '0.06em',
                transform: 'skewX(-10deg)',
                boxShadow: '4px 4px 0 #eab308',
                fontSize: '0.95rem',
                textTransform: 'uppercase',
              }}
            >
              {activeActor?.name}'s Turn
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--gold)', fontWeight: 700 }}>
              COMBAT • CLICK ENEMY TO TARGET
            </div>
          </div>

          {/* Enemy Stage */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            {combatants
              .filter((c) => c.kind === 'enemy')
              .map((c) => {
                const isTarget = selectedTargetId === c.instanceId;
                const pct = c.maxHp > 0 ? Math.max(0, Math.min(100, (c.currentHp / c.maxHp) * 100)) : 0;
                return (
                  <div
                    key={c.instanceId}
                    onClick={() => c.currentHp > 0 && setSelectedTargetId(c.instanceId)}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      cursor: c.currentHp > 0 ? 'pointer' : 'default',
                      background: isTarget ? 'rgba(220, 38, 38, 0.22)' : 'rgba(22, 27, 34, 0.85)',
                      border: `2px solid ${isTarget ? '#facc15' : 'var(--border)'}`,
                      opacity: c.currentHp <= 0 ? 0.35 : 1,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong style={{ fontSize: '1rem' }}>{c.name}</strong>
                      {isTarget && c.currentHp > 0 && (
                        <span className="badge badge-gold">TARGET</span>
                      )}
                    </div>
                    <div className="hp-bar-bg">
                      <div className="hp-bar-fill" style={{ width: `${pct}%`, background: '#ef4444' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginTop: 4 }}>
                      <span>{c.currentHp} / {c.maxHp} HP</span>
                      {c.shield > 0 && <span style={{ color: 'var(--cyan)' }}>+{c.shield} SHD</span>}
                    </div>
                    {renderVarBadges(c.localVars)}
                  </div>
                );
              })}
          </div>

          {/* Bottom Split: Command Menu + Party HUD */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: 14 }}>
            <div className="card" style={{ background: 'rgba(13, 17, 23, 0.9)' }}>
              {activeActor?.kind === 'character' ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'skills' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('skills')}
                    >
                      <Swords size={13} /> SKILL
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleLuckStrike}>
                      🎲 LUCK STRIKE
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${battleSubMenu === 'items' ? 'btn-primary' : ''}`}
                      onClick={() => setBattleSubMenu('items')}
                    >
                      <Sparkles size={13} /> BAG ({inventory.length})
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={handleEscapeBattle}>
                      🏃 ESCAPE
                    </button>
                  </div>

                  {battleSubMenu === 'skills' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {activeActor.skills.map((skill) => (
                        <div
                          key={skill.id}
                          style={{
                            padding: 9,
                            borderRadius: 6,
                            background: 'var(--surface-2)',
                            border: '1px solid var(--border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <div>
                            <strong>{skill.name}</strong>
                            <span className="badge badge-gold" style={{ marginLeft: 8 }}>
                              {summarizeOutcomeRange(skill.blocks)}
                            </span>
                            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{skill.description}</div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleHeroSkill(skill)}
                          >
                            Execute
                          </button>
                        </div>
                      ))}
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
                            Use {entry.item.name} (x{entry.quantity})
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--gold)', fontWeight: 700 }}>
                  {activeActor?.name} is attacking...
                </div>
              )}
            </div>

            {/* Party HUD */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {combatants
                .filter((c) => c.kind === 'character')
                .map((h) => {
                  const pct = h.maxHp > 0 ? Math.max(0, Math.min(100, (h.currentHp / h.maxHp) * 100)) : 0;
                  const isTurn = activeActor?.instanceId === h.instanceId;
                  return (
                    <div
                      key={h.instanceId}
                      style={{
                        padding: 8,
                        borderRadius: 6,
                        background: isTurn ? 'var(--gold-soft)' : 'rgba(13, 17, 23, 0.85)',
                        border: `1px solid ${isTurn ? 'var(--gold)' : 'var(--border)'}`,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
                        <strong>{h.name}</strong>
                        <span>{h.currentHp}/{h.maxHp} HP {h.shield > 0 ? `(+${h.shield})` : ''}</span>
                      </div>
                      <div className="hp-bar-bg">
                        <div className="hp-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                      {renderVarBadges(h.localVars)}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Defeat */}
      {isDefeat && (
        <div className="card" style={{ borderColor: 'var(--crimson)', background: 'var(--crimson-soft)' }}>
          <h3 style={{ margin: '0 0 8px 0', color: '#fca5a5' }}>Party Defeated!</h3>
          <button type="button" className="btn btn-primary" onClick={restartAdventure}>
            <RotateCcw size={14} /> Restart Adventure
          </button>
        </div>
      )}

      {/* Ambush / Sneak vs Direct Fight Prompt */}
      {ambushPrompt && (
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
              <span className="badge badge-crimson">ENCOUNTER</span>
              <h3 style={{ margin: 0 }}>{ambushPrompt.enemyName}</h3>
            </div>
            <p style={{ color: '#d0d7de', margin: '0 0 14px 0' }}>
              You spotted <strong>{ambushPrompt.enemyName}</strong> ({ambushPrompt.enemyIds.length} {ambushPrompt.enemyIds.length === 1 ? 'enemy' : 'enemies'}). Ambush for First Strike, sneak past, or fight head-on?
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ justifyContent: 'space-between' }}
                onClick={() => {
                  const p = ambushPrompt;
                  setAmbushPrompt(null);
                  const roll = rollDice(20, 1, 0, 'normal', 10);
                  const ok = Boolean(roll.success);
                  triggerAnimatedCheck(
                    'dice',
                    `Ambush ${p.enemyName}`,
                    String(roll.total),
                    ok ? 'AMBUSH SUCCESS! First Strike +3 Shield!' : 'Spotted! Normal Combat!',
                    ok,
                    () => startCombatWithEnemyIds(p.enemyIds, p.enemyName, ok, p.placement.id)
                  );
                }}
              >
                <span>⚡ Ambush! (First Strike)</span>
                <span className="badge badge-gold">Luck d20 &gt;= 10</span>
              </button>
              <button
                type="button"
                className="btn"
                style={{ justifyContent: 'space-between' }}
                onClick={() => {
                  const p = ambushPrompt;
                  setAmbushPrompt(null);
                  const roll = rollDice(20, 1, 0, 'normal', 13);
                  const ok = Boolean(roll.success);
                  triggerAnimatedCheck(
                    'dice',
                    `Sneak Past ${p.enemyName}`,
                    String(roll.total),
                    ok ? 'Slipped past unnoticed!' : 'Caught! Prepare to fight!',
                    ok,
                    () => {
                      if (ok) {
                        setDefeatedPlacementIds((prev) => [...prev, p.placement.id]);
                        setBanner(`Sneaked past ${p.enemyName}!`);
                      } else {
                        startCombatWithEnemyIds(p.enemyIds, `${p.enemyName} (Caught!)`, false, p.placement.id);
                      }
                    }
                  );
                }}
              >
                <span>🥷 Sneak Past</span>
                <span className="badge badge-purple">Luck d20 &gt;= 13</span>
              </button>
              <button
                type="button"
                className="btn btn-danger"
                style={{ justifyContent: 'space-between' }}
                onClick={() => {
                  const p = ambushPrompt;
                  setAmbushPrompt(null);
                  startCombatWithEnemyIds(p.enemyIds, p.enemyName, false, p.placement.id);
                }}
              >
                <span>⚔️ Walk Up &amp; Fight</span>
                <span className="badge badge-crimson">Direct</span>
              </button>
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
              {(activeEvent.eventChoices ?? []).map((choice) => (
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
              ))}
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
    </div>
  );
};
