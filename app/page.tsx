"use client";
import { useEffect, useState, type ReactNode } from 'react';
import { petSpeciesList, relationships, emptyIntake, changeIntake, composeAddress, emptyAddress, type AddressParts, validateIntake, correctionStep, phoneLink, onboardingErrors, membershipAsked, insuranceOffered, agreementRequired, type Intake, type Practice, type Slot, type Handoff, type Language } from '../lib/demo';
import { getVisibleSpecialties, getVisibleServices, getEligibleDoctors } from '../lib/scheduling';
import { t, type Word } from '../lib/i18n';
import { practiceIdentity } from '../lib/concierge-demo';
import RequestDetails from './request-details';
import { dueOf, dueText, isOverdue, MAX_PATIENT_UPDATE } from '../lib/request-tracking';
import AppointmentPass from './appointment-pass';
import { PatientQuestionnaires, QuestionnaireSummary } from './patient-questionnaires';
import { questionnaireCopy, questionnaireText, QUESTIONNAIRE_VERSION, VET_QUESTIONNAIRE_VERSION } from '../lib/questionnaires';
import PracticeResults from './practice-results';
import RequestOptions from './request-options';
import Memberships from './memberships';
import { planIdFor, type MembershipPlan } from '../lib/membership-billing';
import { brandPalette, defaultPracticeOptions, validBrandColor, validReviewUrl, MAX_LOGO_CHARS } from '../lib/practice-options';
import { validTelehealthUrl, visitKindLabel, visitKindOf, visitKinds, type VisitKind } from '../lib/visit-kinds';
import { matchTemplateServices, specialtyTemplate, specialtyTemplateIds, specialtyTemplates, suggestedReferralServices, type SpecialtyTemplateId } from '../lib/specialty-templates';
import { IDLE_MS } from '../lib/session-policy';
import { StaffLogin, StaffAccess, staffApi } from './staff-access';
import { browserJson } from '../lib/browser-json';
import { requestGeneration } from '../lib/request-generation';
import { removeSavedDraft, type NoteDrafts } from '../lib/note-drafts';
import { applySavedRequest, matchesQueueSearch, type QueueCounts } from '../lib/staff-queue';

