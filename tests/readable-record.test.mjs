import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const require = createRequire(import.meta.url);
const module = { exports: {} };
const built = (
  await build({
    stdin: {
      contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {RecordCard} from './src/ReadableRecord'; import {parseData} from './src/structured-data'; export const render = (source, first = true) => renderToStaticMarkup(<RecordCard node={parseData(source, 'json').root} number={1} first={first} onSource={() => {}}/>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
).outputFiles[0].text;
new Function('module', 'require', built)(module, require);
const { render } = module.exports;
test('conversation records prioritize full question and answer, escape content and defer metadata', () => {
  const html = render(
    JSON.stringify({
      id: 'generated',
      secret_metadata: 'DEFERRED_METADATA',
      messages: [
        { role: 'user', content: 'Generated question' },
        { role: 'assistant', content: '<script>untrusted()</script>Generated answer' },
      ],
    }),
  );
  assert(html.includes('record-conversation'));
  assert(html.includes('from-user'));
  assert(html.includes('Generated answer'));
  assert(html.includes('&lt;script&gt;'));
  assert(!html.includes('<script>'));
  assert(!html.includes('DEFERRED_METADATA'));
});
test('step and tool records render without table layout or eagerly constructing later rounds', () => {
  const html = render(
    JSON.stringify({
      solver_input: { question: 'Generated scenario' },
      rounds: [
        {
          round: 1,
          visible_text: 'Read the generated evidence',
          calls: [
            { tool: 'read_evidence', args: { id: 'E1' }, result: '{"text":"Generated evidence"}' },
          ],
        },
        { round: 2, visible_text: 'DEFERRED_NEXT_ROUND' },
      ],
    }),
  );
  assert(html.includes('Read the generated evidence'));
  assert(html.includes('read_evidence'));
  assert(!html.includes('DEFERRED_NEXT_ROUND'));
  assert(!html.includes('<table'));
});
test('collapsed record cards keep long bodies out of the rendered DOM', () => {
  const html = render(
    JSON.stringify({ question: 'Short title', answer: 'UNLOADED_BODY'.repeat(1000) }),
    false,
  );
  assert(html.includes('Short title'));
  assert(!html.includes('UNLOADED_BODY'));
});
test('new data views have English wording for every literal UI label', async () => {
  const dictionary = require('../src/translations.en.json');
  for (const file of [
    'DataDocument.tsx',
    'ReadableRecord.tsx',
    'LargeDataDocument.tsx',
    'PrettySource.tsx',
  ]) {
    const source = await fs.readFile(new URL('../src/' + file, import.meta.url), 'utf8');
    for (const [, label] of source.matchAll(/\bt\('([^']+)'/g))
      if (/[\u3400-\u9fff]/.test(label))
        assert(Object.hasOwn(dictionary, label), file + ': ' + label);
  }
});
