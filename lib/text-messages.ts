// Text messages to patients: the link to finish their visit forms after booking, and a reminder 30 minutes
// before a booked appointment. Pure rules only; lib/server/text-messages.ts sends and records them.
//
// Privacy: a text carries the practice name, the appointment time (reminder only) and a link. It never carries
// the patient's name, date of birth, doctor, specialty, reason for visit or any health detail.
import type { Language } from './demo.ts';
import type { VisitKind } from './visit-kinds.ts';

export const TEXT_REMINDER_LEAD_MS = 30 * 60_000;
// A forms link from a text works until two hours after the appointment starts, and never longer than 30 days.
export const TEXT_LINK_GRACE_MS = 2 * 3_600_000;
export const TEXT_LINK_MAX_MS = 30 * 86_400_000;
export const MAX_TEXT_LINKS = 5;
export const OFFICE_TIME_ZONE = 'America/New_York';

export type TextKind = 'intake' | 'reminder' | 'check-in';
export type TextStatus = 'simulated' | 'sent' | 'failed' | 'opted-out';
export type TextRecord = { id: string; kind: TextKind; status: TextStatus; provider: string; body: string; error: string | null; createdAt: string };
export type TextLink = { tokenHash: string; expiresAt: string };

// US numbers only for now: 10 digits, or 11 starting with 1. Returns +1XXXXXXXXXX or null.
export function e164(phone: string | undefined | null): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10 && /^[2-9]\d{2}[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1') && /^[2-9]\d{2}[2-9]/.test(digits.slice(1))) return `+${digits}`;
  return null;
}

// The appointment start is the ISO time after the "|" in a slot ID (doctor|startsAt).
export function appointmentStart(slotId: string | undefined | null): string | null {
  const iso = String(slotId ?? '').split('|')[1];
  return iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString() : null;
}

export function textLinkExpiry(appointmentAt: string | null, now = new Date()): string {
  const cap = now.getTime() + TEXT_LINK_MAX_MS;
  const due = appointmentAt ? Date.parse(appointmentAt) + TEXT_LINK_GRACE_MS : cap;
  return new Date(Math.min(cap, Math.max(due, now.getTime() + 3_600_000))).toISOString();
}

// Keeps the newest links (each text gets its own), dropping expired ones.
export function addTextLink(links: TextLink[] | undefined, link: TextLink, now = new Date()): TextLink[] {
  return [...(links ?? []).filter(l => Date.parse(l.expiresAt) > now.getTime()), link].slice(-MAX_TEXT_LINKS);
}
export function textLinkValid(links: TextLink[] | undefined, hash: string, now = new Date()): boolean {
  return (links ?? []).some(l => l.tokenHash === hash && Date.parse(l.expiresAt) > now.getTime());
}

export const reminderAt = (appointmentAt: string) => new Date(Date.parse(appointmentAt) - TEXT_REMINDER_LEAD_MS).toISOString();
// The scheduled job sends a reminder once its time has come, but never after the appointment has started.
export function reminderDecision(row: { remindAt: string; appointmentAt: string }, now = new Date()): 'wait' | 'send' | 'late' {
  if (now.getTime() < Date.parse(row.remindAt)) return 'wait';
  return now.getTime() >= Date.parse(row.appointmentAt) ? 'late' : 'send';
}

