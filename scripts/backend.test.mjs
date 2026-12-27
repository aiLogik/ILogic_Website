import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBackend } from '../server/backend.mjs';
import { clientAddress } from '../server/request.mjs';
import { contactFromText } from '../server/sales-flow.mjs';
import { apiRequest } from '../src/data/api.js';
import { submitLabInterest, submitPartnerApplication } from '../src/data/formRequests.js';
import { intentFixture, tinyPng } from './fixtures/sales.mjs';

const site = 'https://ilogik.net', password = 'a-long-test-password';
const application = { fullName: 'سارة <b>أحمد</b>', email: 'partner@example.com', whatsapp: '00201001234567', country: 'مصر', bio: '', systemName: 'نظام تجريبي', systemType: 'erp', systemStage: 'working', technologies: '', demoUrl: 'https://example.com/demo', problem: 'مشكلة '.repeat(8), differentiator: 'ميزة '.repeat(10), currentClients: '', collaboration: 'discuss', consent: true };
const copy = { identify: 'أهلًا بيك، نشاطك إيه؟', lead_scope: 'تمام، محتاج الموقع يعمل إيه لشغلك؟', lead_contact: 'واضح، ابعت رقم الواتساب علشان الفريق يكمل معاك؟', lead_captured: 'شكرًا، الفريق هيتواصل معاك بخصوص طلبك.', lead_price: 'التكلفة حسب المطلوب، ابعت رقم الواتساب علشان نجهز عرض مناسب؟', lead_continue: 'وصلت التفصيلة وهتتراجع مع طلبك.', other: 'أنا هنا علشان أفهم احتياجك.', question: 'نقدر ننفذ ده، محتاج إيه تاني؟' };
const generate = async c => c.flow.intentOnly ? intentFixture(c.flow.context.currentMessage) : { message: copy[c.flow.action] };

async function start(options = {}) {
  const handler = createBackend({ assistant: { generate }, allowedOrigins: [site], adminPassword: password, ...options });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fromSite = (url, init = {}) => fetch(url, { ...init, headers: { ...init.headers, Origin: site } });
  return { base, handler, fromSite, relative: (url, init) => fromSite(base + url, init), stop: async () => { await new Promise(resolve => server.close(resolve)); handler.close(); } };
}

test('the separate website gets a token session, collects a lead and never sees placeholder prices', async () => {
  const app = await start();
  try {
    const preflight = await fetch(app.base + '/api/project-assistant', { method: 'OPTIONS', headers: { Origin: site } });
    assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('access-control-allow-origin'), site); assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/);
    const blocked = await fetch(app.base + '/api/project-assistant/session', { headers: { Origin: 'https://unrelated.example' } });
    assert.equal(blocked.status, 403); assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    const opened = await app.fromSite(app.base + '/api/project-assistant/session?lang=ar'), session = await opened.json();
    assert.equal(opened.headers.get('set-cookie'), null); assert.match(session.sessionToken, /^[\w-]{43}$/); assert.deepEqual(session.packages, []); assert.equal(session.testMode, false);
    const auth = { Authorization: `Bearer ${session.sessionToken}`, 'X-ILOGIC-CSRF': session.csrf, 'Content-Type': 'application/json' };
    const send = async message => { const response = await app.fromSite(app.base + '/api/project-assistant', { method: 'POST', headers: auth, body: JSON.stringify({ language: 'ar', message, requestId: crypto.randomUUID() }) }); assert.equal(response.status, 200); return response.json(); };
    assert.equal((await send('السلام عليكم')).flow.action, 'other');
    assert.equal((await send('بكام الموقع؟')).flow.action, 'lead_price');
    assert.equal((await send('عندي عيادة أسنان')).flow.action, 'lead_scope');
    assert.equal((await send('محتاج موقع للحجز')).flow.action, 'lead_contact');
    const captured = await send('01036178517');
    assert.equal(captured.flow.action, 'lead_captured'); assert.equal(captured.sales.profile.phone, '01036178517'); assert.equal(captured.sales.quote, null); assert.equal(captured.sales.order, null);
    assert.doesNotMatch(JSON.stringify(captured), /TEST|0000000000|priceMinor/);
    const again = await (await app.fromSite(app.base + '/api/project-assistant/session', { headers: auth })).json();
    assert.equal(again.messages.length, 10); assert.equal(again.sessionToken, undefined);
    assert.equal((await app.fromSite(app.base + '/api/project-assistant', { method: 'POST', headers: { ...auth, 'X-ILOGIC-CSRF': 'wrong' }, body: '{}' })).status, 403);
  } finally { await app.stop(); }
});

test('website forms are validated again, stored once and returned with a confirmed reference', async () => {
  const app = await start({ limits: { maxPerWindow: 30 } });
  try {
    const file = new File([tinyPng], 'لقطة.png', { type: 'image/png' });
    const send = (values, files = []) => submitPartnerApplication(values, files, 'ar', app.relative);
    const first = await send(application, [file]);
    assert.match(first.referenceCode, /^ILP-[A-Z0-9]{6}$/);
    assert.equal((await send(application, [file])).referenceCode, first.referenceCode);
    const [stored] = app.handler.stores.forms.applications(); assert.equal(stored.fields.whatsapp, '+201001234567');
    await assert.rejects(send({ ...application, email: 'wrong' }), /invalid_fields/);
    await assert.rejects(send({ ...application, consent: false }), /invalid_fields/);
    await assert.rejects(send(application, [new File(['<script>'], 'fake.png', { type: 'image/png' })]), /invalid_files/);
    await assert.rejects(send(application, [new File(['x'], 'run.exe', { type: 'application/octet-stream' })]), /invalid_files/);
    for (let i = 0; i < 2; i++) assert.deepEqual(await submitLabInterest({ choice: 'erp', email: 'Person@example.com', website: '' }, 'ar', app.relative), { received: true });
    assert.equal(app.handler.stores.forms.interests().length, 1);
    await assert.rejects(submitLabInterest({ choice: 'erp', email: 'bot@example.com', website: 'spam' }, 'ar', app.relative), /invalid_fields/);
    assert.equal((await fetch(app.base + '/api/interest', { method: 'POST', body: '{}' })).status, 403);
  } finally { await app.stop(); }
});

