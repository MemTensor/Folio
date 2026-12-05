// A bounded reader for common LaTeX document structure. This is not a TeX
// interpreter: includes, packages, macros and executable commands never run.
export interface LatexBlock {
  from: number;
  to: number;
  line: number;
  html: string;
  kind: string;
}
export interface LatexResult {
  blocks: LatexBlock[];
  headings: { id: string; text: string; level: number; line: number }[];
  unsupported: string[];
  limited: boolean;
}
export const LATEX_LIMITS = {
  characters: 256000,
  blocks: 2000,
  depth: 24,
  output: 1000000,
  cells: 2000,
};
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const sections: Record<string, number> = {
  chapter: 1,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5,
};

export function parseLatex(source: string): LatexResult {
  const result: LatexResult = { blocks: [], headings: [], unsupported: [], limited: false };
  if (source.length > LATEX_LIMITS.characters) {
    result.limited = true;
    return result;
  }
  let output = 0,
    cells = 0,
    formulas = 0,
    mathCharacters = 0;
  const unsupported = new Set<string>();
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lineStarts.push(i + 1);
  function lineAt(offset: number) {
    let lo = 0,
      hi = lineStarts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  }
  function group(text: string, start: number, open = '{', close = '}') {
    while (/\s/.test(text[start] || '') && start < text.length) start++;
    if (text[start] !== open) return null;
    let depth = 1;
    for (let i = start + 1; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === open && ++depth > LATEX_LIMITS.depth) throw Error('depth');
      if (text[i] === close && --depth === 0)
        return { text: text.slice(start + 1, i), from: start, end: i + 1 };
    }
    return null;
  }
  function commentEnd(text: string, at: number) {
    const end = text.indexOf('\n', at);
    return end < 0 ? text.length : end;
  }
  function math(text: string, display: boolean) {
    if (++formulas > 64 || (mathCharacters += text.length) > 60000 || text.length > 10000) {
      unsupported.add('formula-limit');
      return '<code>' + escape(text) + '</code>';
    }
    return `<span class="${display ? 'math-preview' : 'formula-inline'}" data-math-source="${escape(text)}" data-math-display="${display ? 'true' : 'false'}">${escape(text)}</span>`;
  }
  function inline(text: string, depth = 0): string {
    if (depth > LATEX_LIMITS.depth) throw Error('depth');
    let html = '';
    for (let i = 0; i < text.length;) {
      const ch = text[i];
      if (ch === '%') {
        i = commentEnd(text, i);
        continue;
      }
      const delimiter = text.startsWith('$$', i)
        ? '$$'
        : ch === '$'
          ? '$'
          : text.startsWith('\\(', i)
            ? '\\('
            : text.startsWith('\\[', i)
              ? '\\['
              : '';
      if (delimiter) {
        const closing = delimiter === '\\(' ? '\\)' : delimiter === '\\[' ? '\\]' : delimiter;
        let end = i + delimiter.length;
        while ((end = text.indexOf(closing, end)) >= 0) {
          if (text[end - 1] !== '\\' || closing.startsWith('\\')) break;
          end += closing.length;
        }
        if (end >= 0) {
          html += math(
            text.slice(i + delimiter.length, end),
            delimiter === '$$' || delimiter === '\\[',
          );
          i = end + closing.length;
          continue;
        }
      }
      if (ch === '\\') {
        const command = /^\\([A-Za-z]+\*?|[^\n])/u.exec(text.slice(i));
        if (!command) {
          html += '\\';
          i++;
          continue;
        }
        const name = command[1].replace(/\*$/, ''),
          next = i + command[0].length;
        if (['%', '&', '$', '#', '_', '{', '}'].includes(name)) {
          html += escape(name);
          i = next;
          continue;
        }
        if (name === '\\') {
          html += '<br>';
          i = next;
          continue;
        }
        if ([' ', ',', ';', ':', '!', 'quad', 'qquad', 'enspace', 'hfill'].includes(name)) {
          html += ' ';
          i = next;
          continue;
        }
        if (name === 'LaTeX' || name === 'TeX') {
          html += name;
          i = next;
          continue;
        }
        if (name === 'verb') {
          const sep = text[next],
            end = sep ? text.indexOf(sep, next + 1) : -1;
          if (end >= 0) {
            html += '<code>' + escape(text.slice(next + 1, end)) + '</code>';
            i = end + 1;
            continue;
          }
        }
        const formats: Record<string, string> = {
          textbf: 'strong',
          textit: 'em',
          emph: 'em',
          texttt: 'code',
          textrm: 'span',
          textnormal: 'span',
          underline: 'u',
          caption: 'figcaption',
          footnote: 'small',
        };
        const arg = group(text, next);
        if (formats[name] && arg) {
          html += `<${formats[name]}>${inline(arg.text, depth + 1)}</${formats[name]}>`;
          i = arg.end;
          continue;
        }
        if (name === 'label' && arg) {
          i = arg.end;
          continue;
        }
        if (['cite', 'citep', 'citet', 'ref', 'eqref', 'autoref'].includes(name) && arg) {
          html += '<span class="latex-reference">[' + escape(arg.text) + ']</span>';
          i = arg.end;
          continue;
        }
        if (name === 'url' && arg) {
          html += '<a href="' + escape(arg.text) + '">' + escape(arg.text) + '</a>';
          i = arg.end;
          continue;
        }
        if (name === 'href' && arg) {
          const label = group(text, arg.end);
          if (label) {
            html += '<a href="' + escape(arg.text) + '">' + inline(label.text, depth + 1) + '</a>';
            i = label.end;
            continue;
          }
        }
        if (name === 'includegraphics') {
          const options = group(text, next, '[', ']'),
            asset = group(text, options?.end || next);
          if (asset) {
            html += `<span class="latex-asset" data-tex-asset="${escape(asset.text)}">${escape(asset.text)}</span>`;
            i = asset.end;
            continue;
          }
        }
        unsupported.add('\\' + name);
        // Preserve an unknown command and its adjacent argument as literal
        // source, including commands such as input/write18/newcommand.
        let end = next;
        const numeric = /^\d+/.exec(text.slice(end));
        if (numeric) end += numeric[0].length;
        for (let a = 0; a < 6; a++) {
          const value = group(text, end) || group(text, end, '[', ']');
          if (!value) break;
          end = value.end;
        }
        html += '<code class="latex-unsupported">' + escape(text.slice(i, end)) + '</code>';
        i = end;
        continue;
      }
      if (ch === '{') {
        const value = group(text, i);
        if (value) {
          html += inline(value.text, depth + 1);
          i = value.end;
          continue;
        }
      }
      if (ch === '~') html += '&nbsp;';
      else html += escape(ch);
      i++;
    }
    return html;
  }
  function environment(text: string, at: number) {
    const start = /^\\begin\{([A-Za-z*]+)\}/.exec(text.slice(at));
    if (!start) return null;
    const name = start[1],
      token = /\\(begin|end)\{([A-Za-z*]+)\}|%[^\n]*/g;
    token.lastIndex = at + start[0].length;
    let depth = 1,
      match;
    while ((match = token.exec(text))) {
      if (match[2] !== name) continue;
      if (match[1] === 'begin') depth++;
      if (match[1] === 'end' && --depth === 0)
        return {
          name,
          body: text.slice(at + start[0].length, match.index),
          bodyAt: at + start[0].length,
          end: token.lastIndex,
        };
    }
    return null;
  }
  function tabular(body: string) {
    const option = group(body, 0, '[', ']'),
      columns = group(body, option?.end || 0);
    if (!columns || /[^lcr|\s]/.test(columns.text)) return null;
    const aligns = columns.text.replace(/[|\s]/g, '');
    if (!aligns.length || aligns.length > 30) return null;
    const rows = body
      .slice(columns.end)
      .replace(/%[^\n]*/g, '')
      .replace(/\\(?:hline|toprule|midrule|bottomrule)\b/g, '')
      .trim()
      .split(/\\\\(?:\[[^\]]*\])?/)
      .filter((s) => s.trim());
    if (/\\(?:multicolumn|multirow|begin)\b/.test(body)) return null;
    return (
      '<table><tbody>' +
      rows
        .map((row) => {
          // Split only unescaped ampersands outside braces and math.
          const fields: string[] = [];
          let start = 0,
            depth = 0,
            inMath = false;
          for (let i = 0; i < row.length; i++) {
            if (row[i] === '\\') {
              i++;
              continue;
            }
            if (row[i] === '{') depth++;
            if (row[i] === '}') depth--;
            if (row[i] === '$') inMath = !inMath;
            if (row[i] === '&' && depth === 0 && !inMath) {
              fields.push(row.slice(start, i));
              start = i + 1;
            }
          }
          fields.push(row.slice(start));
          if ((cells += fields.length) > LATEX_LIMITS.cells || fields.length > aligns.length)
            throw Error('table-limit');
          return (
            '<tr>' +
            fields
              .map(
                (field, i) =>
                  `<td class="latex-align-${aligns[i] || 'l'}">${inline(field.trim())}</td>`,
              )
              .join('') +
            '</tr>'
          );
        })
        .join('') +
      '</tbody></table>'
    );
  }
  function envHTML(name: string, body: string, depth = 0): string {
    if (depth > LATEX_LIMITS.depth) throw Error('depth');
    if (
      [
        'equation',
        'equation*',
        'align',
        'align*',
        'gather',
        'gather*',
        'multline',
        'multline*',
        'displaymath',
      ].includes(name)
    )
      return math(name === 'displaymath' ? body : `\\begin{${name}}${body}\\end{${name}}`, true);
    if (['verbatim', 'lstlisting', 'minted'].includes(name)) {
      const option = group(body, 0, '[', ']');
      let start = option?.end || 0;
      if (name === 'minted') start = group(body, start)?.end || start;
      return '<pre><code>' + escape(body.slice(start).replace(/^\n/, '')) + '</code></pre>';
    }
    if (name === 'tabular') {
      const table = tabular(body);
      if (table) return '<div class="latex-table">' + table + '</div>';
    }
    if (name === 'itemize' || name === 'enumerate' || name === 'description') {
      const items: string[] = [];
      let from = -1;
      for (let i = 0; i < body.length;) {
        const env = environment(body, i);
        if (env) {
          i = env.end;
          continue;
        }
        if (body[i] === '%') {
          i = commentEnd(body, i);
          continue;
        }
        const item = /^\\item\b/.exec(body.slice(i));
        if (item) {
          if (from >= 0) items.push(body.slice(from, i));
          from = i + item[0].length;
          i = from;
        } else i++;
      }
      if (from >= 0) items.push(body.slice(from));
      const tag = name === 'enumerate' ? 'ol' : 'ul';
      return (
        `<${tag}>` +
        items
          .map((s) => {
            const label = group(s, 0, '[', ']');
            return (
              '<li>' +
              (label ? '<strong>' + inline(label.text) + '</strong> ' : '') +
              bodyHTML(s.slice(label?.end || 0), depth + 1) +
              '</li>'
            );
          })
          .join('') +
        `</${tag}>`
      );
    }
    if (
      ['abstract', 'quote', 'quotation', 'center', 'figure', 'figure*', 'table', 'table*'].includes(
        name,
      )
    ) {
      const option = group(body, 0, '[', ']');
      return (
        `<div class="latex-env latex-${name.replace('*', '')}">` +
        bodyHTML(body.slice(option?.end || 0), depth + 1) +
        '</div>'
      );
    }
    unsupported.add('\\begin{' + name + '}');
    return (
      '<pre class="latex-unsupported">' + escape(`\\begin{${name}}${body}\\end{${name}}`) + '</pre>'
    );
  }
  function bodyHTML(text: string, depth: number): string {
    let html = '',
      start = 0;
    for (let i = 0; i < text.length;) {
      const env = environment(text, i);
      if (env) {
        html += inline(text.slice(start, i), depth) + envHTML(env.name, env.body, depth + 1);
        start = i = env.end;
      } else i++;
    }
    return html + inline(text.slice(start), depth);
  }
  function push(from: number, to: number, kind: string, html: string) {
    output += html.length;
    if (result.blocks.length >= LATEX_LIMITS.blocks || output > LATEX_LIMITS.output)
      throw Error('limit');
    result.blocks.push({ from, to, line: lineAt(from), kind, html });
  }
  try {
    const document = /\\begin\{document\}/.exec(source);
    let i = document ? document.index + document[0].length : 0;
    const endMatch = /\\end\{document\}/g;
    endMatch.lastIndex = i;
    const end = document ? (endMatch.exec(source)?.index ?? source.length) : source.length;
    const title: Record<string, string> = {};
    if (document) {
      const preamble = source.slice(0, document.index);
      if (preamble.trim())
        push(
          0,
          document.index,
          'preamble',
          '<details><summary>LaTeX</summary><pre>' + escape(preamble) + '</pre></details>',
        );
      for (const name of ['title', 'author', 'date']) {
        const match = new RegExp('\\\\' + name + '\\b').exec(preamble);
        const arg = match ? group(preamble, match.index + match[0].length) : null;
        if (arg) title[name] = arg.text;
      }
    }
    while (i < end) {
      if (/\s/.test(source[i])) {
        i++;
        continue;
      }
      if (source[i] === '%') {
        i = commentEnd(source, i);
        continue;
      }
      const env = environment(source, i);
      if (env) {
        push(i, env.end, 'environment', envHTML(env.name, env.body));
        i = env.end;
        continue;
      }
      const command = /^\\([A-Za-z]+)\*?/.exec(source.slice(i));
      if (command && sections[command[1]]) {
        const option = group(source, i + command[0].length, '[', ']'),
          arg = group(source, option?.end || i + command[0].length);
        if (arg) {
          const level = sections[command[1]],
            id = 'tex-heading-' + i;
          result.headings.push({
            id,
            level,
            text: arg.text.replace(/\\[A-Za-z]+/g, '').replace(/[{}]/g, ''),
            line: lineAt(i),
          });
          push(i, arg.end, 'heading', `<h${level} id="${id}">${inline(arg.text)}</h${level}>`);
          i = arg.end;
          continue;
        }
      }
      if (command?.[1] === 'maketitle') {
        push(
          i,
          i + command[0].length,
          'title',
          `<header class="latex-title"><h1>${inline(title.title || '')}</h1><p>${inline(title.author || '')}</p><p>${inline(title.date || '')}</p></header>`,
        );
        i += command[0].length;
        continue;
      }
      // Paragraph boundaries are structural commands, environments or blank
      // lines. Inline math and nested formatting remain in the same block.
      let to = i;
      while (to < end) {
        if (
          to > i &&
          (source.startsWith('\\begin{', to) ||
            /^\\(?:chapter|section|subsection|subsubsection|paragraph|subparagraph|maketitle)\b/.test(
              source.slice(to),
            ) ||
            /^\n[\t \r]*\n/.test(source.slice(to)))
        )
          break;
        if (source[to] === '%') {
          to = commentEnd(source, to);
          continue;
        }
        if (source[to] === '\\' && ['{', '}', '%', '\\'].includes(source[to + 1])) {
          to += 2;
          continue;
        }
        to++;
      }
      if (to <= i) to = i + 1;
      push(i, to, 'paragraph', '<p>' + inline(source.slice(i, to)) + '</p>');
      i = to;
    }
  } catch {
    result.limited = true;
  }
  result.unsupported = [...unsupported].slice(0, 30);
  return result;
}
