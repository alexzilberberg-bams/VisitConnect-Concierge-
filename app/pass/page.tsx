'use client';
import {useEffect,useState} from 'react';
import {passApi,PassImage} from '../appointment-pass';
import {formatCents,type PaymentRecord} from '../../lib/practice-options';
type PassOptions={practiceName:string;payments:PaymentRecord[];reviewUrl:string;paymentMode:'stripe'|'demo'};
async function optionsApi(operation:string,payload:Record<string,unknown>){const r=await fetch('/api/options',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...payload})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Unable to load payments.');return d;}
const TOKEN_KEY='visitconnect-pass-token';
export default function MobilePass(){
  const [token,setToken]=useState(''),[pass,setPass]=useState<any>(null),[error,setError]=useState(''),[options,setOptions]=useState<PassOptions|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const loadOptions=(t:string)=>optionsApi('pass-options',{token:t}).then(setOptions).catch(()=>setOptions(null));
  useEffect(()=>{
    // Stripe returns to /pass without the private fragment, so the token is kept for this tab only.
    let t=window.location.hash.slice(1);
    const payment=new URLSearchParams(window.location.search).get('payment');
    try{if(t)sessionStorage.setItem(TOKEN_KEY,t);else t=sessionStorage.getItem(TOKEN_KEY)||'';}catch{/* Storage may be blocked. */}
    if(payment){setNotice(payment==='success'?'Thank you. Your payment was received and will show here shortly.':'Payment cancelled. Nothing was charged.');window.history.replaceState(null,'',`/pass${t?'#'+t:''}`);}
    setToken(t);passApi('pass',{token:t}).then(d=>setPass(d.pass)).catch(e=>setError(e.message));void loadOptions(t);
  },[]);
  const ready=async()=>{setBusy(true);setError('');try{const d=await passApi('ready',{token});setPass(d.pass);setNotice('You are checked in. Your clinician will join you shortly.');}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
  const pay=async(p:PaymentRecord)=>{setBusy(true);setError('');try{const r=await optionsApi('pay',{token,paymentId:p.id});if(r.checkoutUrl){window.location.assign(r.checkoutUrl);return;}setNotice('Demo payment recorded. No card was charged.');await loadOptions(token);}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
  const due=options?.payments.filter(p=>p.status==='requested')||[], paid=options?.payments.filter(p=>p.status==='paid')||[];
  return <main className="passPage"><section className="card passTicket"><p className="eyebrow">VC Concierge</p><h1>Your check-in pass</h1>
    {notice&&<p className="success" role="status">{notice}</p>}
    {error?<p role="alert">{error}</p>:pass?<><p>{new Date(pass.appointmentAt).toLocaleString()}</p>{pass.visitKind==='telehealth'?<section className="visitTelehealth"><h2>Video visit</h2>{pass.telehealthUrl?<a className="primary" href={pass.telehealthUrl} target="_blank" rel="noreferrer noopener">Join video visit ↗</a>:<p>Your practice will send you the video link before your visit.</p>}{pass.status==='arrived'?<p className="success">You are checked in. Your clinician will join you shortly.</p>:pass.readyOpen?<button className="secondary" disabled={busy} onClick={()=>void ready()}>I'm ready</button>:<p className="hint">Check-in opens 30 minutes before your visit. Come back then and tap I'm ready.</p>}<p className="hint">Find a private, quiet place. If you can't connect, call the practice.</p></section>
      :pass.visitKind==='house-call'?<section className="visitHouseCall"><h2>House call</h2>{pass.visitAddress&&<p>Your clinician will come to: <strong>{pass.visitAddress}</strong></p>}{pass.status==='arrived'?<p className="success">Your clinician has arrived.</p>:pass.status==='en-route'?<p className="success" role="status">Your clinician is on the way, about {pass.etaMinutes} minutes from {new Date(pass.enRouteAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}.</p>:<p className="hint">This page shows when your clinician is on the way. Reload to update.</p>}</section>
      :pass.status==='arrived'?<h2>Already checked in</h2>:<><PassImage token={token}/><p>Show this QR to the front desk when you arrive.</p></>}<p className="hint">Valid until {new Date(pass.expiresAt).toLocaleString()}. Keep this pass private. Staff will verify your identity before confirming arrival.</p></>:<p>Loading your pass…</p>}
    {(due.length>0||paid.length>0)&&<section className="passPayments"><h2>Payments</h2>{due.map(p=><div key={p.id} className="paymentDue"><span><strong>{formatCents(p.amountCents)}</strong> · {p.description}</span><button className="primary" disabled={busy} onClick={()=>void pay(p)}>{options!.paymentMode==='stripe'?'Pay now':'Pay now (demo)'}</button></div>)}{paid.map(p=><p key={p.id} className="hint">{formatCents(p.amountCents)} · {p.description} · Paid</p>)}<p className="hint">{options!.paymentMode==='stripe'?'Card payments are processed securely by Stripe.':'Demo mode: no card is collected or charged.'}</p></section>}
    {options?.reviewUrl&&<section className="passReview"><h2>How was your visit?</h2><p>If you have a moment, {options.practiceName} would appreciate a Google review. Please don't include medical details.</p><a className="secondary" href={options.reviewUrl} target="_blank" rel="noreferrer noopener">Leave a Google review ↗</a></section>}
    <p className="hint">Fictional-data demo · no EMR update</p></section></main>}
