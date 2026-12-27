import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { assistantSettings } from '../server/assistant-vite.mjs';
import { createProviderKeyPool, normalizeProviderKeys } from '../server/provider-keys.mjs';
import { createAssistantHandler, generateAdvice, validateConversation } from '../server/project-assistant.mjs';
import { createSalesHandler } from '../server/sales-api.mjs';
import { SalesStore } from '../server/sales-store.mjs';
import { intentFixture, legacySalesConfig } from './fixtures/sales.mjs';

const input = { language: 'ar', messages: [{ role: 'user', content: 'عايز موقع لشركتي' }] };
const conversation = validateConversation(input);
const advice = { message: 'نشاط شركتك إيه؟', service: 'web', choices: [], handoff: false };
const reply = value => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }));
const limited = headers => new Response('Provider details must stay private', { status: 429, headers });

test('server settings keep primary first, deduplicate backups and never mix provider credentials', () => {
  assert.deepEqual(normalizeProviderKeys(' primary ', 'primary, backup-one; backup-two\nbackup-one'), ['primary', 'backup-one', 'backup-two']);
  const config = assistantSettings({ GROQ_API_KEY: 'primary', GROQ_API_KEYS: 'backup-one, backup-two', OPENAI_API_KEY: 'other-provider' });
  assert.equal(config.provider, 'groq');
  assert.deepEqual(config.apiKeys, ['primary', 'backup-one', 'backup-two']);
  assert.equal(assistantSettings({ GROQ_API_KEYS: 'backup-only' }).apiKey, 'backup-only');
  const openai = assistantSettings({ ASSISTANT_PROVIDER: 'openai', OPENAI_API_KEY: 'other-provider', GROQ_API_KEYS: 'backup' });
  assert.equal(openai.apiKey, 'other-provider');
  assert.equal(openai.apiKeys, undefined);
});

test('429 switches to a backup, shares the cooldown across requests and restores primary after Retry-After', async () => {
  let time = 0;
  const keyPool = createProviderKeyPool(['primary', 'backup'], { now: () => time });
  const calls = [], bodies = [];
  const fetchImpl = async (_, options) => {
    calls.push(options.headers.Authorization); bodies.push(options.body);
    return calls.length === 1 ? limited({ 'Retry-After': '120' }) : reply(advice);
  };
  const run = () => generateAdvice(conversation, { provider: 'groq', keyPool, fetchImpl });
  assert.deepEqual(await run(), advice);
  time = 119_999; await run();
  time = 120_000; await run();
  assert.deepEqual(calls, ['Bearer primary', 'Bearer backup', 'Bearer backup', 'Bearer primary']);
  assert(bodies.every(body => body === bodies[0] && !body.includes('primary') && !body.includes('backup')));
});

test('all limited keys are attempted once, cooldown makes no calls and exhaustion returns no fake reply', async () => {
  let time = 0;
  const keyPool = createProviderKeyPool(['one', 'one', 'two', 'three'], { now: () => time });
  const calls = [];
  const fetchImpl = async (_, options) => { calls.push(options.headers.Authorization); return limited(); };
  const run = () => generateAdvice(conversation, { provider: 'groq', keyPool, fetchImpl });
  await assert.rejects(run(), { code: 'provider_busy', status: 503 });
  assert.deepEqual(calls, ['Bearer one', 'Bearer two', 'Bearer three']);
  time = 59_999;
  await assert.rejects(run(), { code: 'provider_busy' });
  assert.equal(calls.length, 3);
  time = 60_000;
  await assert.rejects(run(), { code: 'provider_busy' });
  assert.equal(calls.length, 6);
  assert(!JSON.stringify(keyPool).includes('three'));
});

