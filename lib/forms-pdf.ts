import { PDFDocument, rgb, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Handoff } from './demo.ts';
import { specialtyTemplate } from './specialty-templates.ts';
import { fieldLabels, sectionTitle, questionnaireSections, questionnaireFields, questionnaireCopy, questionnaireText, readQuestionnaire } from './questionnaires.ts';
import { t } from './i18n.ts';

// Font bytes are supplied by the bundled route, never fetched from a patient URL.
export async function createFormsPdf(record: Handoff, fontBytes: Uint8Array): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  pdf.setTitle('VC Concierge - signed patient forms');
  pdf.setAuthor('VC Concierge');
  pdf.setSubject('Patient-submitted intake and recorded electronic signature');
  const ink = rgb(0.12, 0.18, 0.25), muted = rgb(0.34, 0.40, 0.47), blue = rgb(0.12, 0.32, 0.50);
  const width = 612, height = 792, left = 48, right = 564, bottom = 64;
  let page: PDFPage;
  let y = 0;
  const normalize = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\t/g, '    ').replace(/[\u2010-\u2015]/g, '-');
  function wrap(text: string, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const paragraph of normalize(text).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (!word) continue;
        if (line && font.widthOfTextAtSize(`${line} ${word}`, size) <= maxWidth) { line += ` ${word}`; continue; }
        if (line) { lines.push(line); line = ''; }
        // Break unspaced words as well as ordinary prose without clipping.
        for (const char of word) {
          if (line && font.widthOfTextAtSize(line + char, size) > maxWidth) { lines.push(line); line = ''; }
          line += char;
        }
      }
      lines.push(line);
    }
    return lines;
  }
  function newPage() {
    page = pdf.addPage([width, height]);
    page.drawText('VISITCONNECT / PATIENT FORMS', { x: left, y: 754, size: 9, font, color: blue });
    const identity = wrap(`${record.name}  |  DOB: ${record.dob}`, 9, right - left)[0];
    page.drawText(identity, { x: left, y: 736, size: 9, font, color: muted });
    page.drawLine({ start: {x:left,y:725}, end:{x:right,y:725}, color:rgb(0.82,0.86,0.90), thickness:0.7 });
    y = 703;
  }
  function space(points: number) { if (y - points < bottom) newPage(); }
  function paragraph(value: string, size = 10, color = ink) {
    for (const line of wrap(value, size, right-left)) {
      space(size + 3);
      if (line) page.drawText(line, {x:left,y,size,font,color});
      y -= size + 3;
    }
  }
  function section(title: string) {
    space(68); y -= 10;
    paragraph(title, 13, blue); y -= 5;
  }
  function field(label: string, value: string | undefined | null) {
    space(44);
    paragraph(label, 9, muted);
    paragraph(value || 'Not provided', 10);
    y -= 4;
  }
  newPage();
  paragraph('Signed patient intake', 21, blue);
  paragraph(record.practiceName || 'VC Concierge', 11, muted);
  paragraph('Patient-reported information for staff review and manual attachment to the EMR.', 9, muted);
  section('Patient and visit');
  const pet = record.contactRelationship === 'owner';
  if (pet) {
    field('Owner', record.contactName);
    field('Pet', `${record.name} · ${t('en', record.petSpecies || 'otherPet')}${record.petBreed ? ` · ${record.petBreed}` : ''}`);
    field('Pet date of birth (approximate)', record.dob);
  } else {
    field('Full legal name', record.name);
    field('Date of birth', record.dob);
  }
  field('Phone', record.phone);
  if (record.email) field('Email', record.email);
  if (record.address) field('Address', record.address);
  field('Patient type / language', `${record.kind === 'new' ? 'New patient' : 'Existing patient'} / ${record.language}`);
  field('Request', t('en', record.action));
  if (record.appointment) field('Requested service and provider', record.appointment);
  if (record.slotId?.includes('|')) field('Requested time (America/New_York)', new Intl.DateTimeFormat('en-US', { dateStyle:'full', timeStyle:'short', timeZone:'America/New_York' }).format(new Date(record.slotId.split('|')[1])));
  if (record.action === 'schedule') {
    if (record.membership) field('Membership', record.membership === 'member' ? 'Patient says they are a member (staff to confirm)' : 'Would like to become a member');
    field('Coverage', record.onboarding === 'pending' ? 'Not provided yet (onboarding pending)' : record.coverage === 'insurance' ? `${record.carrier} / Member ID: ${record.memberId}` : record.coverage === 'self-pay' ? 'Self-pay' : 'Membership only (no insurance)');
    if (record.referral) field('Referral', record.referral);
  }
  if (record.medication) field('Medication requested', record.medication);
  if (record.pharmacy) field('Pharmacy', record.pharmacy);
  if (record.destination) field('Recipient', record.destination);
  if (record.details) field('Request details', record.details);
  const questionnaire = readQuestionnaire(record.questionnaire);
  if (questionnaire) {
    for (const group of questionnaireSections) {
      section(questionnaireText(sectionTitle(questionnaireSections.indexOf(group), questionnaire.version), record.language));
      for (const key of group.keys) field(questionnaireText(fieldLabels(questionnaire.version)[key], record.language), questionnaire.answers[key]);
    }
    const template = specialtyTemplate(questionnaire.specialty?.template);
    if (template && questionnaire.specialty) {
      section(questionnaireText(template.sectionTitle, record.language));
      for (const q of template.questions) field(questionnaireText(q.text, record.language), questionnaire.specialty.answers[q.key]);
    }
  }
  if (record.membershipAgreement) {
    section('Membership agreement accepted');
    paragraph(record.membershipAgreement.text);
    y -= 10;
    field('Accepted by (typed electronic signature)', record.membershipAgreement.acceptedBy);
    field('Accepted at (UTC)', record.membershipAgreement.acceptedAt);
  }
  section('Consent and signature record');
  if (record.onboarding === 'pending') paragraph('Onboarding not finished: the patient booked first and has not yet added coverage, questionnaires or a signature.');
  if (questionnaire) paragraph(questionnaireText(questionnaireCopy.attestation, record.language));
  paragraph(t(record.language, 'consentText'));
  y -= 10;
  field('Signed by (typed electronic signature)', record.signature);
  if (record.bookingFor === 'other') field('Signed on behalf of the patient by', `${record.contactName} (${t('en', record.contactRelationship || 'otherFamily')})`);
  field('Signed submission received at (UTC)', record.signatureAt);
  field('Consent accepted', record.consent ? 'Yes' : 'No');
  field('Consent form version', record.formsVersion);
  field('Questionnaire version', questionnaire?.version || 'No questionnaire recorded for this request');
  field('Request reference', record.id);
  field('Published practice revision', record.revision);
  paragraph('Private demonstration software. Patient identity requires staff verification. No EMR booking or document upload has been performed.', 9, muted);
  const pages = pdf.getPages();
  pages.forEach((item, index) => {
    item.drawLine({start:{x:left,y:48},end:{x:right,y:48},color:rgb(0.82,0.86,0.90),thickness:0.7});
    item.drawText('Confidential patient-submitted forms', {x:left,y:33,size:8,font,color:muted});
    const count = `${index+1} / ${pages.length}`;
    item.drawText(count, {x:right-font.widthOfTextAtSize(count,8),y:33,size:8,font,color:muted});
  });
  return pdf.save();
}
