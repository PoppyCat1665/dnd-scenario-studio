import React, { useMemo, useState } from 'react';
import { BookOpen, Check, Copy, Search, X } from 'lucide-react';
import { API_CATEGORIES, API_DOCS, type ApiEntry } from '../data/apiDocs';

interface ScriptingDocsModalProps {
  onClose: () => void;
}

export const ScriptingDocsModal: React.FC<ScriptingDocsModalProps> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(API_DOCS[0].id);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return API_DOCS;
    return API_DOCS.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        d.signature.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
    );
  }, [query]);

  const activeEntry: ApiEntry =
    filtered.find((d) => d.id === selectedId) ?? filtered[0] ?? API_DOCS[0];

  const handleCopy = (code: string, idx: number) => {
    navigator.clipboard?.writeText(code);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1200);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.82)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 95,
        padding: 18,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          maxWidth: 980,
          width: '100%',
          height: '84vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          borderColor: 'var(--cyan)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div
          style={{
            padding: '12px 18px',
            background: '#161b22',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BookOpen size={18} color="var(--cyan)" />
            <h3 style={{ margin: 0 }}>Creator Scripting API Reference</h3>
            <span className="badge badge-cyan">{API_DOCS.length} APIs</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        {/* 2-Pane Roblox-Style Body */}
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', flex: 1, minHeight: 0 }}>
          {/* Left Sidebar: Search + Categorized Tree */}
          <aside
            style={{
              borderRight: '1px solid var(--border)',
              background: '#11161d',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              overflowY: 'auto',
            }}
          >
            <div style={{ position: 'relative' }}>
              <Search size={14} color="var(--muted)" style={{ position: 'absolute', left: 9, top: 9 }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search API..."
                style={{ width: '100%', paddingLeft: 28, fontSize: '0.82rem' }}
              />
            </div>

            {API_CATEGORIES.map((cat) => {
              const items = filtered.filter((d) => d.category === cat);
              if (items.length === 0) return null;
              return (
                <div key={cat}>
                  <div
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      color: 'var(--muted)',
                      margin: '6px 0 4px 4px',
                      letterSpacing: '0.04em',
                    }}
                  >
                    {cat}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {items.map((item) => {
                      const active = item.id === activeEntry.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          style={{
                            textAlign: 'left',
                            padding: '6px 10px',
                            borderRadius: 6,
                            border: 'none',
                            cursor: 'pointer',
                            fontSize: '0.82rem',
                            fontWeight: active ? 700 : 500,
                            background: active ? 'var(--cyan-soft)' : 'transparent',
                            color: active ? 'var(--cyan)' : 'var(--text)',
                          }}
                        >
                          {item.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Right Detail Pane */}
          <main style={{ padding: 22, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <span className="badge badge-purple" style={{ marginBottom: 6 }}>
                {activeEntry.category}
              </span>
              <h2 style={{ margin: '4px 0 8px 0', color: 'var(--gold)' }}>{activeEntry.name}</h2>
              <p style={{ margin: 0, color: '#d0d7de', fontSize: '0.92rem' }}>{activeEntry.summary}</p>
            </div>

            <div>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                Signature
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  fontFamily: 'ui-monospace, Consolas, monospace',
                  fontSize: '0.84rem',
                  color: '#7dd3fc',
                  overflowX: 'auto',
                }}
              >
                {activeEntry.signature}
              </pre>
            </div>

            {activeEntry.params && activeEntry.params.length > 0 && (
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                  Parameters
                </div>
                <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ background: 'var(--surface-2)', textAlign: 'left' }}>
                        <th style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)' }}>Name</th>
                        <th style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)' }}>Type</th>
                        <th style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)' }}>Description</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeEntry.params.map((p) => (
                        <tr key={p.name}>
                          <td style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)', fontFamily: 'ui-monospace, Consolas, monospace', color: 'var(--gold)' }}>
                            {p.name}
                          </td>
                          <td style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)', fontFamily: 'ui-monospace, Consolas, monospace', color: '#d8b4fe' }}>
                            {p.type}
                          </td>
                          <td style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)', color: '#d0d7de' }}>
                            {p.description}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeEntry.returns && (
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 4 }}>
                  Returns
                </div>
                <code style={{ fontSize: '0.84rem', color: 'var(--emerald)' }}>{activeEntry.returns}</code>
              </div>
            )}

            <div>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                Code Examples
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {activeEntry.examples.map((ex, i) => (
                  <div key={i} style={{ position: 'relative' }}>
                    <pre
                      style={{
                        margin: 0,
                        padding: '10px 44px 10px 12px',
                        borderRadius: 8,
                        background: 'var(--bg)',
                        border: '1px solid var(--border)',
                        fontFamily: 'ui-monospace, Consolas, monospace',
                        fontSize: '0.82rem',
                        color: '#e6edf3',
                        overflowX: 'auto',
                      }}
                    >
                      {ex}
                    </pre>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleCopy(ex, i)}
                      style={{ position: 'absolute', right: 8, top: 8 }}
                      title="Copy example"
                    >
                      {copiedIdx === i ? <Check size={12} color="var(--emerald)" /> : <Copy size={12} />}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};
