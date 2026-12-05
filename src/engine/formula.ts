import type { CombatantState, VariableState } from '../types/scenario';
import { rollDice } from './dice';

export interface FormulaContext {
  actor: CombatantState;
  target?: CombatantState;
  globalVars: Record<string, VariableState>;
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; name: string }
  | { type: 'op'; op: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenize(expr: string): { tokens: Token[]; error: string | null } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', op: ch });
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        numStr += expr[i++];
      }
      const val = Number(numStr);
      if (Number.isNaN(val)) {
        return { tokens: [], error: `Invalid number "${numStr}"` };
      }
      tokens.push({ type: 'num', value: val });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length) {
        if (/[A-Za-z0-9_.]/.test(expr[i])) {
          ident += expr[i++];
        } else if (expr[i] === '[') {
          const rest = expr.slice(i);
          const bracketMatch = rest.match(/^\[["']([A-Za-z0-9_]+)["']\]/);
          if (bracketMatch) {
            ident += `.${bracketMatch[1]}`;
            i += bracketMatch[0].length;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      tokens.push({ type: 'ident', name: ident });
      continue;
    }
    return { tokens: [], error: `Unexpected character "${ch}"` };
  }

  return { tokens, error: null };
}

function resolveIdentifier(name: string, ctx: FormulaContext): number {
  const parts = name.split('.');
  const target = ctx.target ?? ctx.actor;

  const lookupVar = (map: Record<string, VariableState> | undefined, varName: string, field?: string): number => {
    const entry = map?.[varName];
    if (!entry) return 0;
    if (entry.mode === 'dict') {
      const dict = entry.dict ?? {};
      if (field && field.toLowerCase() !== 'value') {
        if (field in dict) return dict[field];
        const lower = field.toLowerCase();
        const foundKey = Object.keys(dict).find((k) => k.toLowerCase() === lower);
        return foundKey !== undefined ? dict[foundKey] : 0;
      }
      return dict.value ?? dict.dmg ?? Object.values(dict)[0] ?? 0;
    }
    return entry.value;
  };

  if (parts.length === 1) {
    const k = parts[0];
    const kl = k.toLowerCase();
    if (kl === 'hp') return target.currentHp;
    if (kl === 'maxhp') return target.maxHp;
    if (kl === 'sp') return ctx.actor.currentSp ?? ctx.actor.maxSp ?? 100;
    if (kl === 'maxsp') return ctx.actor.maxSp ?? 100;
    if (kl === 'mana') return ctx.actor.currentMana ?? ctx.actor.maxMana ?? 50;
    if (kl === 'maxmana') return ctx.actor.maxMana ?? 50;
    if (kl === 'level') return ctx.actor.level ?? 1;
    // Check target localVars, then actor localVars, then globalVars
    if (target.localVars && k in target.localVars) return lookupVar(target.localVars, k);
    if (ctx.actor.localVars && k in ctx.actor.localVars) return lookupVar(ctx.actor.localVars, k);
    if (k in ctx.globalVars) return lookupVar(ctx.globalVars, k);
    if (kl === 'sanity') return ctx.actor.currentSp ?? ctx.actor.maxSp ?? 100;
    return 0;
  }

  const head = parts[0].toLowerCase();
  if (head === 'global') {
    return lookupVar(ctx.globalVars, parts[1], parts[2]);
  }
  if (head === 'actor' || head === 'target') {
    const unit = head === 'actor' ? ctx.actor : target;
    const key = parts[1];
    const kl = key.toLowerCase();
    if (kl === 'hp') return unit.currentHp;
    if (kl === 'maxhp') return unit.maxHp;
    if (kl === 'sp' || kl === 'sanity') return unit.currentSp ?? unit.maxSp ?? 100;
    if (kl === 'maxsp') return unit.maxSp ?? 100;
    if (kl === 'mana') return unit.currentMana ?? unit.maxMana ?? 50;
    if (kl === 'maxmana') return unit.maxMana ?? 50;
    if (kl === 'ac') return unit.ac;
    if (kl === 'shield') return unit.shield;
    if (kl === 'level') return unit.level ?? 1;
    if (kl === 'atk') return unit.atkBonus ?? 0;
    return lookupVar(unit.localVars, key, parts[2]);
  }

  // Shorthand: Burn["dmg"] / Burn.dmg / Doom.value
  const varName = parts[0];
  const field = parts[1];
  if (target.localVars && varName in target.localVars) return lookupVar(target.localVars, varName, field);
  if (ctx.actor.localVars && varName in ctx.actor.localVars) return lookupVar(ctx.actor.localVars, varName, field);
  if (varName in ctx.globalVars) return lookupVar(ctx.globalVars, varName, field);

  return 0;
}

export function evaluateFormula(expr: string, ctx: FormulaContext): { value: number; error: string | null } {
  const trimmed = expr.trim();
  if (!trimmed) return { value: 0, error: 'Formula cannot be empty.' };

  const { tokens, error } = tokenize(trimmed);
  if (error) return { value: 0, error };
  if (tokens.length === 0) return { value: 0, error: 'Formula cannot be empty.' };

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];

  const parseExpr = (): number => {
    let left = parseTerm();
    let tok = peek();
    while (tok && tok.type === 'op' && (tok.op === '+' || tok.op === '-')) {
      pos++;
      const right = parseTerm();
      left = tok.op === '+' ? left + right : left - right;
      tok = peek();
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    let tok = peek();
    while (tok && tok.type === 'op' && (tok.op === '*' || tok.op === '/')) {
      pos++;
      const right = parseFactor();
      if (tok.op === '/' && right === 0) throw new Error('Division by zero');
      left = tok.op === '*' ? left * right : left / right;
      tok = peek();
    }
    return left;
  };

  const parseFactor = (): number => {
    if (pos >= tokens.length) throw new Error('Unexpected end of formula');
    const tok = tokens[pos];
    if (tok.type === 'op' && tok.op === '-') {
      pos++;
      return -parseFactor();
    }
    if (tok.type === 'num') {
      pos++;
      return tok.value;
    }
    if (tok.type === 'ident') {
      pos++;
      return resolveIdentifier(tok.name, ctx);
    }
    if (tok.type === 'lparen') {
      pos++;
      const val = parseExpr();
      if (pos >= tokens.length || tokens[pos].type !== 'rparen') {
        throw new Error('Missing closing ")"');
      }
      pos++;
      return val;
    }
    throw new Error('Unexpected token in formula');
  };

  try {
    const raw = parseExpr();
    if (pos < tokens.length) {
      return { value: 0, error: 'Unexpected trailing tokens in formula' };
    }
    return { value: Math.round(raw), error: null };
  } catch (err) {
    return { value: 0, error: (err as Error).message };
  }
}

export function validateFormula(expr: string): string | null {
  const dummy: CombatantState = {
    instanceId: 'v',
    sourceId: 'v',
    kind: 'character',
    name: 'v',
    maxHp: 10,
    currentHp: 10,
    shield: 0,
    ac: 10,
    initiative: 10,
    buffs: [],
    skills: [],
    localVars: {},
  };
  return evaluateDiceFormula(expr, { actor: dummy, target: dummy, globalVars: {} }).error;
}

export interface DiceRollTermResult {
  notation: string;
  results: number[];
  total: number;
}

export function evaluateDiceFormula(
  expr: string,
  ctx: FormulaContext,
  rng: () => number = Math.random
): { value: number; rolls: DiceRollTermResult[]; error: string | null } {
  const trimmed = expr.trim();
  if (!trimmed) return { value: 0, rolls: [], error: 'Formula cannot be empty.' };

  const rolls: DiceRollTermResult[] = [];
  const substituted = trimmed.replace(/\b(\d{1,2})?d(\d{1,3})\b/gi, (match, countStr, sidesStr) => {
    const count = countStr ? Math.max(1, Math.min(20, parseInt(countStr, 10))) : 1;
    const sides = Math.max(2, parseInt(sidesStr, 10));
    const rolled = rollDice(sides, count, 0, 'normal', undefined, rng);
    rolls.push({
      notation: match,
      results: rolled.rolls,
      total: rolled.total,
    });
    return String(rolled.total);
  });

  const evalRes = evaluateFormula(substituted, ctx);
  return {
    value: evalRes.value,
    rolls,
    error: evalRes.error,
  };
}
