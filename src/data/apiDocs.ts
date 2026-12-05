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
    | 'Formulas & Hooks'
    | 'Map & Grid';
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
  'Map & Grid',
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
      { name: 'expr', type: 'number | range | formula', description: 'e.g. 10, 6..10, 10 * Burn["dmg"], or Burn["turns"] * Burn["dmg"]' },
      { name: 'scope', type: 'Scope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: [
      'dmg(10, self)',
      'dmg(6..10, target)',
      'dmg(10 * Burn["dmg"], target)',
      'dmg(Burn["turns"] * Burn["dmg"], all_enemy)',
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
    examples: ['heal(5..9, self)', 'heal(Burn["dmg"] * 2, all_ally)'],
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
    id: 'dict_assign',
    name: 'Dictionary Variables (dict["key"])',
    category: 'Variables & Stacks',
    signature: 'scope.VarName["key"] += amount | scope.VarName["key"] = value | scope.VarName["key"] -= amount',
    summary: 'Reads or mutates custom key-value pairs inside a Python-style Dictionary variable on target, self, all_enemy, all_ally, or global.',
    params: [
      { name: 'scope', type: 'target | self | all_enemy | all_ally | global', description: 'Which unit(s) or global state to modify' },
      { name: 'VarName', type: 'identifier', description: 'Dictionary variable name (e.g. Burn, Bleed, Quest)' },
      { name: 'key', type: 'string', description: 'Any custom key (e.g. "dmg", "turns", "stage")' },
      { name: 'amount', type: 'number', description: 'Integer value to add, subtract, or assign' },
    ],
    examples: [
      'target.Burn["dmg"] += 4',
      'target.Burn["turns"] += 2',
      'self.Burn["turns"] -= 1',
      'global.Quest["stage"] = 2',
    ],
  },
  {
    id: 'var_apply',
    name: 'var_apply (Apply Declared Variable)',
    category: 'Variables & Stacks',
    signature: 'var_apply(varScope: "global" | "local", varName: string, values: number | {key: number}, op: "add" | "set", targetScope?: Scope)',
    summary:
      'Applies a variable declared in the Variables & Rules tab. For Dictionary variables (e.g. Burn {dmg, count}), sets or adds all keys in one block; for Single variables (e.g. Doom), updates the single value.',
    params: [
      { name: 'varScope', type: '"global" | "local"', description: 'Scope defined in Variables & Rules' },
      { name: 'varName', type: 'string', description: 'Declared variable name (e.g. "Burn", "Wound", "Doom")' },
      { name: 'values', type: 'number | {key: number}', description: 'Single value or dictionary key deltas/values' },
      { name: 'op', type: '"add" | "set"', description: 'Add to existing values (+=) or overwrite (=)' },
      { name: 'targetScope', type: 'Scope (local only)', description: 'target, self, all_enemy, all_ally, lowest_hp_ally, lowest_sp_ally, lowest_mana_ally' },
    ],
    examples: [
      'var_apply("local", "Burn", {dmg: 3, count: 2}, "add", target)',
      'var_apply("global", "Doom", 1, "add", self)',
    ],
  },
  {
    id: 'var_unit',
    name: 'var (Unit-Exclusive Local Variable)',
    category: 'Variables & Stacks',
    signature: 'var(varName: string, op: "+=" | "=", amount: number, targetScope?: Scope)',
    summary:
      'Creates or modifies a unit-exclusive local counter or tag (such as Charge, Marked, or Combo) directly on the actor or target without needing a global declaration.',
    params: [
      { name: 'varName', type: 'string', description: 'Local variable name (e.g. "Charge", "Marked")' },
      { name: 'op', type: '"+=" | "="', description: 'Increment (+=) or set (=)' },
      { name: 'amount', type: 'number', description: 'Numeric value or delta' },
      { name: 'targetScope', type: 'Scope', description: 'self, target, all_ally, all_enemy, etc.' },
    ],
    examples: [
      'var("Charge", "+=", 1, self)',
      'var("Marked", "=", 1, target)',
    ],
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
      { name: 'headsChanceFormula', type: 'string', description: 'Formula for Heads % (e.g. "50 + SP * 2")' },
    ],
    examples: [
      'flip_coins(2, "50 + SP * 2"):\n  if_heads:\n    dmg(6..10, target)\n  if_tails:\n    log("Tails!")',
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
    name: 'Scopes (target, self, all_enemy, all_ally, lowest_*_ally)',
    category: 'Properties & Scopes',
    signature: 'target | self | all_enemy | all_ally | lowest_hp_ally | lowest_sp_ally | lowest_mana_ally',
    summary:
      'Defines which combatant(s) receive an effect. Use lowest_hp_ally, lowest_sp_ally, or lowest_mana_ally to target the living ally with the lowest HP%, SP%, or Mana%.',
    examples: [
      'dmg(8..12, all_enemy)',
      'heal(5..8, lowest_hp_ally)',
      'heal_sp("dmgDealt * 0.2", lowest_sp_ally)',
    ],
  },
  {
    id: 'unit_props',
    name: 'Unit & Variable Properties',
    category: 'Properties & Scopes',
    signature: 'actor.hp | actor.sp | actor.mana | target.hp | dmgDealt | lastDmg | Var["key"] | global.Var.value',
    summary:
      'Readable properties inside conditions and math formulas. SP, maxSP, Mana, maxMana, dmgDealt (cumulative damage dealt so far in the skill), and lastDmg (most recent hit damage) are available as standalone identifiers.',
    examples: [
      'if target.hp < 50%:\n  dmg(10 * Burn["dmg"], target)',
      'if global.Doom.value >= 3:\n  dmg(global.Doom.value * 2, all_enemy)',
      'flip_coins(1, "50 + SP * 2"):\n  if_heads:\n    heal_sp("dmgDealt * 0.2", lowest_sp_ally)',
    ],
  },
  {
    id: 'heal_sp_mana',
    name: 'Restore Sanity (SP) & Mana',
    category: 'Combat & Actions',
    signature: 'heal_sp(amount, scope) | heal_mana(amount, scope)',
    summary: 'Restores Sanity (SP) or Mana up to the target unit\'s maxSp / maxMana. Great for Turn Start Scripts or restorative skills/items.',
    params: [
      { name: 'amount', type: 'number | range | formula', description: 'e.g. 15, 10..20, or "level * 3"' },
      { name: 'scope', type: 'TargetScope', description: 'target, self, all_enemy, or all_ally' },
    ],
    examples: [
      '# Global Turn Start SP regen:\nheal_sp(15, self)',
      '# Arcane Meditation skill:\nheal_mana(20, self)',
    ],
  },
  {
    id: 'skip_turn',
    name: 'Skip Turn (with Optional Stack Cost)',
    category: 'Combat & Actions',
    signature: 'skip_turn(turns, scope[, "local"|"global", "VarName", cost])',
    summary: 'Stuns target(s) so their upcoming turn(s) are skipped. Optionally requires and consumes X stacks of a variable from the caster.',
    params: [
      { name: 'turns', type: 'number', description: 'Number of turns to skip (1+)' },
      { name: 'scope', type: 'TargetScope', description: 'target, self, all_enemy, or all_ally' },
      { name: 'stackScope / stackVar / stackCost', type: 'optional', description: 'Variable scope, name, and stack cost required on caster' },
    ],
    examples: [
      'skip_turn(1, target)',
      'skip_turn(1, target, "local", "Focus", 2)',
    ],
  },
  {
    id: 'hooks_overview',
    name: 'Lifecycle Hooks (Combat & Turn)',
    category: 'Formulas & Hooks',
    signature: 'On Combat Start | On Combat End | On Turn Start | On Turn End',
    summary: 'Attach scripts to Characters, Enemies, or Global Rules to run automatically when combat starts/ends or at the start/end of every turn.',
    examples: [
      '# Example Global On Turn End (Burn tick):\nif actor.Burn["turns"] > 0:\n  dmg(actor.Burn["dmg"], self)\n  self.Burn["turns"] -= 1',
    ],
  },
  {
    id: 'locked_doors',
    name: 'Conditional Locked Doors',
    category: 'Map & Grid',
    signature: 'kind: "door" + doorCondition (has_item | enemy_defeated | event_resolved | global_var)',
    summary:
      'Placed in Map Editor via Locked Door (🔒). Blocks movement until its unlock condition is satisfied, toggling open (🔓) automatically or unlocked via [E] / Interact when holding a key.',
    params: [
      { name: 'has_item', type: 'itemName, minQty, consumeKey', description: 'Unlocks when party holds the key/item (optionally consumes it on interact)' },
      { name: 'enemy_defeated', type: 'placementId', description: 'Unlocks when the linked Enemy Node is defeated' },
      { name: 'event_resolved', type: 'placementId', description: 'Unlocks when the linked Event Trigger is resolved' },
      { name: 'global_var', type: 'varName, field?, op, value', description: 'Unlocks when a global variable or dict key satisfies the comparison' },
    ],
    examples: [
      '{ kind: "has_item", itemName: "Bastion Gate Key", minQty: 1, consumeKey: true }',
      '{ kind: "enemy_defeated", placementId: "ae_p2_boss" }',
      '{ kind: "global_var", varName: "Quest", field: "stage", op: ">=", value: 1 }',
    ],
  },
  {
    id: 'event_triggers',
    name: 'Event Triggers (0-Action, Choices & Combat)',
    category: 'Map & Grid',
    signature: 'kind: "event" + eventChoices[] + enemyIds[]',
    summary:
      'Placed in Map Editor via Event / Gate Trigger. Supports 0-action narrative popups (with a Continue button), optional On-Event Combat (enemyIds), and "+ Add Action" presets (Direct, Luck d20, Coin Toss, Combat) with On-Success / On-Fail enemy pickers.',
    examples: [
      '0 actions + no enemies -> Narrative briefing popup with Continue button',
      '0 actions + enemyIds -> Narrative ambush popup that starts combat on Continue',
      'With actions -> Player picks Direct, d20 Check, or Coin Toss choices',
    ],
  },
  {
    id: 'play_mode_2d',
    name: '2D Exploration, Sight Cones & Directional Encounters',
    category: 'Map & Grid',
    signature: 'WASD/Arrows + [E] Interact | Mobile Joystick + Interact | 90° Sight Cones',
    summary:
      'Play Mode runs at 60fps with smooth 2D movement (no grid stepping), [E] / Interact button for Chests, Shops, Events, Doors, and Portals, directional enemy sight cones, d20 Backstab rolls, and customizable rules in Variables & Rules.',
    examples: [
      'Backstab (player_behind): d20 >= backstabSuccessMin -> Hero Ambush; <= backstabFumbleMax -> Enemy Advantage; else normal combat',
      'Front Clash: Level-difference coin flip; Enemy from behind: immediate Enemy Advantage',
    ],
  },
  {
    id: 'play_sound_api',
    name: 'Audio & Sounds API (play_sound)',
    category: 'Combat & Actions',
    signature: 'play_sound("soundId_or_name"[, volume])',
    summary:
      'Plays a built-in starter SFX (sfx_hit, sfx_magic, sfx_heal, sfx_coin, sfx_dice, sfx_chest, sfx_door, sfx_trap, sfx_victory, sfx_ambush) or any uploaded audio clip in your Media Pool.',
    examples: [
      'play_sound("sfx_magic")',
      'play_sound("Dragon Roar", 0.8)',
    ],
  },
  {
    id: 'custom_ground_api',
    name: 'Custom Ground Types & Media Pool',
    category: 'Map & Grid',
    signature: 'customTerrains[] + mediaPool[] (passable, passableCondition, speedMultiplier, damageOnTouch, onTouchBlocks)',
    summary:
      'Create unlimited custom ground tiles in Map Editor with uploaded or pixel-drawn textures from Media Pool, conditional passability (e.g. requires Fire Boots), movement speed multipliers, touch damage/cooldown, sound, and full onTouch scripts.',
    examples: [
      'Mud: speedMultiplier = 0.55, onTouchSoundId = "sfx_trap"',
      'Sacred Spring: passable = true, touchCooldownSec = 2, onTouchBlocks = [heal(5, self), heal_mana(5, self)]',
    ],
  },
  {
    id: 'enemy_skill_sequence_api',
    name: 'Enemy Skill Sequences & Smart Target Selection',
    category: 'Map & Grid',
    signature: 'enemySkillSequences[slotIdx] = [{ skillId, targetRule }]',
    summary:
      'Configure an ordered, looping Skill Sequence for each enemy slot in a Map Enemy Node, with optional per-step Target Rules (auto, lowest_hp, highest_hp, random, self, lowest_hp_ally, unbuffed_ally). Unconfigured slots or unaffordable sequences fall back to priority-based Smart AI (heal/shield injured allies, buff unbuffed allies/self, or attack heroes).',
    examples: [
      'Slot #1 (Shaman): #1 War Cry (unbuffed_ally) -> #2 Healing Mist (lowest_hp_ally) -> #3 Shadow Bolt (lowest_hp)',
      'Empty sequence -> Smart AI (heals < 60% HP allies, ~30% buff/shield, else tactical attack)',
    ],
  },
  {
    id: 'decorations_api',
    name: 'Map Decorations (50 Props) & Persistent Events',
    category: 'Map & Grid',
    signature: 'kind: "decoration" (passable, blocksSight, interactable, persistAfterResolve, onInteractBlocks)',
    summary:
      'Place 50 categorized decorations (Nature, Dungeon & Ruins, Town & Interior, Magic & Shrines, Lighting & Utility) on any terrain tile. Configure per-prop Passable, Blocks Enemy Sight, Interactable ([E]) with Narrative/Choices/Script, and Stay on Map vs Disappear (also available on Event Triggers).',
    examples: [
      'Wall Torch / Sewage Cover: passable = true, blocksSight = false',
      'Stone Fountain: passable = false, interactable = true, persistAfterResolve = true, onInteractBlocks = [heal(10, all_ally)]',
    ],
  },
];
