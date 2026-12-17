import { signedByExpectedPerson } from '../../../lib/demo';
import { getDatabase, practiceOrFallback, PRACTICE_NOT_SEEDED, TENANT_ID } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { logAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, {status, headers: {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'}});
type Pass = {request_id:string; token_hash:string; appointment_at:string; expires_at:string; forms_version:string; status:string; version:string; arrived_at:string|null};
const summary = (p:Pass) => ({appointmentAt:p.appointment_at, expiresAt:p.expires_at, status:p.status, version:p.version, arrivedAt:p.arrived_at});
async function hash(token:string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))), b=>b.toString(16).padStart(2,'0')).join(''); }
export async function POST(request:Request) {
  let b; try { b=await readBrowserJson(request); } catch(e) { return json({error:'Invalid request.'}, e instanceof RequestBoundaryError ? e.status : 400); }
  const db=getDatabase(); if(!db) return json({error:'Storage unavailable.'},503);
  const operations=['status','issue','revoke','lookup','arrive','pass'];
  if(!operations.includes(b.operation)) return json({error:'Unknown operation.'},400);
  const user=b.operation==='pass'?null:await authorizeStaff(db,request,['status','lookup'].includes(b.operation)?'view':'change-status');
  if(b.operation!=='pass'&&!user) return json({error:'Sign in with staff access.'},403);
  try {
    let pass:Pass|null;
    if(['lookup','arrive','pass'].includes(b.operation)) {
      const token=typeof b.token==='string'?b.token.replace(/^VC1:/,''):'';
      if(!/^[a-f0-9]{64}$/.test(token)) return json({error:'Pass unavailable. Ask the front desk for help.'},404);
      pass=await db.prepare('SELECT * FROM checkin_passes WHERE tenant_id=? AND token_hash=?').bind(TENANT_ID,await hash(token)).first<Pass>();
      if(!pass) return json({error:'Pass unavailable. Ask the front desk for help.'},404);
    } else {
      if(typeof b.requestId!=='string'||b.requestId.length>100) return json({error:'Invalid request.'},400);
      pass=await db.prepare('SELECT * FROM checkin_passes WHERE tenant_id=? AND request_id=?').bind(TENANT_ID,b.requestId).first<Pass>();
    }
    if(b.operation==='status') return json({pass:pass?summary(pass):null});
    const requestId=pass?.request_id||b.requestId;
    const row=await db.prepare('SELECT data_json FROM intake_requests WHERE tenant_id=? AND id=?').bind(TENANT_ID,requestId).first<{data_json:string}>();
    if(!row) return json({error:'Request unavailable.'},404);
    const intake=JSON.parse(row.data_json);
    const state=await db.prepare('SELECT profile_json FROM tenant_state WHERE tenant_id=?').bind(TENANT_ID).first<{profile_json:string}>();
    const practice=practiceOrFallback(state?.profile_json);
    if(!practice) return json({error:PRACTICE_NOT_SEEDED},503);
    const ready=intake.action==='schedule'&&intake.consent===true&&signedByExpectedPerson(intake)&&intake.formsVersion===practice.formsVersion;
    const now=new Date().toISOString();
    const audit=(action:string)=>db.prepare('INSERT INTO audit_events(id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),TENANT_ID,JSON.stringify({id:crypto.randomUUID(),actor:user!.name,actorId:user!.id,actorType:'staff',action,detail:requestId,timestamp:now}),now);
    if(b.operation==='issue') {
      const date=typeof b.appointmentAt==='string'?Date.parse(b.appointmentAt):NaN;
      if(!ready||b.confirmed!==true) return json({error:'Confirm the booking and complete the current required forms first.'},409);
      if(!Number.isFinite(date)||date<Date.now()-12*3600000||date>Date.now()+90*86400000) return json({error:'Choose an appointment within the next 90 days.'},400);
      if((pass?.version||null)!==(b.expectedVersion||null)) return json({error:'Pass changed. Refresh before issuing.'},409);
      if(pass?.status==='arrived') return json({error:'This appointment is already checked in.'},409);
      const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
      const version=crypto.randomUUID(), appointmentAt=new Date(date).toISOString(), expiresAt=new Date(date+12*3600000).toISOString();
      const stmt=pass?db.prepare("UPDATE checkin_passes SET token_hash=?,appointment_at=?,expires_at=?,forms_version=?,status='active',version=?,arrived_at=NULL WHERE tenant_id=? AND request_id=? AND version=?").bind(await hash(token),appointmentAt,expiresAt,practice.formsVersion,version,TENANT_ID,requestId,pass.version):db.prepare("INSERT OR IGNORE INTO checkin_passes(request_id,tenant_id,token_hash,appointment_at,expires_at,forms_version,status,version) VALUES(?,?,?,?,?,?,'active',?)").bind(requestId,TENANT_ID,await hash(token),appointmentAt,expiresAt,practice.formsVersion,version);
      const results=await db.batch([stmt,audit('Appointment confirmed; check-in pass issued')]);
      if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Refresh and retry.'},409);
      return json({pass:{appointmentAt,expiresAt,status:'active',version,arrivedAt:null},token});
    }
    if(!pass) return json({error:'Pass unavailable.'},404);
    if(b.operation==='revoke') {
      const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='revoked',version=? WHERE tenant_id=? AND request_id=? AND version=? AND status='active'").bind(crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion),audit('Check-in pass revoked')]);
      return (results[0] as any)?.meta?.changes===1?json({ok:true}):json({error:'Pass changed. Refresh and retry.'},409);
    }
    const valid=ready&&pass.forms_version===practice.formsVersion&&pass.status!=='revoked'&&pass.expires_at>now;
    if(!valid) return json({error:'Pass expired or forms need review. Please see the front desk.'},409);
    if(b.operation==='pass') return json({pass:summary(pass)});
    const details={name:intake.name,dob:intake.dob,appointment:intake.appointment};
    if(b.operation==='lookup') { await logAccess(db,user!,'Looked up patient by check-in pass',requestId); return json({pass:summary(pass),patient:details,canArrive:Date.now()>=Date.parse(pass.appointment_at)-12*3600000}); }
    if(pass.status==='arrived') return json({pass:summary(pass),patient:details,alreadyArrived:true});
    if(Date.now()<Date.parse(pass.appointment_at)-12*3600000) return json({error:'Check-in opens 12 hours before the appointment.'},409);
    const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='arrived',arrived_at=?,version=? WHERE tenant_id=? AND request_id=? AND version=? AND status='active' AND expires_at>?").bind(now,crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion,now),audit('Patient arrival confirmed (demo; no EMR write)')]);
    if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Scan again to see current arrival status.'},409);
    return json({pass:{...summary(pass),status:'arrived',arrivedAt:now},patient:details});
  } catch (e) { logError('check-in',e); return json({error:'Unable to process this pass. Please try again.'},500); }
}
