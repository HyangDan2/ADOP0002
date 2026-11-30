import { describe, expect, it } from 'vitest';
import {
  FormulaError,
  checkFormula,
  evaluateAst,
  extractReferences,
  normalizeFormulaSource,
  parseFormula,
} from '../../src/engine/cost/evaluator';

const ctx = (values: Record<string, number> = {}) => ({
  resolve: (name: string) => values[name],
});

const value = (source: string, values: Record<string, number> = {}) =>
  evaluateAst(parseFormula(source), ctx(values));

describe('normalizeFormulaSource', () => {
  it('strips a leading = and whitespace', () => {
    expect(normalizeFormulaSource(' = 1 + 2 ')).toBe('1 + 2');
  });

  it('maps full-width digits and IME punctuation to ASCII', () => {
    expect(normalizeFormulaSource('＝（１＋２）＊３')).toBe('(1+2)*3');
  });
});

describe('arithmetic', () => {
  it('respects precedence', () => {
    expect(value('1 + 2 * 3')).toBe(7);
    expect(value('(1 + 2) * 3')).toBe(9);
    expect(value('10 - 4 / 2')).toBe(8);
  });

  it('makes ^ right-associative', () => {
    expect(value('2 ^ 3 ^ 2')).toBe(512);
  });

  it('binds the power tighter than a leading minus', () => {
    expect(value('-2 ^ 2')).toBe(-4);
    expect(value('2 ^ -3')).toBe(0.125);
  });

  it('handles unary plus and nested parentheses', () => {
    expect(value('-(-3) + +2')).toBe(5);
    expect(value('((2))')).toBe(2);
  });

  it('accepts scientific notation', () => {
    expect(value('1.5e2 + 2.5E-1')).toBe(150.25);
  });
});

describe('comparison', () => {
  it('returns 1 or 0', () => {
    expect(value('3 > 2')).toBe(1);
    expect(value('3 < 2')).toBe(0);
    expect(value('2 >= 2')).toBe(1);
    expect(value('2 <= 1')).toBe(0);
    expect(value('2 == 2')).toBe(1);
    expect(value('2 != 2')).toBe(0);
  });

  it('tolerates floating point noise in equality', () => {
    expect(value('0.1 + 0.2 == 0.3')).toBe(1);
  });
});

describe('functions', () => {
  it('aggregates', () => {
    expect(value('SUM(1, 2, 3)')).toBe(6);
    expect(value('AVG(2, 4, 6)')).toBe(4);
    expect(value('MIN(5, 2, 9)')).toBe(2);
    expect(value('MAX(5, 2, 9)')).toBe(9);
  });

  it('rounds half away from zero', () => {
    expect(value('ROUND(2.5)')).toBe(3);
    expect(value('ROUND(-2.5)')).toBe(-3);
    expect(value('ROUND(3.14159, 2)')).toBe(3.14);
    expect(value('ROUND(1234, -1)')).toBe(1230);
  });

  it('rounds up, down and absolutes', () => {
    expect(value('CEIL(1.2)')).toBe(2);
    expect(value('FLOOR(1.8)')).toBe(1);
    expect(value('ABS(-4.5)')).toBe(4.5);
    expect(value('SQRT(81)')).toBe(9);
    expect(value('POW(2, 10)')).toBe(1024);
  });

  it('clamps', () => {
    expect(value('CLAMP(15, 0, 10)')).toBe(10);
    expect(value('CLAMP(-3, 0, 10)')).toBe(0);
    expect(value('CLAMP(5, 0, 10)')).toBe(5);
  });

  it('evaluates only the selected IF branch', () => {
    expect(value('IF(1, 7, 1 / 0)')).toBe(7);
    expect(value('IF(0, 1 / 0, 5)')).toBe(5);
    expect(value('IF(2 > 1, 10, 20)')).toBe(10);
  });

  it('nests functions', () => {
    expect(value('ROUND(MAX(SUM(1, 2), 4) * 1.5, 0)')).toBe(6);
  });

  it('looks up numeric keys with an optional default', () => {
    expect(value('LOOKUP(2, 1, 10, 2, 20, 99)')).toBe(20);
    expect(value('LOOKUP(5, 1, 10, 2, 20, 99)')).toBe(99);
    expect(() => value('LOOKUP(5, 1, 10, 2, 20)')).toThrowError(FormulaError);
  });
});

