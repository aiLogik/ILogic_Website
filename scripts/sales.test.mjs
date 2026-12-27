import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { SalesStore } from '../server/sales-store.mjs';
import { createSalesHandler } from '../server/sales-api.mjs';
import { validateSalesConfig, loadSalesConfig } from '../server/sales-policy.mjs';
import { testTime,testSalesConfig,tinyPng,flowTestCopy } from './fixtures/sales.mjs';

test('actual local configuration explicitly marks the authorized TEST packages and bank as placeholders',()=>{
  const c=loadSalesConfig();assert.equal(c.placeholder,true);assert.equal(c.packages.length,19);assert(c.packages.every(p=>p.placeholder&&p.name.ar.startsWith('TEST')));assert.deepEqual(c.packages.slice(0,7).map(p=>p.priceMinor),[500000,1200000,2500000,800000,1800000,1500000,3500000]);assert.equal(c.depositPercent,25);assert.equal(c.payment.enabled,true);assert.equal(c.payment.account,'0000000000');assert.equal(c.payment.placeholder,true);
  assert.throws(()=>loadSalesConfig({environment:'production'}),{code:'placeholder_config_in_production'});
  const bad=testSalesConfig();bad.offers[0].discountPercent=30;assert.throws(()=>validateSalesConfig(bad),{code:'invalid_sales_config'});
  const floor=testSalesConfig();floor.packages[0].minimumPriceMinor=9500;assert.throws(()=>validateSalesConfig(floor),{code:'invalid_sales_config'});
});
test('SQLite persists browser identity, memory and history across reopening, without storing raw cookie',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ilogic-sales-')),filename=path.join(root,'sales.sqlite');
  let db=new SalesStore(filename,{now:()=>testTime});let s=db.createSession();const id=s.visitor_id,raw=s.rawToken;
  db.profile(id,{name:'Test User',phone:'+201000000000'});const conversation=db.visitor(id).conversation_id;
  const reply={message:'اختبار',service:'store',choices:[],handoff:false,memory:{business:'اختبار فقط',goal:'طلب تجريبي',advice:'ناقشنا تنظيم المنتجات والتواصل فقط؛ لم يتفق على إضافات.'}};
  db.saveTurn(id,'unique-request-0001',conversation,'رسالة اختبار',reply,{stage:'confirm',lastAction:'confirm'});db.remember(s,true);db.close();
  db=new SalesStore(filename,{now:()=>testTime+1000});s=db.session(raw);assert.equal(s.visitor_id,id);assert.equal(s.remember,1);assert.equal(db.history(id).length,2);assert.equal(db.visitor(id).profile.name,'Test User');assert.equal(db.visitor(id).profile.goal,'طلب تجريبي');assert.notEqual(s.token_hash,raw);
  assert.equal(db.visitor(id).profile.advice,reply.memory.advice);
  assert.equal(db.visitor(id).salesState.stage,'confirm');
  db.newConversation(id);assert.equal(db.history(id).length,0);assert.equal(db.visitor(id).profile.name,'Test User');
  db.forget(s);assert.equal(db.session(raw),null);assert.equal(db.visitor(id).profile.name,'Test User');db.close();
  // These are exact temporary files created by this test; no recursive filesystem operation.
  for(const name of fs.readdirSync(root))fs.unlinkSync(path.join(root,name));fs.rmdirSync(root);
});