type StaffData = { user?: { id: string; name: string; role: string; permissions: string[] }; counts?: QueueCounts; nextCursor?: string | null; requests: Handoff[]; audit: { id: string; timestamp: string; actor: string; action: string; detail: string }[] };
const statusLabels: Record<string, string> = { pending: 'Awaiting review', 'in-review': 'In review', completed: 'Review completed' };
const stages: Word[] = ['language', 'identity', 'request', 'coverage', 'forms', 'review'];
async function api(operation?: string, data: Record<string, unknown> = {}, staff = false, cursor = '') {
  return browserJson(`/api/demo${staff ? '?view=staff' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '') : ''}`, operation ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, ...data }) } : { cache: 'no-store' });
}
export default function App() {
  const [view, setView] = useState<'patient' | 'staff' | 'practice' | 'access' | 'results' | 'memberships'>('patient');
  const [practice, setPractice] = useState<Practice | null>(null);
  // 'pilot' is a hosted deployment for one real practice: no demo branding or fictional-data notes.
  const [mode, setMode] = useState<'demo' | 'pilot'>('demo');
  const pilot = mode === 'pilot';
  // sampleTimes: example appointment times are allowed (local demo, or a hosted demo with fictional data).
  const [sampleTimes, setSampleTimes] = useState(true);
  const fictionalHosted = pilot && sampleTimes;
  useEffect(() => { if (practice?.name) document.title = pilot ? `${practice.name} · VC Concierge` : `${practice.name} — VC Concierge demo`; }, [pilot, practice?.name]);
  const [draft, setDraft] = useState<Practice | null>(null);
  const [staffData, setStaffData] = useState<StaffData>({ requests: [], audit: [] });
  const [d, setD] = useState<Intake>(emptyIntake);
  const [step, setStep] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [busy, setBusy] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const [trackLink, setTrackLink] = useState('');
  const [trackCopied, setTrackCopied] = useState(false);
  const [booked, setBooked] = useState(false);
  // Book first, then onboarding (coverage, questionnaires, consent) right away or later from a saved link.
  const [phase, setPhase] = useState<'request' | 'onboarding' | 'onboarded'>('request');
  const [onboard, setOnboard] = useState<{ requestId: string; token: string; appointment?: string } | null>(null);
  const [showLater, setShowLater] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState('');
  const [noteDrafts, setNoteDrafts] = useState<NoteDrafts>({});
  const [requests] = useState(requestGeneration);
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatus, setQueueStatus] = useState('all');
  const [queueTeam, setQueueTeam] = useState('all');
  const [queueHandling, setQueueHandling] = useState<'all' | 'mine' | 'unowned' | 'overdue'>('all');
  const [updateDrafts, setUpdateDrafts] = useState<Record<string, string>>({});
  const canManageRequests = staffData.user?.permissions.includes('change-status') ?? false;
  const canAddNotes = staffData.user?.permissions.includes('add-notes') ?? false;
  const canPublish = staffData.user?.permissions.includes('publish') ?? false;
  const tr = (key: Word) => t(d.language, key);
  const vet = practice?.options?.practiceType === 'veterinary';
  const forOther = !vet && Boolean(practice?.options?.familyBooking) && d.bookingFor === 'other';
  const clearStaffSnapshot = () => { setStaffData({ requests: [], audit: [] }); setDraft(null); setSelected(''); setNoteDrafts({}); };
  const load = async (target = view) => {
    const current = requests.begin();
    setBusy(true); setLoading(true); setError('');
    try {
      const result = await api(undefined, {}, target !== 'patient');
      if (!current()) return;
      setPractice(result.practice); setDraft(structuredClone(result.practice)); if (result.mode === 'pilot' || result.mode === 'demo') setMode(result.mode); if (typeof result.sampleTimes === 'boolean') setSampleTimes(result.sampleTimes);
      if (target !== 'patient') setStaffData(result);
      if (target === 'patient' && d.revision && d.revision !== result.practice.revision) { setStep(2); setSlots([]); }
      setD(old => old.revision === result.practice.revision ? old : { ...old, revision: result.practice.revision, formsVersion: result.practice.formsVersion, idempotencyKey: old.idempotencyKey || crypto.randomUUID(), specialtyId: '', serviceId: '', doctorId: '', slotId: '', consent: false, signature: '', ...(result.practice.options?.practiceType === 'veterinary' ? { bookingFor: 'other' as const, contactRelationship: 'owner' as const } : { petSpecies: '' as const, petBreed: '', ...(result.practice.options?.familyBooking && old.contactRelationship !== 'owner' ? {} : { bookingFor: 'self' as const, contactName: '', contactRelationship: '' as const }) }), questionnaire: old.questionnaire.includes(`"version":"${result.practice.options?.practiceType === 'veterinary' ? VET_QUESTIONNAIRE_VERSION : QUESTIONNAIRE_VERSION}"`) ? old.questionnaire : '' });
    } catch (e) { if (!current()) return; if (target !== 'patient') clearStaffSnapshot(); setError(target !== 'patient' && [401,403].includes((e as any).status) ? '' : (e as Error).message); }
    finally { if (current()) { setBusy(false); setLoading(false); } }
  };
  useEffect(() => {
    // Clear PHI left by the older prototype when this demo shares its origin.
    try { for (const key of ['bams-care-platform:requests','bams-care-platform:audit','bams-care-platform:recent-tracking']) window.localStorage.removeItem(key); } catch { /* Storage may be blocked by the browser. */ }
    const googleResult = new URLSearchParams(window.location.search).get('googleSignIn');
    if (googleResult) { window.history.replaceState(null, '', '/'); setView('access'); if (googleResult === 'failed') setNotice('Google sign-in could not be completed. Use your authorized BAMS Google account and try again.'); void load('access'); } else if (new URLSearchParams(window.location.search).get('onboard')) void load().then(() => openOnboardingLink(new URLSearchParams(window.location.search).get('onboard')!)); else void load('patient');
    return () => requests.invalidate();
  }, []);
  useEffect(() => { document.documentElement.lang = view === 'patient' ? d.language : 'en'; }, [d.language, view]);
  const change = (patch: Partial<Intake>) => { setD(old => changeIntake(old, patch)); setError(''); };
  const [addr, setAddr] = useState<AddressParts>(emptyAddress);
  const changeAddr = (patch: Partial<AddressParts>) => { const parts = { ...addr, ...patch }; setAddr(parts); change({ address: composeAddress(parts) }); };
  const addrInput = (key: keyof AddressParts, word: Word, extra: { required?: boolean; pattern?: string; maxLength?: number; inputMode?: 'numeric' | 'text'; autoComplete?: string } = {}) => <Field label={tr(word)}><input required={extra.required ?? true} pattern={extra.pattern} inputMode={extra.inputMode} autoComplete={extra.autoComplete} maxLength={extra.maxLength ?? 200} value={addr[key]} onChange={e => changeAddr({ [key]: key === 'state' ? e.target.value.toUpperCase() : e.target.value })}/></Field>;
  const switchView = (target: typeof view) => { if (target === 'patient') clearStaffSnapshot(); setView(target); setNotice(''); void load(target); };
  const runLogout = async () => { setBusy(true); try { await staffApi('logout'); clearStaffSnapshot(); setError(''); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } };
  // Clear patient data from the screen and end the session after 15 idle minutes. The server enforces the same limit.
  useEffect(() => {
    if (!staffData.user) return;
    let timer = window.setTimeout(() => void runLogout(), IDLE_MS);
    const reset = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void runLogout(), IDLE_MS); };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    events.forEach(name => window.addEventListener(name, reset, { passive: true }));
    return () => { window.clearTimeout(timer); events.forEach(name => window.removeEventListener(name, reset)); };
  }, [staffData.user?.id]);
  const reset = () => { setD({ ...emptyIntake(), language: d.language, revision: practice!.revision, formsVersion: practice!.formsVersion, idempotencyKey: crypto.randomUUID() }); setStep(0); setSlots([]); setReceipt(''); setTrackLink(''); setTrackCopied(false); setBooked(false); setError(''); setAddr(emptyAddress); setPhase('request'); setOnboard(null); setShowLater(false); setCopied(false); if (window.location.search.includes('onboard=')) window.history.replaceState(null, '', '/'); };
  const run = async (operation: string, data: Record<string, unknown>, done: (r: any) => void) => {
    const current = requests.begin();
    setBusy(true); setError('');
    try { const result = await api(operation, data); if (current()) done(result); } catch (e) {
      if (!current()) return;
      if (view !== 'patient' && [401, 403].includes((e as Error & { status?: number }).status ?? 0)) clearStaffSnapshot();
      setError((e as Error).message);
      if ((e as Error).message.includes('slotTaken')) { setSlots([]); setStep(2); change({ slotId: '' }); }
    } finally { if (current()) setBusy(false); }
  };
  const errorText = error.split(',').map(code => { try { return code === 'questionnaireError' ? questionnaireText(questionnaireCopy.error, d.language) : tr(code as Word); } catch { return view === 'patient' ? tr('networkError') : code; } }).join(' ');
  const doctors = practice ? getEligibleDoctors(practice.scheduling, d.kind, d.specialtyId, d.serviceId) : [];
  const slotLabel = (slot: Slot) => new Intl.DateTimeFormat(d.language === 'ht' ? 'fr-HT' : d.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York' }).format(new Date(slot.startsAt));
  const next = () => {
    const errors = phase === 'onboarding' ? onboardingErrors(practice!, d, d) : validateIntake(practice!, d, undefined, slots.length ? slots : undefined);
    const keys = step === 1 ? ['identityError', 'registrationError', 'contactError'] : step === 2 ? ['eligibilityError', 'slotError', 'existingRequired', 'refillError', 'detailsError', 'questionError', 'doctorError'] : step === 3 ? ['coverageError', 'membershipError', 'referralError'] : step === 4 ? ['questionnaireError', 'agreementError', 'consentError'] : [];
    const relevant = errors.filter(e => keys.includes(e));
    if (relevant.length) { setError(relevant.join(',')); return; }
    setError(''); setStep(step === 2 ? (d.action === 'schedule' ? 5 : 4) : step + 1);
  };
  const submit = () => {
    const errors = validateIntake(practice!, d, undefined, slots.length ? slots : undefined);
    if (errors.length) { setError(errors.join(',')); const target = correctionStep(errors); if (target !== null) setStep(target); return; }
    void run('submit', { intake: d }, r => { setBooked(Boolean(r.booked)); setReceipt(r.requestId); setTrackCopied(false); setTrackLink(r.statusToken ? `${window.location.origin}/track#${r.requestId}.${r.statusToken}` : ''); setOnboard(r.onboardingToken ? { requestId: r.requestId, token: r.onboardingToken } : null); });
  };
  const finishOnboarding = () => {
    const errors = onboardingErrors(practice!, d, d);
    if (errors.length) { setError(errors.join(',')); setStep(errors.some(e => ['coverageError', 'membershipError', 'referralError'].includes(e)) ? 3 : 4); return; }
    const { coverage, membership, agreement, carrier, memberId, referral, questionnaire, consent, signature, formsVersion } = d;
    void run('onboard', { requestId: onboard!.requestId, token: onboard!.token, onboarding: { coverage, membership, agreement, carrier, memberId, referral, questionnaire, consent, signature, formsVersion } }, () => { setPhase('onboarded'); setStep(5); });
  };
  const onboardingLink = onboard ? `${window.location.origin}/?onboard=${encodeURIComponent(onboard.requestId)}.${onboard.token}` : '';
  const openOnboardingLink = (link: string) => {
    const at = link.lastIndexOf('.');
    const requestId = link.slice(0, at), token = link.slice(at + 1);
    void run('onboardingStart', { requestId, token }, r => {
      setD(old => ({ ...old, ...r.booking, action: 'schedule', coverage: '', membership: '', agreement: '', carrier: '', memberId: '', referral: '', questionnaire: '', consent: false, signature: '' }));
      setOnboard({ requestId, token, appointment: r.booking.appointment }); setReceipt(requestId);
      setPhase(r.onboarding === 'pending' ? 'onboarding' : 'onboarded'); setStep(3);
    });
  };
  const edit = (target: number) => { setError(''); setStep(target); };
  const input = (key: keyof Intake, word: Word, type = 'text', required = true) => <Field label={tr(word)}><input required={required} type={type} value={String(d[key])} maxLength={500} onChange={e => change({ [key]: e.target.value })}/></Field>;
  const choose = (key: keyof Intake, word: Word, options: { id: string; name: string }[], patch: Partial<Intake> = {}) => <Field label={tr(word)}><select value={String(d[key])} onChange={e => { change({ ...patch, [key]: e.target.value }); if (['specialtyId', 'serviceId', 'doctorId'].includes(key)) setSlots([]); }}><option value="">{tr('choose')}</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>;
  const teams = [...new Set(staffData.requests.map(r => r.assignee))].sort();
  const handlingMatch = (r: typeof staffData.requests[number]) => queueHandling === 'all' || (queueHandling === 'mine' ? r.owner?.id === staffData.user?.id && r.status !== 'completed' : queueHandling === 'unowned' ? !r.owner && r.status !== 'completed' : isOverdue(r));
  const visibleRequests = staffData.requests.filter(r => (queueStatus === 'all' || r.status === queueStatus) && (queueTeam === 'all' || r.assignee === queueTeam) && handlingMatch(r) && matchesQueueSearch(r, queueSearch));
  const overdueLoaded = staffData.requests.filter(r => isOverdue(r)).length;
  const selectedRequest = visibleRequests.find(r => r.id === selected);
  const noteDraft = noteDrafts[selected] ?? { text: '', id: '' };
  const noteCount = selectedRequest?.staffNotes?.length ?? 0;
  const loadOlder = async () => {
    if (!staffData.nextCursor) return;
    const current = requests.begin();
    setBusy(true); setError('');
    try {
      const result = await api(undefined, {}, true, staffData.nextCursor);
      if (!current()) return;
      setStaffData(old => ({ ...old, user: result.user, counts: result.counts, nextCursor: result.nextCursor, requests: [...new Map([...old.requests, ...result.requests].map(r => [r.id, r])).values()] }));
    } catch (e) {
      if (!current()) return;
      if ([401, 403].includes((e as Error & { status?: number }).status ?? 0)) clearStaffSnapshot();
      setError((e as Error).message);
    } finally { if (current()) setBusy(false); }
  };
  const reloadSelected = async () => {
    if (!selectedRequest) return;
    const current = requests.begin();
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await browserJson(`/api/demo?view=staff&requestId=${encodeURIComponent(selectedRequest.id)}`, { cache: 'no-store' });
      if (!current()) return;
      setStaffData(old => ({ ...applySavedRequest(old, result), user: result.user }));
      setNotice('Request reloaded. Any unsaved note draft has been kept.');
    } catch (e) {
      if (!current()) return;
      if ([401, 403].includes((e as Error & { status?: number }).status ?? 0)) clearStaffSnapshot();
      setError((e as Error).message);
    } finally { if (current()) setBusy(false); }
  };
  const clearFilters = () => { setQueueSearch(''); setQueueStatus('all'); setQueueTeam('all'); setQueueHandling('all'); };
  const isQuestion = d.action === 'frontdesk' || d.action === 'doctorQuestion';
  const callUrl = phoneLink(practice?.frontDeskPhone);
  const beginQuestion = (action: 'frontdesk' | 'doctorQuestion') => {
    if (!practice) return;
    change({ action, kind: action === 'doctorQuestion' ? 'existing' : d.kind, doctorId: '', slotId: '', specialtyId: '', serviceId: '', details: '', consent: false, signature: '', revision: practice.revision, formsVersion: practice.formsVersion, idempotencyKey: crypto.randomUUID() });
    setReceipt(''); setTrackLink(''); setStep(1); setSlots([]);
  };
  const palette = brandPalette(practice?.options?.brandColor ?? '');
  const logo = practice?.options?.logoDataUrl || '';
  const mark = (symbol: string) => logo ? <img className="logo" src={logo} alt=""/> : <span className="mark" aria-hidden="true">{symbol}</span>;
  return <main style={palette ? { '--brand': palette.brand, '--brand-dark': palette.dark, '--brand-soft': palette.soft } as React.CSSProperties : undefined}>
    <header className="top">{pilot || !practice ? <a className="brand" href="/" aria-label={`${practice?.name ?? 'Practice'} home`}>{mark('+')}<span><b>{practice?.name}</b><small>powered by VC Concierge</small></span></a> : <a className="brand" href="/" aria-label={`${practice.name} demo home`}>{mark('+')}<span><b>{practice.name}</b><small>Fictional demo practice · powered by VC Concierge</small></span></a>}<nav aria-label="Demo views">{(['patient','staff', ...(practice?.options?.billingModel && practice.options.billingModel !== 'insurance' ? ['memberships'] as const : []),'results','practice','access'] as const).map(v => <button key={v} className={view === v ? 'active' : ''} disabled={busy} onClick={() => switchView(v)}>{v === 'patient' ? tr('patient') : v === 'staff' ? 'Staff queue' : v === 'memberships' ? 'Memberships' : v === 'access' ? 'Staff access' : v === 'results' ? 'Results' : 'Practice setup'}</button>)}</nav>{!pilot && <span className="pill">Demo</span>}</header>
    <section className="emergencyBanner" aria-label={tr('emergency')}><div><strong>{tr('emergency')}</strong><p>{tr('emergencyNote')}</p></div><a href="tel:911">{tr('call911')} ↗</a></section>
    <div className="workspace"><div className="pageTitle"><div><p className="eyebrow">{view === 'patient' ? (pilot ? '' : tr('demo')) : pilot ? `${(practice?.name ?? '').toUpperCase()} / PRACTICE WORKSPACE` : `${(practice?.name ?? 'VC Concierge').toUpperCase()} / PRACTICE WORKSPACE`}</p><h1>{view === 'patient' ? practice?.name || '' : view === 'staff' ? 'Patient requests' : view === 'memberships' ? 'Memberships' : view === 'access' ? 'Staff access' : view === 'results' ? 'VC Concierge results' : 'Practice setup'}</h1></div>{view !== 'patient' && <button className="secondary" disabled={busy} onClick={() => void load()}>Refresh</button>}</div>
    {view === 'patient' && fictionalHosted && <div className="practiceIntro"><p className="hint">{tr('hostedDemoNote')}</p></div>}
    {view === 'patient' && !pilot && <div className="practiceIntro"><p>{practiceIdentity.address}</p><p className="hint">{tr('practiceDemoNote')}</p></div>}
    {view === 'patient' && <section className="contactBar" aria-label={tr('contact')}><div><h2>{tr('contact')}</h2>{!callUrl && <p className="hint">{tr('phoneUnavailable')}</p>}</div><div className="contactActions"><button className="secondary" disabled={busy || !practice} onClick={() => beginQuestion('frontdesk')}>{tr('frontdesk')}</button><button className="secondary" disabled={busy || !practice} onClick={() => beginQuestion('doctorQuestion')}>{tr('doctorQuestion')}</button>{callUrl ? <a className="primary" href={callUrl}>{tr('callFrontDesk')} · {practice?.frontDeskPhone}</a> : <button className="primary" disabled aria-disabled="true">{tr('callFrontDesk')}</button>}</div></section>}
    {error && <div className="error" role="alert">{errorText}<button onClick={() => void load()} disabled={busy}>{view === 'patient' ? tr('reload') : 'Reload'}</button></div>}
    {notice && <p className="success" role="status">{notice}</p>}
    {view !== 'patient' && staffData.user && <div className="actions"><p>Signed in as {staffData.user.name} · {staffData.user.role === 'staff' ? 'Regular staff' : staffData.user.role}</p><button className="secondary" disabled={busy} onClick={() => void runLogout()}>Sign out</button></div>}
    {view !== 'patient' && !loading && !staffData.user ? <StaffLogin onSignedIn={() => void load(view)}/> : view === 'access' && staffData.user ? <StaffAccess onDenied={() => { clearStaffSnapshot(); setError(''); }} onChanged={() => void load(view)}/> : !practice ? <section className="card"><p role="status">{busy ? tr('busy') : tr('networkError')}</p><button onClick={() => void load()} disabled={busy}>{tr('reload')}</button></section> : view === 'patient' ? receipt && phase !== 'onboarding' ? <section className="card receipt"><div className="seal">✓</div>{phase === 'onboarded' ? <><h2>{tr('onboardingDone')}</h2><p>{tr('onboardingDoneNote')}</p>{onboard?.appointment && <p><strong>{tr('yourAppointment')}:</strong> {onboard.appointment}</p>}</> : <><h2>{tr(booked ? 'bookedTitle' : 'submitted')}</h2><p>{tr(booked ? 'bookedConfirmation' : isQuestion ? 'questionReceived' : 'confirmation')}</p></>}<code>{receipt}</code>{trackLink && phase !== 'onboarded' && <section className="trackOffer"><h3>{tr('trackTitle')}</h3><p className="hint">{tr('trackSave')}</p><code>{trackLink}</code><div className="actions"><a className="secondary" href={trackLink} target="_blank" rel="noreferrer noopener">{tr('openTracking')}</a><button className="secondary" onClick={() => { void navigator.clipboard?.writeText(trackLink).then(() => setTrackCopied(true), () => setTrackCopied(false)); }}>{tr(trackCopied ? 'linkCopied' : 'copyLink')}</button></div></section>}{phase === 'request' && onboard && <section className="onboardingOffer"><h3>{tr('onboardingTitle')}</h3><p>{tr('onboardingIntro')}</p><div className="actions"><button className="primary" onClick={() => { setError(''); setPhase('onboarding'); setStep(3); }}>{tr('onboardNow')} <span>→</span></button><button className="secondary" aria-expanded={showLater} onClick={() => setShowLater(true)}>{tr('onboardLater')}</button></div>{showLater && <div className="laterLink"><p className="hint">{tr('onboardLaterNote')}</p><code>{onboardingLink}</code><button className="secondary" onClick={() => { void navigator.clipboard?.writeText(onboardingLink).then(() => setCopied(true), () => setCopied(false)); }}>{tr(copied ? 'linkCopied' : 'copyLink')}</button></div>}</section>}<button className={onboard && phase === 'request' ? 'secondary' : 'primary'} onClick={reset}>{tr('restart')}</button></section> : <div className="patientGrid"><section className="card flow">
      <ol className="steps" aria-label={tr('progress')}>{stages.map((key, index) => ({ key, index })).filter(({ key }) => phase === 'onboarding' ? key === 'coverage' || key === 'forms' : d.action === 'schedule' ? key !== 'coverage' && key !== 'forms' : key !== 'coverage').map(({ key, index }, position) => <li key={key} className={index === step ? 'current' : index < step ? 'done' : ''} aria-current={index === step ? 'step' : undefined}><span>{position + 1}</span><small>{tr(key)}</small></li>)}</ol>
      <h2>{tr(stages[step])}</h2>
      <form onSubmit={e => { e.preventDefault(); if (phase === 'onboarding' && step === 4) finishOnboarding(); else if (step < 5) next(); else submit(); }}>
      <fieldset disabled={busy}>
      {step === 0 && <div className="options">{([['en','English'],['es','Español'],['pt','Português'],['ru','Русский'],['ht','Kreyòl']] as [Language,string][]).map(([id,label]) => <button key={id} type="button" className={d.language === id ? 'choice selected' : 'choice'} aria-pressed={d.language === id} onClick={() => { change({ language: id }); setStep(1); }}>{label}<span>{d.language === id ? '✓' : '→'}</span></button>)}</div>}
      {step === 1 && <><div className="segmented">{(['new','existing'] as const).map(kind => <button type="button" key={kind} className={d.kind === kind ? 'active' : ''} onClick={() => { change({ kind, action: kind === 'new' && !['schedule','frontdesk'].includes(d.action) ? 'frontdesk' : d.action, specialtyId: '', serviceId: '', doctorId: '', slotId: '', consent: false, signature: '' }); setSlots([]); }}>{tr(kind)}</button>)}</div>{!vet && practice.options?.familyBooking && <fieldset className="familyChoice"><legend>{tr('whoFor')}</legend><div className="segmented">{(['self','other'] as const).map(who => <button type="button" key={who} className={d.bookingFor === who ? 'active' : ''} aria-pressed={d.bookingFor === who} onClick={() => change({ bookingFor: who, ...(who === 'self' ? { contactName: '', contactRelationship: '' as const } : {}) })}>{tr(who === 'self' ? 'forMe' : 'forOther')}</button>)}</div></fieldset>}<div className="fields">{vet && <>{input('contactName','ownerName')}{input('name','petName')}<Field label={tr('species')}><select required value={d.petSpecies} onChange={e => change({ petSpecies: e.target.value as Intake['petSpecies'] })}><option value="">—</option>{petSpeciesList.map(x => <option key={x} value={x}>{tr(x)}</option>)}</select></Field>{input('petBreed','breed','text',false)}{input('dob','petDob','date')}{input('phone','ownerPhone','tel')}</>}{!vet && forOther && <>{input('contactName','contactName')}<Field label={tr('relationship')}><select required value={d.contactRelationship} onChange={e => change({ contactRelationship: e.target.value as Intake['contactRelationship'] })}><option value="">—</option>{relationships.map(r => <option key={r} value={r}>{tr(r)}</option>)}</select></Field></>}{!vet && <>{input('name', forOther ? 'patientName' : 'name')}{input('dob', forOther ? 'patientDob' : 'dob','date')}{input('phone', forOther ? 'yourPhone' : 'phone','tel')}</>}{d.kind === 'new' && d.action !== 'frontdesk' && <>{input('email', vet ? 'ownerEmail' : forOther ? 'yourEmail' : 'email','email')}{addrInput('line1','address1',{autoComplete:'address-line1'})}{addrInput('line2','address2',{required:false,autoComplete:'address-line2'})}{addrInput('city','city',{autoComplete:'address-level2'})}{addrInput('state','state',{pattern:'[A-Za-z]{2}',maxLength:2,autoComplete:'address-level1'})}{addrInput('zip','zip',{pattern:'[0-9]{5}(-[0-9]{4})?',maxLength:10,inputMode:'numeric',autoComplete:'postal-code'})}</>}</div><p className="hint">{tr('identityNote')}</p></>}
      {step === 2 && <><div className="options">{(['schedule','refill','referral','records','frontdesk','doctorQuestion'] as const).filter(a => d.kind === 'existing' || a === 'schedule' || a === 'frontdesk').map(action => <button type="button" key={action} className={d.action === action ? 'choice selected' : 'choice'} onClick={() => change({ action, consent: false, signature: '' })}>{tr(action)}<span>→</span></button>)}</div>{d.action === 'schedule' ? <div className="fields">
        {choose('specialtyId','specialty',getVisibleSpecialties(practice.scheduling),{ serviceId: '', doctorId: '', slotId: '' })}
        {d.specialtyId && choose('serviceId','service',getVisibleServices(practice.scheduling,d.specialtyId),{ doctorId: '', slotId: '' })}
        {d.serviceId && choose('doctorId','doctor',doctors,{ slotId: '' })}
        {d.serviceId && doctors.length === 0 && <p className="hint">{tr('noDoctor')}</p>}
        {d.doctorId && pilot && !sampleTimes && <p className="hint" role="status">{tr('schedulingOffline')}{practice?.frontDeskPhone ? ` ${practice.frontDeskPhone}` : ''}</p>}
        {d.doctorId && (!pilot || sampleTimes) && <button type="button" className="secondary" onClick={() => void run('availability',{ intake: d },r => { setSlots(r.slots); change({ slotId: '' }); })}>{tr('loadSlots')}</button>}
        {slots.length > 0 && choose('slotId','time',slots.map(s => ({ id: s.id, name: slotLabel(s) })))}
        {slots.length > 0 && <p className="hint">America/New_York{pilot && !sampleTimes ? '' : ` · ${tr('demo')}`}</p>}
        {slots.length > 0 && practice.options?.bookingMode === 'instant' && <p className="hint">{tr('instantBookingNote')}</p>}
      </div> : isQuestion ? <><p className="hint">{tr('questionNote')}</p>{d.action === 'doctorQuestion' && choose('doctorId','doctor',practice.scheduling.doctors.filter(doctor => doctor.visible))}<Field label={tr('question')}><textarea required minLength={5} maxLength={2000} value={d.details} onChange={e => change({ details: e.target.value })}/></Field></> : <div className="fields">{d.action === 'refill' ? <>{input('medication','medication')}{input('pharmacy','pharmacy')}</> : <>{input('destination','destination')}<Field label={tr('details')}><textarea required maxLength={2000} value={d.details} onChange={e => change({ details: e.target.value })}/></Field></>}</div>}</>}
      {step === 3 && <>{phase === 'onboarding' && <p className="hint">{onboard?.appointment ? `${tr('yourAppointment')}: ${onboard.appointment}. ` : ''}{tr('onboardingIntro')}</p>}{membershipAsked(practice) && <><h3>{tr('membershipQuestion')}</h3><div className="options">{(['member', 'joining'] as const).map(m => <button type="button" key={m} className={d.membership === m ? 'choice selected' : 'choice'} onClick={() => change({ membership: m })}>{tr(m === 'member' ? 'isMember' : 'joining')}</button>)}</div><p className="hint">{tr(d.membership === 'joining' ? 'joiningNote' : 'membershipNote')}</p></>}{insuranceOffered(practice) && <>{membershipAsked(practice) && <h3>{tr('visitBilling')}</h3>}<div className="options"><button type="button" className={d.coverage === 'insurance' ? 'choice selected' : 'choice'} onClick={() => change({ coverage: 'insurance' })}>{tr('insurance')}</button>{practice.selfPay && <button type="button" className={d.coverage === 'self-pay' ? 'choice selected' : 'choice'} onClick={() => change({ coverage: 'self-pay', carrier: '', memberId: '', referral: '' })}>{tr('selfPay')}</button>}</div>{d.coverage === 'insurance' && <div className="fields">{choose('carrier','carrier',practice.carriers.map(c => ({ id: c, name: c })))}{input('memberId','memberId')}{practice.referralServices.includes(d.serviceId) && input('referral','referralInfo')}</div>}<p className="hint">{tr('coverageNote')}</p></>}</>}
      {step === 4 && <>{d.action === 'schedule' && <PatientQuestionnaires value={d.questionnaire} language={d.language} template={practice.options?.specialtyTemplate || ''} version={vet ? VET_QUESTIONNAIRE_VERSION : QUESTIONNAIRE_VERSION} live={pilot} onChange={questionnaire => change({ questionnaire })}/>}{agreementRequired(practice, d) && <><article className="policy agreement"><h3>{tr('agreementTitle')}</h3><p className="agreementText">{practice.options!.membershipAgreement}</p></article><label className="check"><input type="checkbox" checked={d.agreement === 'accepted'} onChange={e => change({ agreement: e.target.checked ? 'accepted' : '' })}/>{tr('agreementAccept')}</label><p className="hint">{tr('agreementNote')}</p></>}<article className="policy"><h3>{practice.name} · v{practice.formsVersion}</h3><p>{tr('consentText')}</p></article><label className="check"><input type="checkbox" required checked={d.consent} onChange={e => change({ consent: e.target.checked })}/>{tr('agree')}</label>{d.action === 'schedule' && <p className="questionnaireAttestation">{questionnaireText(questionnaireCopy.attestation, d.language)}</p>}{input('signature', forOther || vet ? 'signatureOther' : 'signature')}{forOther && <p className="hint">{tr('onBehalfNote')}</p>}</>}
      {step === 5 && <><div className="actions">{(d.action === 'schedule' ? [1,2] : [1,2,4]).map(target => <button key={target} type="button" className="secondary" onClick={() => edit(target)}>{tr('edit')} · {tr(stages[target])}</button>)}</div><dl className="summary">{vet && <><Row label={tr('owner')} value={d.contactName}/><Row label={tr('pet')} value={`${d.name} · ${tr(d.petSpecies || 'otherPet')}${d.petBreed ? ` · ${d.petBreed}` : ''}`}/></>}{forOther && <Row label={tr('requestedBy')} value={`${d.contactName} · ${tr(d.contactRelationship || 'otherFamily')}`}/>}{!vet && <Row label={tr(forOther ? 'patientName' : 'name')} value={d.name}/>}<Row label={tr(vet ? 'petDob' : 'dob')} value={d.dob} obscured/><Row label={tr(vet ? 'ownerPhone' : forOther ? 'yourPhone' : 'phone')} value={d.phone}/>{d.kind === 'new' && d.action !== 'frontdesk' && <><Row label={tr('email')} value={d.email}/><Row label={tr('address')} value={d.address}/></>}<Row label={tr('request')} value={tr(d.action)}/>{d.action === 'schedule' ? <><Row label={tr('specialty')} value={practice.scheduling.specialties.find(s => s.id === d.specialtyId)?.name} obscured/><Row label={tr('service')} value={practice.scheduling.specialties.flatMap(s => s.services).find(s => s.id === d.serviceId)?.name}/><Row label={tr('doctor')} value={doctors.find(v => v.id === d.doctorId)?.name}/><Row label={tr('time')} value={slots.find(s => s.id === d.slotId) ? slotLabel(slots.find(s => s.id === d.slotId)!) : d.slotId}/></> : isQuestion ? <>{d.action === 'doctorQuestion' && <Row label={tr('doctor')} value={practice.scheduling.doctors.find(v => v.id === d.doctorId)?.name}/>}<Row label={tr('question')} value={d.details}/></> : d.action === 'refill' ? <><Row label={tr('medication')} value={d.medication}/><Row label={tr('pharmacy')} value={d.pharmacy}/></> : <><Row label={tr('destination')} value={d.destination}/><Row label={tr('details')} value={d.details}/></>}{d.action !== 'schedule' && <Row label={tr('signature')} value={d.signature}/>}</dl><p className="hint">{tr('identityNote')} {d.action === 'schedule' && tr('bookingFirstNote')}</p></>}
      <div className="actions">{step > 0 && <button type="button" className="secondary" onClick={() => { setError(''); if (phase === 'onboarding' && step === 3) { setPhase('request'); return; } setStep(step === 5 && d.action === 'schedule' ? 2 : step === 4 && d.action !== 'schedule' ? 2 : step - 1); }}>{tr('back')}</button>}<button className="primary" type="submit">{busy ? tr('busy') : tr(phase === 'onboarding' && step === 4 ? 'finishOnboarding' : step === 5 ? (d.action === 'schedule' ? 'bookNow' : 'submit') : 'next')} <span>→</span></button></div>
      </fieldset></form></section><aside><section className="card side"><p className="eyebrow">{tr('request')}</p><h3>{tr(d.action)}</h3><dl className="summary"><Row label={tr('patient')} value={tr(d.kind)}/>{d.name && <Row label={tr('name')} value={d.name}/>}<Row label={tr('language')} value={d.language.toUpperCase()}/>{d.action === 'schedule' && d.serviceId && <Row label={tr('service')} value={practice.scheduling.specialties.flatMap(s => s.services).find(s => s.id === d.serviceId)?.name}/>}{d.action === 'schedule' && d.doctorId && <Row label={tr('doctor')} value={practice.scheduling.doctors.find(v => v.id === d.doctorId)?.name}/>}{d.action === 'schedule' && d.slotId && <Row label={tr('time')} value={slots.find(s => s.id === d.slotId) ? slotLabel(slots.find(s => s.id === d.slotId)!) : d.slotId.includes('|') ? slotLabel({ id: d.slotId, startsAt: d.slotId.split('|')[1] }) : ''}/>}</dl><p className="hint">{tr('identityNote')}</p></section><section className="card sideTeam"><h3>{tr("careTeam")}</h3>{practice?.scheduling.doctors.filter(doctor => doctor.visible).map(doctor => <p key={doctor.id}>{doctor.name}</p>)}{!pilot && <p className="hint">{tr("teamNote")}</p>}</section></aside></div>
    : view === 'staff' && loading ? <section className="card"><p role="status">Loading patient requests…</p></section> : view === 'staff' ? <><div className="stats"><section className="card"><strong>{staffData.counts?.pending ?? 0}</strong><span>Awaiting review · all requests</span></section><section className="card"><strong>{staffData.counts?.inReview ?? 0}</strong><span>In review · all requests</span></section><section className="card"><strong>{overdueLoaded}</strong><span>Overdue · loaded requests</span></section><section className="card"><strong>{practice?.options?.athenaBooking ? 'Staff button' : 'Off'}</strong><span>athenahealth booking</span></section></div><div className="staffGrid"><section className="card"><h2>Request queue</h2><div className="queueFilters"><Field label="Search patient, team or request"><input type="search" value={queueSearch} onChange={e => setQueueSearch(e.target.value)} placeholder="Name or request reference"/></Field><Field label="Assigned team"><select value={queueTeam} onChange={e => setQueueTeam(e.target.value)}><option value="all">All teams</option>{teams.map(team => <option key={team} value={team}>{team}</option>)}</select></Field><Field label="Status"><select value={queueStatus} onChange={e => setQueueStatus(e.target.value)}><option value="all">All statuses</option><option value="pending">Awaiting review</option><option value="in-review">In review</option><option value="completed">Review completed</option></select></Field></div><Field label="Owner and due time"><select value={queueHandling} onChange={e => setQueueHandling(e.target.value as typeof queueHandling)}><option value="all">All requests</option><option value="mine">Mine (open)</option><option value="unowned">No owner (open)</option><option value="overdue">Overdue</option></select></Field><button className="secondary" disabled={!queueSearch && queueStatus === 'all' && queueTeam === 'all' && queueHandling === 'all'} onClick={clearFilters}>Clear filters</button><p className="hint" role="status">{visibleRequests.length} of {staffData.requests.length} loaded requests · newest first</p>{staffData.nextCursor && <button className="secondary" disabled={busy} onClick={() => void loadOlder()}>{busy ? 'Loading…' : 'Load older requests'}</button>}{!staffData.requests.length ? <div className="empty"><h3>No requests yet</h3><p>Complete a patient request to see the staff handoff here.</p><button className="primary" onClick={() => switchView('patient')}>Open patient flow</button></div> : <div className="requestList">{!visibleRequests.length && <p className="hint">No requests match these filters.</p>}{visibleRequests.map(r => <button key={r.id} className={selected === r.id ? 'requestRow selected' : 'requestRow'} onClick={() => setSelected(r.id)}><span><strong>{r.name}</strong><small>{t(r.language,r.action)} · {r.assignee}{r.booking ? ' · Booked by patient' : ''}</small><small className={isOverdue(r) ? 'due late' : 'due'}>{dueText(r)} · {r.owner ? <span className="ownerTag">Owner: {r.owner.name}</span> : 'No owner'}</small></span><span className="badge">{statusLabels[r.status] || r.status}</span></button>)}</div>}</section><section className="card"><h2>Handoff details</h2>{selectedRequest ? <><button className="secondary" disabled={busy} onClick={() => void reloadSelected()}>Reload this request</button><RequestDetails record={selectedRequest}/><section className="handling"><h3>Owner, due time and patient status</h3><p><strong>{selectedRequest.owner ? `Owner: ${selectedRequest.owner.name}` : 'No owner yet'}</strong> · <span className={isOverdue(selectedRequest) ? 'due late' : 'due'}>{dueText(selectedRequest)}</span>{selectedRequest.status !== 'completed' && <> · due {new Date(dueOf(selectedRequest)).toLocaleString()}</>}</p><div className="actions">{selectedRequest.owner?.id !== staffData.user?.id && <button className="secondary" disabled={busy || !canManageRequests} onClick={() => void run('handle', { id: selectedRequest.id, owner: 'me' }, result => { setStaffData(old => applySavedRequest(old, result)); setNotice('You own this request now. Nothing was sent to the patient.'); })}>{selectedRequest.owner ? 'Take it over' : 'Take this request'}</button>}{selectedRequest.owner && <button className="secondary" disabled={busy || !canManageRequests} onClick={() => void run('handle', { id: selectedRequest.id, owner: 'none' }, result => { setStaffData(old => applySavedRequest(old, result)); setNotice('Handed back to the team.'); })}>Hand back to the team</button>}</div><form onSubmit={e => { e.preventDefault(); const text = updateDrafts[selectedRequest.id] ?? ''; void run('handle', { id: selectedRequest.id, patientUpdate: text }, result => { setStaffData(old => applySavedRequest(old, result)); setUpdateDrafts(old => { const n = { ...old }; delete n[selectedRequest.id]; return n; }); setNotice(text.trim() ? 'Update saved. The patient sees it on their status page; no message was sent.' : 'Patient update cleared.'); }); }}><Field label="Update the patient sees (no clinical details)"><textarea maxLength={MAX_PATIENT_UPDATE} rows={2} disabled={busy || !canManageRequests} placeholder="e.g. Sent to Dr. Marsh for approval. Expect a call from the pharmacy by Monday." value={updateDrafts[selectedRequest.id] ?? selectedRequest.patientUpdate?.text ?? ''} onChange={e => { const v = e.target.value; setUpdateDrafts(old => ({ ...old, [selectedRequest.id]: v })); }}/></Field><p className="hint">Shown on the patient's private status page with the stage (received, being handled, done), the owner's first name and the due time. Nothing is texted or emailed.</p><button className="secondary" type="submit" disabled={busy || !canManageRequests || (updateDrafts[selectedRequest.id] ?? selectedRequest.patientUpdate?.text ?? '') === (selectedRequest.patientUpdate?.text ?? '')}>Save patient update</button></form></section><AppointmentPass key={selectedRequest.id} record={selectedRequest} canManage={canManageRequests}/><RequestOptions record={selectedRequest} canManage={canManageRequests}/>{!canManageRequests && !canAddNotes && <p className="hint">Your account has read-only request access.</p>}<form onSubmit={e => { e.preventDefault(); const note = noteDraft; void run('note', { id: selectedRequest.id, noteId: note.id, text: note.text }, result => { setStaffData(old => applySavedRequest(old, result)); setNoteDrafts(old => removeSavedDraft(old, selectedRequest.id, note.id)); setNotice('Internal note saved. No patient message or EMR write sent.'); }); }}><Field label="Add internal staff note"><textarea required maxLength={2000} disabled={busy || !canAddNotes || noteCount >= 50} value={noteDraft.text} onChange={e => { const text = e.target.value; const id = crypto.randomUUID(); setNoteDrafts(old => ({ ...old, [selectedRequest.id]: { text, id } })); }}/></Field><p className="hint">For staff follow-up only. This does not send a reply to the patient or update TRIARQ.</p><p className="hint">{noteCount >= 50 ? 'This request has reached the 50-note limit.' : `${noteDraft.text.length}/2,000 characters. ${50 - noteCount} notes remaining.`} Unsaved drafts stay while switching requests, but are cleared when opening the patient view or leaving this page.</p><button className="secondary" disabled={busy || !canAddNotes || noteCount >= 50 || !noteDraft.text.trim()} type="submit">Save internal note</button></form><Field label="Staff workflow status"><select disabled={busy || !canManageRequests} value={selectedRequest.status} onChange={e => void run('status',{ id: selectedRequest.id, status: e.target.value, expectedStatus: selectedRequest.status, expectedVersion: selectedRequest.workflowVersion ?? 0 },result => { setStaffData(old => applySavedRequest(old, result)); setNotice('Staff status saved. No EMR write performed.'); })}>{['pending','in-review','completed'].map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></Field><p className="hint">Completed means staff review is complete. It does not indicate an EMR booking, prescription or records release.</p></> : <p className="hint">Select a request from the filtered queue to review its details and next steps.</p>}</section></div><section className="card audit"><h2>Audit trail</h2>{staffData.audit.map(a => <div key={a.id} className="auditRow"><time>{new Date(a.timestamp).toLocaleString()}</time><strong>{a.action}</strong><span>{a.actor} · {a.detail}</span></div>)}</section></>
    : view === 'memberships' ? <Memberships canManage={Boolean(staffData.user?.permissions.includes('change-status'))}/>
    : view === 'results' ? (staffData.user?.permissions.includes('view-results') ? <PracticeResults canEdit={staffData.user.permissions.includes('manage-results')}/> : <section className='card'><p>Results access is managed by your supervisor.</p></section>)
    : draft && <form onSubmit={e => { e.preventDefault(); void run('publish',{ practice: draft },r => { setPractice(r.practice); setDraft(structuredClone(r.practice)); setNotice('Published. Patient choices and server validation now use this configuration.'); }); }}><fieldset disabled={busy || !canPublish}><div className="configGrid"><section className="card"><h2>Practice and coverage</h2>{!canPublish && <p className="hint">Practice administrator access is required to publish changes.</p>}{!pilot && <p className="hint">TRIARQ is not connected. Provider IDs, slots, insurance and referral rules are demo examples awaiting practice approval. Public phone number and roster also require confirmation.</p>}<Field label="Practice name"><input required value={draft.name} maxLength={100} onChange={e => setDraft({ ...draft, name: e.target.value })}/></Field><Field label="Front-desk phone number"><input type="tel" placeholder="Enter this office’s phone number" value={draft.frontDeskPhone || ''} maxLength={30} onChange={e => setDraft({ ...draft, frontDeskPhone: e.target.value })}/></Field><p className="hint">Publish to activate this office’s Call front desk button. Leave blank until the office number is ready.</p><Field label="Accepted insurance plans (one per line)"><textarea value={draft.carriers.join('\n')} onChange={e => setDraft({ ...draft, carriers: e.target.value.split('\n') })}/></Field><label className="check"><input type="checkbox" checked={draft.selfPay} onChange={e => setDraft({ ...draft, selfPay: e.target.checked })}/>Allow self-pay</label><p className="hint">Insurance and referral details are collected for staff review. Eligibility is not confirmed by an insurer in this demo.</p><p className="hint">Consent form version {draft.formsVersion}. EMR writes are disabled in server code.</p><button className="primary" type="submit">{busy ? 'Publishing…' : 'Publish practice configuration'}</button></section><section className="card"><h2>Specialty → service → doctor</h2>{draft.scheduling.specialties.map((s, si) => <section className="configSpecialty" key={s.id}><Field label="Specialty"><input value={s.name} onChange={e => { const n = structuredClone(draft); n.scheduling.specialties[si].name = e.target.value; setDraft(n); }}/></Field><label className="check"><input type="checkbox" checked={s.visible} onChange={e => { const n = structuredClone(draft); n.scheduling.specialties[si].visible = e.target.checked; setDraft(n); }}/>Visible to patients</label>{s.services.map((v,vi) => <div className="serviceConfig" key={v.id}><Field label="Scheduling service"><input value={v.name} onChange={e => { const n = structuredClone(draft); n.scheduling.specialties[si].services[vi].name = e.target.value; setDraft(n); }}/></Field><label className="check"><input type="checkbox" checked={v.visible} onChange={e => { const n = structuredClone(draft); n.scheduling.specialties[si].services[vi].visible = e.target.checked; setDraft(n); }}/>Visible</label><Field label="Where the visit happens"><select value={visitKindOf(v)} onChange={e => { const n = structuredClone(draft); n.scheduling.specialties[si].services[vi].visitKind = e.target.value as VisitKind; setDraft(n); }}>{visitKinds.map(k => <option key={k} value={k}>{visitKindLabel[k]}</option>)}</select></Field><label className="check"><input type="checkbox" checked={draft.referralServices.includes(v.id)} onChange={e => setDraft({ ...draft, referralServices: e.target.checked ? [...draft.referralServices,v.id] : draft.referralServices.filter(id => id !== v.id) })}/>Referral required for insurance</label><small>{v.doctorIds.map(id => draft.scheduling.doctors.find(d => d.id === id)?.name).join(' · ')}</small></div>)}</section>)}</section><section className="card"><h2>Provider eligibility</h2>{draft.scheduling.doctors.map((doctor, index) => <section className="configSpecialty" key={doctor.id}><h3>{doctor.name}</h3><p className="hint">EMR reference {doctor.emrId} · {doctor.emrNewPatientEligibility === 'existing_only' ? 'Existing patients only — locked' : 'Sample permission — verify with the EMR'}</p>{(['visible','practiceNewPatients'] as const).map(key => <label key={key} className="check"><input type="checkbox" disabled={key === 'practiceNewPatients' && doctor.emrNewPatientEligibility === 'existing_only'} checked={doctor[key]} onChange={e => { const n = structuredClone(draft); n.scheduling.doctors[index][key] = e.target.checked; setDraft(n); }}/>{key === 'visible' ? 'Visible to patients' : 'Practice allows new patients'}</label>)}</section>)}</section><PracticeOptionsFields draft={draft} onChange={setDraft}/><SpecialtyStarterFields draft={draft} onChange={setDraft}/></div></fieldset></form>}
    <footer>{pilot ? 'VC Concierge by BAMS Technology' : view === 'patient' ? tr('demo') : 'Private demo · fictional patients only'}</footer></div>
  </main>;
}
function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label>; }
function Row({ label, value, obscured = false }: { label: string; value?: string | null; obscured?: boolean }) { return <div><dt>{label}</dt><dd>{obscured ? <span className="confirmObscured" aria-label={label}><span aria-hidden="true">••••••••</span></span> : value || '—'}</dd></div>; }

