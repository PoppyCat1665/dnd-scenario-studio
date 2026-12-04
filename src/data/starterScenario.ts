import type { Scenario, TerrainType } from '../types/scenario';

const OUTSKIRTS_TILES: TerrainType[] = [
  'grass', 'grass', 'grass', 'water', 'water', 'grass', 'grass', 'grass', 'grass', 'wall', 'wall', 'wall',
  'grass', 'grass', 'grass', 'water', 'grass', 'grass', 'stone', 'stone', 'grass', 'wall', 'stone', 'wall',
  'grass', 'stone', 'stone', 'door', 'stone', 'stone', 'stone', 'trap', 'stone', 'door', 'stone', 'wall',
  'grass', 'grass', 'grass', 'water', 'grass', 'grass', 'stone', 'stone', 'grass', 'wall', 'stone', 'wall',
  'grass', 'grass', 'grass', 'water', 'water', 'grass', 'grass', 'grass', 'grass', 'wall', 'wall', 'wall',
  'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass',
];

const VAULT_TILES: TerrainType[] = [
  'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall',
  'wall', 'stone', 'stone', 'stone', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall',
  'wall', 'stone', 'lava', 'stone', 'door', 'stone', 'trap', 'stone', 'stone', 'wall',
  'wall', 'stone', 'lava', 'stone', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall',
  'wall', 'stone', 'stone', 'stone', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall',
  'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall',
];

const STARTER_TILES: TerrainType[] = [
  'grass', 'grass', 'water', 'water', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'grass', 'grass',
  'grass', 'grass', 'water', 'grass', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall', 'grass', 'grass',
  'grass', 'grass', 'grass', 'grass', 'door', 'stone', 'stone', 'trap', 'stone', 'wall', 'grass', 'grass',
  'grass', 'grass', 'grass', 'grass', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall', 'grass', 'grass',
  'grass', 'grass', 'grass', 'grass', 'wall', 'stone', 'stone', 'stone', 'stone', 'door', 'stone', 'grass',
  'grass', 'grass', 'water', 'grass', 'wall', 'stone', 'stone', 'stone', 'stone', 'wall', 'grass', 'grass',
  'grass', 'grass', 'water', 'water', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'grass', 'grass',
  'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass',
];

