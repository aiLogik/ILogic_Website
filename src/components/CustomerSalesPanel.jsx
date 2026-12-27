import {useEffect,useState} from 'react';
import {useLocale} from '../i18n/useLocale';

// Shown only inside the assistant's explicitly requested priced proposal/order response.
export default function CustomerSalesPanel({sales,onAction,onContinue,busy}){
  const {t,language}=useLocale();const [clock,setClock]=useState(()=>sales.serverNow),[file,setFile]=useState(null),[fileError,setFileError]=useState(false);
  const q=sales.quote,order=sales.order;
  const deadline=order?.paymentDeadline??q?.expiresAt;
  useEffect(()=>{if(!deadline)return;const offset=sales.serverNow-Date.now(),timer=setInterval(()=>setClock(Date.now()+offset),1000);return()=>clearInterval(timer);},[deadline,sales.serverNow]);
  const expired=q?.expired||q?.expiresAt!==null&&q?.expiresAt!==undefined&&clock>=q.expiresAt;
  const orderState=['awaiting_transfer','rejected'].includes(order?.status)&&order.paymentDeadline!==null&&order.paymentDeadline<=clock?'expired':order?.status;
  const money=(minor,currency)=>new Intl.NumberFormat(language,{style:'currency',currency}).format(minor/100);
  const upload=e=>{e.preventDefault();if(!file||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){setFileError(true);return;}setFileError(false);onAction('/proof',{orderId:order.id},file);};
  if(!q&&!order)return null;
  return <div className="conversation-transaction" aria-label={t(order?'chat.orderDetails':'chat.proposalDetails')} aria-busy={busy}>
    {!order&&q&&<><div className="conversation-price-lines"><p><strong>{q.package.name[language]}</strong></p><ul>{q.package.features[language].map(f=><li key={f}>{f}</li>)}</ul><p>{t('chat.price')}: {q.offerId&&<del>{money(q.originalMinor,q.currency)}</del>} <strong>{money(q.amountMinor,q.currency)}</strong></p><p>{t('sales.deposit')} {q.depositPercent}%: {money(q.depositMinor,q.currency)}</p>{q.offerId&&<p>{expired?t('sales.expired'):<>{t('sales.expires')} <time dateTime={new Date(q.expiresAt).toISOString()}>{new Intl.DateTimeFormat(language,{dateStyle:'medium',timeStyle:'short'}).format(q.expiresAt)}</time></>}</p>}</div>
      <div className="conversation-transaction-actions"><button type="button" disabled={busy} onClick={()=>onAction('/quote',{packageId:q.packageId,offer:!expired})}>{t(expired?'sales.regularPrice':'sales.checkOffer')}</button>{sales.paymentReady&&!expired&&(sales.profile.name&&sales.profile.phone?<button type="button" disabled={busy} onClick={()=>onAction('/checkout',{quoteId:q.id,accept:true})}>{t('chat.acceptPrice')}</button>:<button type="button" disabled={busy} onClick={onContinue}>{t('chat.continueOrder')}</button>)}</div>
      {!sales.paymentReady&&<p className="conversation-transaction-note">{t('sales.paymentPending')}</p>}
    </>}
    {order&&<><p><strong>{t('sales.order')} <bdi>{order.reference}</bdi></strong></p><p role="status">{t(`sales.status.${orderState}`)}</p>
      <p>{t('sales.deposit')} 25%: <strong>{money(order.depositMinor,order.currency)}</strong></p>
      {order.payment&&['awaiting_transfer','rejected'].includes(orderState)?<><dl>{[['beneficiary',order.payment.beneficiary],['bank',order.payment.bank],['account',order.payment.account]].map(([key,value])=><div key={key}><dt>{t(`sales.${key}`)}</dt><dd dir="auto">{value}</dd></div>)}</dl><p>{order.payment.instructions?.[language]}</p><p>{t('sales.transferReference')}</p></>:['expired','late_review'].includes(orderState)&&<p>{t('sales.lateProofHelp')}</p>}
      {orderState==='expired'&&<button type="button" disabled={busy} onClick={()=>onAction('/quote',{packageId:order.packageId,offer:false})}>{t('sales.regularPrice')}</button>}
      {order.proofs.length>0&&<ul>{order.proofs.map((proof,index)=><li key={proof.id}><a href={`/api/project-assistant/proof/${proof.id}`} download>{t('sales.proof')} {index+1}</a></li>)}</ul>}
      {orderState!=='confirmed'&&<form onSubmit={upload}><label>{t('sales.upload')}<input type="file" accept="image/png,image/jpeg,image/webp" required onChange={e=>{setFile(e.target.files?.[0]||null);setFileError(false);}}/></label><p className="conversation-transaction-note">{t('sales.uploadHelp')}</p>{fileError&&<p role="alert">{t('sales.error.invalid_image')}</p>}<button type="submit" disabled={busy||!file}>{t('sales.submitProof')}</button></form>}
      <button type="button" disabled={busy} onClick={()=>onAction('/session')}>{t('sales.refresh')}</button>
    </>}
  </div>;
}
