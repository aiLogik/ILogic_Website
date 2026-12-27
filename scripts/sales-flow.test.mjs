import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {SalesStore} from '../server/sales-store.mjs';
import {createSalesHandler} from '../server/sales-api.mjs';
import {guardSalesEnvironment,customerPackageName,customerFacingText} from '../server/sales-policy.mjs';
import {sanitizeSalesText} from '../server/sales-intent.mjs';
import {modelRequest} from '../server/project-assistant.mjs';
import {tinyPng,flowTestCopy,legacySalesConfig} from './fixtures/sales.mjs';

const config=()=>legacySalesConfig();
async function fixture(run,{generate=async c=>flowTestCopy(c),now=()=>Date.parse('2026-11-21T19:00:00Z')}={}){
  const store=new SalesStore(':memory:',{now});const handler=createSalesHandler({store,getConfig:config,generate,environment:'test',maxRequestsPerWindow:60});
  const server=http.createServer((req,res)=>handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root=`http://127.0.0.1:${server.address().port}/api/project-assistant`;
  const r=await fetch(root+'/session'),cookie=r.headers.get('set-cookie').split(';')[0],s=await r.json();
  const post=(message,extra={})=>fetch(root,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,'X-ILOGIC-CSRF':s.csrf},body:JSON.stringify({language:'ar',message,requestId:crypto.randomUUID(),...extra})});
  const say=async message=>{const r=await post(message),value=await r.json();assert.equal(r.status,200,JSON.stringify(value));assert(value.message.length<250);assert((value.message.match(/[?؟]/g)||[]).length<=1);assert(!/ألوان|الوان|نمط|مكان.*زر|بطاقات|WordPress|SEO/.test(value.message));return value;};
  try{await run({store,root,cookie,session:s,post,say});}finally{await new Promise(resolve=>server.close(resolve));store.close();}
}

test('capabilities and identity are answered before pricing; a current-message approval alone opens payment',async()=>{
  await fixture(async({say,root,cookie,session})=>{
    const intro=await say('انت تعرف تعمل ايه');assert.equal(intro.sales.quote,null);assert.equal(intro.flow.action,'capabilities');
    const priced=await say('عندي شركة تبريد وعايز موقع تعريفي');assert.equal(priced.sales.quote.amountMinor,500000);assert(priced.message.includes('5,000'));assert(!/TEST|محلي فقط/i.test(priced.message));
    const identity=await say('انت مين');assert.equal(identity.flow.action,'identity');assert(identity.message.includes('ILogik'));assert.equal(identity.sales.order,null);
    for(const text of ['موافق لو السعر يتغير','عايز بيانات الحساب'])assert.equal((await say(text)).sales.order,null);
    const no=await fetch(root+'/checkout',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,'X-ILOGIC-CSRF':session.csrf},body:JSON.stringify({quoteId:priced.sales.quote.id,accept:false})});assert.equal(no.status,400);
    const paid=await say('موافق');assert.equal(paid.sales.order.status,'awaiting_transfer');assert.equal(paid.sales.order.depositMinor,125000);assert(paid.message.includes('0000000000'));assert(paid.message.includes('1,250'));assert.equal(paid.sales.profile.phone,undefined);
  });
});

test('quarter deposits and approved floors are server-derived for all local placeholder packages',()=>{
  const c=config(),db=new SalesStore(':memory:');
  try{
    for(const [id,amount,deposit,floor]of [['test-landing',500000,125000,450000],['test-business',1200000,300000,1080000],['test-store',2500000,625000,2250000],['test-business-basic',800000,200000,720000],['test-business-plus',1800000,450000,1620000],['test-store-starter',1500000,375000,1350000],['test-store-plus',3500000,875000,3150000]]){
      const s=db.createSession(),q=db.quote(s.visitor_id,id,c,false);assert.equal(q.amountMinor,amount);assert.equal(q.depositMinor,deposit);assert.equal(c.packages.find(p=>p.id===id).minimumPriceMinor,floor);
      const pkg=c.packages.find(p=>p.id===id);
      for(const language of ['ar','en']){const name=customerPackageName(q.package,language);assert(!/TEST|placeholder/i.test(name));assert.equal(customerFacingText(pkg.name[language],c,language),name);}
      assert.equal(sanitizeSalesText(pkg.name.ar,c),customerPackageName(pkg,'ar'));
      const order=db.checkout(s.visitor_id,q.id,c,{requireProfile:false});assert.equal(order.depositMinor,deposit);assert.equal(order.amountMinor,amount);
    }
  }finally{db.close();}
});

