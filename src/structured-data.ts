export type DataNode = {
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
  value?: string;
  children?: { key: string; node: DataNode }[];
};
export type DataRecord = {
  line: number;
  node?: DataNode;
  error?: string;
  raw?: string;
  from?: number;
  to?: number;
};
export type DataResult = {
  root?: DataNode;
  records: DataRecord[];
  columns: string[];
  issues: number;
  error?: string;
  line?: number;
  column?: number;
  limited?: boolean;
};
export const DATA_LIMITS = Object.freeze({
  characters: 4_000_000,
  nodes: 100_000,
  depth: 64,
  records: 10_000,
});

class ParseFailure extends Error {
  constructor(
    readonly offset: number,
    readonly reason: string,
  ) {
    super(reason);
  }
}

/** A bounded JSON syntax tree, preserving number lexemes and duplicate keys.
 * It is only a view; serialization never writes back to the document. */
function parseJSON(source: string, budget: { nodes: number }): DataNode {
  let at = 0;
  const fail = (reason = 'syntax'): never => {
    throw new ParseFailure(at, reason);
  };
  const space = () => {
    while (at < source.length && /[\x20\t\r\n]/.test(source[at])) at++;
  };
  const string = () => {
    const start = at++;
    while (at < source.length) {
      const char = source[at++];
      if (char === '"') {
        try {
          return JSON.parse(source.slice(start, at)) as string;
        } catch {
          fail();
        }
      }
      if (char === '\\') at++;
      else if (char.charCodeAt(0) < 32) fail();
    }
    return fail();
  };
  const value = (depth: number): DataNode => {
    space();
    if (depth > DATA_LIMITS.depth || ++budget.nodes > DATA_LIMITS.nodes) fail('complexity');
    const char = source[at];
    if (char === '"') return { type: 'string', value: string() };
    if (char === '{' || char === '[') {
      at++;
      const object = char === '{',
        close = object ? '}' : ']';
      const children: { key: string; node: DataNode }[] = [];
      space();
      if (source[at] === close) {
        at++;
        return { type: object ? 'object' : 'array', children };
      }
      while (at < source.length) {
        space();
        let key = String(children.length);
        if (object) {
          if (source[at] !== '"') fail();
          key = string();
          space();
          if (source[at++] !== ':') fail();
        }
        children.push({ key, node: value(depth + 1) });
        space();
        if (source[at] === close) {
          at++;
          return { type: object ? 'object' : 'array', children };
        }
        if (source[at++] !== ',') fail();
      }
      return fail();
    }
    const token = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(
      source.slice(at),
    );
    if (!token) return fail();
    at += token[0].length;
    return {
      type: token[0] === 'null' ? 'null' : /^(true|false)$/.test(token[0]) ? 'boolean' : 'number',
      value: token[0],
    };
  };
  const root = value(0);
  space();
  if (at !== source.length) fail();
  return root;
}

function location(source: string, at: number) {
  const before = source.slice(0, at).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}
export function nodeText(node?: DataNode): string {
  if (!node) return '—';
  if (node.type === 'object') return `{ ${node.children?.length || 0} }`;
  if (node.type === 'array') return `[ ${node.children?.length || 0} ]`;
  return node.value ?? 'null';
}
export function nodeMatches(node: DataNode, query: string): boolean {
  return (
    !!node.value?.toLocaleLowerCase().includes(query) ||
    !!node.children?.some(
      ({ key, node }) => key.toLocaleLowerCase().includes(query) || nodeMatches(node, query),
    )
  );
}
export function recordColumns(records: DataRecord[]) {
  const keys = new Set<string>();
  for (const { node } of records) {
    if (node?.type !== 'object') continue;
    for (const { key } of node.children || []) {
      keys.add(key);
      if (keys.size >= 20) return [...keys];
    }
  }
  return [...keys];
}

function parseDelimited(source: string, delimiter: string): DataResult {
  const rows: { cells: string[]; line: number }[] = [];
  let cells: string[] = [],
    cell = '',
    quoted = false,
    afterQuote = false,
    line = 1,
    start = 1;
  const push = () => {
    cells.push(cell);
    cell = '';
    afterQuote = false;
  };
  const row = () => {
    push();
    rows.push({ cells, line: start });
    cells = [];
    start = line + 1;
  };
  let nodes = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        cell += char;
        if (char === '\n') line++;
      }
    } else if (char === '"' && !cell && !afterQuote) quoted = true;
    else if (char === delimiter) {
      push();
      if (++nodes > DATA_LIMITS.nodes) throw new ParseFailure(i, 'complexity');
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row();
      line++;
      if (rows.length > DATA_LIMITS.records) throw new ParseFailure(i, 'complexity');
    } else if (char === '"' || afterQuote) throw new ParseFailure(i, 'syntax');
    else cell += char;
  }
  if (quoted) throw new ParseFailure(source.length, 'syntax');
  if (cell || cells.length || afterQuote) row();
  const header = rows.shift()?.cells || [];
  const records: DataRecord[] = rows.map(({ cells, line }) => ({
    line,
    node: {
      type: 'object',
      children: cells.map((value, i) => ({ key: String(i), node: { type: 'string', value } })),
    },
    ...(cells.length !== header.length ? { error: 'columns' } : {}),
  }));
  const width = Math.max(header.length, ...records.map(({ node }) => node!.children!.length), 0);
  return {
    records,
    columns: Array.from({ length: Math.min(width, 20) }, (_, i) => String(i)),
    root: {
      type: 'array',
      children: header.map((value, i) => ({ key: String(i), node: { type: 'string', value } })),
    },
    issues: records.filter((r) => r.error).length,
    limited: width > 20,
  };
}

export function parseData(source: string, format: string): DataResult {
  if (source.length > DATA_LIMITS.characters)
    return { records: [], columns: [], issues: 0, error: 'size' };
  const budget = { nodes: 0 };
  try {
    if (format === 'csv' || format === 'tsv')
      return parseDelimited(source, format === 'csv' ? ',' : '\t');
    if (format === 'jsonl') {
      const records: DataRecord[] = [];
      const lines = source.split('\n');
      let limited = false;
      let offset = 0;
      for (let i = 0; i < lines.length; i++) {
        const from = offset,
          to = from + lines[i].length;
        offset = to + 1;
        if (!lines[i].trim()) continue;
        if (records.length >= DATA_LIMITS.records) {
          limited = true;
          break;
        }
        try {
          records.push({ line: i + 1, from, to, node: parseJSON(lines[i], budget) });
        } catch (error) {
          if (error instanceof ParseFailure && error.reason === 'complexity') {
            limited = true;
            break;
          }
          records.push({ line: i + 1, from, to, error: 'syntax', raw: lines[i].slice(0, 4000) });
        }
      }
      return {
        records,
        columns: recordColumns(records),
        issues: records.filter((r) => r.error).length,
        limited,
      };
    }
    const root = parseJSON(source, budget);
    const records =
      root.type === 'array'
        ? root.children!.map(({ node }, i) => ({ line: i + 1, node }))
        : [{ line: 1, node: root }];
    return { root, records, columns: recordColumns(records), issues: 0 };
  } catch (error) {
    return {
      records: [],
      columns: [],
      issues: 0,
      error: error instanceof ParseFailure ? error.reason : 'syntax',
      ...(error instanceof ParseFailure ? location(source, error.offset) : {}),
    };
  }
}
