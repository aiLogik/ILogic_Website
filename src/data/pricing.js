import { apiRequest } from './api.js';

export const fillCopy = (value, fields) => Object.entries(fields).reduce((text, [key, replacement]) => text.replaceAll(`{${key}}`, String(replacement)), value);

export const formatPrice = (minor, currency, language) => new Intl.NumberFormat(language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', {
  style: 'currency', currency, maximumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

export async function pricingRequest(route, { language = 'ar', csrf, body, signal } = {}) {
  const response = await apiRequest(`/api/project-assistant${route}?lang=${language}`, {
    method: body ? 'POST' : 'GET', signal,
    headers: body ? { 'Content-Type': 'application/json', 'X-ILOGIC-CSRF': csrf } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'unavailable');
  return value;
}
