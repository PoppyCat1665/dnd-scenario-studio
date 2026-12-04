import React from 'react';
import { Download, History, X } from 'lucide-react';
import { APP_VERSION, CHANGELOG } from '../data/changelog';

interface ChangelogModalProps {
  onClose: () => void;
}

export const ChangelogModal: React.FC<ChangelogModalProps> = ({ onClose }) => {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 90,
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ maxWidth: 600, width: '100%', maxHeight: '82vh', overflowY: 'auto', borderColor: 'var(--gold)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={18} color="var(--gold)" />
            <h3 style={{ margin: 0 }}>Update Log</h3>
            <span className="badge badge-gold">{APP_VERSION}</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 14, padding: '6px 10px', borderRadius: 6, background: 'var(--surface-2)' }}>
          Versioning: <strong>v1.2.3</strong> → <strong>1</strong> = Major Update • <strong>2</strong> = Mini Update • <strong>3</strong> = Bug Fixes
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {CHANGELOG.map((entry) => (
            <div key={entry.version} className="card" style={{ background: 'var(--surface-2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className={`badge ${
                      entry.type === 'major'
                        ? 'badge-gold'
                        : entry.type === 'mini'
                        ? 'badge-cyan'
                        : 'badge-emerald'
                    }`}
                  >
                    {entry.version}
                  </span>
                  <strong>{entry.title}</strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {entry.downloadZip && (
                    <a
                      href={entry.downloadZip}
                      download
                      className="btn btn-sm btn-primary"
                      style={{ textDecoration: 'none' }}
                    >
                      <Download size={12} /> Project ZIP
                    </a>
                  )}
                  <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>{entry.date}</span>
                </div>
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.83rem', color: '#d0d7de' }}>
                {entry.highlights.map((h, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>{h}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
