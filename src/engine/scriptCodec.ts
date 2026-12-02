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
  switch (scope) {
    case 'target':
      return 'target';
    case 'self':
      return 'self';
    case 'all_enemies':
      return 'all enemies';
    case 'all_allies':
      return 'all allies';
  }
}

function parseScope(raw: string): TargetScope | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, '_');
  if (norm === 'target' || norm === 'self' || norm === 'all_enemies' || norm === 'all_allies') {
    return norm;
  }
  return null;
}

export function formatCondition(cond: ConditionExpr): string {
  switch (cond.kind) {
    case 'hp_below_pct':
      return `${cond.subject}.hp < ${cond.percent}%`;
    case 'hp_above_pct':
      return `${cond.subject}.hp > ${cond.percent}%`;
    case 'coin_toss':
      return `coin == ${cond.expected}`;
    case 'dice_gte':
      return `d${cond.sides} >= ${cond.threshold}`;
    case 'var_cmp':
      return `${cond.subject}.${cond.varName}.${cond.field} ${cond.op} ${cond.value}`;
    case 'has_item':
      return `has_item "${cond.itemName.replace(/"/g, '\\"')}" >= ${cond.minQty}`;
  }
}

export function parseCondition(raw: string): ConditionExpr | null {
  const s = raw.trim();
  let m = s.match(/^(actor|target)\.hp\s*<\s*(\d+)%$/i);
  if (m) {
    return {
      kind: 'hp_below_pct',
      subject: m[1].toLowerCase() as 'actor' | 'target',
      percent: Number(m[2]),
    };
  }
  m = s.match(/^(actor|target)\.hp\s*>\s*(\d+)%$/i);
  if (m) {
    return {
      kind: 'hp_above_pct',
      subject: m[1].toLowerCase() as 'actor' | 'target',
      percent: Number(m[2]),
    };
  }
  m = s.match(/^coin\s*==\s*(heads|tails)$/i);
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
  m = s.match(/^(global|actor|target)\.([A-Za-z0-9_]+)\.(value|potency|count)\s*(>=|<=|==|>|<)\s*(-?\d+)$/i);
  if (m) {
    return {
      kind: 'var_cmp',
      subject: m[1].toLowerCase() as VarSubject,
      varName: m[2],
      field: m[3].toLowerCase() as VarField,
      op: m[4] as CompareOp,
      value: Number(m[5]),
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
      case 'damage':
        lines.push(
          b.formula
            ? `${pad}deal (${b.formula}) damage to ${formatScope(b.scope)}`
            : `${pad}deal ${b.min}..${b.max} damage to ${formatScope(b.scope)}`
        );
        break;
      case 'heal':
        lines.push(
          b.formula
            ? `${pad}heal (${b.formula}) to ${formatScope(b.scope)}`
            : `${pad}heal ${b.min}..${b.max} to ${formatScope(b.scope)}`
        );
        break;
      case 'shield':
        lines.push(
          b.formula
            ? `${pad}add (${b.formula}) shield to ${formatScope(b.scope)}`
            : `${pad}add ${b.min}..${b.max} shield to ${formatScope(b.scope)}`
        );
        break;
      case 'buff': {
        const sign = b.amount >= 0 ? `+${b.amount}` : `${b.amount}`;
        lines.push(`${pad}buff ${b.stat} ${sign} for ${b.turns} turns on ${formatScope(b.scope)}`);
        break;
      }
      case 'var_mod':
        if (b.varScope === 'global') {
          lines.push(
            b.op === 'add'
              ? `${pad}add ${b.amount} to global ${b.varName}`
              : `${pad}set global ${b.varName} = ${b.amount}`
          );
        } else {
          lines.push(
            b.op === 'add'
              ? `${pad}add ${b.amount} to local ${b.varName} on ${formatScope(b.targetScope)}`
              : `${pad}set local ${b.varName} = ${b.amount} on ${formatScope(b.targetScope)}`
          );
        }
        break;
      case 'stack_mod':
        lines.push(
          `${pad}${b.op} ${b.potencyDelta} potency ${b.countDelta} count of ${b.varName} to ${formatScope(b.targetScope)}`
        );
        break;
      case 'var_damage':
        lines.push(
          `${pad}deal ${b.varScope} ${b.varName}.${b.field} damage to ${formatScope(b.targetScope)}`
        );
        break;
      case 'item_mod':
        lines.push(`${pad}${b.op} ${b.quantity} "${b.itemName.replace(/"/g, '\\"')}"`);
        break;
      case 'coin_flip':
        lines.push(`${pad}flip ${b.coins} coins (${b.headsChanceFormula})% {`);
        if (b.onHeads.length > 0) {
          lines.push(`${pad}  heads {`);
          lines.push(blocksToScript(b.onHeads, indent + 2));
          lines.push(`${pad}  }`);
        }
        if (b.onTails.length > 0) {
          lines.push(`${pad}  tails {`);
          lines.push(blocksToScript(b.onTails, indent + 2));
          lines.push(`${pad}  }`);
        }
        lines.push(`${pad}}`);
        break;
      case 'log':
        lines.push(`${pad}log "${b.message.replace(/"/g, '\\"')}"`);
        break;
      case 'repeat':
        lines.push(`${pad}repeat ${b.times} {`);
        if (b.children.length > 0) {
          lines.push(blocksToScript(b.children, indent + 1));
        }
        lines.push(`${pad}}`);
        break;
      case 'if':
        lines.push(`${pad}if ${formatCondition(b.condition)} {`);
        if (b.thenBlocks.length > 0) {
          lines.push(blocksToScript(b.thenBlocks, indent + 1));
        }
        for (const el of b.elifBranches ?? []) {
          lines.push(`${pad}} elif ${formatCondition(el.condition)} {`);
          if (el.blocks.length > 0) {
            lines.push(blocksToScript(el.blocks, indent + 1));
          }
        }
        if (b.elseBlocks.length > 0) {
          lines.push(`${pad}} else {`);
          lines.push(blocksToScript(b.elseBlocks, indent + 1));
        }
        lines.push(`${pad}}`);
        break;
    }
  }

  return lines.join('\n');
}

