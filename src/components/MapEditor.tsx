import React, { useState } from 'react';
import { Eraser, Map as MapIcon, Package, Shield, Skull } from 'lucide-react';
import type {
  Character,
  Chest,
  Enemy,
  MapPlacement,
  ScenarioMap,
  TerrainType,
} from '../types/scenario';

interface MapEditorProps {
  map: ScenarioMap;
  characters: Character[];
  enemies: Enemy[];
  chests: Chest[];
  onChange: (map: ScenarioMap) => void;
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

export const TERRAIN_COLORS: Record<TerrainType, string> = Object.fromEntries(
  TERRAIN_META.map((t) => [t.type, t.color])
) as Record<TerrainType, string>;

type BrushMode =
  | { kind: 'terrain'; terrain: TerrainType }
  | { kind: 'place'; placementKind: 'hero' | 'enemy' | 'chest'; refId: string; label: string }
  | { kind: 'erase_token' };

export const MapEditor: React.FC<MapEditorProps> = ({
  map,
  characters,
  enemies,
  chests,
  onChange,
}) => {
  const [brush, setBrush] = useState<BrushMode>({ kind: 'terrain', terrain: 'stone' });
  const [painting, setPainting] = useState(false);

  const applyAt = (x: number, y: number) => {
    const idx = y * map.width + x;
    if (brush.kind === 'terrain') {
      if (map.tiles[idx] === brush.terrain) return;
      const nextTiles = [...map.tiles];
      nextTiles[idx] = brush.terrain;
      onChange({ ...map, tiles: nextTiles });
      return;
    }

    if (brush.kind === 'erase_token') {
      const filtered = map.placements.filter((p) => !(p.x === x && p.y === y));
      if (filtered.length !== map.placements.length) {
        onChange({ ...map, placements: filtered });
      }
      return;
    }

    // Place token (replace any existing token at same cell)
    const withoutCell = map.placements.filter((p) => !(p.x === x && p.y === y));
    const nextPlacement: MapPlacement = {
      id: `plc_${Date.now().toString(36)}_${x}_${y}`,
      kind: brush.placementKind,
      refId: brush.refId,
      x,
      y,
      label: brush.label,
    };
    onChange({ ...map, placements: [...withoutCell, nextPlacement] });
  };

  const resizeMap = (newW: number, newH: number) => {
    const w = Math.max(6, Math.min(20, newW));
    const h = Math.max(6, Math.min(16, newH));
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
    onChange({ ...map, width: w, height: h, tiles, placements });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} onMouseUp={() => setPainting(false)}>
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <MapIcon size={17} color="var(--gold)" />
          <input
            value={map.name}
            onChange={(e) => onChange({ ...map, name: e.target.value })}
            placeholder="Map Name"
            style={{ fontWeight: 600 }}
          />
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            W:
            <input
              type="number"
              min={6}
              max={20}
              style={{ width: 52, marginLeft: 4 }}
              value={map.width}
              onChange={(e) => resizeMap(Number(e.target.value), map.height)}
            />
          </label>
          <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            H:
            <input
              type="number"
              min={6}
              max={16}
              style={{ width: 52, marginLeft: 4 }}
              value={map.height}
              onChange={(e) => resizeMap(map.width, Number(e.target.value))}
            />
          </label>
        </div>
        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
          Click or drag to paint terrain, or select a Hero/Enemy/Chest token to place.
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '250px 1fr', gap: 14 }}>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
          </div>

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
            {enemies.map((en) => {
              const active = brush.kind === 'place' && brush.refId === en.id;
              return (
                <button
                  key={en.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setBrush({ kind: 'place', placementKind: 'enemy', refId: en.id, label: en.name })
                  }
                >
                  <Skull size={12} color="var(--crimson)" /> {en.name}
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
            <button
              type="button"
              className={`btn btn-sm ${brush.kind === 'erase_token' ? 'btn-danger' : ''}`}
              onClick={() => setBrush({ kind: 'erase_token' })}
            >
              <Eraser size={12} /> Erase Token
            </button>
          </div>
        </div>

        <div className="card" style={{ overflowX: 'auto' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${map.width}, 42px)`,
              gap: 2,
              userSelect: 'none',
            }}
          >
            {map.tiles.map((tile, idx) => {
              const x = idx % map.width;
              const y = Math.floor(idx / map.width);
              const token = map.placements.find((p) => p.x === x && p.y === y);

              return (
                <div
                  key={`${x}_${y}`}
                  onMouseDown={() => {
                    setPainting(true);
                    applyAt(x, y);
                  }}
                  onMouseEnter={() => {
                    if (painting && brush.kind === 'terrain') applyAt(x, y);
                  }}
                  title={`(${x},${y}) ${tile}${token ? ` • ${token.label ?? token.kind}` : ''}`}
                  style={{
                    width: 42,
                    height: 42,
                    background: TERRAIN_COLORS[tile],
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 4,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'crosshair',
                    position: 'relative',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                  }}
                >
                  {tile === 'trap' && !token && (
                    <span style={{ color: '#e9d5ff' }}>⚠</span>
                  )}
                  {tile === 'door' && !token && (
                    <span style={{ color: '#fef08a' }}>🚪</span>
                  )}
                  {token && (
                    <span
                      style={{
                        padding: '2px 4px',
                        borderRadius: 4,
                        background:
                          token.kind === 'hero'
                            ? '#059669'
                            : token.kind === 'enemy'
                            ? '#dc2626'
                            : '#ca8a04',
                        color: '#fff',
                        maxWidth: 38,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {(token.label ?? token.kind).slice(0, 4)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
