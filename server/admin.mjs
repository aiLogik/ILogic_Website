import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translate } from '../src/i18n/locale.js';
import { clientAddress, createLimiter, readBody } from './request.mjs';

const COOKIE = 'ilogik_admin', SESSION_MS = 12 * 3_600_000;
const digest = value => createHash('sha256').update(value).digest();
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const date = value => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }).format(value);
const uuid = /^[a-f0-9-]{36}$/;
const style = `*{box-sizing:border-box}body{margin:0;background:#fff;color:#111;font:16px/1.7 system-ui,'Segoe UI',Tahoma,sans-serif}main,header{max-width:1080px;margin:auto;padding:20px}header{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:center;border-bottom:1px solid #d5dbde}header strong{font-size:20px;margin-inline-end:auto}a{color:#4a4380}h1{font-size:24px;margin:12px 0}h2{font-size:18px;margin:28px 0 8px}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:start;padding:10px;border-bottom:1px solid #d5dbde;vertical-align:top}th{color:#565b60;font-weight:600;white-space:nowrap}tr.done{color:#565b60}button,input{font:inherit;min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid #111;background:#fff;color:#111}button{cursor:pointer}button.main{background:#111;color:#fff}form{margin:0}.login{max-width:360px;margin:12vh auto;padding:20px;display:grid;gap:12px}.login input{width:100%}.error{color:#a3162a}.muted{color:#565b60}dl{display:grid;grid-template-columns:minmax(110px,190px) 1fr;gap:8px 16px}dt{color:#565b60}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.message{max-width:720px;padding:10px 14px;border-radius:12px;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere;background:#f0eef8}.message.user{background:#e4f4f0}`;

const partnerLabels = { fullName: 'الاسم', email: 'البريد', whatsapp: 'واتساب', country: 'الدولة', bio: 'نبذة', systemName: 'اسم النظام', systemType: 'نوع النظام', systemStage: 'المرحلة', technologies: 'التقنيات', demoUrl: 'رابط العرض', problem: 'المشكلة', differentiator: 'ما يميزه', currentClients: 'العملاء الحاليون', collaboration: 'التعاون' };
const profileLabels = { name: 'الاسم', phone: 'الهاتف', email: 'البريد', business: 'النشاط', goal: 'الهدف', brief: 'المطلوب' };
const choiceKeys = { systemType: 'type', systemStage: 'stage', collaboration: 'collaboration' };

