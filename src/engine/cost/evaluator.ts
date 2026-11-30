/**
 * WO-02 — safe expression parser and evaluator.
 *
 * Shirobanakan never calls `eval()` or `new Function()`. Formulas are parsed by
 * this hand-written recursive-descent parser into a small AST, and only this file
 * interprets that AST. A formula therefore cannot reach the DOM, the network or
 * the global object — the worst it can do is fail validation.
 *
 * Grammar (lowest → highest precedence):
 *
 *   comparison   := additive (('>' | '<' | '>=' | '<=' | '==' | '!=') additive)*
 *   additive     := multiplicative (('+' | '-') multiplicative)*
 *   multiplicative := unary (('*' | '/') unary)*
 *   unary        := ('-' | '+') unary | power
 *   power        := primary ('^' unary)?
 *   primary      := number | identifier ('.' member)? | call | '(' comparison ')'
 *
 * `-2^2` is −4 (the power binds tighter than the leading minus) and `2^-3` is
 * 0.125, matching ordinary mathematical notation rather than JavaScript.
 */

import type { BinaryOperator, FormulaErrorCode, FormulaNode, RefMember, ReferenceResolver } from './types';

export interface ReferenceResolverContext {
  resolve(name: string, member?: RefMember): number | undefined;
}

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;
  readonly position?: number;
  readonly reference?: string;

  constructor(
    code: FormulaErrorCode,
    message: string,
    extra: { position?: number; reference?: string } = {},
  ) {
    super(message);
    this.name = 'FormulaError';
    this.code = code;
    this.position = extra.position;
    this.reference = extra.reference;
  }
}

const FULL_WIDTH: Record<string, string> = {
  '（': '(',
  '）': ')',
  '＋': '+',
  '－': '-',
  'ー': '-',
  '＊': '*',
  '／': '/',
  '＾': '^',
  '，': ',',
  '、': ',',
  '．': '.',
  '＝': '=',
  '＜': '<',
  '＞': '>',
  '×': '*',
  '÷': '/',
  '−': '-',
  '　': ' ',
};

/** Full-width digits from a Japanese IME (`１２３`) become ASCII. */
function normalizeDigits(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.charCodeAt(0);
    out += code >= 0xff10 && code <= 0xff19 ? String.fromCharCode(code - 0xfee0) : char;
  }
  return out;
}

/** Strip the leading `=`, unify IME glyphs and collapse trailing space. */
export function normalizeFormulaSource(input: string): string {
  const replaced = [...input].map((char) => FULL_WIDTH[char] ?? char).join('');
  const ascii = normalizeDigits(replaced);
  const trimmed = ascii.trim();
  return trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
}

type TokenKind = 'number' | 'identifier' | 'operator' | 'punct' | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  position: number;
  numeric?: number;
}

const COMPARISONS = new Set<BinaryOperator>(['>', '<', '>=', '<=', '==', '!=']);

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < expression.length) {
    const char = expression[index];
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      index += 1;
      continue;
    }

    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(expression[index + 1] ?? ''))) {
      const start = index;
      let seenDot = false;
      while (index < expression.length) {
        const next = expression[index];
        if (/[0-9]/.test(next)) {
          index += 1;
        } else if (next === '.' && !seenDot) {
          seenDot = true;
          index += 1;
        } else {
          break;
        }
      }
      // Scientific notation: 1e6 / 2.5E-3
      if (index < expression.length && /[eE]/.test(expression[index])) {
        const save = index;
        index += 1;
        if (expression[index] === '+' || expression[index] === '-') index += 1;
        if (/[0-9]/.test(expression[index] ?? '')) {
          while (index < expression.length && /[0-9]/.test(expression[index])) index += 1;
        } else {
          index = save;
        }
      }
      const text = expression.slice(start, index);
      const numeric = Number(text);
      if (!Number.isFinite(numeric)) {
        throw new FormulaError('syntax', `数値として読めません: ${text}`, { position: start });
      }
      tokens.push({ kind: 'number', value: text, position: start, numeric });
      continue;
    }

    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      while (index < expression.length && /[A-Za-z0-9_]/.test(expression[index])) index += 1;
      tokens.push({ kind: 'identifier', value: expression.slice(start, index), position: start });
      continue;
    }

    if (char === '(' || char === ')' || char === ',' || char === '.') {
      tokens.push({ kind: 'punct', value: char, position: index });
      index += 1;
      continue;
    }

    const two = expression.slice(index, index + 2);
    if (two === '>=' || two === '<=' || two === '==' || two === '!=') {
      tokens.push({ kind: 'operator', value: two, position: index });
      index += 2;
      continue;
    }
    if ('+-*/^<>'.includes(char)) {
      tokens.push({ kind: 'operator', value: char, position: index });
      index += 1;
      continue;
    }
    if (char === '=') {
      throw new FormulaError('syntax', '条件の等号は == と書きます。', { position: index });
    }
    if (char === '!') {
      throw new FormulaError('syntax', '「!=」以外の ! は使えません。', { position: index });
    }
    throw new FormulaError('syntax', `数式に使えない文字です: ${char}`, { position: index });
  }

  tokens.push({ kind: 'eof', value: '', position: expression.length });
  return tokens;
}

