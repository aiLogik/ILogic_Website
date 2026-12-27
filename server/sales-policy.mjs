import fs from 'node:fs';
import { services } from './assistant-catalog.mjs';
import { pricingCopy } from './pricing.mjs';
import { validateWebBuilder } from './web-builder.mjs';

export class SalesError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
const fail = () => { throw new SalesError('invalid_sales_config', 503); };
export function hasPlaceholders(config){
  return config.placeholder===true||config.payment?.placeholder===true||config.packages.some(p=>p.placeholder===true||Object.values(p.name||{}).some(n=>/^TEST/i.test(n)))||/^TEST/i.test(config.payment?.beneficiary||'')||/^TEST/i.test(config.payment?.bank||'');
}
export function guardSalesEnvironment(config,environment=process.env.NODE_ENV||'development'){
  if(hasPlaceholders(config)&&(!['development','test'].includes(environment)||process.env.NODE_ENV==='production'))throw new SalesError('placeholder_config_in_production',503);
  return config;
}
const readSalesConfig=()=>validateSalesConfig(JSON.parse(fs.readFileSync(new URL('./sales-config.json', import.meta.url), 'utf8')));
export function loadSalesConfig({environment=process.env.NODE_ENV||'development'}={}) {
  return guardSalesEnvironment(readSalesConfig(),environment);
}
// Until real packages and bank details replace the placeholders, the public assistant only
// understands the need and collects contact details. It cannot show a price or open an order.
export function leadOnlyConfig(){
  return {leadOnly:true,packages:[],offers:[],pricingServices:[],depositPercent:25,payment:{enabled:false,beneficiary:'',bank:'',account:'',instructions:{ar:'',en:''}}};
}
let deployed;
export function deploymentSalesConfig(){
  if(!deployed){const config=readSalesConfig();deployed=hasPlaceholders(config)?leadOnlyConfig():config;}
  return deployed;
}
export function validateSalesConfig(config) {
  if (!config || !Array.isArray(config.packages) || !Array.isArray(config.offers) || config.depositPercent !== 25 || !config.payment) fail();
  const ids = new Set();
  const publicIds = new Set();
  for (const p of config.packages) {
    if (!p || !/^[a-z0-9-]{1,60}$/.test(p.id) || ids.has(p.id) || !services.includes(p.service) || !['EGP','USD','SAR','AED','EUR'].includes(p.currency) || !Number.isSafeInteger(p.priceMinor) || p.priceMinor <= 0 || p.priceMinor > 100_000_000 || !Number.isSafeInteger(p.minimumPriceMinor) || p.minimumPriceMinor <= 0 || p.minimumPriceMinor > p.priceMinor || !Number.isInteger(p.maxDiscountPercent) || p.maxDiscountPercent < 0 || p.maxDiscountPercent > 80 || typeof p.enabled !== 'boolean') fail();
    for (const lang of ['ar','en']) if (typeof p.name?.[lang]!=='string' || !p.name[lang].trim() || p.name[lang].length>100 || !Array.isArray(p.features?.[lang]) || !p.features[lang].length || p.features[lang].length > 6 || p.features[lang].some(f => typeof f !== 'string' || !f.trim() || f.length > 160)) fail();
    if(p.placeholder!==undefined&&typeof p.placeholder!=='boolean'||p.placeholder===true&&['ar','en'].some(lang=>!p.name[lang].startsWith('TEST')))fail();
    const publicId=p.publicId||p.id.replace(/^test-/i,'');
    if(!/^[a-z0-9-]{1,60}$/.test(publicId)||/^test(?:-|$)/i.test(publicId)||publicIds.has(publicId))fail();
    publicIds.add(publicId);
    if(p.pricingPage){
      for(const language of ['ar','en']){
        const copy=pricingCopy[language],key=`pricing.${p.contentKey}`;
        if(['name','tagline','audience'].some(field=>typeof copy[`${key}.${field}`]!=='string')||['summary','includes','excludes','steps'].some(field=>!Array.isArray(copy[`${key}.${field}`])||!copy[`${key}.${field}`].length))fail();
      }
    }
    if(p.billingType!==undefined&&!['one_time','monthly'].includes(p.billingType)||p.pricingType!==undefined&&!['fixed','starting_from'].includes(p.pricingType)||p.active!==undefined&&typeof p.active!=='boolean'||p.active===false&&p.enabled)fail();
    ids.add(p.id);
  }
  const offers = new Set();
  for (const o of config.offers) {
    if (!o || !/^[a-z0-9-]{1,60}$/.test(o.id) || offers.has(o.id) || !ids.has(o.packageId) || !Number.isInteger(o.discountPercent) || o.discountPercent <= 0 || o.discountPercent > 80 || !Number.isInteger(o.windowMinutes) || o.windowMinutes < 1 || o.windowMinutes > 10_080 || !Number.isInteger(o.cooldownHours) || o.cooldownHours < 1 || o.cooldownHours > 8_760 || !Number.isFinite(Date.parse(o.startsAt)) || !Number.isFinite(Date.parse(o.endsAt)) || Date.parse(o.endsAt) <= Date.parse(o.startsAt) || typeof o.enabled !== 'boolean') fail();
    const p = config.packages.find(p => p.id === o.packageId);
    if (o.discountPercent > p.maxDiscountPercent || discounted(p, o.discountPercent) < p.minimumPriceMinor) fail();
    offers.add(o.id);
  }
  if (typeof config.payment.enabled !== 'boolean' || ['beneficiary','bank','account'].some(k => typeof config.payment[k] !== 'string' || config.payment[k].length > 300)) fail();
  for(const language of ['ar','en'])if(typeof config.payment.instructions?.[language]!=='string'||config.payment.instructions[language].length>1000)fail();
  validateWebBuilder(config);
  return config;
}
export function discounted(p, percent) { return Math.round(p.priceMinor * (100 - percent) / 100); }
export function paymentReady(config) { return config.payment.enabled && ['beneficiary','bank','account'].every(k => config.payment[k].trim()); }
export function customerPackageName(p,language='ar'){
  if(p.contentKey && pricingCopy[language]?.[`pricing.${p.contentKey}.name`])return pricingCopy[language][`pricing.${p.contentKey}.name`];
  if(!p.placeholder||!/^TEST/i.test(p.name[language]))return p.name[language];
  const names={ 'test-landing':{ar:'باقة الصفحة الواحدة',en:'Single-page package'},'test-business':{ar:'باقة موقع الأعمال',en:'Business website package'},'test-store':{ar:'باقة المتجر',en:'Store package'},'test-business-basic':{ar:'باقة الموقع الأساسي',en:'Basic business website package'},'test-business-plus':{ar:'باقة موقع الأعمال بلس',en:'Business website plus package'},'test-store-starter':{ar:'باقة المتجر الناشئ',en:'Starter store package'},'test-store-plus':{ar:'باقة المتجر بلس',en:'Store plus package'} };
  return names[p.id]?.[language]||(language==='ar'?'باقة الخدمة':'Service package');
}
export function publicPayment(payment,language='ar'){
  if(!payment?.placeholder&&!/^TEST/i.test(payment?.beneficiary||''))return payment;
  return {...payment,beneficiary:language==='ar'?'مستفيد تجريبي':'Demo beneficiary',bank:language==='ar'?'حساب تجريبي':'Demo bank',instructions:{ar:'ابعت إثبات التحويل هنا في الشات.',en:'Attach the transfer receipt in this chat.'}};
}
export function customerFacingText(value,config,language='ar'){
  let text=String(value||'');
  for(const p of [...config.packages].sort((a,b)=>b.id.length-a.id.length))for(const name of [p.id,...Object.values(p.name)])if(name&&p.placeholder)text=text.split(name).join(customerPackageName(p,language));
  if(hasPlaceholders(config)){
    if(config.payment.beneficiary)text=text.split(config.payment.beneficiary).join(language==='ar'?'مستفيد تجريبي':'Demo beneficiary');
    if(config.payment.bank)text=text.split(config.payment.bank).join(language==='ar'?'حساب تجريبي':'Demo bank');
    text=text.replace(/TEST\s*محلي فقط|محلي فقط|\bplaceholder\b|\bTEST\b/gi,'').replace(/\s+/g,' ').trim();
  }
  return text;
}
export function publicPackage(p, language) { return { id:p.id, service:p.service, placeholder:!!p.placeholder,name:customerPackageName(p,language), features:p.features[language], priceMinor:p.priceMinor, currency:p.currency }; }
export function validateProfile(body) {
  const out = {};
  for (const [key, max] of Object.entries({name:80,phone:30,email:254,business:120,goal:240,brief:600,advice:600})) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'string' || body[key].length > max) throw new SalesError('invalid_profile');
    out[key] = body[key].trim();
  }
  if (out.phone && !/^\+?[0-9٠-٩ ()-]{7,30}$/.test(out.phone) || out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new SalesError('invalid_profile');
  return out;
}
export function imageType(bytes, claimed) {
  const png = bytes.length >= 45 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.subarray(12,16).toString() === 'IHDR' && bytes.subarray(-8,-4).toString() === 'IEND' && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(16) <= 8000 && bytes.readUInt32BE(20) > 0 && bytes.readUInt32BE(20) <= 8000;
  const jpg = bytes.length >= 20 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const webp = bytes.length >= 20 && bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length;
  if (png && claimed === 'image/png') return 'image/png';
  if (jpg && claimed === 'image/jpeg') return 'image/jpeg';
  if (webp && claimed === 'image/webp') return 'image/webp';
  throw new SalesError('invalid_image',415);
}
