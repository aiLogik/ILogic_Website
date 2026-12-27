// Shared request helpers: client address behind a proxy, allowed origins and sliding limits.
export function clientAddress(req, trustedProxies = 0) {
  if (trustedProxies > 0) {
    // Proxies append to the header, so only the last entries were written by infrastructure we trust.
    const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(part => part.trim()).filter(Boolean);
    const address = chain.at(-trustedProxies) || chain[0];
    if (address) return address.slice(0, 64);
  }
  return req.socket?.remoteAddress || 'local';
}

export function parseOrigins(value = '') {
  return [...new Set(String(value).split(/[\s,]+/).filter(Boolean).map(item => new URL(item).origin))];
}

// 'same' for the page served by this host, 'allowed' for a configured website, otherwise ''.
export function originKind(req, allowedOrigins = []) {
  const origin = req.headers.origin;
  if (!origin) return 'none';
  if (allowedOrigins.includes(origin)) return 'allowed';
  try { return new URL(origin).host === req.headers.host ? 'same' : ''; } catch { return ''; }
}

export function createLimiter({ max, windowMs, total = Infinity, now = Date.now }) {
  let entries = new Map(), count = 0, start = now();
  return key => {
    if (now() - start >= windowMs) { entries = new Map(); count = 0; start = now(); }
    const used = entries.get(key) || 0;
    if (used >= max || count >= total) return false;
    entries.set(key, used + 1); count++;
    return true;
  };
}

export async function readBody(req, max) {
  const tooLarge = () => Object.assign(new Error('request_too_large'), { code: 'request_too_large', status: 413 });
  if (Number(req.headers['content-length']) > max) throw tooLarge();
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > max) throw tooLarge(); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
