import { createSalesHandler } from './sales-api.mjs';
import { normalizeProviderKeys } from './provider-keys.mjs';

export function assistantSettings(env) {
  const apiKeys = normalizeProviderKeys(env.GROQ_API_KEY, env.GROQ_API_KEYS);
  const provider = env.ASSISTANT_PROVIDER || (apiKeys.length ? 'groq' : 'openai');
  return provider === 'groq'
    ? { provider, apiKey: apiKeys[0], apiKeys, model: env.GROQ_MODEL || 'openai/gpt-oss-120b' }
    : { provider, apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-6-luna' };
}

export function projectAssistant(env) {
  const handler = createSalesHandler({...assistantSettings(env),environment:env.NODE_ENV||process.env.NODE_ENV||'development'});
  return {
    name: 'ilogic-project-assistant',
    configureServer(server) { handler.assertReady();server.middlewares.use(handler); server.httpServer?.once('close',handler.close); },
    configurePreviewServer(server) { handler.assertReady();server.middlewares.use(handler); server.httpServer?.once('close',handler.close); },
  };
}
