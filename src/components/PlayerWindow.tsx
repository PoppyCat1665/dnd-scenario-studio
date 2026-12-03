import React from 'react';
import type { AwardedItem, Scenario, SessionLogEntry } from '../types/scenario';
import { PlayAdventure } from './PlayAdventure';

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
  onExitToStudio,
}) => {
  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: '#0b0e14' }}>
      <PlayAdventure
        scenario={scenario}
        partyGold={partyGold}
        inventory={inventory}
        logs={logs}
        onAwardLoot={onAwardLoot}
        onConsumeItem={onConsumeItem}
        onLog={onLog}
        onExitToStudio={onExitToStudio}
      />
    </div>
  );
};
