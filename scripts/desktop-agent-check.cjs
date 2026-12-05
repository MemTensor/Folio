const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function verifyAgentPanel(window, original, capturePath, language, fixtures) {
  const web = window.webContents;
  const evaluate = (fn, ...args) =>
    web.executeJavaScript(`(${fn})(${args.map((v) => JSON.stringify(v)).join(',')})`);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 25));
  async function wait(check) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(check)) return;
      await pause();
    }
    throw Error('Agent panel UI timed out: ' + check.toString());
  }
  const en = language === 'en';
  const labels = {
    open: en ? 'Document assistant' : 'Agent 文档助手',
    connect: en ? 'Continue with ChatGPT' : '使用 ChatGPT 登录',
    send: en ? 'Send to agent' : '发送给 Agent',
    view: en ? 'Review changes' : '查看修改',
    accept: en ? 'Accept changes' : '接受修改',
    undo: en ? 'Undo changes' : '撤销修改',
    close: en ? 'Close agent panel' : '关闭 Agent 面板',
  };
  const clickLabel = async (label) => {
    const clicked = await evaluate((label) => {
      const root = document.querySelector('.folio-agent') || document;
      const button = [...root.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label,
      );
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label);
    assert(clicked, 'Missing or disabled agent button: ' + label);
    await pause();
  };
  const toolbarBounds = () => {
    const { x, y, width, height } = document
      .querySelector('.editor-toolbar')
      .getBoundingClientRect();
    return { x, y, width, height };
  };
  const originalWindowSize = window.getSize();
  const collapsedToolbar = await evaluate(toolbarBounds);
  await clickLabel(labels.open);
  await wait(() => !!document.querySelector('.folio-agent .agent-connect-card'));
  assert.deepEqual(
    await evaluate(toolbarBounds),
    collapsedToolbar,
    'Agent must not squeeze the toolbar.',
  );
  assert.equal(
    await evaluate(() => {
      const toolbar = document.querySelector('.editor-toolbar').getBoundingClientRect();
      const panel = document.querySelector('.folio-agent').getBoundingClientRect();
      return panel.top >= toolbar.bottom;
    }),
    true,
    'The sidebar must not cover document controls.',
  );
  const layout = await evaluate(() => {
    const panel = document.querySelector('.folio-agent'),
      compose = document.querySelector('.agent-composer');
    const a = panel.getBoundingClientRect(),
      b = compose.getBoundingClientRect();
    return {
      width: a.width,
      height: a.height,
      composerVisible: b.bottom < a.bottom,
      display: getComputedStyle(panel).display,
    };
  });
  assert.equal(layout.width, 374);
  assert(layout.height > 600);
  assert(layout.composerVisible);
  assert.equal(layout.display, 'flex');
  // Opening configuration must keep the same composer and its selected text alive.
  async function draft(text) {
    await evaluate((text) => {
      const field = document.querySelector('.agent-composer textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus();
      field.setSelectionRange(3, 10, 'backward');
    }, text);
    await pause();
  }
  async function settingsButton(label) {
    assert(
      await evaluate((label) => {
        const button = [...document.querySelectorAll('.agent-settings button')].find(
          (b) => b.textContent.trim() === label,
        );
        if (!button || button.disabled) return false;
        button.click();
        return true;
      }, label),
    );
    await pause();
  }
  async function expectDraft(text) {
    await wait(
      () =>
        !document.querySelector('.modal-backdrop') &&
        document.activeElement === document.querySelector('.agent-composer textarea'),
    );
    assert.deepEqual(
      await evaluate(() => {
        const field = document.querySelector('.agent-composer textarea');
        return [field.value, field.selectionStart, field.selectionEnd, field.selectionDirection];
      }),
      [text, 3, 10, 'backward'],
    );
  }
  await draft('GENERATED_SETTINGS_DRAFT');
  await clickLabel(en ? 'Use a compatible API' : '使用兼容 API');
  await wait(
    () =>
      !!document.querySelector('.agent-api-settings') &&
      !document.querySelectorAll('.agent-provider-options button')[1].disabled,
  );
  await wait(() => document.activeElement?.dataset.agentSetting === 'baseURL');
  await evaluate(() => {
    const field = document.querySelector('[data-agent-setting="model"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      field,
      'generated-model',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause();
  await settingsButton(en ? 'Save and return to document' : '保存并返回文档');
  await wait(() => !!document.querySelector('.agent-settings [role="alert"]'));
  await wait(() => document.activeElement?.dataset.agentSetting === 'key');
  await evaluate(() => document.querySelector('.modal-heading .icon-button').click());
  await expectDraft('GENERATED_SETTINGS_DRAFT');

  fixtures.requireLogin();
  await clickLabel(en ? 'Agent settings' : 'Agent 设置');
  await wait(() => !document.querySelectorAll('.agent-provider-options button')[0]?.disabled);
  await settingsButton(en ? 'Connect and return to document' : '连接并返回文档');
  await wait(() =>
    [...document.querySelectorAll('.agent-settings button')].some((b) =>
      ['打开登录页', 'Open sign-in page'].includes(b.textContent.trim()),
    ),
  );
  assert(
    await evaluate(() => !!document.querySelector('.agent-settings')),
    'Login must wait for completion',
  );
  fixtures.completeLogin();
  await expectDraft('GENERATED_SETTINGS_DRAFT');

  await wait(() => !!document.querySelector('.agent-provider-button .agent-dot.ready'));
  assert.equal(
    await evaluate(() =>
      document.querySelector('.agent-effort').selectedOptions[0].textContent.trim(),
    ),
    en ? 'Default · Medium' : '默认·中',
  );
  assert(
    await evaluate(
      () => document.querySelector('.agent-effort').getBoundingClientRect().width <= 112,
    ),
  );
  await wait(() => !!document.querySelector('.agent-hint-loading'));
  assert.equal(
    await evaluate(() => document.querySelector('.agent-composer textarea').disabled),
    false,
  );
  if (capturePath) {
    await evaluate(() => {
      document.documentElement.dataset.theme = 'sepia';
    });
    await web.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    );
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-loading.png'),
      (await web.capturePage()).toPNG(),
      { flag: 'wx' },
    );
    await evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
  }
  await wait(() => document.querySelectorAll('.agent-starters button').length === 3);
  assert.equal(
    await evaluate(() => document.querySelector('.agent-starters button').textContent.trim()),
    'Clarify startup wording',
  );
  await evaluate(() => document.querySelector('.agent-starters button').click());
  await pause();
  assert.equal(
    await evaluate(() => document.querySelector('.agent-composer textarea').value),
    'Clarify the FOLIO_DESKTOP_SMOKE_BODY sentence in this document without inventing facts.',
  );
  assert.equal(
    await evaluate(() =>
      [...document.querySelectorAll('.folio-agent button')].some((b) =>
        ['断开连接', 'Disconnect'].includes(b.textContent.trim()),
      ),
    ),
    false,
  );
  await evaluate(() => {
    const field = document.querySelector('.agent-composer textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      field,
      'RETRY_INTERRUPTED_FIXTURE',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause();
  await clickLabel(labels.send);
  await wait(() => !!document.querySelector('.agent-retry'));
  assert.equal(await evaluate(() => document.querySelector('.agent-composer textarea').value), '');
  await evaluate(() => document.querySelector('.agent-retry').click());
  await wait(() =>
    [...document.querySelectorAll('.agent-reply')].some((reply) =>
      reply.textContent.includes('Recovered generated request.'),
    ),
  );
  await evaluate(() => {
    const selector = document.querySelector('.agent-compose-footer select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(
      selector,
      'fixture-precise',
    );
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await evaluate(() => {
    const field = document.querySelector('.agent-composer textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      field,
      'Inspect the rendered table and refine this generated sentence.',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause();
  await evaluate(() => {
    const selector = document.querySelector('.agent-effort');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(
      selector,
      'high',
    );
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await pause();
  assert.equal(await evaluate(() => !!document.querySelector('.agent-mode')), false);
  assert(
    await evaluate(
      () => document.querySelector('.agent-effort').getBoundingClientRect().width < 70,
    ),
  );
  await clickLabel(labels.send);
  await wait(() => !!document.querySelector('.agent-proposal'));
  await wait(() => !!document.querySelector('.agent-sources'));
  await evaluate(() => document.querySelector('.agent-sources summary').click());
  assert.equal(
    await evaluate(() =>
      [...document.querySelectorAll('.agent-sources button')].some((button) =>
        button.textContent.includes('Reference.md'),
      ),
    ),
    true,
  );
  await evaluate(() =>
    [...document.querySelectorAll('.agent-sources button')]
      .find((button) => button.textContent.includes('Reference.md'))
      .click(),
  );
  await wait(() => document.querySelector('.doc-tab.active').textContent.includes('Reference'));
  await evaluate(() =>
    [...document.querySelectorAll('.doc-tab')]
      .find((tab) => tab.textContent.includes('Startup'))
      .click(),
  );
  await wait(() => document.querySelector('.doc-tab.active').textContent.includes('Startup'));
  const untouched = await evaluate(() =>
    document.querySelector('.cm-content').cmTile.root.view.state.doc.toString(),
  );
  assert.equal(untouched, original);
  assert.equal(await evaluate(() => !!document.querySelector('.agent-edit-list')), false);
  await clickLabel(labels.view);
  await wait(() => !!document.querySelector('.agent-diff-after'));
  assert.equal(await evaluate(() => !!document.querySelector('.agent-edit input:checked')), true);
  await wait(() => !!document.querySelector('.agent-reply [data-math-ready="true"]'));
  if (capturePath) {
    const image = await web.capturePage();
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-review.png'),
      image.toPNG(),
      { flag: 'wx' },
    );
  }
  await clickLabel(labels.accept);
  await wait(() =>
    document
      .querySelector('.cm-content')
      .cmTile.root.view.state.doc.toString()
      .includes('_REFINED'),
  );
  const messageCount = await evaluate(() => document.querySelectorAll('.agent-message').length);
  // Close long enough for the actual service to stop its runtime. Reopening
  // must automatically reconnect and ignore the stale IPC snapshot while
  // retaining the completed conversation and the accepted proposal.
  await clickLabel(labels.close);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await clickLabel(labels.open);
  assert.equal(await evaluate(() => !!document.querySelector('.agent-dot.ready')), true);
  await wait(() => !!document.querySelector('.agent-dot.ready'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(await evaluate(() => !!document.querySelector('.agent-dot.ready')), true);
  assert.equal(await evaluate(() => !!document.querySelector('.agent-connect-card')), false);
  assert.equal(await evaluate(() => document.querySelector('.agent-effort').value), 'high');
  assert.equal(
    await evaluate(() => document.querySelectorAll('.agent-message').length),
    messageCount,
  );
  await clickLabel(labels.undo);
  await wait(
    () =>
      !document
        .querySelector('.cm-content')
        .cmTile.root.view.state.doc.toString()
        .includes('_REFINED'),
  );
  assert.equal(
    await evaluate(() =>
      document.querySelector('.cm-content').cmTile.root.view.state.doc.toString(),
    ),
    original,
  );
  // A human edit during review makes the proposal obsolete rather than moving
  // its replacement to a different sentence or overwriting the new content.
  assert.equal(
    await evaluate(() => document.querySelector('.agent-compose-footer select').value),
    'fixture-precise',
  );
  await evaluate(() => {
    const field = document.querySelector('.agent-composer textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      field,
      'Another generated revision.',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause();
  await clickLabel(labels.send);
  await wait(() => document.querySelectorAll('.agent-proposal').length === 2);
  await evaluate(() => {
    const view = document.querySelector('.cm-content').cmTile.root.view;
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nHuman addition.\n' } });
  });
  await pause();
  const stale = await evaluate(
    () => [...document.querySelectorAll('.agent-proposal-actions .primary')].at(-1).disabled,
  );
  assert.equal(stale, true);
  await evaluate((original) => {
    const view = document.querySelector('.cm-content').cmTile.root.view;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: original } });
  }, original);
  await pause();
  await evaluate(() => document.querySelector('.cm-content').cmTile.root.view.focus());
  web.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['meta'] });
  web.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['meta'] });
  await wait(() => !document.querySelector('.window-title .unsaved-dot'));
  // Narrow windows show the panel above the document without squeezing it to
  // an unusable text column. Screenshot verifies the real themed layout.
  window.setSize(960, 850);
  await pause();
  assert.equal(
    await evaluate(() => getComputedStyle(document.querySelector('.folio-agent')).position),
    'absolute',
  );
  assert.equal(
    await evaluate(() => {
      const panel = document.querySelector('.folio-agent').getBoundingClientRect();
      const toolbar = document.querySelector('.editor-toolbar').getBoundingClientRect();
      const bar = document.querySelector('.document-bar').getBoundingClientRect();
      return (
        panel.top >= toolbar.bottom &&
        [...document.querySelectorAll('.document-actions button')].every((button) => {
          const box = button.getBoundingClientRect();
          return box.left >= bar.left && box.right <= bar.right && !button.disabled;
        })
      );
    }),
    true,
    'All important document actions must remain reachable in a narrow window.',
  );
  if (capturePath) {
    await web.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-narrow.png'),
      (await web.capturePage()).toPNG(),
      { flag: 'wx' },
    );
  }
  window.setSize(...originalWindowSize);
  await pause();
  // Windows may clamp a resized window to the display work area. Compare
  // panel transitions at the restored viewport, not across native resizing.
  const restoredToolbar = await evaluate(toolbarBounds);
  if (capturePath) {
    await evaluate(() => {
      document.documentElement.dataset.theme = 'sepia';
    });
    await web.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-sepia.png'),
      (await web.capturePage()).toPNG(),
      { flag: 'wx' },
    );
    await evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
  }
  const clickDocumentAction = async (label) => {
    assert.equal(
      await evaluate((label) => {
        const button = [...document.querySelectorAll('.document-actions button')].find(
          (button) => button.getAttribute('aria-label') === label,
        );
        if (!button || button.disabled) return false;
        button.click();
        return true;
      }, label),
      true,
    );
    await pause();
  };
  await clickDocumentAction(en ? 'Review changes' : '改动审阅');
  await wait(() => !!document.querySelector('.review-panel'));
  assert.deepEqual(await evaluate(toolbarBounds), restoredToolbar);
  await clickDocumentAction(en ? 'Version history' : '历史版本');
  await wait(() => !!document.querySelector('.history-panel'));
  await clickDocumentAction(en ? 'Publish or sync to DingTalk' : '发布或同步到钉钉');
  await wait(() => !!document.querySelector('.dingtalk-panel'));
  await evaluate(() => document.querySelector('.modal-heading .icon-button').click());
  await wait(() => !document.querySelector('.modal-backdrop'));
  await clickDocumentAction(labels.open);
  await wait(() => !!document.querySelector('.agent-dot.ready'));
  assert.equal(await evaluate(() => !!document.querySelector('.error-banner')), false);
  await draft('GENERATED_API_RETURN_DRAFT');
  const beforeSettings = await evaluate(() => ({
    path: document.querySelector('.document-surface').dataset.documentPath,
    content: document.querySelector('.cm-content')?.textContent,
    count: document.querySelectorAll('.agent-message').length,
    userCount: document.querySelectorAll('.agent-message.user').length,
  }));
  await fixtures.authorizationFailure();
  await wait(() =>
    [...document.querySelectorAll('.agent-message button')].some((b) =>
      ['检查连接设置', 'Check connection settings'].includes(b.textContent.trim()),
    ),
  );
  await clickLabel(en ? 'Check connection settings' : '检查连接设置');
  await wait(
    () =>
      !!document.querySelector('.agent-provider-options') &&
      !document.querySelectorAll('.agent-provider-options button')[1].disabled,
  );
  const previewContext = await evaluate(() => {
    const doc = document.querySelector('.document-surface');
    return { path: doc.dataset.documentPath, revision: Number(doc.dataset.documentRevision) };
  });
  const blockedPreview = await require('./../electron/agent-preview.cjs').captureDocumentPreview(
    window,
    previewContext,
  );
  assert.equal(blockedPreview.available, false, 'Modal UI must never be captured for the model.');
  await wait(() => document.activeElement?.dataset.agentSetting === 'key');
  assert.equal(
    await evaluate(() =>
      document.querySelectorAll('.agent-provider-options button')[1].getAttribute('aria-pressed'),
    ),
    'true',
  );
  await evaluate((en) => {
    const values = [
      [en ? 'API base URL' : 'API 基础地址', 'https://generated-provider.invalid/v1'],
      ['Agent API Key', 'generated-api-key'],
      [en ? 'Model name' : '模型名称', 'fixture-api'],
    ];
    for (const [label, value] of values) {
      const input = document.querySelector('.agent-api-settings input[aria-label="' + label + '"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, en);
  await pause();
  await evaluate(
    (label) =>
      [...document.querySelectorAll('.agent-settings-actions button')]
        .find((b) => b.textContent.trim() === label)
        .click(),
    en ? 'Save and return to document' : '保存并返回文档',
  );
  await expectDraft('GENERATED_API_RETURN_DRAFT');
  assert.equal(
    await evaluate(() => document.querySelector('.document-surface').dataset.documentPath),
    beforeSettings.path,
  );
  assert.equal(
    await evaluate(() => document.querySelectorAll('.agent-message.user').length),
    beforeSettings.userCount,
    'Configuration must not send the draft',
  );
  await clickLabel(en ? 'Agent settings' : 'Agent 设置');
  await wait(
    () =>
      !!document.querySelector('.agent-api-settings') &&
      !document.querySelectorAll('.agent-provider-options button')[1].disabled,
  );
  await wait(
    () =>
      document.querySelector('.agent-api-settings input[aria-label="Agent API Key"]').value === '',
  );
  assert.equal(
    await evaluate(
      () => document.querySelector('.agent-api-settings input[aria-label="Agent API Key"]').type,
    ),
    'password',
  );
  await evaluate(
    (label) =>
      [...document.querySelectorAll('.agent-settings-actions button')]
        .find((b) => b.textContent.trim() === label)
        .click(),
    en ? 'Check service' : '检测服务',
  );
  await wait(() => !!document.querySelector('#agent-api-models option[value="fixture-api"]'));
  assert.equal(
    await evaluate(() => !!document.querySelector('.agent-settings-disconnect button')),
    true,
  );
  await evaluate(
    (label) =>
      [...document.querySelectorAll('.agent-settings button')]
        .find((button) => button.textContent.trim() === label)
        .click(),
    en ? 'Export diagnostics' : '导出诊断信息',
  );
  await wait(() =>
    ['Diagnostics exported.', '诊断信息已导出。'].includes(
      document.querySelector('.agent-settings .knowledge-message')?.textContent.trim(),
    ),
  );
  assert.equal(
    await evaluate(() =>
      document.querySelector('.agent-settings .knowledge-message').textContent.trim(),
    ),
    en ? 'Diagnostics exported.' : '诊断信息已导出。',
  );
  await evaluate(
    (label) =>
      [...document.querySelectorAll('.agent-settings button')]
        .find((button) => button.textContent.trim() === label)
        .click(),
    en ? 'Copy diagnostics' : '复制诊断信息',
  );
  await wait(() =>
    ['Diagnostics copied.', '诊断信息已复制。'].includes(
      document.querySelector('.agent-settings .knowledge-message')?.textContent.trim(),
    ),
  );
  if (capturePath) {
    await web.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const image = await web.capturePage();
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-settings.png'),
      image.toPNG(),
      { flag: 'wx' },
    );
  }
  await evaluate(() => document.querySelector('.modal-heading .icon-button').click());
  await wait(() => !document.querySelector('.modal-backdrop'));
  assert.equal(
    await evaluate(() =>
      [...document.querySelectorAll('.folio-agent button')].some((b) =>
        ['断开连接', 'Disconnect'].includes(b.textContent.trim()),
      ),
    ),
    false,
  );
  if (capturePath) {
    await evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await pause();
    const image = await web.capturePage();
    await fs.writeFile(
      path.join(path.dirname(capturePath), path.basename(capturePath, '.png') + '-dark.png'),
      image.toPNG(),
      { flag: 'wx' },
    );
    await evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
  }
  await fixtures.enableDirect();
  await wait(() => !!document.querySelector('.chatgpt-plan-dialog[open]'));
  assert(
    await evaluate(() =>
      document
        .querySelector('.chatgpt-plan-notice')
        .textContent.includes(
          document.documentElement.lang === 'en' ? 'ChatGPT plan' : 'ChatGPT 订阅额度',
        ),
    ),
  );
  await evaluate(() => document.querySelector('.chatgpt-plan-notice .primary').click());
  await wait(() => !document.querySelector('.chatgpt-plan-dialog'));
  assert.equal(await evaluate(() => localStorage.getItem('folio-chatgpt-plan-explained')), '1');
  assert(await evaluate(() => !!document.querySelector('.agent-plan-usage')));
  await draft('GENERATED_CATALOG_RETRY_DRAFT');
  fixtures.catalogFailure();
  await wait(() => !!document.querySelector('.agent-connection-note'));
  assert.equal(await evaluate(() => !!document.querySelector('.agent-connect-card')), false);
  await clickLabel(en ? 'Retry connection' : '重试连接');
  await wait(() => !document.querySelector('.agent-connection-note'));
  assert.equal(await evaluate(() => !!document.querySelector('.agent-settings')), false);
  assert.equal(
    await evaluate(() => document.querySelector('.agent-composer textarea').value),
    'GENERATED_CATALOG_RETRY_DRAFT',
  );
  await clickLabel(en ? 'Agent settings' : 'Agent 设置');
  await wait(() => !!document.querySelector('.agent-account-picker select'));
  await evaluate(() => {
    const select = document.querySelector('.agent-account-picker select');
    select.value = 'generated-account-2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait(
    () => document.querySelector('.agent-account-picker select')?.value === 'generated-account-2',
  );
  await wait(() => !document.querySelector('.agent-account-picker select')?.disabled);
  await settingsButton(en ? 'Manage usage' : '管理额度');
  await settingsButton(en ? 'Sign out of ChatGPT' : '退出 ChatGPT');
  await wait(() =>
    [...document.querySelectorAll('.agent-settings button')].some(
      (button) =>
        button.textContent.trim() ===
        (document.documentElement.lang === 'en' ? 'Remove account record' : '移除账号记录'),
    ),
  );
  await settingsButton(en ? 'Remove account record' : '移除账号记录');
  await wait(() => document.querySelectorAll('.agent-account-picker select option').length === 2);
  await evaluate(() => document.querySelector('.modal-heading .icon-button').click());
  return {
    reviewBeforeApply: true,
    accepted: true,
    undone: true,
    staleBlocked: true,
    formulaRendered: true,
    responsive: true,
    reconnectAfterReopen: true,
    staleConnectionSnapshotIgnored: true,
    modelRemembered: true,
    apiSettingsConfigured: true,
    disconnectOnlyInSettings: true,
    documentHintsGenerated: true,
    automaticReplyRepair: true,
    reasoningEffortRemembered: true,
    interruptedRequestRetried: true,
    visualPreviewRequested: true,
    toolbarStableAcrossPanels: true,
    directDocumentActions: true,
    settingsReturnPreservesDraft: true,
    apiFailureFocus: true,
    delayedLoginReturn: true,
    referenceSourcesDisplayedAndOpened: true,
    directChatGPTSettings: true,
    oneTimePlanConfirmation: true,
    accountSwitchAndSignOut: true,
    catalogRetryPreservesDraftAndAccount: true,
  };
}
module.exports = { verifyAgentPanel };
