import React, { useMemo, useRef, useState } from 'react';
import { Check, DoorOpen, X } from 'lucide-react';
import type { ScenarioMap } from '../types/scenario';

interface WorldPortalGraphModalProps {
  maps: ScenarioMap[];
  onSave: (maps: ScenarioMap[]) => void;
  onClose: () => void;
}

interface MapNodePos {
  mapId: string;
  x: number;
  y: number;
}

interface PortalWire {
  fromMapId: string;
  fromPortalId: string;
  toMapId: string;
  toPortalId?: string;
  toX: number;
  toY: number;
}

export const WorldPortalGraphModal: React.FC<WorldPortalGraphModalProps> = ({
  maps,
  onSave,
  onClose,
}) => {
  const [positions, setPositions] = useState<Record<string, MapNodePos>>(() => {
    const out: Record<string, MapNodePos> = {};
    maps.forEach((m, i) => {
      out[m.id] = {
        mapId: m.id,
        x: 60 + (i % 3) * 320,
        y: 80 + Math.floor(i / 3) * 260,
      };
    });
    return out;
  });

  const [wires, setWires] = useState<PortalWire[]>(() => {
    const initial: PortalWire[] = [];
    for (const m of maps) {
      for (const p of m.placements.filter((pl) => pl.kind === 'portal')) {
        if (!p.refId) continue;
        const targetMap = maps.find((tm) => tm.id === p.refId);
        if (!targetMap) continue;
        const targetPortal = targetMap.placements.find(
          (tp) => tp.kind === 'portal' && tp.x === p.targetX && tp.y === p.targetY
        );
        initial.push({
          fromMapId: m.id,
          fromPortalId: p.id,
          toMapId: targetMap.id,
          toPortalId: targetPortal?.id,
          toX: p.targetX ?? 1,
          toY: p.targetY ?? Math.floor(targetMap.height / 2),
        });
      }
    }
    return initial;
  });

  const [draggingMapId, setDraggingMapId] = useState<{ id: string; ox: number; oy: number } | null>(null);
  const [dragWire, setDragWire] = useState<{
    fromMapId: string;
    fromPortalId: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const portalIndexByMap = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    for (const m of maps) {
      out[m.id] = {};
      m.placements
        .filter((p) => p.kind === 'portal')
        .forEach((p, idx) => {
          out[m.id][p.id] = idx;
        });
    }
    return out;
  }, [maps]);

  const getPinXY = (mapId: string, portalId: string | undefined, side: 'in' | 'out') => {
    const pos = positions[mapId] ?? { x: 60, y: 80 };
    if (!portalId) {
      return { x: side === 'in' ? pos.x : pos.x + 250, y: pos.y + 24 };
    }
    const idx = portalIndexByMap[mapId]?.[portalId] ?? 0;
    return {
      x: side === 'in' ? pos.x : pos.x + 250,
      y: pos.y + 52 + idx * 34,
    };
  };

  const handleConnect = (toMapId: string, toPortalId?: string) => {
    if (!dragWire) return;
    if (dragWire.fromMapId === toMapId && dragWire.fromPortalId === toPortalId) {
      setDragWire(null);
      return;
    }
    const targetMap = maps.find((m) => m.id === toMapId);
    if (!targetMap) return;
    const targetPortal = toPortalId
      ? targetMap.placements.find((p) => p.id === toPortalId)
      : undefined;

    setWires((prev) => [
      ...prev.filter((w) => w.fromPortalId !== dragWire.fromPortalId),
      {
        fromMapId: dragWire.fromMapId,
        fromPortalId: dragWire.fromPortalId,
        toMapId,
        toPortalId,
        toX: targetPortal ? targetPortal.x : 1,
        toY: targetPortal ? targetPortal.y : Math.floor(targetMap.height / 2),
      },
    ]);
    setDragWire(null);
  };

  const handleApply = () => {
    const updatedMaps = maps.map((m) => ({
      ...m,
      placements: m.placements.map((p) => {
        if (p.kind !== 'portal') return p;
        const w = wires.find((wire) => wire.fromPortalId === p.id);
        if (!w) {
          return { ...p, refId: '', targetX: undefined, targetY: undefined };
        }
        return {
          ...p,
          refId: w.toMapId,
          targetX: w.toX,
          targetY: w.toY,
        };
      }),
    }));
    onSave(updatedMaps);
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(5, 8, 12, 0.94)',
        zIndex: 85,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          padding: '10px 18px',
          background: '#161b22',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <DoorOpen size={18} color="var(--cyan)" />
          <strong>World Portal Graph</strong>
          <span className="badge badge-cyan">
            Drag from a Portal ● OUT pin to another Map or Portal ● IN pin (click wire to unlink)
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleApply}>
            <Check size={14} /> Apply &amp; Close
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Cancel
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        onMouseMove={(e) => {
          if (!canvasRef.current) return;
          const rect = canvasRef.current.getBoundingClientRect();
          const cx = e.clientX - rect.left + canvasRef.current.scrollLeft;
          const cy = e.clientY - rect.top + canvasRef.current.scrollTop;
          if (draggingMapId) {
            setPositions((prev) => ({
              ...prev,
              [draggingMapId.id]: {
                mapId: draggingMapId.id,
                x: Math.max(10, cx - draggingMapId.ox),
                y: Math.max(10, cy - draggingMapId.oy),
              },
            }));
          }
          if (dragWire) {
            setDragWire((prev) => (prev ? { ...prev, x2: cx, y2: cy } : null));
          }
        }}
        onMouseUp={() => {
          setDraggingMapId(null);
          setDragWire(null);
        }}
        style={{
          flex: 1,
          position: 'relative',
          overflow: 'auto',
          backgroundColor: '#0e1116',
          backgroundImage: 'radial-gradient(#2a313c 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        <svg
          style={{
            position: 'absolute',
            inset: 0,
            width: 2400,
            height: 1400,
            pointerEvents: 'none',
          }}
        >
          {wires.map((w) => {
            const p1 = getPinXY(w.fromMapId, w.fromPortalId, 'out');
            const p2 = getPinXY(w.toMapId, w.toPortalId, 'in');
            const dx = Math.max(60, Math.abs(p2.x - p1.x) * 0.5);
            const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
            return (
              <path
                key={w.fromPortalId}
                d={d}
                fill="none"
                stroke="#38bdf8"
                strokeWidth={2.5}
                style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                onClick={() => setWires((prev) => prev.filter((x) => x.fromPortalId !== w.fromPortalId))}
              />
            );
          })}
          {dragWire && (() => {
            const dx = Math.max(60, Math.abs(dragWire.x2 - dragWire.x1) * 0.5);
            const d = `M ${dragWire.x1} ${dragWire.y1} C ${dragWire.x1 + dx} ${dragWire.y1}, ${dragWire.x2 - dx} ${dragWire.y2}, ${dragWire.x2} ${dragWire.y2}`;
            return <path d={d} fill="none" stroke="#eab308" strokeWidth={2.5} strokeDasharray="6 4" />;
          })()}
        </svg>

        {maps.map((m) => {
          const pos = positions[m.id] ?? { x: 60, y: 80 };
          const portals = m.placements.filter((p) => p.kind === 'portal');

          return (
            <div
              key={m.id}
              style={{
                position: 'absolute',
                left: pos.x,
                top: pos.y,
                width: 250,
                background: '#1c2128',
                border: '1px solid #3d444d',
                borderRadius: 10,
                boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
                userSelect: 'none',
              }}
            >
              {/* Map Header (also serves as Map-level IN pin) */}
              <div
                onMouseDown={(e) => {
                  if (!canvasRef.current) return;
                  const rect = canvasRef.current.getBoundingClientRect();
                  setDraggingMapId({
                    id: m.id,
                    ox: e.clientX - rect.left - pos.x,
                    oy: e.clientY - rect.top - pos.y,
                  });
                }}
                style={{
                  padding: '8px 10px',
                  borderTopLeftRadius: 9,
                  borderTopRightRadius: 9,
                  background: '#0c4a6e',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'grab',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                }}
              >
                <button
                  type="button"
                  onMouseUp={(e) => {
                    e.stopPropagation();
                    handleConnect(m.id, undefined);
                  }}
                  title="Area Entry (Drop wire here)"
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    border: '2px solid #fff',
                    background: dragWire ? '#eab308' : '#0d1117',
                    cursor: 'crosshair',
                    padding: 0,
                  }}
                />
                <span>{m.name}</span>
              </div>

              {/* Portals List */}
              <div style={{ padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {portals.length === 0 ? (
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)', padding: '4px 2px' }}>
                    No portals placed on this map.
                  </div>
                ) : (
                  portals.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '4px 6px',
                        borderRadius: 6,
                        background: '#11161d',
                        fontSize: '0.78rem',
                      }}
                    >
                      <button
                        type="button"
                        onMouseUp={(e) => {
                          e.stopPropagation();
                          handleConnect(m.id, p.id);
                        }}
                        title="Portal IN (Drop wire here)"
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: '50%',
                          border: '2px solid #38bdf8',
                          background: dragWire ? '#eab308' : '#0d1117',
                          cursor: 'crosshair',
                          padding: 0,
                        }}
                      />
                      <span style={{ fontWeight: 600 }}>{p.label || 'Portal'}</span>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          const pin = getPinXY(m.id, p.id, 'out');
                          setDragWire({
                            fromMapId: m.id,
                            fromPortalId: p.id,
                            x1: pin.x,
                            y1: pin.y,
                            x2: pin.x,
                            y2: pin.y,
                          });
                        }}
                        title="Portal OUT (Drag to target)"
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: '50%',
                          border: '2px solid #eab308',
                          background: '#0d1117',
                          cursor: 'crosshair',
                          padding: 0,
                        }}
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
