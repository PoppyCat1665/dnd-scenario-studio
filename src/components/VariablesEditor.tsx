import React from 'react';
import { Flame, Globe, Plus, Trash2 } from 'lucide-react';
import type { EffectBlock, VariableDef } from '../types/scenario';
import { EffectBuilder } from './EffectBuilder';

interface VariablesEditorProps {
  variables: VariableDef[];
  globalTurnStart: EffectBlock[];
  globalTurnEnd: EffectBlock[];
  globalCombatStart: EffectBlock[];
  globalCombatEnd: EffectBlock[];
  onChangeVariables: (vars: VariableDef[]) => void;
  onChangeGlobalTurnStart: (blocks: EffectBlock[]) => void;
  onChangeGlobalTurnEnd: (blocks: EffectBlock[]) => void;
  onChangeGlobalCombatStart: (blocks: EffectBlock[]) => void;
  onChangeGlobalCombatEnd: (blocks: EffectBlock[]) => void;
}

export const VariablesEditor: React.FC<VariablesEditorProps> = ({
  variables,
  globalTurnStart,
  globalTurnEnd,
  globalCombatStart,
  globalCombatEnd,
  onChangeVariables,
  onChangeGlobalTurnStart,
  onChangeGlobalTurnEnd,
  onChangeGlobalCombatStart,
  onChangeGlobalCombatEnd,
}) => {
  const addVar = () => {
    const next: VariableDef = {
      id: `var_${Date.now().toString(36)}`,
      name: 'Bleed',
      scope: 'local',
      mode: 'potency_count',
      initialValue: 0,
      initialPotency: 0,
      initialCount: 0,
      description: 'Custom status stack or counter.',
    };
    onChangeVariables([...variables, next]);
  };

  const updateVar = (idx: number, updated: VariableDef) => {
    const next = [...variables];
    next[idx] = updated;
    onChangeVariables(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Flame size={17} color="var(--gold)" /> Custom Variables (Global &amp; Local Stacks)
            </h3>
            <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
              Create <strong>Single Value</strong> counters (e.g. Charge, Doom) or <strong>Potency &amp; Count</strong> stacks (Limbus Company style, e.g. Burn, Bleed, Tremor).
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={addVar}>
            <Plus size={14} /> Add Variable
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {variables.map((v, idx) => (
            <div key={v.id} className="card" style={{ background: 'var(--surface-2)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', flex: 1 }}>
                  <input
                    style={{ width: 130, fontWeight: 600 }}
                    value={v.name}
                    onChange={(e) => updateVar(idx, { ...v, name: e.target.value })}
                    placeholder="Var Name"
                  />
                  <select
                    value={v.scope}
                    onChange={(e) => updateVar(idx, { ...v, scope: e.target.value as VariableDef['scope'] })}
                  >
                    <option value="local">Local (Per Unit)</option>
                    <option value="global">Global (Scenario)</option>
                  </select>
                  <select
                    value={v.mode}
                    onChange={(e) => updateVar(idx, { ...v, mode: e.target.value as VariableDef['mode'] })}
                  >
                    <option value="potency_count">Potency + Count</option>
                    <option value="single">Single Value</option>
                  </select>

                  {v.mode === 'single' ? (
                    <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      Start:
                      <input
                        type="number"
                        style={{ width: 58, marginLeft: 4 }}
                        value={v.initialValue ?? 0}
                        onChange={(e) => updateVar(idx, { ...v, initialValue: Number(e.target.value) })}
                      />
                    </label>
                  ) : (
                    <>
                      <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Potency:
                        <input
                          type="number"
                          style={{ width: 54, marginLeft: 4 }}
                          value={v.initialPotency ?? 0}
                          onChange={(e) => updateVar(idx, { ...v, initialPotency: Number(e.target.value) })}
                        />
                      </label>
                      <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Count:
                        <input
                          type="number"
                          style={{ width: 54, marginLeft: 4 }}
                          value={v.initialCount ?? 0}
                          onChange={(e) => updateVar(idx, { ...v, initialCount: Number(e.target.value) })}
                        />
                      </label>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => onChangeVariables(variables.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <input
                style={{ width: '100%', marginTop: 8 }}
                value={v.description ?? ''}
                onChange={(e) => updateVar(idx, { ...v, description: e.target.value })}
                placeholder="Description..."
              />
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3 style={{ margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Globe size={16} color="var(--cyan)" /> Global Turn Lifecycle Scripts
        </h3>
        <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginBottom: 10 }}>
          Runs automatically for every active combatant at the start or end of their turn (great for Burn/Bleed ticks or global clocks).
        </div>

        <EffectBuilder
          blocks={globalCombatStart}
          onChange={onChangeGlobalCombatStart}
          title="Global On Combat Start"
        />
        <EffectBuilder
          blocks={globalCombatEnd}
          onChange={onChangeGlobalCombatEnd}
          title="Global On Combat End"
        />
        <EffectBuilder
          blocks={globalTurnStart}
          onChange={onChangeGlobalTurnStart}
          title="Global On Turn Start"
        />
        <EffectBuilder
          blocks={globalTurnEnd}
          onChange={onChangeGlobalTurnEnd}
          title="Global On Turn End"
        />
      </div>
    </div>
  );
};
