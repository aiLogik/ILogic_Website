import { fileURLToPath } from 'node:url';
import { createSalesHandler } from './sales-api.mjs';
import { createFormsHandler } from './forms-api.mjs';
import { FormsStore } from './forms-store.mjs';
import { SalesStore } from './sales-store.mjs';
import { assistantSettings } from './assistant-settings.mjs';

export { assistantSettings };

export function projectAssistant(env) {
  const handler = createSalesHandler({...assistantSettings(env),environment:env.NODE_ENV||process.env.NODE_ENV||'development'});
  let formsDatabase, forms;
  const formsHandler = createFormsHandler({ getStore: () => {
    if (!forms) { formsDatabase = new SalesStore(fileURLToPath(new URL('../.data/assistant/forms-dev.sqlite', import.meta.url))); forms = new FormsStore(formsDatabase.db); }
    return forms;
  } });
  const attach = server => {
    handler.assertReady();server.middlewares.use(handler);server.middlewares.use(formsHandler);
    server.httpServer?.once('close',()=>{handler.close();formsDatabase?.close();formsDatabase=forms=null;});
  };
  return { name: 'ilogic-project-assistant', configureServer: attach, configurePreviewServer: attach };
}
