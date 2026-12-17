'use client';
import { useState } from 'react';
import type { Handoff } from '../lib/demo';
import { t } from '../lib/i18n';
import { QuestionnaireSummary } from './patient-questionnaires';
import { readQuestionnaire, questionnaireCopy } from '../lib/questionnaires';

function Detail({ label, value }: { label: string; value?: string | null }) {
  return value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null;
}
const date = (value: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York' }).format(new Date(value));

export default function RequestDetails({ record: r }: { record: Handoff }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const downloadForms = async () => {
    setDownloading(true); setDownloadError('');
    try {
      const response = await fetch('/api/forms-pdf', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:r.id}),cache:'no-store'});
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'Could not download forms.'); }
      if (!response.headers.get('Content-Type')?.includes('application/pdf')) throw new Error('The PDF was not returned. Please sign in again and retry.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = `VC-Concierge_forms_${r.id}.pdf`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) { setDownloadError((error as Error).message); }
    finally { setDownloading(false); }
  };
  const question = r.action === 'frontdesk' || r.action === 'doctorQuestion';
  return <div className="handoff">
    <div className="handoffTitle"><h3>{r.name}</h3><span className="badge">{t('en', r.action)}</span></div>
    <p className="hint">Received through VC Concierge · routed to {r.assignee} · {date(r.createdAt)} ET</p>
    <button type="button" className="secondary" disabled={downloading} onClick={() => void downloadForms()}>{downloading ? 'Preparing PDF…' : 'Download signed forms PDF'}</button>
    <p className="hint">Download the saved patient details, questionnaires and signature for manual attachment to the EMR.</p>
    {downloadError && <p role="alert">{downloadError}</p>}
    <section className="handoffSection"><h3>Next step</h3><p>{question ? 'Review the question, verify the patient’s identity, and contact them through the practice’s approved channel.' : r.action === 'schedule' ? (r.membership ? 'Verify identity, membership, coverage and any referral before arranging the requested appointment.' : 'Verify identity, coverage and any referral before arranging the requested appointment.') : r.action === 'refill' ? 'Verify identity and route the medication request for clinical review.' : r.action === 'records' ? 'Verify identity, recipient and authorization before releasing any records.' : 'Verify identity and route the referral request for clinical review.'}</p></section>
    {question && <section className="handoffSection"><h3>Patient’s question</h3><p className="patientMessage">{r.details}</p></section>}
    <section className="handoffSection"><h3>Patient and contact</h3><dl className="summary">{r.contactRelationship === 'owner' && <><Detail label="Owner" value={`${r.contactName} · phone and email are the owner’s`}/><Detail label="Pet" value={`${r.name} · ${t('en', r.petSpecies || 'otherPet')}${r.petBreed ? ` · ${r.petBreed}` : ''}`}/></>}{r.bookingFor === 'other' && r.contactRelationship !== 'owner' && <Detail label="Requested by" value={`${r.contactName} · ${t('en', r.contactRelationship || 'otherFamily')} · phone and email are theirs`}/>}<Detail label="Patient type" value={r.kind === 'new' ? 'New patient' : 'Existing patient'}/><Detail label="Date of birth" value={r.dob}/><Detail label="Phone" value={r.phone}/><Detail label="Email" value={r.email}/><Detail label="Address" value={r.address}/><Detail label="Preferred language" value={({ en:'English', es:'Español', pt:'Português', ru:'Русский', ht:'Kreyòl' })[r.language]}/><Detail label="Identity" value="Awaiting staff verification"/></dl></section>
    {!question && <section className="handoffSection"><h3>Request details</h3><dl className="summary">{r.action === 'schedule' ? <><Detail label="Appointment" value={r.appointment}/><Detail label="Requested time" value={r.slotId.includes('|') ? `${date(r.slotId.split('|')[1])} ET` : r.slotId}/>{r.onboarding === 'pending' ? <Detail label="Onboarding" value="Not finished yet. Coverage, questionnaires and consent are still to come from the patient."/> : <><Detail label="Membership" value={r.membership === 'member' ? 'Says they are a member · confirm membership is active' : r.membership === 'joining' ? 'Would like to join · contact them about membership and the agreement' : ''}/><Detail label="Payment" value={r.coverage === 'self-pay' ? 'Self-pay' : r.coverage === 'insurance' ? r.carrier : r.membership ? 'Membership only' : ''}/><Detail label="Member ID" value={r.coverage === 'insurance' ? r.memberId : ''}/><Detail label="Coverage" value={r.coverage === 'insurance' ? 'Awaiting staff verification' : r.coverage === 'self-pay' ? 'Confirm self-pay amount with patient' : ''}/></>}<Detail label="Referral" value={r.referral}/></> : r.action === 'refill' ? <><Detail label="Medication / dose" value={r.medication}/><Detail label="Pharmacy" value={r.pharmacy}/></> : <><Detail label="Recipient / specialist" value={r.destination}/><Detail label="Request details" value={r.details}/></>}</dl></section>}
    {(r as { clinicalRestricted?: boolean }).clinicalRestricted && <section className="handoffSection"><p className="hint">Health history, requested medication and messages to the clinician are hidden for your role. A supervisor can grant access in Staff access.</p></section>}
    {readQuestionnaire(r.questionnaire) && <section className="handoffSection"><h3>Signed patient questionnaires</h3><QuestionnaireSummary value={r.questionnaire}/><p>{questionnaireCopy.attestation[0]}</p><dl className="summary"><Detail label="Questionnaire version" value={readQuestionnaire(r.questionnaire)!.version}/><Detail label="Signed by" value={r.signature}/><Detail label="Received and signed at" value={`${date(r.signatureAt)} ET`}/></dl></section>}
    {r.membershipAgreement && <section className="handoffSection"><h3>Membership agreement</h3><dl className="summary"><Detail label="Accepted by" value={r.membershipAgreement.acceptedBy}/><Detail label="Accepted at" value={`${date(r.membershipAgreement.acceptedAt)} ET`}/></dl><details><summary>Text the patient accepted</summary><p className="agreementText">{r.membershipAgreement.text}</p></details></section>}
    <section className="handoffSection"><h3>Consent record</h3>{r.onboarding === 'pending' ? <p>Not signed yet. The patient booked first and has not finished onboarding.</p> : <dl className="summary"><Detail label="Signed by" value={r.signature}/><Detail label="Signed at" value={`${date(r.signatureAt)} ET`}/><Detail label="Form version" value={r.formsVersion}/></dl>}</section>
    <section className="handoffSection"><h3>Internal staff notes</h3>{r.staffNotes?.length ? r.staffNotes.map(note => <article key={note.id}><p className="patientMessage">{note.text}</p><p className="hint">{note.actor} · {date(note.createdAt)} ET</p></article>) : <p className="hint">No staff notes yet.</p>}</section>
    <details className="handoffSection"><summary>Request reference and EMR mapping</summary><dl className="summary"><Detail label="Request ID" value={r.id}/><Detail label="Published configuration" value={r.revision}/><Detail label="EMR writes" value="Disabled"/>{r.mapping && <><Detail label="Specialty EMR ID" value={r.mapping.specialtyEmrId}/><Detail label="Appointment type EMR ID" value={r.mapping.appointmentTypeEmrId}/><Detail label="Provider EMR ID" value={r.mapping.providerEmrId}/></>}</dl></details>
  </div>;
}