function PracticeOptionsFields({ draft, onChange }: { draft: Practice; onChange: (next: Practice) => void }) {
  const o = { ...defaultPracticeOptions, ...draft.options };
  const set = (patch: Partial<typeof o>) => onChange({ ...draft, options: { ...o, ...patch } });
  const reviewInvalid = !validReviewUrl(o.googleReviewUrl.trim());
  const [logoError, setLogoError] = useState('');
  return <section className="card practiceOptionsCard"><h2>Billing, branding, booking and payments</h2><p className="hint">Saved when you publish the practice configuration.</p>
    <Field label="How patients book"><select value={o.bookingMode} onChange={e => set({ bookingMode: e.target.value as typeof o.bookingMode })}><option value="request">Request a time (staff confirm)</option><option value="instant">Instant booking (patient picks and books)</option></select></Field>
    <p className="hint">Instant booking holds the chosen time so no one else can take it. When the EHR is connected, VC Concierge also books it there. Until then, staff add it to the EHR schedule.</p>
    <Field label="Video visit link (telehealth)"><input type="url" placeholder="https://doxy.me/your-room" value={o.telehealthUrl} maxLength={300} aria-invalid={!validTelehealthUrl(o.telehealthUrl.trim())} onChange={e => set({ telehealthUrl: e.target.value })}/></Field>
    <p className="hint">{validTelehealthUrl(o.telehealthUrl.trim()) ? 'Your own video room (Zoom, Doxy.me or your EHR). Telehealth patients see it on their pass instead of a QR code, and tap I\'m ready to check in. Choose which services are telehealth or house calls under each service above.' : 'Use an https:// link.'}</p>
    <label className="check"><input type="checkbox" checked={o.eligibilityChecks} onChange={e => set({ eligibilityChecks: e.target.checked })}/>Staff can check insurance eligibility</label>
    <p className="hint">Off by default because eligibility is currently verified in the practice's own EMR. Results are demo answers until a clearinghouse is connected.</p>
    <label className="check"><input type="checkbox" checked={o.paymentsEnabled} onChange={e => set({ paymentsEnabled: e.target.checked })}/>Staff can request patient payments</label>
    <p className="hint">Patients pay copays and balances from their check-in pass, through Stripe once a key is configured.</p>
    <Field label="Billing"><select value={o.billingModel} onChange={e => set({ billingModel: e.target.value as typeof o.billingModel })}><option value="hybrid">Hybrid: membership fee, visits may be billed to insurance</option><option value="membership">Membership only: no insurance at booking</option><option value="insurance">Insurance only: no membership</option></select></Field>
    <p className="hint">{o.billingModel === 'insurance' ? 'Patients choose insurance or self-pay, as in a conventional practice.' : o.billingModel === 'membership' ? 'Patients say whether they are a member or would like to join. Insurance plans and referral rules are not used.' : 'Patients say whether they are a member or would like to join, then choose insurance or self-pay for the visit.'} Staff confirm membership. Publishing restarts any patient form in progress.</p>
    {o.billingModel !== 'insurance' && <><Field label="Membership agreement (shown to people who want to join)"><textarea rows={8} maxLength={12000} value={o.membershipAgreement} placeholder="Paste your membership agreement: fee, term, cancellation and refunds, what membership covers, and that membership is not insurance." onChange={e => set({ membershipAgreement: e.target.value })}/></Field>
    <p className="hint">Use the wording your attorney approved. People who want to join must accept it before they sign, and the exact text they accepted is saved with their request. Leave blank to send the agreement yourself.</p>
    <MembershipPlansFields plans={o.membershipPlans} onChange={membershipPlans => set({ membershipPlans })}/></>}
    <h3>Practice branding</h3>
    <Field label="Brand color"><span className="brandColorField"><input type="color" value={o.brandColor || '#be123c'} onChange={e => set({ brandColor: e.target.value })}/><input value={o.brandColor} placeholder="#be123c (VC Concierge default)" maxLength={7} aria-invalid={!validBrandColor(o.brandColor.trim())} onChange={e => set({ brandColor: e.target.value.trim() })}/></span></Field>
    <p className="hint">{validBrandColor(o.brandColor.trim()) ? 'Used for buttons and highlights on patient pages. Leave blank for the VC Concierge color.' : 'This color is too light for white button text. Choose a darker shade.'}</p>
    <Field label="Logo (PNG, JPEG or WebP, under 100 KB)"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; const reader = new FileReader(); reader.onload = () => { const url = String(reader.result); if (url.length > MAX_LOGO_CHARS) { setLogoError('That logo is over 100 KB. Use a smaller image.'); return; } setLogoError(''); set({ logoDataUrl: url }); }; reader.readAsDataURL(file); }}/></Field>
    {o.logoDataUrl && <div className="logoPreview"><img className="logo" src={o.logoDataUrl} alt="Practice logo preview"/><button type="button" className="secondary" onClick={() => set({ logoDataUrl: '' })}>Remove logo</button></div>}
    <p className="hint">{logoError || 'Shown in place of the mark at the top of patient pages, beside the practice name.'}</p>
    <Field label="Practice type"><select value={o.practiceType} onChange={e => set({ practiceType: e.target.value as typeof o.practiceType })}><option value="medical">Medical or dental (patients book for themselves)</option><option value="veterinary">Veterinary (owners book for their pets)</option></select></Field>
    <p className="hint">Veterinary asks for the owner and the pet (name, type of animal, breed and birth date) and uses pet-care wording in the questionnaire. Publishing restarts any patient form in progress.</p>
    {o.practiceType !== 'veterinary' && <><label className="check"><input type="checkbox" checked={o.familyBooking} onChange={e => set({ familyBooking: e.target.checked })}/>Family members can book for a patient</label>
    <p className="hint">A parent, guardian or other family member can request care for a child or relative. They give their own name, relationship and contact details, and sign with their own name.</p></>}
    <h3>athenahealth scheduling</h3>
    <label className="check"><input type="checkbox" checked={o.athenaScheduling} onChange={e => set({ athenaScheduling: e.target.checked, athenaBooking: e.target.checked && o.athenaBooking })}/>Show each doctor's open times from athenahealth</label>
    <p className="hint">Off by default. Uses the athenahealth sandbox (test data only). Each doctor's and service's EMR reference must be its athenahealth provider ID and appointment type ID (set when the practice is imported). Needs the athenahealth client ID and secret saved as Worker secrets.</p>
    {o.athenaScheduling && <><Field label="athenahealth department ID"><input inputMode="numeric" pattern="[0-9]*" maxLength={10} value={o.athenaDepartmentId} onChange={e => set({ athenaDepartmentId: e.target.value.trim() })}/></Field>
    <label className="check"><input type="checkbox" checked={o.athenaBooking} onChange={e => set({ athenaBooking: e.target.checked })}/>Book appointments into athenahealth</label>
    <p className="hint">With instant booking, the patient's chosen time is booked in athenahealth. VC Concierge matches the patient's chart by name and date of birth, or creates a new chart. If more than one chart matches, staff book it instead.</p></>}
    <Field label="Google review link"><input type="url" placeholder="https://g.page/r/..." value={o.googleReviewUrl} maxLength={500} aria-invalid={reviewInvalid} onChange={e => set({ googleReviewUrl: e.target.value })}/></Field>
    <p className="hint">{reviewInvalid ? 'Use the https link from your Google Business Profile (Ask for reviews).' : 'Shown to patients after check-in, and staff can share it after a visit.'}</p>
  </section>;
}

