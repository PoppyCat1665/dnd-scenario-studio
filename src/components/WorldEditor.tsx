import React, { useMemo } from 'react';
import { marked } from 'marked';
import type { ScenarioMeta } from '../types/scenario';

interface WorldEditorProps {
  meta: ScenarioMeta;
  worldMarkdown: string;
  onChangeMeta: (meta: ScenarioMeta) => void;
  onChangeWorld: (md: string) => void;
}

export const WorldEditor: React.FC<WorldEditorProps> = ({
  meta,
  worldMarkdown,
  onChangeMeta,
  onChangeWorld,
}) => {
  const html = useMemo(() => marked.parse(worldMarkdown || '') as string, [worldMarkdown]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <h3 style={{ margin: '0 0 10px 0' }}>Scenario Metadata (<code>scenario.json</code>)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 4 }}>Scenario Name</label>
            <input
              type="text"
              style={{ width: '100%' }}
              value={meta.name}
              onChange={(e) => onChangeMeta({ ...meta, name: e.target.value })}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 4 }}>Author</label>
            <input
              type="text"
              style={{ width: '100%' }}
              value={meta.author}
              onChange={(e) => onChangeMeta({ ...meta, author: e.target.value })}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 4 }}>Version</label>
            <input
              type="text"
              style={{ width: '100%' }}
              value={meta.version}
              onChange={(e) => onChangeMeta({ ...meta, version: e.target.value })}
            />
          </div>
        </div>
        <div style={{ marginTop: 10 }}>
          <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 4 }}>Summary</label>
          <input
            type="text"
            style={{ width: '100%' }}
            value={meta.summary}
            onChange={(e) => onChangeMeta({ ...meta, summary: e.target.value })}
          />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
        <div className="card">
          <h3 style={{ margin: '0 0 8px 0' }}>World Background (<code>world.md</code>)</h3>
          <textarea
            rows={18}
            style={{ width: '100%', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '0.86rem' }}
            value={worldMarkdown}
            onChange={(e) => onChangeWorld(e.target.value)}
          />
        </div>
        <div className="card">
          <h3 style={{ margin: '0 0 8px 0' }}>Live Lore Preview</h3>
          <div
            className="markdown-preview"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
    </div>
  );
};