export const onboardingUrl = (origin: string, requestId: string, token: string) => `${origin}/?onboard=${encodeURIComponent(requestId)}.${token}`;
// Stored copies of a text keep the link's shape but not its token.
export const redactLink = (body: string) => body.replace(/((?:\?onboard=|\/verify#)[^.\s]+\.)[a-f0-9]{64}/g, '$1[link]');

const clock = (iso: string, language: Language) => new Intl.DateTimeFormat({ en: 'en-US', es: 'es-US', pt: 'pt-BR', ru: 'ru-RU', ht: 'fr-HT' }[language] ?? 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: OFFICE_TIME_ZONE }).format(new Date(iso));
const stop = { en: 'Reply STOP to opt out.', es: 'Responda STOP para no recibir más mensajes.', pt: 'Responda STOP para cancelar.', ru: 'Ответьте STOP, чтобы отписаться.', ht: 'Reponn STOP pou w pa resevwa mesaj ankò.' } as const;
const lang = (language: string): Language => (['en', 'es', 'pt', 'ru', 'ht'].includes(language) ? language : 'en') as Language;

export function intakeTextBody(language: string, practiceName: string, kind: 'new' | 'existing', link: string): string {
  const l = lang(language);
  const forms = {
    en: kind === 'new' ? 'please answer your new-patient questions before your visit' : 'please finish your visit forms before your visit',
    es: kind === 'new' ? 'responda sus preguntas de paciente nuevo antes de su cita' : 'complete sus formularios antes de su cita',
    pt: kind === 'new' ? 'responda às perguntas de novo paciente antes da consulta' : 'conclua seus formulários antes da consulta',
    ru: kind === 'new' ? 'пожалуйста, ответьте на вопросы для нового пациента до приёма' : 'пожалуйста, заполните формы до приёма',
    ht: kind === 'new' ? 'tanpri reponn kesyon nouvo pasyan yo anvan randevou w' : 'tanpri ranpli fòm yo anvan randevou w',
  }[l];
  return `${practiceName}: ${forms}: ${link} ${stop[l]}`;
}

// Telehealth visits and house calls have a visit pass without a QR code.
export function checkInTextBody(language: string, practiceName: string, link: string, visitKind: VisitKind = 'in-person'): string {
  const l = lang(language);
  const main = visitKind !== 'in-person' ? {
    en: 'please check in before your visit. Confirm your details to open your visit pass',
    es: 'haga el registro antes de su cita. Confirme sus datos para abrir su pase de visita',
    pt: 'faça o check-in antes da consulta. Confirme seus dados para abrir seu passe da consulta',
    ru: 'пожалуйста, зарегистрируйтесь до приёма. Подтвердите свои данные, чтобы открыть пропуск на приём',
    ht: 'tanpri anrejistre anvan randevou w. Konfime enfòmasyon w pou w louvri pas vizit ou',
  }[l] : {
    en: 'please check in before your visit. Confirm your details to get your QR code',
    es: 'haga el registro de llegada antes de su cita. Confirme sus datos para recibir su código QR',
    pt: 'faça o check-in antes da consulta. Confirme seus dados para receber seu código QR',
    ru: 'пожалуйста, зарегистрируйтесь до приёма. Подтвердите свои данные, чтобы получить QR-код',
    ht: 'tanpri anrejistre anvan randevou w. Konfime enfòmasyon w pou w jwenn kòd QR ou',
  }[l];
  return `${practiceName}: ${main}: ${link} ${stop[l]}`;
}

// checkIn: the open item is the check-in itself (which also leads to any unfinished forms).
export function reminderTextBody(language: string, practiceName: string, appointmentAt: string, formsOpen: boolean, link?: string, checkIn = false, visitKind: VisitKind = 'in-person'): string {
  const l = lang(language), time = clock(appointmentAt, l);
  const main = { en: `Reminder: your appointment is today at ${time}.`, es: `Recordatorio: su cita es hoy a las ${time}.`, pt: `Lembrete: sua consulta é hoje às ${time}.`, ru: `Напоминание: ваш приём сегодня в ${time}.`, ht: `Rapèl: randevou w se jodi a a ${time}.` }[l];
  const forms = checkIn && link && visitKind !== 'in-person' ? ' ' + { en: `Check in to open your visit pass: ${link}`, es: `Regístrese para abrir su pase de visita: ${link}`, pt: `Faça o check-in para abrir seu passe da consulta: ${link}`, ru: `Зарегистрируйтесь, чтобы открыть пропуск на приём: ${link}`, ht: `Anrejistre pou w louvri pas vizit ou: ${link}` }[l] : checkIn && link ? ' ' + { en: `Check in to get your QR code: ${link}`, es: `Regístrese para recibir su código QR: ${link}`, pt: `Faça o check-in para receber seu código QR: ${link}`, ru: `Зарегистрируйтесь, чтобы получить QR-код: ${link}`, ht: `Anrejistre pou w jwenn kòd QR ou: ${link}` }[l] : formsOpen && link ? ' ' + { en: `Your forms are not finished yet: ${link}`, es: `Sus formularios aún no están completos: ${link}`, pt: `Seus formulários ainda não estão completos: ${link}`, ru: `Ваши формы ещё не заполнены: ${link}`, ht: `Fòm ou yo poko fini: ${link}` }[l] : '';
  return `${practiceName}: ${main}${forms} ${stop[l]}`;
}

// Carrier-standard keywords. Twilio also handles these itself on its side; we record them so VC Concierge stops too.
export function textKeyword(body: string | null | undefined): 'stop' | 'start' | 'help' | null {
  const word = String(body ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT'].includes(word)) return 'stop';
  if (['START', 'UNSTOP', 'YES', 'OPTIN'].includes(word)) return 'start';
  if (['HELP', 'INFO'].includes(word)) return 'help';
  return null;
}

// Provider -------------------------------------------------------------------
// Texts are only sent for real when Twilio is fully configured AND the deployment serves real patients.
// The local demo and the hosted fictional demo (sample times on) always simulate: nothing leaves VC Concierge.
export type TextProvider = { mode: 'simulated'; reason: string } | { mode: 'twilio'; accountSid: string; authToken: string; from: string; messagingServiceSid: string };
export function readTextProvider(bindings: Record<string, unknown>, fictionalData: boolean): TextProvider {
  const s = (k: string) => (typeof bindings[k] === 'string' ? (bindings[k] as string).trim() : '');
  const accountSid = s('TWILIO_ACCOUNT_SID'), authToken = s('TWILIO_AUTH_TOKEN'), from = s('TWILIO_FROM_NUMBER'), messagingServiceSid = s('TWILIO_MESSAGING_SERVICE_SID');
  if (fictionalData) return { mode: 'simulated', reason: 'Demo with fictional patients: texts are shown here and never sent.' };
  if (!/^AC[a-f0-9]{32}$/.test(accountSid) || !authToken || (!e164(from) && !/^MG[a-f0-9]{32}$/.test(messagingServiceSid))) return { mode: 'simulated', reason: 'No text provider is configured: texts are shown here and not sent.' };
  return { mode: 'twilio', accountSid, authToken, from: e164(from) ?? '', messagingServiceSid };
}
export function twilioMessageForm(provider: Extract<TextProvider, { mode: 'twilio' }>, to: string, body: string, statusCallback?: string): URLSearchParams {
  const form = new URLSearchParams({ To: to, Body: body });
  if (provider.messagingServiceSid) form.set('MessagingServiceSid', provider.messagingServiceSid); else form.set('From', provider.from);
  if (statusCallback) form.set('StatusCallback', statusCallback);
  return form;
}

// Twilio request signature: base64(HMAC-SHA1(authToken, url + each POST param name and value, sorted by name)).
export async function twilioSignature(url: string, params: Record<string, string>, authToken: string): Promise<string> {
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(authToken), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...mac));
}
export async function verifyTwilioSignature(url: string, params: Record<string, string>, header: string | null, authToken: string): Promise<boolean> {
  if (!header || !authToken) return false;
  const expected = await twilioSignature(url, params, authToken);
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

export async function phoneHash(phone: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(phone))), b => b.toString(16).padStart(2, '0')).join('');
}
