import React from 'react';
import { ArrowLeft, Coins } from 'lucide-react';
import type { AwardedItem, Scenario, SessionLogEntry } from '../types/scenario';
import { PlayAdventure } from './PlayAdventure';
import { DiceTray } from './DiceTray';

interface PlayerWindowProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  logs: SessionLogEntry[];
  onAwardLoot: (gold: number, items: AwardedItem[]) => void;
  onConsumeItem: (itemId: string) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
  onClearLogs: () => void;
  onExitToStudio: () => void;
}

export const PlayerWindow: React.FC<PlayerWindowProps> = ({
  scenario,
  partyGold,
  inventory,
  logs,
  onAwardLoot,
  onConsumeItem,
  onLog,
  onClearLogs,
  onExitToStudio,
}) => {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ fontSize: '1.1rem', color: 'var(--gold)' }}>{scenario.meta.name}</strong>
          <span className="badge badge-gold"><Coins size={13} /> {partyGold} Gold</span>
        </div>

        <button type="button" className="btn btn-sm" onClick={onExitToStudio}>
          <ArrowLeft size={14} /> Exit to Studio
        </button>
      </header>

      <div className="main-grid">
        <main className="workspace-pane">
          <PlayAdventure
            scenario={scenario}
            partyGold={partyGold}
            inventory={inventory}
            onAwardLoot={onAwardLoot}
            onConsumeItem={onConsumeItem}
            onLog={onLog}
          />
        </main>

        <DiceTray logs={logs} rules={scenario.rules} onLog={onLog} onClearLogs={onClearLogs} />
      </div>
    </div>
  );
};
