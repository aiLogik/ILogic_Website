import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {SalesStore} from '../server/sales-store.mjs';
import {createSalesHandler} from '../server/sales-api.mjs';
import {verifyAcceptance} from '../server/sales-intent.mjs';
import {SalesError} from '../server/sales-policy.mjs';
import {flowTestCopy,legacySalesConfig} from './fixtures/sales.mjs';

async function withChat(run,generate=async c=>flowTestCopy(c)){
  const db=new SalesStore(':memory:');const handler=createSalesHandler({store:db,generate,environment:'test',maxRequestsPerWindow:60,getConfig:()=>legacySalesConfig()});
  const server=http.createServer((req,res)=>handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root=`http://127.0.0.1:${server.address().port}/api/project-assistant`;
  const r=await fetch(root+'/session'),cookie=r.headers.get('set-cookie').split(';')[0],session=await r.json();let previous='';
  const say=async message=>{
    const r=await fetch(root,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-ILOGIC-CSRF':session.csrf},body:JSON.stringify({language:'ar',message,requestId:crypto.randomUUID()})});const value=await r.json();assert.equal(r.status,200,JSON.stringify({message,value}));assert(value.message.length<250);assert(!/TEST|placeholder|محلي فقط/i.test(value.message));assert.notEqual(value.message,previous);assert((value.message.match(/[?؟]/g)||[]).length<=1);previous=value.message;return value;
  };
  try{await run({say,db,root,cookie,session});}finally{await new Promise(resolve=>server.close(resolve));db.close();}
}

test('customer transcript: capabilities, negative single-page scope, identity and insult never fall into consent text',async()=>{
  await withChat(async({say,db})=>{
    let r=await say('انت تعرف تعمل إيه');assert.equal(r.sales.quote,null);assert.equal(r.flow.action,'capabilities');
    r=await say('عندي شركة تبريد وعايز موقع تعريفي');assert.equal(r.sales.quote.packageId,'landing');
    r=await say('انا مش عايز صفحة واحده');assert.equal(r.sales.quote.packageId,'business');assert(r.message.includes('12,000'));assert(!r.message.includes('5,000'));
    r=await say('انا مش عايز صفحة واحده');assert.equal(r.sales.quote.packageId,'business');assert.equal(r.flow.action,'rejection_ack');
    for(const text of ['انت عبيط؟','انت مين','انت مين يعني','يعني انت مين يعني','مين انت بقا']){
      r=await say(text);assert.equal(r.sales.order,null);assert(!/مقفول|اكتب.*موافق/.test(r.message));if(text.includes('مين'))assert.equal(r.flow.action,'identity');
    }
    const visitor=db.db.prepare('SELECT id FROM visitors LIMIT 1').get();assert(db.visitor(visitor.id).salesState.rejectedPackageIds.includes('test-landing'));
  });
});

test('three identical refusals produce different model drafts, clear the active offer and never disclose payment',async()=>{
  await withChat(async({say,db})=>{
    await say('عندي شركة خدمات وعايز موقع تعريفي');const replies=[];
    for(let i=0;i<3;i++){const r=await say('مش موافق');replies.push(r.message);assert.equal(r.sales.quote,null);assert.equal(r.sales.order,null);assert(!r.message.includes('0000000000'));}
    assert.equal(new Set(replies).size,3);
    const r=await say('عايز سعر صفحة واحدة');assert.equal(r.sales.quote,null);
    const visitor=db.db.prepare('SELECT id FROM visitors LIMIT 1').get();assert.deepEqual(db.visitor(visitor.id).salesState.rejectedPackageIds,['test-landing']);
  });
});

test('natural current-message Egyptian approvals immediately open the correctly priced deposit',async()=>{
  for(const approval of ['انا موافق','موافق ادفع فين؟','تمام','ماشي','اتفقنا','يلا','اشتغل','عايز ابدأ','موافق صراحة علي العقد']){
    await withChat(async({say})=>{await say('عندي شركة تبريد وعايز موقع تعريفي');const r=await say(approval);assert.equal(r.flow.intent,'accept');assert.equal(r.flow.acceptVerified,true);assert.equal(r.sales.order.depositMinor,125000);assert(r.message.includes('0000000000'));});
  }
});

test('model acceptance classification is insufficient without affirmative evidence in the current message',()=>{
  const config=legacySalesConfig(),db=new SalesStore(':memory:'),s=db.createSession(),quote=db.quote(s.visitor_id,'test-landing',config,false);
  try{
    for(const message of ['انت مين','انا مش موافق','انا لا اوافق','لو قلت موافق ادفع فين','اكتب موافق','معنى كلمة موافق إيه','المساعد قال انا موافق']){
      assert.equal(verifyAcceptance(message,{intent:'accept',evidence:message.includes('موافق')?'موافق':'موافق من الرد القديم'},quote,config),false,message);
    }
    assert.equal(verifyAcceptance('انا موافق',{intent:'accept',evidence:'انا موافق'},quote,config),true);
    assert.equal(verifyAcceptance('انا موافق',{intent:'accept',evidence:'انا موافق'},quote,config,['test-landing']),false);
    for(const [base,variant]of [['test-business','test-business-plus'],['test-store','test-store-starter'],['test-store','test-store-plus']]){
      const current=db.quote(s.visitor_id,base,config,false),other=config.packages.find(p=>p.id===variant);
      for(const alias of [other.id,other.name.ar]){const message=`موافق على ${alias}`;assert.equal(verifyAcceptance(message,{intent:'accept',evidence:message},current,config),false);}
      const selected=db.quote(s.visitor_id,variant,config,false),message=`موافق على ${other.name.ar}`;assert.equal(verifyAcceptance(message,{intent:'accept',evidence:message},selected,config),true);
    }
  }finally{db.close();}
});

test('a failed undisclosed quote is not treated as a priced offer that can be accepted',async()=>{
  let failing=true;
  await withChat(async({say,root,cookie,session})=>{
    const r=await fetch(root,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-ILOGIC-CSRF':session.csrf},body:JSON.stringify({language:'ar',message:'عندي شركة خدمات وعايز موقع تعريفي',requestId:crypto.randomUUID()})});assert.equal(r.status,502);
    failing=false;
    const next=await say('انا موافق');assert.equal(next.sales.order,null);assert.equal(next.sales.quote,null);assert.equal(next.flow.action,'identify');
    const offered=await say('عندي شركة خدمات وعايز موقع تعريفي');assert(offered.message.includes('5,000'));assert.equal(offered.flow.action,'recommend');
  },async c=>{if(c.flow.intentOnly)return flowTestCopy(c);if(failing)throw new SalesError('invalid_reply',502);return flowTestCopy(c);});
});

test('duplicate wording gets its one regeneration even after a classification correction',async()=>{
  let active=false,classifications=0,copies=0;
  await withChat(async({say})=>{await say('انت مين');active=true;await say('انت مين');assert.equal(classifications,2);assert.equal(copies,2);},async c=>{
    if(!active)return flowTestCopy(c);
    if(c.flow.intentOnly){if(++classifications===1)throw new SalesError('invalid_reply',502);return flowTestCopy(c);}
    copies++;return !c.repair?{message:c.flow.context.previousAssistantReply}:flowTestCopy(c);
  });
});

test('a verbatim repeated non-question answer is regenerated once rather than replayed as a server fallback',async()=>{
  let duplicate=false,corrections=0;
  await withChat(async({say})=>{await say('انت تعرف تعمل ايه');await say('انت مين');duplicate=true;const r=await say('انت مين');assert(r.message.includes('مساعد'));assert.equal(corrections,1);},async c=>{
    if(c.flow.intentOnly)return flowTestCopy(c);
    if(duplicate&&!c.repair)return {message:c.flow.context.previousAssistantReply};
    if(c.repair)corrections++;
    return flowTestCopy(c);
  });
});
