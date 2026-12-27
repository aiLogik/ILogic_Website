import { useEffect, useRef, useState } from 'react';
import { useLocale } from '../../i18n/useLocale';
import { fillCopy, formatPrice, pricingRequest } from '../../data/pricing';
import { ArrowIcon } from '../home/BrandElements';
import AddonInfo from './AddonInfo';
import PricingDisclosure from './PricingDisclosure';
import QuantityCounter from './QuantityCounter';

export default function WebsiteBuilder({ builder, selection, onChange, onStart }) {
  const { t, language } = useLocale();
  const [result, setResult] = useState(null), [failed, setFailed] = useState(false), [retry, setRetry] = useState(0), [expanded, setExpanded] = useState(false);
  const session = useRef(null);
  const selected = selection || { quantities: { ...builder.base.included }, booking: 'none' };
  const selectionKey = JSON.stringify(selected);
  const current = result?.selectionKey === selectionKey, estimate = current ? result.estimate : null;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        if (!session.current) session.current = pricingRequest('/session').catch(error => { session.current = null; throw error; });
        const identity = await session.current;
        if (controller.signal.aborted) return;
        const value = await pricingRequest('/estimate', { csrf: identity.csrf, body: JSON.parse(selectionKey), signal: controller.signal });
        if (!controller.signal.aborted) { setResult({ selectionKey, estimate: value }); setFailed(false); }
      } catch (error) { if (error.name !== 'AbortError') { if (['session_required', 'forbidden'].includes(error.message)) session.current = null; setFailed(true); } }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selectionKey, retry]);
  const price = minor => formatPrice(minor, builder.base.currency, language);
  const quantity = (id, value) => onChange({ ...selected, quantities: { ...selected.quantities, [id]: value } });
  const annual = builder.annualSubscription;
  const annualText = formatPrice(annual.priceMinor, annual.currency, language);
  const lineFor = id => estimate?.lines.find(line => line.id === id);
  const cost = id => {
    const line = lineFor(id);
    if (!line) return <span>{t('builder.summary.updating')}</span>;
    return line.additionalQuantity ? fillCopy(t('builder.extraCost'), { count: line.additionalQuantity, price: price(line.unitPriceMinor), total: price(line.totalMinor) }) : t(['pages', 'languages'].includes(id) ? 'builder.included' : 'builder.notSelected');
  };
  const start = event => {
    if (!estimate) return;
    const items = Object.entries(selected.quantities).filter(([id, count]) => count > 0 || ['pages', 'languages'].includes(id)).map(([id, count]) => fillCopy(t('builder.draft.item'), { item: builder.addons[id].label, count }));
    items.push(t(selected.booking === 'none' ? 'builder.booking.none' : selected.booking === 'full' ? 'builder.booking.full' : 'builder.addon.bookingRequest.label'));
    onStart(fillCopy(t('builder.draft'), { selection: items.join('، '), total: price(estimate.totalMinor), deposit: price(estimate.depositMinor) }), event.currentTarget);
  };
  return <div className="website-builder" data-pricing-builder>
    <div className="pricing-builder-layout">
      <div className="pricing-builder-main">
        <article className="pricing-foundation">
          <div className="pricing-foundation-top"><h2>{t('builder.base.title')}</h2><p className="pricing-base-price"><bdi>{price(builder.base.priceMinor)}</bdi><span>{t('pricing.oneTime')}</span></p></div>
          <ul className="pricing-base-highlights"><li>{fillCopy(t('builder.base.pagesCount'), { count: builder.base.included.pages })}</li><li>{fillCopy(t('builder.base.languagesCount'), { count: builder.base.included.languages })}</li><li>{t('builder.base.faq')}</li></ul>
          <PricingDisclosure label={t('pricing.details')} title={builder.base.name}><div className="pricing-base-content"><p>{t('builder.base.pages')}</p><p>{t('builder.base.language')}</p><p>{t('builder.base.annual')} {fillCopy(t('builder.base.emailCount'), { count: annual.emailBoxes })}.</p><p className="pricing-ownership">{t('builder.base.ownership')}</p></div></PricingDisclosure>
        </article>
        <p className="pricing-hosting-strip"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg><span><strong>{t(builder.firstYearIncluded ? 'builder.hosting.titleIncluded' : 'builder.hosting.titleSeparate')}</strong> {t('builder.hosting.description')} {t(builder.firstYearIncluded ? 'builder.hosting.renewal' : 'builder.hosting.renewalFirst')}</span></p>
        <section className="pricing-addons" aria-labelledby="pricing-addons-title">
          <div className="pricing-addons-header">
            <h3 id="pricing-addons-title">{t('builder.addons.title')}</h3>
          </div>
          <div className="pricing-addon-grid">
            {['pages', 'languages', 'dynamicSections'].map(id => {
              const addon = builder.addons[id], value = selected.quantities[id], limits = builder.limits[id];
              return (
                <div className="pricing-addon pricing-addon--counter" key={id} data-addon={id}>
                  <div className="pricing-addon-info">
                    <div className="pricing-addon-label">
                      <label htmlFor={`builder-${id}`}>{addon.label}</label>
                      <AddonInfo label={addon.label} text={addon.explanation} />
                    </div>
                    <p className="pricing-addon-price">{fillCopy(t(id === 'dynamicSections' ? 'builder.eachOptional' : 'builder.each'), { price: price(addon.priceMinor) })}</p>
                    {id !== 'dynamicSections' || lineFor(id)?.additionalQuantity > 0 ? <p className="pricing-addon-cost">{cost(id)}</p> : null}
                  </div>
                  <QuantityCounter id={`builder-${id}`} label={addon.label} value={value} limits={limits} onChange={v => quantity(id, v)} />
                  {limits.min > 0 && <p className="pricing-addon-minimum">{fillCopy(t('builder.minimum'), { count: limits.min })}</p>}
                </div>
              );
            })}
            <div className="pricing-addon-checkboxes">
              {['blog', 'legalPages', 'migration'].map(id => {
                const addon = builder.addons[id], value = selected.quantities[id];
                return (
                  <div className="pricing-addon pricing-addon--check" key={id} data-addon={id} data-checked={value === 1}>
                    <div className="pricing-addon-info"><div className="pricing-addon-label"><label htmlFor={`builder-${id}`}>{addon.label}</label><AddonInfo label={addon.label} text={addon.explanation} /></div><p className="pricing-addon-price">{fillCopy(t('builder.eachOptional'), { price: price(addon.priceMinor) })}</p>{lineFor(id)?.additionalQuantity > 0 && <p className="pricing-addon-cost">{cost(id)}</p>}</div>
                    <label className="pricing-checkbox"><input id={`builder-${id}`} type="checkbox" checked={value === 1} onChange={e => quantity(id, e.target.checked ? 1 : 0)} /></label>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        <fieldset className="pricing-booking">
          <legend>{t('builder.booking.title')}</legend>
          <div className="pricing-booking-options">
            {['none', 'request', 'full'].map(option => {
              const label = t(option === 'none' ? 'builder.booking.none' : option === 'full' ? 'builder.booking.full' : 'builder.addon.bookingRequest.label');
              const priceText = option === 'request' ? price(builder.addons.bookingRequest.priceMinor) : option === 'full' ? t('builder.booking.consultation') : t('builder.booking.noneCost');
              return (
                <div key={option} className="pricing-booking-option" data-selected={selected.booking === option}>
                  <label className="pricing-booking-label"><input type="radio" name="builder-booking" value={option} checked={selected.booking === option} onChange={() => onChange({ ...selected, booking: option })} /><span>{label}</span></label>
                  {option !== 'none' && <AddonInfo label={label} text={option === 'full' ? t('builder.booking.fullExplanation') : builder.addons.bookingRequest.explanation} />}
                  <span className="pricing-booking-price">{priceText}</span>
                </div>
              );
            })}
          </div>
        </fieldset>
        <div className="pricing-support-grid">
          <PricingDisclosure label={t('builder.annual.title')}><div className="pricing-support-copy"><p>{fillCopy(t('builder.annual.price'), { price: annualText })}</p><p>{t('builder.annual.includes')} {fillCopy(t('builder.base.emailCount'), { count: annual.emailBoxes })}.</p><p>{t(builder.firstYearIncluded ? 'builder.annual.firstYearIncluded' : 'builder.annual.firstYearSeparate')}</p><p>{t('builder.annual.domain')}</p></div></PricingDisclosure>
          <PricingDisclosure label={t('builder.exclusions.title')}><ul className="pricing-support-list">{t('builder.exclusions.items').map(item => <li key={item}>{item}</li>)}</ul></PricingDisclosure>
          <PricingDisclosure label={t('builder.steps.title')}><ol className="pricing-support-list">{t('builder.steps.items').map(item => <li key={item}>{item}</li>)}</ol></PricingDisclosure>
        </div>
        {builder.securityIncluded.length > 0 && <section className="pricing-security"><h3>{t('builder.security.title')}</h3><ul>{builder.securityIncluded.map(item => <li key={item.id}>{item.text}</li>)}</ul><p>{t('builder.security.note')}</p></section>}
      </div>
      <aside className="pricing-estimate" data-expanded={expanded} aria-labelledby="pricing-estimate-title" aria-busy={!current && !failed}>
        <button type="button" className="pricing-mobile-summary" aria-expanded={expanded} aria-controls="pricing-estimate-body" onClick={() => setExpanded(value => !value)}><span>{t(expanded ? 'builder.summary.collapse' : 'builder.summary.expand')}</span><strong><bdi>{estimate ? price(estimate.totalMinor) : t('builder.summary.updating')}</bdi></strong><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d={expanded ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'} /></svg></button>
        <div id="pricing-estimate-body" className="pricing-estimate-body"><h3 id="pricing-estimate-title">{t('builder.summary.title')}</h3>
          <dl><div><dt>{t('builder.summary.total')}</dt><dd><bdi>{estimate ? price(estimate.totalMinor) : '—'}</bdi></dd></div><div><dt>{t('builder.summary.deposit')} <bdi>{builder.depositPercent}%</bdi></dt><dd><bdi>{estimate ? price(estimate.depositMinor) : '—'}</bdi></dd></div><div><dt>{t(annual.startsInYear === 2 ? 'builder.summary.annual' : 'builder.summary.annualFirst')}</dt><dd><bdi>{annualText}</bdi></dd></div></dl>
          <p className="pricing-first-year">{t(builder.firstYearIncluded ? 'builder.annual.firstYearIncluded' : 'builder.annual.firstYearSeparate')}</p>
        </div>
        <p className="pricing-estimate-note">{t('builder.summary.preliminary')}</p>
        {selected.booking === 'full' && <p className="pricing-consultation-note">{t('builder.booking.consultationNote')}</p>}
        <div className="pricing-estimate-status" role="status" aria-live="polite">{failed ? <><p>{t('builder.error.unavailable')}</p><button type="button" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>{t('pricing.retry')}</button></> : !current ? <p>{t('builder.summary.updating')}</p> : null}</div>
        <button type="button" className="pricing-primary" disabled={!estimate || failed} onClick={start}>{t('builder.start')}<ArrowIcon /></button>
      </aside>
    </div>
  </div>;
}
