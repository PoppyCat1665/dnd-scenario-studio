import React, { useMemo, useRef, useState } from 'react';
import { Check, Code2, Plus, Trash2, X } from 'lucide-react';
import type { ConditionExpr, EffectBlock, TargetScope } from '../types/scenario';
import { formatCondition, nextBlockId, parseCondition } from '../engine/scriptCodec';

interface GraphNode {
  id: string;
  kind:
    | 'start'
    | 'branch'
    | 'target_var'
    | 'damage'
    | 'heal'
    | 'shield'
    | 'coin_flip'
    | 'item_mod'
    | 'dict_mod'
    | 'var_mod'
    | 'log';
  x: number;
  y: number;
  title: string;
  // Payload fields
  min?: number;
  max?: number;
  formula?: string;
  scope?: TargetScope;
  conditionText?: string;
  coins?: number;
  headsChanceFormula?: string;
  itemOp?: 'give' | 'take';
  itemName?: string;
  quantity?: number;
  varName?: string;
  varScope?: 'global' | 'local';
  dictKey?: string;
  amount?: number;
  op?: 'add' | 'set';
  message?: string;
}

interface GraphEdge {
  id: string;
  fromNode: string;
  fromPort: 'next' | 'yes' | 'no' | 'heads' | 'tails';
  toNode: string;
}

interface NodeGraphModalProps {
  title: string;
  blocks: EffectBlock[];
  advancedMode: boolean;
  onSave: (blocks: EffectBlock[]) => void;
  onClose: () => void;
}