test('requested real TEST offer keeps its deadline, gives 25 percent of final price and requires fresh approval',async()=>{
  let now=Date.parse('2026-11-21T19:00:00Z');
  await fixture(async({say,store})=>{
    await say('عايز سعر صفحة واحدة');const offered=await say('في خصم؟');assert.equal(offered.sales.quote.amountMinor,450000);assert.equal(offered.sales.quote.depositMinor,112500);assert(offered.message.includes('حتى'));assert(offered.message.includes('21/11/2026'));assert(offered.message.includes('بتوقيت القاهرة'));
    const deadline=offered.sales.quote.expiresAt;now+=1000;
    // The underlying offer is immutable even if selected repeatedly.
    const visitor=store.db.prepare('SELECT id FROM visitors LIMIT 1').get();const repeated=store.quote(visitor.id,'test-landing',config(),true);assert.equal(repeated.expiresAt,deadline);
    const approved=await say('موافق');assert.equal(approved.sales.order.amountMinor,450000);assert.equal(approved.sales.order.depositMinor,112500);
  },{now:()=>now});
});

test('one price objection offers a genuinely smaller scope once, with no fictitious discount',async()=>{
  await fixture(async({say})=>{
    const first=await say('عندي شركة خدمات وعايز موقع متعدد الصفحات مع حجز');assert.equal(first.sales.quote.packageId,'business');
    const cheaper=await say('غالي');assert.equal(cheaper.sales.quote.packageId,'business-basic');assert.equal(cheaper.sales.quote.amountMinor,800000);assert(cheaper.message.includes('بدون حجز'));assert.equal(cheaper.sales.order,null);
    const thinking=await say('هفكر');assert.equal(thinking.sales.quote.id,cheaper.sales.quote.id);assert.equal(thinking.sales.quote.offerId,null);assert.equal(thinking.sales.order,null);
  });
});

test('image proof is owned, guarded and enters pending review with a short transcript receipt, never confirmation',async()=>{
  const outbound=[];
  await fixture(async({say,root,cookie,session})=>{
    await say('عندي محل ملابس وعايز متجر إلكتروني');const accepted=await say('موافق');assert.equal(accepted.sales.order.depositMinor,625000);
    const upload=(headers,bytes=tinyPng)=>fetch(root+'/proof',{method:'POST',headers:{'Content-Type':'image/png','X-Order-ID':accepted.sales.order.id,...headers},body:bytes});
    assert.equal((await upload({Cookie:cookie,'X-ILOGIC-CSRF':'bad'})).status,403);
    assert.equal((await upload({Cookie:cookie,'X-ILOGIC-CSRF':session.csrf},Buffer.from('<svg/>'))).status,415);
    const before=outbound.length,r=await upload({Cookie:cookie,'X-ILOGIC-CSRF':session.csrf}),s=await r.json();assert.equal(r.status,200);assert.equal(s.order.status,'pending_review');assert.equal(s.flow.stage,'proof');assert(s.messages.at(-1).content.includes('قيد المراجعة'));assert(s.messages.at(-1).content.length<250);assert.equal(outbound.length,before);
    const repeated=await upload({Cookie:cookie,'X-ILOGIC-CSRF':session.csrf});assert.equal((await repeated.json()).messages.length,s.messages.length);
    assert.equal((await say('اكمل')).sales.order.status,'pending_review');
  },{generate:async c=>{outbound.push(JSON.stringify(modelRequest(c,'openai/gpt-oss-120b','groq')));return flowTestCopy(c);}});
  for(const body of outbound){assert(!body.includes('0000000000'));assert(!body.includes('TEST BANK'));assert(!body.includes('TEST BENEFICIARY'));assert(!body.includes(tinyPng.toString('base64')));assert(!body.includes('25000'));assert(!body.includes('625000'));assert(!body.includes('priceMinor'));}
});

