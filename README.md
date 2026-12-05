# VoyageScript

An interactive **2D RPG Campaign Studio + Playable Engine** built with React, TypeScript, and Vite. Design multi-area maps, custom heroes, enemies, loot drops, merchant shops, savepoints, conditional locked doors, and Python-like combat/lifecycle scripts — export them as **`.vss`** (VoyageScript Scenario) packages, and play them live at 60fps on desktop or mobile with **`.vsp`** (VoyageScript Progress) save files.

- **Live (Main):** https://poppycat1665.github.io/voyagescript/
- **Live Dev Preview (`vdev-1`):** https://poppycat1665.github.io/voyagescript/vdev-1/

---

## Core Features

### 1. Play Mode (60fps 2D Exploration & Turn-Based Combat)
- **Smooth 2D Movement:** Continuous 60fps movement with wall, water, and closed-door sliding collision (`WASD` / Arrow keys on PC, **Virtual Analog Joystick** on mobile/touch or via the Top-Left `Gamepad2` toggle). The tile grid is only visible in the Map Editor.
- **`[E]` / Interact Button:** Chests, Shops, Savepoints, Event Triggers, Locked Doors, and Portals display a floating `[E]` prompt when nearby on PC and activate the **Interact** button on mobile.
- **Savepoint Nodes & `.vsp` Saves:** Step on or interact with a Savepoint node to download a **`.vsp`** (VoyageScript Progress) save file of your full adventure state (map, party stats/gear/inventory, variables, defeated enemies, opened chests/doors), and resume anytime from the File Manager or Play Mode.
- **Directional Facing & 90° Sight Cones:** Both `YOU` and roaming/guardian enemies display facing arrows (`▲ ▼ ◀ ▶`). Patrolling enemies only aggro when you enter their forward 90° sight cone (within configurable range & unobstructed Line of Sight).
- **Directional Encounter Outcomes:**
  - **Backstab (`player_behind`):** Configurable **d20 Backstab Roll** (`>= 12` Hero Ambush with First Strike + 3 Shield, `2–11` normal combat, `1` Enemy Advantage) or Coin Flip mode.
  - **Front Clash:** Level-difference Coin Flip (`50 + (heroLevel - enemyLevel) * 12`%).
  - **Ambushed from Behind (`enemy_behind`):** Immediate Enemy Advantage (all enemies act first).
  - **Guardians:** Prompt with **Engage & Fight!** or **I'm not ready (Step Back)**.
- **Sanity (SP) & Mana:** Separate **Sanity (`SP`)** and **Mana** resources with independent skill costs (`spCost`, `manaCost`), HUD bars, and formula identifiers (`SP`, `maxSP`, `Mana`, `maxMana`).
- **Random Target Skills & Scopes:** Hero/Monster skill targets (`Single/Random/All Monster`, `Single/Random/All Hero`, `Random Any (All)`) with a **Confirm / Cancel** bar before rolling random targets, plus EffectBlock scopes `ran_monster`, `ran_hero`, `ran_all`, `all_monsters`, and `all_heroes`.
- **Skip Turn & Stacks:** `skip_turn` EffectBlock stuns targets for N turns, with optional stack variable spending (`local` or `global`).

### 2. Scenario Studio & Scripting Engine
- **Map Editor:** Multi-area maps, terrain brushes, **Spawn Zones** (with safe `minPlayerDist` buffer), **Merchant Shop Nodes**, **Conditional Locked Doors** (`has_item`, `enemy_defeated`, `event_resolved`, `global_var`), **Event Triggers**, and **World Portal Graph**.
- **Visual & Python-Style Script Builder:** Write scripts using drag/block UI, Python-like text (`var Target1 = ran_monster`, `dmg()`, `heal()`, `heal_sp()`, `heal_mana()`, `skip_turn()`, `shield()`, `buff()`, `flip_coins()`, `if IsHero(Target1):` / `IsMonster(Target1)`, `for _ in range(n):`), or the **Visual Node Graph**, with autocomplete and dry-run testing.
- **Variables & Adjustable Rules:** Python-dict local/global variables, XP/HP/Damage level-scaling formulas, directional ambush & sight-cone rules, and Global Combat/Turn Start/End lifecycle hooks.

