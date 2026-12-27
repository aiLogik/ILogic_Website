import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SalesError, discounted, paymentReady, publicPackage, validateProfile, imageType,customerPackageName,publicPayment,hasPlaceholders,customerFacingText } from './sales-policy.mjs';

const hash = token => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const uuid = () => randomUUID();
const parse = value => JSON.parse(value);

export class SalesStore {
  constructor(filename, { now = Date.now } = {}) {
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), {recursive:true});
    this.db = new DatabaseSync(filename); this.now = now;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS visitors(id TEXT PRIMARY KEY, profile TEXT NOT NULL DEFAULT '{}', service TEXT NOT NULL DEFAULT '', reply TEXT, conversation_id TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, visitor_id TEXT NOT NULL REFERENCES visitors(id), csrf TEXT NOT NULL, remember INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, visitor_id TEXT NOT NULL REFERENCES visitors(id), conversation_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS turns(visitor_id TEXT NOT NULL REFERENCES visitors(id), request_id TEXT NOT NULL, conversation_id TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(visitor_id,request_id));
      CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY, visitor_id TEXT NOT NULL REFERENCES visitors(id), package_id TEXT NOT NULL, offer_id TEXT, amount INTEGER NOT NULL, original INTEGER NOT NULL, currency TEXT NOT NULL, snapshot TEXT NOT NULL, expires INTEGER, created INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_offer_per_visitor ON quotes(visitor_id,offer_id) WHERE offer_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, visitor_id TEXT NOT NULL REFERENCES visitors(id), quote_id TEXT NOT NULL UNIQUE REFERENCES quotes(id), amount INTEGER NOT NULL, deposit INTEGER NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL, bank TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS proofs(id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), mime TEXT NOT NULL, content BLOB NOT NULL, sha256 TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(order_id,sha256));
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, visitor_id TEXT NOT NULL REFERENCES visitors(id), kind TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS message_history ON messages(visitor_id,conversation_id,id);`);
    const columns=this.db.prepare('PRAGMA table_info(visitors)').all().map(c=>c.name);
    for(const column of ['selected_quote','selected_order'])if(!columns.includes(column))this.db.exec(`ALTER TABLE visitors ADD COLUMN ${column} TEXT`);
    if(!columns.includes('sales_state'))this.db.exec("ALTER TABLE visitors ADD COLUMN sales_state TEXT NOT NULL DEFAULT '{}'");
    if(!this.db.prepare('PRAGMA table_info(quotes)').all().some(c=>c.name==='cooldown_until'))this.db.exec('ALTER TABLE quotes ADD COLUMN cooldown_until INTEGER');
    if(!this.db.prepare('PRAGMA table_info(messages)').all().some(c=>c.name==='metadata'))this.db.exec("ALTER TABLE messages ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'");
  }
  close() { this.db.close(); }
  transaction(fn) { this.db.exec('BEGIN IMMEDIATE'); try { const result=fn();this.db.exec('COMMIT');return result; } catch(e) {this.db.exec('ROLLBACK');throw e;} }
  event(id,kind,detail={}) { this.db.prepare('INSERT INTO events(visitor_id,kind,detail,created) VALUES(?,?,?,?)').run(id,kind,JSON.stringify(detail),this.now()); }
  visitor(id) { const row=this.db.prepare('SELECT * FROM visitors WHERE id=?').get(id);if(!row)throw new SalesError('session_required',401);return {...row,salesState:parse(row.sales_state),profile:parse(row.profile),reply:row.reply?parse(row.reply):null}; }
  session(rawToken) {
    if (!/^[\w-]{43}$/.test(rawToken||'')) return null;
    return this.db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires>?').get(hash(rawToken),this.now()) || null;
  }
  createSession() {
    return this.transaction(()=>{
      const id=uuid(),rawToken=token(),csrf=token(),now=this.now();
      this.db.prepare('INSERT INTO visitors(id,conversation_id,created,updated) VALUES(?,?,?,?)').run(id,uuid(),now,now);
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(hash(rawToken),id,csrf,1,now+30*86_400_000);
      this.event(id,'visitor_created');return {rawToken,...this.session(rawToken)};
    });
  }
  remember(session,remember) { this.db.prepare('UPDATE sessions SET remember=?,expires=? WHERE token_hash=?').run(remember?1:0,this.now()+(remember?30:1)*86_400_000,session.token_hash); this.event(session.visitor_id,'remember_changed',{remember}); }
  forget(session) { this.db.prepare('DELETE FROM sessions WHERE visitor_id=?').run(session.visitor_id); this.event(session.visitor_id,'device_forgotten'); }
  newConversation(id) { this.db.prepare("UPDATE visitors SET conversation_id=?,reply=NULL,sales_state='{}',selected_quote=NULL,selected_order=NULL,updated=? WHERE id=?").run(uuid(),this.now(),id);this.event(id,'conversation_started'); }
  profile(id,body) { const current=this.visitor(id).profile;const profile={...current,...validateProfile(body)};this.db.prepare('UPDATE visitors SET profile=?,updated=? WHERE id=?').run(JSON.stringify(profile),this.now(),id);this.event(id,'profile_updated',{fields:Object.keys(body).filter(k=>k!=='consent')});return profile; }
  history(id,limit=40) { const v=this.visitor(id);return this.db.prepare('SELECT role,content,metadata FROM messages WHERE visitor_id=? AND conversation_id=? ORDER BY id DESC LIMIT ?').all(id,v.conversation_id,limit).reverse().map(m=>({...m,metadata:parse(m.metadata)})); }
  opening(id) {const v=this.visitor(id);return this.db.prepare("SELECT content FROM messages WHERE visitor_id=? AND conversation_id=? AND role='user' ORDER BY id LIMIT 2").all(id,v.conversation_id).map(m=>m.content);}
  cachedTurn(id,requestId) { const row=this.db.prepare('SELECT result FROM turns WHERE visitor_id=? AND request_id=?').get(id,requestId);return row?parse(row.result):null; }
  saveTurn(id,requestId,conversationId,message,reply,salesState) {
    return this.transaction(()=>{
      if(this.visitor(id).conversation_id!==conversationId)throw new SalesError('conversation_changed',409);
      const cached=this.cachedTurn(id,requestId);if(cached)return cached;
      for(const [role,content] of [['user',message],['assistant',reply.message]]) this.db.prepare('INSERT INTO messages(visitor_id,conversation_id,role,content,created,metadata) VALUES(?,?,?,?,?,?)').run(id,conversationId,role,content,this.now(),JSON.stringify(role==='assistant'?{presentation:reply.presentation||'conversation',action:reply.flow?.action||null,quoteId:reply.quoteId||null,orderId:reply.orderId||null}:{}));
      const memory=reply.memory||{};
      this.profile(id,Object.fromEntries(Object.entries(memory).filter(([,value])=>value)));
      this.db.prepare('UPDATE visitors SET service=?,reply=?,updated=? WHERE id=?').run(reply.service,JSON.stringify(reply),this.now(),id);
      if(salesState)this.db.prepare('UPDATE visitors SET sales_state=? WHERE id=?').run(JSON.stringify(salesState),id);
      if(salesState&&salesState.quoteId===null&&!salesState.orderId)this.db.prepare('UPDATE visitors SET selected_quote=NULL,selected_order=NULL WHERE id=?').run(id);
      this.db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(id,requestId,conversationId,JSON.stringify(reply));
      this.event(id,'message_completed',{service:reply.service,packageId:reply.packageId||'',intent:reply.intent||'discuss'});return reply;
    });
  }
  quote(id,packageId,config,wantsOffer=false) {
    return this.transaction(()=>{
      const p=config.packages.find(p=>p.id===packageId&&p.enabled);if(!p)throw new SalesError('package_unavailable',409);
      if(p.pricingType==='starting_from')throw new SalesError('scope_required',409);
      const now=this.now();let offer=null;
      if(wantsOffer){
        const eligible=config.offers.filter(o=>o.enabled&&o.packageId===p.id&&Date.parse(o.startsAt)<=now&&Date.parse(o.endsAt)>now).sort((a,b)=>b.discountPercent-a.discountPercent);
        for(const o of eligible){
          const seen=this.db.prepare('SELECT * FROM quotes WHERE visitor_id=? AND offer_id=?').get(id,o.id);
          if(seen){if(seen.expires>now){this.selectQuote(id,seen.id);return this.publicQuote(seen,config);}continue;}
          const last=this.db.prepare('SELECT cooldown_until FROM quotes WHERE visitor_id=? AND offer_id IS NOT NULL ORDER BY created DESC LIMIT 1').get(id);
          if(last?.cooldown_until>now)continue;
          offer=o;break;
        }
        if(!offer)throw new SalesError('no_offer',409);
      } else {
        const previous=this.db.prepare('SELECT * FROM quotes WHERE visitor_id=? AND package_id=? AND offer_id IS NULL ORDER BY created DESC LIMIT 1').get(id,p.id);
        if(previous&&previous.original===p.priceMinor&&previous.currency===p.currency){this.selectQuote(id,previous.id);return this.publicQuote(previous,config);}
      }
      const row={id:uuid(),visitor_id:id,package_id:p.id,offer_id:offer?.id||null,amount:offer?discounted(p,offer.discountPercent):p.priceMinor,original:p.priceMinor,currency:p.currency,snapshot:JSON.stringify(p),expires:offer?Math.min(Date.parse(offer.endsAt),now+offer.windowMinutes*60_000):null,created:now,cooldown_until:offer?now+offer.cooldownHours*3_600_000:null};
      this.db.prepare('INSERT INTO quotes(id,visitor_id,package_id,offer_id,amount,original,currency,snapshot,expires,created,cooldown_until) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(row));this.selectQuote(id,row.id);this.event(id,'quote_created',{quoteId:row.id,offerId:row.offer_id,amount:row.amount});return this.publicQuote(row,config);
    });
  }
  ownedQuote(id,quoteId) { const q=this.db.prepare('SELECT * FROM quotes WHERE id=? AND visitor_id=?').get(quoteId,id);if(!q)throw new SalesError('not_found',404);return q; }
  selectQuote(id,quoteId) {this.ownedQuote(id,quoteId);const order=this.db.prepare('SELECT id FROM orders WHERE quote_id=?').get(quoteId);this.db.prepare('UPDATE visitors SET selected_quote=?,selected_order=? WHERE id=?').run(quoteId,order?.id||null,id);}
  selectOrder(id,orderId) {const order=this.order(id,orderId);this.db.prepare('UPDATE visitors SET selected_order=?,selected_quote=? WHERE id=?').run(orderId,order.quoteId,id);return order;}
  publicQuote(row,config) { const p=parse(row.snapshot);return {id:row.id,packageId:row.package_id,amountMinor:row.amount,originalMinor:row.original,currency:row.currency,offerId:row.offer_id,expiresAt:row.expires,expired:row.expires!==null&&row.expires<=this.now(),depositMinor:Math.ceil(row.amount*config.depositPercent/100),depositPercent:config.depositPercent,package:{id:p.id,service:p.service,placeholder:!!p.placeholder,name:{ar:customerPackageName(p,'ar'),en:customerPackageName(p,'en')},features:p.features}}; }
  checkout(id,quoteId,config,{requireProfile=true}={}) {
    return this.transaction(()=>{
      const q=this.ownedQuote(id,quoteId),existing=this.db.prepare('SELECT id FROM orders WHERE quote_id=?').get(q.id);if(existing)return this.selectOrder(id,existing.id);
      if(!paymentReady(config))throw new SalesError('payment_not_configured',409);
      if(q.expires!==null&&q.expires<=this.now())throw new SalesError('offer_expired',409);
      const p=config.packages.find(p=>p.id===q.package_id&&p.enabled);
      if(!p||p.currency!==q.currency||p.priceMinor!==q.original||q.amount<p.minimumPriceMinor||q.amount<discounted(p,p.maxDiscountPercent))throw new SalesError('quote_changed',409);
      if(q.offer_id&&!config.offers.some(o=>o.id===q.offer_id&&o.enabled&&o.packageId===p.id&&Date.parse(o.endsAt)>this.now()&&Date.parse(o.startsAt)<=this.now()&&discounted(p,o.discountPercent)===q.amount))throw new SalesError('offer_expired',409);
      const profile=this.visitor(id).profile;if(requireProfile&&(!profile.name||!profile.phone))throw new SalesError('profile_required',409);
      const orderId=uuid(),now=this.now();this.db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?)').run(orderId,id,q.id,q.amount,Math.ceil(q.amount*config.depositPercent/100),q.currency,'awaiting_transfer',JSON.stringify(config.payment),now,now);
      this.event(id,'checkout_created',{orderId,quoteId});return this.selectOrder(id,orderId);
    });
  }
  order(id,orderId) {
    const row=this.db.prepare('SELECT * FROM orders WHERE id=? AND visitor_id=?').get(orderId,id);if(!row)throw new SalesError('not_found',404);
    const quote=this.ownedQuote(id,row.quote_id);
    if(['awaiting_transfer','rejected'].includes(row.status)&&quote.expires!==null&&quote.expires<=this.now()){
      row.status='expired';this.db.prepare("UPDATE orders SET status='expired',updated=? WHERE id=?").run(this.now(),row.id);this.event(id,'payment_window_expired',{orderId});
    }
    return {id:row.id,reference:`ILG-${row.id.slice(0,8).toUpperCase()}`,quoteId:row.quote_id,packageId:quote.package_id,amountMinor:row.amount,depositMinor:row.deposit,currency:row.currency,status:row.status,payment:['expired','late_review'].includes(row.status)?null:parse(row.bank),paymentDeadline:quote.expires,proofs:this.db.prepare('SELECT id,mime,created FROM proofs WHERE order_id=? ORDER BY created DESC').all(row.id)};
  }
  addProof(id,orderId,bytes,mime) {
    if(bytes.length>5*1024*1024)throw new SalesError('file_too_large',413);imageType(bytes,mime);
    return this.transaction(()=>{
      const order=this.order(id,orderId);if(!['awaiting_transfer','pending_review','rejected','expired','late_review'].includes(order.status))throw new SalesError('order_closed',409);
      const digest=hash(bytes),existing=this.db.prepare('SELECT id FROM proofs WHERE order_id=? AND sha256=?').get(orderId,digest);
      if(existing)return this.order(id,orderId);
      if(order.proofs.length>=3)throw new SalesError('upload_limit',409);
      this.db.prepare('INSERT INTO proofs VALUES(?,?,?,?,?,?)').run(uuid(),orderId,mime,bytes,digest,this.now());
      const timely=order.paymentDeadline===null||order.proofs.some(p=>p.created<order.paymentDeadline)||this.now()<order.paymentDeadline;
      this.db.prepare('UPDATE orders SET status=?,updated=? WHERE id=?').run(timely?'pending_review':'late_review',this.now(),orderId);this.event(id,'proof_uploaded',{orderId,late:!timely});return this.order(id,orderId);
    });
  }
  proof(id,proofId) {const row=this.db.prepare('SELECT p.* FROM proofs p JOIN orders o ON o.id=p.order_id WHERE p.id=? AND o.visitor_id=?').get(proofId,id);if(!row)throw new SalesError('not_found',404);return row;}
  review(orderId,decision,note='') {
    return this.transaction(()=>{
      const row=this.db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
      if(!row)throw new SalesError('not_found',404);
      if(!['confirm','reject'].includes(decision)||!['pending_review','late_review'].includes(row.status)||!this.db.prepare('SELECT id FROM proofs WHERE order_id=?').get(orderId))throw new SalesError('review_not_allowed',409);
      this.db.prepare('UPDATE orders SET status=?,updated=? WHERE id=?').run(decision==='confirm'?'confirmed':'rejected',this.now(),orderId);this.event(row.visitor_id,'payment_reviewed',{orderId,decision,note:note.slice(0,500)});return this.order(row.visitor_id,orderId);
    });
  }
  snapshot(session,config,language) {
    const id=session.visitor_id,v=this.visitor(id);
    const quoteRow=v.selected_quote?this.ownedQuote(id,v.selected_quote):null;
    const orderRows=this.db.prepare('SELECT id FROM orders WHERE visitor_id=? ORDER BY created DESC').all(id);
    const orders=orderRows.map(row=>{const o=this.order(id,row.id);return {id:o.id,status:o.status,reference:o.reference};});
    const closedBank=new Map(orders.filter(o=>['expired','late_review'].includes(o.status)).map(o=>[o.id,parse(this.db.prepare('SELECT bank FROM orders WHERE id=? AND visitor_id=?').get(o.id,id).bank).account]));
    const expiredText=language==='ar'?'انتهت مهلة التحويل لهذا الطلب؛ بيانات الدفع القديمة محجوبة، وأي إثبات متأخر يحتاج مراجعة يدوية.':'This payment window expired; old bank instructions are hidden and late receipts need manual review.';
    const stalePayment=(orderId,content,action)=>closedBank.has(orderId)&&(action==='payment'||content.includes(closedBank.get(orderId)));
    const messages=this.history(id).map(m=>{
      const oldAttachment=m.metadata.presentation==='proposal'||m.metadata.presentation==='order'&&m.metadata.orderId!==v.selected_order;
      const metadata=oldAttachment?{...m.metadata,presentation:'conversation'}:m.metadata;
      return {...m,metadata,content:m.role==='assistant'?customerFacingText(stalePayment(metadata.orderId,m.content,metadata.action)?expiredText:m.content,config,language):m.content};
    });
    let reply=v.reply&&stalePayment(v.reply.orderId,v.reply.message,v.reply.flow?.action)?{...v.reply,message:expiredText,flow:{stage:'proof',action:'expired_order'}}:v.reply;
    if(reply)reply={...reply,message:customerFacingText(reply.message,config,language)};
    const selectedOrder=v.selected_order?this.order(id,v.selected_order):null;
    if(selectedOrder?.payment)selectedOrder.payment=publicPayment(selectedOrder.payment,language);
    return {csrf:session.csrf,remember:!!session.remember,testMode:hasPlaceholders(config),flow:{stage:v.salesState.stage||'identify',action:v.salesState.lastAction||null},profile:v.profile,messages,reply,packages:config.packages.filter(p=>p.enabled).map(p=>publicPackage(p,language)),quote:quoteRow?this.publicQuote(quoteRow,config):null,order:selectedOrder,orders,paymentReady:!!paymentReady(config),depositPercent:config.depositPercent,serverNow:this.now()};
  }
}
