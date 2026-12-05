# VoyageScript

An interactive **2D RPG Campaign Studio + Playable Engine** built with React, TypeScript, and Vite. Design multi-area maps, custom heroes, enemies, loot drops, merchant shops, savepoints, conditional locked doors, and Python-like combat/lifecycle scripts — export them as **`.vss`** (VoyageScript Scenario) packages, and play them live at 60fps on desktop or mobile with **`.vsp`** (VoyageScript Progress) save files.

- **Live (Main):** https://poppycat1665.github.io/voyagescript/
- **Repository:** https://github.com/PoppyCat1665/voyagescript

---

## Core Features

### 1. Play Mode (60fps 2D Exploration & Turn-Based Combat)
- **Smooth 2D Movement:** Continuous 60fps movement with wall, water, and closed-door sliding collision (`WASD` / Arrow keys on PC, **Virtual Analog Joystick** on mobile/touch or via the Top-Left `Gamepad2` toggle). The tile grid is only visible in the Map Editor.
- **`[E]` / Interact Button:** Chests, Shops, Savepoints, Event Triggers, Locked Doors, and Portals display a floating `[E]` prompt when nearby on PC and activate the **Interact** button on mobile.
- **Savepoint Nodes & `.vsp` Saves:** Step on or interact with a Savepoint node to download a **`.vsp`** (VoyageScript Progress) save file of your full adventure state (map, party stats/gear/inventory, variables, defeated enemies, opened chests/doors), and resume anytime from the File Manager or Play Mode.
- **Directional Facing & 90° Sight Cones:** Both `YOU` and roaming/guardian enemies display facing arrows (`▲ ▼ ◀ ▶`). Patrolling enemies only aggro when you enter their forward 90° sight cone (within configurable range & unobstructed Line of Sight).
- **Overworld Sword & Directional Encounters:**
  - **Sword Swing (`M1` / `Space` / `F`):** Swing your sword with an animated sweep arc and `sfx_sword` audio. Striking an unaware (`!chasing`) non-boss enemy triggers **`AMBUSH!!`** (Heroes Act First + 3 Shield); striking a chasing enemy enters **Normal** combat.
  - **Caught by Enemy:** Getting touched/caught by a non-boss enemy triggers **`DANGER!!`** (Enemies Act First).
  - **Bosses & Guardians:** Boss-tier enemies and Guardians (`direct_fight`) enter normal combat cleanly without `AMBUSH!!`/`DANGER!!` callouts, and escaping is disabled during Boss/Guardian fights.
- **Sanity (SP) & Mana:** Separate **Sanity (`SP`)** and **Mana** resources with independent skill costs (`spCost`, `manaCost`), HUD bars, and formula identifiers (`SP`, `maxSP`, `Mana`, `maxMana`).
- **Random Target Skills:** `Random Enemy` and `Random Ally` skill targets with a **Confirm / Cancel** bar before rolling the target.
- **Skip Turn & Stacks:** `skip_turn` EffectBlock stuns targets for N turns, with optional stack variable spending (`local` or `global`).
- **Enemy AI, Skill Sequences & Target Animation:** Enemies follow per-slot **Skill Sequences** configured on Map Enemy Nodes (with optional per-step Target Rules) or fall back to priority-based Smart AI (healing/shielding injured allies, buffing teammates/self, and tactically targeting heroes), visualized with a **two-step mouse cursor animation** that clicks both the skill card and the target token on the battle stage.

### 2. Scenario Studio & Scripting Engine
- **Map Editor:** Multi-area maps, terrain brushes, **Enemy Nodes** (with per-enemy slot **Skill Sequences** & Target Rules), **Spawn Zones** (with safe `minPlayerDist` buffer), **Merchant Shop Nodes**, **Conditional Locked Doors** (`has_item`, `enemy_defeated`, `event_resolved`, `global_var`), **Event Triggers**, and **World Portal Graph**.
- **Visual & Python-Style Script Builder:** Write scripts using drag/block UI, Python-like text (`dmg()`, `heal()`, `heal_sp()`, `heal_mana()`, `skip_turn()`, `shield()`, `buff()`, `flip_coins()`, `if/elif/else`, `for _ in range(n):`), or the **Visual Node Graph**, with autocomplete and dry-run testing.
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