test('cooldowns respect daily reset, token reset, HTTP dates and malformed headers', () => {
  for (const [headers, wait] of [
    [{ 'retry-after': '1', 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '23h2m1.5s' }, 82_921_500],
    [{ 'retry-after': '1', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '7.66s' }, 7660],
    [{ 'retry-after': new Date(120_000).toUTCString() }, 120_000],
    [{ 'retry-after': 'invalid', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': 'invalid' }, 60_000],
    [{ 'retry-after': '1', 'x-ratelimit-remaining-requests': '20', 'x-ratelimit-reset-requests': '24h' }, 1000],
  ]) {
    let time = 0;
    const pool = createProviderKeyPool(['primary'], { now: () => time });
    pool.rateLimited('primary', new Headers(headers));
    time = wait - 1; assert.equal(pool.next(new Set()), undefined);
    time = wait; assert.equal(pool.next(new Set()), 'primary');
  }
});

test('auth, network, service and invalid-reply failures never fan out across keys', async () => {
  for (const fetchResponse of [
    async () => new Response('secret response', { status: 401 }),
    async () => new Response('secret response', { status: 403 }),
    async () => new Response('secret response', { status: 500 }),
    async () => { throw new Error('transport detail'); },
    async () => reply({ ...advice, service: 'not-approved' }),
    async () => reply({ message: '' }),
  ]) {
    let calls = 0;
    await assert.rejects(generateAdvice(conversation, { provider: 'groq', apiKeys: ['one', 'two'], fetchImpl: async () => { calls++; return fetchResponse(); } }));
    assert.equal(calls, 1);
  }
});

test('aborted requests do not try a backup and unknown providers never receive any keys', async () => {
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(generateAdvice(conversation, { provider: 'groq', apiKeys: ['one', 'two'], signal: controller.signal, fetchImpl: async () => { calls++; controller.abort(); return limited(); } }), { code: 'timeout' });
  assert.equal(calls, 1);
  await assert.rejects(generateAdvice(conversation, { provider: 'unknown', apiKeys: ['one', 'two'], fetchImpl: async () => { calls++; return reply(advice); } }), { code: 'not_configured' });
  assert.equal(calls, 1);
});

async function withServer(handler, run) {
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}/api/project-assistant`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('legacy HTTP handler shares the fallback state without relaxing local request caps', async () => {
  const calls = [];
  const handler = createAssistantHandler({ provider: 'groq', apiKeys: ['primary-secret', 'backup-secret'], fetchImpl: async (_, options) => {
    calls.push(options.headers.Authorization);
    return calls.length === 1 ? limited({ 'retry-after': '120' }) : reply(advice);
  } });
  await withServer(handler, async root => {
    for (let i = 0; i < 15; i++) {
      const result = await fetch(root, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), advice);
    }
    const blocked = await fetch(root, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    assert.equal(blocked.status, 429);
    assert.equal(calls.length, 16);
    assert.equal(calls.filter(key => key === 'Bearer primary-secret').length, 1);
  });
});

test('real sales HTTP flow uses a backup for both classification and drafting without leaking keys', async () => {
  const store = new SalesStore(':memory:');
  const calls = [];
  const handler = createSalesHandler({ store, environment: 'test', getConfig: legacySalesConfig, provider: 'groq', apiKeys: ['primary-secret', 'backup-secret'], fetchImpl: async (_, options) => {
    calls.push(options.headers.Authorization);
    if (calls.length === 1) return limited({ 'retry-after': '120' });
    const request = JSON.parse(options.body);
    return reply(request.response_format.json_schema.name === 'sales_intent' ? intentFixture('انت مين') : { message: 'أنا مساعد ILogik، أساعدك في المواقع والمتاجر. نشاطك إيه؟' });
  } });
  try {
    await withServer(handler, async root => {
      const sessionResponse = await fetch(root + '/session');
      const cookie = sessionResponse.headers.get('set-cookie').split(';')[0], session = await sessionResponse.json();
      const result = await fetch(root, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-ILOGIC-CSRF': session.csrf }, body: JSON.stringify({ language: 'ar', message: 'انت مين', requestId: crypto.randomUUID() }) });
      const data = await result.json();
      assert.equal(result.status, 200, JSON.stringify(data));
      assert(data.message.includes('ILogik'));
      assert.equal(data.sales.messages.length, 2);
      assert(!JSON.stringify(data).includes('primary-secret') && !JSON.stringify(data).includes('backup-secret'));
      assert.deepEqual(calls, ['Bearer primary-secret', 'Bearer backup-secret', 'Bearer backup-secret']);
    });
  } finally { store.close(); }
});
