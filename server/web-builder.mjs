// The browser submits quantities and option identifiers only. All money is derived here.
export class BuilderError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

export const builderQuantityKeys = ['pages', 'languages', 'dynamicSections', 'blog', 'legalPages', 'migration'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const annualForCustomer = b => ({
  priceMinor: b.annualSubscription.priceMinor, currency: b.annualSubscription.currency,
  emailBoxes: b.annualSubscription.emailBoxes, domainClientOwned: b.annualSubscription.domainClientOwned,
  firstYearIncluded: b.firstYearIncluded, startsInYear: b.firstYearIncluded ? 2 : 1,
});

export function validateWebBuilder(config) {
  const b = config.webBuilder;
  if (!b) return;
  const bad = () => { throw new BuilderError('invalid_sales_config', 503); };
  const base = config.packages.find(p => p.id === b.basePackageId);
  if (!base || base.service !== 'web' || !base.enabled || base.minimumPriceMinor !== base.priceMinor || base.maxDiscountPercent !== 0 || base.billingType !== 'one_time' || base.pricingType !== 'fixed' || typeof b.enabled !== 'boolean' || typeof b.firstYearIncluded !== 'boolean') bad();
  for (const key of builderQuantityKeys) {
    const addon = b.addons?.[key], range = b.limits?.[key], included = b.included?.[key];
    if (!Number.isSafeInteger(included) || included < 0 || !range || !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max) || range.min !== included || range.max < range.min || range.max > 100 || !addon || !Number.isSafeInteger(addon.priceMinor) || addon.priceMinor <= 0 || addon.priceMinor > 100_000_000) bad();
    if (['blog', 'legalPages', 'migration'].includes(key) && (range.min !== 0 || range.max !== 1)) bad();
  }
  if (b.included.pages < 5 || b.included.languages < 1 || b.included.dynamicSections !== 0 || !Number.isSafeInteger(b.addons?.bookingRequest?.priceMinor) || b.addons.bookingRequest.priceMinor <= 0 || b.addons.bookingRequest.priceMinor > 100_000_000) bad();
  const annual = b.annualSubscription;
  if (!annual || annual.currency !== 'USD' || !Number.isSafeInteger(annual.priceMinor) || annual.priceMinor <= 0 || !Number.isSafeInteger(annual.emailBoxes) || annual.emailBoxes < 1 || annual.emailBoxes > 100 || annual.domainClientOwned !== true) bad();
  // No security promise is published merely because it exists in configuration.
  if (!Array.isArray(b.securityIncluded) || b.securityIncluded.some(item => !isRecord(item) || typeof item.id !== 'string' || typeof item.verified !== 'boolean' || !isRecord(item.evidence) || !['ar', 'en'].every(lang => typeof item.text?.[lang] === 'string'))) bad();
  if (!isRecord(b.pendingPolicies)) bad();
}

export function builderSelection(config, body) {
  const b = config.webBuilder;
  if (!b?.enabled) throw new BuilderError('builder_unavailable', 409);
  if (!isRecord(body) || !isRecord(body.quantities) || Object.keys(body.quantities).some(key => !builderQuantityKeys.includes(key))) throw new BuilderError('invalid_builder_selection');
  const quantities = {};
  for (const key of builderQuantityKeys) {
    const quantity = Object.hasOwn(body.quantities,key) ? body.quantities[key] : b.included[key], range = b.limits[key];
    if (!Number.isSafeInteger(quantity) || quantity < range.min || quantity > range.max) throw new BuilderError('invalid_builder_quantity');
    quantities[key] = quantity;
  }
  const booking = Object.hasOwn(body,'booking') ? body.booking : 'none';
  if (!['none', 'request', 'full'].includes(booking)) throw new BuilderError('invalid_builder_booking');
  return { quantities, booking };
}

export function calculateWebEstimate(config, body) {
  const b = config.webBuilder, selection = builderSelection(config, body);
  const base = config.packages.find(p => p.id === b.basePackageId && p.enabled);
  if (!base) throw new BuilderError('builder_unavailable', 409);
  const lines = builderQuantityKeys.map(id => {
    const quantity = selection.quantities[id], included = b.included[id], additionalQuantity = Math.max(0, quantity - included);
    return { id, quantity, included, additionalQuantity, unitPriceMinor: b.addons[id].priceMinor, totalMinor: additionalQuantity * b.addons[id].priceMinor };
  });
  if (selection.booking === 'request') lines.push({ id: 'bookingRequest', quantity: 1, included: 0, additionalQuantity: 1, unitPriceMinor: b.addons.bookingRequest.priceMinor, totalMinor: b.addons.bookingRequest.priceMinor });
  const totalMinor = base.priceMinor + lines.reduce((sum, line) => sum + line.totalMinor, 0);
  if (!Number.isSafeInteger(totalMinor) || totalMinor > 100_000_000) throw new BuilderError('estimate_too_large');
  return {
    selection, currency: base.currency, basePriceMinor: base.priceMinor, lines, totalMinor,
    depositPercent: config.depositPercent, depositMinor: Math.ceil(totalMinor * config.depositPercent / 100),
    consultationRequired: selection.booking === 'full',
    // Full booking has no price or deposit. Only the independently priced work is counted.
    unpricedItems: selection.booking === 'full' ? ['fullBooking'] : [],
    preliminary: true,
    annualSubscription: annualForCustomer(b),
  };
}

export function publicWebBuilder(config, copy) {
  const b = config.webBuilder;
  if (!b?.enabled) return null;
  const base = config.packages.find(p => p.id === b.basePackageId && p.enabled);
  if (!base) return null;
  return {
    base: { id: base.publicId || base.id.replace(/^test-/i,''), name: copy[`pricing.${base.contentKey}.name`], priceMinor: base.priceMinor, currency: base.currency, included: Object.fromEntries(builderQuantityKeys.map(id=>[id,b.included[id]])) },
    limits: Object.fromEntries(builderQuantityKeys.map(id=>[id,{min:b.limits[id].min,max:b.limits[id].max}])),
    addons: Object.fromEntries([...builderQuantityKeys,'bookingRequest'].map(id => [id, { priceMinor: b.addons[id].priceMinor, label: copy[`builder.addon.${id}.label`], explanation: copy[`builder.addon.${id}.explanation`] }])),
    depositPercent: config.depositPercent,
    firstYearIncluded: b.firstYearIncluded,
    annualSubscription: annualForCustomer(b),
    securityIncluded: b.securityIncluded.filter(item => item.verified && item.evidence.implementation && item.evidence.test).map(item => ({ id: item.id, text: item.text[copy['builder.language']] })),
    // These are central localized content, not operational policies or server settings.
    content: Object.fromEntries(Object.entries(copy).filter(([key]) => key.startsWith('builder.'))),
  };
}
