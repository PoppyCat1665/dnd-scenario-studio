import type {
  CompareOp,
  ConditionExpr,
  EffectBlock,
  StatKey,
  TargetScope,
  VarField,
  VarSubject,
} from '../types/scenario';
import { validateFormula } from './formula';

let blockCounter = 0;
export function nextBlockId(prefix = 'blk'): string {
  blockCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${blockCounter}`;
}

function formatScope(scope: TargetScope): string {
  return scope;
}

const BUILTIN_SCOPES = new Set([
  'target',
  'self',
  'all_monsters',
  'all_heroes',
  'ran_monster',
  'ran_hero',
  'ran_all',
]);

export function parseScope(raw: string, definedTargetVars?: Set<string>): TargetScope | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  const norm = trimmed.toLowerCase().replace(/\s+/g, '_');
  if (norm === 'all_enemy' || norm === 'all_enemies' || norm === 'all_monster' || norm === 'all_monsters') {
    return 'all_monsters';
  }
  if (norm === 'all_ally' || norm === 'all_allies' || norm === 'all_hero' || norm === 'all_heroes') {
    return 'all_heroes';
  }
  if (
    norm === 'ran_monster' ||
    norm === 'ran_monsters' ||
    norm === 'random_monster' ||
    norm === 'random_monsters' ||
    norm === 'ran_enemy' ||
    norm === 'ran_enemies' ||
    norm === 'random_enemy'
  ) {
    return 'ran_monster';
  }
  if (
    norm === 'ran_hero' ||
    norm === 'ran_heroes' ||
    norm === 'random_hero' ||
    norm === 'random_heroes' ||
    norm === 'ran_ally' ||
    norm === 'ran_allies' ||
    norm === 'random_ally'
  ) {
    return 'ran_hero';
  }
  if (norm === 'ran_all' || norm === 'random_all') {
    return 'ran_all';
  }
  if (BUILTIN_SCOPES.has(norm)) {
    return norm as TargetScope;
  }
  if (definedTargetVars && definedTargetVars.has(trimmed)) {
    return trimmed;
  }
  return null;
}

export function collectTargetVarNames(blocks: EffectBlock[]): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const walk = (list: EffectBlock[]) => {
    for (const b of list) {
      if (b.type === 'target_var' && b.varName && !seen.has(b.varName)) {
        seen.add(b.varName);
        names.push(b.varName);
      } else if (b.type === 'repeat') {
        walk(b.children);
      } else if (b.type === 'if') {
        walk(b.thenBlocks);
        for (const el of b.elifBranches ?? []) walk(el.blocks);
        walk(b.elseBlocks);
      } else if (b.type === 'coin_flip') {
        walk(b.onHeads);
        walk(b.onTails);
      }
    }
  };
  walk(blocks);
  return names;
}

function normalizeUnitSubject(raw: string): string {
  const low = raw.toLowerCase();
  if (low === 'actor' || low === 'self') return 'actor';
  if (low === 'target') return 'target';
  return raw;
}

export function formatCondition(cond: ConditionExpr): string {
  switch (cond.kind) {
    case 'hp_below_pct':
      return `${cond.subject}.hp < ${cond.percent}%`;
    case 'hp_above_pct':
      return `${cond.subject}.hp > ${cond.percent}%`;
    case 'is_hero':
      return `IsHero(${cond.subject})`;
    case 'is_monster':
      return `IsMonster(${cond.subject})`;
    case 'coin_toss':
      return `coin == "${cond.expected}"`;
    case 'dice_gte':
      return `d${cond.sides} >= ${cond.threshold}`;
    case 'var_cmp':
      return cond.field === 'value'
        ? `${cond.subject}.${cond.varName}.value ${cond.op} ${cond.value}`
        : `${cond.subject}.${cond.varName}["${cond.field}"] ${cond.op} ${cond.value}`;
    case 'has_item':
      return `has_item("${cond.itemName.replace(/"/g, '\\"')}", ${cond.minQty})`;
  }
}

