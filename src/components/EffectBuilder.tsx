import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Blocks,
  BookOpen,
  Code2,
  GitBranch,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { NodeGraphModal } from './NodeGraphModal';
import { ScriptingDocsModal } from './ScriptingDocsModal';
import type {
  CombatantState,
  CompareOp,
  ConditionExpr,
  EffectBlock,
  StatKey,
  TargetScope,
  VarField,
  VarSubject,
} from '../types/scenario';
import {
  blocksToScript,
  nextBlockId,
  scriptToBlocks,
  summarizeOutcomeRange,
  validateBlocks,
} from '../engine/scriptCodec';
import { executeEffectBlocks } from '../engine/scriptRunner';

interface EffectBuilderProps {
  blocks: EffectBlock[];
  onChange: (blocks: EffectBlock[]) => void;
  title?: string;
  advancedMode?: boolean;
  varNames?: string[];
  itemNames?: string[];
}

interface AutocompleteItem {
  label: string;
  insert: string;
  detail: string;
}

const BASE_PY_SUGGESTIONS: AutocompleteItem[] = [
  { label: 'dmg(10, target)', insert: 'dmg(10, target)', detail: 'Deal fixed or range/formula damage' },
  { label: 'dmg(6..10, target)', insert: 'dmg(6..10, target)', detail: 'Deal predetermined range damage' },
  { label: 'dmg(10 * Burn.potency, target)', insert: 'dmg(10 * Burn.potency, target)', detail: 'Deal formula damage' },
  { label: 'heal(5..9, self)', insert: 'heal(5..9, self)', detail: 'Heal HP (number, range, or formula)' },
  { label: 'shield(4..7, self)', insert: 'shield(4..7, self)', detail: 'Grant shield (number, range, or formula)' },
  { label: 'if target.hp < 50%:', insert: 'if target.hp < 50%:\n  ', detail: 'Conditional branch' },
  { label: 'if_heads:', insert: 'if_heads:\n    ', detail: 'Branch when coin lands Heads' },
  { label: 'if_tails:', insert: 'if_tails:\n    ', detail: 'Branch when coin lands Tails' },
  { label: 'elif has_item("...", 1):', insert: 'elif has_item("Sunstone Shard", 1):\n  ', detail: 'Else-if branch' },
  { label: 'else:', insert: 'else:\n  ', detail: 'Fallback branch' },
  { label: 'has_item("...", 1)', insert: 'has_item("Sunstone Shard", 1)', detail: 'Check if party has item >= qty' },
  { label: 'give_item("...", 1)', insert: 'give_item("Crimson Vitality Vial", 1)', detail: 'Give item to party bag' },
  { label: 'take_item("...", 1)', insert: 'take_item("Sunstone Shard", 1)', detail: 'Take item from party bag' },
  { label: 'buff("ac", +2, 2, self)', insert: 'buff("ac", +2, 2, self)', detail: 'Temporary stat/AC buff' },
  { label: 'add_stack("Burn", 3, 2, target)', insert: 'add_stack("Burn", 3, 2, target)', detail: 'Add Potency & Count stack' },
  { label: 'set_stack("Burn", 0, 0, self)', insert: 'set_stack("Burn", 0, 0, self)', detail: 'Set Potency & Count stack' },
  { label: 'add_var("global", "Doom", 1)', insert: 'add_var("global", "Doom", 1)', detail: 'Modify global or local variable' },
  { label: 'flip_coins(2, "50 + Sanity * 2"):', insert: 'flip_coins(2, "50 + Sanity * 2"):\n  if_heads:\n    dmg(5..8, target)\n  if_tails:\n    log("Tails!")', detail: 'Weighted multi-coin flip' },
  { label: 'for _ in range(2):', insert: 'for _ in range(2):\n  ', detail: 'Repeat N times' },
  { label: 'log("...")', insert: 'log("Effect triggered!")', detail: 'Log narrative message' },
  { label: 'target', insert: 'target', detail: 'Scope: primary target' },
  { label: 'self', insert: 'self', detail: 'Scope: caster / actor' },
  { label: 'all_enemies', insert: 'all_enemies', detail: 'Scope: all living enemies' },
  { label: 'all_allies', insert: 'all_allies', detail: 'Scope: all living allies' },
  { label: 'actor.hp', insert: 'actor.hp', detail: 'Actor current HP' },
  { label: 'target.hp', insert: 'target.hp', detail: 'Target current HP' },
];

