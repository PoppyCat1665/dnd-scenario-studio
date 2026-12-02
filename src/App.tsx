import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Compass,
  Download,
  Flame,
  FolderOpen,
  Map as MapIcon,
  Package,
  Play,
  RotateCcw,
  Swords,
  Upload,
  Users,
} from 'lucide-react';
import type { AwardedItem, Scenario, SessionLogEntry } from './types/scenario';
import { STARTER_SCENARIO } from './data/starterScenario';
import { exportScenarioZip, importScenarioFolder, importScenarioZip } from './engine/scenarioIO';
import { PlayAdventure } from './components/PlayAdventure';
import { PlayerWindow } from './components/PlayerWindow';
import { MapEditor } from './components/MapEditor';
import { VariablesEditor } from './components/VariablesEditor';
import { WorldEditor } from './components/WorldEditor';
import { EntityCreator } from './components/EntityCreator';
import { ChestManager } from './components/ChestManager';
import { EncounterRunner } from './components/EncounterRunner';
import { DiceTray } from './components/DiceTray';

const STORAGE_KEY = 'dnd_scenario_studio_v5';

type ActiveTab = 'play' | 'map' | 'variables' | 'encounter' | 'creator' | 'chests' | 'world';

export function App() {
  const [scenario, setScenario] = useState<Scenario>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore corrupt storage
    }
    return STARTER_SCENARIO;
  });

  const [isPlayerMode, setIsPlayerMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'play';
  });
  const [tab, setTab] = useState<ActiveTab>('play');
  const [logs, setLogs] = useState<SessionLogEntry[]>([]);
  const [partyGold, setPartyGold] = useState(25);
  const [inventory, setInventory] = useState<AwardedItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(scenario));
    } catch {
      // ignore quota errors
    }
  }, [scenario]);

  const addLog = (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => {
    const now = new Date();
    const timestamp = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLogs((prev) => [
      { ...entry, id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, timestamp },
      ...prev.slice(0, 99),
    ]);
  };

  const handleAwardLoot = (gold: number, items: AwardedItem[]) => {
    setPartyGold((g) => g + gold);
    setInventory((prev) => {
      const next = [...prev];
      for (const awarded of items) {
        const existingIdx = next.findIndex((i) => i.item.id === awarded.item.id);
        if (existingIdx >= 0) {
          next[existingIdx] = {
            ...next[existingIdx],
            quantity: next[existingIdx].quantity + awarded.quantity,
          };
        } else {
          next.push(awarded);
        }
      }
      return next;
    });
  };

  const handleConsumeItem = (itemId: string) => {
    setInventory((prev) =>
      prev
        .map((entry) =>
          entry.item.id === itemId ? { ...entry, quantity: entry.quantity - 1 } : entry
        )
        .filter((entry) => entry.quantity > 0)
    );
  };

  const handleImportZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const loaded = await importScenarioZip(file);
      setScenario(loaded);
      setStatusMsg(`Imported "${loaded.meta.name}" from ZIP.`);
      addLog({
        category: 'system',
        title: `Imported Scenario: ${loaded.meta.name}`,
        details: [
          `${loaded.characters.length} character(s), ${loaded.enemies.length} enemy(ies), ${loaded.chests.length} chest(s)`,
        ],
      });
    } catch (err) {
      setStatusMsg(`Failed to import ZIP: ${(err as Error).message}`);
    }
    e.target.value = '';
  };

  const handleImportFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const loaded = await importScenarioFolder(files);
      setScenario(loaded);
      setStatusMsg(`Imported "${loaded.meta.name}" from folder.`);
      addLog({
        category: 'system',
        title: `Imported Folder: ${loaded.meta.name}`,
        details: [
          `${loaded.characters.length} character(s), ${loaded.enemies.length} enemy(ies), ${loaded.chests.length} chest(s)`,
        ],
      });
    } catch (err) {
      setStatusMsg(`Failed to import folder: ${(err as Error).message}`);
    }
    e.target.value = '';
  };

  const handleReset = () => {
    setScenario(STARTER_SCENARIO);
    setStatusMsg('Reset to starter scenario "Shadow over Eldervale".');
  };

  const handleStartScenario = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(scenario));
    } catch {
      // ignore
    }
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'play');
    const win = window.open(url.toString(), '_blank');
    if (!win) {
      // Fallback if popup blocker prevents opening new window
      setIsPlayerMode(true);
    }
  };

  const handleExitPlayerMode = () => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('mode') === 'play') {
      url.searchParams.delete('mode');
      window.location.href = url.toString();
    } else {
      setIsPlayerMode(false);
    }
  };

  if (isPlayerMode) {
    return (
      <PlayerWindow
        scenario={scenario}
        partyGold={partyGold}
        inventory={inventory}
        logs={logs}
        onAwardLoot={handleAwardLoot}
        onConsumeItem={handleConsumeItem}
        onLog={addLog}
        onClearLogs={() => setLogs([])}
        onExitToStudio={handleExitPlayerMode}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge badge-gold">D&amp;D Scenario Studio</span>
          <strong style={{ fontSize: '1.05rem' }}>{scenario.meta.name}</strong>
          {statusMsg && (
            <span style={{ fontSize: '0.8rem', color: 'var(--emerald)' }}>{statusMsg}</span>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            style={{ display: 'none' }}
            onChange={handleImportZip}
          />
          <input
            ref={folderInputRef}
            type="file"
            webkitdirectory=""
            multiple
            style={{ display: 'none' }}
            onChange={handleImportFolder}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={handleStartScenario}>
            <Play size={14} /> Start Scenario
          </button>
          <button type="button" className="btn btn-sm" onClick={() => folderInputRef.current?.click()}>
            <FolderOpen size={14} /> Import Folder
          </button>
          <button type="button" className="btn btn-sm" onClick={() => zipInputRef.current?.click()}>
            <Upload size={14} /> Import ZIP
          </button>
          <button type="button" className="btn btn-sm" onClick={() => exportScenarioZip(scenario)}>
            <Download size={14} /> Export Scenario ZIP
          </button>
          <button type="button" className="btn btn-sm" onClick={handleReset} title="Reset to starter scenario">
            <RotateCcw size={14} /> Reset
          </button>
        </div>
      </header>

      <div className="main-grid">
        <main className="workspace-pane">
          <div className="tabs-row">
            <button
              type="button"
              className={`tab-btn ${tab === 'play' ? 'active' : ''}`}
              onClick={() => setTab('play')}
            >
              <Compass size={15} /> Play Adventure
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'map' ? 'active' : ''}`}
              onClick={() => setTab('map')}
            >
              <MapIcon size={15} /> Map Editor
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'variables' ? 'active' : ''}`}
              onClick={() => setTab('variables')}
            >
              <Flame size={15} /> Variables &amp; Hooks
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'encounter' ? 'active' : ''}`}
              onClick={() => setTab('encounter')}
            >
              <Swords size={15} /> Sandbox Combat
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'creator' ? 'active' : ''}`}
              onClick={() => setTab('creator')}
            >
              <Users size={15} /> Characters &amp; Enemies
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'chests' ? 'active' : ''}`}
              onClick={() => setTab('chests')}
            >
              <Package size={15} /> Loot Chests ({scenario.chests.length})
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'world' ? 'active' : ''}`}
              onClick={() => setTab('world')}
            >
              <BookOpen size={15} /> World Lore
            </button>
          </div>

          {tab === 'play' && (
            <PlayAdventure
              scenario={scenario}
              partyGold={partyGold}
              inventory={inventory}
              onAwardLoot={handleAwardLoot}
              onConsumeItem={handleConsumeItem}
              onLog={addLog}
            />
          )}

          {tab === 'map' && (
            <MapEditor
              maps={
                scenario.maps && scenario.maps.length > 0
                  ? scenario.maps
                  : scenario.map
                  ? [scenario.map]
                  : [
                      {
                        id: 'map_default',
                        name: 'Main Area',
                        width: 10,
                        height: 8,
                        tiles: Array(80).fill('stone'),
                        placements: [],
                      },
                    ]
              }
              characters={scenario.characters}
              enemies={scenario.enemies}
              chests={scenario.chests}
              onChangeMaps={(maps) => setScenario((s) => ({ ...s, maps }))}
            />
          )}

          {tab === 'variables' && (
            <VariablesEditor
              variables={scenario.variables ?? []}
              globalTurnStart={scenario.globalTurnStart ?? []}
              globalTurnEnd={scenario.globalTurnEnd ?? []}
              onChangeVariables={(variables) => setScenario((s) => ({ ...s, variables }))}
              onChangeGlobalTurnStart={(globalTurnStart) => setScenario((s) => ({ ...s, globalTurnStart }))}
              onChangeGlobalTurnEnd={(globalTurnEnd) => setScenario((s) => ({ ...s, globalTurnEnd }))}
            />
          )}

          {tab === 'encounter' && (
            <EncounterRunner
              characters={scenario.characters}
              enemies={scenario.enemies}
              inventory={inventory}
              onConsumeItem={handleConsumeItem}
              onLog={addLog}
            />
          )}

          {tab === 'creator' && (
            <EntityCreator
              characters={scenario.characters}
              enemies={scenario.enemies}
              onChangeCharacters={(characters) => setScenario((s) => ({ ...s, characters }))}
              onChangeEnemies={(enemies) => setScenario((s) => ({ ...s, enemies }))}
            />
          )}

          {tab === 'chests' && (
            <ChestManager
              chests={scenario.chests}
              partyGold={partyGold}
              inventory={inventory}
              onChangeChests={(chests) => setScenario((s) => ({ ...s, chests }))}
              onAwardLoot={handleAwardLoot}
              onLog={addLog}
            />
          )}

          {tab === 'world' && (
            <WorldEditor
              meta={scenario.meta}
              worldMarkdown={scenario.worldMarkdown}
              onChangeMeta={(meta) => setScenario((s) => ({ ...s, meta }))}
              onChangeWorld={(worldMarkdown) => setScenario((s) => ({ ...s, worldMarkdown }))}
            />
          )}
        </main>

        <DiceTray logs={logs} onLog={addLog} onClearLogs={() => setLogs([])} />
      </div>
    </div>
  );
}

export default App;
