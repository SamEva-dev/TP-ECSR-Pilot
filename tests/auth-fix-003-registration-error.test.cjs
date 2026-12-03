const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-fix-003-'));
cp.execFileSync('tsc', ['--strict','--target','ES2022','--module','commonjs','--outDir',temp,path.join(root,'src/app/features/auth/registration-error.ts')]);
const {registrationErrorKey: key} = require(path.join(temp,'registration-error.js'));
const cases = [
 ['raw duplicate', {status:400,error:{error:'auth.application_already_registered'}},'applicationAlreadyRegistered'],
 ['interceptor envelope', {status:400,code:'UNEXPECTED_ERROR',original:{status:400,error:{error:'auth.application_already_registered'}}},'applicationAlreadyRegistered'],
 ['JSON text', {status:400,error:'{"error":"auth.application_already_registered"}'},'applicationAlreadyRegistered'],
 ['invalid password', {status:400,error:{error:'Invalid email or password'}},'invalidCredentials'],
 ['SSO required', {status:400,error:{error:'auth.existing_identity_requires_oidc'}},'registrationRequiresSso'],
 ['inactive', {status:400,error:{error:'auth.application_access.not_active'}},'registrationAccessInactive'],
 ['incomplete', {status:400,error:{error:'auth.application_registration.incomplete'}},'registrationIncomplete'],
 ['unknown 400', {status:400,error:{error:'secret internal details'}},'registrationRejected'],
 ['unknown 409', {status:409,error:{}},'registrationRejected'],
 ['network', {status:0},'technical'],
 ['server failure', {status:503,error:{error:'auth.application_already_registered'}},'technical'],
 ['rate limit', {status:429},'registrationRateLimited'],
 ['unauthorized', {status:401},'invalidCredentials']
];
for(const [name,input,expected] of cases) test(name,()=>{
 const result=key(input); assert.equal(result,'auth.errors.'+expected);
 for(const lang of ['fr','en']) {const dict=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8')); assert.ok(dict.auth.errors[expected],lang+' missing '+expected);}
});
test('registration submit uses mapper',()=>{const s=fs.readFileSync(path.join(root,'src/app/features/auth/auth.component.ts'),'utf8'); assert.match(s.slice(s.indexOf('async submitRegister()'),s.indexOf('  openRegister()')), /this\.translate\.instant\(registrationErrorKey\(e\)\)/);});
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
