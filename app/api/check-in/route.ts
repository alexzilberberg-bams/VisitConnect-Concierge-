import { coverageStatusOf, insuranceOffered, signedByExpectedPerson, type Practice } from '../../../lib/demo';
import { getDatabase, practiceOrFallback, PRACTICE_NOT_SEEDED, TENANT_ID, type D1DatabaseLike } from '../../../lib/server/platform';
import { authorizeStaff } from '../../../lib/server/staff-access';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
import { logAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';
import { requestForPatientLink } from '../../../lib/server/patient-link';
import { clearLimit, LIMITS, overLimit, sweepLimits } from '../../../lib/server/rate-limit';
import { issuePatientLink, scheduleCheckInText, textCheckInLink, textsEnabled } from '../../../lib/server/text-messages';
import { messagePlanOf } from '../../../lib/text-messages';
import { challengeKind, challengePassed, checkInClosed, checkInDetails, checkInOf, checkInState, checkInUrl, readCheckInDetails, updatedFields, verifiedCheckInOn, type CheckInRecord } from '../../../lib/check-in';
import { nextVisitActions, readEtaMinutes, readVisitAddress, telehealthReadyOpen, visitKindOf, isVisitKind, type VisitKind } from '../../../lib/visit-kinds';
import { defaultPracticeOptions } from '../../../lib/practice-options';

export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, {status, headers: {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'}});
type Pass = {request_id:string; token_hash:string; appointment_at:string; expires_at:string; forms_version:string; status:string; version:string; arrived_at:string|null; visit_kind?:string|null; visit_address?:string|null; en_route_at?:string|null; eta_minutes?:string|null};
const kindOf = (p:Pass):VisitKind => isVisitKind(p.visit_kind) ? p.visit_kind : 'in-person';
const summary = (p:Pass) => ({appointmentAt:p.appointment_at, expiresAt:p.expires_at, status:p.status, version:p.version, arrivedAt:p.arrived_at, visitKind:kindOf(p), visitAddress:p.visit_address??null, enRouteAt:p.en_route_at??null, etaMinutes:p.eta_minutes?Number(p.eta_minutes):null, nextActions:nextVisitActions(kindOf(p),p.status)});
async function hash(token:string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))), b=>b.toString(16).padStart(2,'0')).join(''); }
const newPassToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const challengeKey = (requestId:string) => `${TENANT_ID}:check-in:${requestId}`;
// The kind saved at booking. Older requests are read from their service.
const visitKindFor = (practice:Practice, intake:any):VisitKind => isVisitKind(intake.visitKind)?intake.visitKind:visitKindOf(practice.scheduling.specialties.flatMap(s=>s.services).find(s=>s.id===intake.serviceId));
async function currentPractice(db:D1DatabaseLike) {
  const state=await db.prepare('SELECT profile_json FROM tenant_state WHERE tenant_id=?').bind(TENANT_ID).first<{profile_json:string}>();
  return practiceOrFallback(state?.profile_json);
}
// Creates or replaces a request's pass. The WHERE clause makes a concurrent change lose instead of overwrite.
async function savePass(db:D1DatabaseLike, pass:Pass|null, requestId:string, date:number, formsVersion:string, kind:VisitKind, visitAddress:string) {
  const token=newPassToken(), version=crypto.randomUUID(), appointmentAt=new Date(date).toISOString(), expiresAt=new Date(date+12*3600000).toISOString();
  const stmt=pass?db.prepare("UPDATE checkin_passes SET token_hash=?,appointment_at=?,expires_at=?,forms_version=?,status='active',version=?,arrived_at=NULL,visit_kind=?,visit_address=?,en_route_at=NULL,eta_minutes=NULL WHERE tenant_id=? AND request_id=? AND version=?").bind(await hash(token),appointmentAt,expiresAt,formsVersion,version,kind,visitAddress||null,TENANT_ID,requestId,pass.version):db.prepare("INSERT OR IGNORE INTO checkin_passes(request_id,tenant_id,token_hash,appointment_at,expires_at,forms_version,status,version,visit_kind,visit_address) VALUES(?,?,?,?,?,?,'active',?,?,?)").bind(requestId,TENANT_ID,await hash(token),appointmentAt,expiresAt,formsVersion,version,kind,visitAddress||null);
  return {stmt,token,pass:{appointmentAt,expiresAt,status:'active',version,arrivedAt:null,visitKind:kind,visitAddress:visitAddress||null,enRouteAt:null,etaMinutes:null,nextActions:nextVisitActions(kind,'active')}};
}
// Saves the check-in only if the pass written just before it in the same batch succeeded.
const saveCheckIn = (db:D1DatabaseLike, requestId:string, checkIn:CheckInRecord, passVersion:string) => db.prepare("UPDATE intake_requests SET data_json=json_set(data_json,'$.checkIn',json(?)) WHERE tenant_id=? AND id=? AND EXISTS (SELECT 1 FROM checkin_passes WHERE tenant_id=? AND request_id=? AND version=?)").bind(JSON.stringify(checkIn),TENANT_ID,requestId,TENANT_ID,requestId,passVersion);