describe('references', () => {
  it('resolves a bare name', () => {
    expect(value('CLOUD_GPU * 2', { CLOUD_GPU: 357.2 })).toBeCloseTo(714.4, 6);
  });

  it('resolves amount / rate / qty members', () => {
    const resolver = {
      resolve: (name: string, member?: string) => {
        expect(name).toBe('ENG_LABOR');
        return member === 'qty' ? 12 : member === 'rate' ? 780000 : 9360000;
      },
    };
    expect(evaluateAst(parseFormula('ENG_LABOR'), resolver)).toBe(9360000);
    expect(evaluateAst(parseFormula('ENG_LABOR.qty'), resolver)).toBe(12);
    expect(evaluateAst(parseFormula('ENG_LABOR.RATE'), resolver)).toBe(780000);
    expect(evaluateAst(parseFormula('ENG_LABOR.unitcost'), resolver)).toBe(780000);
  });

  it('reports an unknown reference with its name', () => {
    try {
      value('MISSING_CODE + 1');
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(FormulaError);
      expect((error as FormulaError).code).toBe('unknown_reference');
      expect((error as FormulaError).reference).toBe('MISSING_CODE');
    }
  });

  it('rejects an unknown member', () => {
    expect(() => parseFormula('ENG_LABOR.foo')).toThrowError(/amount \/ rate \/ qty/);
  });
});

describe('errors', () => {
  const codeOf = (source: string) => {
    try {
      value(source);
      return 'none';
    } catch (error) {
      return (error as FormulaError).code;
    }
  };

  it('classifies syntax errors', () => {
    expect(codeOf('1 +')).toBe('syntax');
    expect(codeOf('(1 + 2')).toBe('syntax');
    expect(codeOf('1 2')).toBe('syntax');
    expect(codeOf('1 $ 2')).toBe('syntax');
    expect(codeOf('')).toBe('syntax');
    expect(codeOf('1 = 1')).toBe('syntax');
  });

  it('classifies unknown functions and arity', () => {
    expect(codeOf('TOTAL(1, 2)')).toBe('unknown_function');
    expect(codeOf('SUM()')).toBe('arity');
    expect(codeOf('ROUND(1, 2, 3)')).toBe('arity');
    expect(codeOf('IF(1, 2)')).toBe('arity');
  });

  it('refuses division by zero', () => {
    expect(codeOf('1 / 0')).toBe('division_by_zero');
    expect(codeOf('1 / (2 - 2)')).toBe('division_by_zero');
  });

  it('refuses out-of-domain math', () => {
    expect(codeOf('SQRT(-1)')).toBe('numeric_domain');
    expect(codeOf('CLAMP(1, 10, 0)')).toBe('numeric_domain');
  });

  it('reports the error position', () => {
    try {
      parseFormula('1 + @');
      throw new Error('should have thrown');
    } catch (error) {
      expect((error as FormulaError).position).toBe(4);
    }
  });
});

describe('reference extraction', () => {
  it('lists unique names in first-appearance order', () => {
    const ast = parseFormula('SUM(A, B.rate, A, C) + MAX(D)');
    expect(extractReferences(ast)).toEqual([
      { name: 'A' },
      { name: 'B', member: 'rate' },
      { name: 'C' },
      { name: 'D' },
    ]);
  });

  it('does not report function names as references', () => {
    expect(extractReferences(parseFormula('ROUND(SUM(A), 0)'))).toEqual([{ name: 'A' }]);
  });
});

describe('checkFormula', () => {
  it('returns the AST and references for a valid formula', () => {
    const check = checkFormula('= SUM(A, 1)');
    expect(check.ok).toBe(true);
    expect(check.references).toEqual([{ name: 'A' }]);
  });

  it('returns the error and no references for an invalid formula', () => {
    const check = checkFormula('= SUM(A,');
    expect(check.ok).toBe(false);
    expect(check.error?.code).toBe('syntax');
    expect(check.references).toEqual([]);
  });

  it('dry-runs against a context when one is supplied', () => {
    const check = checkFormula('A + 1', { resolve: () => undefined });
    expect(check.ok).toBe(false);
    expect(check.error?.code).toBe('unknown_reference');
  });
});
