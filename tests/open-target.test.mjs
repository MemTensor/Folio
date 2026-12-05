import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { resolveOpenTarget } = require('../core/open-target.cjs');
const { DocumentLibrary } = require('../core/library.cjs');

async function fixture(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'folio-open-target-')));
  const home = path.join(base, 'home'),
    root = path.join(home, 'Library/Containers/com.generated.documents/Data/Documents/Attachments');
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, 'Generated.md');
  await fs.writeFile(file, '# Generated consent fixture\n');
  const library = new DocumentLibrary(path.join(base, 'state'), { home });
  t.after(async () => {
    await library.close();
    await fs.rm(base, { recursive: true, force: true });
  });
  return { home, root, file, library };
}

test('explicit OS selection resolves an application document directory without reading bodies or admitting unrelated roots', async (t) => {
  const f = await fixture(t);
  let closes = 0;
  const before = await fs.readFile(f.file, 'utf8');
  const target = await resolveOpenTarget(f.file, {
    library: f.library,
    fsImpl: {
      ...fs,
      open: async (...args) => {
        const handle = await fs.open(...args);
        return {
          stat: () => handle.stat(),
          close: async () => {
            closes++;
            await handle.close();
          },
          read: () => assert.fail('preflight must not read the body'),
        };
      },
    },
  });
  assert.deepEqual(target, { root: f.root, path: f.file });
  assert.equal(closes, 1);
  assert.equal((await f.library.state()).projects.length, 0);
  assert.equal(await fs.readFile(f.file, 'utf8'), before);
  await assert.rejects(
    resolveOpenTarget(path.join(f.home, 'Library/Containers'), { library: f.library }),
    { code: 'USAGE' },
  );
  assert.equal((await resolveOpenTarget(f.root, { library: f.library })).root, f.root);
});

for (const code of ['EACCES', 'EPERM'])
  test(`native permission reselection recovers ${code} once and cancellation has no side effects`, async (t) => {
    const f = await fixture(t);
    let attempts = 0,
      prompts = 0,
      granted = false;
    const fsImpl = {
      ...fs,
      open: async (...args) => {
        attempts++;
        if (!granted) throw Object.assign(Error('Generated access denial'), { code, path: f.file });
        return fs.open(...args);
      },
    };
    assert.equal(
      await resolveOpenTarget(f.file, {
        library: f.library,
        fsImpl,
        requestAccess: async (file, options) => {
          prompts++;
          assert.equal(file, f.file);
          assert.equal(options.directory, false);
          return null;
        },
      }),
      null,
    );
    assert.equal(attempts, 1);
    assert.equal(prompts, 1);
    assert.equal((await f.library.state()).projects.length, 0);
    const target = await resolveOpenTarget(f.file, {
      library: f.library,
      fsImpl,
      requestAccess: async () => {
        prompts++;
        granted = true;
        return f.file;
      },
    });
    assert.equal(target.path, f.file);
    assert.equal(attempts, 3);
    assert.equal(prompts, 2);
  });

test('permission failure never retries indefinitely or opens a chooser for unrelated state failures', async (t) => {
  const f = await fixture(t);
  let prompts = 0;
  const deny = {
    ...fs,
    open: async () => {
      throw Object.assign(Error('Generated denial'), { code: 'EPERM', path: f.file });
    },
  };
  await assert.rejects(
    resolveOpenTarget(f.file, {
      library: f.library,
      fsImpl: deny,
      requestAccess: async () => {
        prompts++;
        return f.file;
      },
    }),
    { code: 'EPERM' },
  );
  assert.equal(prompts, 1);
  const library = {
    rootFor: async () => {
      throw Object.assign(Error('Generated state permission denial'), {
        code: 'EACCES',
        path: '/unrelated/profile.json',
      });
    },
  };
  await assert.rejects(
    resolveOpenTarget(f.file, {
      library,
      requestAccess: async () => assert.fail('wrong permission scope'),
    }),
    { code: 'EACCES' },
  );
});

test('production macOS permission entry uses a native chooser and preserves cancellation', async () => {
  const main = await fs.readFile(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const source = main.slice(
    main.indexOf('async function requestPathAccess('),
    main.indexOf('\nfunction handle('),
  );
  let options;
  const context = {
    process: { platform: 'darwin' },
    win: {},
    TEXT_EXTENSIONS: ['md'],
    translateUI: (value) => value,
    dialog: {
      showOpenDialog: async (_window, input) => {
        options = input;
        return { canceled: true, filePaths: [] };
      },
    },
  };
  vm.runInNewContext(source, context);
  assert.equal(
    await context.requestPathAccess('/generated/attachment.md', { directory: false }),
    null,
  );
  assert.equal(options.defaultPath, '/generated/attachment.md');
  assert.equal(options.properties[0], 'openFile');
  assert.match(options.message, /macOS.*取消/);
  context.dialog.showOpenDialog = async (_window, input) => {
    options = input;
    return { canceled: false, filePaths: ['/generated/chosen-folder'] };
  };
  assert.equal(
    await context.requestPathAccess('/generated/folder', { directory: true }),
    '/generated/chosen-folder',
  );
  assert.equal(options.properties[0], 'openDirectory');
});

test('permission reselection uses the canonical document behind a symlink', async (t) => {
  const f = await fixture(t),
    alias = path.join(f.home, 'Alias.md');
  await fs.symlink(f.file, alias);
  const fsImpl = {
    ...fs,
    open: async () => {
      throw Object.assign(Error('Generated alias denial'), { code: 'EPERM', path: f.file });
    },
  };
  let prompted;
  assert.equal(
    await resolveOpenTarget(alias, {
      library: f.library,
      fsImpl,
      requestAccess: async (file) => {
        prompted = file;
        return null;
      },
    }),
    null,
  );
  assert.equal(prompted, f.file);
});
