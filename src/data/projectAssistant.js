import { apiRequest, saveSessionToken } from './api.js';

export class ProjectAssistantError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export async function requestProjectAdvice({ language, messages, message, csrf, requestId = crypto.randomUUID(), signal }, fetchImpl = fetch) {
  let response;
  try {
    response = await apiRequest('/api/project-assistant', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ILOGIC-CSRF': csrf || '' },
      body: JSON.stringify({ language, message:message ?? messages?.at(-1)?.content, requestId }), signal,
    }, fetchImpl);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ProjectAssistantError('unavailable');
  }
  let reply;
  try { reply = await response.json(); } catch { throw new ProjectAssistantError('unavailable'); }
  if (!response.ok) throw new ProjectAssistantError(reply?.error || 'unavailable');
  if (!reply || typeof reply.message !== 'string' || !reply.message.trim() || reply.message.length > 1200 || !['', 'web', 'store', 'systems', 'automation', 'seo', 'security'].includes(reply.service) || !Array.isArray(reply.choices) || reply.choices.length > 3 || reply.choices.some(choice => typeof choice !== 'string' || !choice.trim() || choice.length > 45) || typeof reply.handoff !== 'boolean') throw new ProjectAssistantError('unavailable');
  return reply;
}

export async function salesRequest(route, { language='ar', csrf, body, file, method } = {}, fetchImpl=fetch) {
  const headers={...(file?{'Content-Type':file.type,'X-Order-ID':body.orderId}:body?{'Content-Type':'application/json'}:{}),...(csrf?{'X-ILOGIC-CSRF':csrf}:{})};
  let response;
  try {response=await apiRequest(`/api/project-assistant${route}?lang=${language}`,{method:method||(body||file?'POST':'GET'),headers,body:file||(body?JSON.stringify(body):undefined)},fetchImpl);}catch{throw new ProjectAssistantError('unavailable');}
  let data;try{data=await response.json();}catch{throw new ProjectAssistantError('unavailable');}
  if(!response.ok)throw new ProjectAssistantError(data.error||'unavailable');
  if(typeof data.sessionToken==='string')saveSessionToken(data.sessionToken);
  else if(data.forgotten)saveSessionToken('');
  return data;
}
