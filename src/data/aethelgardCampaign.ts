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

function walled(
  w: number,
  h: number,
  fill: TerrainType,
  rects: Array<{ x: number; y: number; w: number; h: number; tile: TerrainType }>
): TerrainType[] {
  return buildGrid(w, h, fill, [
    { x: 0, y: 0, w, h: 1, tile: 'wall' },
    { x: 0, y: h - 1, w, h: 1, tile: 'wall' },
    { x: 0, y: 0, w: 1, h, tile: 'wall' },
    { x: w - 1, y: 0, w: 1, h, tile: 'wall' },
    ...rects,
  ]);
}

export const AETHELGARD_CAMPAIGN: Scenario = {
  meta: {
    id: 'scn_aethelgard_mega',
    name: 'The Shattered Crown of Aethelgard (10-Area Mega Campaign)',
    author: 'D&D Scenario Studio',
    version: '1.0.0',
    summary:
      'A massive 10-area grand campaign showcasing Conditional Locked Doors (keys, bosses, events, global dicts), 4 Heroes, 12 Enemies, 10 Chests, Python-Dict status effects, weighted coin flips, and multi-stage combat.',
  },
  worldMarkdown: `# The Shattered Crown of Aethelgard

For three centuries, the **Shattered Crown** bound the elemental ley-lines of Aethelgard in peace. When **Malakor, the Ashen Sovereign** seized the Ember Throne, the realm fractured into ten perilous domains—each sealed by ancient **Conditional Gates** that only open to keys, fallen guardians, resolved rituals, or shifting global fates.

## Realm Progression (10 Interconnected Areas)
1. **Sunhaven Bastion** — Starting stronghold; unlock the Bastion Gate with the **Bastion Gate Key**.
2. **Emerald Wilds** — Defeat the **Timberjaw Alpha** to unseal the Wilds Exit.
3. **Sunken Aqueduct** — Resolve the **Sluice Gate Ritual** event to drain and open the Floodgate.
4. **Ironclad Outpost** — Break through **Direct-Fight** mercenaries and claim the **Obsidian Seal**.
5. **Frostspire Ridge** — Survive an immediate **0-Action Ambush Event** and unlock the **Quest Stage Gate**.
6. **Blighted Catacombs** — Undead crypts testing **Cure** and **Revive** support magic.
7. **Clockwork Foundry** — Lava-lit forge with **Steam Sentinels** and weighted **Coin-Flip** overload skills.
8. **Astral Observatory** — Void Acolytes & Starlight Constructs; amplify **Burn / Bleed / Frost** Python dicts.
9. **Crimson Ramparts** — Fortress siege; slay the **Crimson Drake** to unseal the Throne Gate.
10. **Throne of the Shattered Crown** — Final boss showdown against **Malakor, the Ashen Sovereign**!`,

  rules: {
    coinHeadsFormula: '50 + Sanity * 2',
    turnOrderMode: 'initiative',
    trapDc: 13,
    trapDamageFormula: '4 + Doom',
    critMin: 20,
    fumbleMax: 1,
    customDiceSides: [4, 6, 8, 10, 12, 20, 100],
    xpToNextLevelFormula: 'level * 100',
    hpPerLevelFormula: '8',
    dmgPerLevelFormula: 'level * 2',
  },

  variables: [
    {
      id: 'var_burn',
      name: 'Burn',
      scope: 'local',
      mode: 'dict',
      initialDict: { dmg: 0, turns: 0 },
      description: 'Deals Burn["dmg"] at Turn End, then Burn["turns"] -= 1.',
    },
    {
      id: 'var_bleed',
      name: 'Bleed',
      scope: 'local',
      mode: 'dict',
      initialDict: { dmg: 0, turns: 0 },
      description: 'Deals Bleed["dmg"] at Turn End, then Bleed["turns"] -= 1.',
    },
    {
      id: 'var_frost',
      name: 'Frost',
      scope: 'local',
      mode: 'dict',
      initialDict: { slow: 0, turns: 0 },
      description: 'Chilling stacks used by Frostspire & Observatory combos.',
    },
    {
      id: 'var_sanity',
      name: 'Sanity',
      scope: 'local',
      mode: 'single',
      initialValue: 6,
      description: 'Boosts Coin Toss Heads % via 50 + Sanity * 2.',
    },
    {
      id: 'var_doom',
      name: 'Doom',
      scope: 'global',
      mode: 'single',
      initialValue: 0,
      description: 'Global escalating threat counter.',
    },
    {
      id: 'var_quest',
      name: 'Quest',
      scope: 'global',
      mode: 'dict',
      initialDict: { stage: 0, relics: 0 },
      description: 'Global campaign progress dictionary (unlocks Quest Gates).',
    },
  ],

  globalTurnStart: [],
  globalTurnEnd: [
    {
      id: 'ae_hk_burn',
      type: 'if',
      condition: { kind: 'var_cmp', subject: 'actor', varName: 'Burn', field: 'turns', op: '>', value: 0 },
      thenBlocks: [
        { id: 'ae_hk_burn_dmg', type: 'var_damage', varScope: 'local', varName: 'Burn', field: 'dmg', targetScope: 'self' },
        { id: 'ae_hk_burn_dec', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: -1, targetScope: 'self' },
      ],
      elseBlocks: [],
    },
    {
      id: 'ae_hk_bleed',
      type: 'if',
      condition: { kind: 'var_cmp', subject: 'actor', varName: 'Bleed', field: 'turns', op: '>', value: 0 },
      thenBlocks: [
        { id: 'ae_hk_bleed_dmg', type: 'var_damage', varScope: 'local', varName: 'Bleed', field: 'dmg', targetScope: 'self' },
        { id: 'ae_hk_bleed_dec', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: -1, targetScope: 'self' },
      ],
      elseBlocks: [],
    },
  ],
  globalCombatStart: [
    { id: 'ae_hk_cs1', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 1, targetScope: 'self' },
  ],
  globalCombatEnd: [],

  characters: [
    {
      id: 'hero_kaelen',
      name: 'Kaelen Ironheart',
      role: 'Vanguard Paladin',
      level: 6,
      maxHp: 62,
      maxSp: 100,
      spRegen: 18,
      ac: 18,
      backstory: 'Oathbound shield-captain of Sunhaven Bastion.',
      skills: [
        {
          id: 'sk_k_cleave',
          name: 'Sunsteel Slash',
          description: '6–10 melee damage and inflicts Bleed {"dmg": 2, "turns": 2}.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 0,
          blocks: [
            { id: 'bk_1', type: 'damage', min: 6, max: 10, scope: 'target' },
            { id: 'bk_2', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'dmg', op: 'add', amount: 2, targetScope: 'target' },
            { id: 'bk_3', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
        {
          id: 'sk_k_aegis',
          name: 'Bastion Bulwark',
          description: 'Grants 10–14 Shield and +2 AC for 2 turns to an ally.',
          target: 'single_ally',
          attackType: 'support',
          spCost: 20,
          blocks: [
            { id: 'bk_4', type: 'shield', min: 10, max: 14, scope: 'target' },
            { id: 'bk_5', type: 'buff', stat: 'ac', amount: 2, turns: 2, scope: 'target' },
          ],
        },
        {
          id: 'sk_k_smite',
          name: 'Judgment of Crowns',
          description: 'Deals 12 + Bleed["dmg"] * 2 damage; bonus 6 damage if target < 50% HP.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 30,
          cooldownTurns: 2,
          blocks: [
            { id: 'bk_6', type: 'damage', min: 0, max: 0, formula: '12 + Bleed["dmg"] * 2', scope: 'target' },
            {
              id: 'bk_7',
              type: 'if',
              condition: { kind: 'hp_below_pct', subject: 'target', percent: 50 },
              thenBlocks: [{ id: 'bk_8', type: 'damage', min: 6, max: 8, scope: 'target' }],
              elifBranches: [],
              elseBlocks: [],
            },
          ],
        },
      ],
    },
    {
      id: 'hero_lyra',
      name: 'Lyra Pyreborn',
      role: 'Arch-Pyromancer',
      level: 6,
      maxHp: 44,
      maxSp: 130,
      spRegen: 22,
      ac: 14,
      backstory: 'Keeper of the Ember Conclave who bends Burn and Frost dictionaries.',
      skills: [
        {
          id: 'sk_l_bolt',
          name: 'Cinder Lance',
          description: '7–10 magic damage and applies Burn {"dmg": 4, "turns": 2}.',
          target: 'single_enemy',
          attackType: 'magic',
          spCost: 12,
          blocks: [
            { id: 'bl_1', type: 'damage', min: 7, max: 10, scope: 'target' },
            { id: 'bl_2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 4, targetScope: 'target' },
            { id: 'bl_3', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
        {
          id: 'sk_l_nova',
          name: 'Cataclysmic Flare',
          description: 'AOE blast dealing 6 + Burn["dmg"] * Burn["turns"] across all enemies.',
          target: 'all_enemies',
          attackType: 'magic',
          spCost: 40,
          cooldownTurns: 2,
          blocks: [
            { id: 'bl_4', type: 'damage', min: 0, max: 0, formula: '6 + Burn["dmg"] * Burn["turns"]', scope: 'all_enemies' },
            { id: 'bl_5', type: 'log', message: 'Cataclysmic Flare ignites the entire battlefield!' },
          ],
        },
        {
          id: 'sk_l_frost',
          name: 'Rimefire Shatter',
          description: 'Applies Frost {"slow": 2, "turns": 2} and deals 8–11 ranged damage.',
          target: 'single_enemy',
          attackType: 'ranged',
          spCost: 18,
          blocks: [
            { id: 'bl_6', type: 'damage', min: 8, max: 11, scope: 'target' },
            { id: 'bl_7', type: 'dict_mod', varScope: 'local', varName: 'Frost', dictKey: 'slow', op: 'add', amount: 2, targetScope: 'target' },
            { id: 'bl_8', type: 'dict_mod', varScope: 'local', varName: 'Frost', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'hero_sera',
      name: 'Sera Dawnweaver',
      role: 'High Cleric',
      level: 6,
      maxHp: 50,
      maxSp: 120,
      spRegen: 20,
      ac: 16,
      backstory: 'Oracle of the Sunken Aqueduct, master of restoration and purification.',
      skills: [
        {
          id: 'sk_s_smite',
          name: 'Radiant Ray',
          description: '5–9 ranged radiant damage and heals self for 4–6.',
          target: 'single_enemy',
          attackType: 'ranged',
          spCost: 0,
          blocks: [
            { id: 'bs_1', type: 'damage', min: 5, max: 9, scope: 'target' },
            { id: 'bs_2', type: 'heal', min: 4, max: 6, scope: 'self' },
          ],
        },
        {
          id: 'sk_s_mend',
          name: 'Sanctuary Grace',
          description: 'Heals target ally for 14–18 HP and cures all status effects.',
          target: 'single_ally',
          attackType: 'support',
          spCost: 22,
          blocks: [
            { id: 'bs_3', type: 'heal', min: 14, max: 18, scope: 'target' },
            { id: 'bs_4', type: 'cure', varName: 'all', scope: 'target' },
          ],
        },
        {
          id: 'sk_s_revive',
          name: 'Dawn Resurrection',
          description: 'Revives all fallen allies with 22 HP and grants 6–8 party Shield.',
          target: 'all_allies',
          attackType: 'support',
          spCost: 45,
          cooldownTurns: 3,
          blocks: [
            { id: 'bs_5', type: 'revive', hp: 22, scope: 'all_allies' },
            { id: 'bs_6', type: 'shield', min: 6, max: 8, scope: 'all_allies' },
          ],
        },
      ],
    },
    {
      id: 'hero_vex',
      name: 'Vex Shadowcoin',
      role: 'Gambler Rogue',
      level: 6,
      maxHp: 46,
      maxSp: 110,
      spRegen: 20,
      ac: 17,
      backstory: 'Master lockpick and fate-bender who bets on weighted coins.',
      skills: [
        {
          id: 'sk_v_flurry',
          name: 'Twin-Dagger Flurry',
          description: 'Strikes 3 times for 3–5 damage each and adds Bleed.',
          target: 'single_enemy',
          attackType: 'melee',
          spCost: 14,
          blocks: [
            {
              id: 'bv_1',
              type: 'repeat',
              times: 3,
              children: [{ id: 'bv_2', type: 'damage', min: 3, max: 5, scope: 'target' }],
            },
            { id: 'bv_3', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'dmg', op: 'add', amount: 2, targetScope: 'target' },
            { id: 'bv_4', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: 1, targetScope: 'target' },
          ],
        },
        {
          id: 'sk_v_coin',
          name: 'Loaded Gambit',
          description: 'Weighted 2-coin toss: Heads deals 9–13 dmg + 15 Gold; Tails grants 5 Shield.',
          target: 'single_enemy',
          attackType: 'ranged',
          spCost: 20,
          blocks: [
            {
              id: 'bv_5',
              type: 'coin_flip',
              coins: 2,
              headsChanceFormula: '50 + Sanity * 2',
              onHeads: [
                { id: 'bv_6', type: 'damage', min: 9, max: 13, scope: 'target' },
                { id: 'bv_7', type: 'gold_mod', op: 'give', amount: 15 },
              ],
              onTails: [{ id: 'bv_8', type: 'shield', min: 5, max: 5, scope: 'self' }],
            },
          ],
        },
      ],
    },
  ],

  enemies: [
    {
      id: 'en_mire_goblin',
      name: 'Mire Cutthroat',
      tier: 'minion',
      level: 2,
      xpReward: 40,
      goldReward: 15,
      lootDrops: [
        { id: 'drop_mg_shiv', name: 'Mirefang Dagger', type: 'weapon', rarity: 'uncommon', description: '+2 Attack Damage', quantityMin: 1, quantityMax: 1, dropChance: 45, atkBonus: 2 },
      ],
      encounterBehavior: 'ambushable',
      maxHp: 22,
      ac: 12,
      initiativeBonus: 2,
      description: 'Sneaky swamp raider.',
      combatSkills: [
        { id: 'es_mg1', name: 'Rusty Shiv', target: 'single_enemy', attackType: 'melee', description: '4–6 dmg', blocks: [{ id: 'eb_mg1', type: 'damage', min: 4, max: 6, scope: 'target' }] },
      ],
    },
    {
      id: 'en_timberjaw_alpha',
      name: 'Timberjaw Alpha',
      tier: 'elite',
      level: 4,
      xpReward: 120,
      goldReward: 45,
      lootDrops: [
        { id: 'drop_ta_pelt', name: 'Timberjaw Hide Armor', type: 'armor', rarity: 'rare', description: '+2 AC', quantityMin: 1, quantityMax: 1, dropChance: 100, acBonus: 2 },
      ],
      encounterBehavior: 'direct_fight',
      maxHp: 58,
      ac: 14,
      initiativeBonus: 4,
      description: 'Colossal dire wolf guarding the Emerald Wilds gate.',
      combatSkills: [
        {
          id: 'es_ta1',
          name: 'Rending Fang',
          target: 'single_enemy',
          attackType: 'melee',
          description: '7–10 dmg + Bleed',
          blocks: [
            { id: 'eb_ta1', type: 'damage', min: 7, max: 10, scope: 'target' },
            { id: 'eb_ta2', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'dmg', op: 'add', amount: 2, targetScope: 'target' },
            { id: 'eb_ta3', type: 'dict_mod', varScope: 'local', varName: 'Bleed', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'en_aqueduct_ooze',
      name: 'Sluice Stalker',
      tier: 'standard',
      level: 4,
      xpReward: 65,
      goldReward: 25,
      encounterBehavior: 'ambushable',
      maxHp: 34,
      ac: 12,
      initiativeBonus: 1,
      description: 'Acidic elemental lurking in the Sunken Aqueduct.',
      combatSkills: [
        { id: 'es_ao1', name: 'Corrosive Lash', target: 'single_enemy', attackType: 'ranged', description: '5–8 dmg', blocks: [{ id: 'eb_ao1', type: 'damage', min: 5, max: 8, scope: 'target' }] },
      ],
    },
    {
      id: 'en_iron_captain',
      name: 'Ironclad Captain',
      tier: 'elite',
      level: 5,
      xpReward: 150,
      goldReward: 60,
      lootDrops: [
        { id: 'drop_ic_halb', name: 'Ironclad Halberd', type: 'weapon', rarity: 'rare', description: '+4 Attack Damage', quantityMin: 1, quantityMax: 1, dropChance: 100, atkBonus: 4 },
      ],
      encounterBehavior: 'direct_fight',
      maxHp: 64,
      ac: 16,
      initiativeBonus: 3,
      description: 'Heavily armored mercenary commander.',
      combatSkills: [
        {
          id: 'es_ic1',
          name: 'Halberd Sweep',
          target: 'all_enemies',
          attackType: 'melee',
          description: '5–7 AOE dmg + self Shield',
          blocks: [
            { id: 'eb_ic1', type: 'damage', min: 5, max: 7, scope: 'all_enemies' },
            { id: 'eb_ic2', type: 'shield', min: 6, max: 8, scope: 'self' },
          ],
        },
      ],
    },
    {
      id: 'en_frost_wyrmling',
      name: 'Frostspire Wyrmling',
      tier: 'standard',
      encounterBehavior: 'ambushable',
      maxHp: 42,
      ac: 14,
      initiativeBonus: 3,
      description: 'Winged ice drake.',
      combatSkills: [
        {
          id: 'es_fw1',
          name: 'Glacial Breath',
          target: 'all_enemies',
          attackType: 'magic',
          description: '4–7 frost dmg',
          blocks: [
            { id: 'eb_fw1', type: 'damage', min: 4, max: 7, scope: 'all_enemies' },
            { id: 'eb_fw2', type: 'dict_mod', varScope: 'local', varName: 'Frost', dictKey: 'slow', op: 'add', amount: 1, targetScope: 'all_enemies' },
            { id: 'eb_fw3', type: 'dict_mod', varScope: 'local', varName: 'Frost', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'all_enemies' },
          ],
        },
      ],
    },
    {
      id: 'en_crypt_necromancer',
      name: 'Blight Necromancer',
      tier: 'elite',
      encounterBehavior: 'ambushable',
      maxHp: 54,
      ac: 14,
      initiativeBonus: 2,
      description: 'Dark summoner of the Blighted Catacombs.',
      combatSkills: [
        {
          id: 'es_cn1',
          name: 'Soul Siphon',
          target: 'single_enemy',
          attackType: 'magic',
          description: '7–10 dmg + self heal',
          blocks: [
            { id: 'eb_cn1', type: 'damage', min: 7, max: 10, scope: 'target' },
            { id: 'eb_cn2', type: 'heal', min: 5, max: 7, scope: 'self' },
          ],
        },
      ],
    },
    {
      id: 'en_bone_archer',
      name: 'Skeletal Marksman',
      tier: 'minion',
      encounterBehavior: 'ambushable',
      maxHp: 26,
      ac: 13,
      initiativeBonus: 4,
      description: 'Undead archer.',
      combatSkills: [
        { id: 'es_ba1', name: 'Bone Volley', target: 'single_enemy', attackType: 'ranged', description: '5–8 dmg', blocks: [{ id: 'eb_ba1', type: 'damage', min: 5, max: 8, scope: 'target' }] },
      ],
    },
    {
      id: 'en_steam_sentinel',
      name: 'Clockwork Sentinel',
      tier: 'standard',
      encounterBehavior: 'direct_fight',
      maxHp: 48,
      ac: 16,
      initiativeBonus: 1,
      description: 'Brass automaton powered by molten cores.',
      combatSkills: [
        {
          id: 'es_ss1',
          name: 'Scalding Vent',
          target: 'single_enemy',
          attackType: 'ranged',
          description: '6–9 dmg + Burn',
          blocks: [
            { id: 'eb_ss1', type: 'damage', min: 6, max: 9, scope: 'target' },
            { id: 'eb_ss2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 3, targetScope: 'target' },
            { id: 'eb_ss3', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'en_void_acolyte',
      name: 'Astral Void Acolyte',
      tier: 'standard',
      encounterBehavior: 'ambushable',
      maxHp: 46,
      ac: 15,
      initiativeBonus: 3,
      description: 'Star-touched cultist.',
      combatSkills: [
        { id: 'es_va1', name: 'Starfall Bolt', target: 'single_enemy', attackType: 'magic', description: '8–12 dmg', blocks: [{ id: 'eb_va1', type: 'damage', min: 8, max: 12, scope: 'target' }] },
      ],
    },
    {
      id: 'en_crimson_drake',
      name: 'Crimson Rampart Drake',
      tier: 'elite',
      encounterBehavior: 'direct_fight',
      maxHp: 82,
      ac: 16,
      initiativeBonus: 4,
      description: 'Armored wyvern sealing the Throne Gate.',
      combatSkills: [
        {
          id: 'es_cd1',
          name: 'Magma Dive',
          target: 'all_enemies',
          attackType: 'magic',
          description: '7–10 AOE + Burn',
          blocks: [
            { id: 'eb_cd1', type: 'damage', min: 7, max: 10, scope: 'all_enemies' },
            { id: 'eb_cd2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 3, targetScope: 'all_enemies' },
            { id: 'eb_cd3', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'all_enemies' },
          ],
        },
      ],
    },
    {
      id: 'en_royal_guard',
      name: 'Ashen Royal Guard',
      tier: 'standard',
      encounterBehavior: 'direct_fight',
      maxHp: 52,
      ac: 17,
      initiativeBonus: 2,
      description: 'Malakor’s personal honor guard.',
      combatSkills: [
        { id: 'es_rg1', name: 'Obsidian Pike', target: 'single_enemy', attackType: 'melee', description: '7–11 dmg', blocks: [{ id: 'eb_rg1', type: 'damage', min: 7, max: 11, scope: 'target' }] },
      ],
    },
    {
      id: 'en_malakor',
      name: 'Malakor, Ashen Sovereign',
      tier: 'boss',
      encounterBehavior: 'direct_fight',
      maxHp: 145,
      ac: 18,
      initiativeBonus: 5,
      description: 'Usurper of the Shattered Crown.',
      combatSkills: [
        {
          id: 'es_mk1',
          name: 'Shattered Crown Edict',
          target: 'all_enemies',
          attackType: 'magic',
          description: '9–13 AOE + Burn + Doom',
          blocks: [
            { id: 'eb_mk1', type: 'damage', min: 9, max: 13, scope: 'all_enemies' },
            { id: 'eb_mk2', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'dmg', op: 'add', amount: 4, targetScope: 'all_enemies' },
            { id: 'eb_mk3', type: 'dict_mod', varScope: 'local', varName: 'Burn', dictKey: 'turns', op: 'add', amount: 2, targetScope: 'all_enemies' },
            { id: 'eb_mk4', type: 'var_mod', varScope: 'global', varName: 'Doom', op: 'add', amount: 1, targetScope: 'self' },
          ],
        },
        {
          id: 'es_mk2',
          name: 'Sovereign Cleave',
          target: 'single_enemy',
          attackType: 'melee',
          description: '12–16 dmg',
          blocks: [{ id: 'eb_mk5', type: 'damage', min: 12, max: 16, scope: 'target' }],
        },
      ],
    },
  ],

  chests: [
    {
      id: 'ch_bastion',
      name: 'Bastion Gatehouse Chest',
      description: 'Contains the key to leave Sunhaven Bastion.',
      locked: false,
      goldRange: { min: 25, max: 40 },
      items: [
        { id: 'it_bastion_key', name: 'Bastion Gate Key', type: 'quest', rarity: 'rare', description: 'Unlocks the Sunhaven Bastion Gate.', quantityMin: 1, quantityMax: 1, dropChance: 100 },
        {
          id: 'it_elixir_1',
          name: 'Sunfire Tonic',
          type: 'consumable',
          rarity: 'uncommon',
          description: 'Restores 16 HP to an ally.',
          quantityMin: 1,
          quantityMax: 2,
          dropChance: 100,
          useBlocks: [{ id: 'ub_1', type: 'heal', min: 16, max: 16, scope: 'target' }],
        },
      ],
    },
    {
      id: 'ch_wilds',
      name: 'Ranger Hollow Cache',
      description: 'Hidden supplies in the Emerald Wilds.',
      locked: false,
      goldRange: { min: 30, max: 50 },
      items: [
        {
          id: 'it_elixir_2',
          name: 'Crimson Vitality Vial',
          type: 'consumable',
          rarity: 'rare',
          description: 'Restores 22 HP and cures status effects.',
          quantityMin: 1,
          quantityMax: 1,
          dropChance: 100,
          useBlocks: [
            { id: 'ub_2', type: 'heal', min: 22, max: 22, scope: 'target' },
            { id: 'ub_3', type: 'cure', varName: 'all', scope: 'target' },
          ],
        },
      ],
    },
    {
      id: 'ch_aqueduct',
      name: 'Submerged Reliquary',
      description: 'Waterproof chest in the Sunken Aqueduct.',
      locked: true,
      lockDc: 12,
      goldRange: { min: 40, max: 65 },
      items: [
        { id: 'it_aegis_scroll', name: 'Aegis Ward Scroll', type: 'consumable', rarity: 'rare', description: 'Grants +14 Shield to an ally.', quantityMin: 1, quantityMax: 1, dropChance: 100, useBlocks: [{ id: 'ub_4', type: 'shield', min: 14, max: 14, scope: 'target' }] },
      ],
    },
    {
      id: 'ch_outpost',
      name: 'Ironclad Armory',
      description: 'Holds the Obsidian Seal needed for the Foundry Gate.',
      locked: true,
      lockDc: 13,
      goldRange: { min: 55, max: 80 },
      items: [
        { id: 'it_obs_seal', name: 'Obsidian Seal', type: 'quest', rarity: 'epic', description: 'Non-consumed passkey for the Ironclad Vault.', quantityMin: 1, quantityMax: 1, dropChance: 100 },
      ],
    },
    {
      id: 'ch_frost',
      name: 'Frozen Explorer Pack',
      description: 'Supplies on Frostspire Ridge.',
      locked: false,
      goldRange: { min: 45, max: 70 },
      items: [
        { id: 'it_frost_bomb', name: 'Frostbite Flask', type: 'consumable', rarity: 'rare', description: 'Deals 15 damage to an enemy.', quantityMin: 1, quantityMax: 2, dropChance: 100, useBlocks: [{ id: 'ub_5', type: 'damage', min: 15, max: 15, scope: 'target' }] },
      ],
    },
    {
      id: 'ch_catacombs',
      name: 'Crypt Bone-Coffer',
      description: 'Guarded by undead in the Blighted Catacombs.',
      locked: true,
      lockDc: 14,
      goldRange: { min: 65, max: 95 },
      items: [
        { id: 'it_phoenix', name: 'Phoenix Feather', type: 'consumable', rarity: 'legendary', description: 'Revives all fallen allies with 25 HP.', quantityMin: 1, quantityMax: 1, dropChance: 100, useBlocks: [{ id: 'ub_6', type: 'revive', hp: 25, scope: 'all_allies' }] },
      ],
    },
    {
      id: 'ch_foundry',
      name: 'Foundry Master Vault',
      description: 'Smelted treasures of the Clockwork Foundry.',
      locked: false,
      goldRange: { min: 80, max: 120 },
      items: [
        { id: 'it_sun_flask', name: 'Sunfire Flask', type: 'consumable', rarity: 'epic', description: 'Deals 18 damage + Burn.', quantityMin: 1, quantityMax: 1, dropChance: 100, useBlocks: [{ id: 'ub_7', type: 'damage', min: 18, max: 18, scope: 'target' }] },
      ],
    },
    {
      id: 'ch_observatory',
      name: 'Astral Star-Chest',
      description: 'Ancient celestial relics.',
      locked: true,
      lockDc: 15,
      goldRange: { min: 90, max: 130 },
      items: [
        { id: 'it_star_elixir', name: 'Starlight Elixir', type: 'consumable', rarity: 'epic', description: 'Restores 30 HP to an ally.', quantityMin: 1, quantityMax: 2, dropChance: 100, useBlocks: [{ id: 'ub_8', type: 'heal', min: 30, max: 30, scope: 'target' }] },
      ],
    },
    {
      id: 'ch_ramparts',
      name: 'Siege Quartermaster Chest',
      description: 'Final preparations before the Throne.',
      locked: false,
      goldRange: { min: 100, max: 150 },
      items: [
        { id: 'it_war_tonic', name: 'Vanguard Tonic', type: 'consumable', rarity: 'epic', description: 'Grants +18 Shield and +2 AC.', quantityMin: 1, quantityMax: 1, dropChance: 100, useBlocks: [{ id: 'ub_9', type: 'shield', min: 18, max: 18, scope: 'target' }] },
      ],
    },
    {
      id: 'ch_crown_vault',
      name: 'Treasury of the Shattered Crown',
      description: 'The ultimate royal hoard of Aethelgard.',
      locked: false,
      goldRange: { min: 500, max: 800 },
      items: [
        { id: 'it_crown', name: 'Restored Crown of Aethelgard', type: 'quest', rarity: 'legendary', description: 'Symbol of peace across the ten realms.', quantityMin: 1, quantityMax: 1, dropChance: 100 },
      ],
    },
  ],

  maps: [
    // 1. Sunhaven Bastion (32x22)
    {
      id: 'map_ae_1',
      name: '1. Sunhaven Bastion',
      width: 32,
      height: 22,
      tiles: walled(32, 22, 'stone', [
        { x: 2, y: 2, w: 8, h: 6, tile: 'grass' },
        { x: 24, y: 0, w: 1, h: 22, tile: 'wall' },
        { x: 24, y: 10, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p1_hero', kind: 'hero', refId: 'hero_kaelen', x: 4, y: 10, label: 'Party' },
        { id: 'ae_p1_ch', kind: 'chest', refId: 'ch_bastion', x: 10, y: 5, label: 'Bastion Chest' },
        {
          id: 'ae_p1_evt',
          kind: 'event',
          refId: 'evt',
          x: 14,
          y: 10,
          label: 'Commander',
          eventTitle: 'Bastion Commander Briefing',
          eventNarrative: 'Grab the Bastion Gate Key from the northern chest to unlock the eastern gate into the Emerald Wilds.',
          eventChoices: [],
        },
        {
          id: 'ae_p1_door',
          kind: 'door',
          refId: 'door',
          x: 24,
          y: 10,
          label: 'Bastion East Gate',
          doorCondition: { kind: 'has_item', itemName: 'Bastion Gate Key', minQty: 1, consumeKey: true },
        },
        { id: 'ae_p1_port', kind: 'portal', refId: 'map_ae_2', x: 29, y: 10, targetX: 2, targetY: 11, label: 'To Emerald Wilds' },
      ],
    },

    // 2. Emerald Wilds (34x24)
    {
      id: 'map_ae_2',
      name: '2. Emerald Wilds',
      width: 34,
      height: 24,
      tiles: walled(34, 24, 'grass', [
        { x: 10, y: 3, w: 4, h: 10, tile: 'water' },
        { x: 10, y: 11, w: 4, h: 2, tile: 'stone' },
        { x: 26, y: 0, w: 1, h: 24, tile: 'wall' },
        { x: 26, y: 11, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p2_back', kind: 'portal', refId: 'map_ae_1', x: 1, y: 11, targetX: 27, targetY: 10, label: 'To Bastion' },
        { id: 'ae_p2_en1', kind: 'enemy', refId: 'en_mire_goblin', enemyIds: ['en_mire_goblin', 'en_mire_goblin'], ambushable: true, x: 8, y: 11, label: 'Goblin Scouts' },
        { id: 'ae_p2_ch', kind: 'chest', refId: 'ch_wilds', x: 16, y: 5, label: 'Ranger Cache' },
        {
          id: 'ae_p2_evt',
          kind: 'event',
          refId: 'evt',
          x: 18,
          y: 12,
          label: 'Shrine',
          eventTitle: 'Mossy Wayshrine',
          eventNarrative: 'A weathered wayshrine hums with ancient energy.',
          eventChoices: [
            { id: 'ae_ev2_1', label: 'Inspect runes (Luck d20 >= 11)', checkType: 'dice_d20', dc: 11, successText: 'You attune to the shrine!', failText: 'Ambushers leap from the brush!', nextSceneId: '', failEnemyIds: ['en_mire_goblin'] },
            { id: 'ae_ev2_2', label: 'Leave it be', checkType: 'none', successText: 'You move on.', nextSceneId: '' },
          ],
        },
        { id: 'ae_p2_boss', kind: 'enemy', refId: 'en_timberjaw_alpha', enemyIds: ['en_timberjaw_alpha'], ambushable: false, x: 23, y: 11, label: 'Timberjaw Alpha' },
        {
          id: 'ae_p2_door',
          kind: 'door',
          refId: 'door',
          x: 26,
          y: 11,
          label: 'Wilds Guardian Gate',
          doorCondition: { kind: 'enemy_defeated', placementId: 'ae_p2_boss' },
        },
        { id: 'ae_p2_next', kind: 'portal', refId: 'map_ae_3', x: 31, y: 11, targetX: 2, targetY: 11, label: 'To Aqueduct' },
      ],
    },

    // 3. Sunken Aqueduct (34x24)
    {
      id: 'map_ae_3',
      name: '3. Sunken Aqueduct',
      width: 34,
      height: 24,
      tiles: walled(34, 24, 'stone', [
        { x: 6, y: 4, w: 18, h: 4, tile: 'water' },
        { x: 6, y: 16, w: 18, h: 4, tile: 'water' },
        { x: 15, y: 10, w: 1, h: 2, tile: 'trap' },
        { x: 26, y: 0, w: 1, h: 24, tile: 'wall' },
        { x: 26, y: 11, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p3_back', kind: 'portal', refId: 'map_ae_2', x: 1, y: 11, targetX: 29, targetY: 11, label: 'To Wilds' },
        { id: 'ae_p3_en1', kind: 'enemy', refId: 'en_aqueduct_ooze', enemyIds: ['en_aqueduct_ooze', 'en_mire_goblin'], ambushable: true, x: 10, y: 11, label: 'Sluice Pack' },
        { id: 'ae_p3_ch', kind: 'chest', refId: 'ch_aqueduct', x: 14, y: 14, label: 'Reliquary' },
        {
          id: 'ae_p3_evt',
          kind: 'event',
          refId: 'evt',
          x: 22,
          y: 11,
          label: 'Sluice Lever',
          eventTitle: 'Sluice Gate Mechanism',
          eventNarrative: 'Pulling this ancient lever drains the eastern floodgate!',
          eventChoices: [
            { id: 'ae_ev3_1', label: 'Pull the Sluice Lever', checkType: 'none', successText: 'The eastern Floodgate grinds open!', nextSceneId: '' },
          ],
        },
        {
          id: 'ae_p3_door',
          kind: 'door',
          refId: 'door',
          x: 26,
          y: 11,
          label: 'Aqueduct Floodgate',
          doorCondition: { kind: 'event_resolved', placementId: 'ae_p3_evt' },
        },
        { id: 'ae_p3_next', kind: 'portal', refId: 'map_ae_4', x: 31, y: 11, targetX: 2, targetY: 11, label: 'To Outpost' },
      ],
    },

    // 4. Ironclad Outpost (36x24)
    {
      id: 'map_ae_4',
      name: '4. Ironclad Outpost',
      width: 36,
      height: 24,
      tiles: walled(36, 24, 'stone', [
        { x: 27, y: 0, w: 1, h: 24, tile: 'wall' },
        { x: 27, y: 11, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p4_back', kind: 'portal', refId: 'map_ae_3', x: 1, y: 11, targetX: 29, targetY: 11, label: 'To Aqueduct' },
        { id: 'ae_p4_en1', kind: 'enemy', refId: 'en_iron_captain', enemyIds: ['en_iron_captain', 'en_royal_guard'], ambushable: false, x: 15, y: 11, label: 'Ironclad Garrison' },
        { id: 'ae_p4_ch', kind: 'chest', refId: 'ch_outpost', x: 20, y: 6, label: 'Armory Vault' },
        {
          id: 'ae_p4_door',
          kind: 'door',
          refId: 'door',
          x: 27,
          y: 11,
          label: 'Obsidian Seal Gate',
          doorCondition: { kind: 'has_item', itemName: 'Obsidian Seal', minQty: 1, consumeKey: false },
        },
        { id: 'ae_p4_next', kind: 'portal', refId: 'map_ae_5', x: 33, y: 11, targetX: 2, targetY: 12, label: 'To Frostspire' },
      ],
    },

    // 5. Frostspire Ridge (36x26)
    {
      id: 'map_ae_5',
      name: '5. Frostspire Ridge',
      width: 36,
      height: 26,
      tiles: walled(36, 26, 'stone', [
        { x: 8, y: 3, w: 18, h: 5, tile: 'water' },
        { x: 27, y: 0, w: 1, h: 26, tile: 'wall' },
        { x: 27, y: 12, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p5_back', kind: 'portal', refId: 'map_ae_4', x: 1, y: 12, targetX: 31, targetY: 11, label: 'To Outpost' },
        {
          id: 'ae_p5_evt',
          kind: 'event',
          refId: 'evt',
          x: 12,
          y: 12,
          label: 'Wyrm Ambush',
          eventTitle: 'Frostspire Ambush!',
          eventNarrative: 'Two Frostspire Wyrmlings swoop down from the icy peaks!',
          enemyIds: ['en_frost_wyrmling', 'en_frost_wyrmling'],
          eventChoices: [],
        },
        { id: 'ae_p5_ch', kind: 'chest', refId: 'ch_frost', x: 20, y: 18, label: 'Explorer Pack' },
        {
          id: 'ae_p5_door',
          kind: 'door',
          refId: 'door',
          x: 27,
          y: 12,
          label: 'Ridge Summit Gate',
          doorCondition: { kind: 'event_resolved', placementId: 'ae_p5_evt' },
        },
        { id: 'ae_p5_next', kind: 'portal', refId: 'map_ae_6', x: 33, y: 12, targetX: 2, targetY: 12, label: 'To Catacombs' },
      ],
    },

    // 6. Blighted Catacombs (36x26)
    {
      id: 'map_ae_6',
      name: '6. Blighted Catacombs',
      width: 36,
      height: 26,
      tiles: walled(36, 26, 'stone', [
        { x: 14, y: 12, w: 2, h: 1, tile: 'trap' },
        { x: 27, y: 0, w: 1, h: 26, tile: 'wall' },
        { x: 27, y: 12, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p6_back', kind: 'portal', refId: 'map_ae_5', x: 1, y: 12, targetX: 31, targetY: 12, label: 'To Frostspire' },
        { id: 'ae_p6_en1', kind: 'enemy', refId: 'en_crypt_necromancer', enemyIds: ['en_crypt_necromancer', 'en_bone_archer', 'en_bone_archer'], ambushable: true, x: 18, y: 12, label: 'Crypt Coven' },
        { id: 'ae_p6_ch', kind: 'chest', refId: 'ch_catacombs', x: 22, y: 6, label: 'Bone Coffer' },
        {
          id: 'ae_p6_door',
          kind: 'door',
          refId: 'door',
          x: 27,
          y: 12,
          label: 'Crypt Exit',
          doorCondition: { kind: 'enemy_defeated', placementId: 'ae_p6_en1' },
        },
        { id: 'ae_p6_next', kind: 'portal', refId: 'map_ae_7', x: 33, y: 12, targetX: 2, targetY: 12, label: 'To Foundry' },
      ],
    },

    // 7. Clockwork Foundry (38x26)
    {
      id: 'map_ae_7',
      name: '7. Clockwork Foundry',
      width: 38,
      height: 26,
      tiles: walled(38, 26, 'stone', [
        { x: 8, y: 4, w: 20, h: 4, tile: 'lava' },
        { x: 8, y: 18, w: 20, h: 4, tile: 'lava' },
      ]),
      placements: [
        { id: 'ae_p7_back', kind: 'portal', refId: 'map_ae_6', x: 1, y: 12, targetX: 31, targetY: 12, label: 'To Catacombs' },
        { id: 'ae_p7_en1', kind: 'enemy', refId: 'en_steam_sentinel', enemyIds: ['en_steam_sentinel', 'en_steam_sentinel'], ambushable: false, x: 16, y: 12, label: 'Forge Sentinels' },
        { id: 'ae_p7_ch', kind: 'chest', refId: 'ch_foundry', x: 24, y: 12, label: 'Foundry Vault' },
        { id: 'ae_p7_next', kind: 'portal', refId: 'map_ae_8', x: 35, y: 12, targetX: 2, targetY: 13, label: 'To Observatory' },
      ],
    },

    // 8. Astral Observatory (38x28)
    {
      id: 'map_ae_8',
      name: '8. Astral Observatory',
      width: 38,
      height: 28,
      tiles: walled(38, 28, 'stone', [
        { x: 10, y: 6, w: 16, h: 14, tile: 'grass' },
      ]),
      placements: [
        { id: 'ae_p8_back', kind: 'portal', refId: 'map_ae_7', x: 1, y: 13, targetX: 33, targetY: 12, label: 'To Foundry' },
        { id: 'ae_p8_en1', kind: 'enemy', refId: 'en_void_acolyte', enemyIds: ['en_void_acolyte', 'en_void_acolyte'], ambushable: true, x: 18, y: 13, label: 'Void Acolytes' },
        { id: 'ae_p8_ch', kind: 'chest', refId: 'ch_observatory', x: 24, y: 8, label: 'Star-Chest' },
        { id: 'ae_p8_next', kind: 'portal', refId: 'map_ae_9', x: 35, y: 13, targetX: 2, targetY: 13, label: 'To Ramparts' },
      ],
    },

    // 9. Crimson Ramparts (40x28)
    {
      id: 'map_ae_9',
      name: '9. Crimson Ramparts',
      width: 40,
      height: 28,
      tiles: walled(40, 28, 'stone', [
        { x: 12, y: 4, w: 14, h: 3, tile: 'lava' },
        { x: 30, y: 0, w: 1, h: 28, tile: 'wall' },
        { x: 30, y: 13, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p9_back', kind: 'portal', refId: 'map_ae_8', x: 1, y: 13, targetX: 33, targetY: 13, label: 'To Observatory' },
        { id: 'ae_p9_en1', kind: 'enemy', refId: 'en_crimson_drake', enemyIds: ['en_crimson_drake', 'en_royal_guard'], ambushable: false, x: 22, y: 13, label: 'Rampart Drake' },
        { id: 'ae_p9_ch', kind: 'chest', refId: 'ch_ramparts', x: 25, y: 8, label: 'Siege Chest' },
        {
          id: 'ae_p9_door',
          kind: 'door',
          refId: 'door',
          x: 30,
          y: 13,
          label: 'Throne Seal Gate',
          doorCondition: { kind: 'enemy_defeated', placementId: 'ae_p9_en1' },
        },
        { id: 'ae_p9_next', kind: 'portal', refId: 'map_ae_10', x: 37, y: 13, targetX: 2, targetY: 13, label: 'To Throne Room' },
      ],
    },

    // 10. Throne of the Shattered Crown (40x28)
    {
      id: 'map_ae_10',
      name: '10. Throne of the Shattered Crown',
      width: 40,
      height: 28,
      tiles: walled(40, 28, 'stone', [
        { x: 6, y: 4, w: 28, h: 3, tile: 'lava' },
        { x: 6, y: 21, w: 28, h: 3, tile: 'lava' },
        { x: 28, y: 0, w: 1, h: 28, tile: 'wall' },
        { x: 28, y: 13, w: 1, h: 1, tile: 'door' },
      ]),
      placements: [
        { id: 'ae_p10_back', kind: 'portal', refId: 'map_ae_9', x: 1, y: 13, targetX: 35, targetY: 13, label: 'To Ramparts' },
        { id: 'ae_p10_boss', kind: 'enemy', refId: 'en_malakor', enemyIds: ['en_malakor', 'en_royal_guard'], ambushable: false, x: 20, y: 13, label: 'Malakor (Boss)' },
        {
          id: 'ae_p10_door',
          kind: 'door',
          refId: 'door',
          x: 28,
          y: 13,
          label: 'Royal Crown Vault',
          doorCondition: { kind: 'enemy_defeated', placementId: 'ae_p10_boss' },
        },
        { id: 'ae_p10_ch', kind: 'chest', refId: 'ch_crown_vault', x: 34, y: 13, label: 'Crown Vault' },
      ],
    },
  ],
};
