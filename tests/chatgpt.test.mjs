import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ChatGPTAuth, ISSUER, RESOURCE } = require('../core/chatgpt-auth.cjs');
const { ChatGPTClient, responseStream } = require('../core/chatgpt-client.cjs');
const { AgentService } = require('../core/agent-service.cjs');
const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = {
  ...keys.publicKey.export({ format: 'jwk' }),
  kid: 'generated-key',
  alg: 'RS256',
  use: 'sig',
};
function jwt(client, nonce, overrides = {}, key = keys.privateKey) {
  const parts = [
    { alg: 'RS256', kid: jwk.kid },
    {
      iss: ISSUER,
      aud: client,
      nonce,
      sub: 'fixture-user',
      email: 'fixture@example.invalid',
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...overrides,
    },
  ].map((v) => Buffer.from(JSON.stringify(v)).toString('base64url'));
  parts.push(crypto.sign('RSA-SHA256', Buffer.from(parts.join('.')), key).toString('base64url'));
  return parts.join('.');
}
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const stream = (...events) =>
  new Response(events.map((value) => 'data: ' + JSON.stringify(value) + '\r\n\r\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
const replyEvents = (text) => [
  { type: 'response.output_text.delta', delta: text },
  { type: 'response.completed', response: { status: 'completed' } },
];

test('model discovery accepts a bounded large catalog and returns only picker fields', async () => {
  const client = new ChatGPTClient('/generated/unused', {
    auth: { data: async () => {}, access: async () => 'generated-token' },
    fetchImpl: async () =>
      json({
        models: [
          null,
          ...Array.from({ length: 120 }, (_, i) => ({
            slug: 'generated-' + i,
            display_name: 'Generated ' + i,
            visibility: 'list',
            base_instructions: 'generated metadata '.repeat(1000),
            input_modalities: ['text', 'image', 'unrecognized'],
            supported_reasoning_levels: i
              ? 'malformed optional metadata'
              : [null, { effort: 'low' }, { effort: 'unknown' }],
          })),
        ],
      }),
  });
  await client.start();
  const result = await client.request('model/list');
  assert.equal(result.data.length, 100);
  assert.equal(result.data[0].model, 'generated-0');
  assert.equal(result.data[0].isDefault, true);
  assert.deepEqual(result.data[0].inputModalities, ['text', 'image']);
  assert.deepEqual(result.data[0].supportedReasoningEfforts, [{ reasoningEffort: 'low' }]);
  assert.deepEqual(result.data[1].supportedReasoningEfforts, []);
  assert(!JSON.stringify(result).includes('base_instructions'));
});

test('oversized model discovery is canceled and reports a catalog error without changing authorization', async () => {
  let canceled = false,
    chunks = 0;
  const auth = { data: async () => {}, access: async () => 'generated-token' };
  const client = new ChatGPTClient('/generated/unused', {
    auth,
    fetchImpl: async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            chunks++;
            controller.enqueue(new Uint8Array(128 * 1024));
          },
          cancel() {
            canceled = true;
          },
        }),
      ),
  });
  await client.start();
  await assert.rejects(
    client.request('model/list'),
    (error) =>
      error.code === 'AGENT_CATALOG' &&
      /模型列表/.test(error.message) &&
      !/缩小范围/.test(error.message),
  );
  assert.equal(canceled, true);
  assert(chunks <= 67);
  assert.equal(client.started, true);
  assert.equal(client.auth, auth);
});
async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'folio-siwc-test-'));
  const encryptionKey = crypto.randomBytes(32);
  const encrypt = async (text) => {
    const iv = crypto.randomBytes(12),
      cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  };
  const decrypt = async (text) => {
    const buffer = Buffer.from(text, 'base64'),
      cipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, buffer.subarray(0, 12));
    cipher.setAuthTag(buffer.subarray(12, 28));
    return Buffer.concat([cipher.update(buffer.subarray(28)), cipher.final()]).toString('utf8');
  };
  const requests = [];
  let authURL,
    tokenOverride,
    refreshes = 0,
    revoked = false,
    refreshError;
  const fetchImpl = async (url, options) => {
    url = String(url);
    requests.push({ url, options });
    assert(url.startsWith(ISSUER + '/') || url.startsWith(RESOURCE + '/'), 'no arbitrary endpoint');
    if (url.endsWith('/jwks.json')) return json({ keys: [jwk] });
    if (url.endsWith('/openid-configuration'))
      return json({ revocation_endpoint: ISSUER + '/api/accounts/oauth/revoke' });
    if (url.endsWith('/oauth/revoke')) {
      revoked = true;
      return new Response(null, { status: 200 });
    }
    if (url.endsWith('/oauth/token')) {
      const params = new URLSearchParams(options.body);
      if (params.get('grant_type') === 'refresh_token') {
        refreshes++;
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (refreshError) return json({ error: refreshError }, 400);
        return json({
          access_token: 'fresh-fixture-access',
          refresh_token: 'rotated-fixture-refresh',
          token_type: 'Bearer',
          expires_in: 3600,
        });
      }
      assert.equal(params.get('redirect_uri'), authURL.searchParams.get('redirect_uri'));
      assert.equal(
        crypto.createHash('sha256').update(params.get('code_verifier')).digest('base64url'),
        authURL.searchParams.get('code_challenge'),
      );
      return json({
        access_token: 'fixture-access',
        refresh_token: 'fixture-refresh',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'openid offline_access resource.invoke chatgpt.tokens.use.direct',
        id_token: jwt(params.get('client_id'), authURL.searchParams.get('nonce')),
        ...tokenOverride,
      });
    }
    throw Error('Unexpected request: ' + url);
  };
  const auth = new ChatGPTAuth(directory, { encrypt, decrypt, fetchImpl });
  t.after(async () => {
    auth.cancel();
    await fs.rm(directory, { recursive: true, force: true });
  });
  async function login(options = {}) {
    let complete;
    const completed = new Promise((resolve) => {
      complete = resolve;
    });
    const begun = await auth.begin((success, error) => complete({ success, error }), options);
    authURL = new URL(begun.authUrl);
    const target = new URL(authURL.searchParams.get('redirect_uri'));
    target.search = new URLSearchParams({
      state: authURL.searchParams.get('state'),
      code: 'generated-code',
      client_id:
        authURL.searchParams.get('client_id') === 'dynamic_agent_client'
          ? 'oaiapp_fixture' + crypto.randomBytes(4).toString('hex')
          : authURL.searchParams.get('client_id'),
    }).toString();
    return { completed, target, authURL };
  }
  return {
    auth,
    directory,
    requests,
    login,
    fetchImpl,
    setTokens: (value) => (tokenOverride = value),
    setRefreshError: (value) => (refreshError = value),
    refreshCount: () => refreshes,
    revoked: () => revoked,
  };
}

