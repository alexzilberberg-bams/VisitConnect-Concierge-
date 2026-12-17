import assert from 'node:assert/strict';
export async function checkInSmoke(origin,cookie,requestId){
 async function call(operation,data={},expected=200,auth=cookie){const r=await fetch(`${origin}/api/check-in`,{method:'POST',headers:{origin,'content-type':'application/json',cookie:auth},body:JSON.stringify({operation,...data})});const d=await r.json();assert.ok([].concat(expected).includes(r.status),`${operation}: ${r.status} ${JSON.stringify(d)}`);return d;}
 const appointmentAt=new Date(Date.now()+3600000).toISOString();
 await call('issue',{requestId,appointmentAt,confirmed:true},403,'');
 await call('issue',{requestId,appointmentAt,confirmed:false},409);
 const first=await call('issue',{requestId,appointmentAt,confirmed:true});
 const patient=await call('pass',{token:first.token},200,'');
 assert.equal(patient.patient,undefined);assert.equal(JSON.stringify(patient).includes('Demo Test Patient'),false);
 await call('lookup',{token:first.token},403,'');
 await call('lookup',{token:'0'.repeat(64)},404);
 const next=await call('issue',{requestId,appointmentAt,confirmed:true,expectedVersion:first.pass.version});
 await call('pass',{token:first.token},404,'');
 await call('revoke',{requestId,expectedVersion:next.pass.version});
 await call('pass',{token:next.token},409,'');
 const state=await call('status',{requestId});
 const issued=await call('issue',{requestId,appointmentAt,confirmed:true,expectedVersion:state.pass.version});
 const lookup=await call('lookup',{token:`VC1:${issued.token}`});assert.equal(lookup.canArrive,true);assert.ok(lookup.patient.name);
 const results=await Promise.all([call('arrive',{token:issued.token,expectedVersion:issued.pass.version},[200,409]),call('arrive',{token:issued.token,expectedVersion:issued.pass.version},[200,409])]);
 assert.ok(results.some(r=>r.pass?.status==='arrived'));
 const repeat=await call('arrive',{token:issued.token,expectedVersion:issued.pass.version});assert.equal(repeat.alreadyArrived,true);
 const staff=await(await fetch(`${origin}/api/demo?view=staff`,{headers:{cookie}})).json();
 assert.equal(staff.audit.filter(a=>a.detail===requestId&&a.action==='Patient arrival confirmed (demo; no EMR write)').length,1);
 console.log('QR check-in passed: auth, confirmation, privacy, replacement, revocation, concurrent arrival and replay.');
}
