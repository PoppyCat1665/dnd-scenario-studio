import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Grid, ImagePlus, Music, Paintbrush, PaintBucket, Play, Square, Trash2, Upload, Volume2 } from 'lucide-react';
import type { MediaAsset } from '../types/scenario';
import { STARTER_SOUNDS, audioEngine } from '../engine/audioEngine';

interface MediaPoolManagerProps {
  mediaPool: MediaAsset[];
  onChange: (pool: MediaAsset[]) => void;
}

const PALETTE = [
  '#1b4332', '#2d6a4f', '#52b788', '#2b3445',
  '#475569', '#94a3b8', '#78350f', '#b45309',
  '#d97706', '#facc15', '#1d4ed8', '#38bdf8',
  '#991b1b', '#ef4444', '#6b21a8', '#f8fafc',
];

export const MediaPoolManager: React.FC<MediaPoolManagerProps> = ({ mediaPool, onChange }) => {
  const [gridSize, setGridSize] = useState<16 | 32>(16);
  const [pixels, setPixels] = useState<string[]>(() => Array(16 * 16).fill('#2b3445'));
  const [color, setColor] = useState<string>('#52b788');
  const [tool, setTool] = useState<'brush' | 'eraser' | 'bucket'>('brush');
  const [showGrid, setShowGrid] = useState(true);
  const [texName, setTexName] = useState('Custom Ground Tile');
  const [isDrawing, setIsDrawing] = useState(false);
  const [playingBgmId, setPlayingBgmId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleFileUpload = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      const isImg = file.type.startsWith('image/');
      const isAud = file.type.startsWith('audio/');
      if (!isImg && !isAud) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        const asset: MediaAsset = {
          id: `${isImg ? 'tex' : 'aud'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          name: file.name.replace(/\.[^.]+$/, ''),
          kind: isImg ? 'texture' : 'audio',
          mimeType: file.type,
          dataUrl: reader.result,
          createdAt: new Date().toISOString(),
        };
        onChange([...mediaPool, asset]);
      };
      reader.readAsDataURL(file);
    });
  };

  const textures = mediaPool.filter((a) => a.kind === 'texture');
  const audios = mediaPool.filter((a) => a.kind === 'audio');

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

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              style={{ flex: 1 }}
              value={texName}
              onChange={(e) => setTexName(e.target.value)}
              placeholder="Texture name..."
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={saveDrawnTexture}>
              <ImagePlus size={13} /> Save to Pool
            </button>
          </div>
        </div>

        {/* Upload + Media Pool Textures */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--cyan)' }}>
              <Upload size={15} /> Media Pool (Textures &amp; Audio)
            </strong>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,audio/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                handleFileUpload(e.target.files);
                e.target.value = '';
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} /> Upload Image / Audio
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--muted)' }}>
            Upload PNG/JPG/WebP textures or MP3/WAV/OGG music &amp; SFX. All Media Pool assets are saved directly inside your Scenario ZIP/JSON!
          </p>

          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6 }}>Textures ({textures.length})</div>
            {textures.length === 0 ? (
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No custom textures yet — draw one on the left or upload an image!</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8 }}>
                {textures.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      padding: 6,
                      borderRadius: 8,
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <img
                      src={t.dataUrl}
                      alt={t.name}
                      style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 4, imageRendering: 'pixelated' }}
                    />
                    <span style={{ fontSize: '0.72rem', fontWeight: 600, textAlign: 'center', wordBreak: 'break-word' }}>{t.name}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      style={{ padding: '2px 6px', fontSize: '0.68rem' }}
                      onClick={() => onChange(mediaPool.filter((m) => m.id !== t.id))}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6 }}>Uploaded Audio ({audios.length})</div>
            {audios.length === 0 ? (
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>No custom audio uploaded yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {audios.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>
                      <Music size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                      {a.name}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => audioEngine.playSound(a.id, mediaPool)}
                      >
                        <Play size={11} /> Test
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
