import type { Scenario, TerrainType } from '../types/scenario';

function buildRectTiles(
  w: number,
  h: number,
  base: TerrainType,
  overrides: Array<{ x: number; y: number; w?: number; h?: number; tile: TerrainType }>
): TerrainType[] {
  const tiles: TerrainType[] = Array(w * h).fill(base);
  for (let x = 0; x < w; x++) {
    tiles[x] = 'wall';
    tiles[(h - 1) * w + x] = 'wall';
  }
  for (let y = 0; y < h; y++) {
    tiles[y * w] = 'wall';
    tiles[y * w + (w - 1)] = 'wall';
  }
  for (const ov of overrides) {
    const rw = ov.w ?? 1;
    const rh = ov.h ?? 1;
    for (let dy = 0; dy < rh; dy++) {
      for (let dx = 0; dx < rw; dx++) {
        const tx = ov.x + dx;
        const ty = ov.y + dy;
        if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
          tiles[ty * w + tx] = ov.tile;
        }
      }
    }
  }
  return tiles;
}

const CROSSROADS_TILES = buildRectTiles(24, 18, 'grass', [
  { x: 2, y: 8, w: 20, h: 3, tile: 'stone' },
  { x: 4, y: 4, w: 4, h: 4, tile: 'stone' },
  { x: 11, y: 2, w: 2, h: 6, tile: 'water' },
  { x: 11, y: 11, w: 2, h: 5, tile: 'water' },
  { x: 11, y: 8, w: 2, h: 3, tile: 'door' },
  { x: 16, y: 5, w: 5, h: 9, tile: 'stone' },
  { x: 17, y: 7, w: 1, h: 1, tile: 'trap' },
]);

const FOUNDRY_TILES = buildRectTiles(22, 16, 'stone', [
  { x: 5, y: 2, w: 4, h: 4, tile: 'lava' },
  { x: 6, y: 3, w: 2, h: 2, tile: 'stone' },
  { x: 10, y: 2, w: 1, h: 5, tile: 'wall' },
  { x: 10, y: 10, w: 1, h: 5, tile: 'wall' },
  { x: 10, y: 7, w: 1, h: 3, tile: 'door' },
  { x: 14, y: 4, w: 3, h: 2, tile: 'lava' },
  { x: 14, y: 10, w: 3, h: 2, tile: 'lava' },
  { x: 15, y: 8, w: 1, h: 1, tile: 'trap' },
]);

const SANCTUM_TILES = buildRectTiles(20, 16, 'stone', [
  { x: 3, y: 3, w: 14, h: 10, tile: 'stone' },
  { x: 4, y: 4, w: 2, h: 2, tile: 'lava' },
  { x: 4, y: 10, w: 2, h: 2, tile: 'lava' },
  { x: 14, y: 4, w: 2, h: 2, tile: 'lava' },
  { x: 14, y: 10, w: 2, h: 2, tile: 'lava' },
  { x: 9, y: 7, w: 1, h: 1, tile: 'trap' },
]);

