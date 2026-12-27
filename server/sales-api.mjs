import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SalesStore } from './sales-store.mjs';
import { SalesError, loadSalesConfig,guardSalesEnvironment,hasPlaceholders } from './sales-policy.mjs';
import { generateAdvice } from './project-assistant.mjs';
import {runSalesTurn,recordCheckout,recordQuote,recordProof} from './sales-turn.mjs';
import {publicPricing,clientSalesPayload,resolvePackageId} from './pricing.mjs';
import {calculateWebEstimate} from './web-builder.mjs';
import { createProviderKeyPool, normalizeProviderKeys } from './provider-keys.mjs';
import { clientAddress, originKind } from './request.mjs';

export const SALES_COOKIE='ilogic_visitor';
const base='/api/project-assistant';
const cookieToken=req=>(req.headers.cookie||'').split(';').map(p=>p.trim()).find(p=>p.startsWith(SALES_COOKIE+'='))?.slice(SALES_COOKIE.length+1)||'';
const bearerToken=req=>/^Bearer ([\w-]{43})$/.exec(req.headers.authorization||'')?.[1]||'';
const sameToken=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function read(req,max=8192,binary=false){const chunks=[];let size=0;if(Number(req.headers['content-length'])>max)throw new SalesError('file_too_large',413);for await(const chunk of req){size+=chunk.length;if(size>max)throw new SalesError('file_too_large',413);chunks.push(chunk);}const bytes=Buffer.concat(chunks);if(binary)return bytes;try{return JSON.parse(bytes.toString('utf8'));}catch{throw new SalesError('invalid_request');}}
function setCookie(req,res,value,remember=false,remove=false){res.setHeader('Set-Cookie',`${SALES_COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Lax${req.socket.encrypted?'; Secure':''}${remove?'; Max-Age=0':remember?'; Max-Age=2592000':''}`);}

