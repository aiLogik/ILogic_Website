import { useState } from 'react';
import { useLocale } from '../../i18n/useLocale';
import { fillCopy } from '../../data/pricing';

export default function QuantityCounter({ id, label, value, limits, onChange }) {
  const { t } = useLocale();
  const [editing, setEditing] = useState(null);
  const update = next => { setEditing(null); onChange(next); };
  return <div className="pricing-counter">
    <button type="button" disabled={value <= limits.min} aria-label={fillCopy(t('builder.decrease'), { item: label })} onClick={() => update(value - 1)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M5 12h14" /></svg></button>
    <input id={id} type="number" inputMode="numeric" min={limits.min} max={limits.max} step="1" value={editing ?? value} onChange={event => {
      setEditing(event.target.value);
      const next = event.target.valueAsNumber;
      if (Number.isInteger(next) && next >= limits.min && next <= limits.max) onChange(next);
    }} onBlur={() => setEditing(null)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    <button type="button" disabled={value >= limits.max} aria-label={fillCopy(t('builder.increase'), { item: label })} onClick={() => update(value + 1)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M5 12h14m-7-7v14" /></svg></button>
  </div>;
}
