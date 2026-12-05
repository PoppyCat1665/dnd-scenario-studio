export type DecorationCategory =
  | 'Nature'
  | 'Dungeon & Ruins'
  | 'Town & Interior'
  | 'Magic & Shrines'
  | 'Lighting & Utility';

export interface DecorationDef {
  id: string;
  name: string;
  category: DecorationCategory;
  icon: string;
  defaultPassable: boolean;
  defaultBlocksSight: boolean;
  glowColor?: string;
}

export const DECORATION_CATEGORIES: DecorationCategory[] = [
  'Nature',
  'Dungeon & Ruins',
  'Town & Interior',
  'Magic & Shrines',
  'Lighting & Utility',
];

export const DECORATIONS: DecorationDef[] = [
  // Nature (10)
  { id: 'tree_oak', name: 'Oak Tree', category: 'Nature', icon: '🌳', defaultPassable: false, defaultBlocksSight: true },
  { id: 'tree_pine', name: 'Pine Tree', category: 'Nature', icon: '🌲', defaultPassable: false, defaultBlocksSight: true },
  { id: 'tree_dead', name: 'Dead Tree', category: 'Nature', icon: '🪵', defaultPassable: false, defaultBlocksSight: true },
  { id: 'bush', name: 'Berry Bush', category: 'Nature', icon: '🫐', defaultPassable: false, defaultBlocksSight: false },
  { id: 'hedge', name: 'Trimmed Hedge', category: 'Nature', icon: '🌿', defaultPassable: false, defaultBlocksSight: true },
  { id: 'boulder', name: 'Mossy Boulder', category: 'Nature', icon: '🪨', defaultPassable: false, defaultBlocksSight: true },
  { id: 'flowers', name: 'Flower Patch', category: 'Nature', icon: '🌸', defaultPassable: true, defaultBlocksSight: false },
  { id: 'mushroom', name: 'Mushroom Cluster', category: 'Nature', icon: '🍄', defaultPassable: true, defaultBlocksSight: false },
  { id: 'lily_pad', name: 'Lily Pad', category: 'Nature', icon: '🪷', defaultPassable: true, defaultBlocksSight: false },
  { id: 'fallen_log', name: 'Fallen Log', category: 'Nature', icon: '🪵', defaultPassable: false, defaultBlocksSight: false },

  // Dungeon & Ruins (10)
  { id: 'sewage_cover', name: 'Sewage Cover', category: 'Dungeon & Ruins', icon: '🕳️', defaultPassable: true, defaultBlocksSight: false },
  { id: 'iron_grate', name: 'Iron Grate', category: 'Dungeon & Ruins', icon: ' решет'.trim() === 'решет' ? '⛓️' : '⛓️', defaultPassable: true, defaultBlocksSight: false },
  { id: 'pillar', name: 'Stone Pillar', category: 'Dungeon & Ruins', icon: '🏛️', defaultPassable: false, defaultBlocksSight: true },
  { id: 'cracked_pillar', name: 'Cracked Pillar', category: 'Dungeon & Ruins', icon: '🧱', defaultPassable: false, defaultBlocksSight: true },
  { id: 'bone_pile', name: 'Bone Pile', category: 'Dungeon & Ruins', icon: '🦴', defaultPassable: true, defaultBlocksSight: false },
  { id: 'skeleton', name: 'Fallen Skeleton', category: 'Dungeon & Ruins', icon: '💀', defaultPassable: true, defaultBlocksSight: false },
  { id: 'chains', name: 'Wall Chains', category: 'Dungeon & Ruins', icon: '🔗', defaultPassable: true, defaultBlocksSight: false },
  { id: 'spike_deco', name: 'Rusted Spikes', category: 'Dungeon & Ruins', icon: '🔺', defaultPassable: true, defaultBlocksSight: false },
  { id: 'cobweb', name: 'Cobweb', category: 'Dungeon & Ruins', icon: '🕸️', defaultPassable: true, defaultBlocksSight: false },
  { id: 'rubble', name: 'Stone Rubble', category: 'Dungeon & Ruins', icon: '🪨', defaultPassable: true, defaultBlocksSight: false },

  // Town & Interior (10)
  { id: 'barrel', name: 'Wooden Barrel', category: 'Town & Interior', icon: '🛢️', defaultPassable: false, defaultBlocksSight: false },
  { id: 'crate', name: 'Supply Crate', category: 'Town & Interior', icon: '📦', defaultPassable: false, defaultBlocksSight: false },
  { id: 'bookshelf', name: 'Bookshelf', category: 'Town & Interior', icon: '📚', defaultPassable: false, defaultBlocksSight: true },
  { id: 'table', name: 'Tavern Table', category: 'Town & Interior', icon: '🪑', defaultPassable: false, defaultBlocksSight: false },
  { id: 'chair', name: 'Wooden Chair', category: 'Town & Interior', icon: '🪑', defaultPassable: true, defaultBlocksSight: false },
  { id: 'bed', name: 'Inn Bed', category: 'Town & Interior', icon: '🛏️', defaultPassable: false, defaultBlocksSight: false },
  { id: 'banner', name: 'Royal Banner', category: 'Town & Interior', icon: '🚩', defaultPassable: true, defaultBlocksSight: false },
  { id: 'signpost', name: 'Wooden Signpost', category: 'Town & Interior', icon: '🪧', defaultPassable: false, defaultBlocksSight: false },
  { id: 'anvil', name: 'Blacksmith Anvil', category: 'Town & Interior', icon: '⚒️', defaultPassable: false, defaultBlocksSight: false },
  { id: 'stall', name: 'Market Awning', category: 'Town & Interior', icon: '⛺', defaultPassable: false, defaultBlocksSight: true },

  // Magic & Shrines (10)
  { id: 'fountain', name: 'Stone Fountain', category: 'Magic & Shrines', icon: '⛲', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(56, 189, 248, 0.35)' },
  { id: 'well', name: 'Wishing Well', category: 'Magic & Shrines', icon: '🪣', defaultPassable: false, defaultBlocksSight: false },
  { id: 'statue', name: 'Hero Statue', category: 'Magic & Shrines', icon: '🗿', defaultPassable: false, defaultBlocksSight: true },
  { id: 'altar', name: 'Ancient Altar', category: 'Magic & Shrines', icon: '⛩️', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(250, 204, 21, 0.3)' },
  { id: 'crystal', name: 'Arcane Crystal', category: 'Magic & Shrines', icon: '💎', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(168, 85, 247, 0.45)' },
  { id: 'rune_pad', name: 'Teleport Rune', category: 'Magic & Shrines', icon: '🔯', defaultPassable: true, defaultBlocksSight: false, glowColor: 'rgba(56, 189, 248, 0.4)' },
  { id: 'summon_circle', name: 'Ritual Circle', category: 'Magic & Shrines', icon: '⭕', defaultPassable: true, defaultBlocksSight: false, glowColor: 'rgba(239, 68, 68, 0.35)' },
  { id: 'obelisk', name: 'Runic Obelisk', category: 'Magic & Shrines', icon: '🗼', defaultPassable: false, defaultBlocksSight: true, glowColor: 'rgba(168, 85, 247, 0.35)' },
  { id: 'potion_rack', name: 'Alchemy Stand', category: 'Magic & Shrines', icon: '⚗️', defaultPassable: false, defaultBlocksSight: false },
  { id: 'gravestone', name: 'Gravestone', category: 'Magic & Shrines', icon: '🪦', defaultPassable: false, defaultBlocksSight: false },

  // Lighting & Utility (10)
  { id: 'torch', name: 'Wall Torch', category: 'Lighting & Utility', icon: '🔥', defaultPassable: true, defaultBlocksSight: false, glowColor: 'rgba(251, 146, 60, 0.45)' },
  { id: 'brazier', name: 'Iron Brazier', category: 'Lighting & Utility', icon: '🪔', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(251, 146, 60, 0.45)' },
  { id: 'campfire', name: 'Campfire', category: 'Lighting & Utility', icon: '🏕️', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(251, 146, 60, 0.5)' },
  { id: 'lantern', name: 'Street Lantern', category: 'Lighting & Utility', icon: '🏮', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(250, 204, 21, 0.4)' },
  { id: 'candelabra', name: 'Candelabra', category: 'Lighting & Utility', icon: '🕯️', defaultPassable: false, defaultBlocksSight: false, glowColor: 'rgba(250, 204, 21, 0.4)' },
  { id: 'rug_ornate', name: 'Ornate Rug', category: 'Lighting & Utility', icon: '🟥', defaultPassable: true, defaultBlocksSight: false },
  { id: 'rug_royal', name: 'Royal Carpet', category: 'Lighting & Utility', icon: '🟪', defaultPassable: true, defaultBlocksSight: false },
  { id: 'wagon_wheel', name: 'Wagon Wheel', category: 'Lighting & Utility', icon: '☸️', defaultPassable: true, defaultBlocksSight: false },
  { id: 'notice_board', name: 'Notice Board', category: 'Lighting & Utility', icon: '📋', defaultPassable: false, defaultBlocksSight: false },
  { id: 'weapon_rack', name: 'Weapon Rack', category: 'Lighting & Utility', icon: '⚔️', defaultPassable: false, defaultBlocksSight: false },
];

export const DECORATION_BY_ID: Record<string, DecorationDef> = Object.fromEntries(
  DECORATIONS.map((d) => [d.id, d])
);
