import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { documentFormat } from '../src/document-format.mjs';
const require = createRequire(import.meta.url);
const source = (
  await build({
    entryPoints: ['src/latex.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
  })
).outputFiles[0].text;
const context = { module: { exports: {} }, exports: {} };
vm.runInNewContext(source, context);
const { parseLatex, LATEX_LIMITS } = context.module.exports;

export const fixture = String.raw`\documentclass{article}
\usepackage{amsmath,booktabs}
\title{Generated document}
\author{Folio fixture}
\date{2026}
\begin{document}
\maketitle
\section{Overview}
A \textbf{bold} and \emph{emphasized} paragraph with $x^2$ and \(\eta\). 100\% unchanged.

\subsection{Evidence}
\begin{itemize}
\item First finding
\item Second finding
\begin{enumerate}\item Nested item\end{enumerate}
\end{itemize}
\begin{align*}
E &= mc^2 \\
x &= \frac{1}{2}
\end{align*}
\begin{tabular}{lr}
\toprule
Metric & Value \\
\midrule
Accuracy & 0.9 \\
\bottomrule
\end{tabular}
\input{never-read.tex}
\begin{verbatim}
<script>alert('never execute')</script>
100% source
\end{verbatim}
\end{document}`;

test('LaTeX reader renders bounded structure and preserves exact source locations', () => {
  assert.equal(documentFormat('/generated/paper.tex'), 'latex');
  assert.equal(documentFormat('C:\\generated\\paper.LTX'), 'latex');
  assert(require('../core/text-formats.cjs').supportedText('paper.tex'));
  const result = parseLatex(fixture),
    html = result.blocks.map((b) => b.html).join('');
  assert.equal(result.limited, false);
  assert.equal(result.headings.length, 2);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>emphasized<\/em>/);
  assert.match(html, /<ul>/);
  assert.match(html, /<ol>/);
  assert.match(html, /<table>/);
  assert.match(html, /data-math-source=/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /100% source/);
  assert(result.unsupported.includes('\\input'));
  assert.match(html, /never-read.tex/);
  for (const block of result.blocks) {
    assert(block.to > block.from && block.to <= fixture.length);
    assert.equal(block.line, fixture.slice(0, block.from).split('\n').length);
  }
  const heading = result.blocks.find((b) => b.kind === 'heading');
  assert.equal(fixture.slice(heading.from, heading.to), '\\section{Overview}');
});

test('unsupported environments, unsafe markup, unmatched commands remain visible source', () => {
  const source = String.raw`\section{<img src=x onerror=alert(1)>}
\begin{unknown}Keep every word.\end{unknown}
\write18{touch /tmp/NEVER_EXECUTE}
\href{javascript:alert(1)}{untrusted link}
\begin{tabular}{p{4cm}}Unsupported column\end{tabular}`;
  const result = parseLatex(source),
    html = result.blocks.map((b) => b.html).join('');
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Keep every word/);
  assert.match(html, /NEVER_EXECUTE/);
  assert(result.unsupported.includes('\\begin{unknown}'));
  assert(result.unsupported.includes('\\begin{tabular}'));
  assert.equal(parseLatex('\\textbf{unclosed').limited, false);
});

test('large, deeply nested or many-formula LaTeX has explicit bounded fallback', () => {
  assert.equal(parseLatex('x'.repeat(LATEX_LIMITS.characters + 1)).limited, true);
  assert.equal(parseLatex('\\textbf{'.repeat(100) + 'x' + '}'.repeat(100)).limited, true);
  const many = parseLatex(Array(100).fill('$x$').join(' '));
  assert(many.unsupported.includes('formula-limit'));
  assert.equal(
    many.blocks
      .map((b) => b.html)
      .join('')
      .match(/data-math-source=/g).length,
    64,
  );
});
