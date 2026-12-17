import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultPolicy,permissionsFor,validatePolicy} from '../lib/staff-permissions.ts';
import {hashPassword,verifyPassword,accountFields} from '../lib/passwords.ts';
test('regular staff cannot acquire account-management rights, unknown roles deny all',()=>{
  assert.deepEqual(permissionsFor('constructor',defaultPolicy),[]);
  assert.equal(permissionsFor('staff',defaultPolicy).includes('manage-team'),false);
  assert.throws(()=>validatePolicy({...defaultPolicy,staff:['view','manage-team']}));
  assert.throws(()=>validatePolicy({...defaultPolicy,supervisor:['view']}));
  const policy=validatePolicy({...defaultPolicy,staff:['view','add-notes']});
  assert.equal(permissionsFor('staff',policy).includes('change-status'),false);
  assert.equal(permissionsFor('supervisor',policy).includes('manage-team'),true);
});
test('passwords use different salts and verify exact untrimmed secrets',()=>{
  const secret='A fictional password 123!';const hash=hashPassword(secret);
  assert.notEqual(hash,hashPassword(secret));assert.equal(verifyPassword(secret,hash),true);
  assert.equal(verifyPassword(secret+' ',hash),false);assert.equal(verifyPassword(secret,'invalid'),false);
  assert.throws(()=>hashPassword('short'));
});
test('usernames cannot overlap the email login namespace',()=>{
  assert.throws(()=>accountFields({name:'Demo',email:'demo@example.invalid',username:'demo@example.invalid',password:'Fictional password 123!'}));
  assert.equal(accountFields({name:'Demo',email:'DEMO@example.invalid',username:'DEMO',password:'Fictional password 123!'}).username,'demo');
});
