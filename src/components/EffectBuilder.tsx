import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Blocks,
  BookOpen,
  Code2,
  GitBranch,
  GripVertical,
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
  VariableDef,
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
  variableDefs?: VariableDef[];
  itemNames?: string[];
}

interface AutocompleteItem {
  label: string;
  insert: string;
  detail: string;
  cursorBack?: number;
}

const SCOPE_SUGGESTIONS: AutocompleteItem[] = [
  { label: 'target', insert: 'target', detail: 'Scope: primary target' },
  { label: 'self', insert: 'self', detail: 'Scope: caster / actor' },
  { label: 'all_enemies', insert: 'all_enemies', detail: 'Scope: all living enemies' },
  { label: 'all_allies', insert: 'all_allies', detail: 'Scope: all living allies' },
  { label: 'lowest_hp_ally', insert: 'lowest_hp_ally', detail: 'Scope: living ally with lowest HP%' },
  { label: 'lowest_sp_ally', insert: 'lowest_sp_ally', detail: 'Scope: living ally with lowest SP%' },
  { label: 'lowest_mana_ally', insert: 'lowest_mana_ally', detail: 'Scope: living ally with lowest Mana%' },
];

const STAT_SUGGESTIONS: AutocompleteItem[] = [
  { label: '"ac"', insert: '"ac"', detail: 'Armor Class' },
  { label: '"atk"', insert: '"atk"', detail: 'Attack Damage Bonus' },
];

const FN_SIGNATURES: Record<string, string[]> = {
  dmg: ['amount_or_formula', 'scope'],
  deal: ['amount_or_formula', 'scope'],
  heal: ['amount_or_formula', 'scope'],
  shield: ['amount_or_formula', 'scope'],
  buff: ['"stat"', 'delta', 'turns', 'scope'],
  add_stack: ['"varName"', 'potencyDelta', 'countDelta', 'scope'],
  set_stack: ['"varName"', 'potency', 'count', 'scope'],
  add_var: ['"global"|"local"', '"varName"', 'delta', 'scope?'],
  set_var: ['"global"|"local"', '"varName"', 'value', 'scope?'],
  deal_var: ['"local"|"global"', '"varName"', '"potency"|"count"|"value"', 'scope'],
  has_item: ['"itemName"', 'minQty'],
  give_item: ['"itemName"', 'qty'],
  take_item: ['"itemName"', 'qty'],
  give_gold: ['amount'],
  take_gold: ['amount'],
  cure: ['"varName"|"all"', 'scope'],
  revive: ['hp', 'scope'],
  flip_coins: ['coins', '"chanceFormula"'],
  log: ['"message"'],
};

interface ScriptCursorContext {
  mode: 'call' | 'condition' | 'statement';
  fnName?: string;
  argIndex?: number;
  replaceStart: number;
  query: string;
}

