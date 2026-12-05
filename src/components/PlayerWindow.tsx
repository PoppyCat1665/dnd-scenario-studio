import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, LogOut, RotateCw, Wifi } from 'lucide-react';
import type { AwardedItem, Character, Scenario, SessionLogEntry, VoyageScriptSave } from '../types/scenario';
import type {
  LobbyState,
  MultiplayerRole,
  PeerIntent,
  WorldSnapshot,
} from '../types/multiplayer';
import {
  applyLobbyIntent,
  createInitialLobbyState,
  createP2PRoomSession,
  finalizeLobbyStart,
  getOrCreateControllerId,
  markLobbyPeerDisconnected,
  type P2PRoomSession,
  type P2PTransportFactory,
} from '../engine/p2pTransport';
import { MultiplayerLobby } from './MultiplayerLobby';
import { PlayAdventure } from './PlayAdventure';

interface PlayerWindowProps {
  scenario: Scenario;
  partyGold: number;
  inventory: AwardedItem[];
  logs: SessionLogEntry[];
  initialSave?: VoyageScriptSave | null;
  multiplayerRole?: MultiplayerRole;
  roomCode?: string;
  displayName?: string;
  transportFactory?: P2PTransportFactory;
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
  multiplayerRole = 'singleplayer',
  roomCode = '',
  displayName = 'Player',
  transportFactory,
  onAwardLoot,
  onConsumeItem,
  onRestoreState,
  onLog,
  onExitToStudio,
}) => {
  const [isPortraitMobile, setIsPortraitMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth && window.innerWidth < 900 : false
  );

  const localControllerId = useMemo(
    () => (multiplayerRole === 'singleplayer' ? 'local' : getOrCreateControllerId()),
    [multiplayerRole]
  );

  const [p2pSession, setP2pSession] = useState<P2PRoomSession | null>(null);
  const [lobbyState, setLobbyState] = useState<LobbyState | null>(() =>
    multiplayerRole === 'host' && roomCode
      ? createInitialLobbyState({
          roomCode,
          hostPeerId: 'host',
          hostControllerId: localControllerId,
          hostDisplayName: displayName || 'Host',
          scenario,
        })
      : null
  );
  const [activeScenario, setActiveScenario] = useState<Scenario | null>(() =>
    multiplayerRole === 'host' ? scenario : null
  );
  const [claimedHeroes, setClaimedHeroes] = useState<Array<Character & { controllerId: string }>>([]);
  const [lobbyError, setLobbyError] = useState<string | null>(null);

  const lobbyStateRef = useRef<LobbyState | null>(lobbyState);
  lobbyStateRef.current = lobbyState;
  const activeScenarioRef = useRef<Scenario | null>(activeScenario);
  activeScenarioRef.current = activeScenario;
  const sessionRef = useRef<P2PRoomSession | null>(null);
  const sentReconnectRef = useRef(false);
  const reconnectRetriesRef = useRef(0);
  const reconnectRetryTimerRef = useRef<number | null>(null);

  const worldSnapshotListenerRef = useRef<((snap: WorldSnapshot) => void) | null>(null);
  const peerIntentListenerRef = useRef<((intent: PeerIntent, peerId: string) => void) | null>(null);
  const intentRejectedListenerRef = useRef<((reason: string) => void) | null>(null);
  const pendingWorldSnapshotRef = useRef<WorldSnapshot | null>(null);

  const registerWorldSnapshotHandler = useCallback(
    (handler: ((snap: WorldSnapshot) => void) | null) => {
      worldSnapshotListenerRef.current = handler;
      if (handler && pendingWorldSnapshotRef.current) {
        handler(pendingWorldSnapshotRef.current);
      }
    },
    []
  );

  const registerPeerIntentHandler = useCallback(
    (handler: ((intent: PeerIntent, peerId: string) => void) | null) => {
      peerIntentListenerRef.current = handler;
    },
    []
  );

  const registerIntentRejectedHandler = useCallback(
    (handler: ((reason: string) => void) | null) => {
      intentRejectedListenerRef.current = handler;
    },
    []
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

  useEffect(() => {
    if (multiplayerRole === 'singleplayer' || !roomCode.trim()) {
      setP2pSession(null);
      return;
    }

    sentReconnectRef.current = false;
    reconnectRetriesRef.current = 0;
    if (reconnectRetryTimerRef.current !== null) {
      window.clearTimeout(reconnectRetryTimerRef.current);
      reconnectRetryTimerRef.current = null;
    }
    pendingWorldSnapshotRef.current = null;
    setLobbyError(null);

    if (multiplayerRole === 'host') {
      const initialLobby = createInitialLobbyState({
        roomCode,
        hostPeerId: 'host',
        hostControllerId: localControllerId,
        hostDisplayName: displayName || 'Host',
        scenario,
      });
      lobbyStateRef.current = initialLobby;
      setLobbyState(initialLobby);
      activeScenarioRef.current = scenario;
      setActiveScenario(scenario);
      setClaimedHeroes([]);
    } else {
      lobbyStateRef.current = null;
      setLobbyState(null);
      activeScenarioRef.current = null;
      setActiveScenario(null);
      setClaimedHeroes([]);
    }

    let cancelled = false;
    const session = createP2PRoomSession({
      role: multiplayerRole,
      roomCode: roomCode.trim().toUpperCase(),
      controllerId: localControllerId,
      displayName: displayName || (multiplayerRole === 'host' ? 'Host' : 'Player'),
      transportFactory,
      onPeerJoin: (peerId) => {
        if (cancelled) return;
        if (multiplayerRole === 'host') {
          const curLobby = lobbyStateRef.current;
          if (curLobby) {
            void session.sendBroadcast({ type: 'LobbySnapshot', lobby: curLobby }, peerId);
          }
          void session.sendScenario(scenario, peerId);
        } else {
          const curLobby = lobbyStateRef.current;
          if (curLobby?.phase === 'playing') {
            void session.sendIntent({
              type: 'RequestReconnectSyncIntent',
              controllerId: localControllerId,
              displayName: displayName || 'Player',
            });
          } else {
            void session.sendIntent({
              type: 'JoinLobbyIntent',
              controllerId: localControllerId,
              displayName: displayName || 'Player',
            });
          }
        }
      },
      onPeerLeave: (peerId) => {
        if (cancelled || multiplayerRole !== 'host') return;
        const curLobby = lobbyStateRef.current;
        if (!curLobby) return;
        const nextLobby = markLobbyPeerDisconnected(curLobby, peerId);
        if (nextLobby !== curLobby) {
          lobbyStateRef.current = nextLobby;
          setLobbyState(nextLobby);
          void session.sendBroadcast({ type: 'LobbySnapshot', lobby: nextLobby });
        }
      },
      onIntent: (intent, peerId) => {
        if (cancelled || multiplayerRole !== 'host') return;
        if (
          intent.type === 'JoinLobbyIntent' ||
          intent.type === 'ClaimHeroIntent' ||
          intent.type === 'RequestReconnectSyncIntent'
        ) {
          const curLobby = lobbyStateRef.current;
          if (!curLobby) return;
          const res = applyLobbyIntent(curLobby, intent, peerId, scenario.characters);
          if (!res.accepted) {
            void session.sendBroadcast(
              {
                type: 'IntentRejected',
                targetControllerId: intent.controllerId,
                reason: res.reason ?? 'Lobby action rejected',
              },
              peerId
            );
            return;
          }
          lobbyStateRef.current = res.state;
          setLobbyState(res.state);
          void session.sendBroadcast({ type: 'LobbySnapshot', lobby: res.state });

          if (intent.type === 'RequestReconnectSyncIntent' && res.state.phase === 'playing') {
            void session.sendScenario(scenario, peerId);
            peerIntentListenerRef.current?.(intent, peerId);
          }
          return;
        }
        peerIntentListenerRef.current?.(intent, peerId);
      },
      onBroadcast: (broadcast) => {
        if (cancelled || multiplayerRole !== 'peer') return;
        if (broadcast.type === 'ScenarioPayload') {
          activeScenarioRef.current = broadcast.scenario;
          setActiveScenario(broadcast.scenario);
          const curLobby = lobbyStateRef.current;
          if (curLobby?.phase === 'playing') {
            const finalized = finalizeLobbyStart(curLobby, broadcast.scenario);
            setClaimedHeroes(finalized.claimedHeroes);
          }
          return;
        }
        if (broadcast.type === 'LobbySnapshot') {
          lobbyStateRef.current = broadcast.lobby;
          setLobbyState(broadcast.lobby);
          setLobbyError(null);
          if (broadcast.lobby.phase === 'playing') {
            if (activeScenarioRef.current) {
              const finalized = finalizeLobbyStart(broadcast.lobby, activeScenarioRef.current);
              setClaimedHeroes(finalized.claimedHeroes);
            }
            if (!sentReconnectRef.current) {
              sentReconnectRef.current = true;
              void session.sendIntent({
                type: 'RequestReconnectSyncIntent',
                controllerId: localControllerId,
                displayName: displayName || 'Player',
              });
            }
          }
          return;
        }
        if (broadcast.type === 'WorldSnapshot') {
          pendingWorldSnapshotRef.current = broadcast.snapshot;
          worldSnapshotListenerRef.current?.(broadcast.snapshot);
          return;
        }
        if (broadcast.type === 'IntentRejected') {
          if (broadcast.targetControllerId === localControllerId) {
            setLobbyError(broadcast.reason);
            intentRejectedListenerRef.current?.(broadcast.reason);
            const curLobby = lobbyStateRef.current;
            const notInMatch = !(curLobby?.phase === 'playing' && activeScenarioRef.current !== null);
            if (
              curLobby?.phase === 'playing' &&
              notInMatch &&
              reconnectRetriesRef.current < 3
            ) {
              reconnectRetriesRef.current += 1;
              if (reconnectRetryTimerRef.current !== null) {
                window.clearTimeout(reconnectRetryTimerRef.current);
              }
              reconnectRetryTimerRef.current = window.setTimeout(() => {
                if (cancelled) return;
                void session.sendIntent({
                  type: 'RequestReconnectSyncIntent',
                  controllerId: localControllerId,
                  displayName: displayName || 'Player',
                });
              }, 1500);
            }
          }
        }
      },
      onError: (err) => {
        if (!cancelled) {
          setLobbyError(err.message);
        }
      },
    });

    sessionRef.current = session;
    setP2pSession(session);

    if (multiplayerRole === 'host') {
      void session.getSelfPeerId().then((selfId) => {
        if (cancelled || !selfId) return;
        const curLobby = lobbyStateRef.current;
        if (!curLobby) return;
        const updated: LobbyState = {
          ...curLobby,
          hostPeerId: selfId,
          players: curLobby.players.map((p) =>
            p.controllerId === localControllerId ? { ...p, peerId: selfId } : p
          ),
        };
        lobbyStateRef.current = updated;
        setLobbyState(updated);
      });
    } else {
      void session.sendIntent({
        type: 'JoinLobbyIntent',
        controllerId: localControllerId,
        displayName: displayName || 'Player',
      });
    }

    return () => {
      cancelled = true;
      if (reconnectRetryTimerRef.current !== null) {
        window.clearTimeout(reconnectRetryTimerRef.current);
        reconnectRetryTimerRef.current = null;
      }
      sessionRef.current = null;
      setP2pSession(null);
      void session.leave();
    };
  }, [multiplayerRole, roomCode, localControllerId, displayName, scenario, transportFactory]);

  const handleClaimHero = (characterId: string | null) => {
    const session = sessionRef.current;
    if (!session) return;
    setLobbyError(null);

    if (multiplayerRole === 'host') {
      const curLobby = lobbyStateRef.current;
      if (!curLobby) return;
      const res = applyLobbyIntent(
        curLobby,
        { type: 'ClaimHeroIntent', controllerId: localControllerId, characterId },
        curLobby.hostPeerId,
        scenario.characters
      );
      if (!res.accepted) {
        setLobbyError(res.reason ?? 'Unable to claim hero');
        return;
      }
      lobbyStateRef.current = res.state;
      setLobbyState(res.state);
      void session.sendBroadcast({ type: 'LobbySnapshot', lobby: res.state });
    } else {
      void session.sendIntent({
        type: 'ClaimHeroIntent',
        controllerId: localControllerId,
        characterId,
      });
    }
  };

  const handleStartMatch = (
    finalizedLobby: LobbyState,
    heroes: Array<Character & { controllerId: string }>
  ) => {
    if (multiplayerRole !== 'host') return;
    lobbyStateRef.current = finalizedLobby;
    setLobbyState(finalizedLobby);
    setClaimedHeroes(heroes);
    void sessionRef.current?.sendBroadcast({
      type: 'LobbySnapshot',
      lobby: finalizedLobby,
    });
  };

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

  const renderContent = () => {
    if (multiplayerRole === 'singleplayer') {
      return (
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
      );
    }

    const inMatch = lobbyState?.phase === 'playing' && activeScenario !== null;
    if (inMatch && activeScenario) {
      return (
        <PlayAdventure
          scenario={activeScenario}
          partyGold={partyGold}
          inventory={inventory}
          logs={logs}
          initialSave={initialSave}
          multiplayerRole={multiplayerRole}
          localControllerId={localControllerId}
          p2pSession={p2pSession}
          claimedHeroes={claimedHeroes}
          lobbyState={lobbyState}
          initialWorldSnapshot={pendingWorldSnapshotRef.current}
          onRegisterWorldSnapshotHandler={registerWorldSnapshotHandler}
          onRegisterPeerIntentHandler={registerPeerIntentHandler}
          onRegisterIntentRejectedHandler={registerIntentRejectedHandler}
          onAwardLoot={onAwardLoot}
          onConsumeItem={onConsumeItem}
          onRestoreState={onRestoreState}
          onLog={onLog}
          onExitToStudio={onExitToStudio}
        />
      );
    }

    if (lobbyState && activeScenario) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            overflowY: 'auto',
            padding: 20,
            boxSizing: 'border-box',
          }}
        >
          <div style={{ maxWidth: 1100, margin: '0 auto' }}>
            <MultiplayerLobby
              scenario={activeScenario}
              lobbyState={lobbyState}
              localControllerId={localControllerId}
              isHost={multiplayerRole === 'host'}
              onClaimHero={handleClaimHero}
              onStartMatch={handleStartMatch}
              onLeaveLobby={onExitToStudio}
              errorMessage={lobbyError}
            />
          </div>
        </div>
      );
    }

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          boxSizing: 'border-box',
        }}
      >
        <div
          className="card"
          style={{
            maxWidth: 420,
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 12,
          }}
        >
          <div className="badge badge-purple">
            <Wifi size={13} /> Room {roomCode.toUpperCase()}
          </div>
          <Loader2 size={32} color="var(--gold)" />
          <h3 style={{ margin: 0, color: 'var(--gold)' }}>Connecting to Host...</h3>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--muted)' }}>
            Waiting for the Host&apos;s lobby state and scenario payload to arrive over P2P WebRTC.
          </p>
          {lobbyError && (
            <div style={{ fontSize: '0.82rem', color: '#fca5a5' }}>{lobbyError}</div>
          )}
          <button type="button" className="btn btn-sm btn-danger" onClick={onExitToStudio}>
            <LogOut size={14} /> Leave Room
          </button>
        </div>
      </div>
    );
  };

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: '#0b0e14', position: 'relative' }}>
      {renderContent()}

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

