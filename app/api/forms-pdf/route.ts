import { getDatabase, TENANT_ID } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { canViewClinical } from '../../../lib/clinical-redaction';
import { logAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';
import { createFormsPdf } from '../../../lib/forms-pdf';
import { readQuestionnaire } from '../../../lib/questionnaires';
import { signedByExpectedPerson, type Handoff } from '../../../lib/demo';
import fontData from '../../../lib/fonts/NotoSans-Regular.ttf?inline';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store, max-age=0', 'Pragma':'no-cache', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' };
const json = (error: string, status: number) => Response.json({error},{status,headers});
export async function POST(request: Request) {
  let body;
  try { body = await readBrowserJson(request); } catch (error) { return json((error as Error).message, error instanceof RequestBoundaryError ? error.status : 400); }
  const db = getDatabase();
  if (!db) return json('Storage unavailable.',503);
  try {
    const user = await authorizeStaff(db, request, 'view');
    if (!user) return json('Staff access is required to download forms.',403);
    if (!canViewClinical(user.permissions)) return json('Clinical access is required to download signed forms, which include health history.',403);
    if (typeof body.requestId !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(body.requestId)) return json('Invalid request reference.',400);
    const row = await db.prepare('SELECT data_json FROM intake_requests WHERE tenant_id = ? AND id = ?').bind(TENANT_ID,body.requestId).first<{data_json:string}>();
    if (!row) return json('Request not found.',404);
    const record = JSON.parse(row.data_json) as Handoff;
    if (!record.consent || !record.signature || !signedByExpectedPerson(record) || !Number.isFinite(Date.parse(record.signatureAt)) || (record.questionnaire && !readQuestionnaire(record.questionnaire))) return json('This request does not have a complete signed forms record.',409);
    await logAccess(db, user, 'Downloaded signed forms PDF', body.requestId);
    const fontBytes = Uint8Array.from(atob(fontData.split(',')[1]),char=>char.charCodeAt(0));
    const bytes = await createFormsPdf(record,fontBytes);
    return new Response(new Uint8Array(bytes).buffer, { headers:{...headers, 'Content-Type':'application/pdf', 'Content-Disposition':`attachment; filename="VC-Concierge_forms_${record.id}.pdf"`} });
  } catch (e) { logError('forms-pdf', e); return json('The forms PDF could not be generated. Please try again.',503); }
}
