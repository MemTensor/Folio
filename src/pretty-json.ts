export type PrettyBlock = { source: string; line: number; valid: boolean };
export type PrettyResult = {
  text: string;
  folds: { line: number; from: number; to: number }[];
  origins: { line: number; sourceLine: number }[];
  error?: 'limit' | 'syntax';
};
export const PRETTY_LIMITS = Object.freeze({
  characters: 2_000_000,
  lines: 50_000,
  blocks: 50,
  depth: 64,
});

/** Whitespace-only presentation. Keep quoted lexemes, numbers, duplicate keys
 * and field order byte-for-byte rather than round-tripping through JSON.parse. */
export function prettyJSON(blocks: PrettyBlock[]): PrettyResult {
  const chunks: string[] = [],
    folds: PrettyResult['folds'] = [],
    origins: PrettyResult['origins'] = [];
  let size = 0,
    line = 1;
  const write = (text: string) => {
    if (size + text.length > PRETTY_LIMITS.characters) throw Error('limit');
    chunks.push(text);
    size += text.length;
  };
  const newline = (depth: number) => {
    if (++line > PRETTY_LIMITS.lines) throw Error('limit');
    write('\n' + '  '.repeat(depth));
  };
  try {
    if (
      blocks.length > PRETTY_LIMITS.blocks ||
      blocks.reduce((n, b) => n + b.source.length, 0) > 4_000_000
    )
      throw Error('limit');
    for (const [index, block] of blocks.entries()) {
      if (index) {
        newline(0);
        newline(0);
      }
      origins.push({ line, sourceLine: block.line });
      if (!block.valid) {
        write(block.source);
        continue;
      }
      const source = block.source;
      const stack: { char: string; from: number; line: number; empty: boolean }[] = [];
      for (let at = 0; at < source.length;) {
        const char = source[at];
        if (/[ \t\r\n]/.test(char)) {
          at++;
          continue;
        }
        if (char === '"') {
          const start = at++;
          let closed = false;
          while (at < source.length) {
            const next = source[at++];
            if (next === '\\') {
              at++;
              continue;
            }
            if (next === '"') {
              closed = true;
              break;
            }
          }
          if (!closed) throw Error('syntax');
          write(source.slice(start, at));
        } else if (char === '{' || char === '[') {
          if (stack.length >= PRETTY_LIMITS.depth) throw Error('limit');
          write(char);
          at++;
          let next = at;
          while (next < source.length && /[ \t\r\n]/.test(source[next])) next++;
          const empty = source[next] === (char === '{' ? '}' : ']');
          stack.push({ char, from: size, line, empty });
          if (!empty) newline(stack.length);
        } else if (char === '}' || char === ']') {
          const open = stack.pop();
          if (!open || (char === '}' ? open.char !== '{' : open.char !== '['))
            throw Error('syntax');
          if (!open.empty) {
            newline(stack.length);
            folds.push({ line: open.line, from: open.from, to: size });
          }
          write(char);
          at++;
        } else if (char === ',') {
          write(',');
          at++;
          newline(stack.length);
        } else if (char === ':') {
          write(': ');
          at++;
        } else {
          const start = at;
          while (at < source.length && !/[ \t\r\n{},\[\]:"]/.test(source[at])) at++;
          if (start === at) throw Error('syntax');
          write(source.slice(start, at));
        }
      }
      if (stack.length) throw Error('syntax');
    }
    return { text: chunks.join(''), folds, origins };
  } catch (error) {
    return {
      text: '',
      folds: [],
      origins: [],
      error: error instanceof Error && error.message === 'limit' ? 'limit' : 'syntax',
    };
  }
}
