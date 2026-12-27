import ar from '../src/i18n/pricing.ar.json' with { type: 'json' };
import en from '../src/i18n/pricing.en.json' with { type: 'json' };
import { publicWebBuilder } from './web-builder.mjs';

export const pricingCopy = { ar, en };
export const clientPackageId = p => p.publicId || p.id.replace(/^test-/i, '');
export const resolvePackageId = (value, config) => config.packages.find(p => clientPackageId(p) === value || p.id === value)?.id;

// An explicit allowlist: private negotiation rules and pending policies never leave the server.
export function publicPricing(config, language = 'ar') {
  const copy = pricingCopy[language];
  return {
    demoMode: !!config.placeholder,
    services: (config.pricingServices || ['web', 'store']).map(id => ({ id, name: copy[`pricing.service.${id}`] })),
    webBuilder: publicWebBuilder(config, copy),
    packages: config.packages.filter(p => p.enabled && p.pricingPage).sort((a,b)=>(a.pricingOrder||0)-(b.pricingOrder||0)).map(p => {
      const key = `pricing.${p.contentKey}`;
      return {
        id: clientPackageId(p), service: p.service, billingType: p.billingType || 'one_time', pricingType: p.pricingType || 'fixed', name: copy[`${key}.name`], tagline: copy[`${key}.tagline`],
        audience: copy[`${key}.audience`], summary: copy[`${key}.summary`],
        includes: copy[`${key}.includes`], excludes: copy[`${key}.excludes`], steps: copy[`${key}.steps`],
        priceMinor: p.priceMinor, currency: p.currency,
        depositPercent: config.depositPercent, ...(p.pricingType === 'starting_from' ? {} : {depositMinor: Math.ceil(p.priceMinor * config.depositPercent / 100)}),
        emphasized: p.pricingEmphasis === true,
      };
    }),
  };
}

// Keep database identifiers internal, including those embedded in cached chat metadata.
export function clientSalesPayload(value, config) {
  if (Array.isArray(value)) return value.map(item => clientSalesPayload(item, config));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clientSalesPayload(item, config)]));
  if (typeof value === 'string') {
    const pkg = config.packages.find(p => p.id === value);
    if (pkg) return clientPackageId(pkg);
    const offer = config.offers.find(o => o.id === value);
    if (offer) return offer.id.replace(/^test-/i, '');
  }
  return value;
}
