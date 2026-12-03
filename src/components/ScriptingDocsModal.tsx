import React from 'react';
import { BookOpen, X } from 'lucide-react';

interface ScriptingDocsModalProps {
  onClose: () => void;
}

const codeStyle: React.CSSProperties = {
  background: '#0d1117',
  border: '1px solid var(--border)',
  borderRadius: 6,
  padding: '8px 10px',
  fontFamily: 'ui-monospace, Consolas, monospace',
  fontSize: '0.8rem',
  whiteSpace: 'pre-wrap',
  margin: '6px 0 0 0',
  color: '#e6edf3',
};

export const ScriptingDocsModal: React.FC<ScriptingDocsModalProps> = ({ onClose }) => {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 95,
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ maxWidth: 760, width: '100%', maxHeight: '86vh', overflowY: 'auto', borderColor: 'var(--cyan)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={18} color="var(--cyan)" />
            <h3 style={{ margin: 0 }}>Scripting Documentation (Python-Style &amp; Visual Graph)</h3>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.84rem' }}>
          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <strong style={{ color: 'var(--gold)' }}>1. Damage, Heal &amp; Shield (Unified Syntax)</strong>
            <div style={{ color: 'var(--muted)', marginTop: 2 }}>
              Pass a fixed number, a <code>min..max</code> range, or an unquoted math formula. Scopes: <code>target</code>, <code>self</code>, <code>all_enemies</code> (or <code>all_enemy</code>), <code>all_allies</code> (or <code>all_ally</code>).
            </div>
            <pre style={codeStyle}>{`dmg(10, self)
dmg(6..10, target)
dmg(10 * Burn.potency, target)
dmg(Burn.count * Burn.potency, all_enemy)
heal(5..9, self)
heal(Charge * 2, all_ally)
shield(4..7, self)
buff("ac", +2, 2, self)`}</pre>
          </div>

          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <strong style={{ color: 'var(--gold)' }}>2. Branches: if / elif / else &amp; Loops</strong>
            <div style={{ color: 'var(--muted)', marginTop: 2 }}>
              Use Python-style colons (<code>:</code>) and 2-space indentation.
            </div>
            <pre style={codeStyle}>{`if target.hp < 50%:
  dmg(12, target)
  log("Execution bonus!")
elif has_item("Sunstone Shard", 1):
  take_item("Sunstone Shard", 1)
  heal(10, self)
else:
  dmg(6..8, target)

for _ in range(2):
  dmg(4..6, target)`}</pre>
          </div>

          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <strong style={{ color: 'var(--gold)' }}>3. Variables &amp; Limbus-Style Stacks (Potency / Count)</strong>
            <div style={{ color: 'var(--muted)', marginTop: 2 }}>
              Reference variables directly in formulas with <code>Burn.potency</code>, <code>Burn.count</code>, <code>actor.hp</code>, <code>target.ac</code>, or <code>global.Doom.value</code>.
            </div>
            <pre style={codeStyle}>{`add_stack("Burn", 3, 2, target)
set_stack("Burn", 0, 0, self)
add_var("global", "Doom", 1)
set_var("local", "Charge", 5, self)
deal_var("local", "Burn", "potency", target)`}</pre>
          </div>

          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <strong style={{ color: 'var(--gold)' }}>4. Items &amp; Weighted Multi-Coin Flips</strong>
            <pre style={codeStyle}>{`if has_item("Key", 1):
  take_item("Key", 1)
  give_item("Crimson Vitality Vial", 1)

flip_coins(2, "50 + Sanity * 2"):
  if_heads:
    dmg(8..12, target)
  if_tails:
    log("Tails!")`}</pre>
          </div>

          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <strong style={{ color: 'var(--gold)' }}>5. Supported Conditions &amp; Tips</strong>
            <div style={{ color: 'var(--muted)', marginTop: 4 }}>
              • Conditions: <code>target.hp &lt; 50%</code>, <code>actor.hp &gt; 30%</code>, <code>has_item("Name", 1)</code>, <code>target.Burn.count &gt; 0</code>, <code>global.Doom.value &gt;= 3</code>, <code>coin == "Heads"</code>, <code>d20 &gt;= 12</code>.<br />
              • <strong>Autocomplete</strong>: Start typing in Script mode (e.g. <code>b</code>, <code>d</code>, <code>i</code>, <code>has</code>) and press <strong>Tab / Enter</strong> to insert.<br />
              • <strong>Visual Graph</strong>: Click <strong>Edit Visual Graph</strong> to drag nodes and drag wires from output pins (<code>●</code>) to input pins (<code>●</code>).
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
