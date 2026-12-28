'use client';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { PassImage } from '../appointment-pass';
import { browserJson } from '../../lib/browser-json';
import { brandPalette } from '../../lib/practice-options';
import { OFFICE_TIME_ZONE, type MessageChannel } from '../../lib/text-messages';
import { checkInWord, t, type Word } from '../../lib/i18n';
import type { Language } from '../../lib/demo';
import type { VisitKind } from '../../lib/visit-kinds';
import type { ChallengeKind, CheckInDetails, CheckInField, CheckInState } from '../../lib/check-in';

type Intro = { practiceName: string; brandColor: string; visitKind: VisitKind; language: Language; challenge: ChallengeKind; bookingFor: string; state: CheckInState };
type Opened = Intro & { formsOpen: boolean; arrived: boolean; enRoute: boolean; verifiedAt: string | null; appointmentAt: string; name: string; contactName: string; contactRelationship: string; kind: 'new' | 'existing'; messageChannels: MessageChannel[]; details: CheckInDetails; choices: { insurance: boolean; carriers: string[]; selfPay: boolean; referral: boolean } };
const call = (operation: string, payload: Record<string, unknown>) => browserJson('/api/check-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, ...payload }), cache: 'no-store' });

// The patient's check-in link: identity question, review and correct details, then the QR code. Telehealth visits and
// house calls have no QR code, so they get a link to the visit pass instead.
export default function VerifyAndCheckIn() {
  const [link, setLink] = useState({ requestId: '', token: '' });
  const [intro, setIntro] = useState<Intro | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [answer, setAnswer] = useState('');
  const [details, setDetails] = useState<CheckInDetails | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [passToken, setPassToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const language = intro?.language ?? 'en';
  const tr = (key: Word) => t(language, key);
  const visitKind = intro?.visitKind ?? 'in-person', houseCall = visitKind === 'house-call';
  const trVisit = (key: Word) => tr(checkInWord(key, visitKind));
  const errorText = error.split(',').map(code => { try { return trVisit(code as Word); } catch { return tr('networkError'); } }).join(' ');
  const run = async (operation: string, payload: Record<string, unknown>, done: (r: any) => void) => {
    setBusy(true); setError('');
    try { done(await call(operation, payload)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => {
    const hash = window.location.hash.slice(1), at = hash.lastIndexOf('.');
    let requestId = '';
    try { requestId = decodeURIComponent(hash.slice(0, Math.max(at, 0))); } catch { /* A damaged link is reported as not valid below. */ }
    const next = { requestId, token: hash.slice(at + 1) };
    setLink(next);
    void run('verify-open', next, setIntro);
  }, []);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const open = (e: FormEvent) => { e.preventDefault(); void run('verify-open', { ...link, answer }, (r: Opened) => { setOpened(r); setDetails(r.details); }); };
  const confirm = (e: FormEvent) => { e.preventDefault(); void run('verify-confirm', { ...link, answer, details, confirmed }, r => setPassToken(r.token)); };
  // Changing a detail withdraws the confirmation, as signatures do on the booking form.
  const change = (patch: Partial<CheckInDetails>) => { setDetails(old => ({ ...old!, ...patch })); setConfirmed(false); setError(''); };
  const input = (key: CheckInField, word: Word, type = 'text', required = true, note = '') => <label className="field"><span>{tr(word)}</span><input required={required} type={type} maxLength={500} value={details![key]} onChange={e => change({ [key]: e.target.value })}/>{note && <small className="hint">{note}</small>}</label>;
  const owner = opened?.contactRelationship === 'owner', other = opened?.bookingFor === 'other' && !owner;
  const when = opened && new Intl.DateTimeFormat(language === 'ht' ? 'fr-HT' : language, { dateStyle: 'full', timeStyle: 'short', timeZone: OFFICE_TIME_ZONE }).format(new Date(opened.appointmentAt));
  const palette = brandPalette(intro?.brandColor ?? '');
  return <main className="passPage" style={palette ? { '--brand': palette.brand, '--brand-dark': palette.dark, '--brand-soft': palette.soft } as CSSProperties : undefined}><section className="card">
    <p className="eyebrow">{intro?.practiceName ?? 'VC Concierge'}</p>
    <h1>{tr(passToken ? 'checkInDone' : 'checkInTitle')}</h1>
    {when && <p><strong>{tr('yourAppointment')}:</strong> {when}</p>}
    {error && <p className="error" role="alert">{errorText}</p>}
    {passToken ? <div className="passTicket">{visitKind === 'in-person' ? <><p>{tr('checkInDoneNote')}</p><PassImage token={passToken} labels={{ preparing: tr('preparingQr'), save: tr('saveQr') }}/><a href={`/pass#${passToken}`}>{tr('openPass')}</a></> : <><p>{tr(houseCall ? 'checkInDoneHouseCall' : 'checkInDoneTelehealth')}</p><a className="primary" href={`/pass#${passToken}`}>{tr('openVisitPass')} <span>→</span></a></>}</div>
    : !intro ? busy && <p role="status">{tr('busy')}</p>
    : intro.state === 'unconfirmed' ? <p>{tr('checkInUnconfirmed')}</p>
    : !opened || !details ? <form onSubmit={open}><fieldset disabled={busy}>
      <p>{tr(intro.challenge === 'dob' ? 'checkInDobPrompt' : 'checkInPhonePrompt')}</p>
      {intro.challenge === 'dob' ? <label className="field"><span>{tr(intro.bookingFor === 'other' ? 'patientDob' : 'dob')}</span><input type="date" required value={answer} onChange={e => setAnswer(e.target.value)}/></label>
        : <label className="field"><span>{tr('lastFourDigits')}</span><input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" required value={answer} onChange={e => setAnswer(e.target.value)}/></label>}
      <div className="actions"><button className="primary" type="submit">{tr(busy ? 'busy' : 'next')} <span>→</span></button></div>
    </fieldset></form>
    : opened.arrived ? <p>{trVisit('checkInArrived')}</p>
    : opened.enRoute ? <p>{tr('checkInEnRoute')}</p>
    : opened.formsOpen ? <><p>{trVisit('checkInFormsFirst')}</p><div className="actions"><a className="primary" href={`/?onboard=${encodeURIComponent(link.requestId)}.${link.token}&then=check-in`}>{tr('finishForms')} <span>→</span></a></div></>
    : <form onSubmit={confirm}><fieldset disabled={busy}>
      <h2 className="verifyHeading">{tr('confirmDetails')}</h2>
      <p>{trVisit(opened.verifiedAt ? 'checkInAgainNote' : 'checkInReviewNote')}</p>
      <dl className="summary">{(owner || other) && <div><dt>{tr(owner ? 'owner' : 'requestedBy')}</dt><dd>{opened.contactName}</dd></div>}<div><dt>{tr(owner ? 'petName' : other ? 'patientName' : 'name')}</dt><dd>{opened.name}</dd></div></dl>
      <p className="hint">{tr('checkInNameNote')}</p>
      <div className="fields">{input('phone', owner ? 'ownerPhone' : other ? 'yourPhone' : 'phone', 'tel', true, opened.messageChannels.includes('text') ? tr('checkInTextsNote') : '')}{input('email', owner ? 'ownerEmail' : other ? 'yourEmail' : 'email', 'email', opened.kind === 'new', opened.messageChannels.includes('email') ? tr('checkInEmailsNote') : '')}{input('address', owner ? 'ownerAddress' : 'address', 'text', opened.kind === 'new' || houseCall, houseCall ? tr('houseCallAddressNote') : '')}</div>
      {opened.choices.insurance && <><h3 className="verifyHeading">{tr('coverage')}</h3>
      <div className="options"><button type="button" aria-pressed={details.coverage === 'insurance'} className={details.coverage === 'insurance' ? 'choice selected' : 'choice'} onClick={() => change({ coverage: 'insurance' })}>{tr('insurance')}</button>{opened.choices.selfPay && <button type="button" aria-pressed={details.coverage === 'self-pay'} className={details.coverage === 'self-pay' ? 'choice selected' : 'choice'} onClick={() => change({ coverage: 'self-pay', carrier: '', memberId: '', referral: '' })}>{tr('selfPay')}</button>}</div>
      {details.coverage === 'insurance' && <div className="fields"><label className="field"><span>{tr('carrier')}</span><select required value={opened.choices.carriers.includes(details.carrier) ? details.carrier : ''} onChange={e => change({ carrier: e.target.value })}><option value="">{tr('choose')}</option>{opened.choices.carriers.map(c => <option key={c}>{c}</option>)}</select></label>{input('memberId', 'memberId')}{opened.choices.referral && input('referral', 'referralInfo')}</div>}</>}
      <label className="check"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{tr('checkInConfirm')}</label>
      <div className="actions"><button className="primary" type="submit">{busy ? tr('busy') : trVisit('checkInButton')} <span>→</span></button></div>
    </fieldset></form>}
  </section></main>;
}
