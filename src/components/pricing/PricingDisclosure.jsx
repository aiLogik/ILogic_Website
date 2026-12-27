import { useEffect, useId, useRef, useState } from 'react';
import { useLocale } from '../../i18n/useLocale';

// Inline on larger screens; a native, focus-contained bottom drawer on phones.
export default function PricingDisclosure({ label, title, children }) {
  const { t } = useLocale(), id = useId();
  const [expanded, setExpanded] = useState(false), [drawer, setDrawer] = useState(false);
  const button = useRef(null), dialog = useRef(null);
  const close = () => { setExpanded(false); button.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!expanded || !drawer) return;
    const node = dialog.current, overflow = document.body.style.overflow;
    node.showModal(); document.body.style.overflow = 'hidden';
    return () => { node.close(); document.body.style.overflow = overflow; };
  }, [expanded, drawer]);
  return <div className="pricing-disclosure" onKeyDown={event => {
    if (event.key === 'Escape' && expanded) { event.preventDefault(); close(); }
  }}>
    <button type="button" ref={button} className="pricing-detail-toggle" aria-expanded={expanded} aria-controls={id} onClick={() => {
      setDrawer(window.matchMedia('(max-width: 767px)').matches); setExpanded(value => !value);
    }}>{label}<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d={expanded ? 'M5 12h14' : 'M5 12h14m-7-7v14'} /></svg></button>
    {drawer ? <dialog ref={dialog} id={id} className="pricing-drawer" aria-label={title || label} onCancel={event => { event.preventDefault(); close(); }}>
      <div className="pricing-drawer-heading"><h2>{title || label}</h2><button type="button" aria-label={t('pricing.close')} onClick={close}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg></button></div>
      {children}
    </dialog> : <div className="pricing-inline-details" id={id} data-expanded={expanded} aria-hidden={!expanded} inert={!expanded}><div><div className="pricing-details-inner">{children}</div></div></div>}
  </div>;
}