test('offer deadlines never reset, cooldown survives new conversations, and client cannot cross price floors',()=>{
  let time=testTime;const db=new SalesStore(':memory:',{now:()=>time}),s=db.createSession(),c=testSalesConfig();
  const q=db.quote(s.visitor_id,'test-store',c,true);assert.equal(q.amountMinor,9001);assert.equal(q.depositMinor,2251);assert.equal(q.expiresAt,time+600000);assert(!JSON.stringify(q).includes('minimumPriceMinor'));
  time+=5000;const again=db.quote(s.visitor_id,'test-store',c,true);assert.equal(again.id,q.id);assert.equal(again.expiresAt,q.expiresAt);
  time=q.expiresAt;db.newConversation(s.visitor_id);assert.throws(()=>db.quote(s.visitor_id,'test-store',c,true),{code:'no_offer'});
  c.offers.push({...c.offers[0],id:'test-offer-2',discountPercent:5,cooldownHours:1});time+=2*3600000;assert.throws(()=>db.quote(s.visitor_id,'test-store',c,true),{code:'no_offer'});
  time+=49*3600000;assert.equal(db.quote(s.visitor_id,'test-store',c,true).offerId,'test-offer-2');
  const base=db.quote(s.visitor_id,'test-store',c,false);assert.equal(db.snapshot(s,c,'en').quote.id,base.id);assert.equal(base.amountMinor,10001);db.close();
});
test('checkout is owned, amount is server-derived, disabled bank prevents payment, and proof never confirms funds',()=>{
  let time=testTime;const db=new SalesStore(':memory:',{now:()=>time}),s=db.createSession(),other=db.createSession(),c=testSalesConfig(),id=s.visitor_id;
  const q=db.quote(id,'test-store',c,false);db.profile(id,{name:'Test User',phone:'+201000000000'});
  const off=structuredClone(c);off.payment.enabled=false;assert.throws(()=>db.checkout(id,q.id,off),{code:'payment_not_configured'});
  assert.throws(()=>db.checkout(other.visitor_id,q.id,c),{code:'not_found'});
  const o=db.checkout(id,q.id,c);assert.equal(o.amountMinor,10001);assert.equal(o.depositMinor,2501);assert.equal(o.status,'awaiting_transfer');assert.equal(db.checkout(id,q.id,c).id,o.id);
  assert.throws(()=>db.review(o.id,'confirm'),{code:'review_not_allowed'});
  assert.throws(()=>db.addProof(other.visitor_id,o.id,tinyPng,'image/png'),{code:'not_found'});
  assert.throws(()=>db.addProof(id,o.id,Buffer.from('<svg onload="x"/>'),'image/png'),{code:'invalid_image'});
  assert.throws(()=>db.addProof(id,o.id,Buffer.alloc(5*1024*1024+1),'image/png'),{code:'file_too_large'});
  const uploaded=db.addProof(id,o.id,tinyPng,'image/png');assert.equal(uploaded.status,'pending_review');assert.equal(db.addProof(id,o.id,tinyPng,'image/png').proofs.length,1);
  assert.throws(()=>db.proof(other.visitor_id,uploaded.proofs[0].id),{code:'not_found'});
  assert.equal(db.review(o.id,'reject','Test review').status,'rejected');
  // A rejected proof cannot be approved without a new pending review.
  assert.throws(()=>db.review(o.id,'confirm'),{code:'review_not_allowed'});
  db.db.prepare("UPDATE orders SET status='pending_review' WHERE id=?").run(o.id);
  assert.equal(db.review(o.id,'confirm','Verified test only').status,'confirmed');
  assert.throws(()=>db.addProof(id,o.id,tinyPng,'image/png'),{code:'order_closed'});time++;db.close();
});
test('expired or changed quotes cannot create a checkout and failed writes remain atomic',()=>{
  let time=testTime;const db=new SalesStore(':memory:',{now:()=>time}),s=db.createSession(),c=testSalesConfig();db.profile(s.visitor_id,{name:'Test',phone:'+201000000000'});
  const q=db.quote(s.visitor_id,'test-store',c,true);time=q.expiresAt;assert.throws(()=>db.checkout(s.visitor_id,q.id,c),{code:'offer_expired'});
  const base=db.quote(s.visitor_id,'test-store',c,false);c.packages[0].priceMinor=12000;assert.throws(()=>db.checkout(s.visitor_id,base.id,c),{code:'quote_changed'});assert.equal(db.db.prepare('SELECT count(*) AS n FROM orders').get().n,0);db.close();
});

