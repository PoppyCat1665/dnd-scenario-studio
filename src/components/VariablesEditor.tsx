import React from 'react';
import { Flame, Globe, Plus, Sliders, Trash2 } from 'lucide-react';
import type { EffectBlock, ScenarioRules, VariableDef } from '../types/scenario';
import { EffectBuilder } from './EffectBuilder';

interface VariablesEditorProps {
  variables: VariableDef[];
  rules: ScenarioRules;
  globalTurnStart: EffectBlock[];
  globalTurnEnd: EffectBlock[];
  globalCombatStart: EffectBlock[];
  globalCombatEnd: EffectBlock[];
  onChangeVariables: (vars: VariableDef[]) => void;
  onChangeRules: (rules: ScenarioRules) => void;
  onChangeGlobalTurnStart: (blocks: EffectBlock[]) => void;
  onChangeGlobalTurnEnd: (blocks: EffectBlock[]) => void;
  onChangeGlobalCombatStart: (blocks: EffectBlock[]) => void;
  onChangeGlobalCombatEnd: (blocks: EffectBlock[]) => void;
}

export const VariablesEditor: React.FC<VariablesEditorProps> = ({
  variables,
  rules,
  globalTurnStart,
  globalTurnEnd,
  globalCombatStart,
  globalCombatEnd,
  onChangeVariables,
  onChangeRules,
  onChangeGlobalTurnStart,
  onChangeGlobalTurnEnd,
  onChangeGlobalCombatStart,
  onChangeGlobalCombatEnd,
}) => {
  const addVar = () => {
    const next: VariableDef = {
      id: `var_${Date.now().toString(36)}`,
      name: '',
      scope: 'local',
      mode: 'dict',
      initialValue: 0,
      initialDict: {},
      description: '',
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
      {/* Adjustable Scenario Rules */}
      <div className="card">
        <h3 style={{ margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Sliders size={16} color="var(--gold)" /> Adjustable Scenario Rules
        </h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Coin Toss Heads % Formula</label>
            <input
              style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace' }}
              value={rules.coinHeadsFormula}
              onChange={(e) => onChangeRules({ ...rules, coinHeadsFormula: e.target.value })}
              placeholder="50 + SP * 2"
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Turn Order Mode</label>
            <select
              style={{ width: '100%' }}
              value={rules.turnOrderMode}
              onChange={(e) =>
                onChangeRules({ ...rules, turnOrderMode: e.target.value as ScenarioRules['turnOrderMode'] })
              }
            >
              <option value="initiative">d20 + Bonus (Initiative)</option>
              <option value="level">Highest Level First</option>
              <option value="fixed">Party First, Then Enemies</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>XP to Next Level Formula</label>
            <input
              style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace' }}
              value={rules.xpToNextLevelFormula ?? 'level * 100'}
              onChange={(e) => onChangeRules({ ...rules, xpToNextLevelFormula: e.target.value })}
              placeholder="level * 100"
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>HP Gain / Level Formula</label>
            <input
              style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace' }}
              value={rules.hpPerLevelFormula ?? '8'}
              onChange={(e) => onChangeRules({ ...rules, hpPerLevelFormula: e.target.value })}
              placeholder="8"
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Dmg Bonus / Level Formula</label>
            <input
              style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace' }}
              value={rules.dmgPerLevelFormula ?? 'level * 2'}
              onChange={(e) => onChangeRules({ ...rules, dmgPerLevelFormula: e.target.value })}
              placeholder="level * 2"
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Trap DC</label>
            <input
              type="number"
              style={{ width: '100%' }}
              value={rules.trapDc}
              onChange={(e) => onChangeRules({ ...rules, trapDc: Number(e.target.value) })}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Trap Damage Formula</label>
            <input
              style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace' }}
              value={rules.trapDamageFormula}
              onChange={(e) => onChangeRules({ ...rules, trapDamageFormula: e.target.value })}
              placeholder="4 or 3 + Doom"
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Crit Threshold (&gt;=)</label>
            <input
              type="number"
              style={{ width: '100%' }}
              value={rules.critMin}
              onChange={(e) => onChangeRules({ ...rules, critMin: Number(e.target.value) })}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Fumble Threshold (&lt;=)</label>
            <input
              type="number"
              style={{ width: '100%' }}
              value={rules.fumbleMax}
              onChange={(e) => onChangeRules({ ...rules, fumbleMax: Number(e.target.value) })}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Dice Tray Presets (comma)</label>
            <input
              style={{ width: '100%' }}
              value={rules.customDiceSides.join(', ')}
              onChange={(e) => {
                const parsed = e.target.value
                  .split(',')
                  .map((s) => Number(s.trim()))
                  .filter((n) => !Number.isNaN(n) && n >= 2);
                if (parsed.length > 0) onChangeRules({ ...rules, customDiceSides: parsed });
              }}
            />
          </div>
        </div>

        {/* Directional Facing, Sight Cones & Ambush Rules */}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#fde047', marginBottom: 8 }}>
            Directional Facing, Sight Cones &amp; Ambush Rules
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={rules.directionalAmbushEnabled ?? true}
                onChange={(e) => onChangeRules({ ...rules, directionalAmbushEnabled: e.target.checked })}
              />
              <span>Directional Facing &amp; Ambush</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={rules.enemySightConeEnabled ?? true}
                onChange={(e) => onChangeRules({ ...rules, enemySightConeEnabled: e.target.checked })}
              />
              <span>90° Enemy Sight Cone</span>
            </label>
            <div>
              <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Enemy Sight Range (tiles)</label>
              <input
                type="number"
                min={1}
                max={20}
                style={{ width: '100%' }}
                value={rules.enemySightRange ?? 7}
                onChange={(e) => onChangeRules({ ...rules, enemySightRange: Math.max(1, Number(e.target.value) || 7) })}
              />
            </div>
            <div>
              <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Backstab Check Mode</label>
              <select
                style={{ width: '100%' }}
                value={rules.backstabCheckMode ?? 'd20'}
                onChange={(e) =>
                  onChangeRules({ ...rules, backstabCheckMode: e.target.value as 'd20' | 'coin' })
                }
              >
                <option value="d20">d20 Roll (Hero Adv / Normal / Fumble)</option>
                <option value="coin">Coin Flip (% Heads)</option>
              </select>
            </div>
            {(rules.backstabCheckMode ?? 'd20') === 'd20' ? (
              <>
                <div>
                  <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Backstab d20 Hero Adv (&gt;=)</label>
                  <input
                    type="number"
                    min={2}
                    max={20}
                    style={{ width: '100%' }}
                    value={rules.backstabSuccessMin ?? 12}
                    onChange={(e) =>
                      onChangeRules({ ...rules, backstabSuccessMin: Math.max(2, Math.min(20, Number(e.target.value) || 12)) })
                    }
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Backstab d20 Enemy Adv (&lt;=)</label>
                  <input
                    type="number"
                    min={0}
                    max={19}
                    style={{ width: '100%' }}
                    value={rules.backstabFumbleMax ?? 1}
                    onChange={(e) =>
                      onChangeRules({ ...rules, backstabFumbleMax: Math.max(0, Math.min(19, Number(e.target.value) ?? 1)) })
                    }
                  />
                </div>
              </>
            ) : (
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Backstab Coin Heads %</label>
                <input
                  type="number"
                  min={5}
                  max={99}
                  style={{ width: '100%' }}
                  value={rules.backstabCoinHeadsPct ?? 85}
                  onChange={(e) =>
                    onChangeRules({ ...rules, backstabCoinHeadsPct: Math.max(5, Math.min(99, Number(e.target.value) || 85)) })
                  }
                />
              </div>
            )}
            <div>
              <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Battle BGM (Starter)</label>
              <select
                style={{ width: '100%' }}
                value={rules.battleBgmId ?? ''}
                onChange={(e) => onChangeRules({ ...rules, battleBgmId: e.target.value || undefined })}
              >
                <option value="">None</option>
                <option value="bgm_battle">Battle Theme (Starter)</option>
                <option value="bgm_dungeon">Dungeon Ambience (Starter)</option>
                <option value="bgm_town">Safe Haven (Starter)</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Flame size={17} color="var(--gold)" /> Custom Variables (Global &amp; Local Stacks)
            </h3>
            <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
              Create <strong>Single Value</strong> counters (e.g. Charge, Doom) or <strong>Dictionary</strong> variables (e.g. <code>Burn = &#123;"dmg": 3, "turns": 2&#125;</code>).
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={addVar}>
            <Plus size={14} /> Add Variable
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {variables.map((v, idx) => {
            const dictEntries = Object.entries(v.initialDict ?? {});
            return (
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
                    <option value="dict">Dictionary ({"{ key: val }"})</option>
                    <option value="single">Single Value</option>
                  </select>

                  {v.mode === 'single' && (
                    <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      Start:
                      <input
                        type="number"
                        style={{ width: 58, marginLeft: 4 }}
                        value={v.initialValue ?? 0}
                        onChange={(e) => updateVar(idx, { ...v, initialValue: Number(e.target.value) })}
                      />
                    </label>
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
              {v.mode === 'dict' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}>
                  {dictEntries.map(([k, val], kIdx) => (
                    <div
                      key={kIdx}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        borderRadius: 6,
                        padding: '3px 6px',
                      }}
                    >
                      <input
                        style={{ width: 78, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '0.78rem' }}
                        value={k}
                        onChange={(e) => {
                          const newKey = e.target.value.replace(/[^A-Za-z0-9_]/g, '');
                          const nextDict: Record<string, number> = {};
                          dictEntries.forEach(([ek, ev], ei) => {
                            nextDict[ei === kIdx ? newKey : ek] = ev;
                          });
                          updateVar(idx, { ...v, initialDict: nextDict });
                        }}
                        onBlur={() => {
                          if (!k.trim()) {
                            const nextDict: Record<string, number> = {};
                            dictEntries.forEach(([ek, ev], ei) => {
                              nextDict[ei === kIdx ? `key${ei}` : ek] = ev;
                            });
                            updateVar(idx, { ...v, initialDict: nextDict });
                          }
                        }}
                        placeholder="key"
                      />
                      <span className="muted">:</span>
                      <input
                        type="number"
                        style={{ width: 54, fontSize: '0.78rem' }}
                        value={val}
                        onChange={(e) => {
                          updateVar(idx, {
                            ...v,
                            initialDict: { ...(v.initialDict ?? {}), [k]: Number(e.target.value) },
                          });
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextDict = { ...(v.initialDict ?? {}) };
                          delete nextDict[k];
                          updateVar(idx, { ...v, initialDict: nextDict });
                        }}
                        style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: '0 2px' }}
                        title="Remove key"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const base = 'key';
                      let n = dictEntries.length + 1;
                      const existing = v.initialDict ?? {};
                      while (`${base}${n}` in existing) n += 1;
                      updateVar(idx, { ...v, initialDict: { ...existing, [`${base}${n}`]: 0 } });
                    }}
                  >
                    <Plus size={12} /> Add Key
                  </button>
                </div>
              )}
              <input
                style={{ width: '100%', marginTop: 8 }}
                value={v.description ?? ''}
                onChange={(e) => updateVar(idx, { ...v, description: e.target.value })}
                placeholder="Description..."
              />
            </div>
          );
          })}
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
          varNames={variables.map((v) => v.name).filter(Boolean)}
          variableDefs={variables}
          title="Global On Combat Start"
        />
        <EffectBuilder
          blocks={globalCombatEnd}
          onChange={onChangeGlobalCombatEnd}
          varNames={variables.map((v) => v.name).filter(Boolean)}
          variableDefs={variables}
          title="Global On Combat End"
        />
        <EffectBuilder
          blocks={globalTurnStart}
          onChange={onChangeGlobalTurnStart}
          varNames={variables.map((v) => v.name).filter(Boolean)}
          variableDefs={variables}
          title="Global On Turn Start"
        />
        <EffectBuilder
          blocks={globalTurnEnd}
          onChange={onChangeGlobalTurnEnd}
          varNames={variables.map((v) => v.name).filter(Boolean)}
          variableDefs={variables}
          title="Global On Turn End"
        />
      </div>
    </div>
  );
};
