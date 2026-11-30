/**
 * WO-02 — dependency graph and topological ordering.
 *
 * A line item's formula reads other line items (by code) and model constants.
 * Only item-to-item reads become graph edges; constants are inputs, not nodes.
 * The engine evaluates items in the order this file produces, so a formula can
 * never read a value that has not been computed yet.
 */

import type {
  CostModel,
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
} from './types';
import { FormulaError, extractReferences, parseFormula } from './evaluator';

export class CycleError extends Error {
  /** Item codes forming the cycle, first code repeated at the end. */
  readonly path: string[];

  constructor(path: string[]) {
    super(`循環参照があります: ${path.join(' → ')}`);
    this.name = 'CycleError';
    this.path = path;
  }
}

interface DraftNode {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  usesFormula: boolean;
  dependencies: Set<string>;
  dependents: Set<string>;
  parsed: boolean;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Build the graph for a model. Never throws: a cycle is reported on the graph as
 * `cycle`, and unparsable formulas are listed in `unparsed`, so the sheet can
 * still render and point at the broken row.
 */
export function analyzeDependencies(model: CostModel): DependencyGraph {
  const items = model.items;
  const byCode = new Map<string, string>();
  const drafts = new Map<string, DraftNode>();
  const missing = new Set<string>();
  const unparsed: string[] = [];

  for (const item of items) {
    const key = normalizeCode(item.code);
    if (key && !byCode.has(key)) byCode.set(key, item.id);
    drafts.set(item.id, {
      id: item.id,
      code: item.code,
      name: item.name,
      categoryId: item.categoryId,
      usesFormula: Boolean(item.formula && item.formula.replace(/^=/, '').trim()),
      dependencies: new Set<string>(),
      dependents: new Set<string>(),
      parsed: true,
    });
  }

  for (const item of items) {
    const draft = drafts.get(item.id)!;
    if (!draft.usesFormula) continue;
    let ast;
    try {
      ast = parseFormula(item.formula ?? '');
    } catch (error) {
      if (error instanceof FormulaError) unparsed.push(item.id);
      draft.parsed = false;
      continue;
    }
    for (const reference of extractReferences(ast)) {
      const targetId = byCode.get(normalizeCode(reference.name));
      if (targetId) {
        draft.dependencies.add(targetId);
      } else if (!model.constants.some((constant) => constant.key.toUpperCase() === normalizeCode(reference.name))) {
        missing.add(reference.name);
      }
    }
  }

  for (const draft of drafts.values()) {
    for (const dependencyId of draft.dependencies) {
      drafts.get(dependencyId)?.dependents.add(draft.id);
    }
  }

  const edges: DependencyEdge[] = [];
  for (const draft of drafts.values()) {
    for (const dependencyId of draft.dependencies) {
      edges.push({ from: dependencyId, to: draft.id });
    }
  }

  // Kahn's algorithm. Ties are broken by the sheet's own order so the evaluation
  // order (and therefore the graph layout) stays stable between refreshes.
  const itemIndex = new Map(items.map((item, index) => [item.id, index]));
  const indegree = new Map<string, number>();
  for (const draft of drafts.values()) indegree.set(draft.id, draft.dependencies.size);

  const ready = items.filter((item) => (indegree.get(item.id) ?? 0) === 0).map((item) => item.id);
  const order: string[] = [];

  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(id);
    const dependents = [...(drafts.get(id)?.dependents ?? [])].sort(
      (a, b) => (itemIndex.get(a) ?? 0) - (itemIndex.get(b) ?? 0),
    );
    for (const dependentId of dependents) {
      const remaining = (indegree.get(dependentId) ?? 0) - 1;
      indegree.set(dependentId, remaining);
      if (remaining === 0) {
        ready.push(dependentId);
        ready.sort((a, b) => (itemIndex.get(a) ?? 0) - (itemIndex.get(b) ?? 0));
      }
    }
  }

  const depth: Record<string, number> = {};
  for (const id of order) {
    const draft = drafts.get(id)!;
    let level = 0;
    for (const dependencyId of draft.dependencies) {
      level = Math.max(level, (depth[dependencyId] ?? 0) + 1);
    }
    depth[id] = level;
  }

  let cycle: string[] | undefined;
  if (order.length < items.length) {
    cycle = findCycle(drafts);
    for (const id of cycle.slice(0, -1)) depth[id] = depth[id] ?? 0;
  }

  const nodes: DependencyNode[] = items.map((item) => {
    const draft = drafts.get(item.id)!;
    return {
      id: item.id,
      code: item.code,
      name: item.name,
      categoryId: item.categoryId,
      usesFormula: draft.usesFormula,
      dependencies: [...draft.dependencies],
      dependents: [...draft.dependents],
      depth: depth[item.id] ?? 0,
    };
  });

  const maxDepth = nodes.reduce((max, node) => Math.max(max, node.depth), 0);
  const levels: string[][] = [];
  for (let level = 0; level <= maxDepth; level += 1) {
    levels.push(
      nodes
        .filter((node) => node.depth === level)
        .sort((a, b) => (itemIndex.get(a.id) ?? 0) - (itemIndex.get(b.id) ?? 0))
        .map((node) => node.id),
    );
  }

  // Items inside a cycle are missing from `order`; append them at the end so the
  // sheet can still walk every item exactly once.
  for (const item of items) {
    if (!order.includes(item.id)) order.push(item.id);
  }

  return {
    nodes,
    edges,
    byId: Object.fromEntries(nodes.map((node) => [node.id, node])),
    order,
    levels,
    cycle,
    missing: [...missing],
    unparsed,
  };
}

function findCycle(drafts: Map<string, DraftNode>): string[] {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let found: string[] | undefined;

  const visit = (id: string) => {
    if (found) return;
    const status = state.get(id) ?? 0;
    if (status === 1) {
      const start = stack.indexOf(id);
      found = [...stack.slice(start), id].map((nodeId) => drafts.get(nodeId)?.code ?? nodeId);
      return;
    }
    if (status === 2) return;
    state.set(id, 1);
    stack.push(id);
    for (const next of drafts.get(id)?.dependents ?? []) visit(next);
    stack.pop();
    state.set(id, 2);
  };

  for (const id of drafts.keys()) visit(id);
  return found ?? [];
}

/** Topological order, or a `CycleError` that names the whole path. */
export function topologicalSort(graph: DependencyGraph): string[] {
  if (graph.cycle && graph.cycle.length > 0) throw new CycleError(graph.cycle);
  return graph.order;
}

/** Every item that feeds `id`, directly or transitively. */
export function ancestorsOf(graph: DependencyGraph, id: string): Set<string> {
  const result = new Set<string>();
  const walk = (current: string) => {
    for (const dependency of graph.byId[current]?.dependencies ?? []) {
      if (result.has(dependency)) continue;
      result.add(dependency);
      walk(dependency);
    }
  };
  walk(id);
  return result;
}

/** Every item that reads `id`, directly or transitively. */
export function descendantsOf(graph: DependencyGraph, id: string): Set<string> {
  const result = new Set<string>();
  const walk = (current: string) => {
    for (const dependent of graph.byId[current]?.dependents ?? []) {
      if (result.has(dependent)) continue;
      result.add(dependent);
      walk(dependent);
    }
  };
  walk(id);
  return result;
}