export const STARTER_SCENARIO: Scenario = {
  meta: {
    id: 'eldervale-01',
    name: 'Shadow over Eldervale',
    author: 'D&D Scenario Studio',
    version: '1.0.0',
    summary:
      'A starter scenario featuring deterministic auto-executing skills, luck-based dice & coin checks, and customizable loot chests.',
  },
  worldMarkdown: `# Shadow over Eldervale

## World Background
Eldervale is a misty frontier valley bordered by the **Ashen Spine Mountains**. Three nights ago, the ancient Watchtower of Oakhaven went dark, and goblin raiders wearing tarnished silver sigils began ambushing caravans along the Old King's Road.

## Key Locations
- **Oakhaven Tavern**: Safe haven where adventurers gather rumors and rest.
- **Sunken Watchtower**: Ruined keep guarded by Ashblade Raiders and their Cinder Shaman.
- **The Vault Beneath**: Holds sealed chests left by the Knights of the Dawn.

## Table Rules
- **Skills** auto-execute within their **predetermined outcome range** (no hit/miss roll required).
- **Luck Actions** (perception, stealth, lockpicking, persuasion, fate flips) use the **Dice Roller** or **Coin Toss**.
`,
  characters: [
    {
      id: 'char_kael',
      name: 'Kaelen Thorne',
      role: 'Sunblade Paladin',
      level: 3,
      maxHp: 34,
      ac: 17,
      stats: { str: 16, dex: 10, con: 15, int: 10, wis: 12, cha: 14 },
      backstory: 'Sworn protector of Oakhaven carrying an ember-forged greatsword.',
      skills: [
        {
          id: 'sk_radiant_cleave',
          name: 'Radiant Cleave',
          description: 'Auto-executes a sun-charged strike; deals bonus damage if the enemy is weakened.',
          target: 'single_enemy',
          blocks: [
            { id: 'b1', type: 'damage', min: 8, max: 13, scope: 'target' },
            {
              id: 'b2',
              type: 'if',
              condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
              thenBlocks: [
                { id: 'b3', type: 'damage', min: 4, max: 6, scope: 'target' },
                { id: 'b4', type: 'log', message: 'Dawnlight Execution! Bonus radiant damage triggered.' },
              ],
              elseBlocks: [],
            },
          ],
        },
        {
          id: 'sk_aegis_vow',
          name: 'Aegis Vow',
          description: 'Bolsters self with a protective ward and restores minor vitality.',
          target: 'self',
          blocks: [
            { id: 'b5', type: 'shield', min: 6, max: 9, scope: 'self' },
            { id: 'b6', type: 'heal', min: 3, max: 5, scope: 'self' },
          ],
        },
      ],
    },
    {
      id: 'char_lyra',
      name: 'Lyra Ashwind',
      role: 'Stormweaver Mage',
      level: 3,
      maxHp: 24,
      ac: 13,
      stats: { str: 8, dex: 14, con: 12, int: 17, wis: 13, cha: 11 },
      backstory: 'Arcane scholar who bends predictable storm arcs rather than wild magic.',
      skills: [
        {
          id: 'sk_twin_bolts',
          name: 'Twin Arc Bolts',
          description: 'Fires two guaranteed lightning arcs at the target.',
          target: 'single_enemy',
          blocks: [
            {
              id: 'b7',
              type: 'repeat',
              times: 2,
              children: [{ id: 'b8', type: 'damage', min: 4, max: 7, scope: 'target' }],
            },
          ],
        },
        {
          id: 'sk_mist_mend',
          name: 'Silver Mist Mend',
          description: 'Bathes all allies in restorative mist.',
          target: 'all_allies',
          blocks: [{ id: 'b9', type: 'heal', min: 5, max: 8, scope: 'all_allies' }],
        },
      ],
    },
  ],
  enemies: [
    {
      id: 'en_raider',
      name: 'Ashblade Goblin Raider',
      tier: 'standard',
      encounterBehavior: 'ambushable',
      maxHp: 22,
      ac: 14,
      initiativeBonus: 2,
      description: 'Nimble goblin skirmisher armed with a jagged cinder-blade.',
      combatSkills: [
        {
          id: 'esk_jagged_slash',
          name: 'Jagged Slash',
          description: 'Guaranteed vicious cut.',
          target: 'single_enemy',
          blocks: [{ id: 'eb1', type: 'damage', min: 5, max: 9, scope: 'target' }],
        },
        {
          id: 'esk_smoke_dodge',
          name: 'Cinder Guard',
          description: 'Raises a soot-veil shield.',
          target: 'self',
          blocks: [{ id: 'eb2', type: 'shield', min: 4, max: 6, scope: 'self' }],
        },
      ],
    },
    {
      id: 'en_shaman',
      name: 'Cinder Shaman',
      tier: 'elite',
      encounterBehavior: 'direct_fight',
      maxHp: 32,
      ac: 13,
      initiativeBonus: 1,
      description: 'Commands ash-totems to scorch foes and mend allies.',
      combatSkills: [
        {
          id: 'esk_ash_wave',
          name: 'Ashen Wave',
          description: 'Scorches all opposing heroes.',
          target: 'all_enemies',
          blocks: [{ id: 'eb3', type: 'damage', min: 4, max: 7, scope: 'all_enemies' }],
        },
        {
          id: 'esk_ember_chant',
          name: 'Ember Chant',
          description: 'Heals all allied raiders.',
          target: 'all_allies',
          blocks: [{ id: 'eb4', type: 'heal', min: 4, max: 6, scope: 'all_allies' }],
        },
      ],
    },
  ],
  chests: [
    {
      id: 'chest_watchtower',
      name: 'Watchtower Iron Chest',
      description: 'A soot-stained iron strongbox hidden behind the broken stairs.',
      locked: true,
      lockDc: 12,
      goldRange: { min: 15, max: 40 },
      items: [
        {
          id: 'item_crimson_vial',
          name: 'Crimson Vitality Vial',
          type: 'consumable',
          rarity: 'uncommon',
          description: 'Restores health and grants a brief ward.',
          quantityMin: 1,
          quantityMax: 2,
          dropChance: 100,
          useBlocks: [
            { id: 'ib1', type: 'heal', min: 8, max: 12, scope: 'self' },
            { id: 'ib2', type: 'shield', min: 3, max: 5, scope: 'self' },
          ],
        },
        {
          id: 'item_sunstone',
          name: 'Sunstone Shard',
          type: 'treasure',
          rarity: 'rare',
          description: 'Warm radiant gem prized by Oakhaven merchants.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 55,
        },
      ],
    },
  ],
  scenes: [
    {
      id: 'scene_outskirts',
      title: 'The Darkened Road',
      location: 'Oakhaven Outskirts',
      narrative:
        'Mist curls over the cobblestones as you approach the Sunken Watchtower. Two goblin scouts patrol the outer gate, while a hooded peddler waves from behind a fallen cart.',
      enemyIds: [],
      choices: [
        {
          id: 'ch_sneak',
          label: 'Sneak past the goblin scouts (Luck Roll: d20 >= 11)',
          checkType: 'dice_d20',
          dc: 11,
          successText: 'You slip through the shadows unnoticed and reach the Watchtower courtyard!',
          failText: 'A loose stone clatters! You are spotted and forced into an ambush at the Watchtower.',
          nextSceneId: 'scene_watchtower',
          failSceneId: 'scene_watchtower',
        },
        {
          id: 'ch_coin',
          label: 'Toss a Coin of Fate to trust the hooded peddler (Heads = Safe shortcut)',
          checkType: 'coin_toss',
          expectedCoin: 'Heads',
          successText: 'Heads! The peddler is an Oakhaven informant and guides you to a hidden side door.',
          failText: 'Tails! The peddler vanishes into the mist, leaving you to face the front gate.',
          nextSceneId: 'scene_watchtower',
          failSceneId: 'scene_watchtower',
        },
        {
          id: 'ch_charge',
          label: 'March straight up to the Watchtower gate',
          checkType: 'none',
          successText: 'Weapons drawn, your party storms the Watchtower courtyard.',
          nextSceneId: 'scene_watchtower',
        },
      ],
    },
    {
      id: 'scene_watchtower',
      title: 'Ambush at the Sunken Watchtower',
      location: 'Sunken Watchtower',
      narrative:
        'Torchlight flickers against cracked stone. An Ashblade Goblin Raider and a Cinder Shaman block the stairwell leading to the Vault Beneath!',
      enemyIds: ['en_raider', 'en_shaman'],
      chestId: 'chest_watchtower',
      choices: [
        {
          id: 'ch_descend',
          label: 'Descend into the Vault Beneath',
          checkType: 'none',
          successText: 'You descend the spiral stairs into the quiet, ancient vault.',
          nextSceneId: 'scene_vault',
        },
      ],
    },
    {
      id: 'scene_vault',
      title: 'The Vault Beneath',
      location: 'Vault of the Dawn',
      narrative:
        'The Knights of the Dawn sealed this chamber centuries ago. With the goblin raiders defeated and their loot claimed, Oakhaven is safe once more—for now.',
      enemyIds: [],
      choices: [
        {
          id: 'ch_replay',
          label: 'Return to Oakhaven Outskirts (Play Again)',
          checkType: 'none',
          successText: 'A new expedition begins!',
          nextSceneId: 'scene_outskirts',
        },
      ],
    },
  ],
  maps: [
    {
      id: 'map_outskirts',
      name: 'Oakhaven Outskirts',
      width: 12,
      height: 6,
      tiles: OUTSKIRTS_TILES,
      placements: [
        { id: 'po_kael', kind: 'hero', refId: 'char_kael', x: 1, y: 2, label: 'Kaelen' },
        {
          id: 'po_gate_event',
          kind: 'event',
          refId: 'evt_gate',
          x: 3,
          y: 2,
          label: 'Gate',
          eventTitle: 'Watchtower Outer Gate',
          eventNarrative:
            'Two Ashblade Goblin Scouts guard the bridge gate. How do you get past?',
          eventChoices: [
            {
              id: 'gate_sneak',
              label: 'Sneak past the sentries (Luck Roll: d20 >= 11)',
              checkType: 'dice_d20',
              dc: 11,
              successText: 'You slip through the shadows unnoticed straight into the Watchtower!',
              failText: 'A loose stone clatters! The goblin scout spots you—defend yourself!',
              nextSceneId: 'scene_watchtower',
              successMapId: 'map_watchtower',
              successX: 1,
              successY: 3,
              failEnemyIds: ['en_raider'],
            },
            {
              id: 'gate_coin',
              label: 'Toss a Coin of Fate for the hooded peddler shortcut (Heads = Safe)',
              checkType: 'coin_toss',
              expectedCoin: 'Heads',
              successText: 'Heads! The peddler guides you through a hidden side door into the Watchtower!',
              failText: 'Tails! The peddler vanishes and a goblin scout ambushes you!',
              nextSceneId: 'scene_watchtower',
              successMapId: 'map_watchtower',
              successX: 1,
              successY: 3,
              failEnemyIds: ['en_raider'],
            },
            {
              id: 'gate_charge',
              label: 'Charge the gate guard!',
              checkType: 'none',
              successText: 'Weapons drawn, you engage the gate guard!',
              nextSceneId: 'scene_watchtower',
              combatEnemyIds: ['en_raider'],
            },
          ],
        },
        { id: 'po_to_wt', kind: 'portal', refId: 'map_watchtower', x: 10, y: 2, targetX: 1, targetY: 3, label: 'To Watchtower' },
      ],
    },
    {
      id: 'map_watchtower',
      name: 'Sunken Watchtower',
      width: 12,
      height: 8,
      tiles: STARTER_TILES,
      placements: [
        { id: 'p_kael', kind: 'hero', refId: 'char_kael', x: 2, y: 3, label: 'Kaelen' },
        { id: 'p_lyra', kind: 'hero', refId: 'char_lyra', x: 1, y: 4, label: 'Lyra' },
        { id: 'p_raider', kind: 'enemy', refId: 'en_raider', x: 6, y: 2, label: 'Raider' },
        { id: 'p_shaman', kind: 'enemy', refId: 'en_shaman', x: 8, y: 4, label: 'Shaman' },
        { id: 'p_chest', kind: 'chest', refId: 'chest_watchtower', x: 8, y: 1, label: 'Iron Chest' },
        { id: 'p_back_out', kind: 'portal', refId: 'map_outskirts', x: 0, y: 3, targetX: 9, targetY: 2, label: 'Outskirts' },
        { id: 'p_to_vault', kind: 'portal', refId: 'map_vault', x: 10, y: 4, targetX: 1, targetY: 2, label: 'Vault Stairs' },
      ],
    },
    {
      id: 'map_vault',
      name: 'The Vault Beneath',
      width: 10,
      height: 6,
      tiles: VAULT_TILES,
      placements: [
        { id: 'pv_back_wt', kind: 'portal', refId: 'map_watchtower', x: 1, y: 2, targetX: 9, targetY: 4, label: 'Upstairs' },
        { id: 'pv_chest', kind: 'chest', refId: 'chest_watchtower', x: 8, y: 2, label: 'Vault Chest' },
      ],
    },
  ],
  variables: [
    {
      id: 'var_burn',
      name: 'Burn',
      scope: 'local',
      mode: 'dict',
      initialDict: { dmg: 0, turns: 0 },
      description: 'Deals Burn["dmg"] damage at Turn End, then Burn["turns"] decreases by 1.',
    },
    {
      id: 'var_charge',
      name: 'Charge',
      scope: 'local',
      mode: 'single',
      initialValue: 0,
      description: 'Personal resource stack built by skills or turn hooks.',
    },
    {
      id: 'var_doom',
      name: 'Doom',
      scope: 'global',
      mode: 'single',
      initialValue: 0,
      description: 'Global scenario tension counter.',
    },
  ],
  globalTurnStart: [],
  globalTurnEnd: [
    {
      id: 'hk_burn_tick',
      type: 'if',
      condition: { kind: 'var_cmp', subject: 'actor', varName: 'Burn', field: 'turns', op: '>', value: 0 },
      thenBlocks: [
        { id: 'hk_burn_dmg', type: 'var_damage', varScope: 'local', varName: 'Burn', field: 'dmg', targetScope: 'self' },
        { id: 'hk_burn_dec', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: -1, targetScope: 'self' },
      ],
      elseBlocks: [],
    },
  ],
};