interface FunctionSpec {
  min: number;
  max: number;
  /** Short Japanese signature shown by the builder. */
  signature: string;
  summary: string;
}

export const FORMULA_FUNCTIONS: Record<string, FunctionSpec> = {
  SUM: { min: 1, max: Number.POSITIVE_INFINITY, signature: 'SUM(x, …)', summary: '引数の合計' },
  AVG: { min: 1, max: Number.POSITIVE_INFINITY, signature: 'AVG(x, …)', summary: '引数の平均' },
  MIN: { min: 1, max: Number.POSITIVE_INFINITY, signature: 'MIN(x, …)', summary: '引数の最小値' },
  MAX: { min: 1, max: Number.POSITIVE_INFINITY, signature: 'MAX(x, …)', summary: '引数の最大値' },
  ROUND: { min: 1, max: 2, signature: 'ROUND(x, 桁)', summary: '四捨五入（桁は省略可）' },
  CEIL: { min: 1, max: 1, signature: 'CEIL(x)', summary: '切り上げ' },
  FLOOR: { min: 1, max: 1, signature: 'FLOOR(x)', summary: '切り捨て' },
  ABS: { min: 1, max: 1, signature: 'ABS(x)', summary: '絶対値' },
  IF: { min: 3, max: 3, signature: 'IF(条件, 真, 偽)', summary: '条件分岐（選んだ枝だけ評価）' },
  CLAMP: { min: 3, max: 3, signature: 'CLAMP(x, 最小, 最大)', summary: '範囲に収める' },
  POW: { min: 2, max: 2, signature: 'POW(a, b)', summary: 'a の b 乗' },
  SQRT: { min: 1, max: 1, signature: 'SQRT(x)', summary: '平方根' },
  LOOKUP: {
    min: 3,
    max: Number.POSITIVE_INFINITY,
    signature: 'LOOKUP(値, キー1, 結果1, …, 既定)',
    summary: '一致するキーの結果（末尾の 1 個は既定値）',
  },
};

export const FUNCTION_NAMES = Object.keys(FORMULA_FUNCTIONS);

