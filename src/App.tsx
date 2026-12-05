import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Compass,
  Download,
  Flame,
  FolderOpen,
  History,
  Map as MapIcon,
  MoreHorizontal,
  Music,
  Package,
  Play,
  RotateCcw,
  Swords,
  Upload,
  Users,
  Wifi,
} from 'lucide-react';
import type { AwardedItem, Scenario, ScenarioRules, SessionLogEntry, VoyageScriptSave } from './types/scenario';
import type { MultiplayerRole } from './types/multiplayer';
import { generateRoomCode, parseRoomCodeFromUrl } from './engine/p2pTransport';
import { STARTER_SCENARIO } from './data/starterScenario';
import { SHOWCASE_CAMPAIGN } from './data/showcaseCampaign';
import { AETHELGARD_CAMPAIGN } from './data/aethelgardCampaign';
import { VERIDIAN_CAMPAIGN } from './data/veridianCampaign';
import { APP_VERSION } from './data/changelog';
import { exportScenarioVss, importSaveVsp, importScenarioFile, importScenarioFolder } from './engine/scenarioIO';
import { ChangelogModal } from './components/ChangelogModal';
import { ScriptingDocsModal } from './components/ScriptingDocsModal';
import { FileManager } from './components/FileManager';
import { PlayAdventure } from './components/PlayAdventure';
import { PlayerWindow } from './components/PlayerWindow';
import { MapEditor } from './components/MapEditor';
import { VariablesEditor } from './components/VariablesEditor';
import { WorldEditor } from './components/WorldEditor';
import { EntityCreator } from './components/EntityCreator';
import { ChestManager } from './components/ChestManager';
import { EncounterRunner } from './components/EncounterRunner';
import { MediaPoolManager } from './components/MediaPoolManager';

const LIBRARY_KEY = 'voyagescript_library_v1';
const ACTIVE_KEY = 'voyagescript_active_v1';
const LEGACY_LIBRARY_KEY = 'dnd_scenario_studio_library_v1';
const LEGACY_ACTIVE_KEY = 'dnd_scenario_studio_active_v1';

type ActiveTab = 'play' | 'map' | 'media' | 'variables' | 'encounter' | 'creator' | 'chests' | 'world';

function createBlankScenario(): Scenario {
  const id = `scn_${Date.now().toString(36)}`;
  return {
    meta: {
      id,
      name: 'Untitled Scenario',
      author: 'Creator',
      version: '1.0.0',
      summary: 'A fresh blank VoyageScript scenario.',
    },
    worldMarkdown: '# New World\n\nDescribe your world background, factions, and rules here.',
    characters: [
      {
        id: `char_${Date.now().toString(36)}`,
        name: 'Adventurer',
        role: 'Fighter',
        level: 1,
        xp: 0,
        maxHp: 24,
        ac: 14,
        backstory: '',
        skills: [
          {
            id: `sk_${Date.now().toString(36)}`,
            name: 'Strike',
            description: 'Reliable weapon strike.',
            target: 'single_monster',
            blocks: [{ id: 'b_init', type: 'damage', min: 5, max: 8, scope: 'target' }],
          },
        ],
      },
    ],
    enemies: [],
    chests: [],
    maps: [
      {
        id: `map_${Date.now().toString(36)}`,
        name: 'Starting Area',
        width: 10,
        height: 8,
        tiles: Array(80).fill('stone'),
        placements: [],
      },
    ],
    variables: [],
    globalTurnStart: [],
    globalTurnEnd: [],
  };
}

const DEFAULT_RULES: ScenarioRules = {
  coinHeadsFormula: '50',
  trapDc: 12,
  trapDamageFormula: '4',
  turnOrderMode: 'initiative',
  critMin: 20,
  fumbleMax: 1,
  customDiceSides: [4, 6, 8, 10, 12, 20, 100],
  xpToNextLevelFormula: 'level * 100',
  hpPerLevelFormula: '8',
  dmgPerLevelFormula: 'level * 2',
};

