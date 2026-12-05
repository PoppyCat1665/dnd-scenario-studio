import React, { useState } from 'react';
import { BookmarkCheck, Compass, DoorOpen, Eraser, GitBranch, GripVertical, Lock, Map as MapIcon, MessageSquareWarning, Music, Package, Plus, Shield, ShoppingBag, Skull, Swords, Trash2 } from 'lucide-react';
import type {
  Character,
  Chest,
  CompareOp,
  CustomTerrainDef,
  DoorCondition,
  Enemy,
  EnemySkillStep,
  EnemyTargetRule,
  ItemRarity,
  ItemType,
  MapPlacement,
  MediaAsset,
  ScenarioMap,
  SceneChoice,
  ShopItem,
  TerrainType,
} from '../types/scenario';
import { EffectBuilder } from './EffectBuilder';
import { WorldPortalGraphModal } from './WorldPortalGraphModal';
import { STARTER_SOUNDS } from '../engine/audioEngine';
import {
  DECORATIONS,
  DECORATION_BY_ID,
  DECORATION_CATEGORIES,
  type DecorationCategory,
} from '../data/decorations';

interface MapEditorProps {
  maps: ScenarioMap[];
  characters: Character[];
  enemies: Enemy[];
  chests: Chest[];
  customTerrains?: CustomTerrainDef[];
  mediaPool?: MediaAsset[];
  onChangeMaps: (maps: ScenarioMap[]) => void;
  onChangeCustomTerrains?: (terrains: CustomTerrainDef[]) => void;
}

const TERRAIN_META: { type: TerrainType; label: string; color: string }[] = [
  { type: 'grass', label: 'Grass', color: '#1f4d2e' },
  { type: 'stone', label: 'Stone', color: '#334155' },
  { type: 'wall', label: 'Wall', color: '#111827' },
  { type: 'water', label: 'Water', color: '#1d4ed8' },
  { type: 'lava', label: 'Lava', color: '#b91c1c' },
  { type: 'door', label: 'Door', color: '#854d0e' },
  { type: 'trap', label: 'Trap', color: '#7e22ce' },
];

export const TERRAIN_COLORS: Record<string, string> = Object.fromEntries(
  TERRAIN_META.map((t) => [t.type, t.color])
) as Record<string, string>;

type BrushMode =
  | { kind: 'terrain'; terrain: TerrainType }
  | {
      kind: 'place';
      placementKind: 'hero' | 'enemy' | 'chest' | 'portal' | 'event' | 'door' | 'shop' | 'spawn_zone' | 'savepoint' | 'decoration';
      refId: string;
      label: string;
      targetX?: number;
      targetY?: number;
      decorationId?: string;
      passable?: boolean;
      blocksSight?: boolean;
    }
  | { kind: 'erase_token' };