function SpecialtyStarterFields({ draft, onChange }: { draft: Practice; onChange: (next: Practice) => void }) {
  const o = { ...defaultPracticeOptions, ...draft.options };
  const template = specialtyTemplate(o.specialtyTemplate);
  const matches = template ? matchTemplateServices(draft.scheduling, template) : [];
  const referrals = template ? suggestedReferralServices(draft.scheduling, template) : [];
  const missingReferrals = referrals.filter(id => !draft.referralServices.includes(id));
  return <section className="card practiceOptionsCard"><h2>Specialty starter setup</h2><p className="hint">Off by default. Choose a specialty to add its intake questions to appointment requests and see the suggested services and setup checklist. Saved when you publish.</p>
    <Field label="Starter setup"><select value={o.specialtyTemplate} onChange={e => onChange({ ...draft, options: { ...o, specialtyTemplate: e.target.value as SpecialtyTemplateId | '' } })}><option value="">Off</option>{specialtyTemplateIds.map(id => <option key={id} value={id}>{specialtyTemplates[id].label}</option>)}</select></Field>
    {template && <>
      <h3>Questions patients answer</h3>
      <ul>{template.questions.map(q => <li key={q.key}>{q.text[0]}</li>)}</ul>
      <p className="hint">Added after the general questionnaire for appointment requests. Patients can answer “none” or “unsure”.</p>
      <h3>Suggested services</h3>
      <ul>{matches.map(m => <li key={m.service.key}><strong>{m.service.name}</strong>{m.service.referralSuggested ? ' · referral usually needed' : ''}<br/><small>{m.practiceServiceName ? `Matches your service “${m.practiceServiceName}”` : 'Not set up yet: add this appointment type in the EMR mapping'}</small></li>)}</ul>
      {referrals.length > 0 && <><button type="button" className="secondary" disabled={!missingReferrals.length} onClick={() => onChange({ ...draft, referralServices: [...new Set([...draft.referralServices, ...referrals])] })}>{missingReferrals.length ? `Require referrals on ${missingReferrals.length} suggested service${missingReferrals.length > 1 ? 's' : ''}` : 'Suggested referral rules applied'}</button><p className="hint">Applies to insurance requests only. You can still change each service above.</p></>}
      <h3>Setup checklist</h3>
      <p className="hint">Typical setup time: {template.setupHours}. Booking hours come from each doctor’s EMR schedule.</p>
      <ul>{template.practiceProvides.map(item => <li key={item}>{item}</li>)}</ul>
    </>}
  </section>;
}

