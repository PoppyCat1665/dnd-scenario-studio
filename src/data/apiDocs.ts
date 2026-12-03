export interface ApiParam {
  name: string;
  type: string;
  description: string;
}

export interface ApiEntry {
  id: string;
  name: string;
  category:
    | 'Combat & Actions'
    | 'Control Flow'
    | 'Variables & Stacks'
    | 'Items & Inventory'
    | 'Luck & Coins'
    | 'Properties & Scopes'
    | 'Formulas & Hooks';
  signature: string;
  summary: string;
  params?: ApiParam[];
  returns?: string;
  examples: string[];
}

export const API_CATEGORIES: ApiEntry['category'][] = [
  'Combat & Actions',
  'Control Flow',
  'Variables & Stacks',
  'Items & Inventory',
  'Luck & Coins',
  'Properties & Scopes',
  'Formulas & Hooks',
];

export const API_DOCS: ApiEntry[] = [
  {
    id: 'dmg',
    name: 'dmg',
    category: 'Combat & Actions',
    signature: 'dmg(expr: number | min..max | formula, scope: Scope)',
    summary:
      'Deals deterministic damage to the specified target(s). Absorbed by Shield first before reducing HP. Supports fixed numbers, predetermined ranges, or math/variable formulas.',
    params: [
      { name: 'expr', type: 'number | range | formula', description: 'e.g. 10, 6..10, 10 * Burn.potency, or Burn.count * Burn.potency' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: [
      'dmg(10, self)',
      'dmg(6..10, target)',
      'dmg(10 * Burn.potency, target)',
      'dmg(Burn.count * Burn.potency, all_enemy)',
    ],
  },
  {
    id: 'heal',
    name: 'heal',
    category: 'Combat & Actions',
    signature: 'heal(expr: number | min..max | formula, scope: Scope)',
    summary: 'Restores HP to the target(s), clamped at their maxHp.',
    params: [
      { name: 'expr', type: 'number | range | formula', description: 'e.g. 8, 5..9, or Charge * 2' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: ['heal(5..9, self)', 'heal(Burn.potency * 2, all_ally)'],
  },
  {
    id: 'shield',
    name: 'shield',
    category: 'Combat & Actions',
    signature: 'shield(expr: number | min..max | formula, scope: Scope)',
    summary: 'Grants temporary Shield to the target(s) that absorbs incoming damage before HP.',
    params: [
      { name: 'expr', type: 'number | range | formula', description: 'e.g. 5, 4..7, or Charge * 3' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: ['shield(4..7, self)', 'shield(Charge * 3, self)'],
  },
  {
    id: 'buff',
    name: 'buff',
    category: 'Combat & Actions',
    signature: 'buff(stat: string, amount: number, turns: number, scope: Scope)',
    summary: 'Applies a temporary stat or AC modifier to target(s) for N turns.',
    params: [
      { name: 'stat', type: '"str" | "dex" | "con" | "int" | "wis" | "cha" | "ac"', description: 'Stat to modify' },
      { name: 'amount', type: 'number', description: 'Positive or negative modifier (e.g. +2 or -1)' },
      { name: 'turns', type: 'number', description: 'Duration in turns' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: ['buff("ac", +2, 2, self)', 'buff("str", +3, 3, all_ally)'],
  },
  {
    id: 'log',
    name: 'log',
    category: 'Combat & Actions',
    signature: 'log(message: string)',
    summary: 'Prints a custom narrative message to the Session Log.',
    params: [{ name: 'message', type: 'string', description: 'Text to display in the log' }],
    examples: ['log("Dawnlight Execution triggered!")'],
  },
  {
    id: 'if_elif_else',
    name: 'if / elif / else',
    category: 'Control Flow',
    signature: 'if <condition>:\n  ...\nelif <condition>:\n  ...\nelse:\n  ...',
    summary: 'Python-style conditional branching with unlimited elif branches and an optional else fallback. Uses 2-space indentation.',
    examples: [
      'if has_item("Sunstone Shard", 1):\n  dmg(20, target)\nelif target.hp < 50%:\n  dmg(10..14, target)\nelse:\n  dmg(6..8, target)',
    ],
  },
  {
    id: 'for_range',
    name: 'for _ in range(N)',
    category: 'Control Flow',
    signature: 'for _ in range(count: number):',
    summary: 'Repeats the indented block N times (1–10), ideal for multi-hit skills.',
    params: [{ name: 'count', type: 'number', description: 'Number of repetitions (1–10)' }],
    examples: ['for _ in range(3):\n  dmg(3..5, target)'],
  },
  {
    id: 'add_stack',
    name: 'add_stack / set_stack',
    category: 'Variables & Stacks',
    signature: 'add_stack(varName: string, potency: number, count: number, scope: Scope)',
    summary: 'Adds to (or sets) a Potency & Count stack on the target(s). If Count reaches 0, Potency resets to 0.',
    params: [
      { name: 'varName', type: 'string', description: 'Name of the stack (e.g. "Burn", "Bleed", "Poise")' },
      { name: 'potency', type: 'number', description: 'Potency delta (or new value for set_stack)' },
      { name: 'count', type: 'number', description: 'Count delta (or new value for set_stack)' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: [
      'add_stack("Burn", 4, 2, target)',
      'add_stack("Burn", 0, -1, self)',
      'set_stack("Burn", 0, 0, target)',
    ],
  },
  {
    id: 'add_var',
    name: 'add_var / set_var',
    category: 'Variables & Stacks',
    signature: 'add_var(varScope: "global" | "local", varName: string, amount: number, targetScope?: Scope)',
    summary: 'Modifies a single-value Global (scenario-wide) or Local (per-unit) variable.',
    params: [
      { name: 'varScope', type: '"global" | "local"', description: 'Whether the variable is global or per-combatant' },
      { name: 'varName', type: 'string', description: 'Variable name (e.g. "Doom", "Charge")' },
      { name: 'amount', type: 'number', description: 'Amount to add or set' },
      { name: 'targetScope', type: 'Scope (local only)', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: [
      'add_var("global", "Doom", 1)',
      'set_var("local", "Charge", 5, self)',
    ],
  },
  {
    id: 'deal_var',
    name: 'deal_var',
    category: 'Variables & Stacks',
    signature: 'deal_var(varScope: "global" | "local", varName: string, field: "potency" | "count" | "value", scope: Scope)',
    summary: 'Deals damage equal to a variable field (shorthand alternative to dmg(Var.field, scope)).',
    examples: ['deal_var("local", "Burn", "potency", target)'],
  },
  {
    id: 'has_item',
    name: 'has_item',
    category: 'Items & Inventory',
    signature: 'has_item(itemName: string, minQty?: number): boolean',
    summary: 'Condition that returns true if the party bag contains at least minQty of the named item (case-insensitive).',
    params: [
      { name: 'itemName', type: 'string', description: 'Exact name of the item' },
      { name: 'minQty', type: 'number', description: 'Minimum quantity required (defaults to 1)' },
    ],
    returns: 'boolean (use inside if / elif)',
    examples: ['if has_item("Sunstone Shard", 1):\n  take_item("Sunstone Shard", 1)\n  dmg(25, target)'],
  },
  {
    id: 'give_gold_take_gold',
    name: 'give_gold / take_gold',
    category: 'Items & Inventory',
    signature: 'give_gold(amount: number) | take_gold(amount: number)',
    summary: 'Awards Gold to or deducts Gold from the party purse.',
    params: [
      { name: 'amount', type: 'number', description: 'Gold amount to add or subtract' },
    ],
    examples: [
      'give_gold(25)',
      'take_gold(10)',
    ],
  },
  {
    id: 'cure',
    name: 'cure',
    category: 'Combat & Actions',
    signature: 'cure(varName: string | "all", scope: Scope)',
    summary: 'Clears a specific status stack (e.g. "Burn", "Bleed") or "all" local status stacks on the target(s).',
    params: [
      { name: 'varName', type: 'string', description: 'Variable name to cleanse, or "all"' },
      { name: 'scope', type: 'Scope', description: 'self, target, all_allies, or all_enemies' },
    ],
    examples: [
      'cure("Burn", all_allies)',
      'cure("all", self)',
    ],
  },
  {
    id: 'revive',
    name: 'revive',
    category: 'Combat & Actions',
    signature: 'revive(hp: number, scope: Scope)',
    summary: 'Revives defeated (0 HP) units in the target scope with the specified HP.',
    params: [
      { name: 'hp', type: 'number', description: 'HP restored on revival (clamped to maxHp)' },
      { name: 'scope', type: 'Scope', description: 'all_allies, target, self, or all_enemies' },
    ],
    examples: ['revive(18, all_allies)'],
  },
  {
    id: 'give_take_item',
    name: 'give_item / take_item',
    category: 'Items & Inventory',
    signature: 'give_item(itemName: string, qty: number)\ntake_item(itemName: string, qty: number)',
    summary: 'Adds or removes items from the party inventory bag.',
    params: [
      { name: 'itemName', type: 'string', description: 'Item name' },
      { name: 'qty', type: 'number', description: 'Quantity to give or take' },
    ],
    examples: ['give_item("Crimson Vitality Vial", 1)', 'take_item("Flower", 5)'],
  },
  {
    id: 'flip_coins',
    name: 'flip_coins',
    category: 'Luck & Coins',
    signature: 'flip_coins(coins: number, headsChanceFormula: string):\n  if_heads:\n    ...\n  if_tails:\n    ...',
    summary: 'Flips N coins where each coin’s Heads % is computed from a formula (clamped 0–100%), running if_heads or if_tails per flip.',
    params: [
      { name: 'coins', type: 'number', description: 'Number of coins to flip (1–10)' },
      { name: 'headsChanceFormula', type: 'string', description: 'Formula for Heads % (e.g. "50 + Sanity * 2")' },
    ],
    examples: [
      'flip_coins(2, "50 + Sanity * 2"):\n  if_heads:\n    dmg(6..10, target)\n  if_tails:\n    log("Tails!")',
    ],
  },
  {
    id: 'luck_conditions',
    name: 'Luck Conditions (d20 / coin)',
    category: 'Luck & Coins',
    signature: 'd20 >= 12 | coin == "Heads"',
    summary: 'Inline luck conditions usable inside if / elif statements.',
    examples: [
      'if d20 >= 15:\n  dmg(18, target)',
      'if coin == "Heads":\n  heal(10, self)',
    ],
  },
  {
    id: 'scopes',
    name: 'Scopes (target, self, all_enemy, all_ally)',
    category: 'Properties & Scopes',
    signature: 'target | self | all_enemy | all_ally',
    summary: 'Defines which combatant(s) receive an effect. all_enemies and all_allies are also accepted.',
    examples: ['dmg(8..12, all_enemy)', 'heal(5..8, all_ally)'],
  },
  {
    id: 'unit_props',
    name: 'Unit & Variable Properties',
    category: 'Properties & Scopes',
    signature: 'actor.hp | target.hp | target.ac | target.shield | Var.potency | Var.count | global.Var.value',
    summary: 'Readable properties inside conditions and math formulas.',
    examples: [
      'if target.hp < 50%:\n  dmg(10 * Burn.potency, target)',
      'if global.Doom.value >= 3:\n  dmg(global.Doom.value * 2, all_enemy)',
    ],
  },
  {
    id: 'hooks_overview',
    name: 'Lifecycle Hooks (Combat & Turn)',
    category: 'Formulas & Hooks',
    signature: 'On Combat Start | On Combat End | On Turn Start | On Turn End',
    summary: 'Attach scripts to Characters, Enemies, or Global Rules to run automatically when combat starts/ends or at the start/end of every turn.',
    examples: [
      '# Example Global On Turn End (Burn tick):\nif actor.Burn.count > 0:\n  dmg(actor.Burn.potency, self)\n  add_stack("Burn", 0, -1, self)',
    ],
  },
];