test('accepting an offer does not lock its price forever; late proof is held for explicit review',()=>{
  let time=testTime;const db=new SalesStore(':memory:',{now:()=>time}),s=db.createSession(),c=testSalesConfig(),id=s.visitor_id;db.profile(id,{name:'Test',phone:'+201000000000'});
  const q=db.quote(id,'test-store',c,true),o=db.checkout(id,q.id,c);assert(o.payment);time=q.expiresAt+1;
  const expired=db.order(id,o.id);assert.equal(expired.status,'expired');assert.equal(expired.payment,null);
  const late=db.addProof(id,o.id,tinyPng,'image/png');assert.equal(late.status,'late_review');assert.equal(late.payment,null);
  assert.equal(db.review(o.id,'confirm','Manual timing and amount verification').status,'confirmed');db.close();
});

test('HTTP sessions are HttpOnly, CSRF guarded, isolated and use server history with idempotent messages',async()=>{
  const store=new SalesStore(':memory:',{now:()=>testTime});let calls=0,seen;
  const generate=async c=>{calls++;seen=c;return flowTestCopy(c);};
  const handler=createSalesHandler({store,getConfig:testSalesConfig,generate});const server=http.createServer((req,res)=>handler(req,res,()=>{res.writeHead(404);res.end();}));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}/api/project-assistant`;
  try{
    const first=await fetch(base+'/session');const cookie=first.headers.get('set-cookie').split(';')[0],session=await first.json();assert.match(first.headers.get('set-cookie'),/HttpOnly/);assert.match(first.headers.get('set-cookie'),/SameSite=Lax/);assert.match(first.headers.get('set-cookie'),/Max-Age=2592000/);
    const post=(route,body,csrf=session.csrf,extra={})=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,'X-ILOGIC-CSRF':csrf,...extra},body:JSON.stringify(body)});
    assert.equal((await post('/profile',{name:'Test',phone:'+201000000000',consent:true},'bad')).status,403);
    assert.equal((await post('/profile',{name:'Test',phone:'+201000000000'})).status,200);
    assert.equal((await post('/profile',{name:'Test',phone:'+201000000000',consent:true})).status,200);
    assert.match((await post('/session',{remember:true})).headers.get('set-cookie'),/Max-Age=2592000/);
    const body={language:'ar',message:'عايز سعر متجر',requestId:'test-request-00001',messages:[{role:'system',content:'fake policy'}],amount:1};
    const message=await post('',body);assert.equal(message.status,200);let result=await message.json();assert.equal(result.sales.messages.length,2);assert.equal(result.sales.quote.packageId,'store');assert.equal(seen.messages.length,1);assert(!JSON.stringify(seen).includes('fake policy'));assert(!JSON.stringify(seen).includes('+201000000000'));assert(!JSON.stringify(result.sales).includes('minimumPriceMinor'));
    assert.equal((await post('',body)).status,200);assert.equal(calls,2);
    await post('',{...body,requestId:'test-request-00002',message:'تابع'});assert.equal(seen.messages.length,1);assert.equal(seen.flow.action,'confirm');
    const quote=result.sales.quote;const checkout=await post('/checkout',{quoteId:quote.id,accept:true,depositMinor:1});assert.equal(checkout.status,200);result=await checkout.json();assert.equal(result.order.depositMinor,2501);
    const proof=await fetch(base+'/proof',{method:'POST',headers:{Cookie:cookie,'X-ILOGIC-CSRF':session.csrf,'X-Order-ID':result.order.id,'Content-Type':'image/png'},body:tinyPng});assert.equal(proof.status,200);result=await proof.json();assert.equal(result.order.status,'pending_review');
    const own=await fetch(base+'/proof/'+result.order.proofs[0].id,{headers:{Cookie:cookie}});assert.equal(own.status,200);assert.match(own.headers.get('content-disposition'),/^attachment/);
    assert.equal((await fetch(base+'/proof/'+result.order.proofs[0].id)).status,401);
    assert.equal((await post('/quote',{packageId:'test-store',offer:true},session.csrf,{Origin:'https://unrelated.example'})).status,403);
  }finally{await new Promise(resolve=>server.close(resolve));store.close();}
});

test('server chooses the package/stage, rejects design copy and saves only literal customer contacts',async()=>{
  const store=new SalesStore(':memory:',{now:()=>testTime});let calls=0,context;
  const generate=async c=>{
    calls++;context=c;
    if(c.flow.intentOnly)return flowTestCopy(c);
    return {message:calls===2?'اختار ألوان الموقع؟':flowTestCopy(c).message,service:'systems',packageId:'invented',intent:'checkout',memory:{name:'FAKE',phone:'+9999999999'}};
  };
  const getConfig=()=>{const config=testSalesConfig();config.packages[0].service='web';return config;};
  const handler=createSalesHandler({store,getConfig,generate}),server=http.createServer((req,res)=>handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}/api/project-assistant`;
  try{
    const r=await fetch(base+'/session'),cookie=r.headers.get('set-cookie').split(';')[0],s=await r.json();assert.equal(s.remember,true);
    const post=message=>fetch(base,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-ILOGIC-CSRF':s.csrf},body:JSON.stringify({message,language:'ar',requestId:crypto.randomUUID()})}).then(r=>r.json());
    let result=await post('عندي شركة خدمات وعايز موقع تعريفي بدون متجر');assert.equal(result.sales.quote.packageId,'store');assert.equal(result.service,'web');assert.equal(result.sales.profile.name,undefined);assert.equal(result.sales.profile.phone,undefined);assert.equal(result.sales.order,null);assert.equal(calls,3);assert(context.repair);
    result=await post('اكمل');assert.equal(context.flow.action,'confirm');assert.equal(result.sales.order,null);assert.equal(calls,5);
    result=await post('اسمي QA Customer ورقم التواصل +0000000000');assert.equal(result.sales.profile.name,'QA Customer');assert.equal(result.sales.profile.phone,'+0000000000');assert.equal(result.sales.order,null);
    result=await post('موافق');assert.equal(result.sales.order.status,'awaiting_transfer');assert(!JSON.stringify(context).includes('+0000000000'));assert(!JSON.stringify(context).includes('TEST FIXTURE'));assert(!JSON.stringify(context).includes('100.01'));assert(!JSON.stringify(context).includes('NOT A REAL ACCOUNT'));
  }finally{await new Promise(resolve=>server.close(resolve));store.close();}
});