const dollars = (cents: number) => cents ? String(cents / 100) : '';
const toCents = (value: string) => { const n = Number(value.replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
function MembershipPlansFields({ plans, onChange }: { plans: MembershipPlan[]; onChange: (plans: MembershipPlan[]) => void }) {
  const update = (i: number, patch: Partial<MembershipPlan>) => onChange(plans.map((p, j) => j === i ? { ...p, ...patch } : p));
  return <div className="planEditor"><h3>Membership plans</h3>
    {plans.map((p, i) => <div className="planRow" key={i}>
      <Field label="Plan name"><input value={p.name} maxLength={60} onChange={e => update(i, { name: e.target.value, id: planIdFor(e.target.value) })}/></Field>
      <Field label="Monthly ($)"><input inputMode="decimal" value={dollars(p.monthlyCents)} placeholder="Not offered" onChange={e => update(i, { monthlyCents: toCents(e.target.value) })}/></Field>
      <Field label="Yearly ($)"><input inputMode="decimal" value={dollars(p.annualCents)} placeholder="Not offered" onChange={e => update(i, { annualCents: toCents(e.target.value) })}/></Field>
      <button type="button" className="secondary" onClick={() => onChange(plans.filter((_, j) => j !== i))}>Remove</button>
    </div>)}
    {plans.length < 6 && <button type="button" className="secondary" onClick={() => onChange([...plans, { id: `plan-${plans.length + 1}`, name: '', monthlyCents: 0, annualCents: 0 }])}>Add a plan</button>}
    <p className="hint">Staff start memberships on these plans from a request or the Memberships page. Leave a price blank if that billing period is not offered. Changing a price applies to new memberships only.</p>
  </div>;
}
