export const APP_VERSION = 'v1.1.0';

export interface ChangelogEntry {
  version: string;
  date: string;
  type: 'major' | 'mini' | 'fix';
  title: string;
  highlights: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: 'v1.1.0',
    date: '2026-12-03',
    type: 'mini',
    title: 'Scripting Documentation Modal',
    highlights: [
      'Added a dedicated "Docs" button in the File Manager, Studio header, and Script Builder.',
      'Includes full Python-style reference for dmg/heal/shield formulas, if/elif/else, Limbus-style stacks, item checks, and weighted coin flips.',
    ],
  },
  {
    version: 'v1.0.0',
    date: '2026-12-03',
    type: 'major',
    title: 'D&D Scenario Studio — Full Release',
    highlights: [
      'Scenario File Manager landing page with Blank Template, Starter Clone, and Folder/ZIP import & export.',
      'Seamless 2D multi-area Game Map with WASD/Arrow movement, Area Portals, and Map-Triggered Event Popups.',
      'Persona-style Combat UI with Sneak/Ambush vs. Direct Fight enemies, On Combat/Turn Start & End hooks, and auto-executing skills.',
      'Limbus-style Potency & Count stacks, Global/Local variables, stack-weighted multi-coin flips, and adjustable Scenario Rules.',
      'Node-Graph Visual Scripting Popup with draggable Bezier wires + Python-style Script Editor with VS Code-style prefix autocomplete and unified dmg()/heal()/shield() formulas.',
      'Animated Dice Roll (d4–d100 + custom sides) and Coin Toss visuals.',
    ],
  },
];
