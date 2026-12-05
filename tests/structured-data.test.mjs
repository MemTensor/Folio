import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { documentFormat } from '../src/document-format.mjs';
const require = createRequire(import.meta.url);
const source = (
  await build({
    entryPoints: ['src/structured-data.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
).outputFiles[0].text;
const bundled = { exports: {} };
new Function('module', source)(bundled);
const { parseData, nodeMatches, DATA_LIMITS } = bundled.exports;

test('JSON keeps large numbers, duplicate fields, escaped content and source order intact', () => {
  const source =
    '{"id":90071992547409931234,"id":1e999,"__proto__":{"safe":true},"text":"line\\n\\\"quoted\\\"","nothing":null}';
  const result = parseData(source, 'json');
  assert.equal(result.error, undefined);
  assert.deepEqual(
    result.root.children.map((child) => child.key),
    ['id', 'id', '__proto__', 'text', 'nothing'],
  );
  assert.equal(result.root.children[0].node.value, '90071992547409931234');
  assert.equal(result.root.children[1].node.value, '1e999');
  assert.equal(result.root.children[3].node.value, 'line\n"quoted"');
  assert(nodeMatches(result.root, 'quoted'));
  assert.equal({}.safe, undefined);
});
test('invalid JSON reports line and column without accepting loose syntax', () => {
  for (const source of [
    '{"a":1,}',
    '[1,]',
    '01',
    'NaN',
    'true false',
    '{unquoted:1}',
    '"bad\\q"',
    '"line\nline"',
  ])
    assert.equal(parseData(source, 'json').error, 'syntax', source);
  const result = parseData('{\n "a": 1,\n}', 'json');
  assert.equal(result.line, 3);
  assert.equal(result.column, 1);
  assert.equal(parseData('false', 'json').root.value, 'false');
});
test('JSONL isolates bad lines, keeps physical line numbers and accepts heterogeneous records', () => {
  const result = parseData('{"name":"first"}\r\n\ninvalid\n[1,2]\nnull\n{"extra":true}\n', 'jsonl');
  assert.equal(result.issues, 1);
  assert.deepEqual(
    result.records.map((record) => record.line),
    [1, 3, 4, 5, 6],
  );
  assert.equal(result.records[1].raw, 'invalid');
  assert.equal(result.records[2].node.type, 'array');
  assert.deepEqual(result.columns, ['name', 'extra']);
  assert.equal(result.records[4].node.type, 'object');
});
test('CSV handles quoted commas, escaped quotes, embedded newlines, empty and uneven fields', () => {
  const result = parseData(
    'name,note,score\r\nA,"one, two\r\nthree ""quotes""",1\r\nB,,\r\nC,extra\r\n',
    'csv',
  );
  assert.equal(result.error, undefined);
  assert.equal(result.records.length, 3);
  assert.equal(result.records[0].node.children[1].node.value, 'one, two\r\nthree "quotes"');
  assert.deepEqual(
    result.records.map((record) => record.line),
    [2, 4, 5],
  );
  assert.equal(result.records[1].node.children[2].node.value, '');
  assert.equal(result.issues, 1);
  for (const source of ['a,b\n"unclosed,x', 'a,b\n"closed"garbage,x', 'a,b\nab"cd,x'])
    assert.equal(parseData(source, 'csv').error, 'syntax');
});
test('TSV preserves cells as text, duplicate headers and formula-like content', () => {
  const result = parseData('id\tid\tformula\n0001\t9007199254740993\t=SUM(A1:A2)\n', 'tsv');
  assert.equal(result.records[0].node.children[0].node.value, '0001');
  assert.equal(result.records[0].node.children[2].node.value, '=SUM(A1:A2)');
  assert.equal(result.root.children[0].node.value, result.root.children[1].node.value);
});
test('parsing and table schemas have explicit limits', () => {
  assert.equal(parseData(' '.repeat(DATA_LIMITS.characters + 1), 'json').error, 'size');
  assert.equal(parseData('['.repeat(70) + '0' + ']'.repeat(70), 'json').error, 'complexity');
  const records = parseData('{}\n'.repeat(10_001), 'jsonl');
  assert.equal(records.records.length, 10_000);
  assert.equal(records.limited, true);
  const many = parseData('[' + Array.from({ length: 100_001 }, () => '0').join(',') + ']', 'json');
  assert.equal(many.error, 'complexity');
  const wide = parseData(
    JSON.stringify([Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i), i]))]),
    'json',
  );
  assert.equal(wide.columns.length, 20);
  assert.equal(
    wide.records[0].node.children.length,
    100,
    'detail tree keeps fields outside the table',
  );
});
test('all admitted data formats preserve source bytes and CAS conflicts through FileStore', async (t) => {
  const { FileStore } = require('../core/file-store.cjs');
  const { supportedText, TEXT_EXTENSIONS } = require('../core/text-formats.cjs');
  const {
    documentAllowed,
    browsableDocumentAllowed,
  } = require('../core/document-catalog-policy.cjs');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'folio-text-formats-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, 'project');
  await fs.mkdir(root);
  const store = new FileStore(path.join(temporary, 'state'));
  await store.setRoot(root);
  t.after(() => store.close());
  for (const extension of ['json', 'jsonl', 'ndjson', 'csv', 'tsv', 'txt', 'log']) {
    const file = path.join(root, 'fixture.' + extension),
      original = '\uFEFF{"id":9007199254740993}\r\n';
    assert(supportedText(file));
    await fs.writeFile(file, original);
    const read = await store.read(file);
    assert.equal(read.content, '{"id":9007199254740993}\n');
    assert.equal(
      (await store.save({ path: file, content: read.content, expectedHash: read.hash })).ok,
      true,
    );
    assert.equal(await fs.readFile(file, 'utf8'), original);
    await fs.writeFile(file, 'external');
    assert.equal(
      (await store.save({ path: file, content: 'human', expectedHash: read.hash })).ok,
      false,
    );
    assert.equal(await fs.readFile(file, 'utf8'), 'external');
    assert(browsableDocumentAllowed('docs/fixture.' + extension, false));
    if (extension !== 'txt')
      assert.equal(
        documentAllowed('docs/fixture.' + extension, false),
        false,
        'automatic Agent lookup scope stays bounded',
      );
  }
  assert.equal(documentFormat('C:\\notes\\A.NDJSON'), 'jsonl');
  assert.equal(documentFormat('note.txt'), 'text');
  for (const extension of TEXT_EXTENSIONS) assert(supportedText('A.' + extension.toUpperCase()));
  for (const file of ['secrets.env', 'key.pem', 'program.js', 'image.png'])
    assert.equal(supportedText(file), false);
  assert.equal(browsableDocumentAllowed('.private/secrets.json', false), false);
  assert.equal(browsableDocumentAllowed('node_modules/package.json', false), false);
});
