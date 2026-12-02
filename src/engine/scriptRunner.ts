import type {
  CombatantState,
  ConditionExpr,
  EffectBlock,
  TargetScope,
} from '../types/scenario';
import { randomInt, rollDice, tossCoin } from './dice';

export interface ScriptExecutionResult {
  updatedCombatants: CombatantState[];
  logs: string[];
}

function resolveTargets(
  scope: TargetScope,
  actor: CombatantState,
  primaryTarget: CombatantState | undefined,
  allCombatants: CombatantState[]
): CombatantState[] {
  switch (scope) {
    case 'self':
      return [actor];
    case 'target':
      return primaryTarget ? [primaryTarget] : [actor];
    case 'all_enemies':
      return allCombatants.filter((c) => c.kind !== actor.kind && c.currentHp > 0);
    case 'all_allies':
      return allCombatants.filter((c) => c.kind === actor.kind && c.currentHp > 0);
  }
}

function evaluateCondition(
  cond: ConditionExpr,
  actor: CombatantState,
  primaryTarget: CombatantState | undefined,
  logs: string[],
  rng: () => number
): boolean {
  switch (cond.kind) {
    case 'hp_below_pct': {
      const subject = cond.subject === 'actor' ? actor : primaryTarget ?? actor;
      const pct = subject.maxHp > 0 ? (subject.currentHp / subject.maxHp) * 100 : 0;
      const pass = pct < cond.percent;
      logs.push(`Condition ${cond.subject}.hp (${Math.round(pct)}%) < ${cond.percent}% -> ${pass ? 'TRUE' : 'FALSE'}`);
      return pass;
    }
    case 'hp_above_pct': {
      const subject = cond.subject === 'actor' ? actor : primaryTarget ?? actor;
      const pct = subject.maxHp > 0 ? (subject.currentHp / subject.maxHp) * 100 : 0;
      const pass = pct > cond.percent;
      logs.push(`Condition ${cond.subject}.hp (${Math.round(pct)}%) > ${cond.percent}% -> ${pass ? 'TRUE' : 'FALSE'}`);
      return pass;
    }
    case 'coin_toss': {
      const flip = tossCoin(rng);
      const pass = flip === cond.expected;
      logs.push(`Fate Coin Toss: ${flip} (needed ${cond.expected}) -> ${pass ? 'TRUE' : 'FALSE'}`);
      return pass;
    }
    case 'dice_gte': {
      const roll = rollDice(cond.sides, 1, 0, 'normal', cond.threshold, rng);
      const pass = roll.total >= cond.threshold;
      logs.push(`Luck Roll d${cond.sides}: ${roll.total} >= ${cond.threshold} -> ${pass ? 'TRUE' : 'FALSE'}`);
      return pass;
    }
  }
}

export function executeEffectBlocks(
  blocks: EffectBlock[],
  actorInstanceId: string,
  primaryTargetId: string | undefined,
  combatants: CombatantState[],
  rng: () => number = Math.random
): ScriptExecutionResult {
  const stateMap = new Map<string, CombatantState>(
    combatants.map((c) => [
      c.instanceId,
      { ...c, buffs: c.buffs.map((b) => ({ ...b })) },
    ])
  );
  const logs: string[] = [];

  const getActor = () => stateMap.get(actorInstanceId)!;
  const getTarget = () => (primaryTargetId ? stateMap.get(primaryTargetId) : undefined);

  const runBlocks = (list: EffectBlock[]) => {
    for (const block of list) {
      const actor = getActor();
      const target = getTarget();
      const allList = Array.from(stateMap.values());

      switch (block.type) {
        case 'damage': {
          const targets = resolveTargets(block.scope, actor, target, allList);
          for (const t of targets) {
            const raw = randomInt(block.min, block.max, rng);
            let remaining = raw;
            const absorbed = Math.min(t.shield, remaining);
            t.shield -= absorbed;
            remaining -= absorbed;
            t.currentHp = Math.max(0, t.currentHp - remaining);
            logs.push(
              `${t.name} takes ${raw} damage (range ${block.min}–${block.max})${
                absorbed > 0 ? ` [${absorbed} absorbed by shield]` : ''
              } -> ${t.currentHp}/${t.maxHp} HP`
            );
          }
          break;
        }
        case 'heal': {
          const targets = resolveTargets(block.scope, actor, target, allList);
          for (const t of targets) {
            const amount = randomInt(block.min, block.max, rng);
            const before = t.currentHp;
            t.currentHp = Math.min(t.maxHp, t.currentHp + amount);
            logs.push(
              `${t.name} heals ${t.currentHp - before} HP (rolled ${amount}, range ${block.min}–${block.max}) -> ${t.currentHp}/${t.maxHp} HP`
            );
          }
          break;
        }
        case 'shield': {
          const targets = resolveTargets(block.scope, actor, target, allList);
          for (const t of targets) {
            const amount = randomInt(block.min, block.max, rng);
            t.shield += amount;
            logs.push(
              `${t.name} gains +${amount} shield (range ${block.min}–${block.max}) -> ${t.shield} Shield`
            );
          }
          break;
        }
        case 'buff': {
          const targets = resolveTargets(block.scope, actor, target, allList);
          for (const t of targets) {
            t.buffs.push({
              stat: block.stat,
              amount: block.amount,
              turnsRemaining: block.turns,
            });
            const sign = block.amount >= 0 ? `+${block.amount}` : `${block.amount}`;
            logs.push(`${t.name} gains ${block.stat.toUpperCase()} ${sign} for ${block.turns} turn(s)`);
          }
          break;
        }
        case 'log': {
          logs.push(block.message);
          break;
        }
        case 'repeat': {
          for (let i = 0; i < block.times; i++) {
            runBlocks(block.children);
          }
          break;
        }
        case 'if': {
          const pass = evaluateCondition(block.condition, actor, target, logs, rng);
          runBlocks(pass ? block.thenBlocks : block.elseBlocks);
          break;
        }
      }
    }
  };

  runBlocks(blocks);

  return {
    updatedCombatants: Array.from(stateMap.values()),
    logs,
  };
}