export function parseCondition(raw: string, definedTargetVars?: Set<string>): ConditionExpr | null {
  const s = raw.trim();
  const isValidUnitSubj = (subj: string) => {
    const low = subj.toLowerCase();
    return low === 'actor' || low === 'self' || low === 'target' || Boolean(definedTargetVars?.has(subj));
  };

  let m = s.match(/^IsHero(?:\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\))?$/i);
  if (m) {
    const rawSubj = m[1] ?? 'target';
    if (!isValidUnitSubj(rawSubj)) return null;
    return { kind: 'is_hero', subject: normalizeUnitSubject(rawSubj) };
  }
  m = s.match(/^IsMonster(?:\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\))?$/i);
  if (m) {
    const rawSubj = m[1] ?? 'target';
    if (!isValidUnitSubj(rawSubj)) return null;
    return { kind: 'is_monster', subject: normalizeUnitSubject(rawSubj) };
  }
  m = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\.hp\s*<\s*(\d+)%?$/i);
  if (m && isValidUnitSubj(m[1])) {
    return {
      kind: 'hp_below_pct',
      subject: normalizeUnitSubject(m[1]),
      percent: Number(m[2]),
    };
  }
  m = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\.hp\s*>\s*(\d+)%?$/i);
  if (m && isValidUnitSubj(m[1])) {
    return {
      kind: 'hp_above_pct',
      subject: normalizeUnitSubject(m[1]),
      percent: Number(m[2]),
    };
  }
  m = s.match(/^coin\s*==\s*["']?(heads|tails)["']?$/i);
  if (m) {
    return {
      kind: 'coin_toss',
      expected: m[1].toLowerCase() === 'heads' ? 'Heads' : 'Tails',
    };
  }
  m = s.match(/^d(\d+)\s*>=\s*(\d+)$/i);
  if (m) {
    return {
      kind: 'dice_gte',
      sides: Number(m[1]),
      threshold: Number(m[2]),
    };
  }
  m = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]+)\[["']([A-Za-z0-9_]+)["']\]\s*(>=|<=|==|>|<)\s*(-?\d+)$/i);
  if (m && (m[1].toLowerCase() === 'global' || isValidUnitSubj(m[1]))) {
    const subj = m[1].toLowerCase() === 'global' ? 'global' : normalizeUnitSubject(m[1]);
    return {
      kind: 'var_cmp',
      subject: subj as VarSubject,
      varName: m[2],
      field: m[3] as VarField,
      op: m[4] as CompareOp,
      value: Number(m[5]),
    };
  }
  m = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*(>=|<=|==|>|<)\s*(-?\d+)$/i);
  if (m && (m[1].toLowerCase() === 'global' || isValidUnitSubj(m[1]))) {
    const subj = m[1].toLowerCase() === 'global' ? 'global' : normalizeUnitSubject(m[1]);
    return {
      kind: 'var_cmp',
      subject: subj as VarSubject,
      varName: m[2],
      field: m[3] as VarField,
      op: m[4] as CompareOp,
      value: Number(m[5]),
    };
  }
  // Python-style: has_item("Key", 1) or old: has_item "Key" >= 1
  m = s.match(/^has_item\(\s*["'](.*?)["'](?:\s*,\s*(\d+))?\s*\)$/i);
  if (m) {
    return {
      kind: 'has_item',
      itemName: m[1].replace(/\\"/g, '"'),
      minQty: m[2] ? Math.max(1, Number(m[2])) : 1,
    };
  }
  m = s.match(/^has_item\s+"(.*?)"(?:\s*>=\s*(\d+))?$/i);
  if (m) {
    return {
      kind: 'has_item',
      itemName: m[1].replace(/\\"/g, '"'),
      minQty: m[2] ? Math.max(1, Number(m[2])) : 1,
    };
  }
  return null;
}

export function blocksToScript(blocks: EffectBlock[], indent = 0): string {
  const pad = '  '.repeat(indent);
  const lines: string[] = [];

  for (const b of blocks) {
    switch (b.type) {
      case 'target_var':
        lines.push(`${pad}var ${b.varName} = ${formatScope(b.scope)}`);
        break;
      case 'damage':
        lines.push(
          b.formula
            ? `${pad}dmg(${b.formula}, ${formatScope(b.scope)})`
            : b.min === b.max
            ? `${pad}dmg(${b.min}, ${formatScope(b.scope)})`
            : `${pad}dmg(${b.min}..${b.max}, ${formatScope(b.scope)})`
        );
        break;
      case 'heal':
        lines.push(
          b.formula
            ? `${pad}heal(${b.formula}, ${formatScope(b.scope)})`
            : b.min === b.max
            ? `${pad}heal(${b.min}, ${formatScope(b.scope)})`
            : `${pad}heal(${b.min}..${b.max}, ${formatScope(b.scope)})`
        );
        break;
      case 'heal_sp':
        lines.push(
          b.formula
            ? `${pad}heal_sp(${b.formula}, ${formatScope(b.scope)})`
            : b.min === b.max
            ? `${pad}heal_sp(${b.min}, ${formatScope(b.scope)})`
            : `${pad}heal_sp(${b.min}..${b.max}, ${formatScope(b.scope)})`
        );
        break;
      case 'heal_mana':
        lines.push(
          b.formula
            ? `${pad}heal_mana(${b.formula}, ${formatScope(b.scope)})`
            : b.min === b.max
            ? `${pad}heal_mana(${b.min}, ${formatScope(b.scope)})`
            : `${pad}heal_mana(${b.min}..${b.max}, ${formatScope(b.scope)})`
        );
        break;
      case 'skip_turn':
        lines.push(
          b.stackVar && (b.stackCost ?? 0) > 0
            ? `${pad}skip_turn(${b.turns}, ${formatScope(b.scope)}, "${b.stackScope ?? 'local'}", "${b.stackVar}", ${b.stackCost})`
            : `${pad}skip_turn(${b.turns}, ${formatScope(b.scope)})`
        );
        break;
      case 'shield':
        lines.push(
          b.formula
            ? `${pad}shield(${b.formula}, ${formatScope(b.scope)})`
            : b.min === b.max
            ? `${pad}shield(${b.min}, ${formatScope(b.scope)})`
            : `${pad}shield(${b.min}..${b.max}, ${formatScope(b.scope)})`
        );
        break;
      case 'buff': {
        const sign = b.amount >= 0 ? `+${b.amount}` : `${b.amount}`;
        lines.push(`${pad}buff("${b.stat}", ${sign}, ${b.turns}, ${formatScope(b.scope)})`);
        break;
      }
      case 'var_mod':
        if (b.varScope === 'global') {
          lines.push(
            b.op === 'add'
              ? `${pad}add_var("global", "${b.varName}", ${b.amount})`
              : `${pad}set_var("global", "${b.varName}", ${b.amount})`
          );
        } else {
          lines.push(
            b.op === 'add'
              ? `${pad}add_var("local", "${b.varName}", ${b.amount}, ${formatScope(b.targetScope)})`
              : `${pad}set_var("local", "${b.varName}", ${b.amount}, ${formatScope(b.targetScope)})`
          );
        }
        break;
      case 'dict_mod': {
        const assignOp = b.op === 'add' ? '+=' : '=';
        if (b.varScope === 'global') {
          lines.push(`${pad}global.${b.varName}["${b.dictKey}"] ${assignOp} ${b.amount}`);
        } else {
          lines.push(`${pad}${formatScope(b.targetScope)}.${b.varName}["${b.dictKey}"] ${assignOp} ${b.amount}`);
        }
        break;
      }
      case 'var_damage':
        lines.push(
          `${pad}deal_var("${b.varScope}", "${b.varName}", "${b.field}", ${formatScope(b.targetScope)})`
        );
        break;
      case 'item_mod':
        lines.push(`${pad}${b.op}_item("${b.itemName.replace(/"/g, '\\"')}", ${b.quantity})`);
        break;
      case 'gold_mod':
        lines.push(`${pad}${b.op}_gold(${b.amount})`);
        break;
      case 'cure':
        lines.push(`${pad}cure("${b.varName.replace(/"/g, '\\"')}", ${formatScope(b.scope)})`);
        break;
      case 'revive':
        lines.push(`${pad}revive(${b.hp}, ${formatScope(b.scope)})`);
        break;
      case 'coin_flip':
        lines.push(`${pad}flip_coins(${b.coins}, "${b.headsChanceFormula}"):`);
        if (b.onHeads.length > 0) {
          lines.push(`${pad}  if_heads:`);
          lines.push(blocksToScript(b.onHeads, indent + 2));
        }
        if (b.onTails.length > 0) {
          lines.push(`${pad}  if_tails:`);
          lines.push(blocksToScript(b.onTails, indent + 2));
        }
        break;
      case 'play_sound':
        lines.push(`${pad}play_sound("${b.soundId.replace(/"/g, '\\"')}")`);
        break;
      case 'log':
        lines.push(`${pad}log("${b.message.replace(/"/g, '\\"')}")`);
        break;
      case 'repeat':
        lines.push(`${pad}for _ in range(${b.times}):`);
        if (b.children.length > 0) {
          lines.push(blocksToScript(b.children, indent + 1));
        } else {
          lines.push(`${pad}  pass`);
        }
        break;
      case 'if':
        lines.push(`${pad}if ${formatCondition(b.condition)}:`);
        if (b.thenBlocks.length > 0) {
          lines.push(blocksToScript(b.thenBlocks, indent + 1));
        } else {
          lines.push(`${pad}  pass`);
        }
        for (const el of b.elifBranches ?? []) {
          lines.push(`${pad}elif ${formatCondition(el.condition)}:`);
          if (el.blocks.length > 0) {
            lines.push(blocksToScript(el.blocks, indent + 1));
          } else {
            lines.push(`${pad}  pass`);
          }
        }
        if (b.elseBlocks.length > 0) {
          lines.push(`${pad}else:`);
          lines.push(blocksToScript(b.elseBlocks, indent + 1));
        }
        break;
    }
  }

  return lines.join('\n');
}

interface PyFrame {
  indent: number;
  kind: 'root' | 'repeat' | 'if' | 'coin_root' | 'coin_heads' | 'coin_tails';
  blocks: EffectBlock[];
  node?: EffectBlock;
}

const VALID_STATS: StatKey[] = ['ac', 'atk'];

export function scriptToBlocks(script: string): { blocks: EffectBlock[]; errors: string[] } {
  const lines = script.split(/\r?\n/);
  const errors: string[] = [];
  const root: EffectBlock[] = [];
  const stack: PyFrame[] = [{ indent: -1, kind: 'root', blocks: root }];
  const definedTargetVars = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed === 'pass') continue;

    const indent = rawLine.search(/\S/);

    // Pop frames with indent >= current indent (unless this is elif/else at the same indent as its matching if)
    const isElifOrElse = /^(?:elif\s+.+|else)\s*:$/i.test(trimmed);
    while (stack.length > 1) {
      const top = stack[stack.length - 1];
      if (isElifOrElse && top.indent === indent && top.kind === 'if') {
        break;
      }
      if (indent <= top.indent) {
        stack.pop();
      } else {
        break;
      }
    }

    const top = stack[stack.length - 1];

    // var Target1 = ran_monster
    let m = trimmed.match(/^var\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Za-z0-9_]+)$/i);
    if (m) {
      const varName = m[1];
      const scope = parseScope(m[2], definedTargetVars);
      if (!scope) {
        errors.push(
          `Line ${lineNum}: Unknown target scope "${m[2]}". Use ran_monster, ran_hero, ran_all, target, self, all_monsters, or all_heroes.`
        );
        continue;
      }
      definedTargetVars.add(varName);
      top.blocks.push({
        id: nextBlockId('tvar'),
        type: 'target_var',
        varName,
        scope,
      });
      continue;
    }

    // elif <cond>:
    m = trimmed.match(/^elif\s+(.+?)\s*:$/i);
    if (m) {
      if (top.kind !== 'if' || top.node?.type !== 'if') {
        errors.push(`Line ${lineNum}: "elif" must align with a preceding "if" statement.`);
        continue;
      }
      const cond = parseCondition(m[1], definedTargetVars);
      if (!cond) {
        errors.push(`Line ${lineNum}: Invalid elif condition "${m[1]}".`);
        continue;
      }
      top.node.elifBranches = top.node.elifBranches ?? [];
      const branch = { id: nextBlockId('elif'), condition: cond, blocks: [] as EffectBlock[] };
      top.node.elifBranches.push(branch);
      top.blocks = branch.blocks;
      continue;
    }

    // else:
    if (/^else\s*:$/i.test(trimmed)) {
      if (top.kind !== 'if' || top.node?.type !== 'if') {
        errors.push(`Line ${lineNum}: "else:" must align with a preceding "if" statement.`);
        continue;
      }
      top.blocks = top.node.elseBlocks;
      continue;
    }

    // flip_coins(N, "formula"):
    m = trimmed.match(/^flip_coins\(\s*(\d+)\s*,\s*["'](.+?)["']\s*\)\s*:$/i);
    if (m) {
      const fErr = validateFormula(m[2]);
      if (fErr) {
        errors.push(`Line ${lineNum}: Invalid coin chance formula "${m[2]}" (${fErr}).`);
        continue;
      }
      const node: EffectBlock = {
        id: nextBlockId('coin'),
        type: 'coin_flip',
        coins: Math.max(1, Math.min(10, Number(m[1]))),
        headsChanceFormula: m[2].trim(),
        onHeads: [],
        onTails: [],
      };
      top.blocks.push(node);
      stack.push({ indent, kind: 'coin_root', blocks: [], node });
      continue;
    }

    if (top.kind === 'coin_root' && top.node?.type === 'coin_flip') {
      if (/^if_heads\s*:$/i.test(trimmed)) {
        stack.push({ indent, kind: 'coin_heads', blocks: top.node.onHeads, node: top.node });
        continue;
      }
      if (/^if_tails\s*:$/i.test(trimmed)) {
        stack.push({ indent, kind: 'coin_tails', blocks: top.node.onTails, node: top.node });
        continue;
      }
    }

    // for _ in range(N):
    m = trimmed.match(/^for\s+\w+\s+in\s+range\(\s*(\d+)\s*\)\s*:$/i);
    if (m) {
      const times = Math.max(1, Math.min(10, Number(m[1])));
      const node: EffectBlock = { id: nextBlockId('rep'), type: 'repeat', times, children: [] };
      top.blocks.push(node);
      stack.push({ indent, kind: 'repeat', blocks: node.children, node });
      continue;
    }

    // if <cond>:
    m = trimmed.match(/^if\s+(.+?)\s*:$/i);
    if (m) {
      const cond = parseCondition(m[1], definedTargetVars);
      if (!cond) {
        errors.push(
          `Line ${lineNum}: Invalid condition "${m[1]}". Try IsHero(target), IsMonster(target), target.hp < 50%, has_item("Key", 1), or target.Burn["turns"] > 0.`
        );
        continue;
      }
      const node: EffectBlock = {
        id: nextBlockId('if'),
        type: 'if',
        condition: cond,
        thenBlocks: [],
        elifBranches: [],
        elseBlocks: [],
      };
      top.blocks.push(node);
      stack.push({ indent, kind: 'if', blocks: node.thenBlocks, node });
      continue;
    }

    // Unified dmg(expr, scope) / deal(expr, scope) / heal(expr, scope) / heal_sp(expr, scope) / heal_mana(expr, scope) / shield(expr, scope)
    m = trimmed.match(/^(dmg|deal|heal_sp|heal_mana|heal|shield)\(\s*(.+?)\s*,\s*([^,)]+)\s*\)$/i);
    if (m) {
      const fn = m[1].toLowerCase();
      const blockType: 'damage' | 'heal' | 'heal_sp' | 'heal_mana' | 'shield' =
        fn === 'heal_sp' ? 'heal_sp' : fn === 'heal_mana' ? 'heal_mana' : fn === 'heal' ? 'heal' : fn === 'shield' ? 'shield' : 'damage';
      const rawExpr = m[2].trim().replace(/^["']|["']$/g, '');
      const scope = parseScope(m[3], definedTargetVars);
      if (!scope) {
        errors.push(
          `Line ${lineNum}: Unknown target "${m[3]}". Use target, self, all_monsters, all_heroes, ran_monster, ran_hero, ran_all, or a var target.`
        );
        continue;
      }
      const rangeMatch = rawExpr.match(/^(\d+)\.\.(\d+)$/);
      const singleNumMatch = rawExpr.match(/^(\d+)$/);
      if (rangeMatch) {
        const min = Number(rangeMatch[1]);
        const max = Math.max(min, Number(rangeMatch[2]));
        top.blocks.push({ id: nextBlockId(blockType.slice(0, 3)), type: blockType, min, max, scope });
      } else if (singleNumMatch) {
        const val = Number(singleNumMatch[1]);
        top.blocks.push({ id: nextBlockId(blockType.slice(0, 3)), type: blockType, min: val, max: val, scope });
      } else {
        const fErr = validateFormula(rawExpr);
        if (fErr) {
          errors.push(`Line ${lineNum}: Invalid formula "${rawExpr}" (${fErr}).`);
          continue;
        }
        top.blocks.push({ id: nextBlockId(blockType.slice(0, 3)), type: blockType, min: 0, max: 0, formula: rawExpr, scope });
      }
      continue;
    }

    // skip_turn(turns, scope) or skip_turn(turns, scope, "local"|"global", "VarName", cost)
    m = trimmed.match(
      /^skip_turn\(\s*(\d+)\s*,\s*([^,)]+)(?:\s*,\s*["'](local|global)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*(\d+))?\s*\)$/i
    );
    if (m) {
      const scope = parseScope(m[2], definedTargetVars);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('skp'),
        type: 'skip_turn',
        turns: Math.max(1, Number(m[1])),
        scope,
        ...(m[4]
          ? {
              stackScope: m[3].toLowerCase() as 'local' | 'global',
              stackVar: m[4],
              stackCost: Math.max(1, Number(m[5])),
            }
          : {}),
      });
      continue;
    }

    // buff("ac", +2, 2, self)
    m = trimmed.match(/^buff\(\s*["']([a-z]+)["']\s*,\s*([+-]?\d+)\s*,\s*(\d+)\s*,\s*([^)]+)\s*\)$/i);
    if (m) {
      const stat = m[1].toLowerCase() as StatKey;
      const scope = parseScope(m[4], definedTargetVars);
      if (!VALID_STATS.includes(stat)) {
        errors.push(`Line ${lineNum}: Unknown stat "${m[1]}".`);
        continue;
      }
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[4]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('buf'),
        type: 'buff',
        stat,
        amount: Number(m[2]),
        turns: Math.max(1, Number(m[3])),
        scope,
      });
      continue;
    }

    // Python dict assignment: target.Burn["dmg"] += 3, self.Burn["turns"] -= 1, Target1.Burn["dmg"] += 2, global.Quest["stage"] = 2
    m = trimmed.match(
      /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]+)\[["']([A-Za-z0-9_]+)["']\]\s*(\+=|-=|=)\s*(-?\d+)$/i
    );
    if (m) {
      const rawSubj = m[1];
      const subjLow = rawSubj.toLowerCase();
      const varScope: 'global' | 'local' = subjLow === 'global' ? 'global' : 'local';
      const parsedScope: TargetScope | null =
        varScope === 'global'
          ? 'self'
          : subjLow === 'actor'
          ? 'self'
          : parseScope(rawSubj, definedTargetVars);
      if (!parsedScope) {
        errors.push(`Line ${lineNum}: Unknown target "${rawSubj}".`);
        continue;
      }
      const rawOp = m[4];
      const num = Number(m[5]);
      top.blocks.push({
        id: nextBlockId('dict'),
        type: 'dict_mod',
        varScope,
        varName: m[2],
        dictKey: m[3],
        op: rawOp === '=' ? 'set' : 'add',
        amount: rawOp === '-=' ? -num : num,
        targetScope: parsedScope,
      });
      continue;
    }

    // add_dict("local", "Burn", "dmg", 3, target) / set_dict(...)
    m = trimmed.match(
      /^(add|set)_dict\(\s*["'](global|local)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*(-?\d+)(?:\s*,\s*([^)]+))?\s*\)$/i
    );
    if (m) {
      const varScope = m[2].toLowerCase() as 'global' | 'local';
      const scope = m[6] ? parseScope(m[6], definedTargetVars) : 'self';
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[6]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('dict'),
        type: 'dict_mod',
        op: m[1].toLowerCase() as 'add' | 'set',
        varScope,
        varName: m[3],
        dictKey: m[4],
        amount: Number(m[5]),
        targetScope: scope,
      });
      continue;
    }

    // add_var("global", "Doom", 1) or add_var("local", "Charge", 1, self)
    m = trimmed.match(/^(add|set)_var\(\s*["'](global|local)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*(-?\d+)(?:\s*,\s*([^)]+))?\s*\)$/i);
    if (m) {
      const varScope = m[2].toLowerCase() as 'global' | 'local';
      const scope = m[5] ? parseScope(m[5], definedTargetVars) : 'self';
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[5]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('vmod'),
        type: 'var_mod',
        op: m[1].toLowerCase() as 'add' | 'set',
        varScope,
        varName: m[3],
        amount: Number(m[4]),
        targetScope: scope,
      });
      continue;
    }

    // deal_var("local", "Burn", "dmg", target)
    m = trimmed.match(/^deal_var\(\s*["'](global|local)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*["']([A-Za-z0-9_]+)["']\s*,\s*([^)]+)\s*\)$/i);
    if (m) {
      const scope = parseScope(m[4], definedTargetVars);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[4]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('vdmg'),
        type: 'var_damage',
        varScope: m[1].toLowerCase() as 'global' | 'local',
        varName: m[2],
        field: m[3] as VarField,
        targetScope: scope,
      });
      continue;
    }

    // give_item("Key", 1) / take_item("Key", 1)
    m = trimmed.match(/^(give|take)_item\(\s*["'](.*?)["'](?:\s*,\s*(\d+))?\s*\)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('itm'),
        type: 'item_mod',
        op: m[1].toLowerCase() as 'give' | 'take',
        itemName: m[2].replace(/\\"/g, '"'),
        quantity: m[3] ? Math.max(1, Number(m[3])) : 1,
      });
      continue;
    }

    // give_gold(25) / take_gold(10)
    m = trimmed.match(/^(give|take)_gold\(\s*(\d+)\s*\)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('gld'),
        type: 'gold_mod',
        op: m[1].toLowerCase() as 'give' | 'take',
        amount: Math.max(1, Number(m[2])),
      });
      continue;
    }

    // cure("Burn", self) / cure("all", all_heroes)
    m = trimmed.match(/^cure\(\s*["']([A-Za-z0-9_]+)["']\s*,\s*([^)]+)\s*\)$/i);
    if (m) {
      const scope = parseScope(m[2], definedTargetVars);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('cur'),
        type: 'cure',
        varName: m[1],
        scope,
      });
      continue;
    }

    // revive(15, all_heroes)
    m = trimmed.match(/^revive\(\s*(\d+)\s*,\s*([^)]+)\s*\)$/i);
    if (m) {
      const scope = parseScope(m[2], definedTargetVars);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('rev'),
        type: 'revive',
        hp: Math.max(1, Number(m[1])),
        scope,
      });
      continue;
    }

    // play_sound("id")
    m = trimmed.match(/^play_sound\(\s*["'](.*?)["'](?:\s*,\s*([0-9.]+))?\s*\)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('snd'),
        type: 'play_sound',
        soundId: m[1].replace(/\\"/g, '"'),
        ...(m[2] ? { volume: Number(m[2]) } : {}),
      });
      continue;
    }

    // log("...")
    m = trimmed.match(/^log\(\s*["'](.*)["']\s*\)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('log'),
        type: 'log',
        message: m[1].replace(/\\"/g, '"'),
      });
      continue;
    }

    errors.push(`Line ${lineNum}: Unrecognized Python statement "${trimmed}".`);
  }

  return { blocks: root, errors };
}

export function summarizeOutcomeRange(blocks: EffectBlock[]): string {
  let dmgMin = 0;
  let dmgMax = 0;
  let healMin = 0;
  let healMax = 0;
  let shieldMin = 0;
  let shieldMax = 0;
  let hasConditional = false;
  let hasStacks = false;

  const walk = (list: EffectBlock[], mult: number) => {
    for (const b of list) {
      if (b.type === 'damage') {
        if (b.formula) hasStacks = true;
        else {
          dmgMin += b.min * mult;
          dmgMax += b.max * mult;
        }
      } else if (b.type === 'heal') {
        if (b.formula) hasStacks = true;
        else {
          healMin += b.min * mult;
          healMax += b.max * mult;
        }
      } else if (b.type === 'shield') {
        if (b.formula) hasStacks = true;
        else {
          shieldMin += b.min * mult;
          shieldMax += b.max * mult;
        }
      } else if (b.type === 'heal_sp' || b.type === 'heal_mana' || b.type === 'skip_turn' || b.type === 'dict_mod' || b.type === 'var_mod' || b.type === 'var_damage' || b.type === 'item_mod') {
        hasStacks = true;
      } else if (b.type === 'coin_flip') {
        hasConditional = true;
      } else if (b.type === 'repeat') {
        walk(b.children, mult * b.times);
      } else if (b.type === 'if') {
        hasConditional = true;
      }
    }
  };

  walk(blocks, 1);

  const parts: string[] = [];
  if (dmgMax > 0) parts.push(`${dmgMin}–${dmgMax} DMG`);
  if (healMax > 0) parts.push(`${healMin}–${healMax} HEAL`);
  if (shieldMax > 0) parts.push(`${shieldMin}–${shieldMax} SHIELD`);
  if (hasStacks) parts.push('Formula / Vars');
  if (parts.length === 0) parts.push('Utility / Buff');
  if (hasConditional) parts.push('+ conditional');
  return parts.join(' • ');
}

export function validateBlocks(blocks: EffectBlock[]): string[] {
  const errors: string[] = [];
  const walk = (list: EffectBlock[]) => {
    for (const b of list) {
      if ((b.type === 'damage' || b.type === 'heal' || b.type === 'shield') && b.formula !== undefined) {
        const err = validateFormula(b.formula);
        if (err) errors.push(`${b.type.toUpperCase()} formula "${b.formula}": ${err}`);
      } else if ((b.type === 'damage' || b.type === 'heal' || b.type === 'shield') && b.min > b.max) {
        errors.push(`${b.type.toUpperCase()} min (${b.min}) is greater than max (${b.max}).`);
      } else if (b.type === 'coin_flip') {
        const err = validateFormula(b.headsChanceFormula);
        if (err) errors.push(`Coin Flip formula "${b.headsChanceFormula}": ${err}`);
        walk(b.onHeads);
        walk(b.onTails);
      } else if (b.type === 'repeat') {
        walk(b.children);
      } else if (b.type === 'if') {
        walk(b.thenBlocks);
        for (const el of b.elifBranches ?? []) walk(el.blocks);
        walk(b.elseBlocks);
      }
    }
  };
  walk(blocks);
  return errors;
}
