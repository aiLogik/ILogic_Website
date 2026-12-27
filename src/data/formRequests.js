import { apiRequest } from './api.js';

async function submit(path, init, fetchImpl) {
  const response = await apiRequest(path, { method: 'POST', ...init }, fetchImpl);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'unavailable');
  return data;
}

export function submitPartnerApplication(values, files, language, fetchImpl) {
  const body = new FormData();
  body.set('application', JSON.stringify(values)); body.set('language', language);
  files.forEach(file => body.append('files', file, file.name));
  return submit('/api/partners', { body }, fetchImpl);
}

export const submitLabInterest = (values, language, fetchImpl) => submit('/api/interest', {
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, language }),
}, fetchImpl);