export const SHOWCASE_CAMPAIGN: Scenario = {
  meta: {
    id: 'chronicles-of-emberfall-01',
    name: 'Chronicles of Emberfall (10-Min Showcase)',
    author: 'D&D Scenario Studio',
    version: '2.0.0',
    summary:
      'A 10-minute 3-area campaign showcasing multi-enemy nodes, ambush vs direct encounters, SP/Mana skills, melee/magic animations, variable stacks, and item checks.',
  },
  worldMarkdown: `# Chronicles of Emberfall

## Overview
Deep beneath the **Ashen Crossroads** lies the **Sunken Foundry**, where **Ignis, Warden of Emberfall** has rekindled the ancient forge. Lead a 3-hero expedition across three connected areas, uncover the **Ember Sigil**, and defeat Ignis before the Doom counter overwhelms the valley.

## Featured Mechanics
- **3-Hero Party** with adjustable **SP / Mana**, **Melee Slide**, **Ranged Bolt**, **Magic Spell**, and **Support Aura** animations.
- **Multi-Enemy Nodes** with **Ambushable** patrols and **Direct Fight** guardians.
- **Status Stacks & Variables**: Build **Burn**, **Bleed**, and **Sanity**, then detonate stacks with formula skills.
- **Item Checks**: Collect the **Ember Sigil** in Area 2 to unlock bonus damage on *Relic Strike*.`,
  variables: [
    {
      id: 'var_burn',
      name: 'Burn',
      scope: 'local',
      mode: 'potency_count',
      initialPotency: 0,
      initialCount: 0,
      description: 'Stacking fire potency & count that can be detonated by skills.',
    },
    {
      id: 'var_bleed',
      name: 'Bleed',
      scope: 'local',
      mode: 'potency_count',
      initialPotency: 0,
      initialCount: 0,
      description: 'Wound stacks inflicted by melee strikes.',
    },
    {
      id: 'var_sanity',
      name: 'Sanity',
      scope: 'local',
      mode: 'single',
      initialValue: 5,
      description: 'Increases Heads probability in weighted coin-flip skills.',
    },
    {
      id: 'var_doom',
      name: 'Doom',
      scope: 'global',
      mode: 'single',
      initialValue: 0,
      description: 'Rises during boss encounters and empowers trap hazards.',
    },
  ],
  rules: {
    coinHeadsFormula: '50 + Sanity * 2',
    trapDc: 11,
    trapDamageFormula: '4 + Doom',
    turnOrderMode: 'initiative',
    critMin: 20,
    fumbleMax: 1,
    customDiceSides: [4, 6, 8, 10, 12, 20, 100],
  },
  characters: [
    {
      id: 'char_rowan',
      name: 'Rowan Vance',
      role: 'Vanguard',
      level: 4,
      maxHp: 42,
      maxSp: 100,
      spRegen: 20,
      ac: 16,
      stats: { str: 16, dex: 12, con: 15, int: 10, wis: 11, cha: 12 },
      backstory: 'A seasoned shield-bearer sworn to seal the Sunken Foundry.',
      skills: [
        {
          id: 'sk_rowan_cleave',
          name: 'Iron Cleave',
          description: 'Close-range slash that inflicts Bleed stacks.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [
            { id: 'b_rc_1', type: 'damage', min: 6, max: 9, scope: 'target' },
            { id: 'b_rc_2', type: 'stack_mod', varName: 'Bleed', potencyDelta: 2, countDelta: 2, op: 'add', targetScope: 'target' },
          ],
        },
        {
          id: 'sk_rowan_surge',
          name: 'Blazing Surge',
          description: 'Deals bonus damage scaling with Burn and executes wounded foes.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 25,
          blocks: [
            { id: 'b_rs_1', type: 'damage', min: 0, max: 0, formula: '8 + Burn.potency * 2', scope: 'target' },
            { id: 'b_rs_2', type: 'stack_mod', varName: 'Burn', potencyDelta: 3, countDelta: 2, op: 'add', targetScope: 'target' },
            {
              id: 'b_rs_3',
              type: 'if',
              condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
              thenBlocks: [{ id: 'b_rs_4', type: 'damage', min: 5, max: 7, scope: 'target' }],
              elifBranches: [],
              elseBlocks: [],
            },
          ],
        },
        {
          id: 'sk_rowan_aegis',
          name: 'Aegis Stance',
          description: 'Raises shield and bolsters AC for 2 turns.',
          target: 'self',
          attackType: 'support',
          spCost: 20,
          blocks: [
            { id: 'b_ra_1', type: 'shield', min: 6, max: 9, scope: 'self' },
            { id: 'b_ra_2', type: 'buff', stat: 'ac', amount: 2, turns: 2, scope: 'self' },
          ],
        },
      ],
    },
    {
      id: 'char_seraphina',
      name: 'Seraphina Vey',
      role: 'Pyromancer',
      level: 4,
      maxHp: 28,
      maxSp: 120,
      spRegen: 25,
      ac: 13,
      stats: { str: 8, dex: 14, con: 12, int: 17, wis: 13, cha: 14 },
      backstory: 'An arcane scholar who channels volatile fire stacks.',
      skills: [
        {
          id: 'sk_sera_bolt',
          name: 'Ember Bolt',
          description: 'Launches a fiery bolt that builds Burn Potency & Count.',
          target: 'single_enemy',
          attackType: 'magic',
          spCost: 10,
          blocks: [
            { id: 'b_sb_1', type: 'damage', min: 5, max: 8, scope: 'target' },
            { id: 'b_sb_2', type: 'stack_mod', varName: 'Burn', potencyDelta: 4, countDelta: 2, op: 'add', targetScope: 'target' },
          ],
        },
        {
          id: 'sk_sera_detonate',
          name: 'Inferno Detonation',
          description: 'Detonates Burn stacks across all living enemies.',
          target: 'all_enemies',
          attackType: 'magic',
          spCost: 40,
          blocks: [
            { id: 'b_sd_1', type: 'damage', min: 0, max: 0, formula: '4 + Burn.potency * Burn.count', scope: 'all_enemies' },
            { id: 'b_sd_2', type: 'log', message: 'Inferno Detonation erupts across all enemies!' },
          ],
        },
        {
          id: 'sk_sera_coin',
          name: 'Coin of Fate',
          description: 'Weighted 2-coin toss: Heads strike, Tails mend.',
          target: 'single_enemy',
          attackType: 'ranged',
          spCost: 20,
          blocks: [
            {
              id: 'b_sc_1',
              type: 'coin_flip',
              coins: 2,
              headsChanceFormula: '50 + Sanity * 2',
              onHeads: [{ id: 'b_sc_h', type: 'damage', min: 6, max: 9, scope: 'target' }],
              onTails: [{ id: 'b_sc_t', type: 'heal', min: 4, max: 6, scope: 'self' }],
            },
          ],
        },
      ],
    },
    {
      id: 'char_theron',
      name: 'Theron Dusk',
      role: 'Scout',
      level: 4,
      maxHp: 32,
      maxSp: 100,
      spRegen: 20,
      ac: 15,
      stats: { str: 12, dex: 17, con: 12, int: 13, wis: 14, cha: 11 },
      backstory: 'A sharp-eyed tracker who exploits relics and enemy wounds.',
      skills: [
        {
          id: 'sk_theron_shot',
          name: 'Quick Shot',
          description: 'Ranged bolt that steadies Sanity.',
          target: 'single_enemy',
          attackType: 'ranged',
          spCost: 0,
          blocks: [
            { id: 'b_ts_1', type: 'damage', min: 5, max: 8, scope: 'target' },
            { id: 'b_ts_2', type: 'var_mod', varScope: 'local', varName: 'Sanity', op: 'add', amount: 2, targetScope: 'self' },
          ],
        },
        {
          id: 'sk_theron_relic',
          name: 'Relic Strike',
          description: 'Deals massive damage if carrying the Ember Sigil or if target is Bleeding.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 20,
          blocks: [
            {
              id: 'b_tr_1',
              type: 'if',
              condition: { kind: 'has_item', itemName: 'Ember Sigil', minQty: 1 },
              thenBlocks: [{ id: 'b_tr_2', type: 'damage', min: 13, max: 17, scope: 'target' }],
              elifBranches: [
                {
                  id: 'b_tr_el',
                  condition: { kind: 'var_cmp', subject: 'target', varName: 'Bleed', field: 'count', op: '>', value: 0 },
                  blocks: [{ id: 'b_tr_3', type: 'damage', min: 9, max: 12, scope: 'target' }],
                },
              ],
              elseBlocks: [{ id: 'b_tr_4', type: 'damage', min: 6, max: 8, scope: 'target' }],
            },
          ],
        },
        {
          id: 'sk_theron_triage',
          name: 'Field Triage',
          description: 'Heals the entire party.',
          target: 'all_allies',
          attackType: 'support',
          spCost: 25,
          blocks: [{ id: 'b_tt_1', type: 'heal', min: 7, max: 10, scope: 'all_allies' }],
        },
      ],
    },
  ],
  enemies: [
    {
      id: 'en_imp',
      name: 'Cinder Imp',
      tier: 'minion',
      maxHp: 18,
      maxSp: 80,
      spRegen: 15,
      ac: 12,
      initiativeBonus: 2,
      description: 'Agile fire sprite that hurls sparks.',
      combatSkills: [
        {
          id: 'sk_imp_spark',
          name: 'Spark Toss',
          description: 'Ranged fire bolt that adds Burn.',
          target: 'single_enemy',
          attackType: 'magic',
          spCost: 0,
          blocks: [
            { id: 'b_is_1', type: 'damage', min: 3, max: 5, scope: 'target' },
            { id: 'b_is_2', type: 'stack_mod', varName: 'Burn', potencyDelta: 2, countDelta: 1, op: 'add', targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'en_marauder',
      name: 'Ashbound Marauder',
      tier: 'standard',
      maxHp: 28,
      maxSp: 90,
      spRegen: 15,
      ac: 14,
      initiativeBonus: 1,
      description: 'Armored raider wielding jagged blades.',
      combatSkills: [
        {
          id: 'sk_mar_slash',
          name: 'Jagged Slash',
          description: 'Heavy melee strike that inflicts Bleed.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [
            { id: 'b_ms_1', type: 'damage', min: 5, max: 8, scope: 'target' },
            { id: 'b_ms_2', type: 'stack_mod', varName: 'Bleed', potencyDelta: 2, countDelta: 1, op: 'add', targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'en_sentinel',
      name: 'Obsidian Sentinel',
      tier: 'elite',
      maxHp: 44,
      maxSp: 100,
      spRegen: 20,
      ac: 16,
      initiativeBonus: 0,
      description: 'Construct guarding the Sunken Foundry.',
      combatSkills: [
        {
          id: 'sk_sent_slam',
          name: 'Foundry Slam',
          description: 'Crushing melee blow.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [{ id: 'b_ss_1', type: 'damage', min: 7, max: 11, scope: 'target' }],
        },
        {
          id: 'sk_sent_ward',
          name: 'Molten Carapace',
          description: 'Raises defensive shielding.',
          target: 'self',
          attackType: 'support',
          spCost: 20,
          blocks: [{ id: 'b_sw_1', type: 'shield', min: 6, max: 9, scope: 'self' }],
        },
      ],
    },
    {
      id: 'en_ignis',
      name: 'Ignis, Warden of Emberfall',
      tier: 'boss',
      maxHp: 75,
      maxSp: 150,
      spRegen: 25,
      ac: 16,
      initiativeBonus: 3,
      description: 'Master of the Sunken Foundry. Raises Doom at combat start.',
      onCombatStart: [
        { id: 'b_ig_cs', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 1, targetScope: 'self' },
      ],
      combatSkills: [
        {
          id: 'sk_ignis_halberd',
          name: 'Ember Halberd',
          description: 'Sweeping melee strike.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [
            { id: 'b_ih_1', type: 'damage', min: 8, max: 12, scope: 'target' },
            { id: 'b_ih_2', type: 'stack_mod', varName: 'Burn', potencyDelta: 3, countDelta: 2, op: 'add', targetScope: 'target' },
          ],
        },
        {
          id: 'sk_ignis_nova',
          name: 'Furnace Nova',
          description: 'Scorches the entire party.',
          target: 'all_enemies',
          attackType: 'magic',
          spCost: 35,
          blocks: [
            { id: 'b_in_1', type: 'damage', min: 5, max: 8, scope: 'all_enemies' },
            { id: 'b_in_2', type: 'log', message: 'Ignis unleashes Furnace Nova!' },
          ],
        },
      ],
    },
  ],
  chests: [
    {
      id: 'chest_supply',
      name: 'Vanguard Supply Cache',
      description: 'Packed with healing vials and mana crystals.',
      locked: false,
      goldRange: { min: 25, max: 45 },
      items: [
        {
          id: 'itm_vial',
          name: 'Crimson Vitality Vial',
          type: 'consumable',
          rarity: 'uncommon',
          description: 'Restores 10-14 HP.',
          quantityMin: 2,
          quantityMax: 2,
          dropChance: 100,
          useBlocks: [{ id: 'b_vial_1', type: 'heal', min: 10, max: 14, scope: 'self' }],
        },
        {
          id: 'itm_crystal',
          name: 'Sanity Crystal',
          type: 'consumable',
          rarity: 'rare',
          description: 'Grants +5 Shield and +4 Sanity.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
          useBlocks: [
            { id: 'b_cry_1', type: 'shield', min: 5, max: 5, scope: 'self' },
            { id: 'b_cry_2', type: 'var_mod', varScope: 'local', varName: 'Sanity', op: 'add', amount: 4, targetScope: 'self' },
          ],
        },
      ],
    },
    {
      id: 'chest_relic',
      name: 'Relic Pedestal',
      description: 'Holds the ancient Ember Sigil.',
      locked: false,
      goldRange: { min: 40, max: 60 },
      items: [
        {
          id: 'itm_sigil',
          name: 'Ember Sigil',
          type: 'quest',
          rarity: 'epic',
          description: 'Empowers Theron’s Relic Strike with massive bonus damage.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
        },
      ],
    },
    {
      id: 'chest_warden',
      name: "Warden's Hoard",
      description: 'A gilded chest sealed behind Ignis.',
      locked: true,
      lockDc: 12,
      goldRange: { min: 120, max: 200 },
      items: [
        {
          id: 'itm_sunfire',
          name: 'Sunfire Elixir',
          type: 'consumable',
          rarity: 'legendary',
          description: 'Heals all allies for 15 HP.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
          useBlocks: [{ id: 'b_sun_1', type: 'heal', min: 15, max: 15, scope: 'all_allies' }],
        },
      ],
    },
  ],
  maps: [
    {
      id: 'map_crossroads',
      name: 'Ashen Crossroads',
      width: 24,
      height: 18,
      tiles: CROSSROADS_TILES,
      placements: [
        { id: 'plc_hero_start', kind: 'hero', refId: 'char_rowan', x: 2, y: 9, label: 'Party' },
        { id: 'plc_chest_sup', kind: 'chest', refId: 'chest_supply', x: 5, y: 5, label: 'Supply' },
        {
          id: 'plc_imp_scouts',
          kind: 'enemy',
          refId: 'en_imp',
          enemyIds: ['en_imp', 'en_imp'],
          ambushable: true,
          x: 9,
          y: 9,
          label: 'Imp Scouts',
        },
        {
          id: 'plc_evt_bridge',
          kind: 'event',
          refId: 'evt_bridge',
          x: 13,
          y: 9,
          label: 'Bridge',
          eventTitle: 'Collapsed Toll Bridge',
          eventNarrative: 'Ashbound sentries watch the narrow bridge. How will you cross?',
          eventChoices: [
            {
              id: 'ch_br_sneak',
              label: 'Cross quietly (Luck d20 >= 10)',
              checkType: 'dice_d20',
              dc: 10,
              successText: 'You slip across the beams unseen!',
              failText: 'Loose gravel gives you away!',
              nextSceneId: '',
              failEnemyIds: ['en_marauder'],
            },
            {
              id: 'ch_br_coin',
              label: 'Distract with a Fate Coin Toss',
              checkType: 'coin_toss',
              expectedCoin: 'Heads',
              successText: 'Heads! They chase the sound away from the bridge.',
              failText: 'Tails! They spot you immediately!',
              nextSceneId: '',
              failEnemyIds: ['en_imp', 'en_marauder'],
            },
          ],
        },
        {
          id: 'plc_raider_patrol',
          kind: 'enemy',
          refId: 'en_marauder',
          enemyIds: ['en_marauder', 'en_imp'],
          ambushable: true,
          x: 18,
          y: 9,
          label: 'Patrol',
        },
        {
          id: 'plc_portal_north',
          kind: 'portal',
          refId: 'map_foundry',
          x: 21,
          y: 9,
          targetX: 2,
          targetY: 8,
          label: 'Foundry Gate',
        },
      ],
    },
    {
      id: 'map_foundry',
      name: 'Sunken Foundry',
      width: 22,
      height: 16,
      tiles: FOUNDRY_TILES,
      placements: [
        {
          id: 'plc_portal_south',
          kind: 'portal',
          refId: 'map_crossroads',
          x: 1,
          y: 8,
          targetX: 20,
          targetY: 9,
          label: 'Crossroads',
        },
        { id: 'plc_chest_relic', kind: 'chest', refId: 'chest_relic', x: 6, y: 3, label: 'Relic' },
        {
          id: 'plc_foundry_guard',
          kind: 'enemy',
          refId: 'en_sentinel',
          enemyIds: ['en_sentinel', 'en_imp'],
          ambushable: false,
          x: 12,
          y: 8,
          label: 'Guardians',
        },
        {
          id: 'plc_portal_sanctum',
          kind: 'portal',
          refId: 'map_sanctum',
          x: 20,
          y: 8,
          targetX: 2,
          targetY: 8,
          label: 'Sanctum',
        },
      ],
    },
    {
      id: 'map_sanctum',
      name: 'Emberfall Sanctum',
      width: 20,
      height: 16,
      tiles: SANCTUM_TILES,
      placements: [
        {
          id: 'plc_portal_foundry_back',
          kind: 'portal',
          refId: 'map_foundry',
          x: 1,
          y: 8,
          targetX: 19,
          targetY: 8,
          label: 'Foundry',
        },
        {
          id: 'plc_boss_ignis',
          kind: 'enemy',
          refId: 'en_ignis',
          enemyIds: ['en_ignis', 'en_imp', 'en_imp'],
          ambushable: false,
          x: 12,
          y: 8,
          label: 'Ignis',
        },
        { id: 'plc_chest_warden', kind: 'chest', refId: 'chest_warden', x: 17, y: 8, label: 'Hoard' },
      ],
    },
  ],
};
