export function normalizeProviderKeys(apiKey, apiKeys = []) {
  const extra = Array.isArray(apiKeys) ? apiKeys : typeof apiKeys === 'string' ? apiKeys.split(/[\s,;]+/) : [];
  return [...new Set([apiKey, ...extra].filter(key => typeof key === 'string').map(key => key.trim()).filter(Boolean))];
}

function durationMs(value) {
  if (!value) return 0;
  const text = value.trim();
  if (!/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/u.test(text)) return 0;
  const units = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const total = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/gu)].reduce((sum, match) => sum + Number(match[1]) * units[match[2]], 0);
  return Number.isFinite(total) ? total : 0;
}

function cooldownMs(headers, now) {
  const retry = headers?.get('retry-after');
  const seconds = retry?.trim() ? Number(retry) : NaN;
  const date = retry && !Number.isFinite(seconds) ? Date.parse(retry) : NaN;
  const waits = [];
  if (Number.isFinite(seconds) && seconds >= 0) waits.push(seconds * 1000);
  else if (Number.isFinite(date)) waits.push(Math.max(0, date - now));
  for (const kind of ['requests', 'tokens']) {
    const reset = durationMs(headers?.get(`x-ratelimit-reset-${kind}`));
    if (headers?.get(`x-ratelimit-remaining-${kind}`)?.trim() === '0' && reset > 0) waits.push(reset);
  }
  const valid = waits.filter(Number.isFinite);
  return valid.length ? Math.max(1000, ...valid) : 60_000;
}

// Private, process-local cooldowns. Keys are never put in errors, logs or browser payloads.
export function createProviderKeyPool(keys, { now = Date.now } = {}) {
  const entries = normalizeProviderKeys(undefined, keys).map(key => ({ key, blockedUntil: 0 }));
  return {
    configured: entries.length > 0,
    next(attempted) {
      const time = now();
      return entries.find(entry => entry.blockedUntil <= time && !attempted.has(entry.key))?.key;
    },
    rateLimited(key, headers) {
      const entry = entries.find(entry => entry.key === key);
      if (!entry) return;
      const time = now();
      entry.blockedUntil = Math.max(entry.blockedUntil, time + cooldownMs(headers, time));
    },
  };
}
