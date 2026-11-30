import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CostModel,
  DependencyGraph,
  ModelEvaluation,
} from '../../engine/cost/types';
import { ancestorsOf, descendantsOf } from '../../engine/cost/dag';
import { formatCompactMoney, formatRate } from '../../lib/format';

const NODE_W = 168;
const NODE_H = 46;
const COL_GAP = 96;
const ROW_GAP = 16;
const PAD = 28;

interface LayoutNode {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  color: string;
  depth: number;
  x: number;
  y: number;
}

interface Layout {
  nodes: LayoutNode[];
  byId: Record<string, LayoutNode>;
  edges: Array<{ from: LayoutNode; to: LayoutNode; id: string }>;
  width: number;
  height: number;
  levels: number;
}

function computeLayout(model: CostModel, graph: DependencyGraph): Layout {
  const levels = graph.levels.length > 0 ? graph.levels : [[]];
  const columns: string[][] = levels.map((ids) => ids.filter((id) => graph.byId[id]));
  // A cycle node can share depth 0 with real inputs; it is still drawn there.
  const maxRows = Math.max(1, ...columns.map((ids) => ids.length));
  const nodes: LayoutNode[] = [];
  const byDepth = new Map<number, LayoutNode[]>();

  columns.forEach((ids, depth) => {
    const list: LayoutNode[] = ids.map((id, row) => {
      const node = graph.byId[id];
      const category = model.categories.find((entry) => entry.id === node.categoryId);
      return {
        id,
        code: node.code,
        name: node.name,
        categoryId: node.categoryId,
        color: category?.color ?? '#7b8478',
        depth,
        x: PAD + depth * (NODE_W + COL_GAP),
        y: PAD + 22 + (maxRows - ids.length) * (NODE_H + ROW_GAP) * 0.5 + row * (NODE_H + ROW_GAP),
      };
    });
    list.forEach((node) => nodes.push(node));
    byDepth.set(depth, list);
  });

  const byId = Object.fromEntries(nodes.map((node) => [node.id, node]));
  const edges = graph.edges
    .filter((edge) => byId[edge.from] && byId[edge.to])
    .map((edge) => ({ from: byId[edge.from], to: byId[edge.to], id: `${edge.from}->${edge.to}` }));

  return {
    nodes,
    byId,
    edges,
    width: PAD * 2 + columns.length * NODE_W + Math.max(0, columns.length - 1) * COL_GAP,
    height: PAD * 2 + 22 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP,
    levels: columns.length,
  };
}

