// Synthetic test fixtures. Never imported by the application or used as real offers/payment details.
import {loadSalesConfig} from '../../server/sales-policy.mjs';

// The retired seven-package scenario remains useful for testing rejection, scope changes
// and immutable offers. It is not the current builder catalog and cannot enable real sales.
export function legacySalesConfig(){
  const c=loadSalesConfig({environment:'test'});
  c.packages=c.packages.slice(0,7);
  delete c.webBuilder;
  for(const p of c.packages){p.enabled=true;delete p.active;delete p.contentKey;}
  const business=c.packages.find(p=>p.id==='test-business');
  business.features={ar:['موقع متعدد الصفحات مع حجز'],en:['Multi-page website with booking']};
  business.minimumPriceMinor=1080000;business.maxDiscountPercent=10;
  return c;
}
export const testTime=Date.parse('2026-11-21T12:00:00Z');
export function testSalesConfig(){return {
  packages:[{id:'test-store',service:'store',enabled:true,name:{ar:'باقة اختبار فقط',en:'Test package only'},features:{ar:['ميزة اختبار'],en:['Test feature']},priceMinor:10001,minimumPriceMinor:8500,maxDiscountPercent:15,currency:'EGP'}],
  offers:[{id:'test-offer',packageId:'test-store',enabled:true,discountPercent:10,startsAt:new Date(testTime-86400000).toISOString(),endsAt:new Date(testTime+7*86400000).toISOString(),windowMinutes:10,cooldownHours:48}],
  depositPercent:25,payment:{enabled:true,beneficiary:'TEST ONLY — NO TRANSFERS',bank:'TEST FIXTURE',account:'NOT A REAL ACCOUNT',instructions:{ar:'اختبار فقط — لا تحوّل أموالًا',en:'Test only. Do not transfer funds.'}},
};}
export const tinyPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=','base64');

// Transport fixture for the wording-only model; no financial values live in these templates.
export function flowTestCopy(c){
  if(c.flow.intentOnly)return intentFixture(c.flow.context.currentMessage);
  const round=c.flow.context?.previousAssistantReply||'';
  const messages={
    identify:round.includes('نشاطك إيه')?'علشان أختار حل مناسب، بتشتغل في إيه؟':'أنا مساعد ILogik الذكي، نشاطك إيه والموقع مطلوب لإيه؟',
    recommend:'أرشح {{package}}: {{scope}}، السعر {{price}}.',
    confirm:'تمام نبدأ بباقة {{package}} بالسعر المعروض؟',
    await_accept:'لبدء الدفع اكتب موافق على الباقة المعروضة، مش مجرد اكمل.',
    await_accept_again:c.repair?'اختيار الباقة محتاج تأكيد صريح قبل أي دفع.':'الدفع لسه مقفول لحد قبول الباقة صراحة.',
    payment:'العربون {{deposit}}؛ الحساب {{account}}. ابعت سكرين التحويل هنا.',
    identity:round.includes('مساعد ILogik')?'أنا المساعد الذكي لشركة ILogik، أساعدك تختار الحل المناسب. إيه المطلوب توضيحه؟':'أنا مساعد ILogik الذكي، أساعدك في المواقع والمتاجر. محتاج توضح إيه؟',
    capabilities:'بنقدم مواقع ومتاجر وأنظمة لإدارة الشغل. نشاطك إيه؟',
    reject_alternative:'هنستبعد الاختيار السابق، البديل {{package}}: {{scope}} بسعر {{price}}. مناسب لاحتياجك؟',
    rejection_ack:'اختيار الصفحة الواحدة مستبعد بالفعل، والاختيار الحالي متعدد الصفحات. محتاج حجز معاه؟',
    reject_clarify:round.includes('المطلوب')?'فاهم رفضك، محتاج موقع تعريفي ولا متجر؟':round.includes('متجر')?'مش هرجع للاختيار اللي رفضته، إيه المطلوب يختلف في الموقع؟':'تمام، إيه المطلوب بدل الاختيار السابق؟',
    requirements:round.includes('موقع تعريفي')?'حدد لي الاستخدام المطلوب علشان أختار بديل مناسب؟':'الاختيار المرفوض مستبعد، محتاج موقع تعريفي ولا متجر؟',
    question:'أقدر أوضح المطلوب قبل أي قرار. إيه الجزء اللي محتاج تعرفه؟',
    quote_answer:'سعر {{package}} هو {{price}}. محتاج توضيح لنطاقها؟',
    other:round.includes('أفهمك')?'خلينا نرجع لاحتياجك ونوضحه بهدوء.':'واضح إني فهمتك غلط، أنا هنا علشان أفهمك وأساعدك.',
    order_change:'نراجع التعديل المطلوب قبل أي خطوة جديدة. إيه المطلوب تغييره؟',
    objection_lower:'فاهمك، البديل الأقل {{package}}: {{scope}} بسعر {{price}}، {{label}}.',
    objection_no_lower:'خد وقتك، مفيش باقة أقل مناسبة لنفس المطلوب.',
    objection_repeat:'تقدر تأجل القرار براحتك، السعر متاح للمراجعة لاحقًا.',
    real_offer:'العرض المتاح {{package}}: {{scope}} بسعر {{price}} حتى {{expiry}}.',
    price_refreshed:'العرض القديم انتهى، السعر الحالي {{package}}: {{scope}} بسعر {{price}}.',
    no_offer:'مفيش عرض حقيقي متاح للطلب ده حاليًا.',
    await_proof:'ابعت سكرين التحويل هنا في الشات علشان يدخل المراجعة.',
    review_pending:'الإثبات قيد المراجعة اليدوية، ولسه مفيش تأكيد لوصول العربون.',
    expired_order:'مهلة الطلب انتهت، والإثبات المتأخر يحتاج مراجعة يدوية.',
    proof_rejected:'الإثبات محتاج تصحيح، تقدر ترفعه من نفس الطلب.',
    confirmed:'العربون اتأكد بعد المراجعة اليدوية.',
    unavailable:'مفيش باقة معتمدة مناسبة حاليًا، ومش هعرض سعر غير معتمد.',
    payment_unavailable:'الدفع غير مفعّل حاليًا، فلا تحوّل أي مبلغ.',
    human:'تقدر تتواصل مع الفريق من صفحة تواصل معنا.',
  };
  let message=messages[c.flow.action];
  if(c.repair&&message)message=message.includes('؟')?message.replace('؟',' بالتحديد؟'):'خلينا نوضح: '+message;
  return {message};
}

