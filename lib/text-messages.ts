// Messages to patients, by text, email or both: the link to finish their visit forms after booking, and a reminder
// before a confirmed appointment (30 minutes before, unless the practice chooses another time). Pure rules only; lib/server/text-messages.ts sends and records them.
//
// Privacy: a message carries the practice name, the appointment time (reminder only) and a link. It never carries
// the patient's name, date of birth, doctor, specialty, reason for visit or any health detail.
import type { Language } from './demo.ts';
import type { VisitKind } from './visit-kinds.ts';

export type MessageChannel = 'text' | 'email';
export type MessageChannelOption = MessageChannel | 'both';
export const messageChannelOptions: readonly MessageChannelOption[] = ['text', 'email', 'both'];
export const messageChannelLabel: Record<MessageChannelOption, string> = { text: 'Text message', email: 'Email', both: 'Text message and email' };
export const channelsOf = (option: MessageChannelOption): MessageChannel[] => option === 'both' ? ['text', 'email'] : [option];
export const channelOption = (channels: readonly MessageChannel[]): MessageChannelOption => channels.length > 1 ? 'both' : channels[0] ?? 'text';

// How long before the appointment the reminder goes out, in minutes.
export const DEFAULT_REMINDER_LEAD = 30;
const leadWords: Record<number, Record<Language, string>> = {
  15: { en: '15 minutes', es: '15 minutos', pt: '15 minutos', ru: '15 минут', ht: '15 minit' },
  30: { en: '30 minutes', es: '30 minutos', pt: '30 minutos', ru: '30 минут', ht: '30 minit' },
  60: { en: '1 hour', es: '1 hora', pt: '1 hora', ru: '1 час', ht: '1 èdtan' },
  120: { en: '2 hours', es: '2 horas', pt: '2 horas', ru: '2 часа', ht: '2 èdtan' },
  240: { en: '4 hours', es: '4 horas', pt: '4 horas', ru: '4 часа', ht: '4 èdtan' },
  1440: { en: '1 day', es: '1 día', pt: '1 dia', ru: '1 день', ht: '1 jou' },
  2880: { en: '2 days', es: '2 días', pt: '2 dias', ru: '2 дня', ht: '2 jou' },
  4320: { en: '3 days', es: '3 días', pt: '3 dias', ru: '3 дня', ht: '3 jou' },
};
export const reminderLeadOptions: readonly number[] = Object.keys(leadWords).map(Number);
export const leadText = (minutes: number, language: Language = 'en') => (leadWords[minutes] ?? leadWords[DEFAULT_REMINDER_LEAD])[language];
const byWords: Record<MessageChannelOption, Record<Language, string>> = {
  text: { en: 'by text message', es: 'por mensaje de texto', pt: 'por SMS', ru: 'по SMS', ht: 'pa mesaj tèks' },
  email: { en: 'by email', es: 'por correo electrónico', pt: 'por e-mail', ru: 'по электронной почте', ht: 'pa imèl' },
  both: { en: 'by text message and email', es: 'por mensaje de texto y correo electrónico', pt: 'por SMS e e-mail', ru: 'по SMS и электронной почте', ht: 'pa mesaj tèks ak imèl' },
};
export const byText = (option: MessageChannelOption, language: Language = 'en') => byWords[option][language];

// Saved with the patient's agreement: what they were told is what they get, so changing the practice's setting
// applies to new bookings only. Requests from before email and send times could be chosen: text, 30 minutes.
export type MessagePlan = { channels: MessageChannel[]; leadMinutes: number };
export const messagePlanOf = (r: { textConsentAt?: string; messagePlan?: MessagePlan }): MessagePlan | null => !r.textConsentAt ? null : r.messagePlan ?? { channels: ['text'], leadMinutes: DEFAULT_REMINDER_LEAD };
export const emailAddress = (value: string | undefined | null): string | null => { const v = String(value ?? '').trim(); return v.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(v) ? v : null; };
export const contactFor = (channel: MessageChannel, r: { phone: string; email?: string }) => channel === 'text' ? e164(r.phone) : emailAddress(r.email);
export const reachableChannels = (channels: readonly MessageChannel[], r: { phone: string; email?: string }) => channels.filter(c => contactFor(c, r));

