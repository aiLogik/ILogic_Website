import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale } from '../../i18n/useLocale';
import { fillCopy } from '../../data/pricing';

export default function AddonInfo({ label, text }) {
  const { t } = useLocale(), id = useId(), root = useRef(null), trigger = useRef(null);
  const [position, setPosition] = useState(null);
  const open = useCallback(() => {
    const rect = trigger.current.getBoundingClientRect(), width = Math.min(300, window.innerWidth - 32);
    setPosition({ left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)), top: Math.max(16, Math.min(rect.bottom + 8, window.innerHeight - 180)), width });
  }, []);
  useEffect(() => {
    if (!position) return;
    const outside = event => { if (!root.current?.contains(event.target)) setPosition(null); };
    const close = () => setPosition(null);
    document.addEventListener('pointerdown', outside);
    const reposition = () => { if (document.activeElement === trigger.current) open(); else close(); };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', close); };
  }, [position, open]);
  return <span className="pricing-info" ref={root} onMouseEnter={open} onMouseLeave={() => { if (!root.current.contains(document.activeElement)) setPosition(null); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPosition(null); }}>
    <button type="button" ref={trigger} aria-label={fillCopy(t('builder.explain'), { item: label })} aria-describedby={position ? id : undefined} onFocus={open} onClick={open} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setPosition(null); } }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 3v1" /></svg></button>
    {position && <span className="pricing-tooltip" role="tooltip" id={id} style={position}>{text}</span>}
  </span>;
}
