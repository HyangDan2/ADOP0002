import { describe, expect, it } from 'vitest';
import {
  CycleError,
  analyzeDependencies,
  ancestorsOf,
  descendantsOf,
  topologicalSort,
} from '../../src/engine/cost/dag';
import { createBlankModel } from '../../src/engine/cost/model';
import { createSaasSample, createHardwareSample } from '../../src/engine/cost/samples';
import type { CostLineItem, CostModel } from '../../src/engine/cost/types';

/** A minimal model with the given items and one constant. */
function modelWith(items: Array<Partial<CostLineItem> & { code: string }>): CostModel {
  const base = createBlankModel('test');
  return {
    ...base,
    items: items.map((entry, index) => ({
      id: `i${index}`,
      name: entry.code,
      categoryId: base.categories[0].id,
      unit: '式',
      quantity: 1,
      unitCost: 10,
      ...entry,
    })),
    constants: [{ key: 'K', label: 'K', value: 2 }],
  };
}

describe('analyzeDependencies', () => {
  it('builds edges, depth and topological order', () => {
    const model = modelWith([
      { code: 'A', unitCost: 100 },
      { code: 'B', formula: '= A * 2' },
      { code: 'C', formula: '= B + K' },
      { code: 'D', unitCost: 5 },
    ]);
    const graph = analyzeDependencies(model);
    expect(graph.edges).toEqual([
      { from: 'i0', to: 'i1' },
      { from: 'i1', to: 'i2' },
    ]);
    expect(graph.byId.i0.depth).toBe(0);
    expect(graph.byId.i1.depth).toBe(1);
    expect(graph.byId.i2.depth).toBe(2);
    expect(graph.byId.i3.depth).toBe(0);
    expect(graph.order.indexOf('i0')).toBeLessThan(graph.order.indexOf('i1'));
    expect(graph.order.indexOf('i1')).toBeLessThan(graph.order.indexOf('i2'));
    expect(graph.levels[0]).toEqual(expect.arrayContaining(['i0', 'i3']));
    expect(graph.levels[1]).toEqual(['i1']);
    expect(graph.levels[2]).toEqual(['i2']);
    expect(topologicalSort(graph)).toEqual(graph.order);
  });

  it('records dependents as well as dependencies', () => {
    const graph = analyzeDependencies(
      modelWith([{ code: 'A' }, { code: 'B', formula: '= A + 1' }, { code: 'C', formula: '= A.amount + 2' }]),
    );
    expect(graph.byId.i0.dependents.sort()).toEqual(['i1', 'i2']);
    expect(graph.byId.i1.dependencies).toEqual(['i0']);
  });

  it('treats constants as inputs, not graph nodes', () => {
    const graph = analyzeDependencies(modelWith([{ code: 'A', formula: '= K * 3' }]));
    expect(graph.nodes).toHaveLength(1);
    expect(graph.edges).toHaveLength(0);
    expect(graph.missing).toEqual([]);
  });

  it('reports unknown names without failing', () => {
    const graph = analyzeDependencies(modelWith([{ code: 'A', formula: '= GHOST + 1' }]));
    expect(graph.missing).toEqual(['GHOST']);
    expect(graph.nodes).toHaveLength(1);
  });

  it('detects a two-node cycle with the explicit path', () => {
    const graph = analyzeDependencies(
      modelWith([{ code: 'A', formula: '= B + 1' }, { code: 'B', formula: '= A + 1' }]),
    );
    expect(graph.cycle).toBeDefined();
    expect(graph.cycle?.length).toBe(3);
    expect(graph.cycle?.[0]).toBe(graph.cycle?.[graph.cycle!.length - 1]);
    expect(new Set(graph.cycle)).toEqual(new Set(['A', 'B']));
    expect(() => topologicalSort(graph)).toThrowError(CycleError);
  });

  it('detects a self reference', () => {
    const graph = analyzeDependencies(modelWith([{ code: 'LOOP', formula: '= LOOP * 2' }]));
    expect(graph.cycle?.slice(0, 1)).toEqual(['LOOP']);
  });

  it('detects a longer cycle and still keeps every item', () => {
    const graph = analyzeDependencies(
      modelWith([
        { code: 'A', formula: '= C + 1' },
        { code: 'B', formula: '= A + 1' },
        { code: 'C', formula: '= B + 1' },
        { code: 'FREE', unitCost: 3 },
      ]),
    );
    expect(graph.cycle?.length).toBe(4);
    expect(graph.order).toHaveLength(4);
    expect(graph.order).toContain('i3');
    expect(graph.nodes.find((node) => node.code === 'FREE')?.dependencies).toEqual([]);
  });

  it('lists unparsable formulas and leaves their edges empty', () => {
    const graph = analyzeDependencies(matrixModel());
    expect(graph.unparsed).toEqual(['i1']);
    expect(graph.byId.i1.usesFormula).toBe(true);
    expect(graph.byId.i1.dependencies).toEqual([]);
  });

  it('computes ancestors and descendants transitively', () => {
    const graph = analyzeDependencies(
      modelWith([
        { code: 'A' },
        { code: 'B', formula: '= A' },
        { code: 'C', formula: '= B' },
        { code: 'D' },
      ]),
    );
    expect([...ancestorsOf(graph, 'i2')].sort()).toEqual(['i0', 'i1']);
    expect([...descendantsOf(graph, 'i0')].sort()).toEqual(['i1', 'i2']);
    expect([...ancestorsOf(graph, 'i0')]).toEqual([]);
  });
});

function matrixModel() {
  return modelWith([{ code: 'A' }, { code: 'B', formula: '= SUM(' }]);
}

describe('sample models', () => {
  it('has no cycles in either sample', () => {
    for (const model of [createSaasSample(), createHardwareSample()]) {
      const graph = analyzeDependencies(model);
      expect(graph.cycle).toBeUndefined();
      expect(graph.missing).toEqual([]);
      expect(graph.order).toHaveLength(model.items.length);
    }
  });

  it('gives the sample formulas real depth', () => {
    const saas = analyzeDependencies(createSaasSample());
    expect(Math.max(...saas.nodes.map((node) => node.depth))).toBeGreaterThanOrEqual(1);
    const hardware = analyzeDependencies(createHardwareSample());
    expect(hardware.byId['itm-hw-reject'].dependencies.length).toBe(3);
  });
});
