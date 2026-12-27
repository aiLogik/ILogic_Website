import {useCallback,useEffect,useId,useImperativeHandle,useRef,useState} from 'react';
import {useLocale} from '../i18n/useLocale';
import {LocalizedLink as Link} from '../i18n/LocalizedLink';
import {requestProjectAdvice,salesRequest} from '../data/projectAssistant';
import CustomerSalesPanel from './CustomerSalesPanel';

function SendIcon(){return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>;}
function GuideSymbol({className=''}){return <span className={`guide-symbol ${className}`} aria-hidden="true"><svg width="32" height="32" viewBox="0 0 40 40" fill="none"><path d="M10 11h10v10H10zM20 21h10v10H20z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="M25 7v8m-4-4h8M11 25v7m-3.5-3.5h7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><circle cx="30" cy="21" r="2" fill="currentColor"/></svg></span>;}
function TopicIcon({name}){return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name==='web'?<><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01M7 13h4m-4 3h8"/></>:name==='store'?<><path d="m4 9 2-5h12l2 5M5 12v8h14v-8M9 20v-5h6v5"/><path d="M4 9v1a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0V9Z"/></>:name==='automation'?<><rect x="8" y="3" width="8" height="6" rx="2"/><path d="M12 9v4M6 16v-3h12v3"/><rect x="3" y="16" width="6" height="5" rx="1.5"/><rect x="15" y="16" width="6" height="5" rx="1.5"/></>:<><path d="M9 9a3 3 0 1 1 5 2.2c-1.4 1-2 1.3-2 2.8M12 18h.01"/><path d="M5 20 3 21l1-5a9 9 0 1 1 3 3Z"/></>}</svg>;}
const starterTopics=['web','store','unsure'];
const welcomeTopics=['web','store','automation','unsure'];
function ProjectGuide({className,ref,showTestBadge=true}){
  const {t,language}=useLocale(),id=useId();
  const dialog=useRef(null),launcher=useRef(null),input=useRef(null),stream=useRef(null),menu=useRef(null),follow=useRef(true);
  const sessionPromise=useRef(null),activeRequest=useRef(null),lastAttempt=useRef(null);
  const externalLauncher=useRef(null);
  const [open,setOpen]=useState(false),[draft,setDraft]=useState(''),[sales,setSales]=useState(null),[messages,setMessages]=useState([]),[reply,setReply]=useState(null);
  const [pending,setPending]=useState(false),[pendingText,setPendingText]=useState(''),[error,setError]=useState(''),[salesBusy,setSalesBusy]=useState(false),[salesError,setSalesError]=useState('');
  useImperativeHandle(ref,()=>({openDraft(text,trigger){if(activeRequest.current)return;externalLauncher.current=trigger;setDraft(text.slice(0,600));setOpen(true);}}));
  const applySession=useCallback(value=>{setSales(value);setMessages(value.messages);setReply(value.reply);return value;},[]);
  const ensureSession=useCallback(()=>{
    if(sales)return Promise.resolve(sales);
    if(!sessionPromise.current)sessionPromise.current=salesRequest('/session',{language}).then(applySession).catch(e=>{sessionPromise.current=null;throw e;});
    return sessionPromise.current;
  },[sales,language,applySession]);
  const invalidate=()=>{sessionPromise.current=null;setSales(null);setMessages([]);setReply(null);};
  useEffect(()=>{if(open)ensureSession().catch(e=>setError(e.code||'unavailable'));},[open,ensureSession]);
  useEffect(()=>{
    if(!open)return;
    const node=dialog.current,overflow=document.body.style.overflow;node.showModal();document.body.style.overflow='hidden';follow.current=true;(input.current?.value?input.current:node.querySelector('h2'))?.focus({preventScroll:true});
    return()=>{node.close();document.body.style.overflow=overflow;};
  },[open]);
  useEffect(()=>{if(stream.current&&follow.current)stream.current.scrollTop=stream.current.scrollHeight;},[messages,pending,error,salesBusy,open]);
  useEffect(()=>{if(input.current){input.current.style.height='auto';input.current.style.height=Math.min(input.current.scrollHeight,136)+'px';}},[draft,open]);
  useEffect(()=>()=>activeRequest.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;const viewport=window.visualViewport;if(!viewport)return;
    const resize=()=>{dialog.current?.style.setProperty('--conversation-height',viewport.height+'px');dialog.current?.style.setProperty('--conversation-top',viewport.offsetTop+'px');};
    resize();viewport.addEventListener('resize',resize);viewport.addEventListener('scroll',resize);return()=>{viewport.removeEventListener('resize',resize);viewport.removeEventListener('scroll',resize);};
  },[open]);
  const cancel=()=>{activeRequest.current?.abort();activeRequest.current=null;setPending(false);setPendingText('');};
  const send=async text=>{
    setOpen(true);const value=text.trim().slice(0,600);if(!value||activeRequest.current||salesBusy)return;
    const controller=new AbortController();activeRequest.current=controller;follow.current=true;setPending(true);setPendingText(value);setError('');setSalesError('');setDraft('');
    try{
      const current=await ensureSession();if(controller.signal.aborted)return;
      const requestId=error&&lastAttempt.current?.message===value?lastAttempt.current.id:crypto.randomUUID();lastAttempt.current={message:value,id:requestId};
      const result=await requestProjectAdvice({language,message:value,csrf:current.csrf,requestId,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(result.sales)applySession(result.sales);else{setMessages(p=>[...p,{role:'user',content:value},{role:'assistant',content:result.message}]);setReply(result);}
    }catch(e){if(['session_required','forbidden'].includes(e.code))invalidate();if(!controller.signal.aborted){setError(e.code||'unavailable');setDraft(value);}}
    finally{if(activeRequest.current===controller){activeRequest.current=null;setPending(false);setPendingText('');input.current?.focus();}}
  };
  const act=async(route,body,file,method)=>{
    if(salesBusy||pending)return false;setSalesBusy(true);setSalesError('');follow.current=true;
    try{
      const current=await ensureSession(),value=await salesRequest(route,{language,csrf:current.csrf,body,file,method});
      if(method==='DELETE'){cancel();setOpen(false);invalidate();setDraft('');dialog.current.close();}else applySession(value);
      return true;
    }catch(e){if(['session_required','forbidden'].includes(e.code))invalidate();setSalesError(e.code||'generic');return false;}finally{setSalesBusy(false);}
  };
  const reset=async()=>{menu.current.open=false;cancel();setError('');setDraft('');lastAttempt.current=null;if(sales)await act('/reset',{});else{setMessages([]);setReply(null);}follow.current=true;input.current?.focus();};
  const close=()=>{if(pendingText)setDraft(pendingText);cancel();setOpen(false);(externalLauncher.current||launcher.current)?.focus({preventScroll:true});externalLauncher.current=null;};
  const submit=e=>{e.preventDefault();send(draft);};
  const anchor=messages.findLastIndex(m=>m.role==='assistant'&&['proposal','checkout','order'].includes(m.metadata?.presentation));
  const errorKey=['rate_limit','provider_busy'].includes(error)?'busy':error==='not_configured'?'unavailable':'retry';
  return <div className={`project-guide ${className||''}`}>
    <div className="project-guide-intro"><span className="project-guide-caption"><span aria-hidden="true"/>{t('home.guide.title')}</span><span className="project-guide-entry">{t('chat.entry')}</span></div>
    <form className="project-guide-launcher" onSubmit={submit} aria-label={t('home.guide.title')}><GuideSymbol/><div className="project-guide-launcher-copy"><label htmlFor={`${id}-idea`}>{t('home.guide.invite')}</label><input ref={launcher} id={`${id}-idea`} value={open?'':draft} onChange={e=>setDraft(e.target.value)} placeholder={t('home.guide.placeholder')} maxLength={600} autoComplete="off"/></div><button type="submit" disabled={pending||salesBusy} aria-label={t('home.guide.start')} aria-haspopup="dialog" aria-controls={`${id}-dialog`}><SendIcon/></button></form>
    <div className="project-guide-starters">{starterTopics.map(key=><button type="button" key={key} disabled={pending||salesBusy} onClick={()=>send(t(`home.guide.choice.${key}`))}><TopicIcon name={key}/>{t(`home.guide.choice.${key}`)}</button>)}</div>
    <dialog ref={dialog} id={`${id}-dialog`} className="project-guide-dialog conversation-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-notice`} onClose={close}>
      <div className="project-guide-header">
        <div className="conversation-identity"><GuideSymbol/><div><h2 id={`${id}-title`} tabIndex={-1}>{t('home.guide.title')}</h2><p>{t('chat.kind')}{showTestBadge&&sales?.testMode&&<span className="conversation-test-badge">{t('chat.testMode')}</span>}</p></div></div>
        <div className="conversation-controls"><details className="conversation-menu" ref={menu}><summary aria-label={t('chat.options')}><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg></summary><div><button type="button" onClick={reset} disabled={pending||salesBusy}>{t('chat.newConversation')}</button><button type="button" onClick={()=>{menu.current.open=false;act('/session',undefined,undefined,'DELETE');}} disabled={pending||salesBusy}>{t('chat.forgetDevice')}</button></div></details><button type="button" className="project-guide-close" aria-label={t('home.guide.close')} onClick={()=>dialog.current.close()}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div>
      </div>
      <div ref={stream} className="project-guide-stream conversation-stream" role="log" aria-label={t('home.guide.conversation')} aria-live="polite" aria-relevant="additions" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.clientHeight-el.scrollTop<100;}}>
        {!messages.length&&!pending&&<div className="conversation-empty"><div className="conversation-welcome-art" aria-hidden="true"><span className="conversation-orbit conversation-orbit--one"/><span className="conversation-orbit conversation-orbit--two"/><span className="conversation-art-node conversation-art-node--web"><TopicIcon name="web"/></span><GuideSymbol/><span className="conversation-art-node conversation-art-node--automation"><TopicIcon name="automation"/></span><span className="conversation-art-spark">+</span></div><span className="conversation-empty-eyebrow">{t('chat.subtitle')}</span><h3>{t('chat.welcome')}</h3><p>{t('chat.welcomeText')}</p><div className="conversation-welcome-topics">{welcomeTopics.map(key=><button type="button" key={key} disabled={salesBusy} onClick={()=>send(t(`home.guide.choice.${key}`))}><TopicIcon name={key}/><span>{t(`home.guide.choice.${key}`)}</span><span className="conversation-topic-arrow" aria-hidden="true">↗</span></button>)}</div><p className="conversation-empty-hint">{t('chat.emptyHint')}</p></div>}
        {messages.map((message,index)=><article className={`conversation-message ${message.role==='user'?'is-user':'is-assistant'}`} key={index}><span className="conversation-speaker">{message.role!=='user'&&<GuideSymbol/>}{t(message.role==='user'?'home.guide.you':'home.guide.title')}</span><p className={message.role==='user'?'project-guide-user':'project-guide-reply'} dir="auto">{message.content}</p>{index===anchor&&sales&&<CustomerSalesPanel sales={sales} onAction={act} onContinue={()=>send(t('chat.proceed'))} busy={pending||salesBusy}/>}</article>)}
        {pending&&<><article className="conversation-message is-user"><span className="conversation-speaker">{t('home.guide.you')}</span><p className="project-guide-user" dir="auto">{pendingText}</p></article><div className="conversation-thinking" role="status"><span aria-hidden="true"><i/><i/><i/></span>{t('home.guide.thinking')}</div></>}
        {error&&<div className="project-guide-error" role="alert"><p>{t(`home.guide.error.${errorKey}`)}</p>{error!=='not_configured'&&<button type="button" onClick={()=>send(lastAttempt.current?.message||draft)}>{t('home.guide.retry')}</button>}<Link to="/contact#contact-form">{t('home.guide.handoff')}</Link></div>}
        {salesError&&<p className="conversation-action-error" role="alert">{t(`sales.error.${['no_offer','offer_expired','quote_changed','payment_not_configured','file_too_large','invalid_image','upload_limit','order_closed','session_required','forbidden','profile_required'].includes(salesError)?salesError:'generic'}`)}</p>}
      </div>
      <div className="project-guide-bottom">
        {!pending&&!error&&reply?.choices?.length>0&&<div className="project-guide-choices" aria-label={t('home.guide.options')}>{reply.choices.map(choice=><button key={choice} type="button" disabled={salesBusy} onClick={()=>send(choice)}>{choice}</button>)}</div>}
        <form className="project-guide-composer" onSubmit={submit}><label className="visually-hidden" htmlFor={`${id}-message`}>{t('home.guide.message')}</label><textarea ref={input} id={`${id}-message`} rows={1} value={draft} onChange={e=>setDraft(e.target.value)} placeholder={t('chat.placeholder')} maxLength={600} readOnly={pending||salesBusy} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!pending&&!salesBusy)send(draft);}}}/><button type="submit" disabled={pending||salesBusy||!draft.trim()} aria-label={t('home.guide.send')}><SendIcon/></button></form>
        <p id={`${id}-notice`} className="conversation-notice">{t('chat.notice')}</p>
      </div>
    </dialog>
  </div>;
}
export default function ProjectQuickActions(props){const {language}=useLocale();return <ProjectGuide key={language} {...props}/>;}
