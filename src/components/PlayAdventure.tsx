import React, { useEffect, useState } from 'react';
import {
  Coins,
  Compass,
  Dices,
  Heart,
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
} from '../types/scenario';
import { executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { rollDice, tossCoin } from '../engine/dice';
import { openChest } from '../engine/loot';

interface PlayAdventureProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  onAwardLoot: (gold: number, items: AwardedItem[]) => void;
  onConsumeItem: (itemId: string) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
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
  }));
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
  const [combatants, setCombatants] = useState<CombatantState[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [openedChestIds, setOpenedChestIds] = useState<string[]>([]);
  const [banner, setBanner] = useState<string | null>(null);

  const currentScene = scenes.find((s) => s.id === currentSceneId) ?? scenes[0];

  // Initialize combat whenever entering a scene with enemies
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

  const advanceTurn = (updated: CombatantState[]) => {
    // Sync persistent hero HP/shield
    setHeroes(updated.filter((c) => c.kind === 'character'));
    if (updated.length === 0) return;

    for (let step = 1; step <= updated.length; step++) {
      const nextIdx = (turnIndex + step) % updated.length;
      if (updated[nextIdx].currentHp > 0) {
        setTurnIndex(nextIdx);
        return;
      }
    }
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
        combatants
      );

      setCombatants(res.updatedCombatants);
      onLog({
        category: 'auto_skill',
        title: `[Enemy AI] ${activeActor.name} used "${chosenSkill.name}"`,
        details: res.logs.length > 0 ? res.logs : ['Executed.'],
      });
      advanceTurn(res.updatedCombatants);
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
      combatants
    );
    setCombatants(res.updatedCombatants);
    onLog({
      category: 'auto_skill',
      title: `${activeActor.name} auto-executed "${skill.name}"`,
      details: res.logs.length > 0 ? res.logs : ['Executed.'],
    });
    advanceTurn(res.updatedCombatants);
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

    const res = executeEffectBlocks(blocks, actor.instanceId, actor.instanceId, pool);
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

  const sceneChest = currentScene.chestId
    ? scenario.chests.find((c) => c.id === currentScene.chestId)
    : undefined;
  const chestAlreadyOpened = sceneChest ? openedChestIds.includes(sceneChest.id) : false;

  const handleSceneChestOpen = (bypassLock = false) => {
    if (!sceneChest || chestAlreadyOpened) return;
    if (sceneChest.locked && !bypassLock) {
      const dc = sceneChest.lockDc ?? 12;
      const roll = rollDice(20, 1, 0, 'normal', dc);
      onLog({
        category: 'dice_luck',
        title: `Lockpick Luck Check: ${sceneChest.name}`,
        details: [`Rolled d20: ${roll.total} vs DC ${dc} -> ${roll.success ? 'UNLOCKED!' : 'FAILED'}`],
      });
      if (!roll.success) {
        setBanner(`Lockpick roll ${roll.total} failed (needed DC ${dc}). Try again or force open!`);
        return;
      }
    }

    const res = openChest(sceneChest);
    onAwardLoot(res.gold, res.items);
    setOpenedChestIds((prev) => [...prev, sceneChest.id]);
    const itemLines =
      res.items.length > 0
        ? res.items.map((it) => `+${it.quantity}x ${it.item.name}`)
        : ['No items dropped.'];
    setBanner(`Looted ${sceneChest.name}: +${res.gold} Gold, ${itemLines.join(', ')}`);
    onLog({
      category: 'loot_chest',
      title: `Looted ${sceneChest.name}`,
      details: [`+${res.gold} Gold`, ...itemLines],
    });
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
    setOpenedChestIds([]);
    setBanner('Adventure restarted!');
    setCurrentSceneId(scenes[0].id);
  };

  const displayHeroes =
    combatants.length > 0 ? combatants.filter((c) => c.kind === 'character') : heroes;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Party Status Bar */}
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
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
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

      {/* Party Inventory (usable anytime) */}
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
                </div>
              );
            })}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activeActor?.kind === 'character' ? (
              <>
                <h3 style={{ margin: 0 }}>{activeActor.name}'s Turn</h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  Click an enemy on the left to target, then auto-execute a skill:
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

      {/* Post-Combat or Exploration: Chest & Story Choices */}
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
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleSceneChestOpen(false)}>
                  <Dices size={14} /> {sceneChest.locked ? `Roll d20 (DC ${sceneChest.lockDc ?? 12}) & Open` : 'Open Chest'}
                </button>
                {sceneChest.locked && (
                  <button type="button" className="btn btn-sm" onClick={() => handleSceneChestOpen(true)}>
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