export function createSalesHandler(options={}){
  let store=options.store;
  const getStore=config=>store||(store=new SalesStore(fileURLToPath(new URL(config.placeholder?'../.data/assistant/sales-test.sqlite':'../.data/assistant/sales.sqlite',import.meta.url))));
  const environment=options.environment||process.env.NODE_ENV||'development';
  const getConfig=()=>guardSalesEnvironment(options.getConfig?options.getConfig():loadSalesConfig({environment}),environment);
  const keyPool=options.keyPool||createProviderKeyPool(normalizeProviderKeys(options.apiKey,options.apiKeys));
  const generate=options.generate||((c,signal)=>generateAdvice(c,{...options,keyPool,signal}));
  const active=new Set(),limits=new Map(),estimateLimits=new Map();let total=0,start=Date.now();
  const handler=async(req,res,next)=>{
    const route=req.url?.split('?')[0];if(!route?.startsWith(base))return next?.();
    let config;
    const send=(status,data)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(config?clientSalesPayload(data,config):data));};
    try{
      const origin=originKind(req,options.allowedOrigins);if(!origin)throw new SalesError('forbidden',403);
      // Browsers may block cookies on another domain, so the separate website keeps its session token itself.
      const crossSite=origin==='allowed',saveCookie=(...args)=>{if(!crossSite)setCookie(req,res,...args);};
      config=getConfig();
      const language=new URL(req.url,'http://local').searchParams.get('lang')==='en'?'en':'ar';
      if(hasPlaceholders(config)){
        let host;try{host=new URL(`http://${req.headers.host}`).hostname;}catch{throw new SalesError('local_test_only',403);}
        if(!['127.0.0.1','localhost','[::1]'].includes(host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))throw new SalesError('local_test_only',403);
      }
      if(route===base+'/packages'&&req.method==='GET')return send(200,publicPricing(config,language));
      const db=getStore(config);
      let raw=crossSite?bearerToken(req):cookieToken(req),session=db.session(raw);
      if(route===base+'/session'&&req.method==='GET'){
        if(!session){session=db.createSession();raw=session.rawToken;saveCookie(raw,true);if(crossSite)return send(200,{...db.snapshot(session,config,language),sessionToken:raw});}
        else if(!session.remember){db.remember(session,true);session={...session,remember:1};saveCookie(raw,true);}
        return send(200,db.snapshot(session,config,language));
      }
      if(!session)throw new SalesError('session_required',401);
      if(req.method!=='GET'&&!sameToken(req.headers['x-ilogic-csrf'],session.csrf))throw new SalesError('forbidden',403);
      const id=session.visitor_id;
      if(route.startsWith(base+'/proof/')&&req.method==='GET'){
        const proof=db.proof(id,route.slice((base+'/proof/').length));
        res.writeHead(200,{'Content-Type':proof.mime,'Content-Disposition':`attachment; filename="transfer-${proof.id}.${proof.mime==='image/png'?'png':proof.mime==='image/jpeg'?'jpg':'webp'}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(proof.content);
      }
      if(route===base+'/session'&&req.method==='DELETE'){db.forget(session);saveCookie('',false,true);return send(200,{forgotten:true});}
      if(req.method!=='POST')throw new SalesError('method_not_allowed',405);
      if(route===base+'/proof'){
        const orderId=req.headers['x-order-id'];if(typeof orderId!=='string')throw new SalesError('invalid_request');
        db.order(id,orderId);const bytes=await read(req,5*1024*1024,true);const order=db.addProof(id,orderId,bytes,req.headers['content-type']);recordProof(db,id,order,config,language);return send(200,db.snapshot(session,config,language));
      }
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new SalesError('invalid_request',415);
      const body=await read(req);
      if(!body||typeof body!=='object'||Array.isArray(body))throw new SalesError('invalid_request');
      if(body.packageId!==undefined)body.packageId=resolvePackageId(body.packageId,config)||'';
      if(route===base+'/estimate'){
        const now=Date.now();
        for(const [key,entry] of estimateLimits)if(now-entry.start>=60_000)estimateLimits.delete(key);
        const address=clientAddress(req,options.trustedProxies),keys=[`session:${id}`,`address:${address}`];
        const entries=keys.map(key=>[key,estimateLimits.get(key)||{start:now,count:0}]);
        if(entries.some(([,entry])=>entry.count>=(options.maxEstimatesPerMinute||120)))throw new SalesError('rate_limit',429);
        for(const [key,entry] of entries)estimateLimits.set(key,{...entry,count:entry.count+1});
        return send(200,calculateWebEstimate(config,body));
      }
      if(route===base+'/session'){if(body.remember!==true)throw new SalesError('invalid_request');db.remember(session,true);session={...session,remember:1};saveCookie(raw,true);return send(200,db.snapshot(session,config,language));}
      if(route===base+'/profile'){db.profile(id,body);db.event(id,'contact_details_received',{purpose:'project_followup',source:'customer'});return send(200,db.snapshot(session,config,language));}
      if(route===base+'/reset'){db.newConversation(id);return send(200,db.snapshot(session,config,language));}
      if(route===base+'/order'){if(typeof body.orderId!=='string')throw new SalesError('invalid_request');db.selectOrder(id,body.orderId);return send(200,db.snapshot(session,config,language));}
      if(route===base+'/quote'){if(typeof body.packageId!=='string'||typeof body.offer!=='boolean')throw new SalesError('invalid_request');if(db.visitor(id).salesState.rejectedPackageIds?.includes(body.packageId))throw new SalesError('quote_changed',409);const quote=db.quote(id,body.packageId,config,body.offer);recordQuote(db,id,quote,config,language);return send(200,db.snapshot(session,config,language));}
      if(route===base+'/checkout'){if(body.accept!==true||typeof body.quoteId!=='string')throw new SalesError('acceptance_required');recordCheckout(db,id,body.quoteId,config,language);return send(200,db.snapshot(session,config,language));}
      if(route!==base)throw new SalesError('not_found',404);
      if(typeof body.message!=='string'||!body.message.trim()||body.message.length>600||!['ar','en'].includes(body.language)||!/^[-\w]{16,80}$/.test(body.requestId||''))throw new SalesError('invalid_request');
      const cached=db.cachedTurn(id,body.requestId);if(cached){
        if(cached.flow?.action==='payment'&&cached.orderId){const status=db.order(id,cached.orderId).status;if(!['awaiting_transfer','rejected'].includes(status))throw new SalesError(['expired','late_review'].includes(status)?'offer_expired':'order_closed',409);}
        return send(200,{...cached,sales:db.snapshot(session,config,body.language)});
      }
      if(active.has(id))throw new SalesError('conversation_busy',409);
      const now=Date.now();if(now-start>600_000){limits.clear();total=0;start=now;}const address=clientAddress(req,options.trustedProxies),count=limits.get(address)||0;
      if(count>=(options.maxRequestsPerWindow||15)||total>=(options.maxTotalRequestsPerWindow||60)||active.size>=3)throw new SalesError('rate_limit',429);
      limits.set(address,count+1);total++;active.add(id);
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20_000);
      const abort=()=>{if(!res.writableEnded)controller.abort();};res.on('close',abort);
      try{
        const result=await runSalesTurn({db,id,body,config,generate,signal:controller.signal});
        return send(200,{...result,sales:db.snapshot(session,config,body.language)});
      }finally{clearTimeout(timer);active.delete(id);res.off('close',abort);}
    }catch(error){send(error.status||503,{error:error.code||'unavailable'});}
  };
  handler.close=()=>{if(store&&!options.store){store.close();store=null;}};
  handler.assertReady=()=>getConfig();
  return handler;
}
