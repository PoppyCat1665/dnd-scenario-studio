import React from 'react';
import { BookOpen, X } from 'lucide-react';

interface DocsModalProps {
  onClose: () => void;
}

const DOC_SECTIONS = [
  {
    title: '1. Damage, Heal & Shield (Unified Syntax)',
    desc: 'Works with fixed numbers, predetermined ranges (min..max), or math/variable formulas — no quotes needed.',
    code: `dmg(10, self)
dmg(6..10, target)
dmg(10 * Burn.potency, target)
dmg(Burn.count * Burn.potency, all_enemy)
heal(5..9, self)
heal(Charge * 2, all_ally)
shield(4..7, self)`,
  },
  {
    title: '2. Targets (Scopes)',
    desc: 'Use any of these as the second argument:',
    code: `target       # Selected enemy / target
self         # The caster / unit running the script
all_enemy    # All living enemies (or all_enemies)
all_ally     # All living allies (or all_allies)`,
  },
  {
    title: '3. Python-Style Branching (if / elif / else)',
    desc: 'Use 2-space indentation and colons just like Python.',
    code: `if has_item("Sunstone Shard", 1):
  take_item("Sunstone Shard", 1)
  dmg(15..20, target)
  log("Sunstone unleashed!")
elif target.hp < 50%:
  dmg(Burn.potency * 2, target)
else:
  dmg(6..10, target)`,
  },
  {
    title: '4. Limbus-Style Stacks & Variables',
    desc: 'Create Local (Potency + Count or Single) and Global variables in "Rules, Vars & Hooks".',
    code: `add_stack("Burn", 3, 2, target)   # +3 Potency, +2 Count
set_stack("Burn", 0, 0, self)     # Reset Burn
add_var("global", "Doom", 1)      # +1 to global Doom
set_var("local", "Charge", 5, self)
if target.Burn.count > 0:
  dmg(Burn.potency, target)`,
  },
  {
    title: '5. Weighted Multi-Coin Flips',
    desc: 'Scale Heads % using any variable or stack (clamped 0–100%).',
    code: `flip_coins(2, "50 + Sanity * 2"):
  if_heads:
    dmg(8..12, target)
  if_tails:
    log("Tails — missed!")`,
  },
  {
    title: '6. Items, Loops & Narrative Logs',
    desc: 'Check/give/take items, repeat blocks, or print custom messages.',
    code: `give_item("Crimson Vitality Vial", 1)
for _ in range(2):
  dmg(4..6, target)
log("Double strike!")`,
  },
];

export const DocsModal: React.FC<DocsModalProps> = ({ onClose }) => {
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
        style={{ maxWidth: 680, width: '100%', maxHeight: '85vh', overflowY: 'auto', borderColor: 'var(--cyan)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={18} color="var(--cyan)" />
            <h3 style={{ margin: 0 }}>Scripting Documentation</h3>
            <span className="badge badge-cyan">Python-Style + Visual Graph</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {DOC_SECTIONS.map((sec) => (
            <div key={sec.title} className="card" style={{ background: 'var(--surface-2)' }}>
              <strong style={{ color: 'var(--gold)', fontSize: '0.92rem' }}>{sec.title}</strong>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: '4px 0 8px 0' }}>{sec.desc}</div>
              <pre
                style={{
                  margin: 0,
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  fontFamily: 'ui-monospace, Consolas, monospace',
                  fontSize: '0.78rem',
                  overflowX: 'auto',
                  color: '#e6edf3',
                }}
              >
                {sec.code}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
