import type { Scenario, TerrainType } from '../types/scenario';

function buildGrid(
  w: number,
  h: number,
  fill: TerrainType,
  rects: Array<{ x: number; y: number; w: number; h: number; tile: TerrainType }>
): TerrainType[] {
  const tiles: TerrainType[] = Array(w * h).fill(fill);
  for (const r of rects) {
    for (let yy = r.y; yy < r.y + r.h; yy++) {
      for (let xx = r.x; xx < r.x + r.w; xx++) {
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
          tiles[yy * w + xx] = r.tile;
        }
      }
    }
  }
  return tiles;
}

function labyrinthMap(
  w: number,
  h: number,
  fill: TerrainType,
  extra: Array<{ x: number; y: number; w: number; h: number; tile: TerrainType }>
): TerrainType[] {
  return buildGrid(w, h, fill, [
    { x: 0, y: 0, w, h: 1, tile: 'wall' },
    { x: 0, y: h - 1, w, h: 1, tile: 'wall' },
    { x: 0, y: 0, w: 1, h, tile: 'wall' },
    { x: w - 1, y: 0, w: 1, h, tile: 'wall' },
    // Interior maze pillars & cover walls so players can break Line of Sight!
    { x: 8, y: 4, w: 2, h: 8, tile: 'wall' },
    { x: 8, y: 16, w: 2, h: 8, tile: 'wall' },
    { x: 16, y: 8, w: 2, h: 12, tile: 'wall' },
    { x: 24, y: 4, w: 2, h: 8, tile: 'wall' },
    { x: 24, y: 16, w: 2, h: 8, tile: 'wall' },
    ...extra,
  ]);
}

