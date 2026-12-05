import React, { useEffect, useRef, useState } from 'react';
import {
  Eraser,
  Grid,
  ImagePlus,
  Music,
  Paintbrush,
  PaintBucket,
  Pencil,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { MediaAsset, ScenarioRules } from '../types/scenario';
import { STARTER_SOUNDS, audioEngine } from '../engine/audioEngine';

interface MediaPoolManagerProps {
  mediaPool: MediaAsset[];
  rules?: ScenarioRules;
  onChange: (pool: MediaAsset[]) => void;
  onChangeRules?: (rules: ScenarioRules) => void;
}

const PALETTE = [
  '#1b4332', '#2d6a4f', '#52b788', '#2b3445',
  '#475569', '#94a3b8', '#78350f', '#b45309',
  '#d97706', '#facc15', '#1d4ed8', '#38bdf8',
  '#991b1b', '#ef4444', '#6b21a8', '#f8fafc',
];

export const MediaPoolManager: React.FC<MediaPoolManagerProps> = ({
  mediaPool,
  rules,
  onChange,
  onChangeRules,
}) => {
  const [gridSize, setGridSize] = useState<16 | 32>(16);
  const [pixels, setPixels] = useState<string[]>(() => Array(16 * 16).fill('#2b3445'));
  const [color, setColor] = useState<string>('#52b788');
  const [tool, setTool] = useState<'brush' | 'eraser' | 'bucket'>('brush');
  const [showGrid, setShowGrid] = useState(true);
  const [texName, setTexName] = useState('Custom Ground Tile');
  const [editingTexId, setEditingTexId] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [playingBgmId, setPlayingBgmId] = useState<string | null>(null);

  const texInputRef = useRef<HTMLInputElement>(null);
  const sfxInputRef = useRef<HTMLInputElement>(null);
  const musicInputRef = useRef<HTMLInputElement>(null);
  const replaceAudioInputRef = useRef<HTMLInputElement>(null);
  const [replacingAudioId, setReplacingAudioId] = useState<string | null>(null);

  useEffect(() => {
    audioEngine.setOverrides(rules?.audioOverrides);
  }, [rules?.audioOverrides]);

  useEffect(() => {
    const up = () => setIsDrawing(false);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  const changeGridSize = (nextSize: 16 | 32) => {
    setGridSize(nextSize);
    setPixels(Array(nextSize * nextSize).fill('#2b3445'));
  };

  const applyToolAt = (idx: number) => {
    if (idx < 0 || idx >= pixels.length) return;
    if (tool === 'brush') {
      setPixels((prev) => {
        if (prev[idx] === color) return prev;
        const copy = [...prev];
        copy[idx] = color;
        return copy;
      });
    } else if (tool === 'eraser') {
      setPixels((prev) => {
        if (prev[idx] === 'transparent') return prev;
        const copy = [...prev];
        copy[idx] = 'transparent';
        return copy;
      });
    } else if (tool === 'bucket') {
      setPixels((prev) => {
        const targetColor = prev[idx];
        if (targetColor === color) return prev;
        const copy = [...prev];
        const stack = [idx];
        const visited = new Set<number>();
        while (stack.length > 0) {
          const cur = stack.pop()!;
          if (visited.has(cur) || copy[cur] !== targetColor) continue;
          visited.add(cur);
          copy[cur] = color;
          const x = cur % gridSize;
          const y = Math.floor(cur / gridSize);
          if (x > 0) stack.push(cur - 1);
          if (x < gridSize - 1) stack.push(cur + 1);
          if (y > 0) stack.push(cur - gridSize);
          if (y < gridSize - 1) stack.push(cur + gridSize);
        }
        return copy;
      });
    }
  };

  const saveDrawnTexture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = gridSize;
    canvas.height = gridSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    for (let y = 0; y < gridSize; y++) {
      for (let x = 0; x < gridSize; x++) {
        const c = pixels[y * gridSize + x];
        if (c && c !== 'transparent') {
          ctx.fillStyle = c;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
    const dataUrl = canvas.toDataURL('image/png');
    if (editingTexId) {
      onChange(
        mediaPool.map((m) =>
          m.id === editingTexId
            ? { ...m, name: texName.trim() || m.name, mimeType: 'image/png', dataUrl }
            : m
        )
      );
      setEditingTexId(null);
      setTexName('Custom Ground Tile');
      return;
    }
    const asset: MediaAsset = {
      id: `tex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: texName.trim() || 'Drawn Texture',
      kind: 'texture',
      mimeType: 'image/png',
      dataUrl,
      createdAt: new Date().toISOString(),
    };
    onChange([...mediaPool, asset]);
  };

  const loadTextureForEdit = (asset: MediaAsset) => {
    const img = new Image();
    img.onload = () => {
      const targetSize: 16 | 32 = img.width >= 24 || img.height >= 24 ? 32 : 16;
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, targetSize, targetSize);
      const data = ctx.getImageData(0, 0, targetSize, targetSize).data;
      const nextPixels: string[] = [];
      const toHex = (n: number) => n.toString(16).padStart(2, '0');
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 16) {
          nextPixels.push('transparent');
        } else {
          nextPixels.push(`#${toHex(data[i])}${toHex(data[i + 1])}${toHex(data[i + 2])}`);
        }
      }
      setGridSize(targetSize);
      setPixels(nextPixels);
      setTexName(asset.name);
      setEditingTexId(asset.id);
    };
    img.src = asset.dataUrl;
  };

  const renameAsset = (id: string, nextName: string) => {
    onChange(mediaPool.map((m) => (m.id === id ? { ...m, name: nextName } : m)));
  };

  const handleFileUpload = (files: FileList | null, targetKind: 'texture' | 'sfx' | 'music') => {
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      if (targetKind === 'texture' && !file.type.startsWith('image/')) return;
      if ((targetKind === 'sfx' || targetKind === 'music') && !file.type.startsWith('audio/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        const prefix = targetKind === 'texture' ? 'tex' : targetKind === 'sfx' ? 'sfx' : 'bgm';
        const asset: MediaAsset = {
          id: `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          name: file.name.replace(/\.[^.]+$/, ''),
          kind: targetKind,
          mimeType: file.type,
          dataUrl: reader.result,
          createdAt: new Date().toISOString(),
        };
        onChange([...mediaPool, asset]);
      };
      reader.readAsDataURL(file);
    });
  };

  const handleReplaceAudio = (files: FileList | null) => {
    if (!files || files.length === 0 || !replacingAudioId) return;
    const file = files[0];
    if (!file.type.startsWith('audio/')) return;
    const targetId = replacingAudioId;
    setReplacingAudioId(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      onChange(
        mediaPool.map((m) =>
          m.id === targetId
            ? {
                ...m,
                mimeType: file.type,
                dataUrl: reader.result as string,
              }
            : m
        )
      );
    };
    reader.readAsDataURL(file);
  };

  const textures = mediaPool.filter((a) => a.kind === 'texture');
  const sfxList = mediaPool.filter((a) => a.kind === 'sfx' || a.kind === 'audio');
  const musicList = mediaPool.filter((a) => a.kind === 'music' || a.kind === 'audio');
  const allAudioList = mediaPool.filter((a) => a.kind === 'sfx' || a.kind === 'music' || a.kind === 'audio');
  const starterBgms = STARTER_SOUNDS.filter((s) => s.kind === 'bgm');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Row: Pixel Art Texture Painter + Upload */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--gold)' }}>
              <Paintbrush size={15} /> Draw Tile Texture
            </strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${gridSize === 16 ? 'btn-primary' : ''}`}
                onClick={() => changeGridSize(16)}
              >
                16×16
              </button>
              <button
                type="button"
                className={`btn btn-sm ${gridSize === 32 ? 'btn-primary' : ''}`}
                onClick={() => changeGridSize(32)}
              >
                32×32
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            <button type="button" className={`btn btn-sm ${tool === 'brush' ? 'btn-primary' : ''}`} onClick={() => setTool('brush')}>
              <Paintbrush size={12} /> Brush
            </button>
            <button type="button" className={`btn btn-sm ${tool === 'bucket' ? 'btn-primary' : ''}`} onClick={() => setTool('bucket')}>
              <PaintBucket size={12} /> Fill
            </button>
            <button type="button" className={`btn btn-sm ${tool === 'eraser' ? 'btn-primary' : ''}`} onClick={() => setTool('eraser')}>
              <Eraser size={12} /> Eraser
            </button>
            <button type="button" className={`btn btn-sm ${showGrid ? 'btn-primary' : ''}`} onClick={() => setShowGrid((g) => !g)}>
              <Grid size={12} /> Grid
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => setPixels(Array(gridSize * gridSize).fill('#2b3445'))}>
              Clear
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setColor(c);
                  if (tool === 'eraser') setTool('brush');
                }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 4,
                  background: c,
                  border: color === c ? '2px solid #fff' : '1px solid rgba(255,255,255,0.25)',
                  cursor: 'pointer',
                }}
              />
            ))}
            <input
              type="color"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                if (tool === 'eraser') setTool('brush');
              }}
              title="Custom Color"
              style={{ width: 28, height: 24, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${gridSize}, 1fr)`,
              width: 256,
              height: 256,
              border: '1px solid var(--border)',
              background: '#0b0f14',
              userSelect: 'none',
              touchAction: 'none',
              marginBottom: 10,
            }}
          >
            {pixels.map((px, idx) => (
              <div
                key={idx}
                onPointerDown={(e) => {
                  e.preventDefault();
                  setIsDrawing(true);
                  applyToolAt(idx);
                }}
                onPointerEnter={() => {
                  if (isDrawing && tool !== 'bucket') applyToolAt(idx);
                }}
                style={{
                  background: px === 'transparent' ? 'transparent' : px,
                  borderRight: showGrid ? '1px solid rgba(255,255,255,0.06)' : 'none',
                  borderBottom: showGrid ? '1px solid rgba(255,255,255,0.06)' : 'none',
                  cursor: 'crosshair',
                }}
              />
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              style={{ flex: 1, minWidth: 140 }}
              value={texName}
              onChange={(e) => setTexName(e.target.value)}
              placeholder="Texture name..."
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={saveDrawnTexture}>
              <ImagePlus size={13} /> {editingTexId ? 'Update Texture' : 'Save to Pool'}
            </button>
            {editingTexId && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setEditingTexId(null);
                  setTexName('Custom Ground Tile');
                }}
              >
                Cancel Edit
              </button>
            )}
          </div>
        </div>

        {/* Upload + Media Pool Textures & Separate SFX / Music */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--cyan)' }}>
              <Upload size={15} /> Media Pool (Textures, SFX &amp; Music)
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                ref={texInputRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleFileUpload(e.target.files, 'texture');
                  e.target.value = '';
                }}
              />
              <input
                ref={sfxInputRef}
                type="file"
                accept="audio/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleFileUpload(e.target.files, 'sfx');
                  e.target.value = '';
                }}
              />
              <input
                ref={musicInputRef}
                type="file"
                accept="audio/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleFileUpload(e.target.files, 'music');
                  e.target.value = '';
                }}
              />
              <input
                ref={replaceAudioInputRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleReplaceAudio(e.target.files);
                  e.target.value = '';
                }}
              />
              <button type="button" className="btn btn-sm" onClick={() => texInputRef.current?.click()}>
                <Upload size={12} /> + Texture
              </button>
              <button type="button" className="btn btn-sm" onClick={() => sfxInputRef.current?.click()}>
                <Volume2 size={12} color="var(--cyan)" /> + SFX
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => musicInputRef.current?.click()}>
                <Music size={12} /> + Music
              </button>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--muted)' }}>
            Rename or edit textures anytime, upload SFX &amp; Music separately, and replace audio files without breaking references.
          </p>

          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6 }}>Textures ({textures.length})</div>
            {textures.length === 0 ? (
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No custom textures yet — draw one on the left or upload an image!</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: 8 }}>
                {textures.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      padding: 6,
                      borderRadius: 8,
                      background: editingTexId === t.id ? 'rgba(250, 204, 21, 0.12)' : 'var(--surface-2)',
                      border: `1px solid ${editingTexId === t.id ? 'var(--gold)' : 'var(--border)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <img
                      src={t.dataUrl}
                      alt={t.name}
                      style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 4, imageRendering: 'pixelated' }}
                    />
                    <input
                      type="text"
                      value={t.name}
                      onChange={(e) => renameAsset(t.id, e.target.value)}
                      style={{ width: '100%', fontSize: '0.72rem', padding: '2px 5px', textAlign: 'center' }}
                      title="Rename texture"
                    />
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '2px 6px', fontSize: '0.68rem' }}
                        onClick={() => loadTextureForEdit(t)}
                        title="Edit pixels in painter"
                      >
                        <Pencil size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ padding: '2px 6px', fontSize: '0.68rem' }}
                        onClick={() => {
                          if (editingTexId === t.id) setEditingTexId(null);
                          onChange(mediaPool.filter((m) => m.id !== t.id));
                        }}
                        title="Delete texture"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Separate SFX & Music Lists */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 10 }}>
            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6, color: 'var(--cyan)' }}>
                Sound Effects / SFX ({sfxList.length})
              </div>
              {sfxList.length === 0 ? (
                <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No custom SFX uploaded yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {sfxList.map((a) => (
                    <div
                      key={a.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 8px',
                        borderRadius: 6,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <input
                        type="text"
                        value={a.name}
                        onChange={(e) => renameAsset(a.id, e.target.value)}
                        style={{ flex: 1, minWidth: 90, fontSize: '0.76rem', padding: '2px 6px' }}
                      />
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" className="btn btn-sm" onClick={() => audioEngine.playSound(a.id, mediaPool)}>
                          <Play size={11} /> Test
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setReplacingAudioId(a.id);
                            replaceAudioInputRef.current?.click();
                          }}
                          title="Replace audio file"
                        >
                          <RefreshCw size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => onChange(mediaPool.filter((m) => m.id !== a.id))}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6, color: '#d8b4fe' }}>
                Music / BGM Tracks ({musicList.length})
              </div>
              {musicList.length === 0 ? (
                <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No custom music uploaded yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {musicList.map((a) => (
                    <div
                      key={a.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 8px',
                        borderRadius: 6,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <input
                        type="text"
                        value={a.name}
                        onChange={(e) => renameAsset(a.id, e.target.value)}
                        style={{ flex: 1, minWidth: 90, fontSize: '0.76rem', padding: '2px 6px' }}
                      />
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            if (playingBgmId === a.id) {
                              audioEngine.stopBgm();
                              setPlayingBgmId(null);
                            } else {
                              audioEngine.startBgm(a.id, mediaPool);
                              setPlayingBgmId(a.id);
                            }
                          }}
                        >
                          {playingBgmId === a.id ? <Square size={11} /> : <Play size={11} />}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setReplacingAudioId(a.id);
                            replaceAudioInputRef.current?.click();
                          }}
                          title="Replace audio file"
                        >
                          <RefreshCw size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => onChange(mediaPool.filter((m) => m.id !== a.id))}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Base Scenario Music (Explore, Battle Normal, Advantage, Disadvantage, Boss) */}
      {rules && onChangeRules && (
        <div className="card">
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--gold)', marginBottom: 10 }}>
            <Music size={15} /> Base Scenario Music (Defaults — Maps &amp; Enemy Nodes can override per-place)
          </strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            {[
              { key: 'exploreBgmId' as const, label: 'Base Explore Music', fallback: 'bgm_dungeon' },
              { key: 'battleBgmId' as const, label: 'Normal Battle Music', fallback: 'bgm_battle' },
              { key: 'advantageBgmId' as const, label: 'Advantage / Ambush Music', fallback: 'bgm_advantage' },
              { key: 'disadvantageBgmId' as const, label: 'Disadvantage / Caught Music', fallback: 'bgm_disadvantage' },
              { key: 'bossBgmId' as const, label: 'Boss Battle Music', fallback: 'bgm_boss' },
            ].map((slot) => (
              <label key={slot.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
                <span style={{ color: 'var(--muted)' }}>{slot.label}</span>
                <select
                  value={rules[slot.key] ?? ''}
                  onChange={(e) => onChangeRules({ ...rules, [slot.key]: e.target.value || undefined })}
                >
                  <option value="">Default ({slot.fallback})</option>
                  {starterBgms.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  {musicList.map((m) => (
                    <option key={m.id} value={m.id}>
                      [Custom] {m.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Starter Default Sounds */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#86efac' }}>
            <Volume2 size={15} /> Starter Default Sounds (Built-in Synth SFX &amp; BGM)
          </strong>
          {playingBgmId && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                audioEngine.stopBgm();
                setPlayingBgmId(null);
              }}
            >
              <Square size={11} /> Stop BGM
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
          {STARTER_SOUNDS.map((s) => (
            <div
              key={s.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '6px 10px',
                borderRadius: 8,
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
              }}
            >
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                  {s.name}{' '}
                  <span className={`badge ${s.kind === 'bgm' ? 'badge-purple' : 'badge-cyan'}`} style={{ fontSize: '0.62rem' }}>
                    {s.kind.toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>
                  <code>{s.id}</code> • {s.description}
                </div>
                {rules && onChangeRules && (
                  <select
                    value={rules.audioOverrides?.[s.id] ?? ''}
                    onChange={(e) => {
                      const next = { ...(rules.audioOverrides ?? {}) };
                      if (e.target.value) next[s.id] = e.target.value;
                      else delete next[s.id];
                      onChangeRules({ ...rules, audioOverrides: next });
                    }}
                    style={{ marginTop: 4, fontSize: '0.7rem', padding: '2px 5px', width: '100%' }}
                    title="Override this default sound slot with a custom audio asset"
                  >
                    <option value="">Built-in Synth</option>
                    {allAudioList.map((a) => (
                      <option key={a.id} value={a.id}>
                        Override: {a.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (s.kind === 'bgm') {
                    if (playingBgmId === s.id) {
                      audioEngine.stopBgm();
                      setPlayingBgmId(null);
                    } else {
                      audioEngine.startBgm(s.id, mediaPool);
                      setPlayingBgmId(s.id);
                    }
                  } else {
                    audioEngine.playSound(s.id, mediaPool);
                  }
                }}
              >
                {s.kind === 'bgm' && playingBgmId === s.id ? <Square size={11} /> : <Play size={11} />}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
