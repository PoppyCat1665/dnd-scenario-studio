import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Dices,
  EyeOff,
  Loader2,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { CombatantState } from '../types/scenario';
import type {
  AiDmChatMessage,
  AiDmConfig,
  AiDmProvider,
  AiDmReasoningTier,
  AiDmTonePreset,
  DmWorldNote,
} from '../types/aiDm';
import {
  AI_DM_PROVIDER_DEFAULTS,
  fetchDeepSeekModels,
  fetchGeminiModels,
  supportsGeminiThinkingLevel,
} from '../engine/aiDmEngine';

interface AiDmDrawerProps {
  open: boolean;
  config: AiDmConfig;
  configOpen: boolean;
  onClose: () => void;
  onChangeConfig: (next: AiDmConfig) => void;
  onChangeConfigOpen: (open: boolean) => void;
  actors: CombatantState[];
  selectedActorId: string;
  onChangeActorId: (id: string) => void;
  messages: AiDmChatMessage[];
  dmWorldNotes: DmWorldNote[];
  rollingSummary: string;
  snapshotCount: number;
  busyPhase: string | null;
  errorMsg: string | null;
  onSubmitAction: (actionText: string) => void;
  onManualOracle: (locationHint: string) => void;
  onUndoLastAiEdit: () => void;
  onClearChat: () => void;
}

const TONE_LABELS: Record<AiDmTonePreset, { label: string; color: string; hint: string }> = {
  story: {
    label: 'Story Mode',
    color: 'var(--emerald)',
    hint: 'Forgiving narrative pacing & softer hazards.',
  },
  neutral: {
    label: 'Neutral Referee',
    color: 'var(--cyan)',
    hint: 'Fair tabletop adjudication & proportional consequences.',
  },
  brutal_osr: {
    label: 'Brutal OSR',
    color: 'var(--crimson)',
    hint: 'No plot armor. Deadly traps & unforgiving world truth.',
  },
};

