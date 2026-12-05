import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const module = { exports: {} };
const source = (
  await build({
    entryPoints: ['src/pretty-json.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
).outputFiles[0].text;
new Function('module', source)(module);
const { prettyJSON, PRETTY_LIMITS } = module.exports;

test('pretty source separates fields with indentation and preserves exact scalar and key lexemes', () => {
  const source = String.raw`{"\u0069d":90071992547409931234,"id":1e999,"id":-0,"text":"a  b\n\u4e2d\"quoted\"\\end","options":{"A":"first","B":true},"empty":[]}`;
  const result = prettyJSON([{ source, line: 1, valid: true }]);
  assert.equal(result.error, undefined);
  assert(result.text.startsWith('{\n  "\\u0069d": 90071992547409931234,\n'));
  assert(result.text.includes('"id": 1e999,\n  "id": -0'));
  assert(result.text.includes(String.raw`"text": "a  b\n\u4e2d\"quoted\"\\end"`));
  assert(result.text.includes('"options": {\n    "A": "first",\n    "B": true\n  }'));
  assert(result.text.includes('"empty": []'));
  assert.deepEqual(JSON.parse(result.text), JSON.parse(source));
  for (const fold of result.folds) {
    assert(['{', '['].includes(result.text[fold.from - 1]));
    assert(['}', ']'].includes(result.text[fold.to]));
    assert.equal(result.text.slice(0, fold.from).split('\n').length, fold.line);
  }
});
test('JSONL keeps each record independent, retains invalid rows and maps original line numbers', () => {
  const result = prettyJSON([
    { source: '{"a":[1,2]}', line: 3, valid: true },
    { source: 'invalid row', line: 5, valid: false },
    { source: '{"b":{"c":null}}', line: 6, valid: true },
  ]);
  assert.equal(result.error, undefined);
  assert(result.text.includes('\n\ninvalid row\n\n{\n'));
  assert.deepEqual(
    result.origins.map((origin) => origin.sourceLine),
    [3, 5, 6],
  );
  for (const origin of result.origins) assert(result.text.split('\n')[origin.line - 1].length > 0);
  assert.equal(
    result.folds.filter((fold) => result.origins.some((origin) => origin.line === fold.line))
      .length,
    2,
  );
});
test('formatting is bounded and never returns a silently truncated JSON document', () => {
  const limited = prettyJSON([
    { source: '"' + 'x'.repeat(PRETTY_LIMITS.characters) + '"', line: 1, valid: true },
  ]);
  assert.equal(limited.error, 'limit');
  assert.equal(limited.text, '');
  assert.equal(
    prettyJSON(Array.from({ length: 51 }, () => ({ source: '{}', line: 1, valid: true }))).error,
    'limit',
  );
  assert.equal(
    prettyJSON([{ source: '['.repeat(65) + '0' + ']'.repeat(65), line: 1, valid: true }]).error,
    'limit',
  );
  assert.equal(prettyJSON([{ source: '[}', line: 1, valid: true }]).error, 'syntax');
  assert.equal(prettyJSON([{ source: '["unterminated]', line: 1, valid: true }]).error, 'syntax');
});
