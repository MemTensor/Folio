// Exercise the production main process, IPC and renderer with generated files.
// No desktop IPC replacement or real user profile is used in this scenario.
const { app } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const temporary = path.resolve(process.argv[2]);
const root = path.resolve(__dirname, '..');
const home = path.join(temporary, 'home');
const dataDir = path.join(home, 'Library/Application Support/Folio');
const documents = path.join(
  home,
  'Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/generated/msg/file',
);
const first = path.join(documents, '2026-12', '整改复核_反馈.md');
const second = path.join(documents, '2026-11', 'Earlier.md');
const firstText = '# Generated external document\n\nFIRST_CONTAINER_DOCUMENT\n';
const secondText = '# Another generated document\n\nSECOND_CONTAINER_DOCUMENT\n';
let window,
  finished = false;
const errors = [];
app.disableHardwareAcceleration();
app.setName('Folio external-open verification');
app.setPath('userData', dataDir);
app.setPath('sessionData', path.join(temporary, 'session'));
app.getAppPath = () => root;
// The fixtures reproduce a Library/Containers layout without writing to the
// real home directory. Library and index workers receive this generated home.
os.homedir = () => home;
function finish(ok, info = {}) {
  if (finished) return;
  finished = true;
  window?.destroy();
  process.stdout.write(JSON.stringify({ ok, errors, ...info }) + '\n', () => app.exit(ok ? 0 : 1));
}
process.on('uncaughtException', (error) => finish(false, { failure: error.stack }));
process.on('unhandledRejection', (error) => finish(false, { failure: String(error) }));
setTimeout(
  () => finish(false, { failure: 'Production external-open check timed out.' }),
  25000,
).unref();
const evaluate = (fn, ...args) =>
  window.webContents.executeJavaScript('(' + fn + ')(' + args.map(JSON.stringify).join(',') + ')');
async function wait(label, check) {
  for (let i = 0; i < 240; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error(
    'External-open state did not settle: ' +
      label +
      '\n' +
      (await evaluate(() => document.body.textContent.slice(0, 2500))),
  );
}
async function verify() {
  await wait('cold-open selected file', () =>
    evaluate(
      (file) =>
        document.querySelector('.document-surface')?.dataset.documentPath === file &&
        document
          .querySelector('.document-surface')
          ?.textContent.includes('FIRST_CONTAINER_DOCUMENT'),
      first,
    ),
  );
  assert.equal(
    await evaluate(() => document.querySelector('.error-banner')?.textContent || ''),
    '',
  );
  assert.equal(await fs.readFile(first, 'utf8'), firstText);
  const refused = await evaluate(async () => {
    try {
      await window.folio.acceptOpen('/not-requested-by-user');
      return false;
    } catch {
      return true;
    }
  });
  assert(refused, 'Renderer paths cannot self-authorize new projects.');
  // Leave a human draft in the first document, then open another file from
  // the project home. The original tab and the draft must remain recoverable.
  await evaluate(() => {
    document.querySelector('.view-switch button:nth-child(2)').click();
  });
  await wait('source editor', () => evaluate(() => !!document.querySelector('.cm-content')));
  await evaluate(() => {
    const editor = document.querySelector('.cm-content');
    editor.focus();
    document.execCommand('insertText', false, 'GENERATED_UNSAVED_EDIT ');
  });
  await evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await evaluate(() => document.querySelector('.titlebar button[aria-label="项目首页"]').click());
  await wait('home', () => evaluate(() => !!document.querySelector('.project-home')));
  app.emit('open-file', { preventDefault() {} }, second);
  await wait('running-window OS open', () =>
    evaluate(
      (file) =>
        document.querySelector('.document-surface')?.dataset.documentPath === file &&
        document
          .querySelector('.document-surface')
          ?.textContent.includes('SECOND_CONTAINER_DOCUMENT') &&
        !document.querySelector('.project-home'),
      second,
    ),
  );
  assert.equal(
    await evaluate(() => document.querySelector('.error-banner')?.textContent || ''),
    '',
  );
  const draft = await evaluate((file) => window.folio.getDraft(file), first);
  assert(
    draft?.content.includes('GENERATED_UNSAVED_EDIT') ||
      (await fs.readFile(first, 'utf8')).includes('GENERATED_UNSAVED_EDIT'),
  );
  assert(await evaluate(() => document.querySelectorAll('.doc-tab').length >= 2));
  assert.equal(await fs.readFile(second, 'utf8'), secondText);
  const library = JSON.parse(
    await fs.readFile(path.join(dataDir, 'document-library.json'), 'utf8'),
  );
  assert(
    library.projects.every((project) =>
      [path.dirname(first), path.dirname(second)].includes(project.root),
    ),
    'Only explicitly opened attachment directories may be registered.',
  );
  assert.equal(errors.length, 0);
  finish(true, {
    productionMain: true,
    coldOpen: true,
    runningOpen: true,
    projectBoundary: true,
    humanDraftPreserved: true,
  });
}
app.on('browser-window-created', (_event, created) => {
  window = created;
  window.hide();
  window.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message);
  });
  window.webContents.once(
    'did-finish-load',
    () => void verify().catch((error) => finish(false, { failure: error.stack })),
  );
});
{
  // Production scheme registration must run before Electron's ready event.
  const sync = require('node:fs');
  sync.mkdirSync(dataDir, { recursive: true });
  sync.mkdirSync(path.dirname(first), { recursive: true });
  sync.mkdirSync(path.dirname(second), { recursive: true });
  sync.writeFileSync(first, firstText);
  sync.writeFileSync(second, secondText);
  sync.writeFileSync(
    path.join(dataDir, 'experience.json'),
    JSON.stringify({
      onboarded: true,
      homeOnLaunch: true,
      discoverProjects: false,
      language: 'zh-CN',
      pinnedProjects: [],
    }),
  );
  process.env.FOLIO_DATA_DIR = dataDir;
  process.argv.push(first);
  require(path.join(root, 'electron/main.cjs'));
}
