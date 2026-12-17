import { signedByExpectedPerson } from '../../../lib/demo';
import { getDatabase, practiceOrFallback, PRACTICE_NOT_SEEDED, TENANT_ID } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { logAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';
import { nextVisitActions, readEtaMinutes, readVisitAddress, telehealthReadyOpen, visitKindOf, isVisitKind, type VisitKind } from '../../../lib/visit-kinds';
import { defaultPracticeOptions } from '../../../lib/practice-options';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, {status, headers: {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'}});
type Pass = {request_id:string; token_hash:string; appointment_at:string; expires_at:string; forms_version:string; status:string; version:string; arrived_at:string|null; visit_kind?:string|null; visit_address?:string|null; en_route_at?:string|null; eta_minutes?:string|null};
const kindOf = (p:Pass):VisitKind => isVisitKind(p.visit_kind) ? p.visit_kind : 'in-person';
const summary = (p:Pass) => ({appointmentAt:p.appointment_at, expiresAt:p.expires_at, status:p.status, version:p.version, arrivedAt:p.arrived_at, visitKind:kindOf(p), visitAddress:p.visit_address??null, enRouteAt:p.en_route_at??null, etaMinutes:p.eta_minutes?Number(p.eta_minutes):null, nextActions:nextVisitActions(kindOf(p),p.status)});
async function hash(token:string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))), b=>b.toString(16).padStart(2,'0')).join(''); }
export async function POST(request:Request) {
  let b; try { b=await readBrowserJson(request); } catch(e) { return json({error:'Invalid request.'}, e instanceof RequestBoundaryError ? e.status : 400); }
  const db=getDatabase(); if(!db) return json({error:'Storage unavailable.'},503);
  const operations=['status','issue','revoke','lookup','arrive','pass','ready','en-route','mark-arrived'];
  const patientOps=['pass','ready'];
  if(!operations.includes(b.operation)) return json({error:'Unknown operation.'},400);
  const user=patientOps.includes(b.operation)?null:await authorizeStaff(db,request,['status','lookup'].includes(b.operation)?'view':'change-status');
  if(!patientOps.includes(b.operation)&&!user) return json({error:'Sign in with staff access.'},403);
  try {
    let pass:Pass|null;
    if(['lookup','arrive','pass','ready'].includes(b.operation)) {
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
    const audit=(action:string)=>{const id=crypto.randomUUID();return db.prepare('INSERT INTO audit_events(id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(id,TENANT_ID,JSON.stringify({id,actor:user?.name??'Patient',actorId:user?.id??null,actorType:user?'staff':'pass-holder',action,detail:requestId,timestamp:now}),now);};
    if(b.operation==='issue') {
      const date=typeof b.appointmentAt==='string'?Date.parse(b.appointmentAt):NaN;
      if(!ready||b.confirmed!==true) return json({error:'Confirm the booking and complete the current required forms first.'},409);
      if(!Number.isFinite(date)||date<Date.now()-12*3600000||date>Date.now()+90*86400000) return json({error:'Choose an appointment within the next 90 days.'},400);
      if((pass?.version||null)!==(b.expectedVersion||null)) return json({error:'Pass changed. Refresh before issuing.'},409);
      if(pass?.status==='arrived') return json({error:'This appointment is already checked in.'},409);
      const service=practice.scheduling.specialties.flatMap(s=>s.services).find(s=>s.id===intake.serviceId);
      const kind:VisitKind=isVisitKind(intake.visitKind)?intake.visitKind:visitKindOf(service);
      const visitAddress=readVisitAddress(kind,b.visitAddress);
      if(visitAddress===null) return json({error:'Enter the house-call address (street, city and ZIP).'},400);
      const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
      const version=crypto.randomUUID(), appointmentAt=new Date(date).toISOString(), expiresAt=new Date(date+12*3600000).toISOString();
      const stmt=pass?db.prepare("UPDATE checkin_passes SET token_hash=?,appointment_at=?,expires_at=?,forms_version=?,status='active',version=?,arrived_at=NULL,visit_kind=?,visit_address=?,en_route_at=NULL,eta_minutes=NULL WHERE tenant_id=? AND request_id=? AND version=?").bind(await hash(token),appointmentAt,expiresAt,practice.formsVersion,version,kind,visitAddress||null,TENANT_ID,requestId,pass.version):db.prepare("INSERT OR IGNORE INTO checkin_passes(request_id,tenant_id,token_hash,appointment_at,expires_at,forms_version,status,version,visit_kind,visit_address) VALUES(?,?,?,?,?,?,'active',?,?,?)").bind(requestId,TENANT_ID,await hash(token),appointmentAt,expiresAt,practice.formsVersion,version,kind,visitAddress||null);
      const results=await db.batch([stmt,audit('Appointment confirmed; check-in pass issued')]);
      if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Refresh and retry.'},409);
      return json({pass:{appointmentAt,expiresAt,status:'active',version,arrivedAt:null,visitKind:kind,visitAddress:visitAddress||null,enRouteAt:null,etaMinutes:null,nextActions:nextVisitActions(kind,'active')},token});
    }
    if(!pass) return json({error:'Pass unavailable.'},404);
    if(b.operation==='revoke') {
      const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='revoked',version=? WHERE tenant_id=? AND request_id=? AND version=? AND status IN ('active','en-route')").bind(crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion),audit('Check-in pass revoked')]);
      return (results[0] as any)?.meta?.changes===1?json({ok:true}):json({error:'Pass changed. Refresh and retry.'},409);
    }
    const valid=ready&&pass.forms_version===practice.formsVersion&&pass.status!=='revoked'&&pass.expires_at>now;
    const kind=kindOf(pass);
    if(b.operation==='en-route'||b.operation==='mark-arrived') {
      // Telehealth and house calls have no QR to scan: staff record the visit from the request instead.
      if(!valid) return json({error:'This pass expired or its forms need review. Issue a new pass first.'},409);
      if(!(nextVisitActions(kind,pass.status) as string[]).includes(b.operation)) return json({error:pass.status==='arrived'?'This visit is already checked in.':'That step does not apply to this visit.'},409);
      if(b.operation==='en-route') {
        const eta=readEtaMinutes(b.etaMinutes);
        if(eta===null) return json({error:'Enter the expected travel time in minutes (1 to 240).'},400);
        const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='en-route',en_route_at=?,eta_minutes=?,version=? WHERE tenant_id=? AND request_id=? AND version=? AND status='active'").bind(now,String(eta),crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion),audit(`House call: clinician on the way (about ${eta} min)`)]);
        if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Refresh and retry.'},409);
        return json({pass:summary({...pass,status:'en-route',en_route_at:now,eta_minutes:String(eta)})});
      }
      const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='arrived',arrived_at=?,version=? WHERE tenant_id=? AND request_id=? AND version=? AND status IN ('active','en-route') AND expires_at>?").bind(now,crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion,now),audit(kind==='house-call'?'House call: clinician arrived (demo; no EMR write)':'Telehealth visit started (demo; no EMR write)')]);
      if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Refresh and retry.'},409);
      return json({pass:summary({...pass,status:'arrived',arrived_at:now})});
    }
    if(!valid) return json({error:'Pass expired or forms need review. Please see the front desk.'},409);
    const telehealthUrl=kind==='telehealth'?({...defaultPracticeOptions,...practice.options}).telehealthUrl:'';
    const patientView=(p:Pass)=>({...summary(p),telehealthUrl,readyOpen:kind==='telehealth'&&p.status!=='arrived'&&telehealthReadyOpen(p.appointment_at,p.expires_at)});
    if(b.operation==='pass') return json({pass:patientView(pass)});
    if(b.operation==='ready') {
      // Telehealth: the patient checks in from the pass ("I'm ready"), which puts them in the practice's waiting list.
      if(kind!=='telehealth') return json({error:'Show your pass at the front desk to check in.'},409);
      if(pass.status==='arrived') return json({pass:patientView(pass)});
      if(!telehealthReadyOpen(pass.appointment_at,pass.expires_at)) return json({error:'Check-in opens 30 minutes before your video visit.'},409);
      const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='arrived',arrived_at=?,version=? WHERE tenant_id=? AND request_id=? AND status='active' AND expires_at>?").bind(now,crypto.randomUUID(),TENANT_ID,requestId,now),audit('Telehealth patient checked in from pass (demo; no EMR write)')]);
      if((results[0] as any)?.meta?.changes!==1) return json({error:'Your pass changed. Reload and try again.'},409);
      return json({pass:patientView({...pass,status:'arrived',arrived_at:now})});
    }
    const details={name:intake.name,dob:intake.dob,appointment:intake.appointment};
    if(b.operation==='lookup') { await logAccess(db,user!,'Looked up patient by check-in pass',requestId); return json({pass:summary(pass),patient:details,canArrive:Date.now()>=Date.parse(pass.appointment_at)-12*3600000}); }
    if(pass.status==='arrived') return json({pass:summary(pass),patient:details,alreadyArrived:true});
    if(Date.now()<Date.parse(pass.appointment_at)-12*3600000) return json({error:'Check-in opens 12 hours before the appointment.'},409);
    const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='arrived',arrived_at=?,version=? WHERE tenant_id=? AND request_id=? AND version=? AND status IN ('active','en-route') AND expires_at>?").bind(now,crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion,now),audit('Patient arrival confirmed (demo; no EMR write)')]);
    if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Scan again to see current arrival status.'},409);
    return json({pass:{...summary(pass),status:'arrived',arrivedAt:now},patient:details});
  } catch (e) { logError('check-in',e); return json({error:'Unable to process this pass. Please try again.'},500); }
}