### v2.10.0 (2026-12-05)
- **Combat Transitions & Victory Result Screen**: Two-phase diagonal slash + cross-fade transitions into and out of combat, persistent `AMBUSH!!` / `DANGER!!` top-center battle banners, and an angular Victory Result Screen showing XP, Gold, dropped items, and level-up stat gains (`+Max HP`, `+ATK`).
- **Overworld Sword & Escape Overhaul**: Directional `M1` / `Space` / `F` sword swing with animated sweep SVG and `sfx_sword` audio; unaware non-boss strikes trigger `AMBUSH!!`, chasing strikes trigger Normal combat, enemy catches trigger `DANGER!!` (no pre-combat coin tosses). Escape uses a coin toss (bonus enemy turns on failure), removes escaped non-bosses from the map, and is disabled for Bosses & Guardians.
- **Map Decorations & Event Persistence**: 50-prop Decorations tab in the Map Editor with passability, sight-blocking, and interaction support, plus Stay vs. Disappear options for Events.
- **Scripting & Editor Upgrades**: `var_apply` + unit-exclusive `var` blocks, `lowest_hp_ally`/`lowest_sp_ally`/`lowest_mana_ally` scopes, `dmgDealt`/`lastDmg` formula vars, skill copy/paste, right-click map node deletion, 6-dot drag reordering, enemy skill sequences with AI cursor previews, and IndexedDB + localStorage dual autosave.

### v2.9.0-dev15 (2026-12-05)
- **In-Combat AMBUSH!! / DANGER!! Banner**: Added a slanted `AMBUSH!!` / `DANGER!!` callout banner at the top-center of the Combat Screen matching the combat entry transition style.

### v2.9.0-dev14 (2026-12-05)
- **Victory Result Screen**: Added a stylish combat result screen displaying XP gained, Gold earned, items obtained, and each hero's level, XP bar, and level-up stat gains (`+Max HP`, `+ATK`).
- **Fused Cross-Fade Transitions**: Added a smooth dark cross-fade curtain when exiting the Result Screen to the map and deepened the combat entry backdrop so screens blend seamlessly.
- **Boss & Guardian Escape Removal**: Removed the Escape button and blocked escaping for both Boss-tier enemies and non-ambushable Guardians (`direct_fight`).

### v2.9.0-dev13 (2026-12-05)
- **Two-Phase Combat Curtain Transition**: Upgraded combat entry to cover the map with the flash/diagonal slash wipe, switch to Combat behind the curtain at midpoint, and wipe open to reveal the battle.
- **Event Combat Transitions**: Event-triggered combat encounters now also use the combat entry transition.

### v2.9.0-dev12 (2026-12-05)
- **Combat Entry Transitions**: Added a Persona/JRPG-style flash and diagonal slash wipe transition when entering combat.
- **AMBUSH!! / DANGER!! Overhaul**: Removed pre-combat coin/dice tosses. Striking an unaware non-boss enemy with your sword triggers **AMBUSH!!** (`Heroes First + 3 Shield`); striking a chasing enemy triggers **Normal** combat; getting caught by a non-boss enemy triggers **DANGER!!** (`Enemies First`). Bosses and Guardians enter normal combat without AMBUSH!!/DANGER!! callouts.
- **Escape Rules**: Escaping from a non-boss enemy removes it from the map, and escaping is disabled during Boss battles.

### v2.9.0-dev11 (2026-12-05)
- **Escape Coin Toss**: Escaping combat now flips a coin with success odds based on living ally vs. living enemy percentage and average level gap, with the coin flip animation.
- **Failed Escape Penalty**: Failing to escape (Tails) grants all living enemies 1 bonus turn before returning control to the active hero.
- **Target Selection Fix**: Fixed escaping while on the target-selection screen leaving the skill tab stuck on select-target when returning to combat.

### v2.9.0-dev10 (2026-12-05)
- Added animated **320ms Sword Sweep SVG + glowing arc** (`.anim-sword-sweep`) and dedicated **`sfx_sword`** whoosh SFX in `audioEngine.ts`.

