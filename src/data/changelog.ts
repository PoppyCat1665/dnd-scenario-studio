export const APP_VERSION = 'v2.10.0';

export interface ChangelogEntry {
  version: string;
  date: string;
  type: 'major' | 'mini' | 'fix';
  title: string;
  highlights: string[];
  downloadZip?: string;
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: 'v2.10.0',
    date: '2026-12-05',
    type: 'major',
    title: 'Combat Transitions, Overworld Sword Combat, Map Decorations & Scripting Overhaul',
    highlights: [
      'Combat Transitions & Victory Result Screen: Added two-phase diagonal slash + cross-fade transitions into/out of combat, persistent AMBUSH!! / DANGER!! in-combat banners, and an angular Victory Result Screen showing XP, Gold, dropped items, and hero level-ups/stat gains.',
      'Overworld Sword & Escape Overhaul: Added directional M1/Space/F sword swing with animated sweep SVG & sfx_sword audio, directional AMBUSH!!/Normal/DANGER!! rules without pre-combat coin tosses, Escape Coin Toss with bonus enemy turns on failure, non-boss map removal on escape, and disabled escaping from Bosses & Guardians.',
      'Map Decorations & Event Persistence: Added 50-prop Map Decorations tab (torches, trees, fountains, traps, statues, etc.) with passability/sight/interaction toggles and Stay vs. Disappear options for Events.',
      'Scripting & Editor Upgrades: Replaced var_mod/var_damage with var_apply and unit-exclusive local var blocks, added lowest_hp/sp/mana_ally scopes and dmgDealt/lastDmg formula vars, skill copy/paste, right-click map node delete, 6-dot drag reordering, enemy skill sequences with AI cursor animations, and IndexedDB + localStorage dual autosave.',
    ],
  },
  {
    version: 'v2.9.0-dev15',
    date: '2026-12-05',
    type: 'mini',
    title: 'In-Combat AMBUSH!! / DANGER!! Header Banner',
    highlights: [
      'Added a persistent slanted AMBUSH!! (gold/emerald) or DANGER!! (crimson) callout banner at the top-center of the Combat Screen matching the entry transition style.',
    ],
  },
  {
    version: 'v2.9.0-dev14',
    date: '2026-12-05',
    type: 'mini',
    title: 'Victory Result Screen, Screen Cross-Fades & Boss Escape Fix',
    highlights: [
      'Added an angular Victory Result Screen on combat clear showing XP gained, Gold earned, dropped items, and each hero’s current level, XP progress bar, and level-up stat gains (+Max HP / +ATK).',
      'Added a smooth dark cross-fade curtain when exiting the Result Screen back to the map, and deepened the combat entry transition backdrop so map and combat screens fuse cleanly.',
      'Removed the Escape button and blocked escaping for both Boss-tier enemies and non-ambushable Guardians (ambushable === false / direct_fight).',
    ],
  },
  {
    version: 'v2.9.0-dev13',
    date: '2026-12-05',
    type: 'fix',
    title: 'Two-Phase Combat Curtain Transition & Event Encounters',
    highlights: [
      'Upgraded the combat entry transition to a true two-phase curtain wipe: the flash, diagonal slash bars, and AMBUSH!!/DANGER!! banner cover the map, switch into the Combat screen behind the curtain, and wipe open to reveal the battle.',
      'Applied the combat entry transition to Event-triggered combat encounters as well.',
    ],
  },
  {
    version: 'v2.9.0-dev12',
    date: '2026-12-05',
    type: 'mini',
    title: 'Combat Entry Transitions, AMBUSH!!/DANGER!! & Escape Rules',
    highlights: [
      'Added a Persona/JRPG-style diagonal slash + flash combat transition when entering battle.',
      'Removed pre-combat coin/dice tosses: sword-striking an unaware non-boss enemy triggers AMBUSH!! (Heroes First + 3 Shield), striking a chasing enemy triggers Normal combat, and getting caught by a non-boss enemy triggers DANGER!! (Enemies First). Bosses and Guardians always use the clean normal transition.',
      'Escaping from a non-boss enemy now removes that enemy from the map, and the Escape button is disabled/removed during Boss battles.',
    ],
  },
  {
    version: 'v2.9.0-dev11',
    date: '2026-12-05',
    type: 'mini',
    title: 'Escape Coin Toss & Combat Polish',
    highlights: [
      'Escape Combat now triggers a coin toss based on living ally vs. living enemy percentage and average level gap, complete with the coin flip animation.',
      'On a failed escape (Tails), all living enemies immediately take 1 bonus turn before control returns to the current hero.',
      'Fixed an issue where escaping while on the target-selection screen left the skill tab stuck on select-target upon re-entering combat.',
    ],
  },
  {
    version: 'v2.9.0-dev10',
    date: '2026-12-05',
    type: 'mini',
    title: 'Animated Sword Sweep SVG & Sword Whoosh SFX',
    highlights: [
      'Replaced the static slash border with a full **320ms sweeping Sword SVG + glowing golden arc** (`.anim-sword-sweep`) pivoting in front of `YOU` toward the clicked M1 / facing direction.',
      'Added a dedicated **`sfx_sword`** Web Audio whoosh & blade shimmer sound in `audioEngine.ts` when swinging.',
    ],
  },
  {
    version: 'v2.9.0-dev9',
    date: '2026-12-05',
    type: 'mini',
    title: 'M1 (Left-Click) Directional Sword Swing',
    highlights: [
      'Bound **M1 (Left-Click)** on the Play Mode map to swing your sword directly toward the clicked cursor direction (`N`/`S`/`E`/`W`), while keeping `[Space]`/`[F]` and the mobile **Sword** button active.',
    ],
  },
  {
    version: 'v2.9.0-dev8',
    date: '2026-12-05',
    type: 'mini',
    title: 'Overworld Sword Swing Mechanic',
    highlights: [
      'Changed map enemy initiation to an active **Sword Swing** (`[Space]` / `[F]` on PC or the **Sword** touch button on mobile): swinging renders a directional slash arc in front of `YOU` and strikes enemies within reach for an immediate **Hero Ambush** (First Strike + 3 Shield).',
      'Passive walking contact with enemies no longer grants a free backstab—enemies bumping into you trigger a Front Clash or Enemy Advantage (if they catch you from behind).',
    ],
  },
  {
    version: 'v2.9.0-dev7',
    date: '2026-12-05',
    type: 'mini',
    title: '50-Prop Map Decorations Tab & Persistent Event Triggers',
    highlights: [
      'Reorganized the `MapEditor` left palette into **Terrain**, **Tokens**, and **Deco (50)** tabs, featuring a searchable, categorized 4-column icon grid of **50 built-in decorations** (Nature, Dungeon & Ruins, Town & Interior, Magic & Shrines, Lighting & Utility).',
      'Each placed decoration supports **Passable (Walk Through)**, **Blocks Enemy Sight**, and **Interactable (`[E]`)** with optional Narrative, Choices, On-Interact `EffectBuilder` scripts, and glowing lighting effects in Play Mode.',
      'Added **After Resolving: Disappear / Stay on Map** (`persistAfterResolve`) to both **Event Triggers** and **Interactable Decorations**.',
    ],
  },
  {
    version: 'v2.9.0-dev6',
    date: '2026-12-05',
    type: 'mini',
    title: 'var_apply (Declared Variables) & var (Unit-Exclusive Local Variables)',
    highlights: [
      'Replaced `var_mod` and `var_damage` in `EffectBuilder` dropdowns with **`var_apply`** and **`var`** (keeping legacy `var_mod`/`var_damage` working silently for older campaigns).',
      '**`var_apply`**: Pick any variable declared in the **Variables & Rules** tab (e.g. `Burn`, `Wound`, `Doom`), and for Dictionary variables, edit all its keys (`dmg`, `count`, etc.) in a single block.',
      '**`var`**: Declare and modify unit-exclusive local counters or tags (such as `Charge` or `Marked`) directly on `self`, `target`, or allies.',
    ],
  },
  {
    version: 'v2.9.0-dev5',
    date: '2026-12-05',
    type: 'fix',
    title: 'Coin Flip Block Type Picker & Drag-Handle-Only Reordering',
    highlights: [
      'Restored full categorized block-type dropdown (`+ Add Heads Effect...`, `+ Add Tails Effect...`, `+ Add Nested Effect...`) inside `coin_flip` and `repeat` blocks in `EffectBuilder` so any effect (`Heal SP`, `Heal HP`, `Shield`, `Buff`, etc.) can be added.',
      'Fixed text selection inside input boxes triggering card dragging: `draggable` is now armed only when grabbing the 6-dot `GripVertical` handle in `EffectBuilder`, `EntityCreator`, and `MapEditor`.',
    ],
  },
  {
    version: 'v2.9.0-dev4',
    date: '2026-12-05',
    type: 'mini',
    title: 'Lowest HP/SP/Mana Ally Scopes & dmgDealt Formula Variable',
    highlights: [
      'Added **`lowest_hp_ally`**, **`lowest_sp_ally`**, and **`lowest_mana_ally`** target scopes to `EffectBuilder`, `scriptCodec`, and `scriptRunner` so Heal, Heal SP, Heal Mana, Shield, and Buff blocks can automatically target the neediest living ally.',
      'Added **`dmgDealt`** (cumulative damage dealt so far in the skill) and **`lastDmg`** (most recent hit damage) to formula evaluation (`formula.ts` + `scriptRunner.ts`), enabling effects like healing 20% of damage dealt (`dmgDealt * 0.2`) on coin flip or follow-up blocks.',
    ],
  },
  {
    version: 'v2.9.0-dev3',
    date: '2026-12-05',
    type: 'mini',
    title: 'Copy/Paste Skills, Blank New Variables & Right-Click Node Delete',
    highlights: [
      'Added **Copy & Paste Skill** buttons in `EntityCreator` so you can copy any Hero or Enemy ability (including all nested effect blocks) and paste it onto any other Hero or Enemy with fresh IDs.',
      'New variables created via **+ Add Variable** in `VariablesEditor` now start completely blank (`name`, `initialDict`, and `description`).',
      'Added **Right-Click to Delete Node** on the `MapEditor` grid (suppressing the browser context menu and removing any placed node at the clicked tile).',
    ],
  },
  {
    version: 'v2.9.0-dev2',
    date: '2026-12-05',
    type: 'mini',
    title: 'Skill Coin/Dice Animations Above Battle Bar & 6-Dot Drag Reordering',
    highlights: [
      'Added live **Coin Flip & Dice Roll animations** above the bottom battle action bar whenever a Hero or Enemy skill triggers `coin_flip`, `coin_toss`, or `dice_gte`, revealing the Heads/Tails or dice result before impact.',
      'Added **6-dot drag handles (`GripVertical`)** with drag-and-drop reordering to `EffectBuilder` script blocks (including nested blocks), `EntityCreator` skill cards, and `MapEditor` enemy skill sequence steps.',
      'Fixed dictionary key input losing focus after typing one character in `VariablesEditor` by using a stable row key and `onBlur` empty-key fallback.',
      'Added **IndexedDB + `localStorage` dual autosave** (`autosave.ts`) with a live `Autosaved` status badge in the top bar so large campaigns never silently lose edits on refresh.',
    ],
  },
  {
    version: 'v2.9.0-dev1',
    date: '2026-12-05',
    type: 'mini',
    title: 'Enemy Skill Sequences, Smart Target Selection & Two-Step Cursor Animation',
    highlights: [
      'Added per-enemy slot **Skill Sequence** configuration on Map Enemy Nodes (`MapEditor`), with ordered steps, looping execution, and optional per-step **Target Rules** (`Auto`, `Lowest HP`, `Highest HP`, `Random`, `Self`, `Lowest HP Ally`, `Unbuffed Ally`).',
      'Upgraded Enemy AI in Play Mode (`PlayAdventure`): falls back to priority-based Smart AI (heals/shields injured allies `< 60%` HP, ~30% chance to buff/shield unbuffed allies or self, otherwise attacks tactical hero targets) and deducts both `SP` and `Mana`.',
      'Added **two-step enemy mouse cursor animation** across the battle arena: cursor glides to and clicks the chosen skill card, then glides onto the battle stage to highlight and click the chosen hero or ally/self token before executing.',
    ],
  },
  {
    version: 'v2.9.0',
    date: '2026-12-04',
    type: 'major',
    title: 'VoyageScript 2.9.0 — Custom Grounds, Audio/BGM, Media Pool, SP/Mana, .vss & .vsp',
    highlights: [
      'Rebranded to **VoyageScript** with native **`.vss`** scenario export/import (backward-compatible `.json`/`.zip`) and **Savepoint** nodes (`💾`) for **`.vsp`** save/load.',
      'Added **Custom Ground Creator**, **Media & Audio Pool** with built-in **16×16 / 32×32 Pixel Texture Painter**, and **Web Audio Starter SFX & BGM Engine** (`play_sound()`).',
      'Unified **Sanity (`SP`)** & **Mana** resources, `skip_turn()` with optional stack spending, `random_enemy` / `random_ally` targeting with confirmation, smooth 60fps exploration + mobile virtual joystick + landscape Play Mode enforcement, and compact **EffectBuilder** block dropdown.',
    ],
  },
  {
    version: 'v2.8.0-dev9',
    date: '2026-12-04',
    type: 'mini',
    title: 'VoyageScript Rebrand, .vss Scenario Format & Savepoint .vsp Saves',
    downloadZip: './downloads/voyagescript-v2.8.0-dev9.zip',
    highlights: [
      'Rebranded the entire application, UI headers, HTML title, package metadata, and starter campaigns to **VoyageScript** (with automatic `localStorage` migration from legacy keys).',
      'Native **`.vss`** (VoyageScript Scenario) export/import format (preserving custom ground types & media pool), with backward-compatible `.json` and `.zip` file picker support.',
      'Added **Savepoint** map nodes (`💾`) in Map Editor and Play Mode to download **`.vsp`** (VoyageScript Progress) save files, plus **Load Save (`.vsp`)** in both File Manager and Play Mode.',
    ],
  },
  {
    version: 'v2.8.0-dev8',
    date: '2026-12-04',
    type: 'mini',
    title: 'Custom Ground Types, Pixel Texture Painter, Media Pool & Audio Engine',
    downloadZip: './downloads/dnd-scenario-studio-v2.8.0-dev8.zip',
    highlights: [
      'Added **Custom Ground Creator** in Map Editor: create unlimited ground types with `passable`, `passableCondition` (e.g. item required), `blocksSight`, `speedMultiplier`, `damageOnTouch`, `touchCooldownSec`, `onTouchSoundId`, and full `onTouch` EffectBuilder scripts.',
      'Added **Media & Audio Pool** tab with a built-in **16×16 / 32×32 Pixel Art Texture Painter** (brush, fill bucket, eraser, palette) and Image/Audio file upload.',
      'Added **Web Audio Starter Sounds & Music** (`sfx_hit`, `sfx_magic`, `sfx_heal`, `sfx_coin`, `sfx_dice`, `sfx_chest`, `sfx_door`, `sfx_trap`, `sfx_victory`, `sfx_ambush`, `bgm_dungeon`, `bgm_battle`, `bgm_town`), Map & Battle BGM selectors, `play_sound()` Script Block, and a HUD Mute toggle.',
    ],
  },
  {
    version: 'v2.8.0-dev7',
    date: '2026-12-04',
    type: 'mini',
    title: 'Updated Scripting API Docs & README with Full Changelog',
    highlights: [
      'Updated in-app Scripting API Docs (`apiDocs.ts`) for `heal_sp`, `heal_mana`, `skip_turn`, `SP`/`Mana` formula identifiers, and 2D Exploration / Sight Cones.',
      'Rewrote `README.md` with full feature documentation, dev setup, preview links, and complete version changelog.',
    ],
  },
  {
    version: 'v2.8.0-dev6',
    date: '2026-12-04',
    type: 'mini',
    title: 'Sanity (SP) Unification, Dedicated Mana API, Turn-Start Heal SP & Skip Turn',
    highlights: [
      'Unified `Sanity` -> `SP` across formulas, scripts, and campaigns (`50 + SP * 2`), while displaying `Sanity` on the player HUD & battle bars.',
      'Added a dedicated **Mana** resource & API: `maxMana`, `currentMana`, skill `manaCost`, `heal_mana(amount, scope)` EffectBlock, and `Mana` / `maxMana` formula identifiers.',
      'Removed hardcoded per-turn SP regeneration in favor of `heal_sp` in Turn Start Scripts, and added `skip_turn` with optional stack spending.',
      'Added "Random Enemy" and "Random Ally" skill targeting with Confirm / Cancel, 60fps 2D movement, [E] interactables, and Mobile Joystick.',
    ],
  },
  {
    version: 'v2.7.0',
    date: '2026-12-04',
    type: 'mini',
    title: 'Wandering/LOS Chasing Enemies, Safe Spawn Zones, Shop Nodes, Scripted Drops & Astral Labyrinth',
    highlights: [
      'Enemies set to "Wander & Chase" patrol the map and chase you when in Line of Sight (7 tiles) — duck behind walls or closed doors to break aggro!',
      'Added Enemy Spawn Zones (spawnCount, spawnRadius, minPlayerDist) so enemies never spawn right next to the player.',
      'Guardians offer "I\'m not ready (Step Back)"; normal enemies use SP-scaled Coin Flips for Ambush (All Heroes First) or Escape, with randomized individual turn order in normal fights.',
      'Added Merchant Shop Nodes (kind: "shop"), On-Use Script editors on Enemy Loot Drops & Shop Items, and the new "Chronicles of the Astral Labyrinth" maze campaign.',
    ],
  },
  {
    version: 'v2.6.0',
    date: '2026-12-04',
    type: 'mini',
    title: 'Level & XP Scaling, Enemy Loot Drops, Equippable Gear & Retreat Prompt',
    highlights: [
      'Removed legacy STR/DEX/CON/INT/WIS/CHA stats in favor of Level + XP scaling with editable formulas (XP to Next Level, HP Gain/Level, Dmg Bonus/Level) in Rules.',
      'Enemies now have Level, XP Reward, Gold Reward, and configurable Loot Drops (including Weapons with +Atk and Armor with +AC that can be equipped on Heroes from the Bag).',
      'Approaching any enemy (including Direct Fight guards/bosses) now offers an "I\'m not ready (Step Back)" option to retreat to your previous tile.',
    ],
  },
  {
    version: 'v2.5.0',
    date: '2026-12-04',
    type: 'mini',
    title: 'Conditional Locked Doors, Python-Dict Variables & 10-Area Mega Campaign',
    highlights: [
      'Added Conditional Locked Doors (kind: "door") in Map Editor & Play Mode that unlock via Key/Item (with optional key consumption), Enemy/Boss Defeated, Event Resolved, or Global Variable/Dict checks.',
      'Replaced Potency & Count with Python-style Dictionary variables (e.g. target.Burn["dmg"] += 3, dmg(10 * Burn["dmg"], target)) and fixed sticky iPad/touch hover highlights.',
      'Added a massive new 10-area showcase campaign: "The Shattered Crown of Aethelgard" featuring 4 Heroes, 12 Enemies, 10 Chests, Locked Doors, and Python-Dict mechanics.',
    ],
  },
  {
    version: 'v2.4.0',
    date: '2026-12-04',
    type: 'mini',
    title: 'Full-Width Workspace & Enhanced Event Trigger Editor',
    highlights: [
      'Removed the right-hand Luck Dice & Coin Toss / Session Log side panel so the Map Editor and workspace tabs use the full screen width.',
      'New Event Triggers now start with 0 actions (narrative-only) and show a Continue button in Play Mode.',
      'Added "+ Add Action" presets (Direct Action, Luck d20, Coin Toss, Combat Action), action deletion, and On-Event / On-Success / On-Fail enemy combat pickers.',
    ],
  },
  {
    version: 'v2.3.0',
    date: '2026-12-04',
    type: 'mini',
    title: 'Interactive Ally & Enemy Target Selection',
    highlights: [
      'Clicking a single-target skill (single_enemy or single_ally) or using an item in combat now prompts you to click the exact Ally or Enemy token you want to target.',
      'Using an item from the Bag on the Map Screen lets you pick which party member receives the effect.',
    ],
  },
  {
    version: 'v2.2.0',
    date: '2026-12-03',
    type: 'mini',
    title: '8-Area Extended Campaign & New Script Functions (cure, revive, give_gold)',
    highlights: [
      'Added cure("var"|"all", scope), revive(hp, scope), and give_gold(n)/take_gold(n) to the Python script engine, visual blocks, autocomplete, and API Docs.',
      'Expanded Chronicles of Emberfall into an 8-area campaign (Oakhaven Outpost, Whispering Woods, Moonlit Ruins, Ashen Crossroads, Obsidian Cavern, Sunken Foundry, Inner Forge, Emberfall Sanctum) with 8 enemy types and 6 chests.',
    ],
  },
  {
    version: 'v2.1.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'New 10-Minute Showcase Campaign: Chronicles of Emberfall',
    highlights: [
      'Added a built-in 3-area campaign ("Chronicles of Emberfall") with 3 heroes, 4 enemy types, multi-enemy nodes, ambush vs direct fights, SP/Mana skills, melee/magic/ranged animations, Burn/Bleed/Sanity/Doom variables, and item checks.',
    ],
  },
  {
    version: 'v2.0.1',
    date: '2026-12-03',
    type: 'fix',
    title: 'Fix Enemy Turn Freeze & Visual Enemy AI',
    highlights: [
      'Fixed an animation timing bug where enemies could get stuck on "is acting..." after a player attack.',
      'Enemy turns now display the enemy skill bar with an animated cursor that glides to and clicks the chosen skill, highlights the target hero, and shows floating HP/Shield popups.',
    ],
  },
  {
    version: 'v2.0.0',
    date: '2026-12-03',
    type: 'major',
    title: 'Fullscreen Playfield & Battle Screen Revamp',
    highlights: [
      'Play Mode is now a true 100vw × 100vh fullscreen experience; removed the manual Dice/Coin tray.',
      'Map Screen features floating Area Name (top-left), Notifications + expandable Bag (top-right), Party Stats (bottom-left), and a player-centered camera supporting maps up to 100×100.',
      'Map Editor now supports map dimensions up to 100×100 with a Zoom slider.',
      'Battle Screen revamped with left-side Party tokens, right-side Enemy tokens, active-turn ring indicator, hover stat/stack tooltips (Burn, Bleed, Buffs, AC, SP), and bottom-center Active Player HP/SP + Usable Skills bar.',
      'Added configurable Max SP / Mana, SP Regen / Turn, and Skill Attack Type (Melee Slide, Ranged Bolt, Magic Spell, Support Aura) + SP Cost in the Scenario Editor.',
    ],
  },
  {
    version: 'v1.5.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'Unified Enemy Nodes & Clean Terminology',
    highlights: [
      'Replaced individual enemy brushes in Map Editor with a single Enemy Node brush.',
      'Click any Enemy Node on the map to configure multiple enemies in the encounter and toggle Ambushable on/off.',
      'Removed all external game references from UI labels, docs, and changelog.',
    ],
  },
  {
    version: 'v1.4.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'VS Code Scripting QoL & Context-Aware Autocomplete',
    highlights: [
      'Parameter-aware autocomplete now pops up immediately inside function arguments (e.g., dmg(5..8, |) suggests target, self, all_enemies, all_allies) and shows a live signature hint bar.',
      'Context-aware suggestions added for all functions: dmg/deal/heal/shield, buff, add_stack/set_stack, add_var/set_var, deal_var, has_item/give_item/take_item, flip_coins, log, and if/elif conditions.',
      'Added VS Code editor QoL: auto-closing ( ) and quotes (" / \'), selection wrapping, skip-over closing chars, Backspace pair deletion, smart Enter auto-indent after :, and Ctrl+Space manual trigger.',
    ],
  },
  {
    version: 'v1.3.1',
    date: '2026-12-03',
    type: 'fix',
    title: 'Remove Duplicate Docs Button',
    highlights: [
      'Removed the duplicate Docs / Script Docs button from the File Manager and Studio headers.',
    ],
  },
  {
    version: 'v1.3.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'Reworked Portals & World Portal Graph',
    highlights: [
      'Replaced per-area portal brushes with a single Portal brush in Map Editor.',
      'Placed portals auto-name uniquely (Portal 1, Portal 2...) and enforce unique names per map.',
      'Added the World Portal Graph modal: drag wires from any Portal OUT pin to another Map Area or Portal IN pin.',
    ],
  },
  {
    version: 'v1.2.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'Roblox-Style Creator Scripting API Reference',
    highlights: [
      'Upgraded the Docs modal into a 2-pane Roblox Creator Docs-style API Reference.',
      'Added live API search, categorized sidebar, function signatures, parameter tables, and one-click Copy buttons for every function, condition, stack, and property.',
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'Scripting Documentation Modal',
    highlights: [
      'Added a dedicated "Docs" button in the File Manager, Studio header, and Script Builder.',
      'Includes full Python-style reference for dmg/heal/shield formulas, if/elif/else, Potency & Count stacks, item checks, and weighted coin flips.',
    ],
  },
  {
    version: 'v1.0.0',
    date: '2026-12-03',
    type: 'major',
    title: 'VoyageScript — Full Release',
    highlights: [
      'Scenario File Manager landing page with Blank Template, Starter Clone, and Folder/ZIP import & export.',
      'Seamless 2D multi-area Game Map with WASD/Arrow movement, Area Portals, and Map-Triggered Event Popups.',
      'Tactical Combat UI with Sneak/Ambush vs. Direct Fight enemies, On Combat/Turn Start & End hooks, and auto-executing skills.',
      'Potency & Count stacks, Global/Local variables, stack-weighted multi-coin flips, and adjustable Scenario Rules.',
      'Node-Graph Visual Scripting Popup with draggable Bezier wires + Python-style Script Editor with VS Code-style prefix autocomplete and unified dmg()/heal()/shield() formulas.',
      'Animated Dice Roll (d4–d100 + custom sides) and Coin Toss visuals.',
    ],
  },
];
