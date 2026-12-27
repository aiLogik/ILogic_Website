import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPricingMetadata } from '../src/seo/pricingSeo.js';
import { renderSeoHead, PRODUCTION_URL } from '../src/seo/homeSeo.js';
import { translate, localizedDestination } from '../src/i18n/locale.js';
import { menuItems, navigationCurrent } from '../src/data/navigation.js';
import { pricingPagePublished, pricingPageAvailable } from '../src/data/siteFeatures.js';
import { fillCopy, formatPrice } from '../src/data/pricing.js';
import ar from '../src/i18n/pricing.ar.json' with { type: 'json' };
import en from '../src/i18n/pricing.en.json' with { type: 'json' };

test('pricing copy is complete in both central languages and every template has matching fields',()=>{
  assert.deepEqual(Object.keys(ar).sort(),Object.keys(en).sort());
  for(const key of Object.keys(ar)){
    assert.deepEqual(translate(key,'ar'),ar[key]);assert.deepEqual(translate(key,'en'),en[key]);
    if(typeof ar[key]==='string')assert.deepEqual([...ar[key].matchAll(/\{\w+\}/g)].map(m=>m[0]).sort(),[...en[key].matchAll(/\{\w+\}/g)].map(m=>m[0]).sort(),key);
  }
  assert.doesNotMatch(JSON.stringify({ar,en}),/\bTEST\b|minimumPriceMinor|maxDiscountPercent|10GB|90 يوم|90.day|الأكثر طلبًا/);
});
test('unfinished pricing stays unpublished while its navigation and language helpers remain ready',()=>{
  assert.equal(pricingPagePublished,false);
  assert.equal(pricingPageAvailable,false);
  assert(!menuItems.some(item=>item.link==='/pricing'));
  const item={title:'pricing.nav',link:'/pricing'};
  assert.equal(navigationCurrent('/pricing/',item),'page');
  assert.equal(localizedDestination('/pricing?service=security','en'),'/pricing?service=security&lang=en');
});
test('pricing metadata and sharing fields use the page canonical and never publish demo prices as commercial offers',()=>{
  for(const language of ['ar','en']){
    const meta=buildPricingMetadata(language),head=renderSeoHead(meta);
    assert.equal(meta.title,language==='ar'?ar['pricing.meta.title']:en['pricing.meta.title']);
    assert.equal(meta.canonical,PRODUCTION_URL+'pricing'+(language==='en'?'?lang=en':''));
    assert(head.includes(`hreflang="en" href="${PRODUCTION_URL}pricing?lang=en"`));
    assert(head.includes('og:title'));assert(head.includes('twitter:description'));
    assert(!meta.schema['@graph'].some(item=>['FAQPage','Product','Offer'].includes(item['@type'])));
  }
});
test('currency rendering preserves server amounts without rounding fractional deposits to whole pounds',()=>{
  assert(formatPrice(512500,'EGP','en').includes('5,125'));
  assert(formatPrice(660834,'EGP','en').includes('6,608.34'));
  assert.equal(fillCopy('{count} × {price} = {total}',{count:2,price:'800',total:'1,600'}),'2 × 800 = 1,600');
});