---

## Development

```bash
npm install
npm run dev      # Start Vite dev server
npm run lint     # Run oxlint
npm run build    # TypeScript check + production build
npm test         # Run Vitest suite
```

---

## Changelog

### v2.8.0-dev21 (2026-12-05)
- **Serverless P2P Multiplayer:** Host-authoritative WebRTC (trystero) rooms with shareable room codes / invite links, a 1-hero-per-player lobby, and reconnect recovery that re-binds your hero and teleports it to the Host tile.
- **Proximity Combat Encounters:** Single-tile encounters pull heroes and enemies within `aggroRadius`; free-roam enemies chase free-roamers; mid-combat hero (SP coin-flip ambush) and enemy join-ins are buffered until the current action ends and inserted by advantage state.
- **New Character Scripts:** `On Combat Enter` and `On Ambush` slots.
- **Hardening:** Peers cannot hijack the Host `controllerId`; non-finite SP, turn-index and timestep inputs are sanitized.

### v2.8.0-dev13 (2026-12-04)
- **Gemini Presets & Fetch Models:** Replaced deprecated Gemini 2.5 presets with `gemini-4-hydrogen` (default), `gemini-3.8-flash`, `gemini-3.5-flash-lite`, and `gemini-2.5-flash-lite`, and added a **Fetch Models** button in **AI GM Config** to dynamically list text `generateContent` models.
- **Reasoning Tier Toggle:** Added a `Low` / `Medium` / `High` Reasoning Tier toggle (`localStorage`) that sends `generationConfig.thinkingConfig.thinkingLevel` for Gemini 3+ / 4 models and omits it for legacy 2.5 models and non-Gemini providers.
- **AI GM Rename & Icon Swap:** Replaced all user-facing **DM / Dungeon Master** references with **GM / Game Master**, and swapped **Import `.vss / .json`** (`Download` icon) and **Export `.vss`** (`Upload` icon) icons in the studio header.
- **VoyageScript GitHub Pages Paths:** Updated favicon to relative `./favicon.svg` and updated live URLs for the `voyagescript` GitHub Pages repository.

### v2.8.0-dev12 (2026-12-04)
- **Mobile Studio UI Overhaul:** Collapsed the studio topbar into a single compact row on mobile (`←`, title, `Play`, and a `⋯` overflow menu for Mode/Docs/Changelog/Import/Export/Reset), turned studio tabs into a single-row horizontally scrollable strip, and converted split-pane editors (Heroes & Monsters, Loot Chests, Map Editor, Sandbox Combat, API Docs) to responsive stacked layouts with horizontal picker strips and tighter card/EffectBuilder padding.
- **Hero / Monster Scopes & Random Targets:** Replaced relative `Enemy`/`Ally` scopes and skill targets everywhere with absolute Hero/Monster targeting (`all_monsters`, `all_heroes`, `ran_monster`, `ran_hero`, `ran_all`, plus `random_all` skill target and Sandbox Combat support), while keeping legacy script aliases.
- **Target Variables & Faction Checks:** Added `var Target1 = ran_monster` (store & reuse a picked unit across multiple blocks) and `IsHero(unit)` / `IsMonster(unit)` conditions across Blocks, VoyageScript, Visual Node Graph, Runtime, and API Docs.

### v2.8.0-dev11 (2026-12-04)
- Added automatic **Compact Mobile Landscape Mode** (`height <= 520px`) in Play Mode: `38px` map tiles, slim Exploration HUD, auto-collapsed `Party Stats` & `Log`, and compact touch controls (`92×92` Joystick, `66×66` Interact).
- Overhauled **Mobile Battle Screen**: pinned bottom Action Bar (`maxHeight: 34vh`, scrollable compact skill cards), scrollable center arena, smaller tokens (`42px` heroes / `44px` enemies), tighter HP/SP/MP bars, and `Sanity` → `SP` label cleanup.
- Fixed **Mobile Portrait** studio layout and enforced **Landscape Mode** when playing.
- Compacted **EffectBuilder** add-block buttons into a categorized dropdown menu.