function blocksToGraph(blocks: EffectBlock[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [
    { id: 'n_start', kind: 'start', x: 60, y: 180, title: 'Triggered' },
  ];
  const edges: GraphEdge[] = [];

  const layoutSeq = (
    list: EffectBlock[],
    startX: number,
    startY: number,
    parentId: string,
    parentPort: GraphEdge['fromPort']
  ): { maxY: number } => {
    let curX = startX;
    let curY = startY;
    let prevId = parentId;
    let prevPort = parentPort;

    for (const b of list) {
      const nid = `gn_${b.id}_${Math.random().toString(36).slice(2, 5)}`;
      if (b.type === 'if') {
        nodes.push({
          id: nid,
          kind: 'branch',
          x: curX,
          y: curY,
          title: 'Branch',
          conditionText: formatCondition(b.condition),
        });
        edges.push({ id: `e_${prevId}_${nid}`, fromNode: prevId, fromPort: prevPort, toNode: nid });
        const yesRes = layoutSeq(b.thenBlocks, curX + 270, curY - 70, nid, 'yes');
        const noBlocks =
          b.elifBranches && b.elifBranches.length > 0
            ? [
                {
                  id: b.elifBranches[0].id,
                  type: 'if' as const,
                  condition: b.elifBranches[0].condition,
                  thenBlocks: b.elifBranches[0].blocks,
                  elifBranches: b.elifBranches.slice(1),
                  elseBlocks: b.elseBlocks,
                },
              ]
            : b.elseBlocks;
        const noRes = layoutSeq(noBlocks, curX + 270, Math.max(curY + 90, yesRes.maxY + 40), nid, 'no');
        curY = Math.max(curY + 160, noRes.maxY + 20);
        prevId = nid;
        prevPort = 'yes';
        break;
      }

      if (b.type === 'coin_flip') {
        nodes.push({
          id: nid,
          kind: 'coin_flip',
          x: curX,
          y: curY,
          title: 'Coin Flip',
          coins: b.coins,
          headsChanceFormula: b.headsChanceFormula,
        });
        edges.push({ id: `e_${prevId}_${nid}`, fromNode: prevId, fromPort: prevPort, toNode: nid });
        const hRes = layoutSeq(b.onHeads, curX + 270, curY - 60, nid, 'heads');
        const tRes = layoutSeq(b.onTails, curX + 270, Math.max(curY + 90, hRes.maxY + 40), nid, 'tails');
        curY = Math.max(curY + 160, tRes.maxY + 20);
        prevId = nid;
        prevPort = 'heads';
        break;
      }

      const node: GraphNode = {
        id: nid,
        kind:
          b.type === 'target_var' ||
          b.type === 'damage' ||
          b.type === 'heal' ||
          b.type === 'shield' ||
          b.type === 'item_mod' ||
          b.type === 'dict_mod' ||
          b.type === 'var_mod' ||
          b.type === 'log'
            ? b.type
            : 'log',
        x: curX,
        y: curY,
        title:
          b.type === 'target_var'
            ? 'Store Target (var)'
            : b.type === 'damage'
            ? 'Deal Damage'
            : b.type === 'heal'
            ? 'Heal'
            : b.type === 'shield'
            ? 'Add Shield'
            : b.type === 'item_mod'
            ? 'Give / Take Item'
            : b.type === 'dict_mod'
            ? 'Modify Dict'
            : b.type === 'var_mod'
            ? 'Write Variable'
            : 'Say a line',
        ...(b.type === 'target_var'
          ? { varName: b.varName, scope: b.scope }
          : b.type === 'damage' || b.type === 'heal' || b.type === 'shield'
          ? { min: b.min, max: b.max, formula: b.formula, scope: b.scope }
          : b.type === 'item_mod'
          ? { itemOp: b.op, itemName: b.itemName, quantity: b.quantity }
          : b.type === 'dict_mod'
          ? { varScope: b.varScope, varName: b.varName, dictKey: b.dictKey, amount: b.amount, op: b.op, scope: b.targetScope }
          : b.type === 'var_mod'
          ? { varName: b.varName, varScope: b.varScope, amount: b.amount, op: b.op, scope: b.targetScope }
          : b.type === 'log'
          ? { message: b.message }
          : { message: `[${b.type}]` }),
      };

      nodes.push(node);
      edges.push({ id: `e_${prevId}_${nid}`, fromNode: prevId, fromPort: prevPort, toNode: nid });
      curX += 260;
      prevId = nid;
      prevPort = 'next';
    }

    return { maxY: curY + 120 };
  };

  layoutSeq(blocks, 260, 160, 'n_start', 'next');
  return { nodes, edges };
}

function graphToBlocks(nodes: GraphNode[], edges: GraphEdge[]): EffectBlock[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const definedTargetVars = new Set(
    nodes.filter((n) => n.kind === 'target_var' && n.varName).map((n) => n.varName!)
  );
  const visited = new Set<string>();

  const compileChain = (fromId: string, port: GraphEdge['fromPort']): EffectBlock[] => {
    const edge = edges.find((e) => e.fromNode === fromId && e.fromPort === port);
    if (!edge) return [];
    const n = nodeMap.get(edge.toNode);
    if (!n || visited.has(n.id)) return [];
    visited.add(n.id);

    if (n.kind === 'branch') {
      const cond: ConditionExpr =
        parseCondition(n.conditionText ?? '', definedTargetVars) ?? {
          kind: 'hp_below_pct',
          subject: 'target',
          percent: 50,
        };
      return [
        {
          id: nextBlockId('if'),
          type: 'if',
          condition: cond,
          thenBlocks: compileChain(n.id, 'yes'),
          elifBranches: [],
          elseBlocks: compileChain(n.id, 'no'),
        },
      ];
    }

    if (n.kind === 'coin_flip') {
      return [
        {
          id: nextBlockId('coin'),
          type: 'coin_flip',
          coins: n.coins ?? 1,
          headsChanceFormula: n.headsChanceFormula ?? '50',
          onHeads: compileChain(n.id, 'heads'),
          onTails: compileChain(n.id, 'tails'),
        },
      ];
    }

    let blk: EffectBlock;
    if (n.kind === 'target_var') {
      blk = {
        id: nextBlockId('tvar'),
        type: 'target_var',
        varName: n.varName || 'Target1',
        scope: n.scope ?? 'ran_monster',
      };
    } else if (n.kind === 'damage' || n.kind === 'heal' || n.kind === 'shield') {
      blk = {
        id: nextBlockId(n.kind.slice(0, 3)),
        type: n.kind,
        min: n.min ?? 5,
        max: n.max ?? 9,
        formula: n.formula || undefined,
        scope: n.scope ?? 'target',
      };
    } else if (n.kind === 'item_mod') {
      blk = {
        id: nextBlockId('itm'),
        type: 'item_mod',
        op: n.itemOp ?? 'give',
        itemName: n.itemName ?? 'Sunstone Shard',
        quantity: n.quantity ?? 1,
      };
    } else if (n.kind === 'dict_mod') {
      blk = {
        id: nextBlockId('dict'),
        type: 'dict_mod',
        varScope: n.varScope ?? 'local',
        varName: n.varName ?? 'Burn',
        dictKey: n.dictKey ?? 'dmg',
        op: n.op ?? 'add',
        amount: n.amount ?? 3,
        targetScope: n.scope ?? 'target',
      };
    } else if (n.kind === 'var_mod') {
      blk = {
        id: nextBlockId('vmod'),
        type: 'var_mod',
        varScope: n.varScope ?? 'global',
        varName: n.varName ?? 'Doom',
        op: n.op ?? 'add',
        amount: n.amount ?? 1,
        targetScope: n.scope ?? 'self',
      };
    } else {
      blk = {
        id: nextBlockId('log'),
        type: 'log',
        message: n.message ?? '',
      };
    }

    return [blk, ...compileChain(n.id, 'next')];
  };

  return compileChain('n_start', 'next');
}

export const NodeGraphModal: React.FC<NodeGraphModalProps> = ({
  title,
  blocks,
  advancedMode,
  onSave,
  onClose,
}) => {
  const initial = useMemo(() => blocksToGraph(blocks), [blocks]);
  const [nodes, setNodes] = useState<GraphNode[]>(initial.nodes);
  const [edges, setEdges] = useState<GraphEdge[]>(initial.edges);
  const [dragging, setDragging] = useState<{ id: string; ox: number; oy: number } | null>(null);
  const [pendingWire, setPendingWire] = useState<{ nodeId: string; port: GraphEdge['fromPort'] } | null>(null);
  const [dragWire, setDragWire] = useState<{
    nodeId: string;
    port: GraphEdge['fromPort'];
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const addNode = (kind: GraphNode['kind']) => {
    const id = `gn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`;
    const base: GraphNode = {
      id,
      kind,
      x: 240 + (nodes.length % 4) * 45,
      y: 120 + (nodes.length % 5) * 45,
      title:
        kind === 'branch'
          ? 'Branch'
          : kind === 'damage'
          ? 'Deal Damage'
          : kind === 'heal'
          ? 'Heal'
          : kind === 'shield'
          ? 'Add Shield'
          : kind === 'coin_flip'
          ? 'Coin Flip'
          : kind === 'item_mod'
          ? 'Give / Take Item'
          : kind === 'dict_mod'
          ? 'Modify Dict'
          : kind === 'var_mod'
          ? 'Write Variable'
          : 'Say a line',
      min: 6,
      max: 10,
      scope: 'target',
      conditionText: 'has_item "Key" >= 1',
      coins: 1,
      headsChanceFormula: '50 + SP * 2',
      itemOp: 'give',
      itemName: 'Crimson Vial',
      quantity: 1,
      varName: 'Burn',
      varScope: 'local',
      dictKey: 'dmg',
      amount: 3,
      op: 'add',
      message: 'Hello adventurer!',
    };
    setNodes((prev) => [...prev, base]);
  };

  const updateNode = (id: string, patch: Partial<GraphNode>) => {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  };

  const deleteNode = (id: string) => {
    if (id === 'n_start') return;
    setNodes((prev) => prev.filter((n) => n.id !== id));
    setEdges((prev) => prev.filter((e) => e.fromNode !== id && e.toNode !== id));
  };

  const connectWire = (fromNode: string, fromPort: GraphEdge['fromPort'], targetNodeId: string) => {
    if (fromNode === targetNodeId) return;
    setEdges((prev) => [
      ...prev.filter((e) => !(e.fromNode === fromNode && e.fromPort === fromPort)),
      {
        id: `e_${fromNode}_${fromPort}_${targetNodeId}`,
        fromNode,
        fromPort,
        toNode: targetNodeId,
      },
    ]);
  };

  const connectTo = (targetNodeId: string) => {
    if (dragWire) {
      connectWire(dragWire.nodeId, dragWire.port, targetNodeId);
      setDragWire(null);
      setPendingWire(null);
      return;
    }
    if (!pendingWire || pendingWire.nodeId === targetNodeId) {
      setPendingWire(null);
      return;
    }
    connectWire(pendingWire.nodeId, pendingWire.port, targetNodeId);
    setPendingWire(null);
  };

  const startDragWire = (node: GraphNode, port: GraphEdge['fromPort']) => {
    const p = getPortXY(node, port);
    setPendingWire({ nodeId: node.id, port });
    setDragWire({ nodeId: node.id, port, x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  };

  const getPortXY = (node: GraphNode, port: GraphEdge['fromPort'] | 'in'): { x: number; y: number } => {
    if (port === 'in') return { x: node.x, y: node.y + 24 };
    if (port === 'yes' || port === 'heads') return { x: node.x + 220, y: node.y + 34 };
    if (port === 'no' || port === 'tails') return { x: node.x + 220, y: node.y + 58 };
    return { x: node.x + 220, y: node.y + 24 };
  };

  const paletteKinds: { kind: GraphNode['kind']; label: string; adv?: boolean }[] = [
    { kind: 'branch', label: 'Branch (If/Else)' },
    { kind: 'damage', label: 'Deal Damage' },
    { kind: 'heal', label: 'Heal' },
    { kind: 'shield', label: 'Add Shield' },
    { kind: 'item_mod', label: 'Give / Take Item' },
    { kind: 'log', label: 'Say a line' },
    { kind: 'coin_flip', label: 'Coin Flip (%)', adv: true },
    { kind: 'dict_mod', label: 'Dict {key: val}', adv: true },
    { kind: 'var_mod', label: 'Write Variable', adv: true },
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(5, 8, 12, 0.92)',
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          padding: '10px 18px',
          background: '#161b22',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Code2 size={18} color="var(--emerald)" />
          <strong>Visual Node Graph — {title}</strong>
          <span className="badge badge-purple">
            {pendingWire ? 'Click a target node ● IN pin to connect!' : 'Drag nodes • Click ● output then ● IN to wire'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              onSave(graphToBlocks(nodes, edges));
              onClose();
            }}
          >
            <Check size={14} /> Apply &amp; Close
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} /> Cancel
          </button>
        </div>
      </div>

      {/* Node Add Palette */}
      <div
        style={{
          padding: '8px 18px',
          background: '#11161d',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        {paletteKinds
          .filter((p) => advancedMode || !p.adv)
          .map((p) => (
            <button key={p.kind} type="button" className="btn btn-sm" onClick={() => addNode(p.kind)}>
              <Plus size={12} /> {p.label}
            </button>
          ))}
      </div>

      {/* Dotted Grid Node Canvas */}
      <div
        ref={canvasRef}
        onMouseMove={(e) => {
          if (!canvasRef.current) return;
          const rect = canvasRef.current.getBoundingClientRect();
          const cx = e.clientX - rect.left + canvasRef.current.scrollLeft;
          const cy = e.clientY - rect.top + canvasRef.current.scrollTop;
          if (dragging) {
            updateNode(dragging.id, {
              x: Math.max(10, cx - dragging.ox),
              y: Math.max(10, cy - dragging.oy),
            });
          }
          if (dragWire) {
            setDragWire((prev) => (prev ? { ...prev, x2: cx, y2: cy } : null));
          }
        }}
        onMouseUp={() => {
          setDragging(null);
          setDragWire(null);
        }}
        style={{
          flex: 1,
          position: 'relative',
          overflow: 'auto',
          backgroundColor: '#0e1116',
          backgroundImage: 'radial-gradient(#2a313c 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* SVG Bezier Wires */}
        <svg
          style={{
            position: 'absolute',
            inset: 0,
            width: 2400,
            height: 1400,
            pointerEvents: 'none',
          }}
        >
          {edges.map((edge) => {
            const fromN = nodes.find((n) => n.id === edge.fromNode);
            const toN = nodes.find((n) => n.id === edge.toNode);
            if (!fromN || !toN) return null;
            const p1 = getPortXY(fromN, edge.fromPort);
            const p2 = getPortXY(toN, 'in');
            const dx = Math.max(60, Math.abs(p2.x - p1.x) * 0.5);
            const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
            const color =
              edge.fromPort === 'yes' || edge.fromPort === 'heads'
                ? '#10b981'
                : edge.fromPort === 'no' || edge.fromPort === 'tails'
                ? '#f97316'
                : '#cbd5e1';

            return (
              <path
                key={edge.id}
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={2.5}
                style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                onClick={() => setEdges((prev) => prev.filter((e) => e.id !== edge.id))}
              />
            );
          })}
          {dragWire && (() => {
            const dx = Math.max(60, Math.abs(dragWire.x2 - dragWire.x1) * 0.5);
            const d = `M ${dragWire.x1} ${dragWire.y1} C ${dragWire.x1 + dx} ${dragWire.y1}, ${dragWire.x2 - dx} ${dragWire.y2}, ${dragWire.x2} ${dragWire.y2}`;
            return (
              <path
                d={d}
                fill="none"
                stroke="#eab308"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            );
          })()}
        </svg>

        {/* Nodes */}
        {nodes.map((node) => (
          <div
            key={node.id}
            style={{
              position: 'absolute',
              left: node.x,
              top: node.y,
              width: 220,
              background: '#1c2128',
              border: '1px solid #3d444d',
              borderRadius: 10,
              boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
              fontSize: '0.78rem',
              userSelect: 'none',
            }}
          >
            {/* Node Header (Drag Handle) */}
            <div
              onMouseDown={(e) => {
                if (!canvasRef.current) return;
                const rect = canvasRef.current.getBoundingClientRect();
                setDragging({
                  id: node.id,
                  ox: e.clientX - rect.left - node.x,
                  oy: e.clientY - rect.top - node.y,
                });
              }}
              style={{
                padding: '6px 10px',
                borderTopLeftRadius: 9,
                borderTopRightRadius: 9,
                background:
                  node.kind === 'start'
                    ? '#065f46'
                    : node.kind === 'branch' || node.kind === 'coin_flip'
                    ? '#4c1d95'
                    : node.kind === 'damage'
                    ? '#7f1d1d'
                    : '#2d333b',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                cursor: 'grab',
                fontWeight: 700,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {node.kind !== 'start' && (
                  <button
                    type="button"
                    onMouseUp={(e) => {
                      e.stopPropagation();
                      connectTo(node.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      connectTo(node.id);
                    }}
                    title="Input Pin (Drop wire here)"
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      border: '2px solid #fff',
                      background: pendingWire ? '#eab308' : '#0d1117',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  />
                )}
                <span>{node.title}</span>
              </div>
              {node.kind !== 'start' && (
                <button
                  type="button"
                  onClick={() => deleteNode(node.id)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#fca5a5', padding: 0 }}
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>

            {/* Node Body & Output Pins */}
            <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {node.kind === 'start' && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                  <span>Next</span>
                  <PortButton active={pendingWire?.nodeId === node.id} onDragStart={() => startDragWire(node, 'next')} onClick={() => setPendingWire({ nodeId: node.id, port: 'next' })} />
                </div>
              )}

              {node.kind === 'branch' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: '#6ee7b7' }}>Yes</span>
                    <PortButton color="#10b981" active={pendingWire?.nodeId === node.id && pendingWire.port === 'yes'} onDragStart={() => startDragWire(node, 'yes')} onClick={() => setPendingWire({ nodeId: node.id, port: 'yes' })} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: '#fdba74' }}>No</span>
                    <PortButton color="#f97316" active={pendingWire?.nodeId === node.id && pendingWire.port === 'no'} onDragStart={() => startDragWire(node, 'no')} onClick={() => setPendingWire({ nodeId: node.id, port: 'no' })} />
                  </div>
                  <input
                    value={node.conditionText ?? ''}
                    onChange={(e) => updateNode(node.id, { conditionText: e.target.value })}
                    placeholder='has_item("Key", 1)'
                    style={{ width: '100%', fontSize: '0.74rem' }}
                  />
                </>
              )}

              {node.kind === 'coin_flip' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: '#6ee7b7' }}>Heads</span>
                    <PortButton color="#10b981" active={pendingWire?.nodeId === node.id && pendingWire.port === 'heads'} onDragStart={() => startDragWire(node, 'heads')} onClick={() => setPendingWire({ nodeId: node.id, port: 'heads' })} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: '#fdba74' }}>Tails</span>
                    <PortButton color="#f97316" active={pendingWire?.nodeId === node.id && pendingWire.port === 'tails'} onDragStart={() => startDragWire(node, 'tails')} onClick={() => setPendingWire({ nodeId: node.id, port: 'tails' })} />
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={node.coins ?? 1}
                    onChange={(e) => updateNode(node.id, { coins: Number(e.target.value) })}
                    placeholder="Coins"
                  />
                  <input
                    value={node.headsChanceFormula ?? '50'}
                    onChange={(e) => updateNode(node.id, { headsChanceFormula: e.target.value })}
                    placeholder="50 + SP * 2"
                  />
                </>
              )}

              {(node.kind === 'damage' || node.kind === 'heal' || node.kind === 'shield') && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <input
                      value={node.formula ?? `${node.min ?? 5}..${node.max ?? 9}`}
                      onChange={(e) => {
                        const v = e.target.value;
                        const m = v.match(/^(\d+)\.\.(\d+)$/);
                        if (m) updateNode(node.id, { formula: undefined, min: Number(m[1]), max: Number(m[2]) });
                        else updateNode(node.id, { formula: v });
                      }}
                      placeholder="6..10 or Burn * 10"
                      style={{ width: 155 }}
                    />
                    <PortButton active={pendingWire?.nodeId === node.id} onDragStart={() => startDragWire(node, 'next')} onClick={() => setPendingWire({ nodeId: node.id, port: 'next' })} />
                  </div>
                </>
              )}

              {node.kind === 'item_mod' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <select
                      value={node.itemOp ?? 'give'}
                      onChange={(e) => updateNode(node.id, { itemOp: e.target.value as 'give' | 'take' })}
                    >
                      <option value="give">Give</option>
                      <option value="take">Take</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      style={{ width: 50 }}
                      value={node.quantity ?? 1}
                      onChange={(e) => updateNode(node.id, { quantity: Number(e.target.value) })}
                    />
                    <PortButton active={pendingWire?.nodeId === node.id} onDragStart={() => startDragWire(node, 'next')} onClick={() => setPendingWire({ nodeId: node.id, port: 'next' })} />
                  </div>
                  <input
                    value={node.itemName ?? ''}
                    onChange={(e) => updateNode(node.id, { itemName: e.target.value })}
                    placeholder="Item Name"
                  />
                </div>
              )}

              {node.kind === 'log' && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <input
                    value={node.message ?? ''}
                    onChange={(e) => updateNode(node.id, { message: e.target.value })}
                    placeholder="Say a line..."
                    style={{ width: 165 }}
                  />
                  <PortButton active={pendingWire?.nodeId === node.id} onDragStart={() => startDragWire(node, 'next')} onClick={() => setPendingWire({ nodeId: node.id, port: 'next' })} />
                </div>
              )}

              {(node.kind === 'dict_mod' || node.kind === 'var_mod') && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <input
                    value={node.varName ?? 'Burn'}
                    onChange={(e) => updateNode(node.id, { varName: e.target.value })}
                    style={{ width: node.kind === 'dict_mod' ? 90 : 155 }}
                  />
                  {node.kind === 'dict_mod' && (
                    <input
                      value={node.dictKey ?? 'dmg'}
                      onChange={(e) => updateNode(node.id, { dictKey: e.target.value })}
                      placeholder="key"
                      style={{ width: 60 }}
                    />
                  )}
                  <PortButton active={pendingWire?.nodeId === node.id} onDragStart={() => startDragWire(node, 'next')} onClick={() => setPendingWire({ nodeId: node.id, port: 'next' })} />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const PortButton: React.FC<{
  color?: string;
  active?: boolean;
  onDragStart?: () => void;
  onClick: () => void;
}> = ({ color = '#fff', active, onDragStart, onClick }) => (
  <button
    type="button"
    onMouseDown={(e) => {
      e.stopPropagation();
      onDragStart?.();
    }}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    title="Drag or click to connect wire"
    style={{
      width: 12,
      height: 12,
      borderRadius: '50%',
      border: `2px solid ${color}`,
      background: active ? '#eab308' : '#0d1117',
      cursor: 'crosshair',
      padding: 0,
    }}
  />
);