interface ParseFrame {
  kind: 'root' | 'repeat' | 'if_then' | 'if_elif' | 'if_else' | 'coin_root' | 'coin_heads' | 'coin_tails';
  blocks: EffectBlock[];
  node?: EffectBlock;
}

const VALID_STATS: StatKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha', 'ac'];

export function scriptToBlocks(script: string): { blocks: EffectBlock[]; errors: string[] } {
  const lines = script.split(/\r?\n/);
  const errors: string[] = [];
  const root: EffectBlock[] = [];
  const stack: ParseFrame[] = [{ kind: 'root', blocks: root }];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

    const top = stack[stack.length - 1];

    // } elif <cond> {
    let m = raw.match(/^\}\s*(?:elif|else\s+if)\s+(.+?)\s*\{$/i);
    if (m) {
      if ((top.kind !== 'if_then' && top.kind !== 'if_elif') || top.node?.type !== 'if') {
        errors.push(`Line ${lineNum}: Unexpected "} elif" without an open "if" block.`);
        continue;
      }
      const cond = parseCondition(m[1]);
      if (!cond) {
        errors.push(`Line ${lineNum}: Invalid elif condition "${m[1]}".`);
        continue;
      }
      top.node.elifBranches = top.node.elifBranches ?? [];
      const branch = { id: nextBlockId('elif'), condition: cond, blocks: [] as EffectBlock[] };
      top.node.elifBranches.push(branch);
      stack.pop();
      stack.push({ kind: 'if_elif', blocks: branch.blocks, node: top.node });
      continue;
    }

    // } else {
    if (/^\}\s*else\s*\{$/i.test(raw)) {
      if ((top.kind !== 'if_then' && top.kind !== 'if_elif') || top.node?.type !== 'if') {
        errors.push(`Line ${lineNum}: Unexpected "} else {" without a matching "if" block.`);
        continue;
      }
      stack.pop();
      stack.push({ kind: 'if_else', blocks: top.node.elseBlocks, node: top.node });
      continue;
    }

    if (raw === '}') {
      if (stack.length <= 1) {
        errors.push(`Line ${lineNum}: Unexpected "}" with no open block.`);
        continue;
      }
      stack.pop();
      continue;
    }

    // flip N coins (formula)% {
    m = raw.match(/^flip\s+(\d+)\s+coins?\s+\((.+)\)%?\s*\{$/i);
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
      stack.push({ kind: 'coin_root', blocks: [], node });
      continue;
    }

    if (top.kind === 'coin_root' && top.node?.type === 'coin_flip') {
      if (/^heads\s*\{$/i.test(raw)) {
        stack.push({ kind: 'coin_heads', blocks: top.node.onHeads, node: top.node });
        continue;
      }
      if (/^tails\s*\{$/i.test(raw)) {
        stack.push({ kind: 'coin_tails', blocks: top.node.onTails, node: top.node });
        continue;
      }
    }

    m = raw.match(/^repeat\s+(\d+)\s*\{$/i);
    if (m) {
      const times = Math.max(1, Math.min(10, Number(m[1])));
      const node: EffectBlock = { id: nextBlockId('rep'), type: 'repeat', times, children: [] };
      top.blocks.push(node);
      stack.push({ kind: 'repeat', blocks: node.children, node });
      continue;
    }

    m = raw.match(/^if\s+(.+?)\s*\{$/i);
    if (m) {
      const cond = parseCondition(m[1]);
      if (!cond) {
        errors.push(
          `Line ${lineNum}: Invalid condition "${m[1]}". Try "target.hp < 50%", "has_item \\"Key\\" >= 1", "target.Burn.count > 0", or "coin == Heads".`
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
      stack.push({ kind: 'if_then', blocks: node.thenBlocks, node });
      continue;
    }

    // give / take N "Item"
    m = raw.match(/^(give|take)\s+(\d+)\s+"(.*)"$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('itm'),
        type: 'item_mod',
        op: m[1].toLowerCase() as 'give' | 'take',
        quantity: Math.max(1, Number(m[2])),
        itemName: m[3].replace(/\\"/g, '"'),
      });
      continue;
    }

    // deal (formula) damage to <scope>
    m = raw.match(/^deal\s+\((.+)\)\s+damage\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[2]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      const fErr = validateFormula(m[1]);
      if (fErr) {
        errors.push(`Line ${lineNum}: Invalid formula "${m[1]}" (${fErr}).`);
        continue;
      }
      top.blocks.push({ id: nextBlockId('dmg'), type: 'damage', min: 0, max: 0, formula: m[1].trim(), scope });
      continue;
    }

    // deal X..Y damage to <scope>
    m = raw.match(/^deal\s+(\d+)\.\.(\d+)\s+damage\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}".`);
        continue;
      }
      const min = Number(m[1]);
      const max = Math.max(min, Number(m[2]));
      top.blocks.push({ id: nextBlockId('dmg'), type: 'damage', min, max, scope });
      continue;
    }

    // deal (global|local) Name.(value|potency|count) damage to <scope>
    m = raw.match(/^deal\s+(global|local)\s+([A-Za-z0-9_]+)\.(value|potency|count)\s+damage\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[4]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[4]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('vdmg'),
        type: 'var_damage',
        varScope: m[1].toLowerCase() as 'global' | 'local',
        varName: m[2],
        field: m[3].toLowerCase() as VarField,
        targetScope: scope,
      });
      continue;
    }

    // add/set P potency C count of Name to <scope>
    m = raw.match(/^(add|set)\s+(-?\d+)\s+potency\s+(-?\d+)\s+count\s+of\s+([A-Za-z0-9_]+)\s+(?:to|on)\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[5]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[5]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('stk'),
        type: 'stack_mod',
        op: m[1].toLowerCase() as 'add' | 'set',
        potencyDelta: Number(m[2]),
        countDelta: Number(m[3]),
        varName: m[4],
        targetScope: scope,
      });
      continue;
    }

    // add N to global Name
    m = raw.match(/^add\s+(-?\d+)\s+to\s+global\s+([A-Za-z0-9_]+)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: 'global',
        varName: m[2],
        op: 'add',
        amount: Number(m[1]),
        targetScope: 'self',
      });
      continue;
    }

    // set global Name = N
    m = raw.match(/^set\s+global\s+([A-Za-z0-9_]+)\s*=\s*(-?\d+)$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: 'global',
        varName: m[1],
        op: 'set',
        amount: Number(m[2]),
        targetScope: 'self',
      });
      continue;
    }

    // add N to local Name on <scope>
    m = raw.match(/^add\s+(-?\d+)\s+to\s+local\s+([A-Za-z0-9_]+)\s+(?:on|to)\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: 'local',
        varName: m[2],
        op: 'add',
        amount: Number(m[1]),
        targetScope: scope,
      });
      continue;
    }

    // set local Name = N on <scope>
    m = raw.match(/^set\s+local\s+([A-Za-z0-9_]+)\s*=\s*(-?\d+)\s+(?:on|to)\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}".`);
        continue;
      }
      top.blocks.push({
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: 'local',
        varName: m[1],
        op: 'set',
        amount: Number(m[2]),
        targetScope: scope,
      });
      continue;
    }

    // heal (formula) to <scope>
    m = raw.match(/^heal\s+\((.+)\)\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[2]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      const fErr = validateFormula(m[1]);
      if (fErr) {
        errors.push(`Line ${lineNum}: Invalid formula "${m[1]}" (${fErr}).`);
        continue;
      }
      top.blocks.push({ id: nextBlockId('heal'), type: 'heal', min: 0, max: 0, formula: m[1].trim(), scope });
      continue;
    }

    // heal X..Y to <scope>
    m = raw.match(/^heal\s+(\d+)\.\.(\d+)\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}".`);
        continue;
      }
      const min = Number(m[1]);
      const max = Math.max(min, Number(m[2]));
      top.blocks.push({ id: nextBlockId('heal'), type: 'heal', min, max, scope });
      continue;
    }

    // add (formula) shield to <scope>
    m = raw.match(/^add\s+\((.+)\)\s+shield\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[2]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[2]}".`);
        continue;
      }
      const fErr = validateFormula(m[1]);
      if (fErr) {
        errors.push(`Line ${lineNum}: Invalid formula "${m[1]}" (${fErr}).`);
        continue;
      }
      top.blocks.push({ id: nextBlockId('shd'), type: 'shield', min: 0, max: 0, formula: m[1].trim(), scope });
      continue;
    }

    // add X..Y shield to <scope>
    m = raw.match(/^add\s+(\d+)\.\.(\d+)\s+shield\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}".`);
        continue;
      }
      const min = Number(m[1]);
      const max = Math.max(min, Number(m[2]));
      top.blocks.push({ id: nextBlockId('shd'), type: 'shield', min, max, scope });
      continue;
    }

    // buff <stat> +N for T turns on <scope>
    m = raw.match(/^buff\s+([a-z]+)\s+([+-]?\d+)\s+for\s+(\d+)\s+turns?\s+(?:on|to)\s+(.+)$/i);
    if (m) {
      const stat = m[1].toLowerCase() as StatKey;
      const scope = parseScope(m[4]);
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

    // log "..."
    m = raw.match(/^log\s+"(.*)"$/i);
    if (m) {
      top.blocks.push({
        id: nextBlockId('log'),
        type: 'log',
        message: m[1].replace(/\\"/g, '"'),
      });
      continue;
    }

    errors.push(`Line ${lineNum}: Unrecognized statement "${raw}".`);
  }

  if (stack.length > 1) {
    errors.push(`Missing ${stack.length - 1} closing "}" brace(s).`);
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
      } else if (b.type === 'stack_mod' || b.type === 'var_mod' || b.type === 'var_damage' || b.type === 'item_mod') {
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
