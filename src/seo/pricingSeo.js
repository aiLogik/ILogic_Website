import ar from '../i18n/pricing.ar.json' with { type: 'json' };
import en from '../i18n/pricing.en.json' with { type: 'json' };
import { buildHomeMetadata, PRODUCTION_URL } from './homeSeo.js';

export function buildPricingMetadata(language = 'ar', options = {}) {
  const metadata = buildHomeMetadata(language, options), copy = language === 'en' ? en : ar;
  metadata.title = copy['pricing.meta.title'];
  metadata.description = copy['pricing.meta.description'];
  metadata.alternateBase = `${PRODUCTION_URL}pricing`;
  metadata.canonical = metadata.alternateBase + (language === 'en' ? '?lang=en' : '');
  metadata.alternateLocale = language === 'en' ? 'ar_EG' : 'en_US';
  metadata.schema['@graph'] = [metadata.schema['@graph'][0], {
    '@type': 'WebPage', '@id': `${metadata.canonical}#webpage`, url: metadata.canonical,
    name: metadata.title, description: metadata.description, inLanguage: language,
  }];
  return metadata;
}