export function App() {
  const [library, setLibrary] = useState<Scenario[]>(() => {
    try {
      const saved = localStorage.getItem(LIBRARY_KEY) ?? localStorage.getItem(LEGACY_LIBRARY_KEY);
      if (saved) {
        localStorage.setItem(LIBRARY_KEY, saved);
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          let list: Scenario[] = parsed;
          const seededFlag = localStorage.getItem('voyagescript_showcase_seeded_v2') ?? localStorage.getItem('dnd_showcase_seeded_v2');
          if (!seededFlag) {
            localStorage.setItem('voyagescript_showcase_seeded_v2', '1');
            list = [...list.filter((s: Scenario) => s.meta?.id !== SHOWCASE_CAMPAIGN.meta.id), SHOWCASE_CAMPAIGN];
          } else {
            localStorage.setItem('voyagescript_showcase_seeded_v2', '1');
          }
          const aethelgardSeeded = localStorage.getItem('voyagescript_aethelgard_seeded_v2') ?? localStorage.getItem('dnd_aethelgard_seeded_v2');
          if (!aethelgardSeeded) {
            localStorage.setItem('voyagescript_aethelgard_seeded_v2', '1');
            list = [...list.filter((s: Scenario) => s.meta?.id !== AETHELGARD_CAMPAIGN.meta.id), AETHELGARD_CAMPAIGN];
          } else {
            localStorage.setItem('voyagescript_aethelgard_seeded_v2', '1');
          }
          const veridianSeeded = localStorage.getItem('voyagescript_veridian_seeded_v1') ?? localStorage.getItem('dnd_veridian_seeded_v1');
          if (!veridianSeeded) {
            localStorage.setItem('voyagescript_veridian_seeded_v1', '1');
            list = [...list.filter((s: Scenario) => s.meta?.id !== VERIDIAN_CAMPAIGN.meta.id), VERIDIAN_CAMPAIGN];
          } else {
            localStorage.setItem('voyagescript_veridian_seeded_v1', '1');
          }
          return list;
        }
      }
    } catch {
      // ignore corrupt storage
    }
    localStorage.setItem('voyagescript_showcase_seeded_v2', '1');
    localStorage.setItem('voyagescript_aethelgard_seeded_v2', '1');
    localStorage.setItem('voyagescript_veridian_seeded_v1', '1');
    return [STARTER_SCENARIO, SHOWCASE_CAMPAIGN, AETHELGARD_CAMPAIGN, VERIDIAN_CAMPAIGN];
  });

  const [activeId, setActiveId] = useState<string>(() => {
    try {
      const savedActive = localStorage.getItem(ACTIVE_KEY) ?? localStorage.getItem(LEGACY_ACTIVE_KEY);
      if (savedActive) {
        localStorage.setItem(ACTIVE_KEY, savedActive);
        return savedActive;
      }
    } catch {
      // ignore
    }
    return STARTER_SCENARIO.meta.id;
  });

  const [isPlayerMode, setIsPlayerMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'play' || Boolean(parseRoomCodeFromUrl());
  });
  const [multiplayerRole, setMultiplayerRole] = useState<MultiplayerRole>(() => {
    const room = parseRoomCodeFromUrl();
    if (!room) return 'singleplayer';
    const params = new URLSearchParams(window.location.search);
    return params.get('role') === 'host' ? 'host' : 'peer';
  });
  const [roomCode, setRoomCode] = useState<string>(() => parseRoomCodeFromUrl() ?? '');
  const [displayName, setDisplayName] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const name = params.get('name')?.trim();
    if (name) return name;
    return parseRoomCodeFromUrl() ? 'Player' : 'Host';
  });
  const [joinRoomInput, setJoinRoomInput] = useState<string>('');
  const [joinNameInput, setJoinNameInput] = useState<string>('Player');
  const [joinModalOpen, setJoinModalOpen] = useState<boolean>(false);

  const [view, setView] = useState<'home' | 'studio'>('home');
  const [advancedMode, setAdvancedMode] = useState<boolean>(true);
  const [changelogOpen, setChangelogOpen] = useState<boolean>(false);
  const [docsOpen, setDocsOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [tab, setTab] = useState<ActiveTab>('map');
  const [logs, setLogs] = useState<SessionLogEntry[]>([]);
  const [partyGold, setPartyGold] = useState(25);
  const [inventory, setInventory] = useState<AwardedItem[]>([]);
  const [pendingSave, setPendingSave] = useState<VoyageScriptSave | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const scenario = library.find((s) => s.meta.id === activeId) ?? library[0] ?? STARTER_SCENARIO;

  const setScenario = (updater: Scenario | ((prev: Scenario) => Scenario)) => {
    setLibrary((prevLib) => {
      const idx = prevLib.findIndex((s) => s.meta.id === scenario.meta.id);
      const nextScn = typeof updater === 'function' ? updater(scenario) : updater;
      if (idx === -1) return [nextScn, ...prevLib];
      const copy = [...prevLib];
      copy[idx] = nextScn;
      return copy;
    });
  };

  useEffect(() => {
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
      localStorage.setItem(ACTIVE_KEY, activeId);
    } catch {
      // ignore quota errors
    }
  }, [library, activeId]);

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

  const addOrReplaceImported = (loaded: Scenario, sourceLabel: string) => {
    const uniqueId = loaded.meta.id || `scn_${Date.now().toString(36)}`;
    const normalized: Scenario = { ...loaded, meta: { ...loaded.meta, id: uniqueId } };
    setLibrary((prev) => {
      const exists = prev.some((s) => s.meta.id === uniqueId);
      return exists ? prev.map((s) => (s.meta.id === uniqueId ? normalized : s)) : [normalized, ...prev];
    });
    setActiveId(uniqueId);
    setStatusMsg(`Imported "${normalized.meta.name}" from ${sourceLabel}.`);
    setView('studio');
  };

  const handleImportZipFile = async (file: File) => {
    try {
      const loaded = await importScenarioFile(file);
      addOrReplaceImported(loaded, file.name.endsWith('.json') ? '.json' : '.vss');
    } catch (err) {
      setStatusMsg(`Failed to import scenario: ${(err as Error).message}`);
    }
  };

  const handleImportVspFile = async (file: File) => {
    try {
      const save = await importSaveVsp(file);
      const target = library.find((s) => s.meta.id === save.scenarioId);
      if (!target) {
        alert(`Scenario "${save.scenarioName}" (${save.scenarioId}) is not in your library. Import its .vss file first!`);
        return;
      }
      setActiveId(target.meta.id);
      setPartyGold(save.partyGold ?? 0);
      setInventory(save.inventory ?? []);
      setPendingSave(save);
      setIsPlayerMode(true);
    } catch (err) {
      alert(`Failed to load .vsp save: ${(err as Error).message}`);
    }
  };

  const handleImportFolderFiles = async (files: FileList) => {
    try {
      const loaded = await importScenarioFolder(files);
      addOrReplaceImported(loaded, 'folder');
    } catch (err) {
      setStatusMsg(`Failed to import folder: ${(err as Error).message}`);
    }
  };

  const handleCreateBlank = () => {
    const blank = createBlankScenario();
    setLibrary((prev) => [blank, ...prev]);
    setActiveId(blank.meta.id);
    setTab('world');
    setView('studio');
  };

  const handleCreateFromStarter = () => {
    const id = `scn_${Date.now().toString(36)}`;
    const clone: Scenario = {
      ...JSON.parse(JSON.stringify(STARTER_SCENARIO)),
      meta: {
        ...STARTER_SCENARIO.meta,
        id,
        name: `${STARTER_SCENARIO.meta.name} (Copy)`,
      },
    };
    setLibrary((prev) => [clone, ...prev]);
    setActiveId(id);
    setView('studio');
  };

  const handleDeleteScenario = (id: string) => {
    setLibrary((prev) => {
      const next = prev.filter((s) => s.meta.id !== id);
      if (activeId === id && next[0]) setActiveId(next[0].meta.id);
      return next;
    });
  };

  const handleStartScenario = (target: Scenario = scenario) => {
    setActiveId(target.meta.id);
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
      localStorage.setItem(ACTIVE_KEY, target.meta.id);
    } catch {
      // ignore
    }
    setMultiplayerRole('singleplayer');
    setRoomCode('');
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'play');
    url.searchParams.delete('room');
    url.searchParams.delete('role');
    const win = window.open(url.toString(), '_blank');
    if (!win) {
      setIsPlayerMode(true);
    }
  };

  const handleHostMultiplayer = (target: Scenario = scenario) => {
    const code = generateRoomCode(6);
    setActiveId(target.meta.id);
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
      localStorage.setItem(ACTIVE_KEY, target.meta.id);
    } catch {
      // ignore
    }
    setPendingSave(null);
    setMultiplayerRole('host');
    setRoomCode(code);
    setDisplayName(joinNameInput.trim() || 'Host');
    setJoinModalOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'play');
    url.searchParams.set('room', code);
    url.searchParams.set('role', 'host');
    window.history.replaceState({}, '', url.toString());
    setIsPlayerMode(true);
  };

  const handleJoinRoom = (rawCode: string, rawName: string) => {
    const normalized = rawCode.trim().toUpperCase();
    if (!normalized) {
      setStatusMsg('Please enter a room code to join.');
      return;
    }
    const cleanName = rawName.trim() || 'Player';
    setPendingSave(null);
    setMultiplayerRole('peer');
    setRoomCode(normalized);
    setDisplayName(cleanName);
    setJoinModalOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'play');
    url.searchParams.set('room', normalized);
    url.searchParams.delete('role');
    url.searchParams.set('name', cleanName);
    window.history.replaceState({}, '', url.toString());
    setIsPlayerMode(true);
  };

  const handleExitPlayerMode = () => {
    const url = new URL(window.location.href);
    const hadUrlParams =
      url.searchParams.has('mode') ||
      url.searchParams.has('room') ||
      url.searchParams.has('role') ||
      url.searchParams.has('name');
    if (hadUrlParams) {
      url.searchParams.delete('mode');
      url.searchParams.delete('room');
      url.searchParams.delete('role');
      url.searchParams.delete('name');
      window.history.replaceState({}, '', url.toString());
    }
    setMultiplayerRole('singleplayer');
    setRoomCode('');
    setIsPlayerMode(false);
  };

  if (isPlayerMode) {
    return (
      <PlayerWindow
        scenario={scenario}
        partyGold={partyGold}
        inventory={inventory}
        logs={logs}
        initialSave={pendingSave}
        multiplayerRole={multiplayerRole}
        roomCode={roomCode}
        displayName={displayName}
        onAwardLoot={handleAwardLoot}
        onConsumeItem={handleConsumeItem}
        onRestoreState={(gold, items) => {
          setPartyGold(gold);
          setInventory(items);
        }}
        onLog={addLog}
        onClearLogs={() => setLogs([])}
        onExitToStudio={() => {
          setPendingSave(null);
          handleExitPlayerMode();
        }}
      />
    );
  }

  if (view === 'home') {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
        <div
          style={{
            maxWidth: 1200,
            margin: '0 auto',
            padding: '12px 24px 0',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-purple">
              <Wifi size={12} /> P2P Co-op
            </span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => handleHostMultiplayer(scenario)}
              title={`Host "${scenario.meta.name}" as a P2P Multiplayer Room`}
            >
              <Users size={14} /> Host Multiplayer ({scenario.meta.name})
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="input"
              placeholder="Room Code (e.g. ABC123)"
              value={joinRoomInput}
              onChange={(e) => setJoinRoomInput(e.target.value.toUpperCase())}
              style={{ width: 170, padding: '5px 10px', fontSize: '0.82rem' }}
            />
            <input
              type="text"
              className="input"
              placeholder="Your Name"
              value={joinNameInput}
              onChange={(e) => setJoinNameInput(e.target.value)}
              style={{ width: 120, padding: '5px 10px', fontSize: '0.82rem' }}
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleJoinRoom(joinRoomInput, joinNameInput)}
              disabled={!joinRoomInput.trim()}
            >
              Join Room
            </button>
          </div>
        </div>
        <FileManager
          scenarios={library}
          activeScenarioId={scenario.meta.id}
          onSelectStudio={(scn) => {
            setActiveId(scn.meta.id);
            setView('studio');
          }}
          onStartPlay={(scn) => {
            setPendingSave(null);
            handleStartScenario(scn);
          }}
          onCreateBlank={handleCreateBlank}
          onCreateFromStarter={handleCreateFromStarter}
          onImportZip={handleImportZipFile}
          onImportFolder={handleImportFolderFiles}
          onExportZip={(scn) => exportScenarioVss(scn)}
          onImportVsp={handleImportVspFile}
          onDelete={handleDeleteScenario}
          onOpenChangelog={() => setChangelogOpen(true)}
          onOpenDocs={() => setDocsOpen(true)}
        />
        {changelogOpen && <ChangelogModal onClose={() => setChangelogOpen(false)} />}
        {docsOpen && <ScriptingDocsModal onClose={() => setDocsOpen(false)} />}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-title-group" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => setView('home')} title="Back to Scenarios">
            <ArrowLeft size={14} /> <span className="topbar-desktop-only">Scenarios</span>
          </button>
          <span className="badge badge-gold topbar-desktop-only">VoyageScript</span>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => setChangelogOpen(true)}
            title="Update Log"
          >
            <History size={13} color="var(--gold)" /> {APP_VERSION}
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => setDocsOpen(true)}
            title="Scripting Documentation"
          >
            <BookOpen size={13} color="var(--cyan)" /> Docs
          </button>
          <strong className="topbar-scenario-title" style={{ fontSize: '1.05rem' }}>
            {scenario.meta.name}
          </strong>
          {statusMsg && (
            <span className="topbar-desktop-only" style={{ fontSize: '0.8rem', color: 'var(--emerald)' }}>
              {statusMsg}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <input
            ref={zipInputRef}
            type="file"
            accept=".vss,.json,.zip"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportZipFile(f);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            webkitdirectory=""
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                handleImportFolderFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={`btn btn-sm topbar-desktop-only ${advancedMode ? 'btn-primary' : ''}`}
            onClick={() => setAdvancedMode((m) => !m)}
            title="Toggle between Simple and Advanced Creator Mode"
          >
            Mode: {advancedMode ? 'Advanced' : 'Simple'}
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => handleStartScenario(scenario)}>
            <Play size={14} /> <span className="topbar-desktop-only">Start Scenario</span>
            <span className="topbar-mobile-only">Play</span>
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => handleHostMultiplayer(scenario)}
            title="Host P2P Multiplayer Room"
          >
            <Wifi size={14} color="var(--cyan)" /> Host MP
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => setJoinModalOpen((v) => !v)}
            title="Join P2P Multiplayer Room"
          >
            <Users size={14} /> Join Room
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => folderInputRef.current?.click()}
          >
            <FolderOpen size={14} /> Import Folder
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => zipInputRef.current?.click()}
          >
            <Download size={14} /> Import .vss / .json
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => exportScenarioVss(scenario)}
          >
            <Upload size={14} /> Export .vss
          </button>
          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={() => setScenario(STARTER_SCENARIO)}
            title="Reset to starter scenario"
          >
            <RotateCcw size={14} /> Reset
          </button>

          {/* Mobile overflow menu */}
          <div className="topbar-menu-wrap topbar-mobile-only">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="More studio actions"
              title="More actions"
            >
              <MoreHorizontal size={16} />
            </button>
            {mobileMenuOpen && (
              <>
                <div
                  style={{ position: 'fixed', inset: 0, zIndex: 55 }}
                  onClick={() => setMobileMenuOpen(false)}
                />
                <div className="topbar-menu-popover">
                  <button
                    type="button"
                    className={`btn btn-sm ${advancedMode ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setAdvancedMode((m) => !m);
                      setMobileMenuOpen(false);
                    }}
                  >
                    Mode: {advancedMode ? 'Advanced' : 'Simple'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setDocsOpen(true);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <BookOpen size={14} color="var(--cyan)" /> Docs
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setChangelogOpen(true);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <History size={14} color="var(--gold)" /> {APP_VERSION}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      folderInputRef.current?.click();
                      setMobileMenuOpen(false);
                    }}
                  >
                    <FolderOpen size={14} /> Import Folder
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      zipInputRef.current?.click();
                      setMobileMenuOpen(false);
                    }}
                  >
                    <Download size={14} /> Import .vss / .json
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      exportScenarioVss(scenario);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <Upload size={14} /> Export .vss
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setScenario(STARTER_SCENARIO);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <RotateCcw size={14} /> Reset Scenario
                  </button>
                </div>
              </>
            )}
          </div>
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
              <Compass size={15} /> Play Preview
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'map' ? 'active' : ''}`}
              onClick={() => setTab('map')}
            >
              <MapIcon size={15} /> Map Editor
            </button>
            {advancedMode && (
              <button
                type="button"
                className={`tab-btn ${tab === 'variables' ? 'active' : ''}`}
                onClick={() => setTab('variables')}
              >
                <Flame size={15} /> Rules, Vars &amp; Hooks
              </button>
            )}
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
              <Users size={15} /> Heroes &amp; Monsters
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
              className={`tab-btn ${tab === 'media' ? 'active' : ''}`}
              onClick={() => setTab('media')}
            >
              <Music size={15} /> Media &amp; Audio ({(scenario.mediaPool ?? []).length})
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
              onRestoreState={(gold, items) => {
                setPartyGold(gold);
                setInventory(items);
              }}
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
              customTerrains={scenario.customTerrains ?? []}
              mediaPool={scenario.mediaPool ?? []}
              onChangeMaps={(maps) => setScenario((s) => ({ ...s, maps }))}
              onChangeCustomTerrains={(customTerrains) => setScenario((s) => ({ ...s, customTerrains }))}
            />
          )}

          {tab === 'media' && (
            <MediaPoolManager
              mediaPool={scenario.mediaPool ?? []}
              rules={scenario.rules ?? DEFAULT_RULES}
              onChange={(mediaPool) => setScenario((s) => ({ ...s, mediaPool }))}
              onChangeRules={(rules) => setScenario((s) => ({ ...s, rules }))}
            />
          )}

          {tab === 'variables' && advancedMode && (
            <VariablesEditor
              variables={scenario.variables ?? []}
              rules={scenario.rules ?? DEFAULT_RULES}
              mediaPool={scenario.mediaPool ?? []}
              globalTurnStart={scenario.globalTurnStart ?? []}
              globalTurnEnd={scenario.globalTurnEnd ?? []}
              globalCombatStart={scenario.globalCombatStart ?? []}
              globalCombatEnd={scenario.globalCombatEnd ?? []}
              onChangeVariables={(variables) => setScenario((s) => ({ ...s, variables }))}
              onChangeRules={(rules) => setScenario((s) => ({ ...s, rules }))}
              onChangeGlobalTurnStart={(globalTurnStart) => setScenario((s) => ({ ...s, globalTurnStart }))}
              onChangeGlobalTurnEnd={(globalTurnEnd) => setScenario((s) => ({ ...s, globalTurnEnd }))}
              onChangeGlobalCombatStart={(globalCombatStart) => setScenario((s) => ({ ...s, globalCombatStart }))}
              onChangeGlobalCombatEnd={(globalCombatEnd) => setScenario((s) => ({ ...s, globalCombatEnd }))}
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
              advancedMode={advancedMode}
              varNames={(scenario.variables ?? []).map((v) => v.name)}
              itemNames={scenario.chests.flatMap((c) => c.items.map((i) => i.name))}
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
      </div>
      {changelogOpen && <ChangelogModal onClose={() => setChangelogOpen(false)} />}
      {docsOpen && <ScriptingDocsModal onClose={() => setDocsOpen(false)} />}
      {joinModalOpen && (
        <div className="modal-backdrop" onClick={() => setJoinModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0, color: 'var(--gold)' }}>Join Multiplayer Room</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                Room Code
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. ABC123"
                  value={joinRoomInput}
                  onChange={(e) => setJoinRoomInput(e.target.value.toUpperCase())}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </label>
              <label style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                Display Name
                <input
                  type="text"
                  className="input"
                  placeholder="Player"
                  value={joinNameInput}
                  onChange={(e) => setJoinNameInput(e.target.value)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => setJoinModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!joinRoomInput.trim()}
                  onClick={() => handleJoinRoom(joinRoomInput, joinNameInput)}
                >
                  Join Room
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