function makeDefaultBlock(type: EffectBlock['type']): EffectBlock {
  switch (type) {
    case 'damage':
      return { id: nextBlockId('dmg'), type: 'damage', min: 6, max: 10, scope: 'target' };
    case 'heal':
      return { id: nextBlockId('heal'), type: 'heal', min: 5, max: 9, scope: 'self' };
    case 'shield':
      return { id: nextBlockId('shd'), type: 'shield', min: 4, max: 7, scope: 'self' };
    case 'buff':
      return { id: nextBlockId('buf'), type: 'buff', stat: 'ac', amount: 2, turns: 2, scope: 'self' };
    case 'repeat':
      return {
        id: nextBlockId('rep'),
        type: 'repeat',
        times: 2,
        children: [{ id: nextBlockId('dmg'), type: 'damage', min: 3, max: 5, scope: 'target' }],
      };
    case 'if':
      return {
        id: nextBlockId('if'),
        type: 'if',
        condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
        thenBlocks: [{ id: nextBlockId('dmg'), type: 'damage', min: 4, max: 6, scope: 'target' }],
        elifBranches: [],
        elseBlocks: [],
      };
    case 'item_mod':
      return {
        id: nextBlockId('itm'),
        type: 'item_mod',
        op: 'give',
        itemName: 'Crimson Vitality Vial',
        quantity: 1,
      };
    case 'coin_flip':
      return {
        id: nextBlockId('coin'),
        type: 'coin_flip',
        coins: 1,
        headsChanceFormula: '50 + Sanity * 2',
        onHeads: [{ id: nextBlockId('dmg'), type: 'damage', min: 8, max: 12, scope: 'target' }],
        onTails: [{ id: nextBlockId('log'), type: 'log', message: 'Tails!' }],
      };
    case 'log':
      return { id: nextBlockId('log'), type: 'log', message: 'Special effect triggered!' };
    case 'stack_mod':
      return {
        id: nextBlockId('stk'),
        type: 'stack_mod',
        varName: 'Burn',
        potencyDelta: 3,
        countDelta: 2,
        op: 'add',
        targetScope: 'target',
      };
    case 'var_mod':
      return {
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: 'global',
        varName: 'Doom',
        op: 'add',
        amount: 1,
        targetScope: 'self',
      };
    case 'var_damage':
      return {
        id: nextBlockId('vdmg'),
        type: 'var_damage',
        varScope: 'local',
        varName: 'Burn',
        field: 'potency',
        targetScope: 'target',
      };
  }
}

interface BlockListEditorProps {
  blocks: EffectBlock[];
  onChange: (blocks: EffectBlock[]) => void;
  depth?: number;
}

