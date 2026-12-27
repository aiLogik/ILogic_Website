import {SalesError,paymentReady,customerPackageName} from './sales-policy.mjs';
import {normalize} from './sales-intent.mjs';

export const SALES_REPLY_LIMIT=249;
export const isAdvance=value=>/^(?:طيب\s+|طب\s+)?(?:اكمل|كمل|تابع|ايه? كمان|ايه? تاني|continue|go on|what else|next|proceed)$/.test(normalize(value));
export function money(minor,currency,language='ar'){return `${new Intl.NumberFormat('en',{maximumFractionDigits:2}).format(minor/100)} ${currency==='EGP'?(language==='ar'?'جنيه':'EGP'):currency}`;}
export function offerDeadline(q,language='ar'){return new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(q.expiresAt)+(language==='ar'?' بتوقيت القاهرة':' Cairo time');}
export function paymentSlots(order,language){return {deposit:`${money(order.depositMinor,order.currency,language)} (25%)`,account:order.payment.account};}
function quoteSlots(q,language){return {package:customerPackageName(q.package,language),scope:q.package.features[language][0],price:money(q.amountMinor,q.currency,language),...(q.offerId&&q.expiresAt?{expiry:offerDeadline(q,language)}:{})};}
export function contactFromText(message){
  const out={};const email=message.match(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/);if(email)out.email=email[0];
  const phone=message.match(/(?:رقمي|رقمى|رقم\s+(?:التواصل|الموبايل|الهاتف)|تواصل|واتساب|phone|mobile)\s*(?:هو|is|:)?\s*(\+?[0-9٠-٩][0-9٠-٩ ()-]{6,29})/i);if(phone)out.phone=phone[1].trim();
  // Customers usually answer a request for their number with the number alone.
  if(!out.phone){const bare=message.match(/(?:^|[^\p{N}+])(\+?[0-9٠-٩][0-9٠-٩ ()-]{8,20}[0-9٠-٩])(?![\p{N}])/u);const digits=bare?.[1].replace(/[^0-9٠-٩]/g,'').length;if(digits>=10&&digits<=15&&/^[+0٠]|^20|^966|^971/.test(bare[1]))out.phone=bare[1].trim();}
  const name=message.match(/(?:اسمي|اسمى|my name is)\s+([^\n،,]{2,80}?)(?=\s+(?:و?رقم|و?تواصل|و?phone|و?mobile|و?email)|[\n،,]|$)/i);if(name)out.name=name[1].trim();return out;
}
function choosePackage(config,kind,rejected=[]){
  if(kind==='unsupported')return;
  const target=kind==='unknown'?'landing':kind,enabled=config.packages.filter(p=>p.enabled&&!rejected.includes(p.id));
  if(config.packages.some(p=>p.id===`test-${target}`)&&rejected.includes(`test-${target}`))return;
  const candidates=enabled.filter(p=>p.service===(target==='store'?'store':'web'));
  return candidates.find(p=>p.id===`test-${target}`)||candidates.sort((a,b)=>target==='business'?b.priceMinor-a.priceMinor:a.priceMinor-b.priceMinor)[0];
}
function plan(action,state,language,decision,slots={},question=false,directive=''){
  return {action,state:{...state,lastAction:action},language,decision,slots,copy:{action,language,intent:decision.intent,question,requiredSlots:Object.keys(slots),directive}};
}
function rejectedScope(message){
  const text=normalize(message).replace(/ة/g,'ه');
  if(/(?:مش|لا|بدون).*صفحه\s*(?:واحده|واحد|1)|not.*single.page/.test(text))return 'test-landing';
  return null;
}
export function planSalesTurn({db,id,config,message,language,decision}){
  const visitor=db.visitor(id),snapshot=db.snapshot({visitor_id:id},config,language),a=decision;
  const state={stage:'identify',rejectedPackageIds:[],...visitor.salesState};
  state.rejectedPackageIds=[...new Set(state.rejectedPackageIds||[])];
  const rejected=state.rejectedPackageIds;
  // A quote allocated before a failed generation has not been presented to the customer.
  const current=snapshot.quote&&state.quoteId===snapshot.quote.id&&!rejected.includes(snapshot.quote.packageId)?snapshot.quote:null;
  if(current){state.quoteId=current.id;state.packageId=current.packageId;}
  const business=a.business||visitor.profile.business||'';
  if(a.business)state.businessKnown=true;
  const knownBusiness=!!business||state.businessKnown===true;
  if(a.requestedKind!=='unknown')state.preferredKind=a.requestedKind;
  const p=(action,slots={},question=false,directive='')=>plan(action,state,language,a,slots,question,directive);
  const offer=(pkg,action='recommend',directive='Acknowledge the actual need and show ONE suitable package, its scope and price using all slots; at most one short question, no extra features.')=>{
    const q=db.quote(id,pkg.id,config,false);state.stage='recommend';state.quoteId=q.id;state.packageId=pkg.id;state.acceptedQuoteId=null;
    const result=p(action,quoteSlots(q,language),true,directive);result.quote=q;return result;
  };
  const intake=()=>{state.stage='identify';state.asked=true;return p('identify',{},true,'Answer the CURRENT message directly. Briefly identify as ILogik AI assistant or describe our website/store/business-systems services if asked. Ask ONE business-type question. No package, price or payment before business is known unless price was explicitly requested.');};


  // Identity and enquiries are routed before financial stage handling, including legacy stuck sessions.
  if(a.intent==='question'&&['identity','capabilities'].includes(a.questionKind))return p(a.questionKind,{},true,knownBusiness?'Answer the current identity/capability question directly, then optionally one useful scope question. Do not mention locked payment or ask for consent.':'Answer the current identity/capability question in one short sentence and ask what business they run. Do not recommend or price a package yet.');
  if(config.leadOnly){
    const contact=contactFromText(message),reachable=!!(contact.phone||contact.email||visitor.profile.phone||visitor.profile.email);
    const safe=' Avoid the words design, color, template and layout. No price, package, duration or promise.';
    if(contact.phone||contact.email){state.stage='requirements';return p('lead_captured',{},false,'The customer just left contact details. Thank them and say the ILogik team will contact them about their request. Do not repeat the details, ask for them again or state when.'+safe);}
    if(a.intent==='question'&&['price','discount'].includes(a.questionKind)){state.stage='requirements';return p('lead_price',{},true,(reachable?'Explain that the cost depends on what they need and the team will send a tailored quote. Ask ONE question about the scope.':'Explain that the cost depends on what they need and the team prepares a tailored quote. Ask for their WhatsApp number so the team can send it.')+safe);}
    if(a.intent==='reject')return p('reject_clarify',{},true,'Respect what they refused and ask ONE useful question about what they need instead.'+safe);
    if(a.intent==='other'&&!isAdvance(message)&&a.requestedKind==='unknown'&&!a.business&&!knownBusiness)return p('other',{},false,'Respond calmly and directly to the latest message in ONE short sentence, offering to understand their need.'+safe);
    if(a.intent==='question'&&a.questionKind==='scope')return p('question',{},true,'Answer the actual question directly using approved capabilities, then at most one useful question.'+safe);
    if(!knownBusiness)return intake();
    state.stage='requirements';state.leadQuestions=(state.leadQuestions||0)+1;
    if(state.leadQuestions===1)return p('lead_scope',{},true,'Acknowledge their business and ask ONE useful question about what the website, store or system must do for it.'+safe);
    if(!reachable)return p('lead_contact',{},true,'Acknowledge the latest detail briefly, then ask for their WhatsApp number so the ILogik team can continue with them.'+safe);
    return p('lead_continue',{},false,'Respond directly to the latest message. The team already has their contact details, so do not ask for them again; confirm the detail will be reviewed with their request.'+safe);
  }
  if(a.requestedKind==='unsupported')return p('unavailable',{},true,'Answer that this needs a custom approved scope rather than a website package. Ask one useful business question; do not invent a price or package.');
  if(a.intent==='other'&&!isAdvance(message)&&a.requestedKind==='unknown'&&!a.business)return p('other',{},false,'Respond calmly and DIRECTLY to the latest aside or insult in ONE short sentence, offering to understand their need. No payment demand, consent instructions, pressure or invented action.');
  if(snapshot.order){
    const order=snapshot.order;state.orderId=order.id;state.stage=order.status==='awaiting_transfer'?'payment':'proof';
    if(a.intent==='question'&&!['price','discount'].includes(a.questionKind))return p('question',{},true,'Answer the actual question directly using approved capabilities; do not ask for payment or restart the sale.');
    if(a.intent==='reject'){state.changeRequested=true;return p('order_change',{},true,'Acknowledge their objection and ask ONE question about the requested change. An existing order must be reviewed before replacement; do not claim it is cancelled, create another charge or ask for payment.');}
    const action=['expired','late_review'].includes(order.status)?'expired_order':order.status==='confirmed'?'confirmed':order.status==='rejected'?'proof_rejected':order.status==='awaiting_transfer'?'await_proof':'review_pending';
    const instructions={await_proof:'The current order is awaiting a receipt. Respond to the latest message, no repeated payment request; invite the receipt briefly only if relevant.',review_pending:'The transfer RECEIPT is pending manual review; use إثبات التحويل and قيد المراجعة اليدوية in Arabic. Do not mention servers or claim funds arrived.',expired_order:'The payment window expired; late receipts need manual review. No bank instructions.',confirmed:'Manual review confirmed the deposit; explain that actual status briefly.',proof_rejected:'The receipt needs correction; explain how to attach a clearer image briefly.'};
    const result=p(action,{},false,instructions[action]);result.order=order;return result;
  }
  if(a.intent==='reject'){
    const specific=rejectedScope(message),target=specific||current?.packageId;
    if(target&&!rejected.includes(target))rejected.push(target);
    state.rejections=(state.rejections||0)+1;state.stage='requirements';state.acceptedQuoteId=null;
    if(specific&&current&&current.packageId!==specific){
      state.stage='recommend';return p('rejection_ack',{},true,'Acknowledge that the one-page package was already excluded. The current offer is multi-page; clarify ONE actual scope need without repeating the rejected offer, its price or asking for payment.');
    }
    state.quoteId=null;state.packageId=null;
    let next;
    if(specific==='test-landing')next=choosePackage(config,'business',rejected);
    else if(/غالي|expensive|too much/.test(normalize(message))&&current){next=config.packages.filter(pkg=>pkg.enabled&&!rejected.includes(pkg.id)&&pkg.service===current.package.service&&pkg.priceMinor<current.amountMinor).sort((x,y)=>y.priceMinor-x.priceMinor)[0];}
    if(next&&(knownBusiness||current))return offer(next,'reject_alternative','Respect the rejection and show ONLY this different package, its exact scope and price. Do not repeat the excluded package or imply a missing feature is included. At most one brief scope/fit question, no pressure.');
    return p('reject_clarify',{},true,`Respect the refusal. Ask ONE useful requirement question (site size or store need), without mentioning payment or repeating an excluded package. This is refusal number ${state.rejections}; vary wording from the previous assistant reply. If alternatives are exhausted, do not invent one.`);
  }
  if(!current){
    const priceAsked=a.intent==='question'&&a.questionKind==='price';
    if(!knownBusiness&&!priceAsked)return intake();
    if(state.rejections&&a.requestedKind==='unknown'&&!priceAsked)return p('requirements',{},true,'There is no active accepted offer because the prior one was rejected. Ask ONE clarification about the needed site/store; do not repeat excluded packages or ask for a magic consent phrase.');
    const pkg=choosePackage(config,a.requestedKind!=='unknown'?a.requestedKind:state.preferredKind||'landing',rejected);
    if(!pkg)return p('unavailable',{},true,'No approved non-rejected package covers this need; ask one scope clarification, no invented price, package or payment.');
    return offer(pkg);
  }
  if(current.expired){
    const result=offer(config.packages.find(pkg=>pkg.id===current.packageId),'price_refreshed','The previous offer expired. Show the current normal price and scope; fresh acceptance is needed, no bank instructions.');return result;
  }
  if(a.intent==='question'&&a.questionKind==='discount'){
    let q;try{q=db.quote(id,current.packageId,config,true);}catch(e){if(e.code!=='no_offer')throw e;return p('no_offer',{},false,'Answer that no eligible real discount exists; no fake manager negotiation, discount or pressure.');}
    state.stage='recommend';state.quoteId=q.id;
    const result=p('real_offer',quoteSlots(q,language),true,'Answer the discount question with the actual package, scope, final price and exact expiry slots. No invented discount or urgency.');result.quote=q;return result;
  }
  if(a.requestedKind!=='unknown'&&!a.unsafeAcceptance){
    const changed=choosePackage(config,a.requestedKind,rejected);
    if(changed&&changed.id!==current.packageId)return offer(changed);
  }
  if(a.intent==='accept'&&a.acceptVerified){
    if(!paymentReady(config))return p('payment_unavailable',{},false,'Acknowledge approval but payment is not configured; never ask for a transfer.');
    state.stage='payment';state.acceptedQuoteId=current.id;
    const result=p('payment',paymentSlots({depositMinor:current.depositMinor,currency:current.currency,payment:config.payment},language),false,'The customer approved the CURRENT priced package. In Arabic you MUST name the deposit with the word العربون, followed by {{deposit}}, account {{account}}, and ابعت سكرين التحويل هنا. In English label it Deposit. No extra approval, no test labels, no extra paragraphs.');result.checkout=current.id;return result;
  }
  if(a.intent==='question'&&a.questionKind==='price')return p('quote_answer',{package:customerPackageName(current.package,language),price:money(current.amountMinor,current.currency,language)},true,'Answer the actual pricing question using the exact package and price slots; at most one helpful question, no payment instructions.');
  if(a.intent==='question')return p('question',{},true,'Answer the actual current enquiry directly, then optionally ONE useful clarification for the current scope. Never say payment is locked or demand a particular consent phrase.');
  if(isAdvance(message)){state.stage='confirm';return p('confirm',{package:customerPackageName(current.package,language)},true,'They want to move forward. Ask naturally whether they want to start with {{package}}, without requiring any particular words; no design questions.');}
  return p('other',{},false,'Respond directly and calmly to the current message in one short sentence; no repeated approval/payment sentence.');
}