export const MapEditor: React.FC<MapEditorProps> = ({
  maps,
  characters,
  enemies,
  chests,
  customTerrains = [],
  mediaPool = [],
  onChangeMaps,
  onChangeCustomTerrains,
}) => {
  const [selectedMapId, setSelectedMapId] = useState<string>(maps[0]?.id ?? '');
  const [paletteTab, setPaletteTab] = useState<'terrain' | 'tokens' | 'decorations'>('terrain');
  const [decoSearch, setDecoSearch] = useState('');
  const [decoCategory, setDecoCategory] = useState<'All' | DecorationCategory>('All');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedPortalId, setSelectedPortalId] = useState<string | null>(null);
  const [selectedEnemyId, setSelectedEnemyId] = useState<string | null>(null);
  const [selectedDoorId, setSelectedDoorId] = useState<string | null>(null);
  const [selectedCustomTerrainId, setSelectedCustomTerrainId] = useState<string | null>(null);
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [selectedSpawnId, setSelectedSpawnId] = useState<string | null>(null);
  const [selectedSavepointId, setSelectedSavepointId] = useState<string | null>(null);
  const [selectedDecorationId, setSelectedDecorationId] = useState<string | null>(null);
  const [dragArmedSeq, setDragArmedSeq] = useState<{ slotIdx: number; stepIdx: number } | null>(null);
  const [dragSeqStep, setDragSeqStep] = useState<{ slotIdx: number; stepIdx: number } | null>(null);
  const [dragOverSeqStep, setDragOverSeqStep] = useState<{ slotIdx: number; stepIdx: number } | null>(null);
  const [scriptShopItemId, setScriptShopItemId] = useState<string | null>(null);
  const [portalGraphOpen, setPortalGraphOpen] = useState(false);
  const [tilePx, setTilePx] = useState<number>(36);
  const [brush, setBrush] = useState<BrushMode>({ kind: 'terrain', terrain: 'stone' });
  const [painting, setPainting] = useState(false);

  const map = maps.find((m) => m.id === selectedMapId) ?? maps[0];

  const updateCurrentMap = (updated: ScenarioMap) => {
    onChangeMaps(maps.map((m) => (m.id === updated.id ? updated : m)));
  };

  const addNewArea = () => {
    const id = `map_${Date.now().toString(36)}`;
    const next: ScenarioMap = {
      id,
      name: `New Area ${maps.length + 1}`,
      width: 10,
      height: 8,
      tiles: Array(80).fill('stone'),
      placements: [],
    };
    onChangeMaps([...maps, next]);
    setSelectedMapId(id);
  };

  const deleteArea = (id: string) => {
    if (maps.length <= 1) return;
    const filtered = maps.filter((m) => m.id !== id);
    onChangeMaps(filtered);
    setSelectedMapId(filtered[0].id);
  };

  if (!map) return null;

  const applyAt = (x: number, y: number) => {
    const idx = y * map.width + x;
    if (brush.kind === 'terrain') {
      if (map.tiles[idx] === brush.terrain) return;
      const nextTiles = [...map.tiles];
      nextTiles[idx] = brush.terrain;
      updateCurrentMap({ ...map, tiles: nextTiles });
      return;
    }

    if (brush.kind === 'erase_token') {
      const filtered = map.placements.filter((p) => !(p.x === x && p.y === y));
      if (filtered.length !== map.placements.length) {
        updateCurrentMap({ ...map, placements: filtered });
      }
      return;
    }

    const withoutCell = map.placements.filter((p) => !(p.x === x && p.y === y));
    let finalLabel = brush.label;
    if (brush.placementKind === 'portal') {
      const existingNames = new Set(
        withoutCell.filter((p) => p.kind === 'portal').map((p) => (p.label ?? '').toLowerCase())
      );
      let num = 1;
      while (existingNames.has(`portal ${num}`)) num++;
      finalLabel = `Portal ${num}`;
    }

    const nextPlacement: MapPlacement = {
      id: `plc_${Date.now().toString(36)}_${x}_${y}`,
      kind: brush.placementKind,
      refId: brush.refId,
      x,
      y,
      targetX: brush.targetX,
      targetY: brush.targetY,
      label: finalLabel,
      ...(brush.placementKind === 'enemy'
        ? {
            enemyIds: enemies[0] ? [enemies[0].id] : [],
            ambushable: true,
            roamMode: 'wander_chase' as const,
          }
        : {}),
      ...(brush.placementKind === 'event'
        ? {
            eventTitle: 'Event Trigger',
            eventNarrative: 'Describe what happens when the party arrives here.',
            eventChoices: [],
          }
        : {}),
      ...(brush.placementKind === 'door'
        ? {
            doorCondition: {
              kind: 'has_item' as const,
              itemName: 'Iron Key',
              minQty: 1,
              consumeKey: true,
            },
          }
        : {}),
      ...(brush.placementKind === 'shop'
        ? {
            shopName: 'Traveling Merchant',
            shopItems: [
              {
                id: `si_${Date.now().toString(36)}`,
                price: 35,
                item: {
                  id: `it_shop_${Date.now().toString(36)}`,
                  name: 'Steel Shortsword',
                  type: 'weapon' as const,
                  rarity: 'uncommon' as const,
                  description: '+3 Attack Damage',
                  quantityMin: 1,
                  quantityMax: 1,
                  dropChance: 100,
                  atkBonus: 3,
                },
              },
            ],
          }
        : {}),
      ...(brush.placementKind === 'spawn_zone'
        ? {
            enemyIds: enemies[0] ? [enemies[0].id] : [],
            spawnRadius: 6,
            spawnCount: 2,
            minPlayerDist: 5,
          }
        : {}),
      ...(brush.placementKind === 'decoration'
        ? {
            decorationId: brush.decorationId ?? brush.refId,
            passable: brush.passable ?? true,
            blocksSight: brush.blocksSight ?? false,
            interactable: false,
            persistAfterResolve: true,
          }
        : {}),
    };
    updateCurrentMap({ ...map, placements: [...withoutCell, nextPlacement] });
    setSelectedEventId(nextPlacement.kind === 'event' ? nextPlacement.id : null);
    setSelectedPortalId(nextPlacement.kind === 'portal' ? nextPlacement.id : null);
    setSelectedEnemyId(nextPlacement.kind === 'enemy' ? nextPlacement.id : null);
    setSelectedDoorId(nextPlacement.kind === 'door' ? nextPlacement.id : null);
    setSelectedShopId(nextPlacement.kind === 'shop' ? nextPlacement.id : null);
    setSelectedSpawnId(nextPlacement.kind === 'spawn_zone' ? nextPlacement.id : null);
    setSelectedSavepointId(nextPlacement.kind === 'savepoint' ? nextPlacement.id : null);
    setSelectedDecorationId(nextPlacement.kind === 'decoration' ? nextPlacement.id : null);
  };

  const resizeMap = (newW: number, newH: number) => {
    const w = Math.max(6, Math.min(100, newW));
    const h = Math.max(6, Math.min(100, newH));
    const tiles: TerrainType[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < map.width && y < map.height) {
          tiles.push(map.tiles[y * map.width + x] ?? 'grass');
        } else {
          tiles.push('grass');
        }
      }
    }
    const placements = map.placements.filter((p) => p.x < w && p.y < h);
    updateCurrentMap({ ...map, width: w, height: h, tiles, placements });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} onMouseUp={() => setPainting(false)}>
      {/* Area Switcher */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <strong style={{ fontSize: '0.85rem', marginRight: 4 }}>Map Areas:</strong>
          {maps.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`btn btn-sm ${m.id === map.id ? 'btn-primary' : ''}`}
              onClick={() => setSelectedMapId(m.id)}
            >
              {m.name}
            </button>
          ))}
          <button type="button" className="btn btn-sm" onClick={addNewArea}>
            <Plus size={13} /> New Area
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setPortalGraphOpen(true)}>
            <GitBranch size={13} /> World Portal Graph
          </button>
          {maps.length > 1 && (
            <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteArea(map.id)}>
              <Trash2 size={13} /> Delete Area
            </button>
          )}
        </div>
      </div>

      {/* Area Dimensions & Name */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <MapIcon size={17} color="var(--gold)" />
          <input
            value={map.name}
            onChange={(e) => updateCurrentMap({ ...map, name: e.target.value })}
            placeholder="Area Name"
            style={{ fontWeight: 600 }}
          />
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            W:
            <input
              type="number"
              min={6}
              max={100}
              style={{ width: 58, marginLeft: 4 }}
              value={map.width}
              onChange={(e) => resizeMap(Number(e.target.value), map.height)}
            />
          </label>
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            H:
            <input
              type="number"
              min={6}
              max={100}
              style={{ width: 58, marginLeft: 4 }}
              value={map.height}
              onChange={(e) => resizeMap(map.width, Number(e.target.value))}
            />
          </label>
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            Zoom:
            <input
              type="range"
              min={14}
              max={44}
              value={tilePx}
              onChange={(e) => setTilePx(Number(e.target.value))}
              style={{ width: 80 }}
            />
          </label>
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <Music size={13} color="var(--purple)" /> BGM:
            <select
              value={map.bgmId ?? ''}
              onChange={(e) => updateCurrentMap({ ...map, bgmId: e.target.value || undefined })}
              style={{ fontSize: '0.76rem' }}
            >
              <option value="">None</option>
              {STARTER_SOUNDS.filter((s) => s.kind === 'bgm').map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              {mediaPool.filter((m) => m.kind === 'audio').map((m) => (
                <option key={m.id} value={m.id}>{m.name} (Uploaded)</option>
              ))}
            </select>
          </label>
        </div>
        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
          Tile Grid Editor (Play Mode renders seamlessly without grid lines).
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '275px 1fr', gap: 14 }}>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '68vh', overflowY: 'auto' }}>
          {/* Palette Tabs: Terrain | Tokens | Decorations */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${paletteTab === 'terrain' ? 'btn-primary' : ''}`}
              onClick={() => setPaletteTab('terrain')}
              style={{ justifyContent: 'center', fontSize: '0.76rem', padding: '5px 4px' }}
            >
              Terrain
            </button>
            <button
              type="button"
              className={`btn btn-sm ${paletteTab === 'tokens' ? 'btn-primary' : ''}`}
              onClick={() => setPaletteTab('tokens')}
              style={{ justifyContent: 'center', fontSize: '0.76rem', padding: '5px 4px' }}
            >
              Tokens
            </button>
            <button
              type="button"
              className={`btn btn-sm ${paletteTab === 'decorations' ? 'btn-primary' : ''}`}
              onClick={() => setPaletteTab('decorations')}
              style={{ justifyContent: 'center', fontSize: '0.76rem', padding: '5px 4px' }}
            >
              Deco ({DECORATIONS.length})
            </button>
          </div>

          {paletteTab === 'decorations' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                type="text"
                value={decoSearch}
                onChange={(e) => setDecoSearch(e.target.value)}
                placeholder="Search 50 decorations..."
                style={{ width: '100%', fontSize: '0.8rem' }}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {(['All', ...DECORATION_CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`btn btn-sm ${decoCategory === cat ? 'btn-primary' : ''}`}
                    onClick={() => setDecoCategory(cat)}
                    style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                  >
                    {cat === 'Dungeon & Ruins'
                      ? 'Dungeon'
                      : cat === 'Town & Interior'
                      ? 'Town'
                      : cat === 'Magic & Shrines'
                      ? 'Magic'
                      : cat === 'Lighting & Utility'
                      ? 'Lighting'
                      : cat}
                  </button>
                ))}
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: 6,
                }}
              >
                {DECORATIONS.filter((d) => {
                  if (decoCategory !== 'All' && d.category !== decoCategory) return false;
                  if (decoSearch.trim() && !d.name.toLowerCase().includes(decoSearch.trim().toLowerCase())) {
                    return false;
                  }
                  return true;
                }).map((d) => {
                  const active =
                    brush.kind === 'place' &&
                    brush.placementKind === 'decoration' &&
                    brush.decorationId === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      title={`${d.name} (${d.defaultPassable ? 'Passable' : 'Solid'}${d.defaultBlocksSight ? ', Blocks Sight' : ''})`}
                      onClick={() =>
                        setBrush({
                          kind: 'place',
                          placementKind: 'decoration',
                          refId: d.id,
                          decorationId: d.id,
                          label: d.name,
                          passable: d.defaultPassable,
                          blocksSight: d.defaultBlocksSight,
                        })
                      }
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 2,
                        padding: '6px 2px',
                        borderRadius: 6,
                        cursor: 'pointer',
                        border: active ? '2px solid var(--gold)' : '1px solid var(--border)',
                        background: active ? 'rgba(250, 204, 21, 0.16)' : 'var(--surface-2)',
                        color: 'var(--text)',
                      }}
                    >
                      <span style={{ fontSize: '1.25rem', lineHeight: 1 }}>{d.icon}</span>
                      <span
                        style={{
                          fontSize: '0.6rem',
                          color: 'var(--muted)',
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {d.name.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`btn btn-sm ${brush.kind === 'erase_token' ? 'btn-danger' : ''}`}
                onClick={() => setBrush({ kind: 'erase_token' })}
              >
                <Eraser size={12} /> Erase Node (or Right-Click)
              </button>
            </div>
          )}

          {paletteTab === 'terrain' && (
            <>
              <strong style={{ fontSize: '0.85rem' }}>Terrain Brushes</strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {TERRAIN_META.map((t) => {
              const active = brush.kind === 'terrain' && brush.terrain === t.type;
              return (
                <button
                  key={t.type}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                  onClick={() => setBrush({ kind: 'terrain', terrain: t.type })}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 2,
                      background: t.color,
                      border: '1px solid rgba(255,255,255,0.4)',
                    }}
                  />
                  {t.label}
                </button>
              );
            })}
            {customTerrains.map((ct) => {
              const active = brush.kind === 'terrain' && brush.terrain === ct.id;
              const tex = ct.textureId ? mediaPool.find((m) => m.id === ct.textureId) : undefined;
              return (
                <div key={ct.id} style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                    style={{ flex: 1, justifyContent: 'flex-start' }}
                    onClick={() => {
                      setBrush({ kind: 'terrain', terrain: ct.id });
                      setSelectedCustomTerrainId(ct.id);
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 2,
                        background: tex ? `url(${tex.dataUrl}) center/cover` : ct.color,
                        imageRendering: 'pixelated',
                        border: '1px solid rgba(255,255,255,0.4)',
                      }}
                    />
                    {ct.name}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSelectedCustomTerrainId(ct.id)}
                    title="Edit Ground Properties & Script"
                  >
                    ⚙
                  </button>
                </div>
              );
            })}
            {onChangeCustomTerrains && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const id = `ct_${Date.now().toString(36)}`;
                  const next: CustomTerrainDef = {
                    id,
                    name: `Ground ${customTerrains.length + 1}`,
                    color: '#4d7c0f',
                    passable: true,
                    blocksSight: false,
                    speedMultiplier: 1,
                    damageOnTouch: 0,
                    touchCooldownSec: 0,
                    onTouchBlocks: [],
                  };
                  onChangeCustomTerrains([...customTerrains, next]);
                  setSelectedCustomTerrainId(id);
                  setBrush({ kind: 'terrain', terrain: id });
                }}
              >
                <Plus size={12} /> New Ground
              </button>
            )}
          </div>

              <button
                type="button"
                className={`btn btn-sm ${brush.kind === 'erase_token' ? 'btn-danger' : ''}`}
                onClick={() => setBrush({ kind: 'erase_token' })}
              >
                <Eraser size={12} /> Erase Node (or Right-Click)
              </button>
            </>
          )}

          {paletteTab === 'tokens' && (
            <>
              <strong style={{ fontSize: '0.85rem', marginTop: 4 }}>Place Tokens</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {characters.map((ch) => {
              const active = brush.kind === 'place' && brush.refId === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setBrush({ kind: 'place', placementKind: 'hero', refId: ch.id, label: ch.name })
                  }
                >
                  <Shield size={12} color="var(--emerald)" /> {ch.name}
                </button>
              );
            })}
            {chests.map((c) => {
              const active = brush.kind === 'place' && brush.refId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setBrush({ kind: 'place', placementKind: 'chest', refId: c.id, label: c.name })
                  }
                >
                  <Package size={12} color="var(--gold)" /> {c.name}
                </button>
              );
            })}

            <strong style={{ fontSize: '0.82rem', marginTop: 6 }}>Encounters, Portals &amp; Events</strong>
            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'enemy' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'enemy',
                  refId: enemies[0]?.id ?? '',
                  label: 'Enemy',
                })
              }
            >
              <Skull size={12} color="var(--crimson)" /> Enemy Node
            </button>
            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'portal' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'portal',
                  refId: '',
                  label: 'Portal',
                })
              }
            >
              <DoorOpen size={12} color="var(--cyan)" /> Portal
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'event' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'event',
                  refId: `evt_${Date.now().toString(36)}`,
                  label: 'Event',
                })
              }
            >
              <MessageSquareWarning size={12} color="var(--purple)" /> Event / Gate Trigger
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'door' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'door',
                  refId: 'door',
                  label: 'Locked Door',
                })
              }
            >
              <Lock size={12} color="#fbbf24" /> Locked Door
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'shop' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'shop',
                  refId: 'shop',
                  label: 'Merchant Shop',
                })
              }
            >
              <ShoppingBag size={12} color="#2dd4bf" /> Shop Node
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'spawn_zone' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'spawn_zone',
                  refId: enemies[0]?.id ?? '',
                  label: 'Enemy Spawn Zone',
                })
              }
            >
              <Compass size={12} color="#c084fc" /> Enemy Spawn Zone
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'place' && brush.placementKind === 'savepoint' ? 'btn-primary' : ''}`}
              onClick={() =>
                setBrush({
                  kind: 'place',
                  placementKind: 'savepoint',
                  refId: 'savepoint',
                  label: 'Savepoint',
                })
              }
            >
              <BookmarkCheck size={12} color="#34d399" /> Savepoint (.vsp)
            </button>

            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'erase_token' ? 'btn-danger' : ''}`}
              onClick={() => setBrush({ kind: 'erase_token' })}
            >
              <Eraser size={12} /> Erase Token
            </button>
          </div>
          </>
          )}
        </div>

        <div className="card" style={{ overflow: 'auto', maxHeight: '68vh' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${map.width}, ${tilePx}px)`,
              gap: tilePx >= 24 ? 2 : 1,
              userSelect: 'none',
              width: 'max-content',
            }}
          >
            {(() => {
              const byCoord = new Map<string, MapPlacement>();
              for (const p of map.placements) byCoord.set(`${p.x}_${p.y}`, p);
              return map.tiles.map((tile, idx) => {
              const x = idx % map.width;
              const y = Math.floor(idx / map.width);
              const token = byCoord.get(`${x}_${y}`);

              return (
                <div
                  key={`${x}_${y}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!token) return;
                    updateCurrentMap({
                      ...map,
                      placements: map.placements.filter((p) => !(p.x === x && p.y === y)),
                    });
                    if (selectedEventId === token.id) setSelectedEventId(null);
                    if (selectedPortalId === token.id) setSelectedPortalId(null);
                    if (selectedEnemyId === token.id) setSelectedEnemyId(null);
                    if (selectedDoorId === token.id) setSelectedDoorId(null);
                    if (selectedShopId === token.id) setSelectedShopId(null);
                    if (selectedSpawnId === token.id) setSelectedSpawnId(null);
                    if (selectedSavepointId === token.id) setSelectedSavepointId(null);
                    if (selectedDecorationId === token.id) setSelectedDecorationId(null);
                  }}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    if (token && token.kind === 'decoration' && brush.kind !== 'erase_token') {
                      setSelectedDecorationId(token.id);
                      setSelectedEventId(null);
                      setSelectedPortalId(null);
                      setSelectedEnemyId(null);
                      setSelectedDoorId(null);
                      setSelectedShopId(null);
                      setSelectedSpawnId(null);
                      return;
                    }
                    if (token && token.kind === 'event' && brush.kind !== 'erase_token') {
                      setSelectedEventId(token.id);
                      setSelectedPortalId(null);
                      setSelectedEnemyId(null);
                      return;
                    }
                    if (token && token.kind === 'portal' && brush.kind !== 'erase_token') {
                      setSelectedPortalId(token.id);
                      setSelectedEventId(null);
                      setSelectedEnemyId(null);
                      return;
                    }
                    if (token && token.kind === 'enemy' && brush.kind !== 'erase_token') {
                      setSelectedEnemyId(token.id);
                      setSelectedPortalId(null);
                      setSelectedEventId(null);
                      setSelectedDoorId(null);
                      return;
                    }
                    if (token && token.kind === 'door' && brush.kind !== 'erase_token') {
                      setSelectedDoorId(token.id);
                      setSelectedPortalId(null);
                      setSelectedEventId(null);
                      setSelectedEnemyId(null);
                      setSelectedShopId(null);
                      setSelectedSpawnId(null);
                      return;
                    }
                    if (token && token.kind === 'shop' && brush.kind !== 'erase_token') {
                      setSelectedShopId(token.id);
                      setSelectedPortalId(null);
                      setSelectedEventId(null);
                      setSelectedEnemyId(null);
                      setSelectedDoorId(null);
                      setSelectedSpawnId(null);
                      return;
                    }
                    if (token && token.kind === 'spawn_zone' && brush.kind !== 'erase_token') {
                      setSelectedSpawnId(token.id);
                      setSelectedPortalId(null);
                      setSelectedEventId(null);
                      setSelectedEnemyId(null);
                      setSelectedDoorId(null);
                      setSelectedShopId(null);
                      return;
                    }
                    setPainting(true);
                    applyAt(x, y);
                  }}
                  onMouseEnter={() => {
                    if (painting && brush.kind === 'terrain') applyAt(x, y);
                  }}
                  title={`(${x},${y}) ${tile}${token ? ` • ${token.label ?? token.kind}` : ''}`}
                  style={{
                    width: tilePx,
                    height: tilePx,
                    background: (() => {
                      const ct = customTerrains.find((c) => c.id === tile);
                      const tex = ct?.textureId ? mediaPool.find((m) => m.id === ct.textureId) : undefined;
                      if (tex) return `url(${tex.dataUrl}) center/cover`;
                      return ct?.color ?? TERRAIN_COLORS[tile] ?? '#334155';
                    })(),
                    imageRendering: 'pixelated',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: tilePx >= 24 ? 4 : 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'crosshair',
                    position: 'relative',
                    fontSize: tilePx >= 26 ? '0.68rem' : '0.52rem',
                    fontWeight: 700,
                  }}
                >
                  {tile === 'trap' && !token && <span style={{ color: '#e9d5ff' }}>⚠</span>}
                  {tile === 'door' && !token && <span style={{ color: '#fef08a' }}>🚪</span>}
                  {token && token.kind === 'decoration' && (
                    <span
                      style={{
                        fontSize: tilePx >= 28 ? '1.15rem' : '0.85rem',
                        lineHeight: 1,
                        filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.85))',
                        outline: selectedDecorationId === token.id ? '2px solid var(--gold)' : undefined,
                        borderRadius: 4,
                      }}
                    >
                      {DECORATION_BY_ID[token.decorationId ?? token.refId]?.icon ?? '🪴'}
                    </span>
                  )}
                  {token && token.kind !== 'decoration' && (
                    <span
                      style={{
                        padding: tilePx >= 26 ? '2px 4px' : '1px 2px',
                        borderRadius: 4,
                        background:
                          token.kind === 'hero'
                            ? '#059669'
                            : token.kind === 'enemy'
                            ? '#dc2626'
                            : token.kind === 'portal'
                            ? '#0284c7'
                            : token.kind === 'event'
                            ? '#7e22ce'
                            : token.kind === 'door'
                            ? '#b45309'
                            : token.kind === 'shop'
                            ? '#0d9488'
                            : token.kind === 'spawn_zone'
                            ? '#9333ea'
                            : '#ca8a04',
                        color: '#fff',
                        maxWidth: Math.max(12, tilePx - 4),
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {token.kind === 'door'
                        ? '🔒'
                        : token.kind === 'shop'
                        ? '🛍'
                        : token.kind === 'spawn_zone'
                        ? '📍'
                        : (token.label ?? token.kind).slice(0, tilePx >= 28 ? 4 : 2)}
                    </span>
                  )}
                </div>
              );
            });
            })()}
          </div>
        </div>
      </div>

      {/* Custom Ground Type Editor */}
      {(() => {
        const ct = customTerrains.find((c) => c.id === selectedCustomTerrainId);
        if (!ct || !onChangeCustomTerrains) return null;
        const updateCt = (next: CustomTerrainDef) =>
          onChangeCustomTerrains(customTerrains.map((c) => (c.id === ct.id ? next : c)));
        const textures = mediaPool.filter((m) => m.kind === 'texture');
        const audios = mediaPool.filter((m) => m.kind === 'audio');
        return (
          <div className="card" style={{ borderColor: 'var(--emerald)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ color: 'var(--emerald)' }}>Custom Ground: {ct.name}</strong>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    onChangeCustomTerrains(customTerrains.filter((c) => c.id !== ct.id));
                    setSelectedCustomTerrainId(null);
                  }}
                >
                  <Trash2 size={12} /> Delete
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSelectedCustomTerrainId(null)}>
                  Close
                </button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 10 }}>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Ground Name</label>
                <input style={{ width: '100%' }} value={ct.name} onChange={(e) => updateCt({ ...ct, name: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Fallback Color</label>
                <input
                  type="color"
                  style={{ width: '100%', height: 32, padding: 2 }}
                  value={ct.color}
                  onChange={(e) => updateCt({ ...ct, color: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Texture (from Media Pool)</label>
                <select
                  style={{ width: '100%' }}
                  value={ct.textureId ?? ''}
                  onChange={(e) => updateCt({ ...ct, textureId: e.target.value || undefined })}
                >
                  <option value="">Solid Color (No Texture)</option>
                  {textures.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Speed Multiplier (1.0 = normal)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0.2}
                  max={3}
                  style={{ width: '100%' }}
                  value={ct.speedMultiplier ?? 1}
                  onChange={(e) => updateCt({ ...ct, speedMultiplier: Math.max(0.2, Number(e.target.value) || 1) })}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Damage on Touch</label>
                <input
                  type="number"
                  min={0}
                  style={{ width: '100%' }}
                  value={ct.damageOnTouch ?? 0}
                  onChange={(e) => updateCt({ ...ct, damageOnTouch: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Repeat Cooldown (sec, 0=entry only)</label>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  style={{ width: '100%' }}
                  value={ct.touchCooldownSec ?? 0}
                  onChange={(e) => updateCt({ ...ct, touchCooldownSec: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>On Touch Sound</label>
                <select
                  style={{ width: '100%' }}
                  value={ct.onTouchSoundId ?? ''}
                  onChange={(e) => updateCt({ ...ct, onTouchSoundId: e.target.value || undefined })}
                >
                  <option value="">None</option>
                  {STARTER_SOUNDS.filter((s) => s.kind === 'sfx').map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                  {audios.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} (Uploaded)</option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 6 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={ct.passable}
                    onChange={(e) => updateCt({ ...ct, passable: e.target.checked })}
                  />
                  <span>Passable</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(ct.blocksSight)}
                    onChange={(e) => updateCt({ ...ct, blocksSight: e.target.checked })}
                  />
                  <span>Blocks Enemy Sight</span>
                </label>
              </div>
            </div>
            {!ct.passable && (
              <div style={{ marginBottom: 10, padding: 8, borderRadius: 8, background: 'var(--surface-2)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Passable If Holding Item (optional):</span>
                <input
                  type="text"
                  placeholder="e.g. Fire Boots"
                  value={ct.passableCondition?.kind === 'has_item' ? ct.passableCondition.itemName : ''}
                  onChange={(e) =>
                    updateCt({
                      ...ct,
                      passableCondition: e.target.value.trim()
                        ? { kind: 'has_item', itemName: e.target.value, minQty: 1 }
                        : undefined,
                    })
                  }
                />
              </div>
            )}
            <EffectBuilder
              title="On Touch Script (runs when player steps on this ground)"
              blocks={ct.onTouchBlocks ?? []}
              onChange={(onTouchBlocks) => updateCt({ ...ct, onTouchBlocks })}
              advancedMode={true}
            />
          </div>
        );
      })()}

      {/* Selected Enemy Node Editor (Multi-Enemy + Ambushable) */}
      {(() => {
        const enemyNode = map.placements.find((p) => p.id === selectedEnemyId && p.kind === 'enemy');
        if (!enemyNode) return null;
        const currentIds =
          enemyNode.enemyIds && enemyNode.enemyIds.length > 0
            ? enemyNode.enemyIds
            : enemyNode.refId
            ? [enemyNode.refId]
            : [];
        const isAmbushable = enemyNode.ambushable ?? true;
        const updateEnemyNode = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === enemyNode.id ? { ...p, ...patch } : p)),
          });
        };
        return (
          <div className="card" style={{ borderColor: 'var(--crimson)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Skull size={16} color="var(--crimson)" />
                <strong>Enemy Node at ({enemyNode.x}, {enemyNode.y})</strong>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedEnemyId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 10 }}>
              <input
                value={enemyNode.label ?? ''}
                onChange={(e) => updateEnemyNode({ label: e.target.value })}
                placeholder="Encounter Label (e.g. Goblin Pack)"
                style={{ minWidth: 200 }}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isAmbushable}
                  onChange={(e) => updateEnemyNode({ ambushable: e.target.checked })}
                />
                <span>Ambushable (Coin Toss; unchecked = Guardian)</span>
              </label>
              <select
                value={enemyNode.roamMode ?? (isAmbushable ? 'wander_chase' : 'stationary')}
                onChange={(e) => updateEnemyNode({ roamMode: e.target.value as 'stationary' | 'wander_chase' })}
              >
                <option value="wander_chase">Wander &amp; Chase (LOS)</option>
                <option value="stationary">Stationary (Guardian)</option>
              </select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <strong style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                Enemies in this Encounter ({currentIds.length}) &amp; Skill Sequences
              </strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {currentIds.map((eid, idx) => {
                  const tmpl = enemies.find((e) => e.id === eid);
                  const allSeqs: EnemySkillStep[][] = currentIds.map(
                    (_, sIdx) => enemyNode.enemySkillSequences?.[sIdx] ?? []
                  );
                  const seq = allSeqs[idx] ?? [];
                  const updateSlotSeq = (nextSeq: EnemySkillStep[]) => {
                    const nextAll = allSeqs.map((s, sIdx) => (sIdx === idx ? nextSeq : s));
                    updateEnemyNode({ enemySkillSequences: nextAll });
                  };
                  const skills = tmpl?.combatSkills ?? [];

                  return (
                    <div
                      key={`${eid}_${idx}`}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="badge badge-crimson">
                            Slot #{idx + 1}: {tmpl ? `${tmpl.name} (${tmpl.tier})` : eid}
                          </span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                            {seq.length === 0 ? 'Empty sequence → uses Smart AI' : `${seq.length} step(s) (loops)`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const nextIds = currentIds.filter((_, i) => i !== idx);
                            const nextSeqs = allSeqs.filter((_, i) => i !== idx);
                            updateEnemyNode({
                              enemyIds: nextIds,
                              refId: nextIds[0] ?? '',
                              enemySkillSequences: nextSeqs,
                            });
                          }}
                          title="Remove enemy"
                        >
                          × Remove
                        </button>
                      </div>

                      {seq.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {seq.map((step, stepIdx) => (
                            <div
                              key={step.id}
                              draggable={dragArmedSeq?.slotIdx === idx && dragArmedSeq?.stepIdx === stepIdx}
                              onDragStart={(e) => {
                                if (dragArmedSeq?.slotIdx !== idx || dragArmedSeq?.stepIdx !== stepIdx) {
                                  e.preventDefault();
                                  return;
                                }
                                e.stopPropagation();
                                setDragSeqStep({ slotIdx: idx, stepIdx });
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', String(stepIdx));
                              }}
                              onDragOver={(e) => {
                                if (!dragSeqStep || dragSeqStep.slotIdx !== idx) return;
                                e.preventDefault();
                                e.stopPropagation();
                                if (dragOverSeqStep?.slotIdx !== idx || dragOverSeqStep?.stepIdx !== stepIdx) {
                                  setDragOverSeqStep({ slotIdx: idx, stepIdx });
                                }
                              }}
                              onDrop={(e) => {
                                if (!dragSeqStep || dragSeqStep.slotIdx !== idx) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const fromIdx = dragSeqStep.stepIdx;
                                if (fromIdx !== stepIdx) {
                                  const copy = [...seq];
                                  const [moved] = copy.splice(fromIdx, 1);
                                  copy.splice(stepIdx, 0, moved);
                                  updateSlotSeq(copy);
                                }
                                setDragSeqStep(null);
                                setDragOverSeqStep(null);
                                setDragArmedSeq(null);
                              }}
                              onDragEnd={() => {
                                setDragSeqStep(null);
                                setDragOverSeqStep(null);
                                setDragArmedSeq(null);
                              }}
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 8px',
                                borderRadius: 6,
                                background: 'var(--surface)',
                                border: '1px solid var(--border)',
                                opacity: dragSeqStep?.slotIdx === idx && dragSeqStep.stepIdx === stepIdx ? 0.55 : 1,
                                outline:
                                  dragOverSeqStep?.slotIdx === idx &&
                                  dragOverSeqStep.stepIdx === stepIdx &&
                                  dragSeqStep?.stepIdx !== stepIdx
                                    ? '2px dashed var(--gold)'
                                    : undefined,
                              }}
                            >
                              <span
                                title="Drag to reorder step"
                                onMouseDown={() => setDragArmedSeq({ slotIdx: idx, stepIdx })}
                                onMouseUp={() => setDragArmedSeq(null)}
                                style={{ cursor: 'grab', display: 'inline-flex', alignItems: 'center', color: 'var(--muted)' }}
                              >
                                <GripVertical size={14} />
                              </span>
                              <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--gold)', minWidth: 24 }}>
                                #{stepIdx + 1}
                              </span>
                              <select
                                value={step.skillId}
                                onChange={(e) => {
                                  const nextSeq = seq.map((s, i) =>
                                    i === stepIdx ? { ...s, skillId: e.target.value } : s
                                  );
                                  updateSlotSeq(nextSeq);
                                }}
                                style={{ fontSize: '0.8rem', maxWidth: 200 }}
                              >
                                {skills.map((sk) => (
                                  <option key={sk.id} value={sk.id}>
                                    {sk.name} ({sk.target})
                                  </option>
                                ))}
                              </select>
                              <select
                                value={step.targetRule ?? 'auto'}
                                onChange={(e) => {
                                  const nextSeq = seq.map((s, i) =>
                                    i === stepIdx ? { ...s, targetRule: e.target.value as EnemyTargetRule } : s
                                  );
                                  updateSlotSeq(nextSeq);
                                }}
                                style={{ fontSize: '0.8rem', maxWidth: 185 }}
                                title="Target selection rule for this step"
                              >
                                <option value="auto">Target: Auto (Smart)</option>
                                <option value="lowest_hp">Hero: Lowest HP</option>
                                <option value="highest_hp">Hero: Highest HP</option>
                                <option value="random">Random Valid Target</option>
                                <option value="self">Self</option>
                                <option value="lowest_hp_ally">Ally: Lowest HP</option>
                                <option value="unbuffed_ally">Ally: Unbuffed / Self</option>
                              </select>
                              <div style={{ display: 'flex', gap: 3, marginLeft: 'auto' }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={stepIdx === 0}
                                  onClick={() => {
                                    if (stepIdx === 0) return;
                                    const copy = [...seq];
                                    [copy[stepIdx - 1], copy[stepIdx]] = [copy[stepIdx], copy[stepIdx - 1]];
                                    updateSlotSeq(copy);
                                  }}
                                  title="Move up"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={stepIdx === seq.length - 1}
                                  onClick={() => {
                                    if (stepIdx === seq.length - 1) return;
                                    const copy = [...seq];
                                    [copy[stepIdx + 1], copy[stepIdx]] = [copy[stepIdx], copy[stepIdx + 1]];
                                    updateSlotSeq(copy);
                                  }}
                                  title="Move down"
                                >
                                  ↓
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => updateSlotSeq(seq.filter((_, i) => i !== stepIdx))}
                                  title="Remove step"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {skills.length > 0 ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <select
                            id={`add-seq-skill-${enemyNode.id}-${idx}`}
                            defaultValue={skills[0].id}
                            style={{ fontSize: '0.8rem', maxWidth: 220 }}
                          >
                            {skills.map((sk) => (
                              <option key={sk.id} value={sk.id}>
                                {sk.name} ({sk.target})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              const sel = document.getElementById(
                                `add-seq-skill-${enemyNode.id}-${idx}`
                              ) as HTMLSelectElement | null;
                              const pickedSkillId = sel?.value || skills[0].id;
                              const nextStep: EnemySkillStep = {
                                id: `seq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                                skillId: pickedSkillId,
                                targetRule: 'auto',
                              };
                              updateSlotSeq([...seq, nextStep]);
                            }}
                          >
                            + Add Sequence Step
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                          This enemy has no combat skills defined yet.
                        </span>
                      )}
                    </div>
                  );
                })}
                {currentIds.length === 0 && (
                  <span style={{ fontSize: '0.8rem', color: 'var(--crimson)' }}>
                    No enemies assigned yet. Add at least one below.
                  </span>
                )}
              </div>
              {enemies.length > 0 && (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                  <select
                    id={`add-enemy-select-${enemyNode.id}`}
                    defaultValue={enemies[0].id}
                    style={{ maxWidth: 240 }}
                  >
                    {enemies.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} ({e.tier} • HP {e.maxHp})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const sel = document.getElementById(`add-enemy-select-${enemyNode.id}`) as HTMLSelectElement | null;
                      const picked = sel?.value || enemies[0].id;
                      const next = [...currentIds, picked];
                      const nextSeqs = [...currentIds.map((_, sIdx) => enemyNode.enemySkillSequences?.[sIdx] ?? []), []];
                      updateEnemyNode({
                        enemyIds: next,
                        refId: next[0] ?? picked,
                        enemySkillSequences: nextSeqs,
                      });
                    }}
                  >
                    + Add Enemy
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Selected Portal Editor (Unique Name Enforcement) */}
      {(() => {
        const portal = map.placements.find((p) => p.id === selectedPortalId && p.kind === 'portal');
        if (!portal) return null;
        const currentName = portal.label ?? '';
        const isDuplicate = map.placements.some(
          (p) =>
            p.kind === 'portal' &&
            p.id !== portal.id &&
            (p.label ?? '').trim().toLowerCase() === currentName.trim().toLowerCase()
        );
        const linkedMap = maps.find((m) => m.id === portal.refId);
        return (
          <div className="card" style={{ borderColor: isDuplicate ? 'var(--crimson)' : 'var(--cyan)' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <DoorOpen size={16} color="var(--cyan)" />
                <strong>Portal at ({portal.x}, {portal.y})</strong>
                <input
                  value={currentName}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateCurrentMap({
                      ...map,
                      placements: map.placements.map((p) => (p.id === portal.id ? { ...p, label: val } : p)),
                    });
                  }}
                  placeholder="Unique Portal Name"
                />
                {isDuplicate && (
                  <span className="badge badge-crimson">Duplicate portal name on this map!</span>
                )}
                {!currentName.trim() && (
                  <span className="badge badge-crimson">Name required</span>
                )}
                <span className="badge badge-purple">
                  {linkedMap ? `Linked → ${linkedMap.name} (${portal.targetX ?? 1}, ${portal.targetY ?? 1})` : 'Unlinked (Use World Portal Graph)'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setPortalGraphOpen(true)}>
                  <GitBranch size={13} /> Link in Graph
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSelectedPortalId(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Selected Event / Gate Trigger Editor */}
      {(() => {
        const evt = map.placements.find((p) => p.id === selectedEventId && p.kind === 'event');
        if (!evt) return null;
        const updateEvt = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === evt.id ? { ...p, ...patch } : p)),
          });
        };
        const choices = evt.eventChoices ?? [];
        const addAction = (preset: 'direct' | 'd20' | 'coin' | 'combat') => {
          const id = `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const newChoice: SceneChoice =
            preset === 'd20'
              ? {
                  id,
                  label: 'Attempt check',
                  checkType: 'dice_d20',
                  dc: 12,
                  successText: 'Success!',
                  failText: 'Failed!',
                  nextSceneId: '',
                }
              : preset === 'coin'
              ? {
                  id,
                  label: 'Flip fate coin',
                  checkType: 'coin_toss',
                  expectedCoin: 'Heads',
                  successText: 'Fortune favors you!',
                  failText: 'Bad omen!',
                  nextSceneId: '',
                }
              : preset === 'combat'
              ? {
                  id,
                  label: 'Fight!',
                  checkType: 'none',
                  successText: 'Combat begins!',
                  nextSceneId: '',
                  combatEnemyIds: enemies[0] ? [enemies[0].id] : [],
                }
              : {
                  id,
                  label: 'Take action',
                  checkType: 'none',
                  successText: 'Done.',
                  nextSceneId: '',
                };
          updateEvt({ eventChoices: [...choices, newChoice] });
        };

        const evtEnemyIds = evt.enemyIds ?? [];

        return (
          <div className="card" style={{ borderColor: 'var(--purple)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: '#d8b4fe' }}>
                Edit Event Trigger at ({evt.x}, {evt.y})
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedEventId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
              <input
                value={evt.eventTitle ?? ''}
                onChange={(e) => updateEvt({ eventTitle: e.target.value })}
                placeholder="Event Title"
              />
              <input
                value={evt.label ?? ''}
                onChange={(e) => updateEvt({ label: e.target.value })}
                placeholder="Map Label"
              />
              <select
                value={evt.persistAfterResolve ? 'stay' : 'disappear'}
                onChange={(e) => updateEvt({ persistAfterResolve: e.target.value === 'stay' })}
                title="Whether this event stays on the map or disappears after resolving"
              >
                <option value="disappear">After Resolving: Disappear</option>
                <option value="stay">After Resolving: Stay on Map</option>
              </select>
            </div>
            <textarea
              rows={2}
              style={{ width: '100%', marginBottom: 10 }}
              value={evt.eventNarrative ?? ''}
              onChange={(e) => updateEvt({ eventNarrative: e.target.value })}
              placeholder="Event narrative..."
            />

            {/* Optional Event-Level Combat Trigger (works even with 0 actions) */}
            <div className="card" style={{ background: 'var(--surface-2)', marginBottom: 10, padding: '8px 10px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600, color: '#fca5a5' }}>
                  <Swords size={14} /> Trigger Combat on Event (Optional)
                </span>
                <span className="muted" style={{ fontSize: '0.76rem' }}>
                  Starts combat when dismissed (if 0 actions)
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {evtEnemyIds.map((eid, idx) => {
                  const tmpl = enemies.find((e) => e.id === eid);
                  return (
                    <span
                      key={`${eid}-${idx}`}
                      className="badge badge-crimson"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      {tmpl?.name ?? eid}
                      <button
                        type="button"
                        onClick={() => updateEvt({ enemyIds: evtEnemyIds.filter((_, i) => i !== idx) })}
                        style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                        title="Remove enemy"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
                {enemies.length > 0 && (
                  <>
                    <select id={`evt-combat-sel-${evt.id}`} defaultValue={enemies[0].id} style={{ maxWidth: 200 }}>
                      {enemies.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name} ({e.tier})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const sel = document.getElementById(`evt-combat-sel-${evt.id}`) as HTMLSelectElement | null;
                        const picked = sel?.value || enemies[0].id;
                        updateEvt({ enemyIds: [...evtEnemyIds, picked] });
                      }}
                    >
                      + Add Enemy
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Actions / Choices Header + Add Buttons */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <strong style={{ fontSize: '0.86rem' }}>Actions ({choices.length})</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => addAction('direct')}>
                  <Plus size={13} /> Direct Action
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addAction('d20')}>
                  <Plus size={13} /> Luck d20
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addAction('coin')}>
                  <Plus size={13} /> Coin Toss
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addAction('combat')}>
                  <Swords size={13} /> Combat Action
                </button>
              </div>
            </div>

            {choices.length === 0 && (
              <p className="muted" style={{ fontSize: '0.8rem', margin: '0 0 8px 0' }}>
                No actions configured — Play Mode will show a Continue button{evtEnemyIds.length > 0 ? ' and then start combat' : ''}.
              </p>
            )}

            {choices.map((ch, cIdx) => {
              const updateChoice = (patch: Partial<SceneChoice>) => {
                const next = [...choices];
                next[cIdx] = { ...ch, ...patch };
                updateEvt({ eventChoices: next });
              };
              const successEnemies = ch.combatEnemyIds ?? [];
              const failEnemies = ch.failEnemyIds ?? [];
              return (
                <div key={ch.id} className="card" style={{ background: 'var(--surface-2)', marginBottom: 8 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 6 }}>
                    <input
                      style={{ flex: 1, minWidth: 180 }}
                      value={ch.label}
                      onChange={(e) => updateChoice({ label: e.target.value })}
                      placeholder="Action label"
                    />
                    <select
                      value={ch.checkType}
                      onChange={(e) =>
                        updateChoice({ checkType: e.target.value as 'none' | 'dice_d20' | 'coin_toss' })
                      }
                    >
                      <option value="none">No Check</option>
                      <option value="dice_d20">Luck d20</option>
                      <option value="coin_toss">Coin Toss</option>
                    </select>
                    {ch.checkType === 'dice_d20' && (
                      <input
                        type="number"
                        style={{ width: 62 }}
                        value={ch.dc ?? 12}
                        onChange={(e) => updateChoice({ dc: Number(e.target.value) })}
                        title="DC"
                      />
                    )}
                    {ch.checkType === 'coin_toss' && (
                      <select
                        value={ch.expectedCoin ?? 'Heads'}
                        onChange={(e) => updateChoice({ expectedCoin: e.target.value as 'Heads' | 'Tails' })}
                      >
                        <option value="Heads">Heads</option>
                        <option value="Tails">Tails</option>
                      </select>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => updateEvt({ eventChoices: choices.filter((_, i) => i !== cIdx) })}
                      title="Remove action"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: ch.checkType === 'none' ? '1fr' : '1fr 1fr', gap: 6, marginBottom: 6 }}>
                    <input
                      value={ch.successText ?? ''}
                      onChange={(e) => updateChoice({ successText: e.target.value })}
                      placeholder="Success outcome text..."
                    />
                    {ch.checkType !== 'none' && (
                      <input
                        value={ch.failText ?? ''}
                        onChange={(e) => updateChoice({ failText: e.target.value })}
                        placeholder="Fail outcome text..."
                      />
                    )}
                  </div>

                  {enemies.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.8rem' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        <span className="muted">{ch.checkType === 'none' ? 'Trigger Combat:' : 'On-Success Combat:'}</span>
                        {successEnemies.map((eid, eIdx) => {
                          const tmpl = enemies.find((e) => e.id === eid);
                          return (
                            <span key={`${eid}-${eIdx}`} className="badge badge-crimson" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              {tmpl?.name ?? eid}
                              <button
                                type="button"
                                onClick={() => updateChoice({ combatEnemyIds: successEnemies.filter((_, i) => i !== eIdx) })}
                                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                        <select id={`ch-succ-en-${ch.id}`} defaultValue={enemies[0].id} style={{ maxWidth: 180 }}>
                          {enemies.map((e) => (
                            <option key={e.id} value={e.id}>{e.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const sel = document.getElementById(`ch-succ-en-${ch.id}`) as HTMLSelectElement | null;
                            const picked = sel?.value || enemies[0].id;
                            updateChoice({ combatEnemyIds: [...successEnemies, picked] });
                          }}
                        >
                          + Add
                        </button>
                      </div>

                      {ch.checkType !== 'none' && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          <span className="muted">On-Fail Combat:</span>
                          {failEnemies.map((eid, eIdx) => {
                            const tmpl = enemies.find((e) => e.id === eid);
                            return (
                              <span key={`${eid}-${eIdx}`} className="badge badge-crimson" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {tmpl?.name ?? eid}
                                <button
                                  type="button"
                                  onClick={() => updateChoice({ failEnemyIds: failEnemies.filter((_, i) => i !== eIdx) })}
                                  style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                          <select id={`ch-fail-en-${ch.id}`} defaultValue={enemies[0].id} style={{ maxWidth: 180 }}>
                            {enemies.map((e) => (
                              <option key={e.id} value={e.id}>{e.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              const sel = document.getElementById(`ch-fail-en-${ch.id}`) as HTMLSelectElement | null;
                              const picked = sel?.value || enemies[0].id;
                              updateChoice({ failEnemyIds: [...failEnemies, picked] });
                            }}
                          >
                            + Add
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}
      {/* Selected Decoration Node Editor */}
      {(() => {
        const deco = map.placements.find((p) => p.id === selectedDecorationId && p.kind === 'decoration');
        if (!deco) return null;
        const def = DECORATION_BY_ID[deco.decorationId ?? deco.refId];
        const updateDeco = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === deco.id ? { ...p, ...patch } : p)),
          });
        };
        const decoChoices = deco.eventChoices ?? [];
        const addDecoAction = (preset: 'direct' | 'd20' | 'coin') => {
          const id = `dc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const newChoice: SceneChoice =
            preset === 'd20'
              ? {
                  id,
                  label: 'Inspect / Roll d20',
                  checkType: 'dice_d20',
                  dc: 12,
                  successText: 'Success!',
                  failText: 'Failed!',
                  nextSceneId: '',
                }
              : preset === 'coin'
              ? {
                  id,
                  label: 'Flip fate coin',
                  checkType: 'coin_toss',
                  expectedCoin: 'Heads',
                  successText: 'Fortune favors you!',
                  failText: 'Bad omen!',
                  nextSceneId: '',
                }
              : {
                  id,
                  label: 'Interact',
                  checkType: 'none',
                  successText: 'Done.',
                  nextSceneId: '',
                };
          updateDeco({ eventChoices: [...decoChoices, newChoice] });
        };

        return (
          <div className="card" style={{ borderColor: 'var(--gold)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: 'var(--gold)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>{def?.icon ?? '🪴'}</span>
                <span>Edit Decoration: {def?.name ?? deco.label ?? 'Prop'} at ({deco.x}, {deco.y})</span>
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedDecorationId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 10 }}>
              <input
                value={deco.label ?? ''}
                onChange={(e) => updateDeco({ label: e.target.value })}
                placeholder="Label (optional)"
                style={{ minWidth: 160 }}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={deco.passable ?? true}
                  onChange={(e) => updateDeco({ passable: e.target.checked })}
                />
                <span>Passable (Walk Through)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={deco.blocksSight ?? false}
                  onChange={(e) => updateDeco({ blocksSight: e.target.checked })}
                />
                <span>Blocks Enemy Sight</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={deco.interactable ?? false}
                  onChange={(e) => updateDeco({ interactable: e.target.checked })}
                />
                <span>Interactable ([E])</span>
              </label>
            </div>

            {deco.interactable && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input
                    value={deco.eventTitle ?? ''}
                    onChange={(e) => updateDeco({ eventTitle: e.target.value })}
                    placeholder={def?.name ?? 'Interaction Title'}
                  />
                  <select
                    value={deco.persistAfterResolve !== false ? 'stay' : 'disappear'}
                    onChange={(e) => updateDeco({ persistAfterResolve: e.target.value === 'stay' })}
                  >
                    <option value="stay">After Resolving: Stay on Map</option>
                    <option value="disappear">After Resolving: Disappear</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  style={{ width: '100%' }}
                  value={deco.eventNarrative ?? ''}
                  onChange={(e) => updateDeco({ eventNarrative: e.target.value })}
                  placeholder="Describe what happens when the party interacts with this prop..."
                />
                <EffectBuilder
                  blocks={deco.onInteractBlocks ?? []}
                  onChange={(onInteractBlocks) => updateDeco({ onInteractBlocks })}
                  title="On-Interact Script (Optional — runs on [E] / Continue)"
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                    Optional Choices ({decoChoices.length}):
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => addDecoAction('direct')}>+ Direct</button>
                    <button type="button" className="btn btn-sm" onClick={() => addDecoAction('d20')}>+ d20 Check</button>
                    <button type="button" className="btn btn-sm" onClick={() => addDecoAction('coin')}>+ Coin Toss</button>
                  </div>
                </div>
                {decoChoices.map((ch, idx) => (
                  <div key={ch.id} className="card" style={{ background: 'var(--surface-2)', padding: 8, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <input
                      value={ch.label}
                      onChange={(e) =>
                        updateDeco({
                          eventChoices: decoChoices.map((c, i) => (i === idx ? { ...c, label: e.target.value } : c)),
                        })
                      }
                      placeholder="Choice label"
                      style={{ flex: 1, minWidth: 140 }}
                    />
                    <select
                      value={ch.checkType}
                      onChange={(e) =>
                        updateDeco({
                          eventChoices: decoChoices.map((c, i) =>
                            i === idx ? { ...c, checkType: e.target.value as SceneChoice['checkType'] } : c
                          ),
                        })
                      }
                    >
                      <option value="none">Direct</option>
                      <option value="dice_d20">d20 Check</option>
                      <option value="coin_toss">Coin Toss</option>
                    </select>
                    {ch.checkType === 'dice_d20' && (
                      <input
                        type="number"
                        style={{ width: 58 }}
                        value={ch.dc ?? 12}
                        onChange={(e) =>
                          updateDeco({
                            eventChoices: decoChoices.map((c, i) =>
                              i === idx ? { ...c, dc: Number(e.target.value) } : c
                            ),
                          })
                        }
                      />
                    )}
                    <input
                      value={ch.successText}
                      onChange={(e) =>
                        updateDeco({
                          eventChoices: decoChoices.map((c, i) =>
                            i === idx ? { ...c, successText: e.target.value } : c
                          ),
                        })
                      }
                      placeholder="Result text..."
                      style={{ flex: 1, minWidth: 140 }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => updateDeco({ eventChoices: decoChoices.filter((_, i) => i !== idx) })}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Selected Locked Door Editor */}
      {(() => {
        const door = map.placements.find((p) => p.id === selectedDoorId && p.kind === 'door');
        if (!door) return null;
        const cond: DoorCondition = door.doorCondition ?? {
          kind: 'has_item',
          itemName: 'Iron Key',
          minQty: 1,
          consumeKey: true,
        };
        const updateDoor = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === door.id ? { ...p, ...patch } : p)),
          });
        };
        const allEnemiesOnMaps = maps.flatMap((m) =>
          m.placements
            .filter((p) => p.kind === 'enemy')
            .map((p) => ({ id: p.id, label: `${m.name} • ${p.label ?? 'Enemy'} (${p.x},${p.y})` }))
        );
        const allEventsOnMaps = maps.flatMap((m) =>
          m.placements
            .filter((p) => p.kind === 'event')
            .map((p) => ({ id: p.id, label: `${m.name} • ${p.eventTitle ?? p.label ?? 'Event'} (${p.x},${p.y})` }))
        );
        return (
          <div className="card" style={{ borderColor: '#f59e0b' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: '#fbbf24', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Lock size={15} /> Locked Door at ({door.x}, {door.y})
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedDoorId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              <input
                value={door.label ?? ''}
                onChange={(e) => updateDoor({ label: e.target.value })}
                placeholder="Door Label (e.g. Vault Gate)"
                style={{ minWidth: 180 }}
              />
              <select
                value={cond.kind}
                onChange={(e) => {
                  const nextKind = e.target.value as DoorCondition['kind'];
                  if (nextKind === 'has_item') {
                    updateDoor({ doorCondition: { kind: 'has_item', itemName: 'Iron Key', minQty: 1, consumeKey: true } });
                  } else if (nextKind === 'enemy_defeated') {
                    updateDoor({
                      doorCondition: { kind: 'enemy_defeated', placementId: allEnemiesOnMaps[0]?.id ?? '' },
                    });
                  } else if (nextKind === 'event_resolved') {
                    updateDoor({
                      doorCondition: { kind: 'event_resolved', placementId: allEventsOnMaps[0]?.id ?? '' },
                    });
                  } else {
                    updateDoor({
                      doorCondition: { kind: 'global_var', varName: 'Quest', field: 'stage', op: '>=', value: 1 },
                    });
                  }
                }}
              >
                <option value="has_item">Requires Key / Item</option>
                <option value="enemy_defeated">Enemy / Boss Defeated</option>
                <option value="event_resolved">Event Resolved</option>
                <option value="global_var">Global Variable / Dict</option>
              </select>
            </div>

            {cond.kind === 'has_item' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input
                  value={cond.itemName}
                  onChange={(e) => updateDoor({ doorCondition: { ...cond, itemName: e.target.value } })}
                  placeholder="Key / Item Name"
                />
                <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  Qty:
                  <input
                    type="number"
                    min={1}
                    style={{ width: 54, marginLeft: 4 }}
                    value={cond.minQty ?? 1}
                    onChange={(e) => updateDoor({ doorCondition: { ...cond, minQty: Math.max(1, Number(e.target.value)) } })}
                  />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(cond.consumeKey)}
                    onChange={(e) => updateDoor({ doorCondition: { ...cond, consumeKey: e.target.checked } })}
                  />
                  Consume key on unlock
                </label>
              </div>
            )}

            {cond.kind === 'enemy_defeated' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span className="muted" style={{ fontSize: '0.82rem' }}>Opens when defeated:</span>
                {allEnemiesOnMaps.length > 0 ? (
                  <select
                    value={cond.placementId}
                    onChange={(e) => updateDoor({ doorCondition: { ...cond, placementId: e.target.value } })}
                  >
                    {allEnemiesOnMaps.map((en) => (
                      <option key={en.id} value={en.id}>{en.label}</option>
                    ))}
                  </select>
                ) : (
                  <span className="muted" style={{ fontSize: '0.8rem' }}>Place an Enemy Node on a map first.</span>
                )}
              </div>
            )}

            {cond.kind === 'event_resolved' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span className="muted" style={{ fontSize: '0.82rem' }}>Opens when resolved:</span>
                {allEventsOnMaps.length > 0 ? (
                  <select
                    value={cond.placementId}
                    onChange={(e) => updateDoor({ doorCondition: { ...cond, placementId: e.target.value } })}
                  >
                    {allEventsOnMaps.map((ev) => (
                      <option key={ev.id} value={ev.id}>{ev.label}</option>
                    ))}
                  </select>
                ) : (
                  <span className="muted" style={{ fontSize: '0.8rem' }}>Place an Event Trigger on a map first.</span>
                )}
              </div>
            )}

            {cond.kind === 'global_var' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  style={{ width: 100 }}
                  value={cond.varName}
                  onChange={(e) => updateDoor({ doorCondition: { ...cond, varName: e.target.value } })}
                  placeholder="Var Name"
                />
                <input
                  style={{ width: 90, fontFamily: 'ui-monospace, Consolas, monospace' }}
                  value={cond.field ?? ''}
                  onChange={(e) => updateDoor({ doorCondition: { ...cond, field: e.target.value || undefined } })}
                  placeholder="dict key (opt)"
                />
                <select
                  value={cond.op}
                  onChange={(e) => updateDoor({ doorCondition: { ...cond, op: e.target.value as CompareOp } })}
                >
                  <option value=">=">&gt;=</option>
                  <option value=">">&gt;</option>
                  <option value="==">==</option>
                  <option value="<=">&lt;=</option>
                  <option value="<">&lt;</option>
                </select>
                <input
                  type="number"
                  style={{ width: 64 }}
                  value={cond.value}
                  onChange={(e) => updateDoor({ doorCondition: { ...cond, value: Number(e.target.value) } })}
                />
              </div>
            )}
          </div>
        );
      })()}
      {/* Selected Shop Node Editor */}
      {(() => {
        const shop = map.placements.find((p) => p.id === selectedShopId && p.kind === 'shop');
        if (!shop) return null;
        const updateShop = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === shop.id ? { ...p, ...patch } : p)),
          });
        };
        const items = shop.shopItems ?? [];
        return (
          <div className="card" style={{ borderColor: '#14b8a6' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: '#2dd4bf', display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShoppingBag size={15} /> Shop Node at ({shop.x}, {shop.y})
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedShopId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
              <input
                value={shop.shopName ?? ''}
                onChange={(e) => updateShop({ shopName: e.target.value, label: e.target.value || 'Shop' })}
                placeholder="Shop Name"
                style={{ minWidth: 200, flex: 1 }}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const newEntry: ShopItem = {
                    id: `si_${Date.now().toString(36)}`,
                    price: 25,
                    item: {
                      id: `it_s_${Date.now().toString(36)}`,
                      name: 'Healing Draught',
                      type: 'consumable',
                      rarity: 'common',
                      description: 'Restores 15 HP.',
                      quantityMin: 1,
                      quantityMax: 1,
                      dropChance: 100,
                      useBlocks: [{ id: `ub_${Date.now().toString(36)}`, type: 'heal', min: 15, max: 15, scope: 'target' }],
                    },
                  };
                  updateShop({ shopItems: [...items, newEntry] });
                }}
              >
                <Plus size={12} /> Add Shop Item
              </button>
            </div>
            {items.map((si, sIdx) => {
              const updateSi = (patch: Partial<ShopItem>) => {
                const next = [...items];
                next[sIdx] = { ...si, ...patch };
                updateShop({ shopItems: next });
              };
              const updateIt = (patch: Partial<ShopItem['item']>) => {
                updateSi({ item: { ...si.item, ...patch } });
              };
              return (
                <div key={si.id} className="card" style={{ background: 'var(--surface-2)', marginBottom: 8 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <input
                      style={{ minWidth: 140, flex: 1 }}
                      value={si.item.name}
                      onChange={(e) => updateIt({ name: e.target.value })}
                      placeholder="Item Name"
                    />
                    <select value={si.item.type} onChange={(e) => updateIt({ type: e.target.value as ItemType })}>
                      <option value="weapon">Weapon</option>
                      <option value="armor">Armor</option>
                      <option value="consumable">Consumable</option>
                      <option value="quest">Quest/Key</option>
                      <option value="treasure">Treasure</option>
                    </select>
                    <select value={si.item.rarity} onChange={(e) => updateIt({ rarity: e.target.value as ItemRarity })}>
                      <option value="common">Common</option>
                      <option value="uncommon">Uncommon</option>
                      <option value="rare">Rare</option>
                      <option value="epic">Epic</option>
                      <option value="legendary">Legendary</option>
                    </select>
                    <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                      Gold:
                      <input type="number" min={0} style={{ width: 58, marginLeft: 3 }} value={si.price} onChange={(e) => updateSi({ price: Math.max(0, Number(e.target.value)) })} />
                    </label>
                    {si.item.type === 'weapon' && (
                      <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                        Atk+
                        <input type="number" style={{ width: 48, marginLeft: 3 }} value={si.item.atkBonus ?? 3} onChange={(e) => updateIt({ atkBonus: Number(e.target.value) })} />
                      </label>
                    )}
                    {si.item.type === 'armor' && (
                      <label style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                        AC+
                        <input type="number" style={{ width: 48, marginLeft: 3 }} value={si.item.acBonus ?? 2} onChange={(e) => updateIt({ acBonus: Number(e.target.value) })} />
                      </label>
                    )}
                    <button
                      type="button"
                      className={`btn btn-sm ${scriptShopItemId === si.id ? 'btn-primary' : ''}`}
                      onClick={() => setScriptShopItemId(scriptShopItemId === si.id ? null : si.id)}
                    >
                      Script ({(si.item.useBlocks ?? []).length})
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => updateShop({ shopItems: items.filter((_, i) => i !== sIdx) })}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <input
                    style={{ width: '100%', marginTop: 6 }}
                    value={si.item.description}
                    onChange={(e) => updateIt({ description: e.target.value })}
                    placeholder="Item description..."
                  />
                  {scriptShopItemId === si.id && (
                    <div style={{ marginTop: 8 }}>
                      <EffectBuilder
                        blocks={si.item.useBlocks ?? []}
                        onChange={(useBlocks) => updateIt({ useBlocks })}
                        title={`On-Use Script: ${si.item.name}`}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* Selected Enemy Spawn Zone Editor */}
      {(() => {
        const zone = map.placements.find((p) => p.id === selectedSpawnId && p.kind === 'spawn_zone');
        if (!zone) return null;
        const updateZone = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === zone.id ? { ...p, ...patch } : p)),
          });
        };
        const poolIds = zone.enemyIds ?? (zone.refId ? [zone.refId] : []);
        return (
          <div className="card" style={{ borderColor: '#a855f7' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: '#d8b4fe', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Compass size={15} /> Enemy Spawn Zone at ({zone.x}, {zone.y})
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSpawnId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 8 }}>
              <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Count:
                <input type="number" min={1} max={10} style={{ width: 54, marginLeft: 4 }} value={zone.spawnCount ?? 2} onChange={(e) => updateZone({ spawnCount: Math.max(1, Number(e.target.value)) })} />
              </label>
              <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Radius:
                <input type="number" min={2} max={20} style={{ width: 54, marginLeft: 4 }} value={zone.spawnRadius ?? 6} onChange={(e) => updateZone({ spawnRadius: Math.max(2, Number(e.target.value)) })} />
              </label>
              <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Min Safe Dist from Player:
                <input type="number" min={2} max={15} style={{ width: 54, marginLeft: 4 }} value={zone.minPlayerDist ?? 5} onChange={(e) => updateZone({ minPlayerDist: Math.max(2, Number(e.target.value)) })} />
              </label>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {poolIds.map((eid, idx) => {
                const tmpl = enemies.find((e) => e.id === eid);
                return (
                  <span key={`${eid}-${idx}`} className="badge badge-crimson" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {tmpl?.name ?? eid}
                    <button
                      type="button"
                      onClick={() => updateZone({ enemyIds: poolIds.filter((_, i) => i !== idx) })}
                      style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
              {enemies.length > 0 && (
                <>
                  <select id={`zone-en-${zone.id}`} defaultValue={enemies[0].id} style={{ maxWidth: 180 }}>
                    {enemies.map((e) => (
                      <option key={e.id} value={e.id}>{e.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const sel = document.getElementById(`zone-en-${zone.id}`) as HTMLSelectElement | null;
                      const picked = sel?.value || enemies[0].id;
                      updateZone({ enemyIds: [...poolIds, picked] });
                    }}
                  >
                    + Add to Pool
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* Selected Savepoint Inspector */}
      {(() => {
        const sp = map.placements.find((p) => p.id === selectedSavepointId && p.kind === 'savepoint');
        if (!sp) return null;
        const updateSp = (patch: Partial<MapPlacement>) => {
          updateCurrentMap({
            ...map,
            placements: map.placements.map((p) => (p.id === sp.id ? { ...p, ...patch } : p)),
          });
        };
        return (
          <div className="card" style={{ borderColor: '#10b981' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0, color: '#34d399', display: 'flex', alignItems: 'center', gap: 6 }}>
                <BookmarkCheck size={15} /> Savepoint Node at ({sp.x}, {sp.y})
              </h4>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSavepointId(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Savepoint Name:
                <input
                  type="text"
                  style={{ marginLeft: 8, width: 240 }}
                  value={sp.label ?? 'Crystal Savepoint'}
                  onChange={(e) => updateSp({ label: e.target.value })}
                />
              </label>
              <label style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Message shown when resting/saving:
                <input
                  type="text"
                  style={{ marginLeft: 8, width: '100%', maxWidth: 420 }}
                  placeholder="A warm crystal hums softly. Save your progress (.vsp) before stepping away?"
                  value={sp.eventNarrative ?? ''}
                  onChange={(e) => updateSp({ eventNarrative: e.target.value })}
                />
              </label>
            </div>
          </div>
        );
      })()}

      {portalGraphOpen && (
        <WorldPortalGraphModal
          maps={maps}
          onSave={onChangeMaps}
          onClose={() => setPortalGraphOpen(false)}
        />
      )}
    </div>
  );
};
