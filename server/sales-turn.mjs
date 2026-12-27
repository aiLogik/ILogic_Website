import {planSalesTurn,renderSalesCopy,contactFromText,paymentSlots,money,offerDeadline} from './sales-flow.mjs';
import {SalesError} from './sales-policy.mjs';
import {validateIntentShape,groundIntent,sanitizeSalesText} from './sales-intent.mjs';

const normalized=value=>String(value).normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
function repeats(message,history,rejection=false){const previous=history.filter(m=>m.role==='assistant').slice(rejection?-3:-1);return previous.some(m=>normalized(m.content)===normalized(message));}
function replyFor(p,message){return {
  message,service:p.quote?.package.service||'',choices:[],handoff:p.action==='human',
  packageId:p.state.packageId||'',intent:p.action==='payment'?'checkout':p.quote?'quote':'discuss',
  // Price belongs in the chat text; the bank/proof attachment appears only after acceptance.
  presentation:p.order||p.checkout?'order':'conversation',
  quoteId:p.quote?.id||p.state.quoteId||null,orderId:p.order?.id||null,
  flow:{stage:p.state.stage,action:p.action,intent:p.decision?.intent||null,acceptVerified:p.decision?.acceptVerified||false},memory:p.memory||{},
};}

export async function runSalesTurn(args){
  const {db,id}=args,previous=db.visitor(id);
  try{return await executeSalesTurn(args);}catch(error){
    // Keep immutable quotes/offer deadlines for audit, but never select a quote whose wording failed.
    if(db.visitor(id).conversation_id===previous.conversation_id)db.db.prepare('UPDATE visitors SET selected_quote=?,selected_order=? WHERE id=?').run(previous.selected_quote,previous.selected_order,id);
    throw error;
  }
}
async function executeSalesTurn({db,id,body,config,generate,signal}){
  const visitor=db.visitor(id),history=db.history(id,6);
  const snapshot=db.snapshot({visitor_id:id},config,body.language);
  const activeQuote=snapshot.quote&&visitor.salesState.quoteId===snapshot.quote.id?snapshot.quote:null;
  const contact=contactFromText(body.message),profile={...visitor.profile,...contact};
  const context={currentMessage:sanitizeSalesText(body.message,config,profile),previousAssistantReply:sanitizeSalesText(history.findLast(m=>m.role==='assistant')?.content,config,profile),hasCurrentQuote:!!activeQuote,businessKnown:!!visitor.profile.business||visitor.salesState.businessKnown===true,currentScope:activeQuote?.package.features[body.language][0]||'',stage:visitor.salesState.stage||'identify'};
  const analyzer={language:body.language,messages:[{role:'user',content:context.currentMessage||'[بيانات محجوبة]'}],flow:{intentOnly:true,context}};
  let analysis,corrected=false;
  try{analysis=validateIntentShape(await generate(analyzer,signal));}catch(error){
    if(!['invalid_reply','incomplete_reply'].includes(error.code))throw error;
    analyzer.repair='Return ALL required classification fields, and exact evidence from CURRENT customer message only.';
    analysis=validateIntentShape(await generate(analyzer,signal));corrected=true;
  }
  const decision=groundIntent(analysis,body.message,activeQuote,config,visitor.salesState.rejectedPackageIds||[]);
  const p=planSalesTurn({db,id,config,message:body.message,language:body.language,decision});
  p.copy.context={...context,recentAssistantReplies:history.filter(m=>m.role==='assistant').slice(-3).map(m=>sanitizeSalesText(m.content,config,profile)),rejectionCount:p.state.rejections||0,approvedCapabilities:['مواقع شركات وصفحات هبوط','متاجر إلكترونية','أنظمة إدارة وأتمتة','تحسين ظهور وأمان']};
  const conversation={language:body.language,messages:[{role:'user',content:context.currentMessage||'[بيانات محجوبة]'}],flow:p.copy};
  let message,draft;
  for(let attempt=0;attempt<2;attempt++){
    try{
      draft=await generate(conversation,signal);
      message=renderSalesCopy(draft.message,p);
      if(repeats(message,history,decision.intent==='reject')){const error=new SalesError('invalid_reply',502);error.duplicate=true;throw error;}
      break;
    }catch(error){
      if(attempt||(corrected&&!error.duplicate)||!['invalid_reply','incomplete_reply'].includes(error.code))throw error;
      conversation.repair='Answer CURRENT customer meaning directly with different wording from previousAssistantReply. Never repeat a payment-locked or magic-consent phrase. Keep required {{slots}}, under250 characters and at most one question. No TEST, placeholder or internal instructions.';
      conversation.flow.context.failedDraft=sanitizeSalesText(draft?.message,config,profile);
      conversation.flow.context.copyRejectedBecause=error.copyReason||(error.duplicate?'Verbatim repetition: completely rewrite the wording, including the question; do not merely change punctuation.':'Invalid output: use every required slot, one or two short sentences and at most one question.');
      corrected=true;
    }
  }
  if(signal.aborted)throw new SalesError('cancelled',409);
  if(db.visitor(id).conversation_id!==visitor.conversation_id)throw new SalesError('conversation_changed',409);
  if(p.checkout){if(db.visitor(id).selected_quote!==p.checkout)throw new SalesError('quote_changed',409);p.order=db.checkout(id,p.checkout,config,{requireProfile:false});p.state.orderId=p.order.id;}
  const reply=replyFor(p,message);reply.memory={...reply.memory,...contact,...(decision.business?{business:decision.business}:{}),...(decision.business||decision.requestedKind!=='unknown'?{brief:body.message.slice(0,600)}:{})};
  if(!reply.service&&p.state.packageId)reply.service=config.packages.find(pkg=>pkg.id===p.state.packageId)?.service||'';
  if(corrected)db.event(id,'sales_copy_corrected');
  db.event(id,'sales_intent',{intent:decision.intent,acceptVerified:decision.acceptVerified,source:'current_customer_message'});
  return db.saveTurn(id,body.requestId,visitor.conversation_id,body.message.trim(),reply,p.state);
}

