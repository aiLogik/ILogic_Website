import fs from 'node:fs';

export const services = ['web', 'store', 'systems', 'automation', 'seo', 'security'];
const readJson = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'));
const translations = { ar: readJson('../src/i18n/services.ar.json'), en: readJson('../src/i18n/services.en.json') };

// Add only user-approved offers here. An empty catalog intentionally has no prices.
export function catalogFor(language) {
  const t = translations[language];
  return services.map(id => ({ id, title: t[`services.${id}.title`], features: [0, 1, 2].map(i => t[`services.${id}.tag${i}`]) }));
}
