import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createBackend } from './backend.mjs';
import { assistantSettings } from './assistant-settings.mjs';
import { parseOrigins } from './request.mjs';

const env = process.env;
const dataDir = path.resolve(env.DATA_DIR || '/data');
fs.mkdirSync(dataDir, { recursive: true });

// A mounted volume is often owned by root. Take ownership once, then run without root rights.
if (process.getuid?.() === 0 && env.RUN_AS_ROOT !== 'true') {
  try {
    const uid = 1000, gid = 1000;
    fs.chownSync(dataDir, uid, gid);
    for (const name of fs.readdirSync(dataDir)) if (name.startsWith('sales.sqlite')) fs.chownSync(path.join(dataDir, name), uid, gid);
    process.setgroups([gid]); process.setgid(gid); process.setuid(uid);
  } catch (error) { console.warn('Continuing without changing user:', error.code); }
}

const allowedOrigins = parseOrigins(env.ALLOWED_ORIGINS || 'https://ilogik.net https://www.ilogik.net https://ai-logika.web.app https://ai-logika.firebaseapp.com');
const settings = assistantSettings(env);
const adminPassword = env.ADMIN_PASSWORD || '';
const handler = createBackend({ dataDir, assistant: settings, allowedOrigins, trustedProxies: Number(env.TRUSTED_PROXIES ?? 1), adminPassword });
const server = http.createServer(handler);
server.requestTimeout = 120_000;
server.listen(Number(env.PORT) || 8080, '0.0.0.0', () => {
  console.log(`ILogik server is listening on ${server.address().port}`);
  if (!settings.apiKey) console.warn('GROQ_API_KEY is missing: the assistant cannot reply yet.');
  if (adminPassword.length < 12) console.warn('ADMIN_PASSWORD needs at least 12 characters: the admin page is disabled.');
});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(() => { handler.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 8000).unref();
});
