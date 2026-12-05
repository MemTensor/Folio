const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const assert = require('node:assert/strict');
(async () => {
  const bundle = process.argv[2];
  if (!bundle || !path.isAbsolute(bundle))
    throw Error('Pass an absolute application bundle directory.');
  const archive = path.join(
    bundle,
    process.platform === 'win32' ? 'resources/app.asar' : 'Contents/Resources/app.asar',
  );
  const { FileStore } = require(path.join(archive, 'core/file-store.cjs'));
  const { LargeTextReader, openTextDocument } = require(path.join(archive, 'core/large-text.cjs'));
  const temporary = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'folio-package-data-')),
  );
  const reader = new LargeTextReader();
  const store = new FileStore(path.join(temporary, 'state'));
  try {
    const root = path.join(temporary, 'project');
    await fs.mkdir(root);
    await store.setRoot(root);
    const file = path.join(root, 'generated.jsonl');
    const handle = await fs.open(file, 'w');
    await handle.truncate(3 * 1024 ** 3);
    await handle.write('{"fixture":"package"}\n', 0);
    await handle.close();
    const metadata = await openTextDocument(store, file);
    assert.equal(metadata.content, '');
    assert.equal(metadata.large.size, 3 * 1024 ** 3);
    const page = await reader.read(store, {
      id: 'package-test',
      path: file,
      version: metadata.hash,
      offset: 0,
    });
    assert(page.content.includes('"fixture":"package"'));
    assert(page.content.length <= 256 * 1024);
    const assets = path.join(archive, 'dist/assets');
    const worker = (await fs.readdir(assets)).find((name) =>
      /^structured-data\.worker-.*\.js$/.test(name),
    );
    assert(worker, 'Structured preview worker must ship.');
    let preview;
    const self = {
      postMessage: (result) => {
        preview = result;
      },
    };
    vm.runInNewContext(await fs.readFile(path.join(assets, worker), 'utf8'), {
      self,
      TextDecoder,
      TextEncoder,
    });
    self.onmessage({
      data: { content: '{"id":90071992547409931234}\ninvalid\n', format: 'jsonl' },
    });
    assert.equal(preview.records[0].node.children[0].node.value, '90071992547409931234');
    assert.equal(preview.issues, 1);
    self.onmessage({
      data: {
        operation: 'pretty',
        blocks: [{ source: '{"id":90071992547409931234,"items":[1,2]}', line: 1, valid: true }],
      },
    });
    assert(preview.text.includes('\n  "id": 90071992547409931234,\n'));
    assert.equal(preview.folds.length, 2);
    const latexWorker = (await fs.readdir(assets)).find((name) =>
      /^latex\.worker-.*\.js$/.test(name),
    );
    assert(latexWorker, 'LaTeX preview worker must ship.');
    vm.runInNewContext(await fs.readFile(path.join(assets, latexWorker), 'utf8'), { self });
    self.onmessage({
      data: { content: '\\section{Generated package} Text \\textbf{bold} and $x^2$.' },
    });
    assert.equal(preview.headings[0].text, 'Generated package');
    assert(preview.blocks.some((block) => block.html.includes('<strong>bold</strong>')));
    assert(preview.blocks.some((block) => block.html.includes('data-math-source')));
    console.log(
      JSON.stringify({
        ok: true,
        rangeWorker: true,
        structuredWorker: true,
        latexWorker: true,
        size: metadata.large.size,
      }),
    );
  } finally {
    await reader.close();
    await store.close();
    await fs.rm(temporary, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
