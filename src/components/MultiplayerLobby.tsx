import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Lock,
  LogOut,
  Play,
  Shield,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { buildInviteUrl, finalizeLobbyStart } from '../engine/p2pTransport';
import type { LobbyState } from '../types/multiplayer';
import type { Character, Scenario } from '../types/scenario';

export interface MultiplayerLobbyProps {
  scenario: Scenario;
  lobbyState: LobbyState;
  localControllerId: string;
  isHost: boolean;
  onClaimHero: (characterId: string | null) => void;
  onStartMatch: (
    lobbyState: LobbyState,
    claimedHeroes: Array<Character & { controllerId: string }>,
  ) => void;
  onLeaveLobby?: () => void;
  inviteUrl?: string;
  errorMessage?: string | null;
}

export function MultiplayerLobby({
  scenario,
  lobbyState,
  localControllerId,
  isHost,
  onClaimHero,
  onStartMatch,
  onLeaveLobby,
  inviteUrl,
  errorMessage,
}: MultiplayerLobbyProps) {
  const [copiedInvite, setCopiedInvite] = useState(false);

  const resolvedInviteUrl = useMemo(
    () => inviteUrl ?? buildInviteUrl(lobbyState.roomCode),
    [inviteUrl, lobbyState.roomCode],
  );

  useEffect(() => {
    if (!copiedInvite) return;
    const timer = window.setTimeout(() => setCopiedInvite(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedInvite]);

  const playerByControllerId = useMemo(() => {
    const map = new Map<string, LobbyState['players'][number]>();
    for (const player of lobbyState.players) {
      map.set(player.controllerId, player);
    }
    return map;
  }, [lobbyState.players]);

  const localPlayer = playerByControllerId.get(localControllerId);
  const localClaimedHeroId = localPlayer?.claimedHeroId ?? null;
  const claimedCount = Object.keys(lobbyState.heroClaims).length;
  const isLobbyPhase = lobbyState.phase === 'lobby';

  const handleCopyInvite = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(resolvedInviteUrl);
        setCopiedInvite(true);
      }
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  const handleStart = () => {
    if (!isHost || !isLobbyPhase || claimedCount === 0) {
      return;
    }
    const finalized = finalizeLobbyStart(lobbyState, scenario);
    onStartMatch(finalized.lobbyState, finalized.claimedHeroes);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        className="card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--gold)' }}>
              {scenario.meta.name}
            </h2>
            <span className="badge badge-gold">Room: {lobbyState.roomCode}</span>
            <span className="badge badge-purple">
              {isHost ? 'Host' : 'Peer'} · {isLobbyPhase ? 'Lobby Draft' : 'In Match'}
            </span>
          </div>
          <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
            Each connected player claims 1 hero from the scenario roster. Unclaimed heroes remain
            benched when the match starts.
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleCopyInvite}
            title={resolvedInviteUrl}
          >
            {copiedInvite ? <Check size={14} color="var(--emerald)" /> : <Copy size={14} />}
            {copiedInvite ? 'Copied Invite Link' : 'Copy Invite Link'}
          </button>

          {onLeaveLobby && (
            <button type="button" className="btn btn-sm btn-danger" onClick={onLeaveLobby}>
              <LogOut size={14} />
              Leave Lobby
            </button>
          )}
        </div>
      </div>

      <div
        className="card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
          padding: '10px 14px',
          background: 'var(--surface-2)',
        }}
      >
        <span style={{ fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 600 }}>
          Invite URL:
        </span>
        <code
          style={{
            flex: 1,
            minWidth: 200,
            fontSize: '0.8rem',
            color: 'var(--cyan)',
            wordBreak: 'break-all',
          }}
        >
          {resolvedInviteUrl}
        </code>
      </div>

      {errorMessage && (
        <div
          className="card"
          style={{
            borderColor: 'rgba(239, 68, 68, 0.5)',
            background: 'var(--crimson-soft)',
            color: '#fca5a5',
            fontSize: '0.88rem',
          }}
        >
          {errorMessage}
        </div>
      )}

      <div className="split-layout-wide">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Users size={16} color="var(--cyan)" />
              <span>Players ({lobbyState.players.length})</span>
            </div>
            <span className="badge">{claimedCount} claimed</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lobbyState.players.map((player) => {
              const isLocal = player.controllerId === localControllerId;
              const claimedHero = player.claimedHeroId
                ? scenario.characters.find((c) => c.id === player.claimedHeroId)
                : undefined;

              return (
                <div
                  key={player.controllerId}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--surface-2)',
                    border: `1px solid ${isLocal ? 'var(--gold)' : 'var(--border)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                      {player.isHost && <Crown size={14} color="var(--gold)" />}
                      <span>
                        {player.displayName}
                        {isLocal ? ' (You)' : ''}
                      </span>
                    </div>
                    <span
                      className={`badge ${player.connected ? 'badge-emerald' : 'badge-crimson'}`}
                    >
                      {player.connected ? <Wifi size={11} /> : <WifiOff size={11} />}
                      {player.connected ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                    Hero: {claimedHero ? claimedHero.name : 'Unclaimed'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {scenario.characters.length === 0 ? (
            <div className="card" style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
              No playable heroes are defined in this scenario&apos;s roster.
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                gap: 12,
              }}
            >
              {scenario.characters.map((character) => {
              const ownerControllerId = lobbyState.heroClaims[character.id];
              const ownerPlayer = ownerControllerId
                ? playerByControllerId.get(ownerControllerId)
                : undefined;
              const isClaimedByLocal = ownerControllerId === localControllerId;
              const isClaimedByOther =
                Boolean(ownerControllerId) && ownerControllerId !== localControllerId;

              return (
                <div
                  key={character.id}
                  className="card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10,
                    opacity: isClaimedByOther ? 0.55 : 1,
                    borderColor: isClaimedByLocal
                      ? 'var(--gold)'
                      : isClaimedByOther
                        ? 'var(--border)'
                        : 'var(--border)',
                    background: isClaimedByLocal ? 'var(--gold-soft)' : 'var(--surface)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '1rem' }}>{character.name}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                          {character.role} · Lv {character.level}
                        </div>
                      </div>

                      {isClaimedByLocal && (
                        <span className="badge badge-gold">
                          <UserCheck size={12} />
                          Yours
                        </span>
                      )}
                      {isClaimedByOther && (
                        <span className="badge">
                          <Lock size={12} />
                          {ownerPlayer?.displayName ?? 'Locked'}
                          {ownerPlayer && !ownerPlayer.connected ? ' (Offline)' : ''}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 6,
                        fontSize: '0.76rem',
                        color: 'var(--muted)',
                      }}
                    >
                      <span className="badge">HP {character.maxHp}</span>
                      {character.maxSp !== undefined && (
                        <span className="badge">SP {character.maxSp}</span>
                      )}
                      {character.maxMana !== undefined && (
                        <span className="badge">MP {character.maxMana}</span>
                      )}
                      <span className="badge">
                        <Shield size={11} /> AC {character.ac}
                      </span>
                      <span className="badge">{character.skills.length} skills</span>
                    </div>

                    {character.backstory && (
                      <div
                        style={{
                          fontSize: '0.78rem',
                          color: 'var(--muted)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {character.backstory}
                      </div>
                    )}
                  </div>

                  <div>
                    {isClaimedByLocal ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ width: '100%', justifyContent: 'center' }}
                        disabled={!isLobbyPhase}
                        onClick={() => onClaimHero(null)}
                      >
                        Unclaim Hero
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`btn btn-sm ${isClaimedByOther ? '' : 'btn-primary'}`}
                        style={{ width: '100%', justifyContent: 'center' }}
                        disabled={isClaimedByOther || !isLobbyPhase}
                        onClick={() => onClaimHero(character.id)}
                      >
                        {isClaimedByOther
                          ? `Claimed by ${ownerPlayer?.displayName ?? 'Player'}`
                          : localClaimedHeroId
                            ? 'Switch to This Hero'
                            : 'Claim Hero'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          )}

          <div
            className="card"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
              {claimedCount === 0
                ? 'At least 1 hero must be claimed before starting the match.'
                : `${claimedCount} of ${scenario.characters.length} heroes claimed.`}
            </div>

            {isHost ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!isLobbyPhase || claimedCount === 0}
                onClick={handleStart}
              >
                <Play size={15} />
                Start Match
              </button>
            ) : (
              <span className="badge badge-purple">Waiting for Host to start the match...</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