export function DependencyGraphView(props: {
  model: CostModel;
  graph: DependencyGraph;
  evaluation: ModelEvaluation;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { model, graph, evaluation, selectedId } = props;
  const layout = useMemo(() => computeLayout(model, graph), [model, graph]);
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 });
  const [fitKey, setFitKey] = useState(0);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const fit = useCallback(() => {
    const element = stageRef.current;
    if (!element) return;
    const width = element.clientWidth || 800;
    const height = element.clientHeight || 520;
    const k = Math.min(1.15, Math.max(0.28, Math.min(width / (layout.width + 8), height / (layout.height + 8))));
    setView({
      k,
      tx: (width - layout.width * k) / 2,
      ty: (height - layout.height * k) / 2,
    });
  }, [layout.width, layout.height]);

  useEffect(() => {
    fit();
  }, [fit, fitKey]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0014);
      setView((current) => ({ ...current, k: Math.min(2.4, Math.max(0.25, current.k * factor)) }));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const onResize = () => setFitKey((value) => value + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const ancestors = useMemo(() => (selectedId ? ancestorsOf(graph, selectedId) : new Set<string>()), [graph, selectedId]);
  const descendants = useMemo(
    () => (selectedId ? descendantsOf(graph, selectedId) : new Set<string>()),
    [graph, selectedId],
  );

  const stateOf = (id: string): 'selected' | 'upstream' | 'downstream' | 'dim' | '' => {
    if (!selectedId) return '';
    if (id === selectedId) return 'selected';
    if (ancestors.has(id)) return 'upstream';
    if (descendants.has(id)) return 'downstream';
    return 'dim';
  };

  return (
    <div className="graph-stage" ref={stageRef} data-testid="dependency-graph">
      <svg
        className="graph-svg"
        role="img"
        aria-label="原価項目の依存グラフ"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            drag.current = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty };
            (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
            props.onSelect('');
          }
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          setView((current) => ({
            ...current,
            tx: drag.current!.tx + (event.clientX - drag.current!.x),
            ty: drag.current!.ty + (event.clientY - drag.current!.y),
          }));
        }}
        onPointerUp={(event) => {
          drag.current = null;
          (event.currentTarget as SVGSVGElement).releasePointerCapture(event.pointerId);
        }}
      >
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--border-strong)" />
          </marker>
          <marker id="arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
          </marker>
        </defs>
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
          {Array.from({ length: layout.levels }).map((_, depth) => {
            const node = layout.nodes.find((entry) => entry.depth === depth);
            if (!node) return null;
            return (
              <text key={depth} className="graph-level" x={node.x} y={PAD - 8}>
                {depth === 0 ? 'L0 入力' : `L${depth}`}
              </text>
            );
          })}

          {layout.edges.map((edge) => {
            const from = edge.from;
            const to = edge.to;
            const x1 = from.x + NODE_W;
            const y1 = from.y + NODE_H / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_H / 2;
            const mid = (x1 + x2) / 2;
            const hot =
              selectedId !== null &&
              (from.id === selectedId || ancestors.has(from.id)) &&
              (to.id === selectedId || descendants.has(to.id) || ancestors.has(to.id));
            const dim = selectedId !== null && !hot;
            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                className={`graph-edge${hot ? ' hot' : ''}${dim ? ' dim' : ''}`}
                markerEnd={hot ? 'url(#arrow-hot)' : 'url(#arrow)'}
              />
            );
          })}

          {layout.nodes.map((node) => {
            const state = stateOf(node.id);
            const itemEval = evaluation.byId[node.id];
            return (
              <g
                key={node.id}
                className={`graph-node ${state}`}
                transform={`translate(${node.x} ${node.y})`}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onSelect(node.id);
                }}
                role="button"
                tabIndex={0}
                aria-label={`${node.code} ${node.name}`}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    props.onSelect(node.id);
                  }
                }}
              >
                <rect width={NODE_W} height={NODE_H} rx="10" />
                <rect width="3.5" height={NODE_H} rx="1.8" fill={node.color} />
                <text className="node-code" x="12" y="18">
                  {node.code.length > 17 ? `${node.code.slice(0, 16)}…` : node.code}
                </text>
                <text className="node-amount" x="12" y="34">
                  {itemEval ? formatCompactMoney(itemEval.amount, model.currency) : '—'}
                  {itemEval?.usesFormula ? '  fx' : ''}
                </text>
                {itemEval?.error ? <circle cx={NODE_W - 13} cy="12" r="4.5" className="node-error" /> : null}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="graph-controls">
        <button type="button" className="icon-btn" aria-label="拡大" onClick={() => setView((c) => ({ ...c, k: Math.min(2.4, c.k * 1.2) }))}>
          +
        </button>
        <button type="button" className="icon-btn" aria-label="縮小" onClick={() => setView((c) => ({ ...c, k: Math.max(0.25, c.k / 1.2) }))}>
          −
        </button>
        <button type="button" className="btn btn-sm" onClick={fit}>
          全体
        </button>
        <span className="zoom-readout">{Math.round(view.k * 100)}%</span>
      </div>

      <div className="graph-hint">
        {selectedId
          ? '上流（入力）と下流（影響）を強調しています。背景をクリックで解除。'
          : 'ノードを選ぶと、その行が読むもの・読まれるものが浮かび上がります。ドラッグで移動、ホイールで拡大。'}
      </div>

      <div className="graph-legend">
        {model.categories.map((category) => (
          <span key={category.id}>
            <span className="dot" style={{ background: category.color }} aria-hidden="true" />
            {category.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Small helper reused by the inspector: a compact, readable rate. */
export function rateLabel(value: number): string {
  return formatRate(value);
}
