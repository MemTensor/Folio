import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { FileStore } = require('../core/file-store.cjs');
const { LargeTextReader, openTextDocument, stamp } = require('../core/large-text.cjs');
async function fixture(t) {
  const directory = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'folio-large-text-')),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'project');
  await fs.mkdir(root);
  const store = new FileStore(path.join(directory, 'state'));
  await store.setRoot(root);
  const reader = new LargeTextReader();
  t.after(async () => {
    await reader.close();
    await store.close();
  });
  return { directory, root, store, reader };
}
test('an editable file growing after stat is stopped at the read budget before decoding', async (t) => {
  const { root, store } = await fixture(t);
  const { MAX_BYTES } = require('../core/file-store.cjs');
  const file = path.join(root, 'growing.jsonl');
  await fs.writeFile(file, '{}\n');
  const original = fs.open;
  let bytes = 0;
  fs.open = async (target, ...args) => {
    const handle = await original(target, ...args);
    if (target === file) {
      const stat = handle.stat.bind(handle),
        read = handle.read.bind(handle);
      handle.stat = async () => {
        const snapshot = await stat();
        await fs.truncate(file, MAX_BYTES + 1);
        return snapshot;
      };
      handle.read = async (...args) => {
        const result = await read(...args);
        bytes += result.bytesRead;
        return result;
      };
    }
    return handle;
  };
  try {
    await assert.rejects(store.snapshot(file), /读取时增长/);
    assert.equal(bytes, MAX_BYTES + 1);
    assert.equal((await fs.stat(file)).size, MAX_BYTES + 1);
  } finally {
    fs.open = original;
  }
});
test('a 5 GiB sparse JSONL opens and seeks without a full read, hash, history or write', async (t) => {
  const { root, store, reader, directory } = await fixture(t);
  const file = path.join(root, 'generated.jsonl');
  const handle = await fs.open(file, 'w');
  const size = 5 * 1024 ** 3,
    tailOffset = size - 200;
  await handle.truncate(size);
  await handle.write(
    Array.from({ length: 80 }, (_, i) => JSON.stringify({ i, text: '生成资料' }) + '\n').join(''),
    0,
  );
  await handle.write('\n{"tail":"GENERATED_TAIL"}\n', tailOffset);
  await handle.close();
  const started = performance.now();
  const metadata = await openTextDocument(store, file);
  assert.equal(metadata.content, '');
  assert.equal(metadata.large.size, size);
  assert.equal(
    (await fs.readdir(directory)).includes('state'),
    false,
    'No full-content history is created.',
  );
  const page = await reader.read(store, {
    id: 'first',
    path: file,
    version: metadata.hash,
    offset: 0,
  });
  assert.equal(page.content.trimEnd().split('\n').length, 50);
  assert(page.nextOffset < 256 * 1024);
  assert.equal(page.partialEnd, false);
  const tail = await reader.read(store, {
    id: 'tail',
    path: file,
    version: metadata.hash,
    offset: tailOffset + 1,
  });
  assert(tail.content.includes('GENERATED_TAIL'));
  assert(tail.content.length <= 256 * 1024);
  const notFound = await reader.read(store, {
    id: 'search',
    path: file,
    version: metadata.hash,
    offset: 1024 * 1024,
    query: 'NEVER_GENERATED',
  });
  assert.equal(notFound.found, false);
  assert.equal(notFound.scanned, 8 * 1024 * 1024);
  assert.equal(notFound.eof, false);
  const found = await reader.read(store, {
    id: 'find-tail',
    path: file,
    version: metadata.hash,
    offset: tailOffset - 1024,
    query: 'GENERATED_TAIL',
  });
  assert.equal(found.found, true);
  assert(found.content.includes('GENERATED_TAIL'));
  await assert.rejects(
    store.save({ path: file, content: 'truncated', expectedHash: metadata.hash }),
    /16 MB/,
  );
  assert.equal((await fs.stat(file)).size, size);
  t.diagnostic(
    `5 GiB sparse fixture: open, two seeks and bounded searches completed in ${Math.round(performance.now() - started)} ms; each page <= 256 KiB.`,
  );
});
test('pages preserve UTF-8 boundaries and mark unbounded single records as fragments', async (t) => {
  const { root, store, reader } = await fixture(t);
  const file = path.join(root, 'long.jsonl');
  const text = 'a'.repeat(256 * 1024 - 2) + '中文' + 'b'.repeat(100) + '\n{"next":true}\n';
  await fs.writeFile(file, text);
  const version = stamp(await fs.stat(file));
  const first = await reader.read(store, { id: 'one', path: file, version, offset: 0 });
  assert.equal(first.partialEnd, true);
  assert(!first.content.includes('\ufffd'));
  const second = await reader.read(store, {
    id: 'two',
    path: file,
    version,
    offset: first.nextOffset,
  });
  assert.equal(second.partialStart, true);
  assert(!second.content.includes('\ufffd'));
  assert.equal(first.content + second.content, text);
});
test('dense generated JSONL is searched in bounded chunks, including cross-chunk matches', async (t) => {
  const { root, store, reader } = await fixture(t);
  const file = path.join(root, 'dense.jsonl');
  const handle = await fs.open(file, 'w');
  const block = Buffer.from(
    Array.from(
      { length: 1000 },
      (_, i) => JSON.stringify({ i, text: 'generated '.repeat(20) }) + '\n',
    ).join(''),
  );
  for (let i = 0; i < 160; i++) await handle.write(block);
  const boundary = 256 * 1024;
  await handle.write('CROSS_CHUNK_MATCH', boundary - 5);
  await handle.write('CROSS_WINDOW_MATCH', 8 * 1024 * 1024 - 5);
  await handle.close();
  const metadata = await openTextDocument(store, file);
  assert(metadata.large.size > 32 * 1024 * 1024);
  const started = performance.now();
  const found = await reader.read(store, {
    id: 'cross-boundary',
    path: file,
    version: metadata.hash,
    offset: 0,
    query: 'CROSS_CHUNK_MATCH',
  });
  assert(found.found);
  assert(found.content.includes('CROSS_CHUNK_MATCH'));
  const absent = await reader.read(store, {
    id: 'bounded-dense',
    path: file,
    version: metadata.hash,
    offset: 0,
    query: 'NOT_IN_FIXTURE',
  });
  assert.equal(absent.scanned, 8 * 1024 * 1024);
  assert.equal(absent.nextOffset, 8 * 1024 * 1024 - Buffer.byteLength('NOT_IN_FIXTURE') + 1);
  const firstWindow = await reader.read(store, {
    id: 'first-window',
    path: file,
    version: metadata.hash,
    offset: 0,
    query: 'CROSS_WINDOW_MATCH',
  });
  assert.equal(firstWindow.found, false);
  const nextWindow = await reader.read(store, {
    id: 'next-window',
    path: file,
    version: metadata.hash,
    offset: firstWindow.nextOffset,
    query: 'CROSS_WINDOW_MATCH',
  });
  assert(nextWindow.found);
  assert(nextWindow.content.includes('CROSS_WINDOW_MATCH'));
  t.diagnostic(
    `${Math.round(metadata.large.size / 1024 / 1024)} MiB dense fixture: cross-chunk match and 8 MiB scan in ${Math.round(performance.now() - started)} ms.`,
  );
});
test('large reads reject changed versions, external paths and invalid offsets, and cancellation is scoped', async (t) => {
  const { root, directory, store, reader } = await fixture(t);
  const file = path.join(root, 'records.jsonl');
  await fs.writeFile(file, '{"value":1}\n');
  const version = stamp(await fs.stat(file));
  await fs.writeFile(file, '{"value":2}\n');
  await assert.rejects(reader.read(store, { id: 'changed', path: file, version, offset: 0 }), {
    code: 'LARGE_CHANGED',
  });
  const current = stamp(await fs.stat(file));
  await assert.rejects(
    reader.read(store, { id: 'negative', path: file, version: current, offset: -1 }),
  );
  await assert.rejects(
    reader.read(store, { id: 'beyond', path: file, version: current, offset: 1_000_000 }),
    { code: 'LARGE_CHANGED' },
  );
  await fs.writeFile(path.join(directory, 'secret.jsonl'), 'secret');
  await fs.symlink(path.join(directory, 'secret.jsonl'), path.join(root, 'escape.jsonl'));
  await assert.rejects(
    reader.read(store, {
      id: 'escape',
      path: path.join(root, 'escape.jsonl'),
      version: current,
      offset: 0,
    }),
  );
  const pending = reader.read(store, { id: 'cancel-me', path: file, version: current, offset: 0 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  reader.cancel('other-request');
  assert.equal((await pending).content, '{"value":2}\n');
  const canceled = reader.read(store, {
    id: 'cancel-me-too',
    path: file,
    version: current,
    offset: 0,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  reader.cancel('cancel-me-too');
  await assert.rejects(canceled, { code: 'LARGE_CANCELED' });
});
