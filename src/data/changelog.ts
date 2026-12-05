export const APP_VERSION = 'v2.8.0-dev21';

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
    version: 'v2.8.0-dev21',
    date: '2026-12-05',
    type: 'major',
    title: 'Serverless P2P Multiplayer & Proximity Combat Encounters',
    highlights: [
      'Host-authoritative WebRTC (trystero) multiplayer with shareable room codes / invite links, a 1-hero-per-player lobby that locks claimed heroes, and reconnect recovery that re-binds your hero and teleports it to the Host tile (buffering into an active encounter).',
      'Localized single-tile combat encounters: heroes and enemies inside aggroRadius are pulled into an encounter while everyone else stays free-roaming; free-roam enemies chase free-roamers and ignore heroes locked in combat.',
      'Mid-combat join-ins buffered until the current action ends: hero tile entry flips an SP-weighted ambush coin; enemy walk-ins join silently. Joiners are inserted by advantage / normal / disadvantage rules.',
      'New character script slots: On Combat Enter and On Ambush. Hardening: host controllerId cannot be hijacked by other peers; non-finite SP, turn index and timestep inputs are sanitized.',
    ],
  },
  {
    version: 'v2.8.0-dev20',
    date: '2026-12-05',
    type: 'fix',
    title: 'Clean Atomic Autocomplete (No Boilerplate Presets)',
    highlights: [
      'Formula autocomplete inside dmg/heal/shield now suggests atomic dice (d4, d6, d8, d10, d12, d20, d100), variables, and stats—and works mid-expression (e.g. dmg(d20 * d -> suggests d4..d100).',
      'Tabbing flip_coins, for _ in range, skip_turn, or play_sound now inserts clean empty parentheses with the cursor inside instead of pre-filled example code.',
    ],
  },
  {
    version: 'v2.8.0-dev19',
    date: '2026-12-05',
    type: 'mini',
    title: 'Coin Flip Block Picker & Dice Formulas (dmg(d20 * 10, target))',
    highlights: [
      'ON HEADS and ON TAILS inside Coin Flip blocks now let you add any effect type (Heal, Shield, Buff, Skip Turn, Var Mod, Item, Gold, Cure, Revive, Play Sound, If, Repeat, Log, etc.).',
      'Action formulas (dmg, heal, shield, heal_sp, heal_mana, coin flip %) now support live dice rolls like dmg(d20 * 10, target) and heal(2d6 + 4, self), logging the rolled dice results.',
    ],
  },
  {
    version: 'v2.8.0-dev18',
    date: '2026-12-05',
    type: 'fix',
    title: 'Include Uploaded Music in Rules Battle BGM Dropdown',
    highlights: [
      'The Battle BGM selector in Variables & Rules now lists all custom music uploaded in the Media Pool.',
    ],
  },
  {
    version: 'v2.8.0-dev17',
    date: '2026-12-05',
    type: 'mini',
    title: 'Media Pool Overhaul: Texture Edit/Rename, SFX/Music Split & Dynamic Battle BGM',
    highlights: [
      'Textures in the Media Pool can now be renamed inline and loaded back into the pixel-art painter to edit and update in-place.',
      'Separated + SFX and + Music uploads with inline rename, test playback, and non-destructive audio file replacement.',
      'Added Base Scenario Music settings and Starter Sound Overrides in the Media Pool, plus per-Enemy Node Battle BGM overrides in the Map Editor.',
      'Added Advantage, Normal, Disadvantage, and Boss battle music (with built-in starter synth themes and automatic combat-state detection).',
    ],
  },
  {
    version: 'v2.8.0-dev16',
    date: '2026-12-05',
    type: 'mini',
    title: 'DeepSeek API Provider for AI GM',
    highlights: [
      'Added dedicated DeepSeek API provider option (https://api.deepseek.com/v1) in AI GM Config.',
      'Added quick preset pills for deepseek-chat and deepseek-reasoner, plus Fetch Models support.',
    ],
  },
  {
    version: 'v2.8.0-dev15',
    date: '2026-12-05',
    type: 'fix',
    title: 'Walk Through Unlocked Doors & Legacy Target Selection',
    highlights: [
      'Fixed movement collision and line-of-sight checks so open doors placed on wall tiles allow the party to walk and see through.',
      'Target selection now supports both single_monster/single_hero and legacy single_enemy/single_ally skill targets, and highlights pickable monster tokens.',
    ],
  },
  {
    version: 'v2.8.0-dev14',
    date: '2026-12-05',
    type: 'fix',
    title: 'AI GM Door Unlocking Fix',
    highlights: [
      'Added the UNLOCK_DOOR AI GM mutation and synced unlockedDoorIds in Play Mode so doors pried open, picked, or broken via AI GM actually open on the map.',
      'UPDATE_MAP_TILE also automatically unlocks any door placement on a newly cleared tile.',
    ],
  },
  {
    version: 'v2.8.0-dev13',
    date: '2026-12-04',
    type: 'mini',
    title: 'AI GM Rename, Gemini 4/3 Presets, Reasoning Tier Toggle, Fetch Models & Icon Swap',
    downloadZip: './downloads/voyagescript-v2.8.0-dev13.zip',
    highlights: [
      'Updated Google Gemini presets to `gemini-4-hydrogen` (default), `gemini-3.8-flash`, `gemini-3.5-flash-lite`, and `gemini-2.5-flash-lite` while keeping custom Model ID entry.',
      'Added a **Reasoning Tier** toggle (`Low` / `Medium` / `High`, persisted in `localStorage`) that sends `generationConfig.thinkingConfig.thinkingLevel` for Gemini 3+ and 4 models and omits it for legacy 2.5 models and non-Gemini providers.',
      'Added a **Fetch Models** button in **AI GM Config** to query `/models` and display selectable quick-pick pills filtered to text `generateContent` models.',
      'Swapped **Import `.vss / .json`** (`Download` icon) and **Export `.vss`** (`Upload` icon) icons in the studio header and renamed all user-facing **DM / Dungeon Master** references to **GM / Game Master**.',
      'Prepared relative GitHub Pages asset paths (`./favicon.svg` + `base: "./"`) and updated live preview URLs for the renamed `voyagescript` repository.',
    ],
  },
  {
    version: 'v2.8.0-dev12',
    date: '2026-12-04',
    type: 'mini',
    title: 'Mobile Studio UI Overhaul + Hero/Monster Scopes, Random Targets, var Target & IsHero/IsMonster',
    downloadZip: './downloads/voyagescript-v2.8.0-dev12.zip',
    highlights: [
      'Fixed chunky **Mobile Studio UI**: collapsed topbar into a single compact row (`←`, title, `Play`, and `⋯` overflow menu for Mode/Docs/Changelog/Import/Export/Reset) and made studio tabs a single-row horizontally scrollable strip.',
      'Made all split-pane editors (**Heroes & Monsters**, **Loot Chests**, **Map Editor**, **Sandbox Combat**, **API Docs**) responsive on mobile, converting entity/chest sidebars into compact horizontal picker strips with tighter card & **EffectBuilder** padding.',
      'Replaced relative `Enemy`/`Ally` targeting everywhere with absolute **Hero / Monster** scopes (`all_monsters`, `all_heroes`, `ran_monster`, `ran_hero`, `ran_all`) and **Skill Targets** (`single_monster`, `random_monster`, `all_monsters`, `single_hero`, `random_hero`, `all_heroes`, `random_all`), including Sandbox Combat support and legacy script aliases.',
      'Added **Target Variables** (`var Target1 = ran_monster`) and **`IsHero(unit)` / `IsMonster(unit)`** conditions across Blocks, VoyageScript, Visual Node Graph, Runtime, and API Docs.',
    ],
  },
  {
    version: 'v2.8.0-dev11',
    date: '2026-12-04',
    type: 'fix',
    title: 'Mobile Landscape & Portrait UI Overhaul + EffectBuilder Dropdown',
    downloadZip: './downloads/voyagescript-v2.8.0-dev11.zip',
    highlights: [
      'Added automatic **Compact Mobile Landscape Mode** (`viewport height <= 520px`) in Play Mode: shrinks map tiles (`52px` → `38px`), slims top-left/top-right Exploration HUD bars, hides duplicate map title when area selector is shown, and auto-collapses `Party Stats` and `Log` by default.',
      'Shrunk mobile touch controls on compact landscape screens: Virtual Joystick `92×92` (knob `36×36`) and Interact button `66×66` so they no longer block the map.',
      'Reworked the **Mobile Battle Screen**: pinned bottom Action Bar (`flexShrink: 0`, `maxHeight: 34vh`, scrollable compact skill cards) so Skills & Items stay visible and tappable, added scrollable center arena, shrunk combatant tokens (`42px` heroes / `44px` enemies), tightened HP/SP/MP bars, and renamed `Sanity` → `SP` on battle hero bars.',
      'Fixed **Mobile Portrait** studio layout and enforced **Landscape Mode** while playing (with a rotate-device prompt when entering Play Mode in portrait).',
      'Compacted **EffectBuilder** `+ Add Block` buttons into a single categorized dropdown menu.',
    ],
  },
  {
    version: 'v2.8.0-dev10',
    date: '2026-12-04',
    type: 'mini',
    title: 'AI Game Master Mode, 2d6 Oracle & Live World Mutations',
    downloadZip: './downloads/voyagescript-v2.8.0-dev10.zip',
    highlights: [
      'Added **AI GM Slide-Out Drawer** in Play Mode (both Exploration & Combat) supporting **Google Gemini API**, **OpenAI-Compatible (OpenRouter)**, and **Local Ollama** stored strictly in client-side `localStorage`, with `Story`, `Neutral Referee`, and `Brutal OSR` tone presets and **Rolling Campaign Summary** memory.',
      'Implemented **Organic World Reality** (`dmWorldNotes` behind-the-screen panel hidden by default + automatic/manual **2d6 Oracle**) and **Two-Step Free-Form Action Loop** (pure-luck `d20`, stat-weighted coin flips, and dice/formula hazard damage).',
      'Added live session-local AI world mutations (`MODIFY_ENTITY_HP`, `ADD_STATUS`, `TRANSFER_ITEM` floor drops & pickups, `UPDATE_MAP_TILE`, `formula.ts`-scaled `SPAWN_ENTITY` & `SPAWN_CHEST`, `CREATE_CONNECTED_MAP`, and `PLAY_AUDIO`) with an **Undo Last AI Edit** snapshot stack and full `.vsp` persistence.',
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
