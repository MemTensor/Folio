// SIWC public-client protocol. Independently implemented from the public
// OpenAI specification; no DevKit source or Codex credentials are used.
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { readJSON, writeJSON } = require('./state.cjs');
const { boundedText } = require('./compatible-client.cjs');
const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const fail = (message, code = 'AGENT_AUTH') =>
  Object.assign(Error(message), { code, public: true });
const secret = (value) => typeof value === 'string' && value.length > 0 && value.length <= 32768;
const clientId = (value) =>
  typeof value === 'string' &&
  value !== 'dynamic_agent_client' &&
  /^[A-Za-z0-9._:-]{1,200}$/.test(value);
const same = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

class ChatGPTAuth {
  constructor(
    dataDir,
    {
      encrypt,
      decrypt,
      fetchImpl = globalThis.fetch,
      now = Date.now,
      loginTimeout = 5 * 60000,
    } = {},
  ) {
    Object.assign(this, { encrypt, decrypt, fetchImpl, now, loginTimeout });
    this.file = path.join(dataDir, 'agent', 'chatgpt.json');
    this.loaded = null;
    this.pending = null;
    this.beginning = null;
    this.epoch = 0;
    this.refreshing = null;
    this.callbacks = new Set();
    this.writing = Promise.resolve();
  }
  async data() {
    if (!this.loaded)
      this.loaded = (async () => {
        try {
          const stat = await require('node:fs/promises').lstat(this.file);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024)
            throw fail('ChatGPT 账号记录无效，请重新登录。');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        const saved = await readJSON(this.file, null);
        if (saved) {
          if (
            !Array.isArray(saved.profiles) ||
            saved.profiles.length > 12 ||
            !/^urn:uuid:[0-9a-f-]{36}$/.test(saved.hostId) ||
            saved.profiles.some(
              (p) =>
                !p ||
                typeof p.id !== 'string' ||
                !clientId(p.clientId) ||
                (p.credential &&
                  (typeof p.credential !== 'string' || p.credential.length > 200000)),
            ) ||
            (saved.selected !== null && !saved.profiles.some((p) => p.id === saved.selected))
          )
            throw fail('ChatGPT 账号记录无效，请重新登录。');
          return saved;
        }
        const state = { hostId: 'urn:uuid:' + crypto.randomUUID(), selected: null, profiles: [] };
        await writeJSON(this.file, state);
        return state;
      })();
    return this.loaded;
  }
  async save() {
    const snapshot = structuredClone(await this.data());
    const task = this.writing.catch(() => {}).then(() => writeJSON(this.file, snapshot));
    this.writing = task;
    await task;
  }
  async profiles() {
    const data = await this.data();
    return {
      selected: data.selected,
      profiles: data.profiles.map(({ id, email, credential }) => ({
        id,
        email,
        signedIn: !!credential,
      })),
    };
  }
  async profile() {
    const data = await this.data();
    return data.profiles.find((p) => p.id === data.selected);
  }
  async credentials(profile = null) {
    profile ||= await this.profile();
    if (!profile?.credential) return null;
    if (!this.decrypt) throw fail('系统安全存储不可用，暂时无法读取 ChatGPT 登录信息。');
    try {
      return JSON.parse(await this.decrypt(profile.credential));
    } catch {
      throw fail('ChatGPT 登录信息无法读取，请重新登录。');
    }
  }
  async store(profile, tokens) {
    if (!this.encrypt) throw fail('系统安全存储不可用，暂时无法保存 ChatGPT 登录信息。');
    const credential = await this.encrypt(JSON.stringify(tokens));
    profile.credential = credential;
    await this.save();
  }
  async select(id) {
    const data = await this.data();
    if (this.pending || this.refreshing) throw fail('请先完成或取消当前登录，再切换账号。');
    if (!data.profiles.some((p) => p.id === id)) throw fail('ChatGPT 账号记录无效，请重新登录。');
    data.selected = id;
    await this.save();
  }
  async json(url, options = {}) {
    const response = await this.fetchImpl(url, {
      ...options,
      redirect: 'error',
      signal: options.signal || AbortSignal.timeout(20000),
    });
    let value;
    try {
      value = JSON.parse(await boundedText(response, 256 * 1024));
    } catch {
      throw fail('ChatGPT 服务返回无效，请稍后重试。');
    }
    if (!response.ok) {
      const code = typeof value.error === 'string' ? value.error : value.error?.code;
      const terminal = [
        'invalid_grant',
        'invalid_refresh_token',
        'token_expired',
        'refresh_token_expired',
        'refresh_token_invalidated',
        'refresh_token_reused',
      ].includes(code);
      throw fail(
        terminal ? 'ChatGPT 授权已失效，请重新登录。' : 'ChatGPT 服务暂不可用，请稍后重试。',
        terminal ? 'AGENT_AUTH_EXPIRED' : 'AGENT_AUTH',
      );
    }
    return value;
  }
  async verifyIdentity(token, audience, nonce, signal) {
    if (!secret(token)) throw fail('ChatGPT 身份校验失败，请重新登录。');
    try {
      const parts = token.split('.');
      if (parts.length !== 3) throw Error();
      const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw Error();
      const jwks = await this.json(ISSUER + '/.well-known/jwks.json', { signal });
      const key = jwks.keys?.find(
        (k) =>
          k.kid === header.kid &&
          k.kty === 'RSA' &&
          (!k.use || k.use === 'sig') &&
          (!k.alg || k.alg === 'RS256'),
      );
      if (
        !key ||
        !crypto.verify(
          'RSA-SHA256',
          Buffer.from(parts[0] + '.' + parts[1]),
          crypto.createPublicKey({ key, format: 'jwk' }),
          Buffer.from(parts[2], 'base64url'),
        )
      )
        throw Error();
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (
        claims.iss !== ISSUER ||
        !audiences.includes(audience) ||
        (audiences.length > 1 && claims.azp !== audience) ||
        !Number.isFinite(claims.exp) ||
        claims.exp * 1000 <= this.now() ||
        (claims.nbf && claims.nbf * 1000 > this.now() + 60000) ||
        !secret(claims.sub) ||
        !same(claims.nonce, nonce)
      )
        throw Error();
      return {
        subject: claims.sub,
        email: typeof claims.email === 'string' ? claims.email.slice(0, 320) : null,
      };
    } catch {
      throw fail('ChatGPT 身份校验失败，请重新登录。');
    }
  }
  tokens(value, previous = {}) {
    if (
      !secret(value.access_token) ||
      value.token_type?.toLowerCase() !== 'bearer' ||
      !Number.isFinite(value.expires_in) ||
      value.expires_in <= 0 ||
      value.expires_in > 86400 ||
      !secret(value.refresh_token || previous.refreshToken)
    )
      throw fail('ChatGPT 授权回应不完整，请重新登录。');
    return {
      accessToken: value.access_token,
      refreshToken: value.refresh_token || previous.refreshToken,
      idToken: value.id_token || previous.idToken,
      scopes: typeof value.scope === 'string' ? value.scope.split(/\s+/) : previous.scopes || [],
      expiresAt: this.now() + value.expires_in * 1000,
    };
  }
  async begin(onComplete, { newProfile = false } = {}) {
    if (this.beginning) return this.beginning;
    this.beginning = this.beginNow(onComplete, { newProfile }).finally(() => {
      this.beginning = null;
    });
    return this.beginning;
  }
  async beginNow(onComplete, { newProfile = false } = {}) {
    if (this.pending) return { loginId: this.pending.id, authUrl: this.pending.url };
    const epoch = this.epoch;
    if (!this.encrypt || !this.decrypt)
      throw fail('系统安全存储不可用，暂时无法保存 ChatGPT 登录信息。');
    const data = await this.data(),
      selected = newProfile ? null : await this.profile();
    const priorTokens = selected ? await this.credentials(selected) : null;
    const pending = {
      id: crypto.randomUUID(),
      state: crypto.randomBytes(32).toString('base64url'),
      nonce: crypto.randomBytes(32).toString('base64url'),
      verifier: crypto.randomBytes(48).toString('base64url'),
      controller: new AbortController(),
      profile: selected,
      done: false,
    };
    const server = http.createServer((req, res) => {
      const task = this.callback(pending, req, res, onComplete);
      this.callbacks.add(task);
      void task.finally(() => this.callbacks.delete(task)).catch(() => {});
    });
    server.requestTimeout = 10000;
    server.headersTimeout = 10000;
    server.maxHeadersCount = 40;
    pending.server = server;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    if (epoch !== this.epoch) {
      server.close();
      throw fail('登录未完成，请重试。');
    }
    pending.redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
    const url = new URL(ISSUER + '/api/accounts/authorize');
    const params = {
      client_id: selected?.clientId || 'dynamic_agent_client',
      ext_agent_host_id: data.hostId,
      response_type: 'code',
      redirect_uri: pending.redirect,
      scope: SCOPES,
      resource: RESOURCE,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(pending.verifier).digest('base64url'),
    };
    if (!selected?.clientId) params.agent_name_hint = 'Folio';
    // Login hints intentionally omitted: authorization URLs can be copied by
    // users for troubleshooting, so they must contain no retained ID token.
    else if (!priorTokens?.scopes?.includes('chatgpt.tokens.use.direct')) params.prompt = 'consent';
    url.search = new URLSearchParams(params).toString();
    pending.url = url.href;
    this.pending = pending;
    pending.timer = setTimeout(() => {
      if (this.pending === pending) {
        this.cancel();
        onComplete(false, fail('ChatGPT 登录已超时，请重试。'));
      }
    }, this.loginTimeout);
    pending.timer.unref?.();
    return { loginId: pending.id, authUrl: pending.url };
  }
  async callback(pending, req, res, complete) {
    const reply = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
    };
    if (
      (req.url || '').length > 8192 ||
      req.method !== 'GET' ||
      req.headers.host !== new URL(pending.redirect).host
    )
      return reply(400, 'Invalid callback.');
    const url = new URL(req.url, pending.redirect);
    if (url.pathname !== '/auth/callback') return reply(404, 'Not found.');
    if (
      this.pending !== pending ||
      pending.done ||
      !same(url.searchParams.get('state'), pending.state) ||
      ['state', 'code', 'client_id', 'error'].some((key) => url.searchParams.getAll(key).length > 1)
    )
      return reply(400, 'Invalid authorization state.');
    pending.done = true;
    try {
      if (url.searchParams.has('error')) throw fail('登录未完成，请重试。');
      const code = url.searchParams.get('code'),
        issued = url.searchParams.get('client_id') || pending.profile?.clientId;
      if (
        !secret(code) ||
        !clientId(issued) ||
        (pending.profile && pending.profile.clientId !== issued)
      )
        throw fail('ChatGPT 授权回应不完整，请重新登录。');
      const data = await this.data();
      let profile = pending.profile;
      if (!profile) {
        if (data.profiles.length >= 12)
          throw fail('ChatGPT 账号记录已达上限，请先移除不用的账号。');
        profile = { id: crypto.randomUUID(), clientId: issued, subject: null, email: null };
        data.profiles.push(profile);
        await this.save(); // Keep a successful registration if its code expires.
      }
      const response = await this.json(ISSUER + '/api/accounts/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: issued,
          code,
          code_verifier: pending.verifier,
          redirect_uri: pending.redirect,
          resource: RESOURCE,
        }),
        signal: pending.controller.signal,
      });
      const identity = await this.verifyIdentity(
        response.id_token,
        issued,
        pending.nonce,
        pending.controller.signal,
      );
      if (pending.controller.signal.aborted || this.pending !== pending) throw Error('canceled');
      if (profile.subject && profile.subject !== identity.subject)
        throw fail('ChatGPT 账号与原授权不一致，请添加其他账号。');
      const tokens = this.tokens(response),
        previous = { ...profile },
        selected = data.selected;
      Object.assign(profile, identity);
      await this.store(profile, tokens);
      if (pending.controller.signal.aborted || this.pending !== pending) {
        delete profile.credential;
        Object.assign(profile, previous);
        await this.save();
        throw Error('canceled');
      }
      data.selected = profile.id;
      await this.save();
      if (pending.controller.signal.aborted || this.pending !== pending) {
        delete profile.credential;
        Object.assign(profile, previous);
        data.selected = selected;
        await this.save();
        throw Error('canceled');
      }
      reply(200, 'Connected to Folio. You can close this tab and return to the app.');
      this.cancel();
      complete(true);
    } catch (error) {
      reply(400, 'Sign-in was not completed. Return to Folio to retry.');
      if (this.pending === pending) {
        this.cancel();
        complete(false, error.public ? error : fail('ChatGPT 登录失败，请重试。'));
      }
    }
  }
  cancel() {
    this.epoch++;
    const pending = this.pending;
    this.pending = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.controller.abort();
      pending.server.close();
      pending.server.closeAllConnections?.();
    }
  }
  async access() {
    if (this.refreshing) return this.refreshing;
    const profile = await this.profile(),
      tokens = await this.credentials(profile);
    if (!tokens) throw fail('请登录 ChatGPT，使用你的订阅额度。');
    if (!tokens.scopes?.includes('chatgpt.tokens.use.direct'))
      throw fail('尚未授权使用 ChatGPT 订阅额度，请在设置中重新授权。');
    if (tokens.expiresAt > this.now() + 60000) return tokens.accessToken;
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        const value = await this.json(ISSUER + '/api/accounts/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: profile.clientId,
            refresh_token: tokens.refreshToken,
            resource: RESOURCE,
          }),
        });
        const next = this.tokens(value, tokens);
        await this.store(profile, next);
        if (!next.scopes.includes('chatgpt.tokens.use.direct'))
          throw fail('尚未授权使用 ChatGPT 订阅额度，请在设置中重新授权。');
        return next.accessToken;
      } catch (error) {
        if (error.code === 'AGENT_AUTH_EXPIRED') {
          delete profile.credential;
          await this.save();
        }
        throw error;
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }
  async logout() {
    this.cancel();
    await Promise.allSettled([...this.callbacks]);
    if (this.refreshing) await this.refreshing.catch(() => {});
    const profile = await this.profile(),
      tokens = await this.credentials(profile);
    let revoked = true;
    if (tokens?.refreshToken) {
      try {
        const config = await this.json(ISSUER + '/.well-known/openid-configuration');
        const endpoint = new URL(config.revocation_endpoint);
        if (endpoint.origin !== ISSUER || endpoint.username || endpoint.password) throw Error();
        const response = await this.fetchImpl(endpoint.href, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: tokens.refreshToken,
            token_type_hint: 'refresh_token',
            client_id: profile.clientId,
          }),
        });
        revoked = response.ok;
        await response.body?.cancel();
      } catch {
        revoked = false;
      }
    }
    if (profile) {
      delete profile.credential;
      await this.save();
    }
    return { revoked };
  }
  async forget(id) {
    if (this.pending || this.refreshing) throw fail('请先完成或取消当前登录，再切换账号。');
    const data = await this.data(),
      profile = data.profiles.find((p) => p.id === id);
    if (!profile || profile.credential) throw fail('请先退出这个 ChatGPT 账号，再移除记录。');
    data.profiles = data.profiles.filter((p) => p.id !== id);
    if (data.selected === id) data.selected = null;
    await this.save();
  }
}
module.exports = { ChatGPTAuth, ISSUER, RESOURCE };
