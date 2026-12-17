import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { createFormsPdf } from '../lib/forms-pdf.ts';
import { emptyIntake, initialPractice, createHandoff, demoSlots } from '../lib/demo.ts';
import { encodeQuestionnaire, questionnaireKeys } from '../lib/questionnaires.ts';

const fontBytes = new Uint8Array(readFileSync(new URL('../lib/fonts/NotoSans-Regular.ttf', import.meta.url)));
test('PDF generation supports multilingual answers, long unspaced text and pagination', async () => {
  const intake = {...emptyIntake(), name:'Тейлор Демо', dob:'1990-01-01', phone:'2125550142', email:'test@example.invalid', address:'123 Fictional Street', specialtyId:'spec-ortho', serviceId:'svc-ortho-consult', doctorId:'prov-411', slotId:demoSlots('prov-411')[0].id, coverage:'insurance' as const, carrier:'Aetna', memberId:'DEMO-123', consent:true, signature:'Тейлор Демо', language:'ru' as const, formsVersion:initialPractice.formsVersion, revision:initialPractice.revision, idempotencyKey:'forms-pdf-example-0001', questionnaire:encodeQuestionnaire(Object.fromEntries(questionnaireKeys.map(key=>[key,'История здоровья. Informação. '+ 'A'.repeat(550)])))};
  const record = createHandoff(initialPractice,intake);
  const bytes = await createFormsPdf(record,fontBytes);
  assert.equal(new TextDecoder().decode(bytes.slice(0,5)),'%PDF-');
  const document = await PDFDocument.load(bytes);
  assert.ok(document.getPageCount() >= 2);
  assert.ok(document.getPageCount() < 12);
  assert.equal(document.getTitle(),'VC Concierge - signed patient forms');
  for(const page of document.getPages()) assert.deepEqual(page.getSize(),{width:612,height:792});
});