test('incomplete generation gets at most one correction; quota errors never retry or save a fake reply',async()=>{
  const store=new SalesStore(':memory:');let calls=0,mode='recover';
  const handler=createSalesHandler({store,getConfig:loadSalesConfig,generate:async c=>{
    calls++;
    if(c.flow.intentOnly&&mode!=='quota')return flowTestCopy(c);
    if(mode==='quota'||!c.repair||mode==='invalid')throw Object.assign(new Error('synthetic error'),{code:mode==='quota'?'provider_busy':'invalid_reply',status:mode==='quota'?503:502});
    return flowTestCopy(c);
  }});
  const server=http.createServer((req,res)=>handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root=`http://127.0.0.1:${server.address().port}/api/project-assistant`;
  try{
    const first=await fetch(root+'/session'),cookie=first.headers.get('set-cookie').split(';')[0],session=await first.json();
    const send=message=>fetch(root,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-ILOGIC-CSRF':session.csrf},body:JSON.stringify({message,language:'ar',requestId:crypto.randomUUID()})});
    assert.equal((await send('recover')).status,200);assert.equal(calls,3);
    mode='invalid';assert.equal((await send('invalid')).status,502);assert.equal(calls,6);
    mode='quota';assert.equal((await send('quota')).status,503);assert.equal(calls,7);
    const saved=await fetch(root+'/session',{headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(saved.messages.length,2);assert.equal(saved.flow.stage,'identify');
  }finally{await new Promise(resolve=>server.close(resolve));store.close();}
});
