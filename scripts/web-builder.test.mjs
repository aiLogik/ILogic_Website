import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadSalesConfig, validateSalesConfig, customerPackageName } from '../server/sales-policy.mjs';
import { calculateWebEstimate, builderQuantityKeys } from '../server/web-builder.mjs';
import { publicPricing, pricingCopy } from '../server/pricing.mjs';
import { SalesStore } from '../server/sales-store.mjs';
import { createSalesHandler } from '../server/sales-api.mjs';
import { flowTestCopy } from './fixtures/sales.mjs';

const config = () => loadSalesConfig({ environment: 'test' });
const select = (quantities = {}, booking = 'none') => ({ quantities, booking });
const noSecrets = value => assert.doesNotMatch(JSON.stringify(value), /\bTEST\b|test-|minimumPriceMinor|maxDiscountPercent|pendingPolicies|renewalEgpCalculation|0000000000/i);

test('current web catalog has one fixed foundation, keeps retired packages and prevents any cheaper web sale', () => {
  const c = config(), enabled = c.packages.filter(p => p.service === 'web' && p.enabled);
  assert.equal(enabled.length, 1);
  assert.equal(enabled[0].id, c.webBuilder.basePackageId);
  assert.equal(enabled[0].priceMinor, 1_200_000);
  assert.equal(enabled[0].minimumPriceMinor, enabled[0].priceMinor);
  assert.equal(c.packages.find(p => p.id === 'test-landing').active, false);
  assert.deepEqual(c.webBuilder.included, { pages: 5, languages: 1, dynamicSections: 0, blog: 0, legalPages: 0, migration: 0 });
  const db = new SalesStore(':memory:'), s = db.createSession();
  try { for (const p of c.packages.filter(p => p.service === 'web' && !p.enabled)) assert.throws(() => db.quote(s.visitor_id, p.id, c), { code: 'package_unavailable' }); }
  finally { db.close(); }
  assert.throws(() => loadSalesConfig({ environment: 'production' }), { code: 'placeholder_config_in_production' });
});

test('reference estimate is 20,500 EGP with a 5,125 EGP deposit, calculated entirely on the server', () => {
  const estimate = calculateWebEstimate(config(), select({ languages: 2, dynamicSections: 2, blog: 1 }));
  assert.equal(estimate.totalMinor, 2_050_000);
  assert.equal(estimate.depositMinor, 512_500);
  assert.equal(estimate.depositPercent, 25);
  assert.equal(estimate.basePriceMinor, 1_200_000);
  assert.equal(estimate.annualSubscription.priceMinor, 8000);
  assert.equal(estimate.annualSubscription.currency, 'USD');
  assert.equal(estimate.annualSubscription.startsInYear, 2);
  noSecrets(estimate);
});

test('minimum selection adds nothing, extra pages and language allowances are charged only above the included amount', () => {
  const c = config(), base = calculateWebEstimate(c, select());
  assert.equal(base.totalMinor, 1_200_000); assert.equal(base.depositMinor, 300_000);
  assert(base.lines.every(line => line.additionalQuantity === 0 && line.totalMinor === 0));
  const extra = calculateWebEstimate(c, select({ pages: 7, languages: 2 }));
  assert.equal(extra.totalMinor, 1_610_000);
  assert.deepEqual(extra.lines.find(line => line.id === 'pages'), { id: 'pages', quantity: 7, included: 5, additionalQuantity: 2, unitPriceMinor: 80_000, totalMinor: 160_000 });
  c.webBuilder.included.languages = 2; c.webBuilder.limits.languages.min = 2;
  assert.equal(calculateWebEstimate(c, select({ languages: 2 })).totalMinor, 1_200_000);
});