test('production startup rejects TEST config even when a caller requests development; browser cannot override it',async()=>{
  assert.throws(()=>guardSalesEnvironment(config(),'production'),{code:'placeholder_config_in_production'});
  const result=spawnSync(process.execPath,['--input-type=module','-e',"import {createSalesHandler} from './server/sales-api.mjs';createSalesHandler({environment:'development'}).assertReady();"],{encoding:'utf8',env:{...process.env,NODE_ENV:'production'}});
  assert.notEqual(result.status,0);assert.match(result.stderr,/placeholder_config_in_production/);
  const admin=spawnSync(process.execPath,['scripts/sales-admin.mjs','config-check'],{encoding:'utf8',env:{...process.env,NODE_ENV:'test'}});assert.equal(admin.status,0);const selected=JSON.parse(admin.stdout);assert.equal(selected.database,'sales-test.sqlite');assert.equal(selected.placeholder,true);
  await fixture(async({root})=>{
    const status=await new Promise((resolve,reject)=>{const req=http.get(root+'/session',{headers:{Host:'public.example'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});
    assert.equal(status,403);
  });
});

test('an unsupported custom system never gets sold a website placeholder package',async()=>{
  await fixture(async({say})=>{const r=await say('عايز نظام ERP للمخازن');assert.equal(r.sales.quote,null);assert.equal(r.sales.order,null);assert.equal(r.flow.action,'unavailable');});
});

test('a changed scope gets a new quote and only acceptance of the current named package can open payment',async()=>{
  await fixture(async({say})=>{
    await say('عايز سعر صفحة واحدة');const changed=await say('بدل كده عايز متجر إلكتروني');assert.equal(changed.sales.quote.packageId,'store');assert.equal(changed.sales.order,null);
    const wrong=await say('موافق على TEST-LANDING');assert.equal(wrong.sales.order,null);
    const accepted=await say('موافق على TEST-STORE');assert.equal(accepted.sales.order.packageId,'store');assert.equal(accepted.sales.order.depositMinor,625000);
  });
});

test('expired accepted offers hide historical bank instructions and cached acceptance cannot replay them',async()=>{
  let now=Date.parse('2026-11-21T19:00:00Z');
  await fixture(async({say,post,root,cookie,session,store})=>{
    await say('عايز سعر صفحة واحدة');const offer=await say('خصم');
    const requestId='explicit-consent-unique-0001';const accepted=await post('موافق',{requestId}),paid=await accepted.json();assert.equal(accepted.status,200);assert(paid.message.includes('0000000000'));
    now=offer.sales.quote.expiresAt+1;
    const snapshot=await fetch(root+'/session',{headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(snapshot.order.status,'expired');assert.equal(snapshot.order.payment,null);assert(!JSON.stringify(snapshot).includes('0000000000'));
    const original=store.db.prepare('SELECT result FROM turns WHERE request_id=?').get(requestId);assert(original.result.includes('0000000000'));
    const replay=await post('موافق',{requestId});assert.equal(replay.status,409);assert.equal((await replay.json()).error,'offer_expired');
    const late=await fetch(root+'/proof',{method:'POST',headers:{Cookie:cookie,'X-ILOGIC-CSRF':session.csrf,'X-Order-ID':snapshot.order.id,'Content-Type':'image/png'},body:tinyPng});const reviewed=await late.json();assert.equal(late.status,200);assert.equal(reviewed.order.status,'late_review');assert(!JSON.stringify(reviewed).includes('0000000000'));
    const regular=await fetch(root+'/quote',{method:'POST',headers:{Cookie:cookie,'X-ILOGIC-CSRF':session.csrf,'Content-Type':'application/json'},body:JSON.stringify({packageId:'test-landing',offer:false})});const next=await regular.json();assert.equal(regular.status,200);assert.equal(next.order,null);assert(next.messages.every(m=>m.role!=='assistant'||m.metadata.presentation==='conversation'));
  },{now:()=>now});
});
