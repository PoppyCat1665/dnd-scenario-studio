import type { AwardedItem, Chest } from '../types/scenario';
import { randomInt } from './dice';

export interface ChestOpenResult {
  chestName: string;
  gold: number;
  items: AwardedItem[];
}

export function openChest(chest: Chest, rng: () => number = Math.random): ChestOpenResult {
  const gold = randomInt(chest.goldRange.min, chest.goldRange.max, rng);
  const items: AwardedItem[] = [];

  for (const item of chest.items) {
    const roll = rng() * 100;
    if (roll <= item.dropChance) {
      const quantity = randomInt(item.quantityMin, item.quantityMax, rng);
      if (quantity > 0) {
        items.push({ item, quantity });
      }
    }
  }

  return {
    chestName: chest.name,
    gold,
    items,
  };
}
