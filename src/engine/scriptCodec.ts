import type { ConditionExpr, EffectBlock, StatKey, TargetScope } from '../types/scenario';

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

function formatCondition(cond: ConditionExpr): string {
  switch (cond.kind) {
    case 'hp_below_pct':
      return `${cond.subject}.hp < ${cond.percent}%`;
    case 'hp_above_pct':
      return `${cond.subject}.hp > ${cond.percent}%`;
    case 'coin_toss':
      return `coin == ${cond.expected}`;
    case 'dice_gte':
      return `d${cond.sides} >= ${cond.threshold}`;
  }
}

function parseCondition(raw: string): ConditionExpr | null {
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
  return null;
}

export function blocksToScript(blocks: EffectBlock[], indent = 0): string {
  const pad = '  '.repeat(indent);
  const lines: string[] = [];

  for (const b of blocks) {
    switch (b.type) {
      case 'damage':
        lines.push(`${pad}deal ${b.min}..${b.max} damage to ${formatScope(b.scope)}`);
        break;
      case 'heal':
        lines.push(`${pad}heal ${b.min}..${b.max} to ${formatScope(b.scope)}`);
        break;
      case 'shield':
        lines.push(`${pad}add ${b.min}..${b.max} shield to ${formatScope(b.scope)}`);
        break;
      case 'buff': {
        const sign = b.amount >= 0 ? `+${b.amount}` : `${b.amount}`;
        lines.push(`${pad}buff ${b.stat} ${sign} for ${b.turns} turns on ${formatScope(b.scope)}`);
        break;
      }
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
  kind: 'root' | 'repeat' | 'if_then' | 'if_else';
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

    // Closing brace with optional else
    if (/^\}\s*else\s*\{$/i.test(raw)) {
      if (top.kind !== 'if_then' || top.node?.type !== 'if') {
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

    // repeat N {
    let m = raw.match(/^repeat\s+(\d+)\s*\{$/i);
    if (m) {
      const times = Math.max(1, Math.min(10, Number(m[1])));
      const node: EffectBlock = { id: nextBlockId('rep'), type: 'repeat', times, children: [] };
      top.blocks.push(node);
      stack.push({ kind: 'repeat', blocks: node.children, node });
      continue;
    }

    // if <cond> {
    m = raw.match(/^if\s+(.+?)\s*\{$/i);
    if (m) {
      const cond = parseCondition(m[1]);
      if (!cond) {
        errors.push(
          `Line ${lineNum}: Invalid condition "${m[1]}". Try "target.hp < 50%", "actor.hp > 30%", "coin == Heads", or "d20 >= 12".`
        );
        continue;
      }
      const node: EffectBlock = {
        id: nextBlockId('if'),
        type: 'if',
        condition: cond,
        thenBlocks: [],
        elseBlocks: [],
      };
      top.blocks.push(node);
      stack.push({ kind: 'if_then', blocks: node.thenBlocks, node });
      continue;
    }

    // deal X..Y damage to <scope>
    m = raw.match(/^deal\s+(\d+)\.\.(\d+)\s+damage\s+to\s+(.+)$/i);
    if (m) {
      const scope = parseScope(m[3]);
      if (!scope) {
        errors.push(`Line ${lineNum}: Unknown target "${m[3]}". Use target, self, all enemies, or all allies.`);
        continue;
      }
      const min = Number(m[1]);
      const max = Math.max(min, Number(m[2]));
      top.blocks.push({ id: nextBlockId('dmg'), type: 'damage', min, max, scope });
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
        errors.push(`Line ${lineNum}: Unknown stat "${m[1]}". Use str, dex, con, int, wis, cha, or ac.`);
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

  const walk = (list: EffectBlock[], mult: number) => {
    for (const b of list) {
      if (b.type === 'damage') {
        dmgMin += b.min * mult;
        dmgMax += b.max * mult;
      } else if (b.type === 'heal') {
        healMin += b.min * mult;
        healMax += b.max * mult;
      } else if (b.type === 'shield') {
        shieldMin += b.min * mult;
        shieldMax += b.max * mult;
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
  if (parts.length === 0) parts.push('Utility / Buff');
  if (hasConditional) parts.push('+ conditional');
  return parts.join(' • ');
}