test('repeated form submissions from one visitor are limited without blocking another visitor', async () => {
  const app = await start({ trustedProxies: 1, limits: { maxPerWindow: 2 } });
  try {
    const send = address => app.fromSite(app.base + '/api/interest', { method: 'POST', headers: { 'X-Forwarded-For': `1.1.1.1, ${address}` }, body: JSON.stringify({ choice: 'crm', email: 'person@example.com' }) }).then(r => r.status);
    assert.deepEqual([await send('5.5.5.5'), await send('5.5.5.5'), await send('5.5.5.5'), await send('6.6.6.6')], [200, 200, 429, 200]);
    assert.equal(clientAddress({ headers: { 'x-forwarded-for': 'fake, 9.9.9.9' } }, 1), '9.9.9.9');
  } finally { await app.stop(); }
});

test('the follow-up page needs its password, escapes customer text and downloads a usable backup', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ilogik-backend-')); let app = await start({ dataDir });
  try {
    const { referenceCode } = await submitPartnerApplication(application, [new File([tinyPng], 'a.png', { type: 'image/png' })], 'ar', app.relative);
    const form = (route, values, cookie) => fetch(app.base + route, { method: 'POST', redirect: 'manual', headers: cookie ? { Cookie: cookie } : {}, body: new URLSearchParams(values) });
    const locked = await fetch(app.base + '/admin/partners', { redirect: 'manual' }); assert.equal(locked.status, 303);
    assert.equal((await form('/admin/login', { password: 'wrong' })).status, 401);
    const login = await form('/admin/login', { password }); assert.equal(login.status, 303); assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict.*Secure/);
    const cookie = login.headers.get('set-cookie').split(';')[0], get = route => fetch(app.base + route, { headers: { Cookie: cookie } });
    const list = await (await get('/admin/partners')).text(); assert(list.includes(referenceCode)); assert(!list.includes('<b>أحمد')); assert(list.includes('&lt;b&gt;'));
    const id = list.match(/partners\/([a-f0-9-]{36})/)[1], csrf = list.match(/name="csrf" value="([^"]+)"/)[1];
    const fileId = (await (await get('/admin/partners/' + id)).text()).match(/files\/([a-f0-9-]{36})/)[1];
    assert.deepEqual(Buffer.from(await (await get('/admin/files/' + fileId)).arrayBuffer()), tinyPng);
    assert.equal((await fetch(app.base + '/admin/files/' + fileId, { redirect: 'manual' })).status, 303);
    assert.equal((await form('/admin/done/partner/' + id, { done: '1', csrf: 'wrong' }, cookie)).status, 403);
    assert.equal((await form('/admin/done/partner/' + id, { done: '1', csrf }, cookie)).status, 303); assert.equal(app.handler.stores.forms.application(id).done, 1);
    const backup = path.join(dataDir, 'copy.sqlite'); fs.writeFileSync(backup, Buffer.from(await (await get('/admin/backup')).arrayBuffer()));
    const copy = new DatabaseSync(backup); assert.equal(copy.prepare('SELECT count(*) AS n FROM partner_files').get().n, 1); copy.close();
    const created = app.handler.stores.forms.createdAt(); await app.stop(); app = await start({ dataDir });
    assert.equal(app.handler.stores.forms.createdAt(), created); assert.equal(app.handler.stores.forms.applications()[0].reference, referenceCode);
    assert.equal((await get('/healthz')).status, 200);
  } finally { await app.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); }
  const disabled = await start({ adminPassword: 'short' });
  try { assert.equal((await fetch(disabled.base + '/admin')).status, 503); } finally { await disabled.stop(); }
});

test('contact numbers are read alone while other quantities are ignored', () => {
  for (const [text, phone] of [['01036178517', '01036178517'], ['ده رقمي ٠١٠٣٦١٧٨٥١٧', '٠١٠٣٦١٧٨٥١٧'], ['+20 103 617 8517', '+20 103 617 8517'], ['عندي 500 منتج و 20 موظف', undefined], ['الميزانية 1000000000000000000', undefined]]) assert.equal(contactFromText(text).phone, phone, text);
});

test('the browser client keeps cookies on its own origin and sends a token to a separate server', async () => {
  const calls = [], record = async (...args) => { calls.push(args); };
  await apiRequest('/api/x', {}, record, ''); await apiRequest('/api/x', { method: 'POST' }, record, 'https://api.example.com');
  assert.equal(calls[0][0], '/api/x'); assert.equal(calls[0][1].credentials, 'same-origin');
  assert.equal(calls[1][0], 'https://api.example.com/api/x'); assert.equal(calls[1][1].credentials, 'omit');
});
