import { emptyPartnerForm, formSteps, normalizeWhatsApp, validatePartnerFiles, validatePartnerStep } from '../src/data/partnerForm.js';
import { validateLabInterest } from '../src/data/homeContent.js';
import { clientAddress, createLimiter, originKind, readBody } from './request.mjs';

const MB = 1024 * 1024;
class FormError extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status; } }

// The declared type alone is not trusted: stored files must start like the format they claim.
const signatures = {
  'application/pdf': bytes => bytes.subarray(0, 1024).includes('%PDF-'),
  'image/png': bytes => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  'image/jpeg': bytes => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
};

async function partnerSubmission(req) {
  const type = req.headers['content-type'] || '';
  if (!/^multipart\/form-data;/i.test(type)) throw new FormError('invalid_request', 415);
  const body = await readBody(req, 31 * MB);
  let form;
  try { form = await new Response(body, { headers: { 'Content-Type': type } }).formData(); } catch { throw new FormError('invalid_request'); }
  if (form.get('company_website')) throw new FormError('invalid_request');
  let input;
  try { input = JSON.parse(form.get('application')); } catch { throw new FormError('invalid_request'); }
  if (!input || typeof input !== 'object') throw new FormError('invalid_request');
  const fields = {};
  for (const [key, empty] of Object.entries(emptyPartnerForm)) {
    if (typeof input[key] !== typeof empty) throw new FormError('invalid_request');
    fields[key] = typeof empty === 'string' ? input[key].trim() : input[key];
    if (typeof empty === 'string' && fields[key].length > (key === 'demoUrl' ? 2048 : 800)) throw new FormError('invalid_fields', 422);
  }
  fields.whatsapp = normalizeWhatsApp(fields.whatsapp);
  if (formSteps.some((_, step) => Object.keys(validatePartnerStep(fields, step)).length)) throw new FormError('invalid_fields', 422);
  const uploads = form.getAll('files');
  if (uploads.some(file => typeof file === 'string') || validatePartnerFiles(uploads)) throw new FormError('invalid_files', 422);
  const files = await Promise.all(uploads.map(async file => ({ name: file.name.replace(/[\p{Cc}/\\]/gu, '_').slice(-150), mime: file.type, content: Buffer.from(await file.arrayBuffer()) })));
  if (files.some(file => !signatures[file.mime](file.content))) throw new FormError('invalid_files', 422);
  return { fields, files, language: form.get('language') === 'en' ? 'en' : 'ar' };
}

export function createFormsHandler({ getStore, allowedOrigins = [], trustedProxies = 0, maxStoredBytes = 500 * MB, maxPerWindow = 6, now } = {}) {
  const limit = createLimiter({ max: maxPerWindow, windowMs: 10 * 60_000, total: 60, now });
  let uploading = 0;
  return async (req, res, next) => {
    const route = req.url?.split('?')[0];
    if (!['/api/partners', '/api/interest'].includes(route)) return next?.();
    const send = (status, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method !== 'POST') throw new FormError('method_not_allowed', 405);
      if (!['same', 'allowed'].includes(originKind(req, allowedOrigins))) throw new FormError('forbidden', 403);
      if (!limit(clientAddress(req, trustedProxies))) throw new FormError('rate_limit', 429);
      if (route === '/api/interest') {
        let body;
        try { body = JSON.parse((await readBody(req, 4096)).toString('utf8')); } catch (error) { throw error.status ? error : new FormError('invalid_request'); }
        if (!body || typeof body.choice !== 'string' || typeof body.email !== 'string' || body.website !== undefined && typeof body.website !== 'string') throw new FormError('invalid_request');
        const errors = validateLabInterest(body);
        if (errors.blocked || errors.choice || errors.email) throw new FormError('invalid_fields', 422);
        getStore().addInterest(body.email.trim().toLowerCase(), body.choice, body.language === 'en' ? 'en' : 'ar');
        return send(200, { received: true });
      }
      // Uploads are held in memory while they are checked, so only a few run together.
      if (uploading >= 2) throw new FormError('busy', 503);
      uploading++;
      try {
        const { fields, files, language } = await partnerSubmission(req), store = getStore();
        if (files.length && store.storedBytes() + files.reduce((sum, file) => sum + file.content.length, 0) > maxStoredBytes) throw new FormError('storage_full', 507);
        return send(200, { referenceCode: store.addApplication(fields, files, language) });
      } finally { uploading--; }
    } catch (error) {
      if (!error.status) console.error('form_failed', error.code || error.name);
      send(error.status || 503, { error: error.status ? error.code : 'unavailable' });
      if (!req.complete) req.resume();
    }
  };
}