const BlockListEditor: React.FC<BlockListEditorProps> = ({ blocks, onChange, depth = 0 }) => {
  const updateAt = (index: number, updated: EffectBlock) => {
    const next = [...blocks];
    next[index] = updated;
    onChange(next);
  };

  const removeAt = (index: number) => {
    onChange(blocks.filter((_, i) => i !== index));
  };

  const move = (index: number, dir: -1 | 1) => {
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[targetIdx]] = [next[targetIdx], next[index]];
    onChange(next);
  };

  return (
    <div style={{ marginLeft: depth > 0 ? 14 : 0 }}>
      {blocks.map((block, idx) => (
        <div key={block.id} className={`block-item ${block.type}`}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span className="badge badge-purple" style={{ textTransform: 'uppercase' }}>
                {block.type}
              </span>

              {(block.type === 'damage' || block.type === 'heal' || block.type === 'shield') && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      updateAt(
                        idx,
                        block.formula !== undefined
                          ? { ...block, formula: undefined }
                          : { ...block, formula: 'Burn * 10' }
                      )
                    }
                    title="Toggle between numeric range and dynamic formula"
                  >
                    {block.formula !== undefined ? 'fx Formula' : '# Range'}
                  </button>
                  {block.formula !== undefined ? (
                    <input
                      type="text"
                      style={{ width: 150, fontFamily: 'ui-monospace, Consolas, monospace' }}
                      value={block.formula}
                      onChange={(e) => updateAt(idx, { ...block, formula: e.target.value })}
                      placeholder="e.g. Burn * 10"
                    />
                  ) : (
                    <>
                      <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Min</label>
                      <input
                        type="number"
                        style={{ width: 60 }}
                        value={block.min}
                        onChange={(e) => updateAt(idx, { ...block, min: Number(e.target.value) })}
                      />
                      <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Max</label>
                      <input
                        type="number"
                        style={{ width: 60 }}
                        value={block.max}
                        onChange={(e) => updateAt(idx, { ...block, max: Number(e.target.value) })}
                      />
                    </>
                  )}
                  <select
                    value={block.scope}
                    onChange={(e) => updateAt(idx, { ...block, scope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                  </select>
                </>
              )}

              {block.type === 'buff' && (
                <>
                  <select
                    value={block.stat}
                    onChange={(e) => updateAt(idx, { ...block, stat: e.target.value as StatKey })}
                  >
                    {(['str', 'dex', 'con', 'int', 'wis', 'cha', 'ac'] as StatKey[]).map((s) => (
                      <option key={s} value={s}>{s.toUpperCase()}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    style={{ width: 60 }}
                    value={block.amount}
                    onChange={(e) => updateAt(idx, { ...block, amount: Number(e.target.value) })}
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>for</span>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 54 }}
                    value={block.turns}
                    onChange={(e) => updateAt(idx, { ...block, turns: Math.max(1, Number(e.target.value)) })}
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>turns on</span>
                  <select
                    value={block.scope}
                    onChange={(e) => updateAt(idx, { ...block, scope: e.target.value as TargetScope })}
                  >
                    <option value="self">self</option>
                    <option value="target">target</option>
                    <option value="all_allies">all allies</option>
                    <option value="all_enemies">all enemies</option>
                  </select>
                </>
              )}

              {block.type === 'log' && (
                <input
                  type="text"
                  style={{ minWidth: 220 }}
                  value={block.message}
                  onChange={(e) => updateAt(idx, { ...block, message: e.target.value })}
                  placeholder="Narrative log text..."
                />
              )}

              {block.type === 'stack_mod' && (
                <>
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'add' | 'set' })}
                  >
                    <option value="add">add</option>
                    <option value="set">set</option>
                  </select>
                  <input
                    type="number"
                    style={{ width: 54 }}
                    value={block.potencyDelta}
                    onChange={(e) => updateAt(idx, { ...block, potencyDelta: Number(e.target.value) })}
                  />
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>potency</span>
                  <input
                    type="number"
                    style={{ width: 54 }}
                    value={block.countDelta}
                    onChange={(e) => updateAt(idx, { ...block, countDelta: Number(e.target.value) })}
                  />
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>count of</span>
                  <input
                    style={{ width: 90 }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value })}
                  />
                  <select
                    value={block.targetScope}
                    onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                  </select>
                </>
              )}

              {block.type === 'var_mod' && (
                <>
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'add' | 'set' })}
                  >
                    <option value="add">add</option>
                    <option value="set">set</option>
                  </select>
                  <input
                    type="number"
                    style={{ width: 56 }}
                    value={block.amount}
                    onChange={(e) => updateAt(idx, { ...block, amount: Number(e.target.value) })}
                  />
                  <select
                    value={block.varScope}
                    onChange={(e) => updateAt(idx, { ...block, varScope: e.target.value as 'global' | 'local' })}
                  >
                    <option value="global">global</option>
                    <option value="local">local</option>
                  </select>
                  <input
                    style={{ width: 90 }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value })}
                  />
                  {block.varScope === 'local' && (
                    <select
                      value={block.targetScope}
                      onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                    >
                      <option value="self">on self</option>
                      <option value="target">on target</option>
                      <option value="all_enemies">on all enemies</option>
                      <option value="all_allies">on all allies</option>
                    </select>
                  )}
                </>
              )}

              {block.type === 'var_damage' && (
                <>
                  <select
                    value={block.varScope}
                    onChange={(e) => updateAt(idx, { ...block, varScope: e.target.value as 'global' | 'local' })}
                  >
                    <option value="local">local</option>
                    <option value="global">global</option>
                  </select>
                  <input
                    style={{ width: 90 }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value })}
                  />
                  <select
                    value={block.field}
                    onChange={(e) => updateAt(idx, { ...block, field: e.target.value as VarField })}
                  >
                    <option value="potency">.potency</option>
                    <option value="count">.count</option>
                    <option value="value">.value</option>
                  </select>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>dmg</span>
                  <select
                    value={block.targetScope}
                    onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                  </select>
                </>
              )}

              {block.type === 'repeat' && (
                <>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    style={{ width: 56 }}
                    value={block.times}
                    onChange={(e) => updateAt(idx, { ...block, times: Math.max(1, Math.min(10, Number(e.target.value))) })}
                  />
                  <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>times</span>
                </>
              )}

              {block.type === 'item_mod' && (
                <>
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'give' | 'take' })}
                  >
                    <option value="give">Give</option>
                    <option value="take">Take</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 54 }}
                    value={block.quantity}
                    onChange={(e) => updateAt(idx, { ...block, quantity: Math.max(1, Number(e.target.value)) })}
                  />
                  <input
                    type="text"
                    style={{ width: 150 }}
                    value={block.itemName}
                    onChange={(e) => updateAt(idx, { ...block, itemName: e.target.value })}
                    placeholder="Item Name"
                  />
                </>
              )}

              {block.type === 'coin_flip' && (
                <>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>Flip</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    style={{ width: 48 }}
                    value={block.coins}
                    onChange={(e) => updateAt(idx, { ...block, coins: Math.max(1, Number(e.target.value)) })}
                  />
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>coin(s), Heads %:</span>
                  <input
                    type="text"
                    style={{ width: 145, fontFamily: 'ui-monospace, Consolas, monospace' }}
                    value={block.headsChanceFormula}
                    onChange={(e) => updateAt(idx, { ...block, headsChanceFormula: e.target.value })}
                    placeholder="50 + Sanity * 2"
                  />
                </>
              )}

              {block.type === 'if' && (
                <ConditionEditor
                  condition={block.condition}
                  onChange={(condition) => updateAt(idx, { ...block, condition })}
                />
              )}
            </div>

            <div style={{ display: 'flex', gap: 4 }}>
              <button type="button" className="btn btn-sm" onClick={() => move(idx, -1)} title="Move up">
                <ArrowUp size={13} />
              </button>
              <button type="button" className="btn btn-sm" onClick={() => move(idx, 1)} title="Move down">
                <ArrowDown size={13} />
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => removeAt(idx)} title="Delete block">
                <Trash2 size={13} />
              </button>
            </div>
          </div>

          {block.type === 'repeat' && (
            <div style={{ marginTop: 8 }}>
              <BlockListEditor
                blocks={block.children}
                onChange={(children) => updateAt(idx, { ...block, children })}
                depth={depth + 1}
              />
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: 14 }}
                onClick={() => updateAt(idx, { ...block, children: [...block.children, makeDefaultBlock('damage')] })}
              >
                <Plus size={12} /> Add Nested Hit
              </button>
            </div>
          )}

          {block.type === 'coin_flip' && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--emerald)', marginBottom: 4 }}>ON HEADS:</div>
              <BlockListEditor
                blocks={block.onHeads}
                onChange={(onHeads) => updateAt(idx, { ...block, onHeads })}
                depth={depth + 1}
              />
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: 14, marginBottom: 6 }}
                onClick={() => updateAt(idx, { ...block, onHeads: [...block.onHeads, makeDefaultBlock('damage')] })}
              >
                <Plus size={12} /> Add Heads Effect
              </button>
              <div style={{ fontSize: '0.76rem', color: '#fdba74', marginBottom: 4 }}>ON TAILS:</div>
              <BlockListEditor
                blocks={block.onTails}
                onChange={(onTails) => updateAt(idx, { ...block, onTails })}
                depth={depth + 1}
              />
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: 14 }}
                onClick={() => updateAt(idx, { ...block, onTails: [...block.onTails, makeDefaultBlock('log')] })}
              >
                <Plus size={12} /> Add Tails Effect
              </button>
            </div>
          )}

          {block.type === 'if' && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginBottom: 4 }}>THEN:</div>
              <BlockListEditor
                blocks={block.thenBlocks}
                onChange={(thenBlocks) => updateAt(idx, { ...block, thenBlocks })}
                depth={depth + 1}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginLeft: 14, marginBottom: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => updateAt(idx, { ...block, thenBlocks: [...block.thenBlocks, makeDefaultBlock('damage')] })}
                >
                  <Plus size={12} /> Add Then
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    updateAt(idx, {
                      ...block,
                      elifBranches: [
                        ...(block.elifBranches ?? []),
                        {
                          id: nextBlockId('elif'),
                          condition: { kind: 'hp_below_pct', subject: 'target', percent: 25 },
                          blocks: [makeDefaultBlock('damage')],
                        },
                      ],
                    })
                  }
                >
                  <Plus size={12} /> Add Elif
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    updateAt(idx, {
                      ...block,
                      elseBlocks: [...block.elseBlocks, makeDefaultBlock('log')],
                    })
                  }
                >
                  <Plus size={12} /> Add Else
                </button>
              </div>

              {(block.elifBranches ?? []).map((el, elIdx) => (
                <div key={el.id} style={{ marginLeft: 10, marginTop: 6, paddingLeft: 8, borderLeft: '2px solid var(--purple)' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                    <span className="badge badge-purple">ELIF</span>
                    <ConditionEditor
                      condition={el.condition}
                      onChange={(condition) => {
                        const nextElifs = [...(block.elifBranches ?? [])];
                        nextElifs[elIdx] = { ...el, condition };
                        updateAt(idx, { ...block, elifBranches: nextElifs });
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() =>
                        updateAt(idx, {
                          ...block,
                          elifBranches: (block.elifBranches ?? []).filter((_, j) => j !== elIdx),
                        })
                      }
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <BlockListEditor
                    blocks={el.blocks}
                    onChange={(elBlocks) => {
                      const nextElifs = [...(block.elifBranches ?? [])];
                      nextElifs[elIdx] = { ...el, blocks: elBlocks };
                      updateAt(idx, { ...block, elifBranches: nextElifs });
                    }}
                    depth={depth + 1}
                  />
                </div>
              ))}

              {block.elseBlocks.length > 0 && (
                <div style={{ marginLeft: 10, marginTop: 6, paddingLeft: 8, borderLeft: '2px solid #f97316' }}>
                  <div style={{ fontSize: '0.76rem', color: '#fdba74', marginBottom: 4 }}>ELSE:</div>
                  <BlockListEditor
                    blocks={block.elseBlocks}
                    onChange={(elseBlocks) => updateAt(idx, { ...block, elseBlocks })}
                    depth={depth + 1}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ))}

      {depth === 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {(
            [
              'damage',
              'heal',
              'shield',
              'buff',
              'item_mod',
              'coin_flip',
              'stack_mod',
              'var_mod',
              'var_damage',
              'if',
              'repeat',
              'log',
            ] as EffectBlock['type'][]
          ).map((t) => (
            <button
              key={t}
              type="button"
              className="btn btn-sm"
              onClick={() => onChange([...blocks, makeDefaultBlock(t)])}
            >
              <Plus size={12} />{' '}
              {t === 'stack_mod'
                ? 'stack (pot/cnt)'
                : t === 'var_mod'
                ? 'var'
                : t === 'var_damage'
                ? 'var dmg'
                : t === 'item_mod'
                ? 'item (give/take)'
                : t === 'coin_flip'
                ? 'coin flip (%)'
                : t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const ConditionEditor: React.FC<{
  condition: ConditionExpr;
  onChange: (c: ConditionExpr) => void;
}> = ({ condition, onChange }) => {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      <select
        value={condition.kind}
        onChange={(e) => {
          const kind = e.target.value as ConditionExpr['kind'];
          if (kind === 'hp_below_pct') onChange({ kind, subject: 'target', percent: 50 });
          else if (kind === 'hp_above_pct') onChange({ kind, subject: 'actor', percent: 50 });
          else if (kind === 'coin_toss') onChange({ kind, expected: 'Heads' });
          else if (kind === 'dice_gte') onChange({ kind, sides: 20, threshold: 12 });
          else if (kind === 'has_item') onChange({ kind, itemName: 'Sunstone Shard', minQty: 1 });
          else onChange({ kind: 'var_cmp', subject: 'target', varName: 'Burn', field: 'count', op: '>', value: 0 });
        }}
      >
        <option value="hp_below_pct">HP &lt; %</option>
        <option value="hp_above_pct">HP &gt; %</option>
        <option value="has_item">Has Item &gt;=</option>
        <option value="var_cmp">Variable Check</option>
        <option value="coin_toss">Coin Toss ==</option>
        <option value="dice_gte">Dice Roll &gt;=</option>
      </select>

      {condition.kind === 'has_item' && (
        <>
          <input
            style={{ width: 130 }}
            value={condition.itemName}
            onChange={(e) => onChange({ ...condition, itemName: e.target.value })}
            placeholder="Item Name"
          />
          <span style={{ fontSize: '0.8rem' }}>&gt;=</span>
          <input
            type="number"
            min={1}
            style={{ width: 52 }}
            value={condition.minQty}
            onChange={(e) => onChange({ ...condition, minQty: Math.max(1, Number(e.target.value)) })}
          />
        </>
      )}

      {condition.kind === 'var_cmp' && (
        <>
          <select
            value={condition.subject}
            onChange={(e) => onChange({ ...condition, subject: e.target.value as VarSubject })}
          >
            <option value="target">target</option>
            <option value="actor">actor</option>
            <option value="global">global</option>
          </select>
          <input
            style={{ width: 80 }}
            value={condition.varName}
            onChange={(e) => onChange({ ...condition, varName: e.target.value })}
          />
          <select
            value={condition.field}
            onChange={(e) => onChange({ ...condition, field: e.target.value as VarField })}
          >
            <option value="potency">.potency</option>
            <option value="count">.count</option>
            <option value="value">.value</option>
          </select>
          <select
            value={condition.op}
            onChange={(e) => onChange({ ...condition, op: e.target.value as CompareOp })}
          >
            <option value=">">&gt;</option>
            <option value=">=">&gt;=</option>
            <option value="<">&lt;</option>
            <option value="<=">&lt;=</option>
            <option value="==">==</option>
          </select>
          <input
            type="number"
            style={{ width: 54 }}
            value={condition.value}
            onChange={(e) => onChange({ ...condition, value: Number(e.target.value) })}
          />
        </>
      )}

      {(condition.kind === 'hp_below_pct' || condition.kind === 'hp_above_pct') && (
        <>
          <select
            value={condition.subject}
            onChange={(e) => onChange({ ...condition, subject: e.target.value as 'actor' | 'target' })}
          >
            <option value="target">target.hp</option>
            <option value="actor">actor.hp</option>
          </select>
          <input
            type="number"
            min={1}
            max={100}
            style={{ width: 60 }}
            value={condition.percent}
            onChange={(e) => onChange({ ...condition, percent: Number(e.target.value) })}
          />
          <span style={{ fontSize: '0.8rem' }}>%</span>
        </>
      )}

      {condition.kind === 'coin_toss' && (
        <select
          value={condition.expected}
          onChange={(e) => onChange({ ...condition, expected: e.target.value as 'Heads' | 'Tails' })}
        >
          <option value="Heads">Heads</option>
          <option value="Tails">Tails</option>
        </select>
      )}

      {condition.kind === 'dice_gte' && (
        <>
          <span style={{ fontSize: '0.8rem' }}>d</span>
          <input
            type="number"
            style={{ width: 54 }}
            value={condition.sides}
            onChange={(e) => onChange({ ...condition, sides: Number(e.target.value) })}
          />
          <span style={{ fontSize: '0.8rem' }}>&gt;=</span>
          <input
            type="number"
            style={{ width: 54 }}
            value={condition.threshold}
            onChange={(e) => onChange({ ...condition, threshold: Number(e.target.value) })}
          />
        </>
      )}
    </div>
  );
};

export const EffectBuilder: React.FC<EffectBuilderProps> = ({
  blocks,
  onChange,
  title,
  advancedMode = true,
  varNames = [],
  itemNames = [],
}) => {
  const [mode, setMode] = useState<'blocks' | 'script'>('blocks');
  const [graphOpen, setGraphOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [scriptText, setScriptText] = useState(() => blocksToScript(blocks));
  const [errors, setErrors] = useState<string[]>([]);
  const [testOutput, setTestOutput] = useState<string[] | null>(null);
  const [acPrefix, setAcPrefix] = useState('');
  const [acIndex, setAcIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const allSuggestions = useMemo<AutocompleteItem[]>(() => {
    const varItems: AutocompleteItem[] = varNames.flatMap((v) => [
      { label: v, insert: v, detail: `Variable "${v}"` },
      { label: `${v}.potency`, insert: `${v}.potency`, detail: `Variable "${v}" potency` },
      { label: `${v}.count`, insert: `${v}.count`, detail: `Variable "${v}" count` },
      { label: `${v}.value`, insert: `${v}.value`, detail: `Variable "${v}" value` },
      { label: `target.${v}.potency`, insert: `target.${v}.potency`, detail: `Target "${v}" potency` },
      { label: `target.${v}.count`, insert: `target.${v}.count`, detail: `Target "${v}" count` },
      { label: `global.${v}.value`, insert: `global.${v}.value`, detail: `Global "${v}" value` },
    ]);
    const itemSuggestions: AutocompleteItem[] = itemNames.flatMap((it) => [
      { label: `has_item("${it}", 1)`, insert: `has_item("${it}", 1)`, detail: `Check "${it}" in bag` },
      { label: `give_item("${it}", 1)`, insert: `give_item("${it}", 1)`, detail: `Give "${it}"` },
      { label: `take_item("${it}", 1)`, insert: `take_item("${it}", 1)`, detail: `Take "${it}"` },
    ]);
    return [...varItems, ...itemSuggestions, ...BASE_PY_SUGGESTIONS];
  }, [varNames, itemNames]);

  const filteredSuggestions = useMemo(() => {
    const q = acPrefix.trim().toLowerCase();
    if (!q) return [];
    const prefixMatches = allSuggestions.filter((s) => s.label.toLowerCase().startsWith(q));
    const containsMatches = allSuggestions.filter(
      (s) => !s.label.toLowerCase().startsWith(q) && (s.label.toLowerCase().includes(q) || s.insert.toLowerCase().includes(q))
    );
    return [...prefixMatches, ...containsMatches].slice(0, 8);
  }, [acPrefix, allSuggestions]);

  const applySuggestion = (item: AutocompleteItem) => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart ?? scriptText.length;
    const before = scriptText.slice(0, pos);
    const after = scriptText.slice(pos);
    const replacedBefore = before.replace(/[A-Za-z0-9_."]+$/, item.insert);
    const nextVal = replacedBefore + after;
    handleScriptChange(nextVal);
    setAcPrefix('');
    setAcIndex(0);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(replacedBefore.length, replacedBefore.length);
    }, 0);
  };

  useEffect(() => {
    if (mode === 'blocks') {
      setScriptText(blocksToScript(blocks));
      setErrors([]);
    }
  }, [blocks, mode]);

  const handleScriptChange = (val: string) => {
    setScriptText(val);
    const parsed = scriptToBlocks(val);
    setErrors(parsed.errors);
    if (parsed.errors.length === 0) {
      onChange(parsed.blocks);
    }
  };

  const runDryTest = () => {
    const dummyActor: CombatantState = {
      instanceId: 'test_actor',
      sourceId: 'test',
      kind: 'character',
      name: 'Hero (Test)',
      maxHp: 30,
      currentHp: 20,
      shield: 0,
      ac: 15,
      initiative: 12,
      buffs: [],
      skills: [],
    };
    const dummyTarget: CombatantState = {
      instanceId: 'test_target',
      sourceId: 'test_e',
      kind: 'enemy',
      name: 'Goblin (Test)',
      maxHp: 20,
      currentHp: 8,
      shield: 0,
      ac: 13,
      initiative: 10,
      buffs: [],
      skills: [],
    };
    const res = executeEffectBlocks(blocks, dummyActor.instanceId, dummyTarget.instanceId, [
      dummyActor,
      dummyTarget,
    ]);
    setTestOutput(res.logs.length > 0 ? res.logs : ['(No effects executed)']);
  };

  const blockErrors = validateBlocks(blocks);
  const activeErrors = mode === 'script' ? errors : blockErrors;

  return (
    <div className="card" style={{ background: '#11161d', marginTop: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '0.88rem' }}>{title ?? 'Visual & Script Effect Builder'}</strong>
          <span className="badge badge-gold">{summarizeOutcomeRange(blocks)}</span>
          <span className={`badge ${activeErrors.length === 0 ? 'badge-emerald' : 'badge-crimson'}`}>
            {activeErrors.length === 0 ? '✓ Valid' : `⚠ ${activeErrors.length} Error(s)`}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setGraphOpen(true)}
          >
            <GitBranch size={13} /> Edit Visual Graph
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'blocks' ? 'btn-primary' : ''}`}
            onClick={() => setMode('blocks')}
          >
            <Blocks size={13} /> Blocks
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'script' ? 'btn-primary' : ''}`}
            onClick={() => {
              setScriptText(blocksToScript(blocks));
              setMode('script');
            }}
          >
            <Code2 size={13} /> Script
          </button>
          <button type="button" className="btn btn-sm" onClick={runDryTest}>
            <Play size={13} /> Test
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setDocsOpen(true)} title="Scripting Documentation">
            <BookOpen size={13} color="var(--cyan)" /> Docs
          </button>
        </div>
      </div>

      {docsOpen && <ScriptingDocsModal onClose={() => setDocsOpen(false)} />}

      {graphOpen && (
        <NodeGraphModal
          title={title ?? 'Visual Script'}
          blocks={blocks}
          advancedMode={advancedMode}
          onSave={onChange}
          onClose={() => setGraphOpen(false)}
        />
      )}

      {mode === 'blocks' ? (
        <>
          <BlockListEditor blocks={blocks} onChange={onChange} />
          {blockErrors.length > 0 && (
            <div style={{ marginTop: 6, color: 'var(--crimson)', fontSize: '0.8rem' }}>
              {blockErrors.map((err, i) => (
                <div key={i}>• {err}</div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div style={{ position: 'relative' }}>
          <textarea
            ref={textareaRef}
            rows={7}
            style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '0.84rem' }}
            value={scriptText}
            onChange={(e) => {
              const val = e.target.value;
              handleScriptChange(val);
              const pos = e.target.selectionStart ?? val.length;
              const match = val.slice(0, pos).match(/([A-Za-z0-9_."]+)$/);
              setAcPrefix(match ? match[1] : '');
              setAcIndex(0);
            }}
            onKeyDown={(e) => {
              if (filteredSuggestions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setAcIndex((i) => (i + 1) % filteredSuggestions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAcIndex((i) => (i - 1 + filteredSuggestions.length) % filteredSuggestions.length);
                  return;
                }
                if (e.key === 'Tab' || e.key === 'Enter') {
                  e.preventDefault();
                  applySuggestion(filteredSuggestions[acIndex] ?? filteredSuggestions[0]);
                  return;
                }
                if (e.key === 'Escape') {
                  setAcPrefix('');
                  return;
                }
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const pos = el.selectionStart ?? 0;
                const nextVal = scriptText.slice(0, pos) + '  ' + scriptText.slice(el.selectionEnd ?? pos);
                handleScriptChange(nextVal);
                setTimeout(() => el.setSelectionRange(pos + 2, pos + 2), 0);
              }
            }}
            placeholder={'# Python-style Script\nif has_item("Key", 1):\n  log("Unlocked!")\nelif target.hp < 50%:\n  deal("Burn * 10", target)\nelse:\n  deal(6..10, target)'}
          />

          {filteredSuggestions.length > 0 && (
            <div
              style={{
                position: 'absolute',
                left: 8,
                top: '100%',
                zIndex: 40,
                width: 'min(420px, 100%)',
                background: '#1c2128',
                border: '1px solid var(--gold)',
                borderRadius: 8,
                boxShadow: '0 10px 26px rgba(0,0,0,0.65)',
                overflow: 'hidden',
              }}
            >
              {filteredSuggestions.map((s, idx) => (
                <button
                  key={s.label}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(s);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '6px 10px',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                    background: idx === acIndex ? 'var(--gold-soft)' : 'transparent',
                    color: idx === acIndex ? 'var(--gold)' : 'var(--text)',
                    fontSize: '0.78rem',
                  }}
                >
                  <code style={{ fontWeight: 600 }}>{s.label}</code>
                  <span style={{ color: 'var(--muted)', fontSize: '0.72rem' }}>{s.detail}</span>
                </button>
              ))}
            </div>
          )}

          <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginTop: 4 }}>
            Python syntax: <code>dmg(10, self)</code> | <code>dmg(10 * Burn.potency, target)</code> | <code>heal(5..9, self)</code> | <code>has_item("Key", 1)</code> | <code>if ...:</code> / <code>elif ...:</code> / <code>else:</code>
          </div>
          {errors.length > 0 && (
            <div style={{ marginTop: 6, color: 'var(--crimson)', fontSize: '0.8rem' }}>
              {errors.map((err, i) => (
                <div key={i}>• {err}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {testOutput && (
        <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 6, background: 'var(--bg)', border: '1px solid var(--border)', fontSize: '0.8rem' }}>
          <div style={{ color: 'var(--gold)', fontWeight: 600, marginBottom: 4 }}>Test Run Output:</div>
          {testOutput.map((line, i) => (
            <div key={i}>• {line}</div>
          ))}
        </div>
      )}
    </div>
  );
};