export const AiDmDrawer: React.FC<AiDmDrawerProps> = ({
  open,
  config,
  configOpen,
  onClose,
  onChangeConfig,
  onChangeConfigOpen,
  actors,
  selectedActorId,
  onChangeActorId,
  messages,
  dmWorldNotes,
  rollingSummary,
  snapshotCount,
  busyPhase,
  errorMsg,
  onSubmitAction,
  onManualOracle,
  onUndoLastAiEdit,
  onClearChat,
}) => {
  const [inputText, setInputText] = useState('');
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [oracleInput, setOracleInput] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelsErr, setFetchModelsErr] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, open, busyPhase]);

  if (!open) return null;

  const providerMeta = AI_DM_PROVIDER_DEFAULTS[config.provider];
  const needsKey = providerMeta.requiresKey && !config.apiKey.trim();
  const toneMeta = TONE_LABELS[config.tonePreset];
  const reasoningTier: AiDmReasoningTier = config.reasoningTier ?? 'medium';

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setFetchModelsErr(null);
    try {
      const models =
        config.provider === 'deepseek'
          ? await fetchDeepSeekModels(config.baseUrl, config.apiKey)
          : await fetchGeminiModels(config.baseUrl, config.apiKey);
      setFetchedModels(models);
      if (models.length === 0) {
        setFetchModelsErr('No compatible models returned.');
      }
    } catch (err) {
      setFetchModelsErr(err instanceof Error ? err.message : 'Failed to fetch models.');
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSend = () => {
    const trimmed = inputText.trim();
    if (!trimmed || busyPhase) return;
    setInputText('');
    onSubmitAction(trimmed);
  };

  return (
    <>
      <div
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          bottom: 0,
          width: 'min(420px, 94vw)',
          zIndex: 48,
          background: 'rgba(13, 17, 23, 0.96)',
          backdropFilter: 'blur(12px)',
          borderLeft: '1px solid rgba(168, 85, 247, 0.45)',
          boxShadow: '-12px 0 32px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            background: 'rgba(22, 27, 34, 0.9)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge badge-purple" style={{ fontSize: '0.74rem' }}>
              <Bot size={12} /> AI GM
            </span>
            <span
              className="badge"
              style={{
                fontSize: '0.68rem',
                color: toneMeta.color,
                borderColor: toneMeta.color,
              }}
            >
              {toneMeta.label}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={snapshotCount === 0 || Boolean(busyPhase)}
              onClick={onUndoLastAiEdit}
              title="Revert map, inventory, HP & entities to before the last AI edit"
            >
              <Undo2 size={13} color={snapshotCount > 0 ? 'var(--gold)' : 'var(--muted)'} />
              Undo ({snapshotCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeConfigOpen(true)}
              title="Configure AI GM Provider, API Key, Model & Tone"
            >
              <Settings size={13} color="var(--cyan)" />
            </button>
            <button type="button" className="btn btn-sm" onClick={onClose} title="Hide AI GM Drawer">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Collapsible DM Behind-the-Screen Notes (Hidden from players by default) */}
        <div style={{ borderBottom: '1px solid var(--border)', background: 'rgba(18, 22, 30, 0.85)' }}>
          <button
            type="button"
            onClick={() => setNotesExpanded((v) => !v)}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 12px',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              fontSize: '0.78rem',
              color: '#cbd5e1',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <EyeOff size={13} color="var(--purple)" />
              GM Behind-the-Screen Notes ({dmWorldNotes.length})
            </span>
            {notesExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>

          {notesExpanded && (
            <div style={{ padding: '0 12px 10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  value={oracleInput}
                  onChange={(e) => setOracleInput(e.target.value)}
                  placeholder="Unscripted area (e.g. Rusted Sewer Grate)"
                  style={{ flex: 1, fontSize: '0.76rem', padding: '5px 8px' }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && oracleInput.trim() && !busyPhase) {
                      onManualOracle(oracleInput.trim());
                      setOracleInput('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!oracleInput.trim() || Boolean(busyPhase)}
                  onClick={() => {
                    if (!oracleInput.trim()) return;
                    onManualOracle(oracleInput.trim());
                    setOracleInput('');
                  }}
                  title="Roll 2d6 Oracle and generate hidden ground truth BEFORE players test anything"
                >
                  <Dices size={13} color="var(--gold)" /> 2d6 Oracle
                </button>
              </div>

              {rollingSummary && (
                <div
                  style={{
                    fontSize: '0.73rem',
                    color: '#94a3b8',
                    background: 'rgba(13, 17, 23, 0.85)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '6px 8px',
                  }}
                >
                  <strong style={{ color: 'var(--cyan)' }}>Rolling Memory:</strong> {rollingSummary}
                </div>
              )}

              <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {dmWorldNotes.length === 0 ? (
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                    No hidden notes yet. Probing unscripted locations auto-rolls the 2d6 Oracle behind the screen.
                  </div>
                ) : (
                  dmWorldNotes.map((n) => (
                    <div
                      key={n.id}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        background: 'rgba(88, 28, 135, 0.16)',
                        border: '1px solid rgba(168, 85, 247, 0.3)',
                        fontSize: '0.75rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                        <strong style={{ color: '#e9d5ff' }}>{n.locationHint}</strong>
                        <span className="badge badge-gold" style={{ fontSize: '0.64rem' }}>
                          2d6: {n.oracleRolls[0]}+{n.oracleRolls[1]} = {n.oracleTotal}
                        </span>
                      </div>
                      <div style={{ color: '#cbd5e1' }}>{n.truth}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Feed */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {needsKey && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'rgba(234, 179, 8, 0.12)',
                border: '1px solid rgba(234, 179, 8, 0.45)',
                fontSize: '0.8rem',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div>
                <strong>API Key Needed ({providerMeta.label})</strong>: Settings are saved locally in your browser&apos;s{' '}
                <code>localStorage</code>.
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => onChangeConfigOpen(true)}>
                <Settings size={13} /> Open AI GM Config
              </button>
            </div>
          )}

          {messages.length === 0 && (
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                border: '1px dashed var(--border)',
                color: 'var(--muted)',
                fontSize: '0.8rem',
                lineHeight: 1.5,
              }}
            >
              <strong style={{ color: '#e2e8f0' }}>Free-Form Action Mode</strong>
              <br />
              Describe any unscripted move—in exploration or combat—like:
              <ul style={{ margin: '6px 0 0 16px', padding: 0 }}>
                <li>&ldquo;Throw my broadsword at the enemy before combat starts&rdquo;</li>
                <li>&ldquo;Pry open the rusted grate and climb into the sewer&rdquo;</li>
                <li>&ldquo;Kick over the lantern to set oil tiles ablaze&rdquo;</li>
              </ul>
            </div>
          )}

          {messages.map((msg) => {
            const isPlayer = msg.role === 'player';
            const isSys = msg.role === 'system';
            return (
              <div
                key={msg.id}
                style={{
                  alignSelf: isPlayer ? 'flex-end' : 'stretch',
                  maxWidth: isPlayer ? '88%' : '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: isPlayer
                    ? 'rgba(56, 189, 248, 0.14)'
                    : isSys
                    ? 'rgba(30, 41, 59, 0.65)'
                    : 'rgba(22, 27, 34, 0.95)',
                  border: `1px solid ${
                    isPlayer
                      ? 'rgba(56, 189, 248, 0.35)'
                      : isSys
                      ? 'var(--border)'
                      : 'rgba(168, 85, 247, 0.35)'
                  }`,
                  fontSize: '0.82rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ fontSize: '0.7rem', color: 'var(--muted)', display: 'flex', justifyContent: 'space-between' }}>
                  <strong style={{ color: isPlayer ? 'var(--cyan)' : isSys ? 'var(--gold)' : '#e9d5ff' }}>
                    {isPlayer ? msg.actorName || 'Player' : isSys ? 'System' : 'AI Game Master'}
                  </strong>
                  <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>

                <div style={{ whiteSpace: 'pre-wrap', color: '#f1f5f9' }}>{msg.text}</div>

                {msg.checkOutcome && msg.checkOutcome.checkType !== 'none' && (
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: msg.checkOutcome.success
                        ? 'rgba(16, 185, 129, 0.14)'
                        : 'rgba(239, 68, 68, 0.14)',
                      border: `1px solid ${
                        msg.checkOutcome.success ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)'
                      }`,
                      fontSize: '0.74rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong>
                        {msg.checkOutcome.checkType === 'dice_d20'
                          ? `Pure Luck d20 (${msg.checkOutcome.rollMode ?? 'normal'}): [${msg.checkOutcome.rolls?.join(', ')}] = ${msg.checkOutcome.total} vs DC ${msg.checkOutcome.dc}`
                          : `Weighted Coin Flip (${msg.checkOutcome.statLabel} ${msg.checkOutcome.statWeightDelta >= 0 ? '+' : ''}${msg.checkOutcome.statWeightDelta}%): ${msg.checkOutcome.coinResult} (${msg.checkOutcome.weightedPct}% Heads)`}
                      </strong>
                      <span
                        className={`badge ${msg.checkOutcome.success ? 'badge-emerald' : 'badge-crimson'}`}
                        style={{ fontSize: '0.66rem' }}
                      >
                        {msg.checkOutcome.isNat20
                          ? 'NAT 20'
                          : msg.checkOutcome.isNat1
                          ? 'NAT 1'
                          : msg.checkOutcome.success
                          ? 'SUCCESS'
                          : 'FAILED'}
                      </span>
                    </div>
                    {!msg.checkOutcome.success && (msg.checkOutcome.failDamageRolled ?? 0) > 0 && (
                      <div style={{ color: '#fca5a5' }}>
                        Hazard Roll ({msg.checkOutcome.failDamageNotation}): {msg.checkOutcome.failDamageRolled} dmg
                      </div>
                    )}
                  </div>
                )}

                {msg.mutationLogs && msg.mutationLogs.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {msg.mutationLogs.map((logLine, i) => (
                      <span
                        key={i}
                        className="badge"
                        style={{
                          fontSize: '0.68rem',
                          background: 'rgba(15, 23, 42, 0.85)',
                          color: '#7dd3fc',
                          whiteSpace: 'normal',
                        }}
                      >
                        {logLine}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {busyPhase && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(168, 85, 247, 0.14)',
                border: '1px solid rgba(168, 85, 247, 0.35)',
                fontSize: '0.78rem',
                color: '#e9d5ff',
              }}
            >
              <Loader2 size={14} /> {busyPhase}
            </div>
          )}

          {errorMsg && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.45)',
                fontSize: '0.76rem',
                color: '#fca5a5',
              }}
            >
              <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div ref={feedEndRef} />
        </div>

        {/* Action Composer */}
        <div
          style={{
            padding: 10,
            borderTop: '1px solid var(--border)',
            background: 'rgba(22, 27, 34, 0.95)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {actors.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.74rem' }}>
              <span className="muted">Acting Hero:</span>
              <select
                value={selectedActorId}
                onChange={(e) => onChangeActorId(e.target.value)}
                style={{ flex: 1, fontSize: '0.75rem', padding: '3px 6px' }}
              >
                {actors.map((h) => (
                  <option key={h.instanceId} value={h.instanceId}>
                    {h.name} (LV.{h.level ?? 1} · {h.currentHp}/{h.maxHp} HP)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={inputText}
              disabled={Boolean(busyPhase)}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="What do you attempt?"
              style={{ flex: 1, fontSize: '0.82rem', padding: '7px 10px' }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!inputText.trim() || Boolean(busyPhase)}
              onClick={handleSend}
            >
              <Send size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Config Modal */}
      {configOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 65,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 480, width: '100%', borderColor: 'var(--cyan)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sparkles size={16} color="var(--cyan)" /> AI GM Config (localStorage)
              </h3>
              <button type="button" className="btn btn-sm" onClick={() => onChangeConfigOpen(false)}>
                Done
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.82rem' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">LLM Provider</span>
                <select
                  value={config.provider}
                  onChange={(e) => {
                    const nextProv = e.target.value as AiDmProvider;
                    const defs = AI_DM_PROVIDER_DEFAULTS[nextProv];
                    setFetchedModels([]);
                    setFetchModelsErr(null);
                    onChangeConfig({
                      ...config,
                      provider: nextProv,
                      baseUrl: defs.baseUrl,
                      model: defs.model,
                    });
                  }}
                >
                  <option value="gemini">Google Gemini API</option>
                  <option value="deepseek">DeepSeek API</option>
                  <option value="openai_compatible">OpenAI-Compatible (OpenRouter / OpenAI)</option>
                  <option value="ollama">Local Ollama (http://localhost:11434)</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Model ID</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="text"
                    style={{ flex: 1, minWidth: 0 }}
                    value={config.model}
                    onChange={(e) => onChangeConfig({ ...config, model: e.target.value })}
                    placeholder={providerMeta.model}
                  />
                  {(config.provider === 'gemini' || config.provider === 'deepseek') && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleFetchModels}
                      disabled={fetchingModels}
                      title="Fetch available models using your API key"
                    >
                      {fetchingModels ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Fetch Models
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                  {(config.provider === 'gemini'
                    ? ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite']
                    : config.provider === 'deepseek'
                    ? ['deepseek-chat', 'deepseek-reasoner']
                    : config.provider === 'ollama'
                    ? ['llama3.1', 'qwen2.5', 'mistral']
                    : ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet', 'google/gemini-2.5-flash-lite']
                  ).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn btn-sm ${config.model === m ? 'btn-primary' : ''}`}
                      onClick={() => onChangeConfig({ ...config, model: m })}
                      style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                {(config.provider === 'gemini' || config.provider === 'deepseek') && fetchModelsErr && (
                  <div style={{ fontSize: '0.74rem', color: 'var(--crimson)', marginTop: 2 }}>
                    {fetchModelsErr}
                  </div>
                )}
                {(config.provider === 'gemini' || config.provider === 'deepseek') && fetchedModels.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <div className="muted" style={{ fontSize: '0.7rem', marginBottom: 4 }}>
                      Fetched Models ({fetchedModels.length})
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 4,
                        maxHeight: 92,
                        overflowY: 'auto',
                        padding: 4,
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                        background: 'var(--bg)',
                      }}
                    >
                      {fetchedModels.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`btn btn-sm ${config.model === m ? 'btn-primary' : ''}`}
                          onClick={() => onChangeConfig({ ...config, model: m })}
                          style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </label>

              <div>
                <div className="muted" style={{ marginBottom: 4 }}>
                  Reasoning Tier{' '}
                  <span style={{ fontSize: '0.7rem', opacity: 0.8 }}>
                    {config.provider === 'gemini' && supportsGeminiThinkingLevel(config.model)
                      ? '(Active: Gemini 3+/4 thinkingLevel)'
                      : '(Applies to Gemini 3+ / 4 models)'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {(['low', 'medium', 'high'] as AiDmReasoningTier[]).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`btn btn-sm ${reasoningTier === tier ? 'btn-primary' : ''}`}
                      onClick={() => onChangeConfig({ ...config, reasoningTier: tier })}
                      style={{ justifyContent: 'center', textTransform: 'capitalize' }}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Base URL</span>
                <input
                  type="text"
                  value={config.baseUrl}
                  onChange={(e) => onChangeConfig({ ...config, baseUrl: e.target.value })}
                  placeholder={providerMeta.baseUrl}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">
                  API Key {config.provider === 'ollama' ? '(Optional for local Ollama)' : '(Stored strictly in localStorage)'}
                </span>
                <input
                  type="password"
                  value={config.apiKey}
                  onChange={(e) => onChangeConfig({ ...config, apiKey: e.target.value })}
                  placeholder={config.provider === 'gemini' ? 'AIza...' : 'sk-...'}
                />
              </label>

              <div>
                <div className="muted" style={{ marginBottom: 4 }}>GM Tone / Cruelty Preset</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {(['story', 'neutral', 'brutal_osr'] as AiDmTonePreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`btn btn-sm ${config.tonePreset === preset ? 'btn-primary' : ''}`}
                      onClick={() => onChangeConfig({ ...config, tonePreset: preset })}
                      style={{ justifyContent: 'center' }}
                    >
                      {TONE_LABELS[preset].label}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: 4 }}>
                  {toneMeta.hint}
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 10,
                  borderTop: '1px solid var(--border)',
                  marginTop: 4,
                }}
              >
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    onClearChat();
                    onChangeConfigOpen(false);
                  }}
                >
                  <Trash2 size={13} /> Clear AI Chat &amp; Notes
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onChangeConfigOpen(false)}>
                  Save &amp; Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
