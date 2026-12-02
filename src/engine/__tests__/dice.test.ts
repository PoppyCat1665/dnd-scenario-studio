import { describe, expect, it } from 'vitest';
import { rollDice, tossCoin } from '../dice';

describe('dice & coin toss', () => {
  it('rolls within bounds and applies modifier and DC', () => {
    const res = rollDice(20, 1, 3, 'normal', 15, () => 0.99);
    expect(res.chosenBase).toBe(20);
    expect(res.total).toBe(23);
    expect(res.success).toBe(true);
  });

  it('supports advantage and disadvantage', () => {
    let calls = 0;
    const rng = () => {
      calls += 1;
      return calls === 1 ? 0.1 : 0.9; // 3 vs 19 on d20
    };
    const adv = rollDice(20, 1, 0, 'advantage', undefined, rng);
    expect(adv.chosenBase).toBe(19);

    calls = 0;
    const dis = rollDice(20, 1, 0, 'disadvantage', undefined, rng);
    expect(dis.chosenBase).toBe(3);
  });

  it('tosses Heads or Tails', () => {
    expect(tossCoin(() => 0.2)).toBe('Heads');
    expect(tossCoin(() => 0.8)).toBe('Tails');
  });
});
