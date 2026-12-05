import React, { useState } from 'react';
import { Dices, Play, Plus, RotateCcw, Shield, SkipForward, Sparkles, Swords, Zap } from 'lucide-react';
import type { AwardedItem, Character, CombatantState, Enemy, SessionLogEntry, Skill } from '../types/scenario';
import { executeEffectBlocks } from '../engine/scriptRunner';
import { summarizeOutcomeRange } from '../engine/scriptCodec';
import { rollDice } from '../engine/dice';

interface EncounterRunnerProps {
  characters: Character[];
  enemies: Enemy[];
  inventory: AwardedItem[];
  onConsumeItem: (itemId: string) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
}

export const EncounterRunner: React.FC<EncounterRunnerProps> = ({
  characters,
  enemies,
  inventory,
  onConsumeItem,
  onLog,
}) => {
  const [combatants, setCombatants] = useState<CombatantState[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');

  const spawnCharacter = (ch: Character) => {
    const init = rollDice(20, 1, ch.level).total;
    const next: CombatantState = {
      instanceId: `c_${ch.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`,
      sourceId: ch.id,
      kind: 'character',
      name: ch.name,
      level: ch.level,
      maxHp: ch.maxHp,
      currentHp: ch.maxHp,
      shield: 0,
      ac: ch.ac,
      initiative: init,
      buffs: [],
      skills: ch.skills,
    };
    setCombatants((prev) => [...prev, next].sort((a, b) => b.initiative - a.initiative));
  };

  const spawnEnemy = (en: Enemy) => {
    const init = rollDice(20, 1, en.initiativeBonus).total;
    const count = combatants.filter((c) => c.sourceId === en.id).length + 1;
    const next: CombatantState = {
      instanceId: `e_${en.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`,
      sourceId: en.id,
      kind: 'enemy',
      name: count > 1 ? `${en.name} #${count}` : en.name,
      level: en.level ?? 1,
      maxHp: en.maxHp,
      currentHp: en.maxHp,
      shield: 0,
      ac: en.ac,
      initiative: init,
      buffs: [],
      skills: en.combatSkills,
    };
    setCombatants((prev) => [...prev, next].sort((a, b) => b.initiative - a.initiative));
  };

  const loadStarterEncounter = () => {
    const list: CombatantState[] = [];
    characters.forEach((ch) => {
      list.push({
        instanceId: `c_${ch.id}_${Math.random().toString(36).slice(2, 5)}`,
        sourceId: ch.id,
        kind: 'character',
        name: ch.name,
        level: ch.level,
        maxHp: ch.maxHp,
        currentHp: ch.maxHp,
        shield: 0,
        ac: ch.ac,
        initiative: rollDice(20, 1, ch.level).total,
        buffs: [],
        skills: ch.skills,
      });
    });
    enemies.forEach((en) => {
      list.push({
        instanceId: `e_${en.id}_${Math.random().toString(36).slice(2, 5)}`,
        sourceId: en.id,
        kind: 'enemy',
        name: en.name,
        maxHp: en.maxHp,
        currentHp: en.maxHp,
        shield: 0,
        ac: en.ac,
        initiative: rollDice(20, 1, en.initiativeBonus).total,
        buffs: [],
        skills: en.combatSkills,
      });
    });
    list.sort((a, b) => b.initiative - a.initiative);
    setCombatants(list);
    setTurnIndex(0);
    onLog({
      category: 'system',
      title: 'Encounter Started',
      details: [`Loaded ${list.length} combatants sorted by initiative.`],
    });
  };

  const activeActor = combatants[turnIndex];
  const validTarget =
    combatants.find((c) => c.instanceId === selectedTargetId) ??
    combatants.find((c) => activeActor && c.kind !== activeActor.kind && c.currentHp > 0) ??
    combatants[0];

  const handleAutoExecuteSkill = (actor: CombatantState, skill: Skill) => {
    const aliveMonsters = combatants.filter((c) => c.kind === 'enemy' && c.currentHp > 0);
    const aliveHeroes = combatants.filter((c) => c.kind === 'character' && c.currentHp > 0);
    const aliveAll = combatants.filter((c) => c.currentHp > 0);
    let resolvedTarget = validTarget;
    if (skill.target === 'self') {
      resolvedTarget = actor;
    } else if (skill.target === 'random_monster') {
      resolvedTarget = aliveMonsters[Math.floor(Math.random() * aliveMonsters.length)] ?? validTarget;
    } else if (skill.target === 'random_hero') {
      resolvedTarget = aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)] ?? validTarget;
    } else if (skill.target === 'random_all') {
      resolvedTarget = aliveAll[Math.floor(Math.random() * aliveAll.length)] ?? validTarget;
    }
    const res = executeEffectBlocks(
      skill.blocks,
      actor.instanceId,
      resolvedTarget?.instanceId,
      combatants
    );
    setCombatants(res.updatedCombatants);
    onLog({
      category: 'auto_skill',
      title: `${actor.name} auto-executed "${skill.name}"${resolvedTarget ? ` -> ${resolvedTarget.name}` : ''}`,
      details: res.logs.length > 0 ? res.logs : ['Skill executed.'],
    });
  };

  const handleUseLootItem = (awarded: AwardedItem) => {
    if (!activeActor) return;
    const blocks = awarded.item.useBlocks ?? [];
    if (blocks.length > 0) {
      const res = executeEffectBlocks(
        blocks,
        activeActor.instanceId,
        validTarget?.instanceId,
        combatants
      );
      setCombatants(res.updatedCombatants);
      onLog({
        category: 'item_use',
        title: `${activeActor.name} used ${awarded.item.name}`,
        details: res.logs,
      });
    } else {
      onLog({
        category: 'item_use',
        title: `${activeActor.name} used ${awarded.item.name}`,
        details: [awarded.item.description || 'Item used.'],
      });
    }
    onConsumeItem(awarded.item.id);
  };

  const nextTurn = () => {
    if (combatants.length === 0) return;
    setTurnIndex((prev) => (prev + 1) % combatants.length);
  };

  const handleQuickLuckCheck = () => {
    if (!activeActor) return;
    const roll = rollDice(20, 1, 0, 'normal', 12);
    onLog({
      category: 'dice_luck',
      title: `${activeActor.name} Luck Action (d20 vs DC 12)`,
      details: [`Rolled ${roll.total} -> ${roll.success ? 'SUCCESS' : 'FAIL'}`],
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={loadStarterEncounter}>
            <Play size={14} /> Load All Scenario Units
          </button>
          <button type="button" className="btn btn-sm" onClick={nextTurn} disabled={combatants.length === 0}>
            <SkipForward size={14} /> Next Turn
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => { setCombatants([]); setTurnIndex(0); }}>
            <RotateCcw size={14} /> Clear
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {characters.map((ch) => (
            <button key={ch.id} type="button" className="btn btn-sm" onClick={() => spawnCharacter(ch)}>
              <Plus size={12} /> {ch.name}
            </button>
          ))}
          {enemies.map((en) => (
            <button key={en.id} type="button" className="btn btn-sm" onClick={() => spawnEnemy(en)}>
              <Plus size={12} /> {en.name}
            </button>
          ))}
        </div>
      </div>

      {combatants.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 30, color: 'var(--muted)' }}>
          Click <strong>Load All Scenario Units</strong> or add individual characters/enemies above to start an encounter.
        </div>
      ) : (
        <div className="split-layout-equal">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ margin: '0 0 4px 0' }}>Turn Order & Targets</h3>
            {combatants.map((c, idx) => {
              const isTurn = idx === turnIndex;
              const isTarget = validTarget?.instanceId === c.instanceId;
              const hpPct = c.maxHp > 0 ? Math.max(0, Math.min(100, (c.currentHp / c.maxHp) * 100)) : 0;

              return (
                <div
                  key={c.instanceId}
                  onClick={() => setSelectedTargetId(c.instanceId)}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    cursor: 'pointer',
                    background: isTurn ? 'var(--gold-soft)' : 'var(--surface-2)',
                    border: `1px solid ${isTarget ? 'var(--crimson)' : isTurn ? 'var(--gold)' : 'var(--border)'}`,
                    opacity: c.currentHp <= 0 ? 0.5 : 1,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`badge ${c.kind === 'character' ? 'badge-emerald' : 'badge-crimson'}`}>
                        {c.kind === 'character' ? 'HERO' : 'ENEMY'}
                      </span>
                      <strong>{c.name}</strong>
                      {isTurn && <span className="badge badge-gold">ACTIVE</span>}
                      {isTarget && <span className="badge badge-crimson">TARGET</span>}
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                      Init {c.initiative} • AC {c.ac}
                    </span>
                  </div>

                  <div className="hp-bar-bg">
                    <div
                      className="hp-bar-fill"
                      style={{
                        width: `${hpPct}%`,
                        background: c.kind === 'character' ? 'var(--emerald)' : 'var(--crimson)',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginTop: 4 }}>
                    <span>HP: {c.currentHp} / {c.maxHp}</span>
                    {c.shield > 0 && (
                      <span style={{ color: 'var(--cyan)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Shield size={12} /> {c.shield} Shield
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {activeActor && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>{activeActor.name}'s Turn</h3>
                    <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                      Target: <strong style={{ color: 'var(--text)' }}>{validTarget?.name ?? 'None'}</strong> (click any unit on the left to target)
                    </div>
                  </div>
                  <button type="button" className="btn btn-sm" onClick={handleQuickLuckCheck}>
                    <Dices size={14} /> Luck Action (d20)
                  </button>
                </div>

                <div>
                  <h4 style={{ margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Zap size={15} color="var(--gold)" /> Auto-Executing Skills (Predetermined Range)
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {activeActor.skills.map((skill) => (
                      <div key={skill.id} style={{ padding: 10, borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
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
                            onClick={() => handleAutoExecuteSkill(activeActor, skill)}
                          >
                            <Swords size={13} /> Execute
                          </button>
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 4 }}>
                          {skill.description}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {inventory.length > 0 && (
                  <div>
                    <h4 style={{ margin: '4px 0 8px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Sparkles size={15} color="var(--cyan)" /> Party Loot Inventory
                    </h4>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {inventory.map((entry) => (
                        <button
                          key={entry.item.id}
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleUseLootItem(entry)}
                          title={entry.item.description}
                        >
                          Use {entry.item.name} (x{entry.quantity})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