export function createAdminHandler({ sales, forms, dataDir, password = '', trustedProxies = 0, secureCookies = true, now = Date.now }) {
  const enabled = password.length >= 12, sessions = new Map();
  const limit = createLimiter({ max: 8, total: 60, windowMs: 15 * 60_000, now });

  return async (req, res, next) => {
    const url = new URL(req.url, 'http://local'), route = url.pathname.replace(/\/$/, '');
    if (route !== '/admin' && !route.startsWith('/admin/')) return next?.();
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" };
    const page = (status, title, body, session) => {
      const nav = session ? `<header><strong>ILogik</strong><a href="/admin">الشات</a><a href="/admin/partners">الشركاء</a><a href="/admin/interest">الاهتمام</a><a href="/admin/backup">نسخة احتياطية</a><form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${session.csrf}"><button>خروج</button></form></header>` : '';
      res.writeHead(status, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · ILogik</title><style>${style}</style></head><body>${nav}<main>${body}</main></body></html>`);
    };
    const redirect = (location, cookie) => { res.writeHead(303, { ...headers, Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) }); res.end(); };
    const cookie = (value, age) => `${COOKIE}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookies ? '; Secure' : ''}`;
    const download = (name, type, content) => { res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))}` }); res.end(content); };
    const table = (columns, rows, empty) => rows.length ? `<div class="scroll"><table><thead><tr>${columns.map(name => `<th>${name}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="muted">${empty}</p>`;
    const details = (labels, values) => `<dl>${Object.entries(labels).filter(([key]) => values[key]).map(([key, label]) => `<dt>${label}</dt><dd dir="auto">${escape(values[key])}</dd>`).join('')}</dl>`;
    try {
      if (!enabled) return page(503, 'غير مفعّلة', '<h1>لوحة المتابعة غير مفعّلة</h1><p>أضف ADMIN_PASSWORD من 12 حرفًا على الأقل في متغيرات السيرفر، ثم أعد تشغيله.</p>');
      const raw = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
      const key = digest(raw).toString('hex');
      let session = sessions.get(key);
      if (session && session.expires <= now()) { sessions.delete(key); session = null; }
      const body = req.method === 'POST' ? new URLSearchParams((await readBody(req, 4096)).toString('utf8')) : null;
      const login = (status, error = '') => page(status, 'دخول', `<form class="login" method="post" action="/admin/login"><h1>متابعة العملاء</h1><label for="password">كلمة المرور</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus>${error && `<p class="error" role="alert">${error}</p>`}<button class="main">دخول</button></form>`);
      if (route === '/admin/login' && body) {
        if (!limit(clientAddress(req, trustedProxies))) return login(429, 'محاولات كثيرة. جرّب بعد 15 دقيقة.');
        if (!timingSafeEqual(digest(body.get('password') || ''), digest(password))) return login(401, 'كلمة المرور غير صحيحة.');
        for (const [id, item] of sessions) if (item.expires <= now()) sessions.delete(id);
        const token = randomBytes(32).toString('base64url');
        sessions.set(digest(token).toString('hex'), { csrf: randomBytes(24).toString('base64url'), expires: now() + SESSION_MS });
        return redirect('/admin', cookie(token, SESSION_MS / 1000));
      }
      if (!session) return req.method === 'GET' && route !== '/admin' && route !== '/admin/login' ? redirect('/admin') : login(route === '/admin' || route === '/admin/login' ? 200 : 401);
      if (body) {
        if (body.get('csrf') !== session.csrf) return page(403, 'مرفوض', '<h1>انتهت صلاحية الصفحة</h1><p>حدّث الصفحة وجرّب مرة أخرى.</p>', session);
        if (route === '/admin/logout') { sessions.delete(key); return redirect('/admin', cookie('', 0)); }
        const [, , action, kind, id] = route.split('/');
        if (action === 'done' && uuid.test(id || '') && forms.setDone(kind, id, body.get('done') === '1')) return redirect(kind === 'partner' ? '/admin/partners' : '/admin/interest');
        return page(404, 'غير موجود', '<h1>الصفحة غير موجودة</h1>', session);
      }
      if (req.method !== 'GET') return page(405, 'غير متاح', '<h1>الطلب غير متاح</h1>', session);
      const toggle = (kind, row) => `<form method="post" action="/admin/done/${kind}/${row.id}"><input type="hidden" name="csrf" value="${session.csrf}"><input type="hidden" name="done" value="${row.done ? 0 : 1}"><button>${row.done ? 'إرجاع كجديد' : 'تم التواصل'}</button></form>`;
      if (route === '/admin' || route === '/admin/login') {
        const rows = sales.db.prepare("SELECT v.id,v.profile,v.updated,(SELECT count(*) FROM messages m WHERE m.visitor_id=v.id) AS total,(SELECT content FROM messages m WHERE m.visitor_id=v.id AND m.role='user' ORDER BY m.id DESC LIMIT 1) AS latest FROM visitors v WHERE EXISTS(SELECT 1 FROM messages m WHERE m.visitor_id=v.id) ORDER BY v.updated DESC LIMIT 200").all();
        return page(200, 'الشات', `<h1>محادثات الشات</h1><p class="muted">بداية حفظ البيانات: ${date(forms.createdAt())}. لو التاريخ ده اتغيّر بعد إعادة نشر السيرفر، يبقى التخزين مش دائم.</p>${table(['آخر نشاط', 'العميل', 'التواصل', 'آخر رسالة', ''], rows.map(row => { const profile = JSON.parse(row.profile); return `<tr><td>${date(row.updated)}</td><td dir="auto">${escape(profile.name || profile.business || 'زائر')}</td><td dir="ltr">${escape(profile.phone || profile.email || '—')}</td><td dir="auto">${escape((row.latest || '').slice(0, 120))}</td><td><a href="/admin/customers/${row.id}">فتح (${row.total})</a></td></tr>`; }), 'لسه مفيش محادثات.')}`, session);
      }
      if (route === '/admin/partners') {
        return page(200, 'الشركاء', `<h1>طلبات الشركاء</h1>${table(['التاريخ', 'رقم الطلب', 'الاسم', 'النظام', 'الحالة'], forms.applications().map(row => `<tr class="${row.done ? 'done' : ''}"><td>${date(row.created)}</td><td><a dir="ltr" href="/admin/partners/${row.id}">${row.reference}</a></td><td dir="auto">${escape(row.fields.fullName)}</td><td dir="auto">${escape(row.fields.systemName)}</td><td>${toggle('partner', row)}</td></tr>`), 'لسه مفيش طلبات شركاء.')}`, session);
      }
      if (route === '/admin/interest') {
        return page(200, 'الاهتمام', `<h1>المهتمون بالمنتجات</h1>${table(['التاريخ', 'البريد', 'الحل المطلوب', 'الحالة'], forms.interests().map(row => `<tr class="${row.done ? 'done' : ''}"><td>${date(row.created)}</td><td dir="ltr">${escape(row.email)}</td><td>${escape(translate(`home.lab.${row.choice}`, 'ar'))}</td><td>${toggle('interest', row)}</td></tr>`), 'لسه مفيش تسجيلات اهتمام.')}`, session);
      }
      if (route === '/admin/backup') {
        // VACUUM INTO writes one consistent file while the server keeps working.
        const folder = fs.mkdtempSync(path.join(dataDir || os.tmpdir(), 'backup-')), file = path.join(folder, 'ilogik.sqlite');
        try { sales.db.prepare('VACUUM INTO ?').run(file); return download(`ilogik-backup-${new Date(now()).toISOString().slice(0, 10)}.sqlite`, 'application/vnd.sqlite3', fs.readFileSync(file)); }
        finally { fs.rmSync(folder, { recursive: true, force: true }); }
      }
      const [, , section, id] = route.split('/');
      if (uuid.test(id || '')) {
        if (section === 'files') { const file = forms.file(id); if (file) return download(file.name, file.mime, Buffer.from(file.content)); }
        if (section === 'partners') {
          const row = forms.application(id);
          if (row) {
            const values = Object.fromEntries(Object.entries(row.fields).map(([name, value]) => [name, choiceKeys[name] ? translate(`partner.form.${choiceKeys[name]}.${value}`, 'ar') : value]));
            return page(200, row.reference, `<h1 dir="ltr">${row.reference}</h1><p class="muted">${date(row.created)}</p>${details(partnerLabels, values)}<h2>الملفات</h2>${row.files.length ? `<ul>${row.files.map(file => `<li><a dir="auto" href="/admin/files/${file.id}">${escape(file.name)}</a> <span dir="ltr">${(file.size / 1048576).toFixed(1)} MB</span></li>`).join('')}</ul>` : '<p class="muted">من غير ملفات.</p>'}${toggle('partner', row)}`, session);
          }
        }
        if (section === 'customers') {
          const visitor = sales.db.prepare('SELECT id,profile FROM visitors WHERE id=?').get(id);
          if (visitor) {
            const messages = sales.db.prepare('SELECT role,content,created FROM messages WHERE visitor_id=? ORDER BY id DESC LIMIT 400').all(id).reverse();
            return page(200, 'محادثة', `<h1>بيانات العميل</h1>${details(profileLabels, JSON.parse(visitor.profile)) }<h2>المحادثة</h2>${messages.map(message => `<div class="message ${message.role === 'user' ? 'user' : ''}" dir="auto"><small class="muted">${message.role === 'user' ? 'العميل' : 'المساعد'} · ${date(message.created)}</small><br>${escape(message.content)}</div>`).join('')}`, session);
          }
        }
      }
      return page(404, 'غير موجود', '<h1>الصفحة غير موجودة</h1>', session);
    } catch (error) {
      if (!error.status) console.error('admin_failed', error.code || error.name);
      if (!res.headersSent) page(error.status || 500, 'خطأ', '<h1>حصل خطأ</h1><p>جرّب مرة أخرى.</p>');
    }
  };
}