export const MEMBER_ALIASES: Record<string, RefMember> = {
  amount: 'amount',
  total: 'amount',
  rate: 'rate',
  unitcost: 'rate',
  price: 'rate',
  qty: 'qty',
  quantity: 'qty',
};

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.index];
  }

  private next(): Token {
    const token = this.tokens[this.index];
    if (this.index < this.tokens.length - 1) this.index += 1;
    return token;
  }

  private isOperator(value: string): boolean {
    const token = this.peek();
    return token.kind === 'operator' && token.value === value;
  }

  parse(): FormulaNode {
    const node = this.parseComparison();
    const token = this.peek();
    if (token.kind !== 'eof') {
      throw new FormulaError('syntax', `式の途中で読めない記号があります: ${token.value}`, {
        position: token.position,
      });
    }
    return node;
  }

  private parseComparison(): FormulaNode {
    let left = this.parseAdditive();
    while (this.peek().kind === 'operator' && COMPARISONS.has(this.peek().value as BinaryOperator)) {
      const op = this.next().value as BinaryOperator;
      const right = this.parseAdditive();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): FormulaNode {
    let left = this.parseMultiplicative();
    while (this.isOperator('+') || this.isOperator('-')) {
      const op = this.next().value as BinaryOperator;
      const right = this.parseMultiplicative();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): FormulaNode {
    let left = this.parseUnary();
    while (this.isOperator('*') || this.isOperator('/')) {
      const op = this.next().value as BinaryOperator;
      const right = this.parseUnary();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): FormulaNode {
    if (this.isOperator('-') || this.isOperator('+')) {
      const op = this.next().value as '-' | '+';
      const operand = this.parseUnary();
      return { type: 'unary', op, operand };
    }
    return this.parsePower();
  }

  private parsePower(): FormulaNode {
    const base = this.parsePrimary();
    if (this.isOperator('^')) {
      this.next();
      const exponent = this.parseUnary();
      return { type: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  }

  private parsePrimary(): FormulaNode {
    const token = this.peek();

    if (token.kind === 'number') {
      this.next();
      return { type: 'number', value: token.numeric ?? Number(token.value) };
    }

    if (token.kind === 'punct' && token.value === '(') {
      this.next();
      const inner = this.parseComparison();
      const close = this.peek();
      if (!(close.kind === 'punct' && close.value === ')')) {
        throw new FormulaError('syntax', '閉じ括弧がありません。', { position: close.position });
      }
      this.next();
      return inner;
    }

    if (token.kind === 'identifier') {
      this.next();
      if (this.peek().kind === 'punct' && this.peek().value === '(') {
        this.next();
        const args: FormulaNode[] = [];
        if (!(this.peek().kind === 'punct' && this.peek().value === ')')) {
          for (;;) {
            args.push(this.parseComparison());
            const separator = this.peek();
            if (separator.kind === 'punct' && separator.value === ',') {
              this.next();
              continue;
            }
            break;
          }
        }
        const close = this.peek();
        if (!(close.kind === 'punct' && close.value === ')')) {
          throw new FormulaError('syntax', '閉じ括弧がありません。', { position: close.position });
        }
        this.next();
        const callName = token.value.toUpperCase();
        const spec = FORMULA_FUNCTIONS[callName];
        if (!spec) {
          throw new FormulaError('unknown_function', `この関数は使えません: ${token.value}`, {
            position: token.position,
            reference: token.value,
          });
        }
        if (args.length < spec.min || args.length > spec.max) {
          throw new FormulaError(
            'arity',
            `${callName} の引数が合いません（${spec.signature}）。`,
            { position: token.position, reference: callName },
          );
        }
        return { type: 'call', name: callName, args };
      }

      let member: RefMember | undefined;
      if (this.peek().kind === 'punct' && this.peek().value === '.') {
        this.next();
        const memberToken = this.peek();
        if (memberToken.kind !== 'identifier') {
          throw new FormulaError('syntax', '「.」の後に項目名が必要です。', {
            position: memberToken.position,
          });
        }
        this.next();
        member = MEMBER_ALIASES[memberToken.value.toLowerCase()];
        if (!member) {
          throw new FormulaError(
            'syntax',
            `参照の項目は amount / rate / qty のいずれかです（${memberToken.value}）。`,
            { position: memberToken.position },
          );
        }
      }
      return { type: 'reference', name: token.value, ...(member ? { member } : {}) };
    }

    if (token.kind === 'eof') {
      throw new FormulaError('syntax', '式が途中で終わっています。', { position: token.position });
    }
    throw new FormulaError('syntax', `ここに値が必要です: ${token.value}`, {
      position: token.position,
    });
  }
}

/** Parse a formula (`= …` or a bare expression) into an AST. */
export function parseFormula(source: string): FormulaNode {
  const expression = normalizeFormulaSource(source);
  if (!expression) {
    throw new FormulaError('syntax', '数式が空です。');
  }
  return new Parser(tokenize(expression)).parse();
}

function roundHalfAwayFromZero(value: number, digits: number): number {
  const factor = 10 ** Math.max(-12, Math.min(12, Math.trunc(digits)));
  return (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Evaluate a parsed AST. `context.resolve` returns `undefined` for an unknown
 * name, which is reported as `unknown_reference` rather than silently becoming 0.
 */
export function evaluateAst(node: FormulaNode, context: ReferenceResolverContext): number {
  const value = evaluateNode(node, context);
  if (!Number.isFinite(value)) {
    throw new FormulaError('not_finite', '計算結果が有限の数値になりません（0 で除算した可能性があります）。');
  }
  return value;
}

function evaluateNode(node: FormulaNode, context: ReferenceResolverContext): number {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'reference': {
      const resolved = context.resolve(node.name, node.member);
      if (resolved === undefined || resolved === null || Number.isNaN(resolved)) {
        throw new FormulaError(
          'unknown_reference',
          node.member
            ? `参照が見つかりません: ${node.name}.${node.member}`
            : `参照が見つかりません: ${node.name}`,
          { reference: node.name },
        );
      }
      return resolved;
    }
    case 'unary': {
      const operand = evaluateNode(node.operand, context);
      return node.op === '-' ? -operand : operand;
    }
    case 'binary': {
      if (node.op === '^') {
        return Math.pow(evaluateNode(node.left, context), evaluateNode(node.right, context));
      }
      const left = evaluateNode(node.left, context);
      const right = evaluateNode(node.right, context);
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          if (right === 0) {
            throw new FormulaError('division_by_zero', '0 では割れません。');
          }
          return left / right;
        case '>':
          return left > right ? 1 : 0;
        case '<':
          return left < right ? 1 : 0;
        case '>=':
          return left >= right ? 1 : 0;
        case '<=':
          return left <= right ? 1 : 0;
        case '==':
          return nearlyEqual(left, right) ? 1 : 0;
        case '!=':
          return nearlyEqual(left, right) ? 0 : 1;
        default:
          throw new FormulaError('syntax', `未対応の演算子です: ${String(node.op)}`);
      }
    }
    case 'call':
      return evaluateCall(node.name, node.args, context);
    default:
      throw new FormulaError('syntax', '数式を解釈できません。');
  }
}

function evaluateCall(name: string, args: FormulaNode[], context: ReferenceResolverContext): number {
  // IF evaluates only the branch it selects, so `IF(x == 0, 0, 1 / x)` is safe.
  if (name === 'IF') {
    const condition = evaluateNode(args[0], context);
    return evaluateNode(condition !== 0 ? args[1] : args[2], context);
  }

  const values = args.map((arg) => evaluateNode(arg, context));

  switch (name) {
    case 'SUM':
      return values.reduce((sum, value) => sum + value, 0);
    case 'AVG':
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    case 'MIN':
      return values.reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY);
    case 'MAX':
      return values.reduce((max, value) => Math.max(max, value), Number.NEGATIVE_INFINITY);
    case 'ROUND':
      return roundHalfAwayFromZero(values[0], values[1] ?? 0);
    case 'CEIL':
      return Math.ceil(values[0]);
    case 'FLOOR':
      return Math.floor(values[0]);
    case 'ABS':
      return Math.abs(values[0]);
    case 'CLAMP': {
      const [value, min, max] = values;
      if (min > max) {
        throw new FormulaError('numeric_domain', 'CLAMP の最小値が最大値を超えています。');
      }
      return Math.min(Math.max(value, min), max);
    }
    case 'POW':
      return Math.pow(values[0], values[1]);
    case 'SQRT': {
      if (values[0] < 0) {
        throw new FormulaError('numeric_domain', 'SQRT に負の値を渡せません。');
      }
      return Math.sqrt(values[0]);
    }
    case 'LOOKUP': {
      // LOOKUP(key, k1, v1, k2, v2, …, [default])
      const [key, ...rest] = values;
      const hasDefault = (args.length - 1) % 2 === 1;
      const pairCount = hasDefault ? (rest.length - 1) / 2 : rest.length / 2;
      for (let pair = 0; pair < pairCount; pair += 1) {
        const candidate = rest[pair * 2];
        if (nearlyEqual(key, candidate)) return rest[pair * 2 + 1];
      }
      if (hasDefault) return rest[rest.length - 1];
      throw new FormulaError('numeric_domain', 'LOOKUP に一致するキーがなく、既定値もありません。');
    }
    default:
      throw new FormulaError('unknown_function', `この関数は使えません: ${name}`);
  }
}

/** All names and members a formula reads, in first-appearance order. */
export function extractReferences(ast: FormulaNode): Array<{ name: string; member?: RefMember }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; member?: RefMember }> = [];

  const walk = (node: FormulaNode) => {
    switch (node.type) {
      case 'reference': {
        const key = `${node.name}.${node.member ?? ''}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ name: node.name, ...(node.member ? { member: node.member } : {}) });
        }
        break;
      }
      case 'unary':
        walk(node.operand);
        break;
      case 'binary':
        walk(node.left);
        walk(node.right);
        break;
      case 'call':
        node.args.forEach(walk);
        break;
      default:
        break;
    }
  };

  walk(ast);
  return out;
}

/** Public resolver signature kept for callers that hold a plain function. */
export type FormulaResolver = ReferenceResolver;

export interface FormulaCheck {
  ok: boolean;
  ast?: FormulaNode;
  error?: FormulaError;
  references: Array<{ name: string; member?: RefMember }>;
}

/** Parse and (optionally) dry-run a formula for live validation in the UI. */
export function checkFormula(source: string, context?: ReferenceResolverContext): FormulaCheck {
  try {
    const ast = parseFormula(source);
    const references = extractReferences(ast);
    if (context) evaluateAst(ast, context);
    return { ok: true, ast, references };
  } catch (error) {
    const formulaError =
      error instanceof FormulaError
        ? error
        : new FormulaError('syntax', error instanceof Error ? error.message : '数式を解釈できません。');
    return { ok: false, error: formulaError, references: [] };
  }
}
