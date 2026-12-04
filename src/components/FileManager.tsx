import React, { useRef } from 'react';
import {
  BookOpen,
  CopyPlus,
  Download,
  FilePlus2,
  FolderOpen,
  History,
  Play,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import type { Scenario } from '../types/scenario';
import { APP_VERSION } from '../data/changelog';

interface FileManagerProps {
  scenarios: Scenario[];
  activeScenarioId: string;
  onSelectStudio: (scenario: Scenario) => void;
  onStartPlay: (scenario: Scenario) => void;
  onCreateBlank: () => void;
  onCreateFromStarter: () => void;
  onImportZip: (file: File) => void;
  onImportFolder: (files: FileList) => void;
  onExportZip: (scenario: Scenario) => void;
  onImportVsp?: (file: File) => void;
  onDelete: (id: string) => void;
  onOpenChangelog: () => void;
  onOpenDocs: () => void;
}

export const FileManager: React.FC<FileManagerProps> = ({
  scenarios,
  activeScenarioId,
  onSelectStudio,
  onStartPlay,
  onCreateBlank,
  onCreateFromStarter,
  onImportZip,
  onImportFolder,
  onExportZip,
  onImportVsp,
  onDelete,
  onOpenChangelog,
  onOpenDocs,
}) => {
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const vspRef = useRef<HTMLInputElement>(null);

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: '18px 14px', display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Hero Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, #1b1528 0%, #161b22 60%, #1f1a10 100%)',
          border: '1px solid rgba(234, 179, 8, 0.35)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          padding: 18,
          overflow: 'hidden',
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <span className="badge badge-gold">VoyageScript</span>
            <span className="badge badge-purple">Scenario File Manager</span>
            <button type="button" className="btn btn-sm" onClick={onOpenChangelog} title="View Update Log">
              <History size={13} color="var(--gold)" /> {APP_VERSION}
            </button>
            <button type="button" className="btn btn-sm" onClick={onOpenDocs} title="Scripting Documentation">
              <BookOpen size={13} color="var(--cyan)" /> Docs
            </button>
            {APP_VERSION.includes('-dev') && (
              <a
                href={`./downloads/voyagescript-${APP_VERSION}.zip`}
                download
                className="btn btn-sm btn-primary"
                style={{ textDecoration: 'none' }}
                title="Download full project source ZIP for this dev version"
              >
                <Download size={13} /> Project ZIP ({APP_VERSION})
              </a>
            )}
          </div>
          <h1 style={{ margin: '0 0 6px 0', fontSize: 'clamp(1.25rem, 4vw, 1.55rem)' }}>Your VoyageScript Scenarios</h1>
          <div style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
            Create a blank scenario template, import a <code>.vss</code> / <code>.json</code> scenario or folder, edit in Studio, or resume a <code>.vsp</code> save.
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <input
            ref={zipRef}
            type="file"
            accept=".vss,.json,.zip"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportZip(f);
              e.target.value = '';
            }}
          />
          <input
            ref={folderRef}
            type="file"
            webkitdirectory=""
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onImportFolder(e.target.files);
              }
              e.target.value = '';
            }}
          />
          {onImportVsp && (
            <input
              ref={vspRef}
              type="file"
              accept=".vsp"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportVsp(f);
                e.target.value = '';
              }}
            />
          )}

          <button type="button" className="btn btn-primary" onClick={onCreateBlank}>
            <FilePlus2 size={15} /> New Blank Template
          </button>
          <button type="button" className="btn" onClick={onCreateFromStarter}>
            <CopyPlus size={15} /> New from Starter
          </button>
          <button type="button" className="btn" onClick={() => folderRef.current?.click()}>
            <FolderOpen size={15} /> Import Folder
          </button>
          <button type="button" className="btn" onClick={() => zipRef.current?.click()}>
            <Upload size={15} /> Import .vss / .json
          </button>
          {onImportVsp && (
            <button type="button" className="btn" onClick={() => vspRef.current?.click()} title="Resume from a .vsp VoyageScript Save file">
              <Upload size={15} color="var(--emerald)" /> Load Save (.vsp)
            </button>
          )}
        </div>
      </div>

      {/* Scenarios Grid */}
      {scenarios.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>
          <Sparkles size={28} color="var(--gold)" style={{ marginBottom: 8 }} />
          <div>No scenarios saved yet. Click <strong>New Blank Template</strong> or <strong>New from Starter</strong> above!</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 14 }}>
          {scenarios.map((scn) => {
            const areaCount = scn.maps?.length ?? (scn.map ? 1 : 0);
            const isActive = scn.meta.id === activeScenarioId;

            return (
              <div
                key={scn.meta.id}
                className="card"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 12,
                  borderColor: isActive ? 'rgba(234, 179, 8, 0.55)' : undefined,
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--gold)' }}>{scn.meta.name}</h3>
                    <span className="badge">v{scn.meta.version}</span>
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: 2 }}>
                    by {scn.meta.author}
                  </div>
                  <p style={{ fontSize: '0.84rem', color: '#d0d7de', margin: '8px 0' }}>
                    {scn.meta.summary || 'No summary provided.'}
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <span className="badge badge-emerald">{scn.characters.length} Heroes</span>
                    <span className="badge badge-crimson">{scn.enemies.length} Enemies</span>
                    <span className="badge badge-purple">{areaCount} Map Area(s)</span>
                    <span className="badge badge-cyan">{scn.chests.length} Chests</span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onStartPlay(scn)}>
                    <Play size={13} /> Start
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => onSelectStudio(scn)}>
                    <Wrench size={13} /> Edit in Studio
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => onExportZip(scn)} title="Export VoyageScript Scenario (.vss)">
                    <Download size={13} /> .vss
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onDelete(scn.meta.id)}
                    title="Delete Scenario"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
