'use client';
import { useEffect, useState } from 'react';
import { t, type Word } from '../../lib/i18n';
import type { Language } from '../../lib/demo';
import type { PatientView } from '../../lib/request-tracking';

// The patient's private status page for one request (link from the receipt: /track#<request id>.<token>).
// It shows the stage, who is handling it, when it is due and the practice's latest update. Nothing clinical.
const STAGES = [['received', 'stageReceived'], ['in-progress', 'stageInProgress'], ['done', 'stageDone']] as const;
const NOTE: Record<string, Word> = { received: 'stageReceivedNote', 'in-progress': 'stageInProgressNote', done: 'stageDoneNote' };
const LANGS: Language[] = ['en', 'es', 'pt', 'ru', 'ht'];

export default function TrackRequest() {
  const [view, setView] = useState<PatientView | null>(null), [phone, setPhone] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [link, setLink] = useState<{ id: string; token: string } | null>(null);
  const load = async (l: { id: string; token: string }) => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'track', requestId: l.id, token: l.token }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.errors?.includes('trackingLinkError') ? 'trackingLinkError' : data.error || 'trackingLinkError');
      setView(data.request); setPhone(data.frontDeskPhone || '');
      document.title = data.request.practiceName || 'VC Concierge';
      document.documentElement.lang = data.request.language;
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => {
    const raw = window.location.hash.slice(1);
    const dot = raw.lastIndexOf('.');
    const l = dot > 0 ? { id: raw.slice(0, dot), token: raw.slice(dot + 1) } : null;
    if (!l) { setError('trackingLinkError'); return; }
    setLink(l); void load(l);
  }, []);
  const lang = (view && LANGS.includes(view.language as Language) ? view.language : 'en') as Language;
  const tr = (k: Word) => t(lang, k);
  const index = view ? STAGES.findIndex(([s]) => s === view.stage) : -1;
  const late = view && view.stage !== 'done' && Date.parse(view.dueAt) < Date.now();
  const when = (iso: string) => new Date(iso).toLocaleString(lang === 'ht' ? 'fr' : lang, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const tel = phone.replace(/[^\d+]/g, '');
  return <main className="passPage"><section className="card trackCard">
    <p className="eyebrow">{view?.practiceName || 'VC Concierge'}</p>
    <h1>{tr('trackTitle')}</h1>
    {error ? <p role="alert">{tr(error === 'trackingLinkError' ? 'trackingLinkError' : 'networkError')}</p> : !view ? <p role="status">…</p> : <>
      <h2>{tr(view.action as Word)}</h2>
      <ol className="trackSteps" aria-label={tr('progress')}>{STAGES.map(([s, label], i) => <li key={s} className={i < index ? 'done' : i === index ? 'current' : ''} aria-current={i === index ? 'step' : undefined}><span>{i + 1}</span><small>{tr(label)}</small></li>)}</ol>
      <p className="trackNote" role="status">{tr(NOTE[view.stage])}</p>
      {late && <p className="trackLate">{tr('takingLonger')}</p>}
      <dl className="summary">
        <div><dt>{tr('submittedAt')}</dt><dd>{when(view.createdAt)}</dd></div>
        {view.stage !== 'done' && <div><dt>{tr('expectedBy')}</dt><dd>{when(view.dueAt)}</dd></div>}
        {view.stage === 'done' && view.completedAt && <div><dt>{tr('stageDone')}</dt><dd>{when(view.completedAt)}</dd></div>}
        <div><dt>{tr('handledBy')}</dt><dd>{view.ownerFirstName ? `${view.ownerFirstName} · ${view.team}` : view.team}</dd></div>
      </dl>
      {view.update && <section className="trackUpdate"><h3>{tr('latestUpdate')}</h3><p>{view.update.text}</p><small>{when(view.update.at)}</small></section>}
      <div className="actions">{link && <button className="secondary" disabled={busy} onClick={() => void load(link)}>{tr('trackRefresh')}</button>}{tel && <a className="primary" href={`tel:${tel}`}>{tr('callFrontDesk')} · {phone}</a>}</div>
      <p className="hint">{tr('emergency')}</p>
    </>}
    <p className="hint">VC Concierge · fictional-data demo · no EMR update</p>
  </section></main>;
}
