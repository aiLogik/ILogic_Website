import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useLocale } from '../i18n/useLocale';
import { fillCopy, pricingRequest } from '../data/pricing';
import ProjectQuickActions from '../components/ProjectQuickActions';
import WebsiteBuilder from '../components/pricing/WebsiteBuilder';
import PackageCard from '../components/pricing/PackageCard';
import '../scss/pricing-page.scss';

export default function PricingPage() {
  const { t, language } = useLocale(), [search, setSearch] = useSearchParams();
  const [catalog, setCatalog] = useState(null), [failed, setFailed] = useState(false), [retry, setRetry] = useState(0), [selection, setSelection] = useState(null);
  const assistant = useRef(null), tabs = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    pricingRequest('/packages', { language, signal: controller.signal }).then(data => { if (!controller.signal.aborted) { setCatalog({ ...data, language }); setFailed(false); } }).catch(error => { if (error.name !== 'AbortError') setFailed(true); });
    return () => controller.abort();
  }, [language, retry]);
  const loaded = catalog?.language === language;
  const services = catalog?.services || [];
  const service = services.some(item => item.id === search.get('service')) ? search.get('service') : 'web';
  const selectService = id => { const next = new URLSearchParams(search); next.set('service', id); setSearch(next, { preventScrollReset: true }); };
  const openDraft = (text, button) => assistant.current?.openDraft(text, button);
  const startPackage = (pkg, button) => openDraft(fillCopy(t('pricing.packageDraft'), { package: pkg.name, service: t(`pricing.service.${pkg.service}`) }), button);
  return <div className="ilogic-home pricing-page">
    <div className="pricing-container">
      <header className="pricing-intro"><div className="pricing-title-row"><h1 id="pricing-title">{t('pricing.title')}</h1><span className="pricing-demo-badge">{t('pricing.testMode')}</span></div><div className="pricing-intro-copy"><p>{t('pricing.intro')}</p><p className="pricing-demo-note">{t('pricing.demoNote')}</p></div></header>
      {failed ? <div className="pricing-load-state" role="alert"><p>{t('pricing.error')}</p><button type="button" className="pricing-primary" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>{t('pricing.retry')}</button></div> : !loaded ? <div className="pricing-load-state" role="status">{t('pricing.loading')}</div> : <>
        <div className="pricing-tabs" ref={tabs} role="tablist" aria-label={t('pricing.tabs')} onKeyDown={event => {
          const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']; if (!keys.includes(event.key)) return;
          event.preventDefault(); const index = services.findIndex(item => item.id === service), advance = event.key === 'ArrowRight' ? language === 'ar' ? -1 : 1 : language === 'ar' ? 1 : -1;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? services.length - 1 : (index + advance + services.length) % services.length;
          selectService(services[next].id); const button = tabs.current.querySelectorAll('[role="tab"]')[next]; button.focus({ preventScroll: true }); button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }}>{services.map(item => <button type="button" role="tab" key={item.id} id={`pricing-tab-${item.id}`} aria-controls={`pricing-panel-${item.id}`} aria-selected={service === item.id} tabIndex={service === item.id ? 0 : -1} onClick={() => selectService(item.id)}>{item.name}</button>)}</div>
        {services.map(item => <div role="tabpanel" key={item.id} id={`pricing-panel-${item.id}`} aria-labelledby={`pricing-tab-${item.id}`} tabIndex={0} className="pricing-panel" hidden={service !== item.id}>
          {service === item.id && (service === 'web' && catalog.webBuilder ? <WebsiteBuilder builder={catalog.webBuilder} selection={selection} onChange={setSelection} onStart={openDraft} /> : <div className="pricing-packages-grid">{catalog.packages.filter(pkg => pkg.service === service).map(pkg => <PackageCard key={`${language}-${pkg.id}`} pkg={pkg} onStart={startPackage} />)}</div>)}
        </div>)}
      </>}
      <p className="pricing-scope-note">{t('pricing.scopeNote')}</p>
      <section className="pricing-help" aria-labelledby="pricing-help-title"><div><h2 id="pricing-help-title">{t('pricing.help.title')}</h2><p>{t('pricing.help.text')}</p></div><ProjectQuickActions ref={assistant} showTestBadge={false} /></section>
    </div>
  </div>;
}