export const VERIDIAN_CAMPAIGN: Scenario = {
  meta: {
    id: 'scn_astral_labyrinth_mega',
    name: 'Chronicles of the Astral Labyrinth (LOS Chase, Shops & Scripted Loot)',
    author: 'D&D Scenario Studio',
    version: '1.0.0',
    summary:
      'Huge walled labyrinth campaign featuring Wandering/Chasing Enemies with Line-of-Sight walls, Safe Spawn Zones, Merchant Shops, Scripted Items, Guardian "I\'m not ready" prompts, SP Coin Flips, Level/XP scaling, and Python-Dict mechanics.',
  },
  worldMarkdown: `# Chronicles of the Astral Labyrinth

Deep beneath the Starfall Mountains lies the **Astral Labyrinth**—a sprawling subterranean maze of obsidian walls, hidden merchant enclaves, and patrolling horrors.

## Key Mechanics Featured
- **Directional Facing & 90° Sight Cones:** Roaming enemies patrol the corridors with directional arrows (\`▲ ▼ ◀ ▶\`). They only spot you inside their forward 90° sight cone (within 7 tiles)—duck behind **walls**, **closed doors**, or **sneak behind them**!
- **Backstab (d20) & Directional Advantage:** Strike from behind for a **d20 Backstab Roll** (12–20 = **Hero Ambush**, 2–11 = **Normal Combat**, 1 = **Enemy Advantage**). Face-to-face clashes use a **Level-Difference Coin Flip**; getting caught from behind grants immediate **Enemy Advantage**!
- **Safe Spawn Zones:** Enemy Spawn Zones populate rooms dynamically while keeping a safe buffer away from your starting position.
- **Guardians vs Normal Foes:** Guardians block gates and let you choose **"I'm not ready (Step Back)"**; normal enemies resolve encounters immediately on contact!
- **Merchant Shops & Scripted Items:** Spend Gold from defeated enemies at Shops to buy **Weapons (+Atk)**, **Armor (+AC)**, and **Scripted Consumables**.`,

  rules: {
    coinHeadsFormula: '50 + Sanity * 2',
    turnOrderMode: 'initiative',
    trapDc: 13,
    trapDamageFormula: '4 + Doom',
    critMin: 20,
    fumbleMax: 1,
    customDiceSides: [4, 6, 8, 10, 12, 20, 100],
    xpToNextLevelFormula: 'level * 100',
    hpPerLevelFormula: '10',
    dmgPerLevelFormula: 'level * 2',
    directionalAmbushEnabled: true,
    enemySightConeEnabled: true,
    enemySightRange: 7,
    backstabCheckMode: 'd20',
    backstabSuccessMin: 12,
    backstabFumbleMax: 1,
    backstabCoinHeadsPct: 85,
  },

  variables: [
    { id: 'v_burn', name: 'Burn', scope: 'local', mode: 'dict', initialDict: { dmg: 0, turns: 0 }, description: 'Fire DoT dictionary.' },
    { id: 'v_bleed', name: 'Bleed', scope: 'local', mode: 'dict', initialDict: { dmg: 0, turns: 0 }, description: 'Bleed DoT dictionary.' },
    { id: 'v_sanity', name: 'Sanity', scope: 'local', mode: 'single', initialValue: 6, description: 'Boosts Coin Toss Heads %.' },
    { id: 'v_doom', name: 'Doom', scope: 'global', mode: 'single', initialValue: 0, description: 'Global labyrinth threat.' },
    { id: 'v_quest', name: 'Quest', scope: 'global', mode: 'dict', initialDict: { stage: 0, seals: 0 }, description: 'Global quest progress.' },
  ],

  globalTurnStart: [
    { id: 'vl_turn_start_sp', type: 'heal_sp', min: 15, max: 15, scope: 'self' },
  ],
  globalTurnEnd: [
    {
      id: 'vl_hk_burn',
      type: 'if',
      condition: { kind: 'var_cmp', subject: 'actor', varName: 'Burn', field: 'turns', op: '>', value: 0 },
      thenBlocks: [
        { id: 'vl_hk_b1', type: 'var_damage', varScope: 'local', varName: 'Burn', field: 'dmg', targetScope: 'self' },
        { id: 'vl_hk_b2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: -1, targetScope: 'self' },
      ],
      elseBlocks: [],
    },
    {
      id: 'vl_hk_bleed',
      type: 'if',
      condition: { kind: 'var_cmp', subject: 'actor', varName: 'Bleed', field: 'turns', op: '>', value: 0 },
      thenBlocks: [
        { id: 'vl_hk_bl1', type: 'var_damage', varScope: 'local', varName: 'Bleed', field: 'dmg', targetScope: 'self' },
        { id: 'vl_hk_bl2', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: -1, targetScope: 'self' },
      ],
      elseBlocks: [],
    },
  ],
  globalCombatStart: [],
  globalCombatEnd: [],

  characters: [
    {
      id: 'vc_knight',
      name: 'Aldric Starward',
      role: 'Labyrinth Knight',
      level: 1,
      xp: 0,
      maxHp: 56,
      maxSp: 100,
      spRegen: 18,
      ac: 17,
      backstory: 'Vanguard explorer of the Astral Labyrinth.',
      skills: [
        {
          id: 'vsk_1',
          name: 'Astral Cleave',
          description: '7–11 dmg + Bleed {"dmg": 2, "turns": 2}.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [
            { id: 'vb_1', type: 'damage', min: 7, max: 11, scope: 'target' },
            { id: 'vb_2', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'dmg', op: 'add', amount: 2, targetScope: 'target' },
            { id: 'vb_3', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
        {
          id: 'vsk_2',
          name: 'Guardian Ward',
          description: 'Grants +12 Shield & +2 AC to an ally.',
          target: 'single_ally',
          attackType: 'support',
          spCost: 20,
          blocks: [
            { id: 'vb_4', type: 'shield', min: 12, max: 12, scope: 'target' },
            { id: 'vb_5', type: 'buff', stat: 'ac', amount: 2, turns: 2, scope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'vc_mage',
      name: 'Nyx Emberweave',
      role: 'Pyro-Alchemist',
      level: 1,
      xp: 0,
      maxHp: 42,
      maxSp: 120,
      spRegen: 22,
      ac: 14,
      backstory: 'Wields Burn dicts and AOE detonations.',
      skills: [
        {
          id: 'vsk_3',
          name: 'Starfire Bolt',
          description: '6–10 dmg + Burn {"dmg": 4, "turns": 2}.',
          target: 'single_enemy',
          attackType: 'magic',
          spCost: 12,
          blocks: [
            { id: 'vb_6', type: 'damage', min: 6, max: 10, scope: 'target' },
            { id: 'vb_7', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 4, targetScope: 'target' },
            { id: 'vb_8', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
        {
          id: 'vsk_4',
          name: 'Solar Flare',
          description: 'AOE 5 + Burn["dmg"] * Burn["turns"] damage.',
          target: 'all_enemies',
          attackType: 'magic',
          spCost: 35,
          blocks: [
            { id: 'vb_9', type: 'damage', min: 0, max: 0, formula: '5 + Burn["dmg"] * Burn["turns"]', scope: 'all_enemies' },
          ],
        },
      ],
    },
    {
      id: 'vc_cleric',
      name: 'Elara Lightkeeper',
      role: 'Oracle Cleric',
      level: 1,
      xp: 0,
      maxHp: 48,
      maxSp: 115,
      spRegen: 20,
      ac: 16,
      backstory: 'Healer and purifier.',
      skills: [
        {
          id: 'vsk_5',
          name: 'Luminous Mend',
          description: 'Heals ally 15–19 HP and cures all status effects.',
          target: 'single_ally',
          attackType: 'support',
          spCost: 18,
          blocks: [
            { id: 'vb_10', type: 'heal', min: 15, max: 19, scope: 'target' },
            { id: 'vb_11', type: 'cure', varName: 'all', scope: 'target' },
          ],
        },
        {
          id: 'vsk_6',
          name: 'Revive Beacon',
          description: 'Revives all fallen allies with 22 HP.',
          target: 'all_allies',
          attackType: 'support',
          spCost: 40,
          blocks: [{ id: 'vb_12', type: 'revive', hp: 22, scope: 'all_allies' }],
        },
      ],
    },
  ],

  enemies: [
    {
      id: 'ven_stalker',
      name: 'Labyrinth Stalker',
      tier: 'minion',
      level: 1,
      xpReward: 45,
      goldReward: 20,
      lootDrops: [
        {
          id: 'vd_blade',
          name: 'Stalker Fang',
          type: 'weapon',
          rarity: 'uncommon',
          description: '+3 Attack Damage',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 55,
          atkBonus: 3,
        },
        {
          id: 'vd_tonic',
          name: 'Alchemist Brew',
          type: 'consumable',
          rarity: 'common',
          description: 'Scripted: Heals 14 HP & grants +4 Shield.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 60,
          useBlocks: [
            { id: 'vub_1', type: 'heal', min: 14, max: 14, scope: 'target' },
            { id: 'vub_2', type: 'shield', min: 4, max: 4, scope: 'target' },
          ],
        },
      ],
      encounterBehavior: 'ambushable',
      maxHp: 24,
      ac: 12,
      initiativeBonus: 2,
      description: 'Roams corridors and chases on sight.',
      combatSkills: [
        { id: 'ves_1', name: 'Shadow Claw', target: 'single_enemy', attackType: 'melee', description: '5–7 dmg', blocks: [{ id: 'veb_1', type: 'damage', min: 5, max: 7, scope: 'target' }] },
      ],
    },
    {
      id: 'ven_hound',
      name: 'Astral Phase-Hound',
      tier: 'standard',
      level: 2,
      xpReward: 75,
      goldReward: 32,
      lootDrops: [
        { id: 'vd_hide', name: 'Phase-Hide Cloak', type: 'armor', rarity: 'rare', description: '+2 AC', quantityMin: 1, quantityMax: 1, dropChance: 50, acBonus: 2 },
      ],
      encounterBehavior: 'ambushable',
      maxHp: 38,
      ac: 14,
      initiativeBonus: 4,
      description: 'Swift hunter that patrols the maze.',
      combatSkills: [
        { id: 'ves_2', name: 'Rift Bite', target: 'single_enemy', attackType: 'melee', description: '6–9 dmg + Bleed', blocks: [{ id: 'veb_2', type: 'damage', min: 6, max: 9, scope: 'target' }] },
      ],
    },
    {
      id: 'ven_sentinel',
      name: 'Obsidian Gate Guardian',
      tier: 'elite',
      level: 3,
      xpReward: 140,
      goldReward: 70,
      lootDrops: [
        { id: 'vd_greatsword', name: 'Obsidian Greatsword', type: 'weapon', rarity: 'epic', description: '+5 Attack Damage', quantityMin: 1, quantityMax: 1, dropChance: 100, atkBonus: 5 },
      ],
      encounterBehavior: 'direct_fight',
      maxHp: 74,
      ac: 16,
      initiativeBonus: 2,
      description: 'Stationary Guardian sealing the inner sanctum.',
      combatSkills: [
        { id: 'ves_3', name: 'Monolith Slam', target: 'all_enemies', attackType: 'melee', description: '6–9 AOE dmg', blocks: [{ id: 'veb_3', type: 'damage', min: 6, max: 9, scope: 'all_enemies' }] },
      ],
    },
    {
      id: 'ven_warden',
      name: 'Chronos, Labyrinth Warden',
      tier: 'boss',
      level: 5,
      xpReward: 350,
      goldReward: 250,
      lootDrops: [
        { id: 'vd_crownblade', name: 'Astral Crownblade', type: 'weapon', rarity: 'legendary', description: '+9 Attack Damage', quantityMin: 1, quantityMax: 1, dropChance: 100, atkBonus: 9 },
      ],
      encounterBehavior: 'direct_fight',
      maxHp: 150,
      ac: 18,
      initiativeBonus: 5,
      description: 'Master of the Astral Labyrinth.',
      combatSkills: [
        {
          id: 'ves_4',
          name: 'Astral Judgment',
          target: 'all_enemies',
          attackType: 'magic',
          description: '8–12 AOE + Burn',
          blocks: [
            { id: 'veb_4', type: 'damage', min: 8, max: 12, scope: 'all_enemies' },
            { id: 'veb_5', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 3, targetScope: 'all_enemies' },
            { id: 'veb_6', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'all_enemies' },
          ],
        },
      ],
    },
  ],

  chests: [
    {
      id: 'vch_1',
      name: 'Explorer Supply Chest',
      description: 'Starter gold and a scripted Astral Bomb.',
      locked: false,
      goldRange: { min: 45, max: 65 },
      items: [
        {
          id: 'vit_bomb',
          name: 'Astral Firebomb',
          type: 'consumable',
          rarity: 'rare',
          description: 'Scripted: Deals 18 dmg & applies Burn!',
          quantityMin: 1,
          quantityMax: 2,
          dropChance: 100,
          useBlocks: [
            { id: 'vub_b1', type: 'damage', min: 18, max: 18, scope: 'target' },
            { id: 'vub_b2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 3, targetScope: 'target' },
            { id: 'vub_b3', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'vch_2',
      name: 'Vault of the Ancients',
      description: 'Contains the Astral Plate Armor.',
      locked: true,
      lockDc: 13,
      goldRange: { min: 100, max: 150 },
      items: [
        { id: 'vit_plate', name: 'Astral Plate Armor', type: 'armor', rarity: 'epic', description: '+4 AC', quantityMin: 1, quantityMax: 1, dropChance: 100, acBonus: 4 },
      ],
    },
  ],

  maps: [
    // 1. Outer Labyrinth (40x30) — Maze with Spawn Zones, Merchant Shop, Locked Door & Guardian
    {
      id: 'vmap_1',
      name: '1. Outer Labyrinth (Maze & Shop)',
      width: 40,
      height: 30,
      tiles: labyrinthMap(40, 30, 'stone', [
        { x: 32, y: 0, w: 1, h: 30, tile: 'wall' },
        { x: 32, y: 14, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'vp1_hero', kind: 'hero', refId: 'vc_knight', x: 3, y: 14, label: 'Party' },
        { id: 'vp1_ch1', kind: 'chest', refId: 'vch_1', x: 5, y: 5, label: 'Supplies' },
        {
          id: 'vp1_shop',
          kind: 'shop',
          refId: 'shop',
          x: 6,
          y: 14,
          label: 'Labyrinth Bazaar',
          shopName: 'Labyrinth Bazaar',
          shopItems: [
            {
              id: 'vsi_1',
              price: 30,
              item: { id: 'vsit_1', name: 'Runed Sabre', type: 'weapon', rarity: 'uncommon', description: '+4 Attack Damage', quantityMin: 1, quantityMax: 1, dropChance: 100, atkBonus: 4 },
            },
            {
              id: 'vsi_2',
              price: 35,
              item: { id: 'vsit_2', name: 'Starlight Mail', type: 'armor', rarity: 'uncommon', description: '+3 AC', quantityMin: 1, quantityMax: 1, dropChance: 100, acBonus: 3 },
            },
            {
              id: 'vsi_3',
              price: 25,
              item: { id: 'vsit_3', name: 'Labyrinth Gate Key', type: 'quest', rarity: 'rare', description: 'Unlocks the Outer Labyrinth East Gate.', quantityMin: 1, quantityMax: 1, dropChance: 100 },
            },
            {
              id: 'vsi_4',
              price: 20,
              item: {
                id: 'vsit_4',
                name: 'Scripted Battle Tonic',
                type: 'consumable',
                rarity: 'rare',
                description: 'Scripted: Heals 20 HP + +2 Atk for 2 turns.',
                quantityMin: 1,
                quantityMax: 1,
                dropChance: 100,
                useBlocks: [
                  { id: 'vsub_1', type: 'heal', min: 20, max: 20, scope: 'target' },
                  { id: 'vsub_2', type: 'buff', stat: 'atk', amount: 2, turns: 2, scope: 'target' },
                ],
              },
            },
          ],
        },
        {
          id: 'vp1_spawn1',
          kind: 'spawn_zone',
          refId: 'ven_stalker',
          enemyIds: ['ven_stalker', 'ven_hound'],
          spawnCount: 3,
          spawnRadius: 10,
          minPlayerDist: 6,
          x: 18,
          y: 14,
          label: 'Maze Patrols',
        },
        {
          id: 'vp1_guard',
          kind: 'enemy',
          refId: 'ven_sentinel',
          enemyIds: ['ven_sentinel'],
          ambushable: false,
          roamMode: 'stationary',
          x: 29,
          y: 14,
          label: 'Gate Guardian',
        },
        {
          id: 'vp1_door',
          kind: 'door',
          refId: 'door',
          x: 32,
          y: 14,
          label: 'Outer East Gate',
          doorCondition: { kind: 'has_item', itemName: 'Labyrinth Gate Key', minQty: 1, consumeKey: true },
        },
        { id: 'vp1_port', kind: 'portal', refId: 'vmap_2', x: 36, y: 14, targetX: 2, targetY: 14, label: 'To Hall of Mirrors' },
      ],
    },

    // 2. Hall of Mirrors (44x32) — Dense maze with chasing Phase-Hounds & Guardian Door
    {
      id: 'vmap_2',
      name: '2. Hall of Mirrors (LOS Maze)',
      width: 44,
      height: 32,
      tiles: labyrinthMap(44, 32, 'stone', [
        { x: 30, y: 6, w: 2, h: 10, tile: 'wall' },
        { x: 30, y: 20, w: 2, h: 8, tile: 'wall' },
        { x: 36, y: 0, w: 1, h: 32, tile: 'wall' },
        { x: 36, y: 15, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'vp2_back', kind: 'portal', refId: 'vmap_1', x: 1, y: 14, targetX: 34, targetY: 14, label: 'To Outer Labyrinth' },
        {
          id: 'vp2_spawn',
          kind: 'spawn_zone',
          refId: 'ven_hound',
          enemyIds: ['ven_hound', 'ven_stalker'],
          spawnCount: 4,
          spawnRadius: 12,
          minPlayerDist: 6,
          x: 20,
          y: 16,
          label: 'Mirror Hunters',
        },
        { id: 'vp2_ch', kind: 'chest', refId: 'vch_2', x: 20, y: 5, label: 'Ancients Vault' },
        {
          id: 'vp2_guard',
          kind: 'enemy',
          refId: 'ven_sentinel',
          enemyIds: ['ven_sentinel', 'ven_hound'],
          ambushable: false,
          roamMode: 'stationary',
          x: 33,
          y: 15,
          label: 'Mirror Sentinel',
        },
        {
          id: 'vp2_door',
          kind: 'door',
          refId: 'door',
          x: 36,
          y: 15,
          label: 'Chronos Seal',
          doorCondition: { kind: 'enemy_defeated', placementId: 'vp2_guard' },
        },
        { id: 'vp2_next', kind: 'portal', refId: 'vmap_3', x: 40, y: 15, targetX: 2, targetY: 15, label: 'To Chronos Sanctum' },
      ],
    },

    // 3. Chronos Sanctum (48x34) — Final Boss Arena
    {
      id: 'vmap_3',
      name: '3. Chronos Sanctum (Final Boss)',
      width: 48,
      height: 34,
      tiles: labyrinthMap(48, 34, 'stone', [
        { x: 10, y: 4, w: 26, h: 3, tile: 'lava' },
        { x: 10, y: 27, w: 26, h: 3, tile: 'lava' },
      ]),
      placements: [
        { id: 'vp3_back', kind: 'portal', refId: 'vmap_2', x: 1, y: 15, targetX: 38, targetY: 15, label: 'To Hall of Mirrors' },
        {
          id: 'vp3_boss',
          kind: 'enemy',
          refId: 'ven_warden',
          enemyIds: ['ven_warden', 'ven_sentinel'],
          ambushable: false,
          roamMode: 'stationary',
          x: 34,
          y: 16,
          label: 'Chronos, Warden',
        },
      ],
    },
  ],
};