// The patient's side of check-in: open the link, answer the identity question, confirm the details, get the QR code.
// Errors are codes the page shows in the patient's language.
async function patientCheckIn(db:D1DatabaseLike, b:Record<string,any>) {
  const fail=(code:string,status:number)=>json({errors:[code]},status);
  const practice=await currentPractice(db);
  if(!practice) return json({error:PRACTICE_NOT_SEEDED},503);
  const saved=await requestForPatientLink(db,b.requestId,b.token);
  if(!saved||!verifiedCheckInOn(practice)) return fail('checkInLinkError',404);
  const checkIn=checkInOf(saved);
  const visitKind=visitKindFor(practice,saved);
  const intro={practiceName:practice.name,brandColor:practice.options?.brandColor??'',visitKind,language:saved.language,challenge:challengeKind(saved),bookingFor:saved.bookingFor,state:checkInState(saved)};
  if(!checkIn) return json(intro);
  if(checkInClosed(checkIn)) return fail('checkInClosed',409);
  if(b.operation==='verify-open'&&b.answer===undefined) return json(intro);
  // Each attempt counts, and a correct answer clears the count, so a stolen link cannot be used to guess the answer.
  await sweepLimits(db);
  if(await overLimit(db,challengeKey(saved.id),LIMITS.checkInAnswers.limit,LIMITS.checkInAnswers.windowMs)) return fail('checkInLocked',429);
  if(!challengePassed(saved,b.answer)) return fail('checkInAnswerError',403);
  await clearLimit(db,challengeKey(saved.id));
  const pass=await db.prepare('SELECT * FROM checkin_passes WHERE tenant_id=? AND request_id=?').bind(TENANT_ID,saved.id).first<Pass>();
  const formsOpen=saved.onboarding==='pending';
  // A house call may already have an address that staff entered on its pass.
  const current={...checkInDetails(saved),...(visitKind==='house-call'&&pass?.visit_address?{address:pass.visit_address}:{})};
  if(b.operation==='verify-open') return json({...intro,formsOpen,arrived:pass?.status==='arrived',enRoute:pass?.status==='en-route',verifiedAt:checkIn.verifiedAt??null,appointmentAt:checkIn.appointmentAt,name:saved.name,contactName:saved.contactName,contactRelationship:saved.contactRelationship,kind:saved.kind,messageChannels:textsEnabled(practice)?messagePlanOf(saved)?.channels??[]:[],details:current,choices:{insurance:insuranceOffered(practice),carriers:practice.carriers,selfPay:practice.selfPay,referral:practice.referralServices.includes(saved.serviceId)}});
  if(formsOpen) return fail('checkInFormsFirst',409);
  if(pass?.status==='arrived') return fail(visitKind==='in-person'?'checkInArrived':'checkInArrivedVisit',409);
  // Checking in again would reset the pass while the clinician is driving there.
  if(pass?.status==='en-route') return fail('checkInEnRoute',409);
  // Staff revoked the pass, or the signed forms are out of date: only the front desk can put that right.
  if(pass?.status==='revoked'||saved.consent!==true||!signedByExpectedPerson(saved)||saved.formsVersion!==practice.formsVersion) return fail('checkInSeeDesk',409);
  if(b.confirmed!==true) return fail('checkInConfirmError',422);
  const {details,errors}=readCheckInDetails(practice,saved,b.details,visitKind);
  if(errors.length) return json({errors},422);
  const now=new Date().toISOString(), issued=await savePass(db,pass,saved.id,Date.parse(checkIn.appointmentAt),practice.formsVersion,visitKind,visitKind==='house-call'?details.address:'');
  // Corrections add up if the patient checks in again before the visit, so staff still see the first ones.
  const changed=updatedFields(current,details), updated=[...new Set([...(checkIn.updated??[]),...changed])];
  const next:CheckInRecord={status:'verified',appointmentAt:checkIn.appointmentAt,verifiedAt:now,verifiedBy:'patient',updated};
  const auditId=crypto.randomUUID();
  const results=await db.batch([
    issued.stmt,
    db.prepare('INSERT INTO audit_events(id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(auditId,TENANT_ID,JSON.stringify({id:auditId,actor:'Patient',actorId:null,actorType:'unverified-patient',action:visitKind==='in-person'?'Checked in online; QR code issued':'Checked in online; visit pass issued',detail:`${saved.id} · details confirmed${changed.length?` · updated: ${changed.join(', ')}`:' · no changes'}`,timestamp:now}),now),
    saveCheckIn(db,saved.id,next,issued.pass.version),
    // New coverage needs a new staff review, and an earlier eligibility answer no longer applies.
    ...(changed.length?[db.prepare("UPDATE intake_requests SET data_json=json_set(data_json,'$.phone',?,'$.email',?,'$.address',?,'$.coverage',?,'$.carrier',?,'$.memberId',?,'$.referral',?),updated_at=? WHERE tenant_id=? AND id=? AND json_extract(data_json,'$.checkIn.verifiedAt')=?").bind(details.phone,details.email,changed.includes('address')?details.address:saved.address,details.coverage,details.carrier,details.memberId,details.referral,now,TENANT_ID,saved.id,now)]:[]),
    ...(changed.some(k=>['coverage','carrier','memberId'].includes(k))?[db.prepare("UPDATE intake_requests SET data_json=json_remove(json_set(data_json,'$.coverageStatus',?),'$.eligibility') WHERE tenant_id=? AND id=? AND json_extract(data_json,'$.checkIn.verifiedAt')=?").bind(coverageStatusOf({...saved,...details}),TENANT_ID,saved.id,now)]:[]),
  ]);
  if((results[0] as any)?.meta?.changes!==1) return fail('checkInRetry',409);
  return json({token:issued.token,pass:issued.pass});
}
export async function POST(request:Request) {
  let b; try { b=await readBrowserJson(request); } catch(e) { return json({error:'Invalid request.'}, e instanceof RequestBoundaryError ? e.status : 400); }
  const db=getDatabase(); if(!db) return json({error:'Storage unavailable.'},503);
  if(b.operation==='verify-open'||b.operation==='verify-confirm') {
    try { return await patientCheckIn(db,b); } catch(e) { logError('check-in.patient',e); return json({errors:['networkError']},500); }
  }
  const operations=['status','issue','revoke','lookup','arrive','pass','check-in-link','ready','en-route','mark-arrived'];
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
    const practice=await currentPractice(db);
    if(!practice) return json({error:PRACTICE_NOT_SEEDED},503);
    const ready=intake.action==='schedule'&&intake.consent===true&&signedByExpectedPerson(intake)&&intake.formsVersion===practice.formsVersion;
    const now=new Date().toISOString();
    const audit=(action:string)=>{const id=crypto.randomUUID();return db.prepare('INSERT INTO audit_events(id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(id,TENANT_ID,JSON.stringify({id,actor:user?.name??'Patient',actorId:user?.id??null,actorType:user?'staff':'pass-holder',action,detail:requestId,timestamp:now}),now);};
    // Staff confirm the time (for a request). A patient who agreed to messages gets the link before the visit;
    // staff can also send it now (send: 'message') or create a link to copy or email (send: 'copy').
    if(b.operation==='check-in-link') {
      if(!verifiedCheckInOn(practice)) return json({error:'Turn on check-in before the QR code in Practice setup first.'},409);
      if(intake.action!=='schedule') return json({error:'Check-in is for appointment requests only.'},409);
      if(pass?.status==='arrived') return json({error:'This appointment is already checked in.'},409);
      if(pass?.status==='en-route') return json({error:'The clinician is already on the way.'},409);
      if(pass?.status==='revoked') return json({error:'This pass was revoked. Issue a new pass instead.'},409);
      let checkIn=checkInOf(intake);
      const booked=intake.booking?.mode==='instant';
      if(!booked&&checkIn?.status!=='verified') {
        const date=typeof b.appointmentAt==='string'?Date.parse(b.appointmentAt):checkIn?Date.parse(checkIn.appointmentAt):NaN;
        if(!Number.isFinite(date)||date<Date.now()||date>Date.now()+90*86400000) return json({error:'Enter the confirmed appointment, within the next 90 days.'},400);
        checkIn={status:'waiting',appointmentAt:new Date(date).toISOString()};
      }
      if(!checkIn||checkInClosed(checkIn)) return json({error:'This appointment has passed.'},409);
      if(b.send==='message') {
        if(!textsEnabled(practice)) return json({error:'Turn on patient messages in Practice setup first.'},409);
        if(!intake.textConsentAt) return json({error:'The patient did not agree to messages when booking.'},409);
        const recent=await db.prepare("SELECT COUNT(DISTINCT created_at) AS count FROM text_messages WHERE tenant_id=? AND request_id=? AND kind='check-in' AND created_at>?").bind(TENANT_ID,requestId,new Date(Date.now()-86_400_000).toISOString()).first<{count:number}>();
        if(Number(recent?.count)>=3) return json({error:'The check-in link was already sent 3 times today.'},429);
      }
      intake.checkIn=checkIn;
      const eventId=crypto.randomUUID();
      await db.batch([
        db.prepare("UPDATE intake_requests SET data_json=json_set(data_json,'$.checkIn',json(?)) WHERE tenant_id=? AND id=? AND COALESCE(json_extract(data_json,'$.checkIn.status'),'waiting')=?").bind(JSON.stringify(checkIn),TENANT_ID,requestId,checkIn.status),
        db.prepare('INSERT INTO audit_events(id,tenant_id,data_json,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(eventId,TENANT_ID,JSON.stringify({id:eventId,actor:user!.name,actorId:user!.id,actorType:'staff',action:b.send==='message'?'Check-in link sent to the patient':b.send==='copy'?'Check-in link created':'Appointment time confirmed for check-in',detail:`${requestId} · appointment ${checkIn.appointmentAt}`,timestamp:now}),now),
      ]);
      // A new link also gives a patient who was locked out another try.
      await clearLimit(db,challengeKey(requestId));
      const origin=new URL(request.url).origin;
      const textScheduled=checkIn.status==='waiting'&&await scheduleCheckInText(db,practice,intake,origin);
      if(b.send==='message') return json({checkIn,messages:await textCheckInLink(db,practice,intake,origin)});
      if(b.send!=='copy') return json({checkIn,textScheduled});
      return json({checkIn,textScheduled,link:await issuePatientLink(db,intake,origin,new Date(),checkInUrl)});
    }
    if(b.operation==='issue') {
      const date=typeof b.appointmentAt==='string'?Date.parse(b.appointmentAt):NaN;
      if(!ready||b.confirmed!==true) return json({error:'Confirm the booking and complete the current required forms first.'},409);
      if(!Number.isFinite(date)||date<Date.now()-12*3600000||date>Date.now()+90*86400000) return json({error:'Choose an appointment within the next 90 days.'},400);
      if((pass?.version||null)!==(b.expectedVersion||null)) return json({error:'Pass changed. Refresh before issuing.'},409);
      if(pass?.status==='arrived') return json({error:'This appointment is already checked in.'},409);
      const kind=visitKindFor(practice,intake);
      const visitAddress=readVisitAddress(kind,b.visitAddress);
      if(visitAddress===null) return json({error:'Enter the house-call address (street, city and ZIP).'},400);
      const issued=await savePass(db,pass,requestId,date,practice.formsVersion,kind,visitAddress);
      // With check-in before the QR code on, staff who issue a pass attest that they verified the details themselves.
      const verified:CheckInRecord={...(checkInOf(intake)?.updated?{updated:checkInOf(intake)!.updated}:{}),status:'verified',appointmentAt:issued.pass.appointmentAt,verifiedAt:now,verifiedBy:'staff',staffName:user!.name};
      const results=await db.batch([issued.stmt,audit('Appointment confirmed; check-in pass issued'),...(verifiedCheckInOn(practice)?[saveCheckIn(db,requestId,verified,issued.pass.version)]:[])]);
      if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Refresh and retry.'},409);
      return json({pass:issued.pass,token:issued.token,...(verifiedCheckInOn(practice)?{checkIn:verified}:{})});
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
    const details={name:intake.name,dob:intake.dob,appointment:intake.appointment,...(verifiedCheckInOn(practice)?{checkIn:checkInOf(intake)}:{})};
    if(b.operation==='lookup') { await logAccess(db,user!,'Looked up patient by check-in pass',requestId); return json({pass:summary(pass),patient:details,canArrive:Date.now()>=Date.parse(pass.appointment_at)-12*3600000}); }
    if(pass.status==='arrived') return json({pass:summary(pass),patient:details,alreadyArrived:true});
    if(Date.now()<Date.parse(pass.appointment_at)-12*3600000) return json({error:'Check-in opens 12 hours before the appointment.'},409);
    const results=await db.batch([db.prepare("UPDATE checkin_passes SET status='arrived',arrived_at=?,version=? WHERE tenant_id=? AND request_id=? AND version=? AND status IN ('active','en-route') AND expires_at>?").bind(now,crypto.randomUUID(),TENANT_ID,requestId,b.expectedVersion,now),audit('Patient arrival confirmed (demo; no EMR write)')]);
    if((results[0] as any)?.meta?.changes!==1) return json({error:'Pass changed. Scan again to see current arrival status.'},409);
    return json({pass:{...summary(pass),status:'arrived',arrivedAt:now},patient:details});
  } catch (e) { logError('check-in',e); return json({error:'Unable to process this pass. Please try again.'},500); }
}