// A forms link from a text works until two hours after the appointment starts, and never longer than 30 days.
export const TEXT_LINK_GRACE_MS = 2 * 3_600_000;
export const TEXT_LINK_MAX_MS = 30 * 86_400_000;
export const MAX_TEXT_LINKS = 5;
export const OFFICE_TIME_ZONE = 'America/New_York';

export type TextKind = 'intake' | 'reminder' | 'check-in';
export type TextStatus = 'simulated' | 'sent' | 'failed' | 'opted-out';
export type TextRecord = { id: string; kind: TextKind; channel: MessageChannel; status: TextStatus; provider: string; body: string; error: string | null; createdAt: string };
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

export const reminderAt = (appointmentAt: string, leadMinutes = DEFAULT_REMINDER_LEAD) => new Date(Date.parse(appointmentAt) - leadMinutes * 60_000).toISOString();
// The scheduled job sends a reminder once its time has come, but never after the appointment has started.
export function reminderDecision(row: { remindAt: string; appointmentAt: string }, now = new Date()): 'wait' | 'send' | 'late' {
  if (now.getTime() < Date.parse(row.remindAt)) return 'wait';
  return now.getTime() >= Date.parse(row.appointmentAt) ? 'late' : 'send';
}

export const onboardingUrl = (origin: string, requestId: string, token: string) => `${origin}/?onboard=${encodeURIComponent(requestId)}.${token}`;
// Stored copies of a text keep the link's shape but not its token.
export const redactLink = (body: string) => body.replace(/((?:\?onboard=|\/verify#)[^.\s]+\.)[a-f0-9]{64}/g, '$1[link]');

const clock = (iso: string, language: Language) => new Intl.DateTimeFormat({ en: 'en-US', es: 'es-US', pt: 'pt-BR', ru: 'ru-RU', ht: 'fr-HT' }[language] ?? 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: OFFICE_TIME_ZONE }).format(new Date(iso));
const locale = { en: 'en-US', es: 'es-US', pt: 'pt-BR', ru: 'ru-RU', ht: 'fr-HT' } as const;
const officeDate = (value: string | Date, language: Language, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale[language], { ...options, timeZone: OFFICE_TIME_ZONE }).format(new Date(value));
const haitianMonths = ['janvye', 'fevriye', 'mas', 'avril', 'me', 'jen', 'jiyè', 'out', 'septanm', 'oktòb', 'novanm', 'desanm'];
// "today", or the date when the reminder goes out on an earlier day.
function dayText(iso: string, language: Language, now: Date): string {
  const key = (v: string | Date) => officeDate(v, 'en', { dateStyle: 'short' });
  if (key(iso) === key(now)) return { en: 'today', es: 'hoy', pt: 'hoje', ru: 'сегодня', ht: 'jodi a' }[language];
  if (language === 'ht') return `${officeDate(iso, 'en', { day: 'numeric' })} ${haitianMonths[Number(officeDate(iso, 'en', { month: 'numeric' })) - 1]}`;
  const date = officeDate(iso, language, language === 'en' ? { weekday: 'long', month: 'long', day: 'numeric' } : { month: 'long', day: 'numeric' });
  return { en: `on ${date}`, es: `el ${date}`, pt: `em ${date}`, ru: date }[language];
}
const stop = { en: 'Reply STOP to opt out.', es: 'Responda STOP para no recibir más mensajes.', pt: 'Responda STOP para cancelar.', ru: 'Ответьте STOP, чтобы отписаться.', ht: 'Reponn STOP pou w pa resevwa mesaj ankò.' } as const;
const lang = (language: string): Language => (['en', 'es', 'pt', 'ru', 'ht'].includes(language) ? language : 'en') as Language;
const emailNote = { en: 'This is an automated message. To stop these emails, please call the office.', es: 'Este es un mensaje automático. Para dejar de recibir estos correos, llame a la oficina.', pt: 'Esta é uma mensagem automática. Para não receber mais estes e-mails, ligue para o consultório.', ru: 'Это автоматическое сообщение. Чтобы отписаться, позвоните в клинику.', ht: 'Sa a se yon mesaj otomatik. Pou w sispann resevwa imèl sa yo, tanpri rele biwo a.' } as const;
// A text is one line that names the practice first. An email says the same in a short letter.
const finish = (l: Language, practiceName: string, message: string, channel: MessageChannel) => channel === 'text' ? `${practiceName}: ${message} ${stop[l]}` : `${message[0].toUpperCase()}${message.slice(1)}\n\n${practiceName}\n\n${emailNote[l]}`;
export function emailSubject(language: string, practiceName: string, kind: TextKind): string {
  const l = lang(language);
  return `${practiceName}: ${{
    intake: { en: 'finish your forms before your visit', es: 'complete sus formularios antes de su cita', pt: 'conclua seus formulários antes da consulta', ru: 'заполните формы до приёма', ht: 'fini fòm ou yo anvan randevou ou' },
    reminder: { en: 'appointment reminder', es: 'recordatorio de su cita', pt: 'lembrete da sua consulta', ru: 'напоминание о приёме', ht: 'rapèl randevou ou' },
    'check-in': { en: 'check in for your visit', es: 'registro de llegada para su cita', pt: 'check-in para sua consulta', ru: 'регистрация на приём', ht: 'anrejistre pou randevou ou' },
  }[kind][l]}`;
}

export function intakeTextBody(language: string, practiceName: string, kind: 'new' | 'existing', link: string, channel: MessageChannel = 'text'): string {
  const l = lang(language);
  const forms = {
    en: kind === 'new' ? 'please answer your new-patient questions before your visit' : 'please finish your visit forms before your visit',
    es: kind === 'new' ? 'responda sus preguntas de paciente nuevo antes de su cita' : 'complete sus formularios antes de su cita',
    pt: kind === 'new' ? 'responda às perguntas de novo paciente antes da consulta' : 'conclua seus formulários antes da consulta',
    ru: kind === 'new' ? 'пожалуйста, ответьте на вопросы для нового пациента до приёма' : 'пожалуйста, заполните формы до приёма',
    ht: kind === 'new' ? 'tanpri reponn kesyon nouvo pasyan yo anvan randevou w' : 'tanpri ranpli fòm yo anvan randevou w',
  }[l];
  return finish(l, practiceName, `${forms}: ${link}`, channel);
}

// Telehealth visits and house calls have a visit pass without a QR code.
export function checkInTextBody(language: string, practiceName: string, link: string, { channel = 'text', visitKind = 'in-person' }: { channel?: MessageChannel; visitKind?: VisitKind } = {}): string {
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
  return finish(l, practiceName, `${main}: ${link}`, channel);
}

// checkIn: the open item is the check-in itself (which also leads to any unfinished forms).
export function reminderTextBody(language: string, practiceName: string, appointmentAt: string, formsOpen: boolean, { link, checkIn = false, channel = 'text', now = new Date(), visitKind = 'in-person' }: { link?: string; checkIn?: boolean; channel?: MessageChannel; now?: Date; visitKind?: VisitKind } = {}): string {
  const l = lang(language), time = clock(appointmentAt, l), day = dayText(appointmentAt, l, now);
  const main = { en: `Reminder: your appointment is ${day} at ${time}.`, es: `Recordatorio: su cita es ${day} a las ${time}.`, pt: `Lembrete: sua consulta é ${day} às ${time}.`, ru: `Напоминание: ваш приём ${day} в ${time}.`, ht: `Rapèl: randevou w se ${day} a ${time}.` }[l];
  const forms = checkIn && link && visitKind !== 'in-person' ? ' ' + { en: `Check in to open your visit pass: ${link}`, es: `Regístrese para abrir su pase de visita: ${link}`, pt: `Faça o check-in para abrir seu passe da consulta: ${link}`, ru: `Зарегистрируйтесь, чтобы открыть пропуск на приём: ${link}`, ht: `Anrejistre pou w louvri pas vizit ou: ${link}` }[l] : checkIn && link ? ' ' + { en: `Check in to get your QR code: ${link}`, es: `Regístrese para recibir su código QR: ${link}`, pt: `Faça o check-in para receber seu código QR: ${link}`, ru: `Зарегистрируйтесь, чтобы получить QR-код: ${link}`, ht: `Anrejistre pou w jwenn kòd QR ou: ${link}` }[l] : formsOpen && link ? ' ' + { en: `Your forms are not finished yet: ${link}`, es: `Sus formularios aún no están completos: ${link}`, pt: `Seus formulários ainda não estão completos: ${link}`, ru: `Ваши формы ещё не заполнены: ${link}`, ht: `Fòm ou yo poko fini: ${link}` }[l] : '';
  return finish(l, practiceName, `${main}${forms}`, channel);
}

// Carrier-standard keywords. Twilio also handles these itself on its side; we record them so VC Concierge stops too.
export function textKeyword(body: string | null | undefined): 'stop' | 'start' | 'help' | null {
  const word = String(body ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT'].includes(word)) return 'stop';
  if (['START', 'UNSTOP', 'YES', 'OPTIN'].includes(word)) return 'start';
  if (['HELP', 'INFO'].includes(word)) return 'help';
  return null;
}

// Providers ------------------------------------------------------------------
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
// Email goes through Paubox, which signs a BAA and delivers over TLS (or to its secure inbox). Same rule: real sending
// needs the key and a sender on the practice's verified domain, on a deployment that serves real patients.
export type EmailProvider = { mode: 'simulated-email'; reason: string } | { mode: 'paubox'; apiKey: string; from: string };
export function readEmailProvider(bindings: Record<string, unknown>, fictionalData: boolean): EmailProvider {
  const s = (k: string) => (typeof bindings[k] === 'string' ? (bindings[k] as string).trim() : '');
  const apiKey = s('PAUBOX_API_KEY'), from = emailAddress(s('EMAIL_FROM_ADDRESS'));
  if (fictionalData) return { mode: 'simulated-email', reason: 'Demo with fictional patients: emails are shown here and never sent.' };
  if (!apiKey || !from) return { mode: 'simulated-email', reason: 'No email provider is configured: emails are shown here and not sent.' };
  return { mode: 'paubox', apiKey, from };
}
// Open and link tracking stay off so the private link is not rewritten or logged by a tracker.
export function pauboxMessage(from: string, practiceName: string, to: string, subject: string, body: string) {
  const line = (v: string) => v.replace(/[\r\n]+/g, ' ');
  return { data: { message: { recipients: [to], headers: { subject: line(subject), from: `"${line(practiceName).replace(/["\\<>]/g, '')}" <${from}>` }, content: { 'text/plain': body } }, override_open_tracking: false, override_link_tracking: false } };
}
export const channelOfProvider = (provider: string): MessageChannel => provider === 'simulated-email' || provider === 'paubox' ? 'email' : 'text';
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

// Opt-outs are kept by one-way hash of the phone number or email address.
export const contactHash = (channel: MessageChannel, contact: string) => phoneHash(channel === 'text' ? contact : `mailto:${contact.toLowerCase()}`);
export async function phoneHash(phone: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(phone))), b => b.toString(16).padStart(2, '0')).join('');
}
