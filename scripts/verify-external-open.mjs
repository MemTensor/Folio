import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'folio-external-open-')));
const env = { ...process.env, FOLIO_DATA_DIR: path.join(temporary, 'profile'), TMPDIR: temporary };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
try {
  const result = await new Promise((resolve, reject) =>
    execFile(
      createRequire(import.meta.url)('electron'),
      [path.join(root, 'scripts/desktop-external-open.cjs'), temporary],
      { cwd: root, env, timeout: 30000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error)
          reject(Error('Production external-open verification failed:\n' + stdout + '\n' + stderr));
        else {
          try {
            resolve(JSON.parse(stdout));
          } catch {
            reject(Error('Invalid external-open result:\n' + stdout));
          }
        }
      },
    ),
  );
  if (!result.ok) throw Error(JSON.stringify(result));
  console.log(
    'Production Electron external opens verified: cold startup, running-window open from home, project boundary and retained human draft.',
  );
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
