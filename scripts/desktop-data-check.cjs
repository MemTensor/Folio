const assert = require('node:assert/strict');
async function verifyDataDocuments(
  window,
  { workspace, fixtures, language, readSaved, largeOffset, largeReads, largeActive, capturePath },
) {
  const evaluate = (fn, ...args) =>
    window.webContents.executeJavaScript(
      '(' + fn + ')(' + args.map(JSON.stringify).join(',') + ')',
    );
  const wait = async (check) => {
    for (let i = 0; i < 160; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw Error('Data document did not reach the expected state.');
  };
  const open = async (name) => {
    const file = require('node:path').join(workspace, name);
    window.webContents.send('open-request', { root: workspace, path: file });
    await wait(() =>
      evaluate(
        (p) => document.querySelector('.document-surface')?.dataset.documentPath === p,
        file,
      ),
    );
    await wait(() =>
      evaluate(
        () =>
          document.querySelector('.data-document')?.getAttribute('aria-busy') === 'false' ||
          !!document.querySelector('.plain-text-reading'),
      ),
    );
    return file;
  };
  const click = async (text, selector = '.data-document button') => {
    const found = await evaluate(
      (text, selector) => {
        const button = [...document.querySelectorAll(selector)].find(
          (b) => b.textContent.trim() === text,
        );
        button?.click();
        return !!button;
      },
      text,
      selector,
    );
    assert(found, 'Missing control: ' + text);
  };
  const texPath = require('node:path').join(workspace, 'Paper.tex');
  window.webContents.send('open-request', { root: workspace, path: texPath });
  await wait(() =>
    evaluate(
      () => document.querySelectorAll('.latex-document [data-math-ready="true"] svg').length === 3,
    ),
  );
  assert(
    await evaluate(
      () =>
        !!document.querySelector('.latex-document strong') &&
        !!document.querySelector('.latex-document table'),
    ),
  );
  assert(
    await evaluate(() =>
      document.querySelector('.latex-document').textContent.includes('never-read.tex'),
    ),
  );
  const texOriginal = await readSaved('Paper.tex');
  assert(
    await evaluate(() => {
      const text = document.querySelector('.latex-block-paragraph .latex-block-body');
      const range = document.createRange();
      range.selectNodeContents(text);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString().includes('bold') && !!selection.toString().includes('paragraph');
    }),
  );
  await evaluate(() => document.querySelector('.latex-block-heading .latex-source-link').click());
  await wait(() => evaluate(() => !!document.querySelector('.cm-content')));
  await wait(() =>
    evaluate(
      (english) =>
        document
          .querySelector('.statusbar')
          ?.textContent.includes(english ? 'Line 6, column 1' : '第 6 行，第 1 列'),
      language === 'en',
    ),
  );
  assert.equal(
    await readSaved('Paper.tex'),
    texOriginal,
    'Preview and source navigation must not rewrite TeX.',
  );
  await click(language === 'en' ? 'Preview' : '预览', '.view-switch button');
  await wait(() => evaluate(() => !!document.querySelector('.latex-document h1[id]')));
  if (capturePath)
    await require('node:fs/promises').writeFile(
      capturePath.replace(/\.png$/, '-latex.png'),
      (await window.webContents.capturePage()).toPNG(),
    );
  await evaluate(() => document.querySelector('.latex-block-heading .latex-source-link').click());
  await wait(() => evaluate(() => !!document.querySelector('.cm-content')));
  await wait(() =>
    evaluate(
      (english) =>
        document
          .querySelector('.statusbar')
          ?.textContent.includes(english ? 'Line 6, column 1' : '第 6 行，第 1 列'),
      language === 'en',
    ),
  );
  await evaluate(() => {
    const content = document.querySelector('.cm-content');
    content.focus();
    document.execCommand('insertText', false, '% generated source edit\n');
  });
  window.webContents.send('command', 'save');
  await wait(async () =>
    (await readSaved('Paper.tex')).includes('% generated source edit\n\\section{Overview}'),
  ).catch(async (error) => {
    throw Error(
      error.message +
        '\nGenerated TeX after edit: ' +
        JSON.stringify(await readSaved('Paper.tex')) +
        '\nEditor: ' +
        (await evaluate(() => document.querySelector('.cm-content')?.textContent)),
    );
  });
  await click(language === 'en' ? 'Preview' : '预览', '.view-switch button');
  await wait(() => evaluate(() => !!document.querySelector('.latex-document h1[id]')));
  await open('Records.jsonl');
  assert.equal(await evaluate(() => document.querySelectorAll('.data-record').length), 50);
  assert.equal(
    await evaluate(() => !!document.querySelector('.format-tools:not([hidden])')),
    false,
  );
  assert(
    await evaluate(() =>
      document.querySelector('.data-document').textContent.includes('90071992547409931234'),
    ),
  );
  const unchangedSource = await readSaved('Records.jsonl');
  const prettyLabel = language === 'en' ? 'Pretty source' : '规整源码';
  const prettyReady = () =>
    evaluate(
      () =>
        document.querySelector('.pretty-source')?.getAttribute('aria-busy') === 'false' &&
        !!document.querySelector('.pretty-source .cm-content'),
    );
  await click(prettyLabel);
  await wait(prettyReady);
  assert(
    await evaluate(
      () =>
        document.querySelector('.pretty-source .cm-content').getAttribute('contenteditable') ===
        'false',
    ),
  );
  assert(
    await evaluate(() =>
      [...document.querySelectorAll('.pretty-source .cm-line')].some((line) =>
        line.textContent.trim().startsWith('"id": 90071992547409931234'),
      ),
    ),
  );
  await click(language === 'en' ? 'Collapse all' : '全部折叠');
  await wait(() => evaluate(() => !!document.querySelector('.pretty-source .cm-foldPlaceholder')));
  await click(language === 'en' ? 'Expand all' : '全部展开');
  await wait(() => evaluate(() => !document.querySelector('.pretty-source .cm-foldPlaceholder')));
  await evaluate(() =>
    [...document.querySelectorAll('.pretty-source .cm-foldGutter .cm-gutterElement')]
      .find((node) => node.textContent.trim())
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await wait(() => evaluate(() => !!document.querySelector('.pretty-source .cm-foldPlaceholder')));
  await click(language === 'en' ? 'Expand all' : '全部展开');
  await evaluate(() => {
    const content = document.querySelector('.pretty-source .cm-content');
    content.focus();
    document.execCommand('insertText', false, 'UNEXPECTED_WRITE');
  });
  assert.equal(
    await readSaved('Records.jsonl'),
    unchangedSource,
    'Pretty source must never save its formatted view.',
  );
  assert(
    await evaluate(
      () =>
        !document
          .querySelector('.pretty-source .cm-content')
          .textContent.includes('UNEXPECTED_WRITE'),
    ),
  );
  await click(language === 'en' ? 'Next' : '下一页');
  await wait(prettyReady);
  await wait(() =>
    evaluate(() =>
      [...document.querySelectorAll('.pretty-source .cm-lineNumbers .cm-gutterElement')].some(
        (node) => node.textContent.trim() === '51',
      ),
    ),
  );
  await click(language === 'en' ? 'Previous' : '上一页');
  await wait(prettyReady);
  await click(language === 'en' ? 'Table' : '表格');
  assert.equal(await evaluate(() => document.querySelectorAll('.data-table tbody tr').length), 50);
  await click(language === 'en' ? 'Next' : '下一页');
  assert.equal(await evaluate(() => document.querySelectorAll('.data-table tbody tr').length), 14);
  await evaluate(() => document.querySelector('.data-table tbody tr .data-cell').click());
  assert(await evaluate(() => !!document.querySelector('.data-inspector')));
  await evaluate(() => {
    const input = document.querySelector('.data-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      input,
      'Generated 12',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(() => evaluate(() => document.querySelectorAll('.data-table tbody tr').length === 1));
  await open('Broken.jsonl');
  assert.equal(await evaluate(() => document.querySelectorAll('.data-record').length), 3);
  assert(await evaluate(() => !!document.querySelector('.data-record-error')));
  await click(prettyLabel);
  await wait(prettyReady);
  assert(
    await evaluate(() =>
      document.querySelector('.pretty-source .cm-content').textContent.includes('invalid'),
    ),
  );
  await open('Nested.json');
  assert(
    await evaluate(() =>
      document.querySelector('.data-document').textContent.includes('90071992547409931234'),
    ),
  );
  assert.equal(
    await evaluate(() => !!document.querySelector('.data-document img')),
    false,
    'Untrusted strings must remain text.',
  );
  await click(prettyLabel);
  await wait(prettyReady);
  assert(
    await evaluate(() => !document.querySelector('.data-pagination')),
    'Whole JSON source is not split as array-record pages.',
  );
  assert(
    await evaluate(() =>
      [...document.querySelectorAll('.pretty-source .cm-lineNumbers .cm-gutterElement')].some(
        (node) => node.textContent.trim() === '2',
      ),
    ),
  );
  await click(language === 'en' ? 'Table' : '表格');
  assert(
    await evaluate(() =>
      [...document.querySelectorAll('.data-cell')].every((cell) => cell.textContent.length <= 600),
    ),
    'Table cells must bound DOM text even for long values.',
  );
  await open('Quoted.csv');
  assert(
    await evaluate(() => document.querySelector('.data-document').textContent.includes('one, two')),
  );
  const file = await open('Plain.log');
  assert(
    await evaluate(() =>
      document.querySelector('.plain-text-reading').textContent.includes('**literal**'),
    ),
  );
  assert.equal(await evaluate(() => document.querySelector('.plain-text-reading strong')), null);
  await open('Broken.json');
  await click(language === 'en' ? 'View source' : '查看源码');
  await wait(() => evaluate(() => !!document.querySelector('.cm-content')));
  // Source edits use the existing editor, draft and version-checked save path.
  await evaluate(() => {
    const content = document.querySelector('.cm-content');
    content.focus();
    document.execCommand('selectAll');
    document.execCommand('insertText', false, '{"fixed":true}\n');
  });
  await window.webContents.send('command', 'save');
  await wait(async () => (await readSaved('Broken.json')) === '{"fixed":true}\n');
  await click(language === 'en' ? 'Preview' : '预览', '.view-switch button');
  await wait(() =>
    evaluate(() => document.querySelector('.data-document')?.getAttribute('aria-busy') === 'false'),
  );
  assert(
    await evaluate(() => document.querySelector('.data-document').textContent.includes('fixed')),
  );
  const huge = require('node:path').join(workspace, 'Large.jsonl');
  window.webContents.send('open-request', { root: workspace, path: huge });
  await wait(() => evaluate(() => !!document.querySelector('.large-data-document .data-record')));
  assert.equal(
    await evaluate(() => document.querySelectorAll('.large-data-document .data-record').length),
    50,
  );
  assert.equal(await evaluate(() => !!document.querySelector('.cm-content')), false);
  assert(
    await evaluate(
      (english) =>
        document.querySelector(
          'button[aria-label="' + (english ? 'Document assistant' : 'Agent 文档助手') + '"]',
        )?.disabled === true,
      language === 'en',
    ),
  );
  const beforeSearch = largeReads();
  await evaluate(() => {
    const input = document.querySelector('.large-data-controls form input:not([type=number])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      input,
      'NEVER_IN_GENERATED_LARGE_FILE',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(language === 'en' ? 'Find' : '查找', '.large-data-controls button');
  await wait(() => largeReads() > beforeSearch);
  await click(language === 'en' ? 'Cancel' : '取消', '.large-data-controls button');
  await wait(() => !largeActive());
  const stopped = largeReads();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(largeReads(), stopped, 'Canceled search must not schedule another range.');
  await evaluate((offset) => {
    const input = document.querySelector('.large-data-controls input[type=number]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      input,
      String(offset),
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, largeOffset);
  await click(language === 'en' ? 'Go' : '跳转', '.large-data-controls button');
  await wait(() =>
    evaluate(() =>
      document.querySelector('.large-data-body').textContent.includes('GENERATED_LARGE_TAIL'),
    ),
  );
  await open('Records.jsonl');
  await click(language === 'en' ? 'Table' : '表格');
  await wait(() =>
    evaluate(
      () =>
        document
          .querySelector('.data-views button[aria-pressed="true"]')
          ?.textContent.includes('Table') ||
        document
          .querySelector('.data-views button[aria-pressed="true"]')
          ?.textContent.includes('表格'),
    ),
  );
  await click(prettyLabel);
  await wait(prettyReady);
  return {
    recordsPaginated: true,
    search: true,
    invalidLineIsolated: true,
    exactNumbers: true,
    csv: true,
    plainText: true,
    sourceSave: true,
    largeReadOnly: true,
    largeSeek: true,
    largeSearchCanceled: true,
    prettySourceReadOnly: true,
    prettyFolds: true,
    prettyPagination: true,
    originalLog: file,
    fixtures: fixtures.length,
  };
}
module.exports = { verifyDataDocuments };
