import { getDatabase, TENANT_ID } from '../../../lib/server/platform';
import { patientSide, type PatientRow } from '../../../lib/patient-results';
import { closeStats, type Tracked } from '../../../lib/request-tracking';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { logError } from '../../../lib/server/log';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const wholeMinutes = (x: unknown) => Number.isInteger(x) && Number(x) >= 0 && Number(x) <= 240;
const cost = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 500;
export async function GET(request: Request) {
  const db=getDatabase();if(!db)return json({error:'Storage unavailable.'},503);
  if(!await authorizeStaff(db,request,'view-results'))return json({error:'Results access required.'},403);
  const window=Number(new URL(request.url).searchParams.get('days')||30);
  if(![7,30,90].includes(window))return json({error:'Choose 7, 30 or 90 days.'},400);
  const start=new Date(Date.now()-window*86400_000).toISOString();
  try {
    const [row,summary,actions,trend,extras,patientRows,trackRows]=await Promise.all([
      db.prepare('SELECT manual_minutes AS manualMinutes, visitconnect_minutes AS visitConnectMinutes, hourly_cost AS hourlyCost, revision, updated_at AS updatedAt, updated_by AS updatedBy FROM practice_results_baseline WHERE tenant_id = ?').bind(TENANT_ID).first(),
      db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status = 'in-review' THEN 1 ELSE 0 END) AS inReview, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS reviewCompleted FROM intake_requests WHERE tenant_id = ? AND created_at >= ? AND COALESCE(json_extract(data_json, '$.intakeChannel'), 'visitconnect') = 'visitconnect'").bind(TENANT_ID,start).first(),
      db.prepare("SELECT json_extract(data_json, '$.action') AS action, COUNT(*) AS count FROM intake_requests WHERE tenant_id = ? AND created_at >= ? AND COALESCE(json_extract(data_json, '$.intakeChannel'), 'visitconnect') = 'visitconnect' GROUP BY json_extract(data_json, '$.action') ORDER BY count DESC").bind(TENANT_ID,start).all(),
      db.prepare("SELECT substr(created_at,1,10) AS day, COUNT(*) AS count FROM intake_requests WHERE tenant_id = ? AND created_at >= ? AND COALESCE(json_extract(data_json, '$.intakeChannel'), 'visitconnect') = 'visitconnect' GROUP BY substr(created_at,1,10) ORDER BY day").bind(TENANT_ID,start).all(),
      db.prepare("SELECT (SELECT COUNT(*) FROM intake_requests WHERE tenant_id = ?1 AND json_extract(data_json, '$.reviewRequestedAt') >= ?2) AS reviewRequests, (SELECT COUNT(*) FROM intake_requests WHERE tenant_id = ?1 AND created_at >= ?2 AND json_extract(data_json, '$.booking.mode') = 'instant') AS instantBookings, (SELECT COALESCE(SUM(CAST(amount_cents AS INTEGER)), 0) FROM payment_requests WHERE tenant_id = ?1 AND status = 'paid' AND paid_at >= ?2) AS paidCents, (SELECT COUNT(*) FROM payment_requests WHERE tenant_id = ?1 AND status = 'paid' AND paid_at >= ?2) AS paidCount").bind(TENANT_ID,start).first(),
      db.prepare("SELECT r.created_at AS createdAt, json_extract(r.data_json, '$.action') AS action, json_extract(r.data_json, '$.booking.mode') AS bookingMode, json_extract(r.data_json, '$.booking.bookedAt') AS bookedAt, json_extract(r.data_json, '$.bookingFor') AS bookingFor, (SELECT MIN(a.created_at) FROM audit_events a WHERE a.tenant_id = r.tenant_id AND json_extract(a.data_json, '$.action') = 'Appointment confirmed; check-in pass issued' AND json_extract(a.data_json, '$.detail') = r.id) AS passIssuedAt FROM intake_requests r WHERE r.tenant_id = ? AND r.created_at >= ? AND COALESCE(json_extract(r.data_json, '$.intakeChannel'), 'visitconnect') = 'visitconnect' LIMIT 10000").bind(TENANT_ID,start).all<PatientRow>(),
      db.prepare("SELECT status, created_at AS createdAt, json_extract(data_json, '$.action') AS action, json_extract(data_json, '$.dueAt') AS dueAt, json_extract(data_json, '$.completedAt') AS completedAt, json_extract(data_json, '$.owner.id') AS ownerId, json_extract(data_json, '$.assignee') AS assignee, COALESCE(json_extract(data_json, '$.statusViews'), 0) AS statusViews FROM intake_requests WHERE tenant_id = ? AND created_at >= ? AND COALESCE(json_extract(data_json, '$.intakeChannel'), 'visitconnect') = 'visitconnect' LIMIT 10000").bind(TENANT_ID,start).all<{status:string;createdAt:string;action:string;dueAt:string|null;completedAt:string|null;ownerId:string|null;assignee:string;statusViews:number}>(),
    ]);
    const statusChecks=trackRows.results.reduce((sum,r)=>sum+Number(r.statusViews||0),0);
    const handled=closeStats(trackRows.results.map(r=>({action:r.action,status:r.status,createdAt:r.createdAt,dueAt:r.dueAt??undefined,completedAt:r.completedAt,assignee:r.assignee,owner:r.ownerId?{id:r.ownerId,name:'',at:''}:null}) satisfies Tracked));
    return json({days:window,handled:{...handled,statusChecks},patients:patientSide(patientRows.results),start,asOf:new Date().toISOString(),source:'visitconnect',baseline:row||null,summary:{total:0,pending:0,inReview:0,reviewCompleted:0,...summary},options:{reviewRequests:0,instantBookings:0,paidCents:0,paidCount:0,...extras},actions:actions.results,trend:trend.results});
  } catch (e) {logError('results.get',e);return json({error:'Results are temporarily unavailable.'},503);}
}
export async function POST(request:Request){
  let body;try{body=await readBrowserJson(request);}catch(e){return json({error:(e as Error).message},e instanceof RequestBoundaryError?e.status:400);}
  const db=getDatabase();if(!db)return json({error:'Storage unavailable.'},503);
  const user=await authorizeStaff(db,request,'manage-results');if(!user)return json({error:'Supervisor access required.'},403);
  if(!wholeMinutes(body.manualMinutes)||!wholeMinutes(body.visitConnectMinutes)||!cost(body.hourlyCost)||typeof body.revision!=='string')return json({error:'Enter 0–240 minutes for each workflow and an hourly cost from $0–$500.'},422);
  const revision=crypto.randomUUID(),now=new Date().toISOString();
  try{
    const results=await db.batch([
      db.prepare("INSERT INTO practice_results_baseline (tenant_id,manual_minutes,visitconnect_minutes,hourly_cost,revision,updated_at,updated_by) SELECT ?,?,?,?,?,?,? WHERE ? = 'initial' OR EXISTS (SELECT 1 FROM practice_results_baseline WHERE tenant_id = ? AND revision = ?) ON CONFLICT(tenant_id) DO UPDATE SET manual_minutes=excluded.manual_minutes,visitconnect_minutes=excluded.visitconnect_minutes,hourly_cost=excluded.hourly_cost,revision=excluded.revision,updated_at=excluded.updated_at,updated_by=excluded.updated_by WHERE practice_results_baseline.revision = ?").bind(TENANT_ID,String(body.manualMinutes),String(body.visitConnectMinutes),String(body.hourlyCost),revision,now,user.id,body.revision,TENANT_ID,body.revision,body.revision),
      db.prepare('INSERT INTO audit_events (id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes() = 1').bind(`audit-${revision}`,TENANT_ID,JSON.stringify({id:`audit-${revision}`,actorId:user.id,actor:user.name,actorType:'staff',action:'Results assumptions updated',detail:'Practice comparison assumptions updated; no EMR write',timestamp:now}),now),
    ]);
    if((results[0] as {meta?:{changes?:number}})?.meta?.changes!==1)return json({error:'Assumptions changed elsewhere. Reload and review before saving.'},409);
    return json({ok:true,revision});
  }catch(e){logError('results.post',e);return json({error:'Assumptions could not be saved.'},503);}
}