function analyzeScriptContext(text: string, pos: number): ScriptCursorContext {
  const lineStart = text.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const lineBefore = text.slice(lineStart, pos);

  const stack: Array<{ fn: string; argIndex: number; sepEnd: number }> = [];
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < lineBefore.length; i++) {
    const ch = lineBefore[i];
    if (quote) {
      if (ch === quote && lineBefore[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      const beforeParen = lineBefore.slice(0, i);
      const fnMatch = beforeParen.match(/([A-Za-z_][A-Za-z0-9_]*)\s*$/);
      stack.push({
        fn: fnMatch ? fnMatch[1].toLowerCase() : '',
        argIndex: 0,
        sepEnd: i + 1,
      });
    } else if (ch === ',' && stack.length > 0) {
      const top = stack[stack.length - 1];
      top.argIndex += 1;
      top.sepEnd = i + 1;
    } else if (ch === ')' && stack.length > 0) {
      stack.pop();
    }
  }

  const activeCall = [...stack].reverse().find((c) => c.fn);
  if (activeCall) {
    const rawArg = lineBefore.slice(activeCall.sepEnd);
    const leadingSpaces = rawArg.length - rawArg.trimStart().length;
    return {
      mode: 'call',
      fnName: activeCall.fn,
      argIndex: activeCall.argIndex,
      replaceStart: lineStart + activeCall.sepEnd + leadingSpaces,
      query: rawArg.trimStart(),
    };
  }

  const condMatch = lineBefore.match(/^\s*(?:if|elif)\s+(.*)$/i);
  if (condMatch && !lineBefore.includes(':')) {
    const condText = condMatch[1];
    const tokenMatch = condText.match(/([A-Za-z0-9_."]*)$/);
    const token = tokenMatch ? tokenMatch[1] : '';
    return {
      mode: 'condition',
      replaceStart: pos - token.length,
      query: condText.trim() === '' ? '' : token,
    };
  }

  const stmtMatch = lineBefore.match(/([A-Za-z0-9_."]+)$/);
  const token = stmtMatch ? stmtMatch[1] : '';
  return {
    mode: 'statement',
    replaceStart: pos - token.length,
    query: token,
  };
}

const BASE_PY_SUGGESTIONS: AutocompleteItem[] = [
  { label: 'dmg(amount, scope)', insert: 'dmg()', detail: 'Deal fixed, range, or formula damage', cursorBack: 1 },
  { label: 'heal(amount, scope)', insert: 'heal()', detail: 'Heal HP (number, range, or formula)', cursorBack: 1 },
  { label: 'heal_sp(amount, scope)', insert: 'heal_sp()', detail: 'Restore SP / Mana (number, range, or formula)', cursorBack: 1 },
  { label: 'skip_turn(turns, scope)', insert: 'skip_turn(1, target)', detail: 'Skip target next turn(s), optional stack cost', cursorBack: 1 },
  { label: 'shield(amount, scope)', insert: 'shield()', detail: 'Grant shield (number, range, or formula)', cursorBack: 1 },
  { label: 'if <condition>:', insert: 'if :\n  ', detail: 'Conditional branch', cursorBack: 4 },
  { label: 'elif <condition>:', insert: 'elif :\n  ', detail: 'Else-if branch', cursorBack: 4 },
  { label: 'else:', insert: 'else:\n  ', detail: 'Fallback branch' },
  { label: 'if_heads:', insert: 'if_heads:\n    ', detail: 'Branch when coin lands Heads' },
  { label: 'if_tails:', insert: 'if_tails:\n    ', detail: 'Branch when coin lands Tails' },
  { label: 'has_item("...", qty)', insert: 'has_item()', detail: 'Check if party has item >= qty', cursorBack: 1 },
  { label: 'give_item("...", qty)', insert: 'give_item()', detail: 'Give item to party bag', cursorBack: 1 },
  { label: 'take_item("...", qty)', insert: 'take_item()', detail: 'Take item from party bag', cursorBack: 1 },
  { label: 'give_gold(amount)', insert: 'give_gold()', detail: 'Award Gold to the party', cursorBack: 1 },
  { label: 'take_gold(amount)', insert: 'take_gold()', detail: 'Spend/remove Gold from the party', cursorBack: 1 },
  { label: 'cure("var"|"all", scope)', insert: 'cure()', detail: 'Cleanse a status stack or "all"', cursorBack: 1 },
  { label: 'revive(hp, scope)', insert: 'revive()', detail: 'Revive fallen allies with HP', cursorBack: 1 },
  { label: 'buff("stat", delta, turns, scope)', insert: 'buff()', detail: 'Temporary stat/AC buff', cursorBack: 1 },
  { label: 'target.Burn["dmg"] += 3', insert: 'target.Burn["dmg"] += 3', detail: 'Add to local dict key' },
  { label: 'target.Burn["turns"] = 2', insert: 'target.Burn["turns"] = 2', detail: 'Set local dict key' },
  { label: 'global.Quest["stage"] += 1', insert: 'global.Quest["stage"] += 1', detail: 'Add to global dict key' },
  { label: 'add_var("global"|"local", "var", delta)', insert: 'add_var()', detail: 'Modify global or local single variable', cursorBack: 1 },
  { label: 'set_var("global"|"local", "var", value)', insert: 'set_var()', detail: 'Set global or local single variable', cursorBack: 1 },
  { label: 'deal_var("local"|"global", "var", "key", scope)', insert: 'deal_var()', detail: 'Deal damage equal to variable/dict key', cursorBack: 1 },
  { label: 'flip_coins(n, "chance"):', insert: 'flip_coins(2, "50 + Sanity * 2"):\n  if_heads:\n    dmg(5..8, target)\n  if_tails:\n    log("Tails!")', detail: 'Weighted multi-coin flip' },
  { label: 'for _ in range(2):', insert: 'for _ in range(2):\n  ', detail: 'Repeat N times' },
  { label: 'play_sound("sfx_hit")', insert: 'play_sound("sfx_hit")', detail: 'Play starter SFX or Media Pool audio', cursorBack: 2 },
  { label: 'log("...")', insert: 'log("")', detail: 'Log narrative message', cursorBack: 2 },
  ...SCOPE_SUGGESTIONS,
  { label: 'actor.hp', insert: 'actor.hp', detail: 'Actor current HP' },
  { label: 'target.hp', insert: 'target.hp', detail: 'Target current HP' },
];

function makeDefaultBlock(type: EffectBlock['type'], variableDefs: VariableDef[] = []): EffectBlock {
  switch (type) {
    case 'damage':
      return { id: nextBlockId('dmg'), type: 'damage', min: 6, max: 10, scope: 'target' };
    case 'heal':
      return { id: nextBlockId('heal'), type: 'heal', min: 5, max: 9, scope: 'self' };
    case 'heal_sp':
      return { id: nextBlockId('hsp'), type: 'heal_sp', min: 15, max: 15, scope: 'self' };
    case 'heal_mana':
      return { id: nextBlockId('mna'), type: 'heal_mana', min: 10, max: 10, scope: 'self' };
    case 'skip_turn':
      return { id: nextBlockId('skp'), type: 'skip_turn', turns: 1, scope: 'target', stackScope: 'local', stackVar: '', stackCost: 0 };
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
    case 'gold_mod':
      return { id: nextBlockId('gld'), type: 'gold_mod', op: 'give', amount: 25 };
    case 'cure':
      return { id: nextBlockId('cur'), type: 'cure', varName: 'Burn', scope: 'all_allies' };
    case 'revive':
      return { id: nextBlockId('rev'), type: 'revive', hp: 15, scope: 'all_allies' };
    case 'coin_flip':
      return {
        id: nextBlockId('coin'),
        type: 'coin_flip',
        coins: 1,
        headsChanceFormula: '50 + SP * 2',
        onHeads: [{ id: nextBlockId('dmg'), type: 'damage', min: 8, max: 12, scope: 'target' }],
        onTails: [{ id: nextBlockId('log'), type: 'log', message: 'Tails!' }],
      };
    case 'play_sound':
      return { id: nextBlockId('snd'), type: 'play_sound', soundId: 'sfx_hit', volume: 1 };
    case 'log':
      return { id: nextBlockId('log'), type: 'log', message: 'Special effect triggered!' };
    case 'dict_mod':
      return {
        id: nextBlockId('dict'),
        type: 'dict_mod',
        varScope: 'local',
        varName: 'Burn',
        dictKey: 'dmg',
        op: 'add',
        amount: 3,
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
    case 'var_apply': {
      const firstVar = variableDefs.find((v) => v.name.trim().length > 0);
      if (firstVar && firstVar.mode === 'dict') {
        const keys = Object.keys(firstVar.initialDict ?? {});
        const dictValues: Record<string, number> = {};
        for (const k of keys) dictValues[k] = 0;
        return {
          id: nextBlockId('vapp'),
          type: 'var_apply',
          varScope: firstVar.scope,
          varName: firstVar.name,
          op: 'add',
          dictValues,
          targetScope: 'target',
        };
      }
      return {
        id: nextBlockId('vapp'),
        type: 'var_apply',
        varScope: firstVar?.scope ?? 'local',
        varName: firstVar?.name ?? '',
        op: 'add',
        amount: 1,
        targetScope: 'target',
      };
    }
    case 'var':
      return {
        id: nextBlockId('var'),
        type: 'var',
        varName: '',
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
        field: 'dmg',
        targetScope: 'target',
      };
  }
}

interface BlockListEditorProps {
  blocks: EffectBlock[];
  onChange: (blocks: EffectBlock[]) => void;
  depth?: number;
  variableDefs?: VariableDef[];
}

const AddBlockSelect: React.FC<{
  label: string;
  onPick: (type: EffectBlock['type']) => void;
  style?: React.CSSProperties;
}> = ({ label, onPick, style }) => (
  <select
    value=""
    onChange={(e) => {
      const t = e.target.value as EffectBlock['type'] | '';
      if (!t) return;
      onPick(t);
    }}
    style={{ width: '100%', maxWidth: 260, fontSize: '0.82rem', padding: '5px 8px', ...style }}
  >
    <option value="">{label}</option>
    <optgroup label="Combat &amp; Status">
      <option value="damage">Damage</option>
      <option value="heal">Heal HP</option>
      <option value="shield">Shield</option>
      <option value="buff">Buff / Debuff</option>
      <option value="skip_turn">Skip Turn (Stun)</option>
    </optgroup>
    <optgroup label="Resources &amp; Items">
      <option value="heal_sp">Heal SP</option>
      <option value="heal_mana">Heal Mana</option>
      <option value="item_mod">Item (give / take)</option>
    </optgroup>
    <optgroup label="Control Flow &amp; Luck">
      <option value="if">If / Elif / Else</option>
      <option value="repeat">Repeat (Loop)</option>
      <option value="coin_flip">Coin Flip (%)</option>
    </optgroup>
    <optgroup label="Variables, Audio &amp; Log">
      <option value="var_apply">Apply Declared Var (Rules/Vars)</option>
      <option value="var">Unit Local Var (Charge, Marked)</option>
      <option value="dict_mod">Dict &#123;key: val&#125;</option>
      <option value="play_sound">Play Sound / SFX</option>
      <option value="log">Log Message</option>
    </optgroup>
  </select>
);

const BlockListEditor: React.FC<BlockListEditorProps> = ({ blocks, onChange, depth = 0, variableDefs = [] }) => {
  const [dragArmedIdx, setDragArmedIdx] = useState<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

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

  const reorder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= blocks.length || toIdx >= blocks.length) return;
    const next = [...blocks];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChange(next);
  };

  return (
    <div style={{ marginLeft: depth > 0 ? 14 : 0 }}>
      {blocks.map((block, idx) => (
        <div
          key={block.id}
          className={`block-item ${block.type}`}
          draggable={dragArmedIdx === idx}
          onDragStart={(e) => {
            if (dragArmedIdx !== idx) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            setDragIdx(idx);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
          }}
          onDragOver={(e) => {
            if (dragIdx === null) return;
            e.preventDefault();
            e.stopPropagation();
            if (dragOverIdx !== idx) setDragOverIdx(idx);
          }}
          onDrop={(e) => {
            if (dragIdx === null) return;
            e.preventDefault();
            e.stopPropagation();
            reorder(dragIdx, idx);
            setDragIdx(null);
            setDragOverIdx(null);
            setDragArmedIdx(null);
          }}
          onDragEnd={() => {
            setDragIdx(null);
            setDragOverIdx(null);
            setDragArmedIdx(null);
          }}
          style={{
            opacity: dragIdx === idx ? 0.55 : 1,
            outline: dragOverIdx === idx && dragIdx !== idx ? '2px dashed var(--gold)' : undefined,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span
                title="Drag to reorder"
                onMouseDown={() => setDragArmedIdx(idx)}
                onMouseUp={() => setDragArmedIdx(null)}
                style={{
                  cursor: 'grab',
                  display: 'inline-flex',
                  alignItems: 'center',
                  color: 'var(--muted)',
                  padding: '2px 0',
                }}
              >
                <GripVertical size={15} />
              </span>
              <span className="badge badge-purple" style={{ textTransform: 'uppercase' }}>
                {block.type}
              </span>

              {(block.type === 'damage' || block.type === 'heal' || block.type === 'heal_sp' || block.type === 'heal_mana' || block.type === 'shield') && (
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
                    <option value="lowest_hp_ally">to lowest HP ally</option>
                    <option value="lowest_sp_ally">to lowest SP ally</option>
                    <option value="lowest_mana_ally">to lowest Mana ally</option>
                  </select>
                </>
              )}

              {block.type === 'skip_turn' && (
                <>
                  <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Turns</label>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 54 }}
                    value={block.turns}
                    onChange={(e) => updateAt(idx, { ...block, turns: Math.max(1, Number(e.target.value)) })}
                  />
                  <select
                    value={block.scope}
                    onChange={(e) => updateAt(idx, { ...block, scope: e.target.value as TargetScope })}
                  >
                    <option value="target">on target</option>
                    <option value="all_enemies">on all enemies</option>
                    <option value="all_allies">on all allies</option>
                    <option value="lowest_hp_ally">on lowest HP ally</option>
                    <option value="lowest_sp_ally">on lowest SP ally</option>
                    <option value="lowest_mana_ally">on lowest Mana ally</option>
                    <option value="self">on self</option>
                  </select>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>Spend Stack:</span>
                  <select
                    value={block.stackScope ?? 'local'}
                    onChange={(e) => updateAt(idx, { ...block, stackScope: e.target.value as 'local' | 'global' })}
                  >
                    <option value="local">local</option>
                    <option value="global">global</option>
                  </select>
                  <input
                    type="text"
                    style={{ width: 84 }}
                    value={block.stackVar ?? ''}
                    onChange={(e) => updateAt(idx, { ...block, stackVar: e.target.value })}
                    placeholder="Var (optional)"
                  />
                  <label style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>Cost</label>
                  <input
                    type="number"
                    min={0}
                    style={{ width: 54 }}
                    value={block.stackCost ?? 0}
                    onChange={(e) => updateAt(idx, { ...block, stackCost: Math.max(0, Number(e.target.value)) })}
                  />
                </>
              )}

              {block.type === 'buff' && (
                <>
                  <select
                    value={block.stat}
                    onChange={(e) => updateAt(idx, { ...block, stat: e.target.value as StatKey })}
                  >
                    {(['ac', 'atk'] as StatKey[]).map((s) => (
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
                    <option value="lowest_hp_ally">lowest HP ally</option>
                    <option value="lowest_sp_ally">lowest SP ally</option>
                    <option value="lowest_mana_ally">lowest Mana ally</option>
                    <option value="all_enemies">all enemies</option>
                  </select>
                </>
              )}

              {block.type === 'play_sound' && (
                <>
                  <select
                    value={block.soundId}
                    onChange={(e) => updateAt(idx, { ...block, soundId: e.target.value })}
                  >
                    <option value="sfx_hit">Sword Hit (Starter)</option>
                    <option value="sfx_magic">Magic Cast (Starter)</option>
                    <option value="sfx_heal">Heal Chime (Starter)</option>
                    <option value="sfx_coin">Coin Flip (Starter)</option>
                    <option value="sfx_dice">Dice Roll (Starter)</option>
                    <option value="sfx_chest">Chest Open (Starter)</option>
                    <option value="sfx_door">Door Unlock (Starter)</option>
                    <option value="sfx_trap">Trap / Hurt (Starter)</option>
                    <option value="sfx_victory">Victory Fanfare (Starter)</option>
                    <option value="sfx_ambush">Ambush Alert (Starter)</option>
                  </select>
                  <input
                    type="text"
                    style={{ width: 140 }}
                    value={block.soundId}
                    onChange={(e) => updateAt(idx, { ...block, soundId: e.target.value })}
                    placeholder="or Media Pool sound name/ID"
                  />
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

              {block.type === 'var_apply' && (() => {
                const namedDefs = variableDefs.filter((v) => v.name.trim().length > 0);
                const matchedDef = namedDefs.find((v) => v.name === block.varName);
                const dictKeys = matchedDef?.mode === 'dict'
                  ? Object.keys(matchedDef.initialDict ?? {})
                  : block.dictValues
                  ? Object.keys(block.dictValues)
                  : [];
                const isDict = matchedDef ? matchedDef.mode === 'dict' : dictKeys.length > 0;
                return (
                  <>
                    {namedDefs.length > 0 ? (
                      <select
                        value={block.varName}
                        onChange={(e) => {
                          const pickedName = e.target.value;
                          const def = namedDefs.find((v) => v.name === pickedName);
                          if (def && def.mode === 'dict') {
                            const nextDict: Record<string, number> = {};
                            for (const k of Object.keys(def.initialDict ?? {})) {
                              nextDict[k] = block.dictValues?.[k] ?? 0;
                            }
                            updateAt(idx, {
                              ...block,
                              varName: pickedName,
                              varScope: def.scope,
                              dictValues: nextDict,
                              amount: undefined,
                            });
                          } else {
                            updateAt(idx, {
                              ...block,
                              varName: pickedName,
                              varScope: def?.scope ?? block.varScope,
                              dictValues: undefined,
                              amount: block.amount ?? 1,
                            });
                          }
                        }}
                        style={{ minWidth: 130 }}
                      >
                        {!matchedDef && block.varName && (
                          <option value={block.varName}>{block.varName} (custom)</option>
                        )}
                        {namedDefs.map((v) => (
                          <option key={v.id} value={v.name}>
                            {v.name} ({v.scope} • {v.mode})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span style={{ fontSize: '0.78rem', color: 'var(--crimson)' }}>
                        No variables declared in Rules/Vars tab
                      </span>
                    )}
                    <select
                      value={block.op}
                      onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'add' | 'set' })}
                    >
                      <option value="add">+=</option>
                      <option value="set">=</option>
                    </select>
                    {isDict ? (
                      dictKeys.length > 0 ? (
                        dictKeys.map((k) => (
                          <label
                            key={k}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: '0.78rem',
                              background: 'var(--surface)',
                              border: '1px solid var(--border)',
                              borderRadius: 6,
                              padding: '2px 6px',
                            }}
                          >
                            <span style={{ fontFamily: 'ui-monospace, Consolas, monospace', color: 'var(--muted)' }}>
                              {k}:
                            </span>
                            <input
                              type="number"
                              style={{ width: 52 }}
                              value={block.dictValues?.[k] ?? 0}
                              onChange={(e) =>
                                updateAt(idx, {
                                  ...block,
                                  dictValues: { ...(block.dictValues ?? {}), [k]: Number(e.target.value) },
                                })
                              }
                            />
                          </label>
                        ))
                      ) : (
                        <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>(no keys in dict)</span>
                      )
                    ) : (
                      <input
                        type="number"
                        style={{ width: 60 }}
                        value={block.amount ?? 0}
                        onChange={(e) => updateAt(idx, { ...block, amount: Number(e.target.value) })}
                      />
                    )}
                    {block.varScope === 'local' && (
                      <select
                        value={block.targetScope}
                        onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                      >
                        <option value="target">to target</option>
                        <option value="self">to self</option>
                        <option value="all_enemies">to all enemies</option>
                        <option value="all_allies">to all allies</option>
                        <option value="lowest_hp_ally">to lowest HP ally</option>
                        <option value="lowest_sp_ally">to lowest SP ally</option>
                        <option value="lowest_mana_ally">to lowest Mana ally</option>
                      </select>
                    )}
                  </>
                );
              })()}

              {block.type === 'var' && (
                <>
                  <input
                    style={{ width: 115, fontFamily: 'ui-monospace, Consolas, monospace' }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
                    placeholder="Charge / Marked"
                  />
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'add' | 'set' })}
                  >
                    <option value="add">+=</option>
                    <option value="set">=</option>
                  </select>
                  <input
                    type="number"
                    style={{ width: 58 }}
                    value={block.amount}
                    onChange={(e) => updateAt(idx, { ...block, amount: Number(e.target.value) })}
                  />
                  <select
                    value={block.targetScope}
                    onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                  >
                    <option value="self">on self</option>
                    <option value="target">on target</option>
                    <option value="all_enemies">on all enemies</option>
                    <option value="all_allies">on all allies</option>
                    <option value="lowest_hp_ally">on lowest HP ally</option>
                    <option value="lowest_sp_ally">on lowest SP ally</option>
                    <option value="lowest_mana_ally">on lowest Mana ally</option>
                  </select>
                </>
              )}

              {block.type === 'dict_mod' && (
                <>
                  <select
                    value={block.varScope}
                    onChange={(e) => updateAt(idx, { ...block, varScope: e.target.value as 'global' | 'local' })}
                  >
                    <option value="local">local</option>
                    <option value="global">global</option>
                  </select>
                  <input
                    style={{ width: 82 }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value })}
                    placeholder="Dict"
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>[&quot;</span>
                  <input
                    style={{ width: 70, fontFamily: 'ui-monospace, Consolas, monospace' }}
                    value={block.dictKey}
                    onChange={(e) => updateAt(idx, { ...block, dictKey: e.target.value })}
                    placeholder="key"
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>&quot;]</span>
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'add' | 'set' })}
                  >
                    <option value="add">+=</option>
                    <option value="set">=</option>
                  </select>
                  <input
                    type="number"
                    style={{ width: 56 }}
                    value={block.amount}
                    onChange={(e) => updateAt(idx, { ...block, amount: Number(e.target.value) })}
                  />
                  {block.varScope === 'local' && (
                    <select
                      value={block.targetScope}
                      onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                    >
                      <option value="target">on target</option>
                      <option value="self">on self</option>
                      <option value="all_enemies">on all enemies</option>
                      <option value="all_allies">on all allies</option>
                    <option value="lowest_hp_ally">on lowest HP ally</option>
                    <option value="lowest_sp_ally">on lowest SP ally</option>
                    <option value="lowest_mana_ally">on lowest Mana ally</option>
                    </select>
                  )}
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
                    <option value="lowest_hp_ally">on lowest HP ally</option>
                    <option value="lowest_sp_ally">on lowest SP ally</option>
                    <option value="lowest_mana_ally">on lowest Mana ally</option>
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
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>[&quot;</span>
                  <input
                    style={{ width: 70, fontFamily: 'ui-monospace, Consolas, monospace' }}
                    value={block.field}
                    onChange={(e) => updateAt(idx, { ...block, field: e.target.value })}
                    placeholder="key or value"
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>&quot;]</span>
                  <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>dmg</span>
                  <select
                    value={block.targetScope}
                    onChange={(e) => updateAt(idx, { ...block, targetScope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                    <option value="lowest_hp_ally">to lowest HP ally</option>
                    <option value="lowest_sp_ally">to lowest SP ally</option>
                    <option value="lowest_mana_ally">to lowest Mana ally</option>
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
              {block.type === 'gold_mod' && (
                <>
                  <select
                    value={block.op}
                    onChange={(e) => updateAt(idx, { ...block, op: e.target.value as 'give' | 'take' })}
                  >
                    <option value="give">Give Gold</option>
                    <option value="take">Take Gold</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 70 }}
                    value={block.amount}
                    onChange={(e) => updateAt(idx, { ...block, amount: Math.max(1, Number(e.target.value)) })}
                  />
                </>
              )}
              {block.type === 'cure' && (
                <>
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Cure</span>
                  <input
                    type="text"
                    style={{ width: 100 }}
                    value={block.varName}
                    onChange={(e) => updateAt(idx, { ...block, varName: e.target.value })}
                    placeholder="Var or all"
                  />
                  <select
                    value={block.scope}
                    onChange={(e) => updateAt(idx, { ...block, scope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                    <option value="lowest_hp_ally">to lowest HP ally</option>
                    <option value="lowest_sp_ally">to lowest SP ally</option>
                    <option value="lowest_mana_ally">to lowest Mana ally</option>
                  </select>
                </>
              )}
              {block.type === 'revive' && (
                <>
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Revive HP</span>
                  <input
                    type="number"
                    min={1}
                    style={{ width: 64 }}
                    value={block.hp}
                    onChange={(e) => updateAt(idx, { ...block, hp: Math.max(1, Number(e.target.value)) })}
                  />
                  <select
                    value={block.scope}
                    onChange={(e) => updateAt(idx, { ...block, scope: e.target.value as TargetScope })}
                  >
                    <option value="target">to target</option>
                    <option value="self">to self</option>
                    <option value="all_enemies">to all enemies</option>
                    <option value="all_allies">to all allies</option>
                    <option value="lowest_hp_ally">to lowest HP ally</option>
                    <option value="lowest_sp_ally">to lowest SP ally</option>
                    <option value="lowest_mana_ally">to lowest Mana ally</option>
                  </select>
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
                    placeholder="50 + SP * 2"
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
                    variableDefs={variableDefs}
              />
              <AddBlockSelect
                label="+ Add Nested Effect..."
                style={{ marginLeft: 14 }}
                onPick={(t) => updateAt(idx, { ...block, children: [...block.children, makeDefaultBlock(t, variableDefs)] })}
              />
            </div>
          )}

          {block.type === 'coin_flip' && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--emerald)', marginBottom: 4 }}>ON HEADS:</div>
              <BlockListEditor
                blocks={block.onHeads}
                onChange={(onHeads) => updateAt(idx, { ...block, onHeads })}
                depth={depth + 1}
                    variableDefs={variableDefs}
              />
              <AddBlockSelect
                label="+ Add Heads Effect..."
                style={{ marginLeft: 14, marginBottom: 8 }}
                onPick={(t) => updateAt(idx, { ...block, onHeads: [...block.onHeads, makeDefaultBlock(t, variableDefs)] })}
              />
              <div style={{ fontSize: '0.76rem', color: '#fdba74', marginBottom: 4 }}>ON TAILS:</div>
              <BlockListEditor
                blocks={block.onTails}
                onChange={(onTails) => updateAt(idx, { ...block, onTails })}
                depth={depth + 1}
                    variableDefs={variableDefs}
              />
              <AddBlockSelect
                label="+ Add Tails Effect..."
                style={{ marginLeft: 14 }}
                onPick={(t) => updateAt(idx, { ...block, onTails: [...block.onTails, makeDefaultBlock(t, variableDefs)] })}
              />
            </div>
          )}

          {block.type === 'if' && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginBottom: 4 }}>THEN:</div>
              <BlockListEditor
                blocks={block.thenBlocks}
                onChange={(thenBlocks) => updateAt(idx, { ...block, thenBlocks })}
                depth={depth + 1}
                    variableDefs={variableDefs}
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
                    variableDefs={variableDefs}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ))}

      {depth === 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <AddBlockSelect
            label="+ Add Block..."
            style={{ maxWidth: 280, fontSize: '0.84rem', padding: '6px 10px' }}
            onPick={(t) => onChange([...blocks, makeDefaultBlock(t, variableDefs)])}
          />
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
          else onChange({ kind: 'var_cmp', subject: 'target', varName: 'Burn', field: 'turns', op: '>', value: 0 });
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
          <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>[&quot;</span>
          <input
            style={{ width: 68, fontFamily: 'ui-monospace, Consolas, monospace' }}
            value={condition.field}
            onChange={(e) => onChange({ ...condition, field: e.target.value })}
            placeholder="key / value"
          />
          <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>&quot;]</span>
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
  variableDefs = [],
  itemNames = [],
}) => {
  const [mode, setMode] = useState<'blocks' | 'script'>('blocks');
  const [graphOpen, setGraphOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [scriptText, setScriptText] = useState(() => blocksToScript(blocks));
  const [errors, setErrors] = useState<string[]>([]);
  const [testOutput, setTestOutput] = useState<string[] | null>(null);
  const [cursorPos, setCursorPos] = useState<number>(0);
  const [acOpen, setAcOpen] = useState<boolean>(false);
  const [acForceOpen, setAcForceOpen] = useState<boolean>(false);
  const [acIndex, setAcIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const scriptContext = useMemo(() => analyzeScriptContext(scriptText, cursorPos), [scriptText, cursorPos]);

  const allStatementSuggestions = useMemo<AutocompleteItem[]>(() => {
    const varItems: AutocompleteItem[] = varNames.flatMap((v) => [
      { label: v, insert: v, detail: `Variable "${v}"` },
      { label: `${v}["dmg"]`, insert: `${v}["dmg"]`, detail: `Dict "${v}" key "dmg"` },
      { label: `${v}["turns"]`, insert: `${v}["turns"]`, detail: `Dict "${v}" key "turns"` },
      { label: `${v}.value`, insert: `${v}.value`, detail: `Variable "${v}" value` },
      { label: `target.${v}["dmg"] += 3`, insert: `target.${v}["dmg"] += 3`, detail: `Add to target "${v}" dict` },
      { label: `target.${v}["turns"] += 2`, insert: `target.${v}["turns"] += 2`, detail: `Add turns to target "${v}"` },
      { label: `global.${v}.value`, insert: `global.${v}.value`, detail: `Global "${v}" value` },
    ]);
    const itemSuggestions: AutocompleteItem[] = itemNames.flatMap((it) => [
      { label: `has_item("${it}", 1)`, insert: `has_item("${it}", 1)`, detail: `Check "${it}" in bag` },
      { label: `give_item("${it}", 1)`, insert: `give_item("${it}", 1)`, detail: `Give "${it}"` },
      { label: `take_item("${it}", 1)`, insert: `take_item("${it}", 1)`, detail: `Take "${it}"` },
    ]);
    return [...varItems, ...itemSuggestions, ...BASE_PY_SUGGESTIONS];
  }, [varNames, itemNames]);

  const contextPool = useMemo<AutocompleteItem[]>(() => {
    const varQuoted: AutocompleteItem[] = (varNames.length > 0 ? varNames : ['Burn', 'Charge', 'Doom']).map((v) => ({
      label: `"${v}"`,
      insert: `"${v}"`,
      detail: `Variable "${v}"`,
    }));
    const itemQuoted: AutocompleteItem[] = (itemNames.length > 0 ? itemNames : ['Sunstone Shard', 'Crimson Vitality Vial']).map((it) => ({
      label: `"${it}"`,
      insert: `"${it}"`,
      detail: `Item "${it}"`,
    }));
    const varExprs: AutocompleteItem[] = varNames.flatMap((v) => [
      { label: `${v}["dmg"]`, insert: `${v}["dmg"]`, detail: `${v}["dmg"]` },
      { label: `${v}["turns"]`, insert: `${v}["turns"]`, detail: `${v}["turns"]` },
      { label: `${v}.value`, insert: `${v}.value`, detail: `${v} value` },
      { label: `10 * ${v}["dmg"]`, insert: `10 * ${v}["dmg"]`, detail: `Formula using ${v}` },
    ]);

    if (scriptContext.mode === 'call' && scriptContext.fnName) {
      const fn = scriptContext.fnName;
      const arg = scriptContext.argIndex ?? 0;
      if (fn === 'dmg' || fn === 'deal' || fn === 'heal' || fn === 'shield') {
        if (arg === 0) {
          return [
            { label: '5..8', insert: '5..8', detail: 'Random range (min..max)' },
            { label: '10', insert: '10', detail: 'Fixed amount' },
            { label: '10 * Burn["dmg"]', insert: '10 * Burn["dmg"]', detail: 'Formula expression' },
            ...varExprs,
          ];
        }
        if (arg === 1) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'buff') {
        if (arg === 0) return STAT_SUGGESTIONS;
        if (arg === 1) {
          return [
            { label: '+2', insert: '+2', detail: 'Increase stat by 2' },
            { label: '+3', insert: '+3', detail: 'Increase stat by 3' },
            { label: '-2', insert: '-2', detail: 'Reduce stat by 2' },
          ];
        }
        if (arg === 2) {
          return [
            { label: '1', insert: '1', detail: '1 turn' },
            { label: '2', insert: '2', detail: '2 turns' },
            { label: '3', insert: '3', detail: '3 turns' },
          ];
        }
        if (arg === 3) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'add_var' || fn === 'set_var') {
        if (arg === 0) {
          return [
            { label: '"global"', insert: '"global"', detail: 'Shared scenario variable' },
            { label: '"local"', insert: '"local"', detail: 'Combatant-local variable' },
          ];
        }
        if (arg === 1) return varQuoted;
        if (arg === 2) {
          return [
            { label: '1', insert: '1', detail: 'Amount +1' },
            { label: '-1', insert: '-1', detail: 'Amount -1' },
            { label: '0', insert: '0', detail: 'Zero' },
          ];
        }
        if (arg === 3) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'deal_var') {
        if (arg === 0) {
          return [
            { label: '"local"', insert: '"local"', detail: 'Combatant-local variable' },
            { label: '"global"', insert: '"global"', detail: 'Shared scenario variable' },
          ];
        }
        if (arg === 1) return varQuoted;
        if (arg === 2) {
          return [
            { label: '"dmg"', insert: '"dmg"', detail: 'Use dict "dmg" key' },
            { label: '"turns"', insert: '"turns"', detail: 'Use dict "turns" key' },
            { label: '"value"', insert: '"value"', detail: 'Use numeric value' },
          ];
        }
        if (arg === 3) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'has_item' || fn === 'give_item' || fn === 'take_item') {
        if (arg === 0) return itemQuoted;
        if (arg === 1) {
          return [
            { label: '1', insert: '1', detail: 'Quantity 1' },
            { label: '2', insert: '2', detail: 'Quantity 2' },
            { label: '5', insert: '5', detail: 'Quantity 5' },
          ];
        }
        return [];
      }
      if (fn === 'give_gold' || fn === 'take_gold') {
        if (arg === 0) {
          return [
            { label: '10', insert: '10', detail: '10 Gold' },
            { label: '25', insert: '25', detail: '25 Gold' },
            { label: '50', insert: '50', detail: '50 Gold' },
          ];
        }
        return [];
      }
      if (fn === 'cure') {
        if (arg === 0) {
          return [{ label: '"all"', insert: '"all"', detail: 'Cleanse all status stacks' }, ...varQuoted];
        }
        if (arg === 1) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'revive') {
        if (arg === 0) {
          return [
            { label: '10', insert: '10', detail: 'Revive with 10 HP' },
            { label: '15', insert: '15', detail: 'Revive with 15 HP' },
            { label: '25', insert: '25', detail: 'Revive with 25 HP' },
          ];
        }
        if (arg === 1) return SCOPE_SUGGESTIONS;
        return [];
      }
      if (fn === 'flip_coins') {
        if (arg === 0) {
          return [
            { label: '1', insert: '1', detail: '1 coin' },
            { label: '2', insert: '2', detail: '2 coins' },
            { label: '3', insert: '3', detail: '3 coins' },
          ];
        }
        if (arg === 1) {
          return [
            { label: '"50"', insert: '"50"', detail: '50% Heads chance' },
            { label: '"50 + SP * 2"', insert: '"50 + SP * 2"', detail: 'Sanity-scaled Heads chance' },
            { label: '"75"', insert: '"75"', detail: '75% Heads chance' },
          ];
        }
        return [];
      }
      if (fn === 'log' && arg === 0) {
        return [
          { label: '"Effect triggered!"', insert: '"Effect triggered!"', detail: 'Combat log message' },
          { label: '"Critical hit!"', insert: '"Critical hit!"', detail: 'Combat log message' },
        ];
      }
      return [];
    }

    if (scriptContext.mode === 'condition') {
      const condVars: AutocompleteItem[] = varNames.flatMap((v) => [
        { label: `target.${v}["turns"] > 0`, insert: `target.${v}["turns"] > 0`, detail: `Target ${v}["turns"] > 0` },
        { label: `target.${v}["dmg"] >= 3`, insert: `target.${v}["dmg"] >= 3`, detail: `Target ${v}["dmg"] >= 3` },
        { label: `global.${v}.value >= 1`, insert: `global.${v}.value >= 1`, detail: `Global ${v} >= 1` },
      ]);
      const condItems: AutocompleteItem[] = itemNames.map((it) => ({
        label: `has_item("${it}", 1)`,
        insert: `has_item("${it}", 1)`,
        detail: `Party has "${it}"`,
      }));
      return [
        { label: 'target.hp < 50%', insert: 'target.hp < 50%', detail: 'Target below 50% HP' },
        { label: 'actor.hp < 50%', insert: 'actor.hp < 50%', detail: 'Actor below 50% HP' },
        { label: 'target.hp > 50%', insert: 'target.hp > 50%', detail: 'Target above 50% HP' },
        { label: 'coin == "Heads"', insert: 'coin == "Heads"', detail: 'Single coin flip is Heads' },
        { label: 'd20 >= 12', insert: 'd20 >= 12', detail: 'Roll d20 >= 12' },
        ...condItems,
        ...condVars,
      ];
    }

    return allStatementSuggestions;
  }, [scriptContext, varNames, itemNames, allStatementSuggestions]);

  const filteredSuggestions = useMemo(() => {
    if (!acOpen) return [];
    const q = scriptContext.query.trim().toLowerCase();
    if (!q) {
      if (scriptContext.mode === 'call' || scriptContext.mode === 'condition' || acForceOpen) {
        return contextPool.slice(0, 8);
      }
      return [];
    }
    const cleanQ = q.replace(/^["']/, '');
    const prefixMatches = contextPool.filter((s) => {
      const lbl = s.label.toLowerCase();
      return lbl.startsWith(q) || lbl.replace(/^["']/, '').startsWith(cleanQ);
    });
    const containsMatches = contextPool.filter((s) => {
      const lbl = s.label.toLowerCase();
      const ins = s.insert.toLowerCase();
      return !prefixMatches.includes(s) && (lbl.includes(q) || ins.includes(q) || lbl.includes(cleanQ));
    });
    return [...prefixMatches, ...containsMatches].slice(0, 8);
  }, [acOpen, acForceOpen, scriptContext, contextPool]);

  const activeSignatureHint = useMemo(() => {
    if (scriptContext.mode !== 'call' || !scriptContext.fnName) return null;
    const params = FN_SIGNATURES[scriptContext.fnName];
    if (!params) return null;
    return {
      fn: scriptContext.fnName,
      params,
      argIndex: scriptContext.argIndex ?? 0,
    };
  }, [scriptContext]);

  const applySuggestion = (item: AutocompleteItem) => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart ?? scriptText.length;
    const before = scriptText.slice(0, scriptContext.replaceStart);
    const after = scriptText.slice(pos);
    const nextVal = before + item.insert + after;
    const nextCursor = before.length + item.insert.length - (item.cursorBack ?? 0);
    handleScriptChange(nextVal);
    setCursorPos(nextCursor);
    setAcIndex(0);
    setAcForceOpen(false);
    // Keep popup open if we just placed the cursor inside fn(|)
    const nextCtx = analyzeScriptContext(nextVal, nextCursor);
    setAcOpen(Boolean(item.cursorBack) && (nextCtx.mode === 'call' || nextCtx.mode === 'condition'));
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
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
          <BlockListEditor blocks={blocks} onChange={onChange} variableDefs={variableDefs} />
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
            onClick={(e) => {
              const pos = e.currentTarget.selectionStart ?? 0;
              setCursorPos(pos);
              const ctx = analyzeScriptContext(scriptText, pos);
              setAcOpen(ctx.mode === 'call' || ctx.mode === 'condition');
              setAcForceOpen(false);
              setAcIndex(0);
            }}
            onBlur={() => {
              setAcOpen(false);
              setAcForceOpen(false);
            }}
            onChange={(e) => {
              const val = e.target.value;
              const pos = e.target.selectionStart ?? val.length;
              handleScriptChange(val);
              setCursorPos(pos);
              const ctx = analyzeScriptContext(val, pos);
              setAcOpen(ctx.mode === 'call' || ctx.mode === 'condition' || ctx.query.length > 0);
              setAcForceOpen(false);
              setAcIndex(0);
            }}
            onKeyDown={(e) => {
              const el = e.currentTarget;
              const start = el.selectionStart ?? 0;
              const end = el.selectionEnd ?? start;

              // Ctrl+Space: force open autocomplete
              if (e.ctrlKey && e.code === 'Space') {
                e.preventDefault();
                setCursorPos(start);
                setAcOpen(true);
                setAcForceOpen(true);
                setAcIndex(0);
                return;
              }

              // Autocomplete navigation & acceptance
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
                  e.preventDefault();
                  setAcOpen(false);
                  setAcForceOpen(false);
                  return;
                }
              }

              // VS Code QoL: Auto-close (, ", ' and wrap selection
              const pairs: Record<string, string> = { '(': ')', '"': '"', "'": "'" };
              if (pairs[e.key] && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const closeChar = pairs[e.key];
                const nextChar = scriptText[end] ?? '';
                // Skip over existing closing quote if typing same quote with no selection
                if ((e.key === '"' || e.key === "'") && start === end && nextChar === e.key) {
                  e.preventDefault();
                  const nextPos = start + 1;
                  setCursorPos(nextPos);
                  setTimeout(() => el.setSelectionRange(nextPos, nextPos), 0);
                  return;
                }
                // Auto-close when wrapping selection or when next char is whitespace/closing/end
                if (start !== end || nextChar === '' || /[\s),:]/.test(nextChar)) {
                  e.preventDefault();
                  const selected = scriptText.slice(start, end);
                  const nextVal = scriptText.slice(0, start) + e.key + selected + closeChar + scriptText.slice(end);
                  const nextCursor = start + 1 + selected.length;
                  handleScriptChange(nextVal);
                  setCursorPos(nextCursor);
                  const ctx = analyzeScriptContext(nextVal, nextCursor);
                  setAcOpen(ctx.mode === 'call' || ctx.mode === 'condition');
                  setAcIndex(0);
                  setTimeout(() => el.setSelectionRange(start + 1, nextCursor), 0);
                  return;
                }
              }

              // VS Code QoL: Skip over closing )
              if (e.key === ')' && start === end && scriptText[start] === ')') {
                e.preventDefault();
                const nextPos = start + 1;
                setCursorPos(nextPos);
                const ctx = analyzeScriptContext(scriptText, nextPos);
                setAcOpen(ctx.mode === 'call' || ctx.mode === 'condition');
                setTimeout(() => el.setSelectionRange(nextPos, nextPos), 0);
                return;
              }

              // VS Code QoL: Backspace removes empty (), "", '' pair
              if (e.key === 'Backspace' && start === end && start > 0) {
                const prevChar = scriptText[start - 1];
                const nextChar = scriptText[start] ?? '';
                if (
                  (prevChar === '(' && nextChar === ')') ||
                  (prevChar === '"' && nextChar === '"') ||
                  (prevChar === "'" && nextChar === "'")
                ) {
                  e.preventDefault();
                  const nextVal = scriptText.slice(0, start - 1) + scriptText.slice(start + 1);
                  const nextCursor = start - 1;
                  handleScriptChange(nextVal);
                  setCursorPos(nextCursor);
                  setTimeout(() => el.setSelectionRange(nextCursor, nextCursor), 0);
                  return;
                }
              }

              // VS Code QoL: Smart Enter (preserve indent, +2 after ':')
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                const lineStart = scriptText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
                const currentLineBefore = scriptText.slice(lineStart, start);
                const indentMatch = currentLineBefore.match(/^(\s*)/);
                const baseIndent = indentMatch ? indentMatch[1] : '';
                const extraIndent = currentLineBefore.trimEnd().endsWith(':') ? '  ' : '';
                const insertText = '\n' + baseIndent + extraIndent;
                const nextVal = scriptText.slice(0, start) + insertText + scriptText.slice(end);
                const nextCursor = start + insertText.length;
                handleScriptChange(nextVal);
                setCursorPos(nextCursor);
                setAcOpen(false);
                setAcForceOpen(false);
                setTimeout(() => el.setSelectionRange(nextCursor, nextCursor), 0);
                return;
              }

              // Tab inserts 2 spaces when dropdown is closed
              if (e.key === 'Tab') {
                e.preventDefault();
                const nextVal = scriptText.slice(0, start) + '  ' + scriptText.slice(end);
                const nextCursor = start + 2;
                handleScriptChange(nextVal);
                setCursorPos(nextCursor);
                setTimeout(() => el.setSelectionRange(nextCursor, nextCursor), 0);
              }
            }}
            onKeyUp={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                const pos = e.currentTarget.selectionStart ?? 0;
                setCursorPos(pos);
                const ctx = analyzeScriptContext(scriptText, pos);
                setAcOpen(ctx.mode === 'call' || ctx.mode === 'condition');
                setAcIndex(0);
              }
            }}
            placeholder={'# Python-style Script\nif has_item("Key", 1):\n  log("Unlocked!")\nelif target.hp < 50%:\n  dmg("Burn * 10", target)\nelse:\n  dmg(6..10, target)'}
          />

          {(filteredSuggestions.length > 0 || activeSignatureHint) && acOpen && (
            <div
              style={{
                position: 'absolute',
                left: 8,
                top: '100%',
                zIndex: 40,
                width: 'min(440px, 100%)',
                background: '#1c2128',
                border: '1px solid var(--gold)',
                borderRadius: 8,
                boxShadow: '0 10px 26px rgba(0,0,0,0.65)',
                overflow: 'hidden',
              }}
            >
              {activeSignatureHint && (
                <div
                  style={{
                    padding: '5px 10px',
                    background: '#14181e',
                    borderBottom: '1px solid var(--border)',
                    fontSize: '0.74rem',
                    fontFamily: 'ui-monospace, Consolas, monospace',
                    color: 'var(--muted)',
                  }}
                >
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>{activeSignatureHint.fn}(</span>
                  {activeSignatureHint.params.map((p, i) => (
                    <span key={p}>
                      {i > 0 && ', '}
                      <span
                        style={{
                          color: i === activeSignatureHint.argIndex ? 'var(--gold)' : 'var(--muted)',
                          fontWeight: i === activeSignatureHint.argIndex ? 700 : 400,
                          textDecoration: i === activeSignatureHint.argIndex ? 'underline' : 'none',
                        }}
                      >
                        {p}
                      </span>
                    </span>
                  ))}
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>)</span>
                </div>
              )}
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
            Python syntax: <code>dmg(10, self)</code> | <code>dmg(10 * Burn[&quot;dmg&quot;], target)</code> | <code>target.Burn[&quot;dmg&quot;] += 3</code> | <code>has_item(&quot;Key&quot;, 1)</code> | <code>if ...:</code>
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