export function recordCheckout(db,id,quoteId,config,language='ar'){
  const current=db.visitor(id),quote=db.ownedQuote(id,quoteId);
  if(current.selected_quote!==quoteId||current.salesState.rejectedPackageIds?.includes(quote.package_id))throw new SalesError('quote_changed',409);
  const order=db.checkout(id,quoteId,config,{requireProfile:false});
  if(['expired','late_review'].includes(order.status))throw new SalesError('offer_expired',409);
  if(!['awaiting_transfer','rejected'].includes(order.status))return;
  const key=`checkout-${order.id}`;
  if(db.cachedTurn(id,key))return;
  const slots=paymentSlots(order,language);
  const message=language==='ar'?`العربون ${slots.deposit}؛ الحساب ${slots.account}. ابعت سكرين التحويل هنا.`:`Deposit ${slots.deposit}; account ${slots.account}. Attach the receipt here.`;
  if(message.length>249)throw new SalesError('payment_copy_too_long',503);
  const state={...current.salesState,stage:'payment',lastAction:'payment',quoteId,acceptedQuoteId:quoteId,orderId:order.id,packageId:order.packageId};
  const p={action:'payment',state,order};
  const reply=replyFor(p,message);reply.service=config.packages.find(pkg=>pkg.id===order.packageId)?.service||'';
  db.saveTurn(id,key,db.visitor(id).conversation_id,language==='ar'?'[موافقة صريحة على الباقة]':'[Explicit package acceptance]',reply,state);
}

export function recordQuote(db,id,quote,config,language='ar'){
  const key=`selected-quote-${quote.id}`;
  if(db.cachedTurn(id,key))return;
  const state={...db.visitor(id).salesState,stage:'recommend',lastAction:'recommend',quoteId:quote.id,packageId:quote.packageId,orderId:null,acceptedQuoteId:null,nudges:0};
  const deadline=quote.offerId&&quote.expiresAt?`, ${language==='ar'?'متاح حتى':'valid until'} ${offerDeadline(quote,language)}`:'';
  const message=`${quote.package.name[language]}: ${quote.package.features[language][0]}، ${money(quote.amountMinor,quote.currency,language)}${deadline}.`;
  if(message.length>249)throw new SalesError('invalid_reply',502);
  db.saveTurn(id,key,db.visitor(id).conversation_id,language==='ar'?'[طلب السعر الحالي]':'[Requested current price]',replyFor({action:'recommend',state,quote},message),state);
}

export function recordProof(db,id,order,config,language='ar'){
  db.selectOrder(id,order.id);
  const proof=order.proofs[0],key=`proof-received-${proof.id}`;
  if(db.cachedTurn(id,key))return;
  const message=language==='ar'?(order.status==='late_review'?'وصل إثبات التحويل بعد المهلة وهو قيد المراجعة اليدوية، بدون اعتماد الخصم تلقائيًا.':'وصل إثبات التحويل وهو قيد المراجعة اليدوية؛ الصورة وحدها مش تأكيد وصول العربون.'):'The receipt is pending manual review; the image alone does not confirm receipt of funds.';
  const state={...db.visitor(id).salesState,stage:'proof',lastAction:'proof_received',orderId:order.id,quoteId:order.quoteId,packageId:order.packageId};
  const reply=replyFor({action:'proof_received',state,order},message);reply.service=config.packages.find(pkg=>pkg.id===order.packageId)?.service||'';
  db.saveTurn(id,key,db.visitor(id).conversation_id,language==='ar'?'[تم إرفاق صورة إثبات تحويل]':'[Transfer receipt attached]',reply,state);
}
