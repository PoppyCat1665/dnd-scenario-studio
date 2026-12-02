import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Coins,
  Compass,
  Dices,
  Flame,
  Heart,
  Map as MapIcon,
  PackageOpen,
  RotateCcw,
  Skull,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import type {
  AwardedItem,
  CombatantState,
  Scenario,
  SceneChoice,
  SceneNode,
  SessionLogEntry,
  Skill,
  VariableDef,
  VariableState,
} from '../types/scenario';
import { executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { randomInt, rollDice, tossCoin } from '../engine/dice';
import { openChest } from '../engine/loot';
import { TERRAIN_COLORS } from './MapEditor';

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
  const scenes: SceneNode[] =
    scenario.scenes && scenario.scenes.length > 0
      ? scenario.scenes
      : [
          {
            id: 'fallback_battle',
            title: scenario.meta.name,
            location: 'Frontier',
            narrative: scenario.meta.summary || 'Your party faces the threats of this scenario.',
            enemyIds: scenario.enemies.map((e) => e.id),
            chestId: scenario.chests[0]?.id,
            choices: [],
          },
        ];

  const [currentSceneId, setCurrentSceneId] = useState<string>(scenes[0].id);
  const [heroes, setHeroes] = useState<CombatantState[]>(() => buildHeroCombatants(scenario));
  const [globalVars, setGlobalVars] = useState<Record<string, VariableState>>(() =>
    buildInitialGlobalVars(scenario.variables)
  );
  const [combatants, setCombatants] = useState<CombatantState[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [openedChestIds, setOpenedChestIds] = useState<string[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [partyPos, setPartyPos] = useState<{ x: number; y: number }>(() => {
    const heroPlc = scenario.map?.placements.find((p) => p.kind === 'hero');
    return heroPlc ? { x: heroPlc.x, y: heroPlc.y } : { x: 1, y: 3 };
  });

  const currentScene = scenes.find((s) => s.id === currentSceneId) ?? scenes[0];

  useEffect(() => {
    if (currentScene.enemyIds.length === 0) {
      setCombatants([]);
      setTurnIndex(0);
      return;
    }

    const spawnedEnemies: CombatantState[] = currentScene.enemyIds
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
          localVars: buildInitialLocalVars(scenario.variables),
        };
      })
      .filter((x): x is CombatantState => x !== null);

    const all = [...heroes.map((h) => ({ ...h })), ...spawnedEnemies].sort(
      (a, b) => b.initiative - a.initiative
    );
    setCombatants(all);
    const firstAlive = all.findIndex((c) => c.currentHp > 0);
    setTurnIndex(firstAlive >= 0 ? firstAlive : 0);
    setSelectedTargetId(spawnedEnemies[0]?.instanceId ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSceneId, scenario.meta.id]);

  const livingEnemies = combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
  const livingHeroes =
    combatants.length > 0
      ? combatants.filter((c) => c.kind === 'character' && c.currentHp > 0)
      : heroes.filter((h) => h.currentHp > 0);

  const inCombat = currentScene.enemyIds.length > 0 && livingEnemies.length > 0 && livingHeroes.length > 0;
  const isVictory = currentScene.enemyIds.length > 0 && livingEnemies.length === 0;
  const isDefeat = livingHeroes.length === 0;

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
        globalVars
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
      globalVars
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

  const movePartyBy = (dx: number, dy: number) => {
    const map = scenario.map;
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
    }
  };

  // WASD / Arrow Key movement
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
    const map = scenario.map;
    if (!map) return;
    const token = map.placements.find((p) => p.x === x && p.y === y);

    // Clicking an enemy token in combat targets it
    if (token && token.kind === 'enemy' && inCombat) {
      const match = livingEnemies.find((e) => e.sourceId === token.refId);
      if (match) {
        setSelectedTargetId(match.instanceId);
        setBanner(`Targeted ${match.name} on the map!`);
      }
    }
  };

  const handleChoice = (choice: SceneChoice) => {
    if (choice.checkType === 'dice_d20') {
      const dc = choice.dc ?? 12;
      const roll = rollDice(20, 1, 0, 'normal', dc);
      const ok = Boolean(roll.success);
      onLog({
        category: 'dice_luck',
        title: `${choice.label}`,
        details: [`Rolled d20: ${roll.total} vs DC ${dc} -> ${ok ? 'SUCCESS' : 'FAIL'}`],
      });
      setBanner(ok ? choice.successText : choice.failText ?? choice.successText);
      setCurrentSceneId(ok ? choice.nextSceneId : choice.failSceneId ?? choice.nextSceneId);
      return;
    }

    if (choice.checkType === 'coin_toss') {
      const flip = tossCoin();
      const expected = choice.expectedCoin ?? 'Heads';
      const ok = flip === expected;
      onLog({
        category: 'coin_toss',
        title: `Fate Coin Toss: ${flip}`,
        details: [`Needed ${expected}, got ${flip} -> ${ok ? 'SUCCESS' : 'FAIL'}`],
      });
      setBanner(ok ? choice.successText : choice.failText ?? choice.successText);
      setCurrentSceneId(ok ? choice.nextSceneId : choice.failSceneId ?? choice.nextSceneId);
      return;
    }

    setBanner(choice.successText);
    setCurrentSceneId(choice.nextSceneId);
  };

  const restartAdventure = () => {
    setHeroes(buildHeroCombatants(scenario));
    setGlobalVars(buildInitialGlobalVars(scenario.variables));
    setOpenedChestIds([]);
    setBanner('Adventure restarted!');
    setCurrentSceneId(scenes[0].id);
  };

  const displayHeroes =
    combatants.length > 0 ? combatants.filter((c) => c.kind === 'character') : heroes;
  const sceneChest = currentScene.chestId
    ? scenario.chests.find((c) => c.id === currentScene.chestId)
    : undefined;
  const chestAlreadyOpened = sceneChest ? openedChestIds.includes(sceneChest.id) : false;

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

      {/* Scene Narrative */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span className="badge badge-purple"><Compass size={12} /> {currentScene.location}</span>
          <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{currentScene.title}</h2>
        </div>
        <p style={{ margin: '6px 0 0 0', color: '#d0d7de', fontSize: '0.95rem' }}>
          {currentScene.narrative}
        </p>
      </div>

      {/* Playable Map */}
      {scenario.map && (
        <div className="card" style={{ overflowX: 'auto' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapIcon size={15} color="var(--gold)" /> {scenario.map.name}
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                Use WASD / Arrow Keys to move • Click Enemies to target
              </span>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(0, -1)} title="Move North (W)"><ArrowUp size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(-1, 0)} title="Move West (A)"><ArrowLeft size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(0, 1)} title="Move South (S)"><ArrowDown size={13} /></button>
              <button type="button" className="btn btn-sm" onClick={() => movePartyBy(1, 0)} title="Move East (D)"><ArrowRight size={13} /></button>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${scenario.map.width}, 38px)`,
              gap: 2,
            }}
          >
            {scenario.map.tiles.map((tile, idx) => {
              const x = idx % scenario.map!.width;
              const y = Math.floor(idx / scenario.map!.width);
              const isParty = partyPos.x === x && partyPos.y === y;
              const token = scenario.map!.placements.find(
                (p) => p.x === x && p.y === y && p.kind !== 'hero'
              );
              const chestOpened = token?.kind === 'chest' && openedChestIds.includes(token.refId);

              return (
                <button
                  key={`${x}_${y}`}
                  type="button"
                  onClick={() => handleMapTileClick(x, y)}
                  title={`(${x},${y}) ${tile}${token ? ` • ${token.label ?? token.kind}` : ''}`}
                  style={{
                    width: 38,
                    height: 38,
                    padding: 0,
                    background: TERRAIN_COLORS[tile],
                    border: isParty ? '2px solid var(--gold)' : '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 4,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                  }}
                >
                  {isParty ? (
                    <span style={{ background: '#059669', color: '#fff', padding: '2px 4px', borderRadius: 4 }}>
                      YOU
                    </span>
                  ) : token && !chestOpened ? (
                    <span
                      style={{
                        background: token.kind === 'enemy' ? '#dc2626' : '#ca8a04',
                        color: '#fff',
                        padding: '2px 4px',
                        borderRadius: 4,
                      }}
                    >
                      {(token.label ?? token.kind).slice(0, 4)}
                    </span>
                  ) : tile === 'trap' ? (
                    <span style={{ color: '#e9d5ff' }}>⚠</span>
                  ) : tile === 'door' ? (
                    <span>🚪</span>
                  ) : null}
                </button>
              );
            })}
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

      {/* Active Combat */}
      {inCombat && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: 14 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Skull size={16} color="var(--crimson)" /> Enemies &amp; Turn Order
            </h3>
            {combatants.map((c, idx) => {
              const isTurn = idx === turnIndex;
              const isTarget = selectedTargetId === c.instanceId;
              const pct = c.maxHp > 0 ? Math.max(0, Math.min(100, (c.currentHp / c.maxHp) * 100)) : 0;
              return (
                <div
                  key={c.instanceId}
                  onClick={() => c.kind === 'enemy' && c.currentHp > 0 && setSelectedTargetId(c.instanceId)}
                  style={{
                    padding: 9,
                    borderRadius: 8,
                    cursor: c.kind === 'enemy' ? 'pointer' : 'default',
                    background: isTurn ? 'var(--gold-soft)' : 'var(--surface-2)',
                    border: `1px solid ${isTarget ? 'var(--crimson)' : isTurn ? 'var(--gold)' : 'var(--border)'}`,
                    opacity: c.currentHp <= 0 ? 0.45 : 1,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span className={`badge ${c.kind === 'character' ? 'badge-emerald' : 'badge-crimson'}`}>
                        {c.kind === 'character' ? 'HERO' : 'ENEMY'}
                      </span>
                      <strong>{c.name}</strong>
                      {isTurn && <span className="badge badge-gold">TURN</span>}
                      {isTarget && c.kind === 'enemy' && <span className="badge badge-crimson">TARGET</span>}
                    </div>
                    <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      {c.currentHp}/{c.maxHp} HP {c.shield > 0 ? `(+${c.shield} SHD)` : ''}
                    </span>
                  </div>
                  <div className="hp-bar-bg">
                    <div
                      className="hp-bar-fill"
                      style={{
                        width: `${pct}%`,
                        background: c.kind === 'character' ? 'var(--emerald)' : 'var(--crimson)',
                      }}
                    />
                  </div>
                  {renderVarBadges(c.localVars)}
                </div>
              );
            })}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activeActor?.kind === 'character' ? (
              <>
                <h3 style={{ margin: 0 }}>{activeActor.name}'s Turn</h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  Click an enemy (list or map) to target, then auto-execute a skill:
                </div>
                {activeActor.skills.map((skill) => (
                  <div
                    key={skill.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <strong>{skill.name}</strong>
                        <span className="badge badge-gold" style={{ marginLeft: 8 }}>
                          {summarizeOutcomeRange(skill.blocks)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleHeroSkill(skill)}
                      >
                        <Swords size={13} /> Use Skill
                      </button>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 4 }}>
                      {skill.description}
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--gold)' }}>
                <strong>{activeActor?.name}</strong> is taking their turn...
              </div>
            )}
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

      {/* Post-Combat or Exploration */}
      {!inCombat && !isDefeat && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {isVictory && (
            <div className="badge badge-emerald" style={{ padding: '8px 12px', borderRadius: 8, fontSize: '0.88rem' }}>
              <Trophy size={15} /> Victory! All enemies in this area are defeated.
            </div>
          )}

          {sceneChest && !chestAlreadyOpened && (
            <div className="card" style={{ borderColor: 'var(--gold)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <PackageOpen size={16} color="var(--gold)" /> Found Chest: {sceneChest.name}
                </strong>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>{sceneChest.description}</div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openSpecificChest(sceneChest.id, false)}>
                  <Dices size={14} /> {sceneChest.locked ? `Roll d20 (DC ${sceneChest.lockDc ?? 12}) & Open` : 'Open Chest'}
                </button>
                {sceneChest.locked && (
                  <button type="button" className="btn btn-sm" onClick={() => openSpecificChest(sceneChest.id, true)}>
                    Force Open
                  </button>
                )}
              </div>
            </div>
          )}

          {currentScene.choices.length > 0 && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h3 style={{ margin: '0 0 4px 0' }}>What do you do?</h3>
              {currentScene.choices.map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  className="btn"
                  style={{ justifyContent: 'space-between', padding: '10px 12px' }}
                  onClick={() => handleChoice(choice)}
                >
                  <span>{choice.label}</span>
                  <span className={`badge ${choice.checkType === 'none' ? 'badge-emerald' : 'badge-purple'}`}>
                    {choice.checkType === 'dice_d20'
                      ? `Luck d20 >= ${choice.dc ?? 12}`
                      : choice.checkType === 'coin_toss'
                      ? `Coin (${choice.expectedCoin ?? 'Heads'})`
                      : 'Proceed'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