test('SIWC validates loopback state and signed identity; encrypts tokens; reuses registration', async (t) => {
  const s = await setup(t),
    first = await s.login();
  assert.equal(first.authURL.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(first.authURL.searchParams.get('agent_name_hint'), 'Folio');
  assert(first.authURL.searchParams.get('ext_agent_host_id').startsWith('urn:uuid:'));
  const invalid = new URL(first.target);
  invalid.searchParams.set('state', 'invalid');
  assert.equal((await fetch(invalid)).status, 400);
  assert(s.auth.pending, 'wrong state must not consume the legitimate attempt');
  assert.equal((await fetch(first.target)).status, 200);
  assert.equal((await first.completed).success, true);
  const profile = await s.auth.profile(),
    saved = await fs.readFile(s.auth.file, 'utf8');
  assert.equal(profile.email, 'fixture@example.invalid');
  assert.doesNotMatch(saved, /fixture-access|fixture-refresh|id_token|access_token/);
  assert.equal((await fs.stat(s.auth.file)).mode & 0o777, 0o600);
  assert.equal(await s.auth.access(), 'fixture-access');
  assert.doesNotMatch(
    JSON.stringify(await s.auth.profiles()),
    /credential|fixture-access|fixture-refresh/,
  );
  const second = await s.login();
  assert.equal(second.authURL.searchParams.get('client_id'), profile.clientId);
  assert.equal(
    second.authURL.searchParams.get('ext_agent_host_id'),
    first.authURL.searchParams.get('ext_agent_host_id'),
  );
  assert.equal(second.authURL.searchParams.get('id_token_hint'), null);
  second.target.searchParams.delete('client_id');
  assert.equal((await fetch(second.target)).status, 200);
  assert.equal((await second.completed).success, true);
  assert.equal((await s.auth.profiles()).profiles.length, 1);
});

test('SIWC rejects wrong audience, nonce, algorithm, signature and account replacement', async (t) => {
  const s = await setup(t);
  await assert.rejects(
    s.auth.verifyIdentity(jwt('oaiapp_fixture', 'nonce'), 'other', 'nonce'),
    /身份校验/,
  );
  await assert.rejects(
    s.auth.verifyIdentity(jwt('oaiapp_fixture', 'nonce'), 'oaiapp_fixture', 'other'),
    /身份校验/,
  );
  await assert.rejects(
    s.auth.verifyIdentity(jwt('oaiapp_fixture', 'nonce', { exp: 1 }), 'oaiapp_fixture', 'nonce'),
    /身份校验/,
  );
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  await assert.rejects(
    s.auth.verifyIdentity(
      jwt('oaiapp_fixture', 'nonce', {}, other.privateKey),
      'oaiapp_fixture',
      'nonce',
    ),
    /身份校验/,
  );
  const first = await s.login();
  await fetch(first.target);
  await first.completed;
  const previous = (await s.auth.profile()).credential;
  const next = await s.login();
  s.setTokens({
    id_token: jwt((await s.auth.profile()).clientId, next.authURL.searchParams.get('nonce'), {
      sub: 'different-user',
    }),
  });
  assert.equal((await fetch(next.target)).status, 400);
  assert.equal((await next.completed).success, false);
  assert.equal((await s.auth.profile()).credential, previous);
});

test('same-email ChatGPT registrations remain separate; concurrent sign-in reuses one listener', async (t) => {
  const s = await setup(t),
    first = await s.login();
  await fetch(first.target);
  await first.completed;
  const original = await s.auth.profile();
  const next = await s.login({ newProfile: true });
  assert.equal((await s.auth.profile()).id, original.id);
  const duplicate = await s.auth.begin(() => {});
  assert.equal(duplicate.authUrl, next.authURL.href);
  await fetch(next.target);
  await next.completed;
  const profiles = await s.auth.profiles();
  assert.equal(profiles.profiles.length, 2);
  assert.notEqual(profiles.selected, original.id);
  await s.auth.select(original.id);
  assert.equal((await s.auth.profile()).clientId, original.clientId);
  await assert.rejects(s.auth.forget(original.id), /先退出/);
});

test('SIWC rotating refresh is serialized; temporary failure preserves credentials; logout revokes and clears', async (t) => {
  const s = await setup(t),
    first = await s.login();
  await fetch(first.target);
  await first.completed;
  const profile = await s.auth.profile(),
    tokens = await s.auth.credentials();
  await s.auth.store(profile, { ...tokens, expiresAt: 0 });
  assert.deepEqual(
    await Promise.all([s.auth.access(), s.auth.access(), s.auth.access()]),
    Array(3).fill('fresh-fixture-access'),
  );
  assert.equal(s.refreshCount(), 1);
  assert.equal((await s.auth.credentials()).refreshToken, 'rotated-fixture-refresh');
  await s.auth.store(profile, { ...(await s.auth.credentials()), expiresAt: 0 });
  s.setRefreshError('temporarily_unavailable');
  await assert.rejects(s.auth.access(), /暂不可用/);
  assert(profile.credential);
  const result = await s.auth.logout();
  assert.equal(result.revoked, true);
  assert(s.revoked());
  assert.equal(await s.auth.credentials(), null);
  assert.equal((await s.auth.profile()).clientId, profile.clientId);
  await s.auth.forget(profile.id);
  assert.equal((await s.auth.profiles()).profiles.length, 0);
});

test('sign-in alone grants no plan usage; cancellation and terminal refresh do not leave usable tokens', async (t) => {
  const s = await setup(t);
  s.setTokens({ scope: 'openid email' });
  const first = await s.login();
  await fetch(first.target);
  await first.completed;
  await assert.rejects(s.auth.access(), /尚未授权/);
  const pending = await s.login({ newProfile: true });
  const previous = (await s.auth.profile()).id;
  s.auth.cancel();
  assert.equal((await s.auth.profile()).id, previous);
  await assert.rejects(fetch(pending.target));
  const p = await s.auth.profile();
  await s.auth.store(p, {
    ...(await s.auth.credentials()),
    scopes: ['chatgpt.tokens.use.direct'],
    expiresAt: 0,
  });
  s.setRefreshError('invalid_grant');
  await assert.rejects(s.auth.access(), /已失效/);
  assert.equal(await s.auth.credentials(), null);
});

test('Responses requires a completed terminal event; rejects partial and late quota failures', async () => {
  assert.equal(await responseStream(stream(...replyEvents('generated')), () => {}), 'generated');
  await assert.rejects(
    responseStream(stream({ type: 'response.output_text.delta', delta: 'partial' }), () => {}),
    /未完成/,
  );
  await assert.rejects(
    responseStream(
      stream(
        { type: 'response.output_text.delta', delta: 'partial' },
        {
          type: 'response.failed',
          response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
        },
      ),
      () => {},
    ),
    /管理额度/,
  );
  await assert.rejects(
    responseStream(stream({ type: 'response.incomplete' }), () => {}),
    /未完成/,
  );
});

test('direct ChatGPT adapter preserves tools, image previews and bounded model repair without a CLI', async (t) => {
  const s = await setup(t),
    first = await s.login();
  await fetch(first.target);
  await first.completed;
  const requests = [],
    outputs = [
      JSON.stringify({
        answer: '',
        edits: [],
        documentTool: { name: 'folio_preview_document', query: '', path: '', offset: 0 },
      }),
      JSON.stringify({
        answer: 'Fix',
        edits: [{ title: 'Fix', before: 'NOT PRESENT', after: 'Better.' }],
        documentTool: null,
      }),
      JSON.stringify({
        answer: 'Fixed proposal',
        edits: [{ title: 'Fix', before: 'Original.', after: 'Better.' }],
      }),
    ];
  const client = new ChatGPTClient(s.directory, {
    auth: s.auth,
    fetchImpl: async (url, options) => {
      if (url.endsWith('/models'))
        return json({
          models: [
            {
              slug: 'generated-model',
              display_name: 'Generated',
              visibility: 'list',
              input_modalities: ['text', 'image'],
              default_reasoning_level: 'medium',
              supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }],
            },
          ],
        });
      assert.equal(url, RESOURCE + '/responses');
      assert.equal(options.headers.Authorization, 'Bearer fixture-access');
      const body = JSON.parse(options.body);
      requests.push(body);
      assert.equal(body.store, false);
      assert.equal(body.stream, true);
      assert.equal(body.reasoning.effort, 'medium');
      assert(
        !body.previous_response_id && !body.tools && !body.background && !body.max_output_tokens,
      );
      return stream(...replyEvents(outputs.shift()));
    },
  });
  let done;
  const completed = new Promise((resolve) => {
    done = resolve;
  });
  const service = new AgentService({
    dataDir: s.directory,
    client,
    documentTools: {
      execute: async () => ({ result: { visible: true }, image: 'data:image/png;base64,AAAA' }),
    },
    onEvent: (event) => {
      if (event.type === 'session' && event.session.messages.at(-1)?.status === 'completed')
        done(event.session);
    },
  });
  t.after(() => service.close());
  assert.equal((await service.connect()).phase, 'ready');
  await service.send({
    root: s.directory,
    path: path.join(s.directory, 'generated.md'),
    content: 'Original.',
    instruction: 'Fix this',
    mode: 'auto',
    references: [],
    effort: 'medium',
  });
  const session = await Promise.race([
    completed,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(Error('No completed proposal')), 3000);
      timer.unref();
    }),
  ]);
  assert.equal(session.messages.at(-1).edits[0].after, 'Better.');
  assert.equal(requests.length, 3);
  assert(requests[1].input.at(-1).content.some((item) => item.type === 'input_image'));
  assert.match(JSON.stringify(requests[2].input), /repair-document-response|NOT PRESENT/);
  assert(!client.child);
});