### v2.8.0-dev10 (2026-12-04)
- Added **AI Game Master Mode** slide-out drawer in Play Mode supporting **Google Gemini API**, **OpenAI-Compatible (OpenRouter)**, and **Local Ollama** (`localStorage` only), with tone presets and **Rolling Campaign Summary** memory.
- Added **Organic World Reality** (`dmWorldNotes` + **2d6 Oracle**), **Two-Step Free-Form Action Loop**, and live session-local world mutations (`MODIFY_ENTITY_HP`, `ADD_STATUS`, `TRANSFER_ITEM`, `UPDATE_MAP_TILE`, `SPAWN_ENTITY`, `SPAWN_CHEST`, `CREATE_CONNECTED_MAP`, `PLAY_AUDIO`) with an **Undo Last AI Edit** snapshot stack.

### v2.8.0-dev9 (2026-12-04)
- Rebranded the studio to **VoyageScript**, introduced native **`.vss`** scenario files, and added **Savepoint** nodes with **`.vsp`** progress save/load.

### v2.8.0-dev8 (2026-12-04)
- Added **Custom Ground Creator**, **Media & Audio Pool** with a built-in **Pixel Art Texture Painter**, **Web Audio Starter Sounds & Music**, `play_sound()` script block, and downloadable Project ZIPs for dev builds.

### v2.8.0-dev7 (2026-12-04)
- Updated `apiDocs.ts` and `README.md` with full documentation for all latest features and changelog history.

### v2.8.0-dev6 (2026-12-04)
- Unified `Sanity` -> `SP` across formulas, scripts, and campaigns (`50 + SP * 2`), while displaying `Sanity` on the player HUD & battle bars.
- Added a dedicated **Mana** resource & API: `maxMana`, `currentMana`, skill `manaCost`, `heal_mana(amount, scope)` EffectBlock, and `Mana` / `maxMana` formula identifiers.

### v2.8.0-dev5 (2026-12-04)
- Removed hardcoded per-turn SP regeneration in favor of a customizable `heal_sp` EffectBlock in Turn Start Scripts (configured in `globalTurnStart` for Astral Labyrinth).
- Added `skip_turn` EffectBlock with optional `Spend Stack` variable & cost so skills can skip a target's upcoming turn(s) by spending stacks.

### v2.8.0-dev4 (2026-12-04)
- Added `Random Enemy` and `Random Ally` skill targeting in Entity Creator & Combat with a **Confirm / Cancel** prompt before rolling the random target.

### v2.8.0-dev3 (2026-12-04)
- Fixed post-combat `requestAnimationFrame` loop termination bug so movement & roaming enemies resume reliably after Victory or Escape.

### v2.8.0-dev2 (2026-12-04)
- Fixed post-combat movement lock when Victory banner is displayed and guarded `activeCombatPlacementId` during the 1-frame victory transition.

### v2.8.0-dev1 (2026-12-04)
- Replaced grid-stepped Play Mode movement with 60fps smooth continuous 2D movement and wall/water/door sliding collision (grid is Editor-only).
- Added `[E]` interactable prompts on PC and a **Virtual Analog Joystick + Interact Button** on mobile/touch devices.
- Moved Party Stats to Top-Left and Notifications/Bag to Top-Right (both collapsible).
- Added d20 Backstab rolls and full Editor customizability in Adjustable Scenario Rules.

### v2.8.0 (2026-12-04)
- Added directional facing (`▲ ▼ ◀ ▶`), forward 90° enemy sight cones, and directional encounter outcomes.

### v2.7.0 (2026-12-04)
- Added Wandering & Line-of-Sight chasing enemies, safe Spawn Zones (`minPlayerDist`), Merchant Shop Nodes, scripted loot/shop items, and **Chronicles of the Astral Labyrinth**.

### v2.6.0 (2026-12-04)
- Replaced legacy D&D stats with Level + XP scaling formulas, enemy loot drops, equippable Weapons (`+Atk`) and Armor (`+AC`), and Guardian retreat (`I'm not ready`).

### v2.5.0 (2026-12-04)
- Added Conditional Locked Doors, Python-dict variables (`target.Burn["dmg"]`), and the 10-area **Chronicles of Aethelgard** campaign.
