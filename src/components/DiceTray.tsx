import React, { useState } from 'react';
import { Coins, Dices, Trash2 } from 'lucide-react';
import { rollDice, tossCoin, type RollMode } from '../engine/dice';
import type { ScenarioRules, SessionLogEntry } from '../types/scenario';

interface DiceTrayProps {
  logs: SessionLogEntry[];
  rules?: ScenarioRules;
  onLog: (entry: Omit<SessionLogEntry, 'id' | 'timestamp'>) => void;
  onClearLogs: () => void;
}

const DEFAULT_DICE = [4, 6, 8, 10, 12, 20, 100];

export const DiceTray: React.FC<DiceTrayProps> = ({ logs, rules, onLog, onClearLogs }) => {
  const diceSides = rules?.customDiceSides && rules.customDiceSides.length > 0 ? rules.customDiceSides : DEFAULT_DICE;
  const [count, setCount] = useState(1);
  const [modifier, setModifier] = useState(0);
  const [mode, setMode] = useState<RollMode>('normal');
  const [dcText, setDcText] = useState('');
  const [lastResult, setLastResult] = useState<string>('Ready to roll for luck actions.');
  const [animKind, setAnimKind] = useState<'none' | 'dice' | 'coin'>('none');
  const [displayValue, setDisplayValue] = useState<string>('—');
  const [displayPass, setDisplayPass] = useState<boolean | undefined>(undefined);
  const [animKey, setAnimKey] = useState(0);

  const handleRoll = (sides: number) => {
    const dc = dcText.trim() !== '' ? Number(dcText) : undefined;
    const res = rollDice(sides, count, modifier, mode, dc);
    const modStr = modifier === 0 ? '' : modifier > 0 ? ` + ${modifier}` : ` - ${Math.abs(modifier)}`;
    const modeStr = mode === 'normal' ? '' : ` (${mode})`;
    const dcStr = typeof res.success === 'boolean' ? ` vs DC ${res.dc} -> ${res.success ? 'PASS' : 'FAIL'}` : '';
    const detail = `Rolled ${res.count}d${res.sides}${modStr}${modeStr}: [${res.rolls.join(', ')}]${
      res.altRolls ? ` vs [${res.altRolls.join(', ')}]` : ''
    } = ${res.total}${dcStr}`;

    setAnimKind('dice');
    setAnimKey((k) => k + 1);
    setDisplayPass(undefined);

    let ticks = 0;
    const interval = setInterval(() => {
      ticks += 1;
      setDisplayValue(String(Math.floor(Math.random() * sides) + 1));
      if (ticks >= 7) {
        clearInterval(interval);
        setDisplayValue(String(res.total));
        setDisplayPass(res.success);
        setLastResult(detail);
        onLog({
          category: 'dice_luck',
          title: `Luck Roll: ${res.count}d${res.sides}${modStr} = ${res.total}`,
          details: [detail],
        });
      }
    }, 65);
  };

  const handleCoin = () => {
    const outcome = tossCoin();
    const detail = `Coin Toss landed on: ${outcome}`;
    setAnimKind('coin');
    setAnimKey((k) => k + 1);
    setDisplayPass(undefined);
    setDisplayValue('...');

    setTimeout(() => {
      setDisplayValue(outcome.toUpperCase());
      setLastResult(detail);
      onLog({
        category: 'coin_toss',
        title: `Coin Toss: ${outcome}`,
        details: [detail],
      });
    }, 550);
  };

  return (
    <aside className="tray-pane">
      <div className="card" style={{ background: 'var(--surface-2)' }}>
        <h3 style={{ margin: '0 0 10px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Dices size={17} color="var(--gold)" /> Luck Dice & Coin Toss
        </h3>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 8 }}>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>Count</label>
            <input
              type="number"
              min={1}
              max={20}
              style={{ width: '100%' }}
              value={count}
              onChange={(e) => setCount(Math.max(1, Number(e.target.value)))}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>Mod</label>
            <input
              type="number"
              style={{ width: '100%' }}
              value={modifier}
              onChange={(e) => setModifier(Number(e.target.value))}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>DC (opt)</label>
            <input
              type="number"
              placeholder="—"
              style={{ width: '100%' }}
              value={dcText}
              onChange={(e) => setDcText(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 4, marginBottom: 10 }}>
          {(['normal', 'advantage', 'disadvantage'] as RollMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`btn btn-sm ${mode === m ? 'btn-primary' : ''}`}
              style={{ flex: 1, justifyContent: 'center', textTransform: 'capitalize' }}
              onClick={() => setMode(m)}
            >
              {m === 'advantage' ? 'Adv' : m === 'disadvantage' ? 'Disadv' : 'Normal'}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {diceSides.map((s) => (
            <button key={s} type="button" className="btn btn-sm" onClick={() => handleRoll(s)}>
              d{s}
            </button>
          ))}
          <button type="button" className="btn btn-sm btn-primary" onClick={handleCoin}>
            <Coins size={13} /> Coin Toss
          </button>
        </div>

        {/* Visual Animated Result Box */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 12px',
            borderRadius: 8,
            background: 'var(--bg)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            key={animKey}
            className={animKind === 'dice' ? 'anim-dice-tumble' : animKind === 'coin' ? 'anim-coin-spin' : ''}
            style={{
              minWidth: 54,
              height: 54,
              padding: '0 8px',
              borderRadius: animKind === 'coin' ? '50%' : 10,
              background:
                displayPass === true
                  ? 'var(--emerald-soft)'
                  : displayPass === false
                  ? 'var(--crimson-soft)'
                  : 'var(--gold-soft)',
              border: `2px solid ${
                displayPass === true
                  ? 'var(--emerald)'
                  : displayPass === false
                  ? 'var(--crimson)'
                  : 'var(--gold)'
              }`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: animKind === 'coin' ? '0.78rem' : '1.25rem',
              color:
                displayPass === true
                  ? 'var(--emerald)'
                  : displayPass === false
                  ? 'var(--crimson)'
                  : 'var(--gold)',
            }}
          >
            {displayValue}
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{lastResult}</div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: '0.9rem' }}>Session Log ({logs.length})</strong>
        <button type="button" className="btn btn-sm" onClick={onClearLogs}>
          <Trash2 size={12} /> Clear
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {logs.length === 0 ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
            No actions logged yet. Roll dice, toss a coin, open a chest, or auto-execute a skill.
          </div>
        ) : (
          logs.map((entry) => {
            const badgeClass =
              entry.category === 'auto_skill'
                ? 'badge-gold'
                : entry.category === 'dice_luck' || entry.category === 'coin_toss'
                ? 'badge-purple'
                : entry.category === 'loot_chest' || entry.category === 'item_use'
                ? 'badge-cyan'
                : 'badge-emerald';

            return (
              <div key={entry.id} style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: '0.8rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span className={`badge ${badgeClass}`}>{entry.category.replace('_', ' ')}</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>{entry.timestamp}</span>
                </div>
                <div style={{ fontWeight: 600, marginBottom: 2 }}>{entry.title}</div>
                {entry.details.map((d, i) => (
                  <div key={i} style={{ color: 'var(--muted)' }}>• {d}</div>
                ))}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
