export type RollMode = 'normal' | 'advantage' | 'disadvantage';

export interface DiceRollResult {
  sides: number;
  count: number;
  modifier: number;
  mode: RollMode;
  rolls: number[];
  altRolls?: number[];
  chosenBase: number;
  total: number;
  dc?: number;
  success?: boolean;
}

export function randomInt(min: number, max: number, rng: () => number = Math.random): number {
  const lo = Math.min(Math.floor(min), Math.floor(max));
  const hi = Math.max(Math.floor(min), Math.floor(max));
  return Math.floor(rng() * (hi - lo + 1)) + lo;
}

export function rollDice(
  sides: number,
  count = 1,
  modifier = 0,
  mode: RollMode = 'normal',
  dc?: number,
  rng: () => number = Math.random
): DiceRollResult {
  const safeCount = Math.max(1, Math.min(20, Math.floor(count)));
  const safeSides = Math.max(2, Math.floor(sides));

  const rollSet = () =>
    Array.from({ length: safeCount }, () => randomInt(1, safeSides, rng));

  const rolls = rollSet();
  const sumA = rolls.reduce((a, b) => a + b, 0);

  let altRolls: number[] | undefined;
  let chosenBase = sumA;

  if (mode !== 'normal') {
    altRolls = rollSet();
    const sumB = altRolls.reduce((a, b) => a + b, 0);
    chosenBase = mode === 'advantage' ? Math.max(sumA, sumB) : Math.min(sumA, sumB);
  }

  const total = chosenBase + modifier;
  const success = typeof dc === 'number' ? total >= dc : undefined;

  return {
    sides: safeSides,
    count: safeCount,
    modifier,
    mode,
    rolls,
    altRolls,
    chosenBase,
    total,
    dc,
    success,
  };
}

export function tossCoin(rng: () => number = Math.random, headsChancePct = 50): 'Heads' | 'Tails' {
  const clamped = Math.max(0, Math.min(100, headsChancePct));
  return rng() * 100 < clamped ? 'Heads' : 'Tails';
}
