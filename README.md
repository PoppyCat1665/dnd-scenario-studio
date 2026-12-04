# VoyageScript

An interactive **2D RPG Campaign Studio + Playable Engine** built with React, TypeScript, and Vite. Design multi-area maps, custom heroes, enemies, loot drops, merchant shops, savepoints, conditional locked doors, and Python-like combat/lifecycle scripts — export them as **`.vss`** (VoyageScript Scenario) packages, and play them live at 60fps on desktop or mobile with **`.vsp`** (VoyageScript Progress) save files.

- **Live (Main):** https://poppycat1665.github.io/dnd-scenario-studio/
- **Live Dev Preview (`vdev-1`):** https://poppycat1665.github.io/dnd-scenario-studio/vdev-1/

### 1. Play Mode (60fps 2D Exploration & Turn-Based Combat)
- **Smooth 2D Movement:** Continuous 60fps movement with wall, water, and closed-door sliding collision (`WASD` / Arrow keys on PC, **Virtual Analog Joystick** on mobile/touch or via the Top-Left `Gamepad2` toggle). The tile grid is only visible in the Map Editor.
- **`[E]` / Interact Button:** Chests, Shops, Savepoints, Event Triggers, Locked Doors, and Portals display a floating `[E]` prompt when nearby on PC and activate the **Interact** button on mobile.
- **Savepoint Nodes & `.vsp` Saves:** Step on or interact with a Savepoint node to download a **`.vsp`** (VoyageScript Progress) save file of your full adventure state (map, party stats/gear/inventory, variables, defeated enemies, opened chests/doors), and resume anytime from the File Manager or Play Mode.
- **Directional Facing & 90° Sight Cones:** Both `YOU` and roaming/guardian enemies display facing arrows (`▲ ▼ ◀ ▶`). Patrolling enemies only aggro when you enter their forward 90° sight cone (within configurable range & unobstructed Line of Sight).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