test('every quantity enforces integer type, minimum and maximum including crafted null, arrays and unsafe values', () => {
  const c = config();
  for (const key of builderQuantityKeys) {
    const { min, max } = c.webBuilder.limits[key];
    for (const value of [min - 1, max + 1, 1.5, '2', null, true, [], {}, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
      assert.throws(() => calculateWebEstimate(c, select({ [key]: value })), { code: 'invalid_builder_quantity' }, `${key}=${JSON.stringify(value)}`);
    }
    assert.doesNotThrow(() => calculateWebEstimate(c, select({ [key]: max })));
  }
  for (const body of [null, [], {}, { quantities: [] }, { quantities: { unexpected: 1 } }, { quantities: { __proto__: null, constructor: 1 } }]) assert.throws(() => calculateWebEstimate(c, body), { code: 'invalid_builder_selection' });
  for (const value of ['', 'automatic', null, {}, '<script>']) assert.throws(() => calculateWebEstimate(c, select({}, value)), { code: 'invalid_builder_booking' });
});

test('all priced add-ons use central rates and browser-supplied prices, totals and deposits are ignored', () => {
  const c = config();
  const body = { ...select({ pages: 6, languages: 2, dynamicSections: 1, blog: 1, legalPages: 1, migration: 1 }, 'request'), priceMinor: 1, totalMinor: 1, depositMinor: 1, discountPercent: 100, addons: { languages: { priceMinor: 0 } } };
  assert.equal(calculateWebEstimate(c, body).totalMinor, 2_560_000);
  c.webBuilder.addons.languages.priceMinor = 333_333;
  const changed = calculateWebEstimate(c, body);
  assert.equal(changed.totalMinor, 2_643_333); assert.equal(changed.depositMinor, 660_834);
});

test('full booking is unpriced and changes neither the known implementation total nor its deposit', () => {
  const c = config(), none = calculateWebEstimate(c, select()), full = calculateWebEstimate(c, select({}, 'full'));
  assert.equal(full.totalMinor, none.totalMinor); assert.equal(full.depositMinor, none.depositMinor);
  assert.equal(full.consultationRequired, true); assert.deepEqual(full.unpricedItems, ['fullBooking']);
  assert(!full.lines.some(line => /full/i.test(line.id)));
  const request = calculateWebEstimate(c, select({}, 'request'));
  assert.equal(request.totalMinor, 1_450_000); assert.equal(request.depositMinor, 362_500);
});

test('annual subscription never enters implementation money; first-year setting changes only the renewal start year', () => {
  const c = config(), original = calculateWebEstimate(c, select());
  c.webBuilder.firstYearIncluded = false; c.webBuilder.annualSubscription.priceMinor = 12_000;
  const changed = calculateWebEstimate(c, select());
  assert.equal(changed.totalMinor, original.totalMinor); assert.equal(changed.depositMinor, original.depositMinor);
  assert.equal(changed.annualSubscription.startsInYear, 1); assert.equal(changed.annualSubscription.firstYearIncluded, false);
  assert.equal(changed.annualSubscription.domainClientOwned, true); assert.equal(changed.annualSubscription.emailBoxes, 5);
});

test('invalid server configuration fails closed, including limits, private/public IDs and unvalidated security promises', () => {
  for (const mutate of [c => { c.webBuilder.included.pages = 4; c.webBuilder.limits.pages.min = 4; }, c => { c.webBuilder.addons.pages.priceMinor = -1; }, c => { c.webBuilder.limits.languages.max = 1000; }, c => { c.webBuilder.firstYearIncluded = 'true'; }, c => { c.webBuilder.securityIncluded = ['unverified promise']; }, c => { c.packages[0].enabled = true; }, c => { c.packages[1].publicId = 'test-business'; }, c => { c.packages[1].publicId = c.packages[0].publicId; }]) {
    const c = config(); mutate(c); assert.throws(() => validateSalesConfig(c), { code: 'invalid_sales_config' });
  }
});

test('public bilingual content excludes private policies, internal identifiers and unsupported security claims', () => {
  const c = config(); c.webBuilder.pendingPolicies.renewalEgpCalculation = 'PRIVATE POLICY';
  assert.deepEqual(Object.keys(pricingCopy.ar).sort(), Object.keys(pricingCopy.en).sort());
  for (const language of ['ar', 'en']) {
    const value = publicPricing(c, language); noSecrets(value); assert(!JSON.stringify(value).includes('PRIVATE POLICY'));
    assert.deepEqual(value.webBuilder.securityIncluded, []);
    assert.equal(value.webBuilder.base.name, customerPackageName(c.packages.find(p => p.id === c.webBuilder.basePackageId), language));
    assert.equal(value.webBuilder.base.priceMinor, 1_200_000);
    assert.equal(value.webBuilder.content['builder.language'], language);
    assert(value.webBuilder.content['builder.base.ownership'].includes('ILogik'));
  }
});

test('six services expose the builder plus three ordered packages each, with monthly and unpriced scope rules', () => {
  const c=config(),publicCatalog=publicPricing(c,'en'),db=new SalesStore(':memory:'),session=db.createSession();
  try {
    assert.deepEqual(publicCatalog.services.map(item=>item.id),['web','store','seo','systems','automation','security']);
    for(const service of ['store','seo','systems','automation','security']){
      const packages=publicCatalog.packages.filter(p=>p.service===service);assert.equal(packages.length,3);
      assert.equal(packages[1].emphasized,true);assert.equal(packages.filter(p=>p.emphasized).length,1);
      for(const p of packages){
        if(p.pricingType==='starting_from'){
          assert.equal(p.depositMinor,undefined);
          assert.throws(()=>db.quote(session.visitor_id,c.packages.find(item=>item.publicId===p.id).id,c),{code:'scope_required'});
        }else assert.equal(p.depositMinor,Math.ceil(p.priceMinor/4));
      }
    }
    assert(publicCatalog.packages.filter(p=>p.service==='seo').every(p=>p.billingType==='monthly'));
    assert.equal(publicCatalog.packages.find(p=>p.id==='sec-monthly').billingType,'monthly');
    assert.deepEqual(publicCatalog.packages.filter(p=>p.service==='store').map(p=>p.priceMinor),[1500000,2500000,3500000]);
    noSecrets(publicCatalog);
  }finally{db.close();}
});

async function withApi(run, options = {}) {
  const store = new SalesStore(':memory:'), c = config();
  const handler = createSalesHandler({ store, getConfig: () => c, environment: 'test', generate: async input => flowTestCopy(input), ...options });
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}/api/project-assistant`;
  const response = await fetch(`${root}/session`), cookie = response.headers.get('set-cookie').split(';')[0], session = await response.json();
  const post = (route, body, headers = {}) => fetch(root + route, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-ILOGIC-CSRF': session.csrf, ...headers }, body: JSON.stringify(body) });
  try { await run({ root, store, post, cookie, session }); }
  finally { await new Promise(resolve => server.close(resolve)); store.close(); }
}

test('real HTTP estimates enforce session, CSRF, origin, size, language and rate caps without a model call or order', async () => {
  let calls = 0;
  await withApi(async ({ root, store, post, session }) => {
    noSecrets(session);
    for (const language of ['ar', 'en']) {
      const response = await fetch(`${root}/packages?lang=${language}`); assert.equal(response.status, 200);
      assert.equal(response.headers.get('set-cookie'), null); noSecrets(await response.json());
    }
    assert.equal((await fetch(`${root}/estimate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(select()) })).status, 401);
    assert.equal((await post('/estimate', select(), { 'X-ILOGIC-CSRF': 'wrong' })).status, 403);
    assert.equal((await post('/estimate', select(), { Origin: 'https://other.example' })).status, 403);
    assert.equal((await post('/estimate', { ...select(), extra: 'x'.repeat(9000) })).status, 413);
    const response = await post('/estimate', select({ languages: 2, dynamicSections: 2, blog: 1 }));
    assert.equal(response.status, 200); assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const estimate = await response.json(); assert.equal(estimate.totalMinor, 2_050_000); noSecrets(estimate);
    assert.equal((await post('/estimate', select({}, 'full'))).status, 200);
    assert.equal((await post('/estimate', select())).status, 429);
    assert.equal(calls, 0);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM quotes').get().n, 0);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM orders').get().n, 0);
  }, { maxEstimatesPerMinute: 2, generate: async () => { calls++; throw new Error('unexpected model call'); } });
});

test('current chat uses the same base amount and name and still waits for natural approval before payment', async () => {
  await withApi(async ({ post }) => {
    const message = text => post('', { language: 'ar', message: text, requestId: crypto.randomUUID() });
    const offered = await message('عندي شركة خدمات وعايز موقع تعريفي'); assert.equal(offered.status, 200);
    const quote = await offered.json(); noSecrets(quote);
    assert.equal(quote.sales.quote.amountMinor, 1_200_000); assert.equal(quote.sales.quote.depositMinor, 300_000);
    assert(quote.message.includes('12,000')); assert(quote.message.includes(pricingCopy.ar['pricing.business.name']));
    assert.equal(quote.sales.order, null);
    const accepted = await message('موافق'); assert.equal(accepted.status, 200);
    const order = await accepted.json(); assert.equal(order.sales.order.depositMinor, 300_000);
    assert(order.message.length < 250); assert.equal(order.sales.order.status, 'awaiting_transfer');
  });
});
