import { useLocale } from '../../i18n/useLocale';
import { fillCopy, formatPrice } from '../../data/pricing';
import PricingDisclosure from './PricingDisclosure';
import { ArrowIcon } from '../home/BrandElements';

export default function PackageCard({ pkg, onStart }) {
  const { t, language } = useLocale();
  const starting = pkg.pricingType === 'starting_from', monthly = pkg.billingType === 'monthly';
  return <article className={`pricing-package${pkg.emphasized ? ' is-emphasized' : ''}`} aria-labelledby={`package-${pkg.id}`}>
    <div className="pricing-package-heading"><h2 id={`package-${pkg.id}`}>{pkg.name}</h2><p>{pkg.tagline}</p><p className="pricing-secondary">{pkg.audience}</p></div>
    <p className="pricing-package-price">{starting && <span>{t('pricing.startingFrom')}</span>}<bdi>{formatPrice(pkg.priceMinor, pkg.currency, language)}</bdi>{monthly && <small>{t('pricing.monthly')}</small>}</p>
    <p className="pricing-billing">{monthly ? t('pricing.monthly') : t('pricing.oneTime')}</p>
    <ul className="pricing-summary-points">{pkg.summary.map(line => <li key={line}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>{line}</li>)}</ul>
    <button type="button" className="pricing-primary" onClick={event => onStart(pkg, event.currentTarget)}>{t('pricing.start')}<ArrowIcon /></button>
    <PricingDisclosure label={t('pricing.details')} title={pkg.name}>
      <div className="pricing-package-details">
        {[['includes', pkg.includes], ['excludes', pkg.excludes]].map(([key, lines]) => <section key={key}><h3>{t(`pricing.${key}`)}</h3><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul></section>)}
        <section><h3>{t('pricing.payment')}</h3><p>{starting ? t('pricing.customPayment') : fillCopy(t(monthly ? 'pricing.monthlyDeposit' : 'pricing.deposit'), { percent: pkg.depositPercent, amount: formatPrice(pkg.depositMinor, pkg.currency, language) })}</p></section>
        <section><h3>{t('pricing.next')}</h3><ol>{pkg.steps.map(step => <li key={step}>{step}</li>)}</ol></section>
      </div>
    </PricingDisclosure>
  </article>;
}