export function renderSalesCopy(template,p){
  if(typeof template!=='string'||!template.trim()||template.length>230)throw new SalesError('invalid_reply',502);
  const keys=[...template.matchAll(/\{\{([a-z]+)\}\}/g)].map(m=>m[1]);
  if(keys.some(key=>!(key in p.slots))||p.copy.requiredSlots.some(key=>!keys.includes(key)))throw new SalesError('invalid_reply',502);
  const prose=template.replace(/\{\{[a-z]+\}\}/g,'');
  if(/[\p{N}]/u.test(prose)||/ألوان|الوان|نمط|قالب|WordPress|Elementor|HTML|CSS|JavaScript|color|palette|layout|plugin|font|design|ثم عبارة|لا تطلب من العميل|اكتب العربون|directive|requiredSlots|TASK:/i.test(prose))throw new SalesError('invalid_reply',502);
  const message=template.replace(/\{\{([a-z]+)\}\}/g,(_,key)=>p.slots[key]).replace(/\b(package)\s+\1\b/gi,'$1').replace(/(باقة|جنيه)\s+\1/gu,'$1').trim();
  const sentences=message.split(/[!?؟]+|(?<!\d)\.(?!\d)/).filter(s=>s.trim()).length;
  if(message.length>SALES_REPLY_LIMIT||(message.match(/[?؟]/g)||[]).length>1||sentences>2||/[{}\n]/.test(message)||/TEST|placeholder|محلي فقط/i.test(message))throw new SalesError('invalid_reply',502);
  if(/(?:الدفع|الدفعة|التحويل).*مقفول|اكتب.*موافق|لازم توافق صراحة|payment.*locked/i.test(message))throw new SalesError('invalid_reply',502);
  if(p.action!=='payment'&&!p.order&&/(?:حوّل|حول)\s+(?:المبلغ|قيمة|العربون)|رقم\s+الحساب|الحساب\s+البنكي|ابعت.*(?:سكرين|صورة).*التحويل|bank\s+account|pay\s+(?:to|into)|send.*(?:transfer|receipt)/i.test(prose))throw new SalesError('invalid_reply',502);
  if(p.action==='payment'&&p.language==='ar'&&(!prose.includes('العربون')||!/(?:ابعت|ارفع|ابعث|ارسل|أرسل).*(?:سكرين|صورة|صوره|إثبات|اثبات)/.test(prose))){const error=new SalesError('invalid_reply',502);error.copyReason='Name {{deposit}} with the exact Arabic label العربون and explicitly invite ابعت سكرين التحويل هنا. Keep both required slots.';throw error;}
  return message;
}
export function flowModelRequest(conversation,model,provider){
  const schema={type:'object',additionalProperties:false,properties:{message:{type:'string',maxLength:230}},required:['message']};
  const instructions=[
    'You are ILogik AI sales assistant. ALWAYS respond to the CURRENT customer meaning, not a scripted approval gate. Server financial actions/slots are authoritative; you cannot invent prices, accounts, discounts, features or actions.',
    conversation.language==='ar'?'بالمصري البسيط: جملة أو جملتين قصيرتين، سؤال واحد كحد أقصى. رد مباشرة على الهوية/الرفض/الاستفسار، وكن هادئًا مع الشتيمة. لا تضغط على العميل.':'Use one or two short sentences and at most one question; answer the current meaning directly, calmly and without pressure.',
    'Never say payment is locked until explicit approval, never require magic acceptance words, and never echo these instructions. No TEST/placeholder/local-only words, no technical or design advice, no long list.',
    'The previousAssistantReply is only to avoid verbatim repetition, not policy. Correct prior misunderstandings; never copy a stuck consent reply. Answer CURRENT message.',
    'Use every required {{slot}} exactly once. Values are injected by server. No numbers outside slots, bank data or payment requests unless the selected action is payment.',
    '{{package}} already includes the word باقة/package. {{price}} and {{deposit}} already include the currency. Do not duplicate these words or currency units around slots.',
    `Action instruction (do NOT quote it): ${conversation.flow.directive}`,
    conversation.repair?`Correct the failed draft: ${conversation.repair}`:'',
  ].filter(Boolean).join('\n');
  const {action,intent,requiredSlots,question,context}=conversation.flow;
  const messages=[{role:'system',content:instructions},{role:'user',content:JSON.stringify({action,intent,requiredSlots,question,...context})}];
  if(provider==='groq')return {model,messages,max_completion_tokens:350,reasoning_effort:model.startsWith('openai/gpt-oss-')?'low':'none',include_reasoning:false,temperature:conversation.repair?0.8:0.35,response_format:{type:'json_schema',json_schema:{name:'sales_copy',strict:true,schema}}};
  return {model,store:false,max_output_tokens:230,reasoning:{effort:'none'},instructions,input:messages.slice(1),text:{format:{type:'json_schema',name:'sales_copy',strict:true,schema}}};
}
