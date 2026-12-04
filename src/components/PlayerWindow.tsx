import React, { useEffect, useState } from 'react';
import { LogOut, RotateCw } from 'lucide-react';
import type { AwardedItem, Scenario, SessionLogEntry, VoyageScriptSave } from '../types/scenario';
import { PlayAdventure } from './PlayAdventure';

interface PlayerWindowProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  logs: SessionLogEntry[];
  initialSave?: VoyageScriptSave | null;
  onAwardLoot: (gold: number, items: AwardedItem[]) => void;
  onConsumeItem: (itemId: string) => void;
  onRestoreState?: (gold: number, items: AwardedItem[]) => void;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
  onClearLogs: () => void;
  onExitToStudio: () => void;
}

export const PlayerWindow: React.FC<PlayerWindowProps> = ({
  scenario,
  partyGold,
  inventory,
  logs,
  initialSave,
  onAwardLoot,
  onConsumeItem,
  onRestoreState,
  onLog,
  onExitToStudio,
}) => {
  const [isPortraitMobile, setIsPortraitMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth && window.innerWidth < 900 : false
  );

  useEffect(() => {
    const check = () => {
      setIsPortraitMobile(window.innerHeight > window.innerWidth && window.innerWidth < 900);
    };
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);

    const ori = (screen as Screen & { orientation?: { lock?: (mode: string) => Promise<void>; unlock?: () => void } }).orientation;
    ori?.lock?.('landscape').catch(() => {});

    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
      try {
        ori?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, []);

  const requestLandscape = async () => {
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      // ignore
    }
    try {
      const ori = (screen as Screen & { orientation?: { lock?: (mode: string) => Promise<void> } }).orientation;
      await ori?.lock?.('landscape');
    } catch {
      // ignore
    }
  };

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: '#0b0e14', position: 'relative' }}>
      <PlayAdventure
        scenario={scenario}
        partyGold={partyGold}
        inventory={inventory}
        logs={logs}
        initialSave={initialSave}
        onAwardLoot={onAwardLoot}
        onConsumeItem={onConsumeItem}
        onRestoreState={onRestoreState}
        onLog={onLog}
        onExitToStudio={onExitToStudio}
      />

      {isPortraitMobile && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(11, 14, 20, 0.97)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: 24,
            gap: 14,
          }}
        >
          <RotateCw size={48} color="var(--gold)" />
          <h2 style={{ margin: 0, fontSize: '1.35rem', color: 'var(--gold)' }}>Landscape Mode Required</h2>
          <p style={{ margin: 0, maxWidth: 320, fontSize: '0.92rem', color: 'var(--muted)' }}>
            VoyageScript Play Mode is designed for landscape orientation. Please rotate your device sideways or tap below to lock landscape.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-primary" onClick={requestLandscape}>
              <RotateCw size={15} /> Switch to Landscape
            </button>
            <button type="button" className="btn" onClick={onExitToStudio}>
              <LogOut size={15} /> Back to Menu
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
