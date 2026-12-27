import path from 'node:path';
import { createSalesHandler } from './sales-api.mjs';
import { SalesStore } from './sales-store.mjs';
import { FormsStore } from './forms-store.mjs';
import { createFormsHandler } from './forms-api.mjs';
import { createAdminHandler } from './admin.mjs';
import { deploymentSalesConfig } from './sales-policy.mjs';

const allowedHeaders = 'Authorization, Content-Type, X-ILOGIC-CSRF, X-Order-ID';

// The deployed service: assistant, website forms and the private follow-up page.
export function createBackend({ dataDir, assistant = {}, allowedOrigins = [], trustedProxies = 0, adminPassword = '', secureCookies = true, getConfig = deploymentSalesConfig, limits = {}, now } = {}) {
  const sales = new SalesStore(dataDir ? path.join(dataDir, 'sales.sqlite') : ':memory:', { now });
  const forms = new FormsStore(sales.db, { now });
  const common = { allowedOrigins, trustedProxies, now };
  const handlers = [
    createSalesHandler({ ...assistant, ...limits, allowedOrigins, trustedProxies, store: sales, getConfig, environment: 'production' }),
    createFormsHandler({ ...common, ...limits, getStore: () => forms }),
    createAdminHandler({ sales, forms, dataDir, password: adminPassword, trustedProxies, secureCookies, now }),
  ];
  const handler = (req, res) => {
    const route = req.url.split('?')[0], origin = req.headers.origin;
    if (route.startsWith('/api/')) {
      res.setHeader('Vary', 'Origin');
      if (allowedOrigins.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, allowedOrigins.includes(origin) ? { 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': allowedHeaders, 'Access-Control-Max-Age': '600' } : {});
        return res.end();
      }
    }
    if (route === '/healthz') {
      let ok = true;
      try { sales.db.prepare('SELECT 1').get(); } catch { ok = false; }
      res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok }));
    }
    const run = index => index < handlers.length ? handlers[index](req, res, () => run(index + 1)) : (res.writeHead(404, { 'Content-Type': 'application/json' }), res.end('{"error":"not_found"}'));
    return run(0);
  };
  handler.close = () => sales.close();
  handler.stores = { sales, forms };
  return handler;
}