// Unit-test classifier fixture only. Production intent classification always uses the model.
export function intentFixture(message){
  const t=String(message).replace(/[أإآ]/g,'ا').toLowerCase();
  const v={intent:'other',evidence:message,questionKind:'none',business:'',requestedKind:'unknown',kindEvidence:''};
  if(/شركة|شركه|محل|عيادة|عياده|مكتب/.test(t))v.business=message.match(/(?:شركة|شركه|محل|عيادة|عياده|مكتب)\s+[^،,]{1,60}/)?.[0]||'';
  if(/erp|crm/.test(t))v.requestedKind='unsupported';
  else if(/مش.*(?:صفحة|صفحه).*واحد|متعدد|حجز|صفحات/.test(t))v.requestedKind='business';
  else if(/متجر/.test(t)&&!/بدون متجر|مش عايز متجر/.test(t))v.requestedKind='store';
  else if(/صفحة|صفحه|موقع تعريفي/.test(t))v.requestedKind='landing';
  if(v.requestedKind!=='unknown')v.kindEvidence=message;
  if(/مش موافق|مش عايز|^لا$|^لأ$|غالي/.test(t))v.intent='reject';
  else if(/موافق|^نعم$|^تمام$|^ماشي$|^اتفقنا$|^يلا$|اشتغل|عايز ابدا|ادفع فين|yes|i agree|i accept/.test(t))v.intent='accept';
  else if(/مين/.test(t)){v.intent='question';v.questionKind='identity';v.requestedKind='unknown';v.kindEvidence='';}
  else if(/تعرف تعمل|تقدر تعمل|ايه تاني|اي كمان/.test(t)){v.intent='question';v.questionKind='capabilities';v.requestedKind='unknown';v.kindEvidence='';}
  else if(/خصم|تخفيض/.test(t)){v.intent='question';v.questionKind='discount';}
  else if(/سعر|بكام/.test(t)){v.intent='question';v.questionKind='price';}
  return v;
}