### v2.9.0-dev9 (2026-12-05)
- Bound **M1 (Left-Click)** on the map to swing your sword toward the cursor direction (alongside `[Space]` / `[F]` and mobile **Sword** button).

### v2.9.0-dev8 (2026-12-05)
- Added **Overworld Sword Swing** (`[Space]` / `[F]` or mobile **Sword** button) to strike enemies on the map with a directional slash arc for **Hero Ambush** (First Strike + 3 Shield), replacing passive walk-in backstabs.

### v2.9.0-dev7 (2026-12-05)
- Added a **3-tab Map Editor palette** (`Terrain`, `Tokens`, `Deco (50)`) with a searchable, categorized grid of **50 built-in decorations** (Torches, Trees, Fountains, Sewage Covers, Altars, Barrels, etc.).
- Decorations support per-node **Passable**, **Blocks Enemy Sight**, and **Interactable (`[E]`)** with Narrative, Choices, On-Interact Scripts, and glow effects in Play Mode.
- Added **After Resolving: Disappear / Stay on Map** (`persistAfterResolve`) to both Event Triggers and Interactable Decorations.

### v2.9.0-dev6 (2026-12-05)
- Replaced `var_mod` and `var_damage` in `EffectBuilder` with **`var_apply`** (applies variables declared in Variables & Rules, editing all dict keys in one block) and **`var`** (unit-exclusive local counters/tags like `Charge` or `Marked`).

### v2.9.0-dev5 (2026-12-05)
- Restored categorized block-type picker dropdowns for `coin_flip` (`ON HEADS:` / `ON TAILS:`) and `repeat` blocks in `EffectBuilder`.
- Fixed text selection in inputs triggering card dragging by arming `draggable` only on the 6-dot `GripVertical` handle across `EffectBuilder`, `EntityCreator`, and `MapEditor`.

### v2.9.0-dev4 (2026-12-05)
- Added `lowest_hp_ally`, `lowest_sp_ally`, and `lowest_mana_ally` target scopes across `EffectBuilder`, `scriptCodec`, and `scriptRunner`.
- Added `dmgDealt` and `lastDmg` formula identifiers so follow-up/coin-flip blocks can scale off damage dealt (e.g. `dmgDealt * 0.2`).

### v2.9.0-dev3 (2026-12-05)
- Added **Copy & Paste Skill** in `EntityCreator` to duplicate abilities across Heroes and Enemies with fresh block IDs.
- New variables in `VariablesEditor` now start blank (`name`, `initialDict`, `description`).
- Added **Right-Click to Delete Node** in `MapEditor`.

### v2.9.0-dev2 (2026-12-05)
- Added **Coin Flip & Dice Roll animations** above the bottom battle action bar whenever a Hero or Enemy skill executes `coin_flip`, `coin_toss`, or `dice_gte`.
- Added **6-dot drag handles (`GripVertical`)** for dragging and reordering blocks in `EffectBuilder`, skills in `EntityCreator`, and enemy skill sequence steps in `MapEditor`.
- Fixed dictionary key input losing focus after each keystroke in `VariablesEditor`.
- Added **IndexedDB + `localStorage` dual autosave** (`autosave.ts`) with a live `Autosaved` badge in the top bar.

### v2.9.0-dev1 (2026-12-05)
- Added per-enemy slot **Skill Sequences** with optional **Target Rules** on Map Enemy Nodes (`MapEditor.tsx`).
- Upgraded Enemy AI in `PlayAdventure.tsx` to execute looping skill sequences or fall back to priority-based Smart AI (heal/shield injured allies, buff unbuffed teammates/self, and tactically target heroes).
- Added **two-step fake mouse cursor animation** that moves from the skill bar up onto the battle stage to highlight and click the chosen hero or teammate/self token.

### v2.9.0 (2026-12-04)
- Merged all dev features into `main`: VoyageScript rebrand, `.vss`/`.vsp` formats, Custom Ground Creator, Media & Audio Pool, SP/Mana, `skip_turn()`, mobile landscape Play Mode, and compact EffectBuilder dropdown.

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
